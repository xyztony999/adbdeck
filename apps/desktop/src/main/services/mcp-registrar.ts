// MCP 一键注册器（ADR-007 / P-04 / INV-09 / INV-10；IPC 契约 4.3 注册子流程 / O-5）。
// 每个工具：解析 Node → 定位配置 → 读取解析 → 备份 → 增改条目 → 校验 → 原子写入 → 复读校验 → 记录备份路径；
// 任一步失败 → 回滚 → 该工具 failed + code；其他工具不受影响。
// 只增改本服务条目（{slots.mcp_server_name}），保留用户其他内容；写入前必有备份。
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { isAiTool } from '../../shared/codes';
import type { IpcWarning } from '../../shared/result';
import type { AiTool, McpExport, McpRegistration, McpRegisterResultItem } from '../../shared/types';
import { ServiceError, argInvalid } from '../errors';
import { type EntrySnapshot, type McpEntry, type ToolAdapter, configDirOf, createToolAdapters, toConfigPath } from './config-adapters';
import { localTimestamp } from './config-store';
import { type FsPort, nodeFs, readText } from './fs-port';
import { resolveNodePath } from './node-resolver';

export const NODE_PLACEHOLDER = '<node 路径>';

export interface RegistrarOptions {
  homeDir: string;
  serverName: string;
  /** mcp.js 绝对路径（开发态仓内 / 打包态资源目录，由调用方解析） */
  mcpBinPath: string;
  fs?: FsPort;
  now?: () => Date;
  resolveNode?: () => Promise<string | null>;
  log?: (message: string) => void;
}

interface LastWrite {
  backupPath: string | null;
  backupAt: string | null;
  registeredAt: string;
}

type Failure = { ok: false; code: string; message: string };

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const argsEqual = (a: string[] | null, b: string[] | null): boolean =>
  a !== null && b !== null && a.length === b.length && a.every((v, i) => v === b[i]);

export const entriesEqual = (a: EntrySnapshot | McpEntry | null, b: EntrySnapshot | McpEntry | null): boolean =>
  a !== null && b !== null && a.command === b.command && argsEqual(a.args, b.args);

/** 备份文件名：<原文件>.bak-<yyyyMMddHHmmss>（本地时间），位于原文件旁，不自动清理 */
export const backupPathFor = (configPath: string, at: Date): string => `${configPath}.bak-${localTimestamp(at)}`;

/** 把备份文件名中的时间戳还原为 ISO 时间 */
export const parseBackupTimestamp = (backupPath: string): string | null => {
  const m = backupPath.match(/\.bak-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v));
  const date = new Date(y, mo - 1, d, h, mi, s);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export class McpRegistrar {
  private readonly homeDir: string;
  private readonly serverName: string;
  private readonly mcpBinPath: string;
  private readonly adapters: ToolAdapter[];
  private readonly fs: FsPort;
  private readonly now: () => Date;
  private readonly resolveNodeFn: () => Promise<string | null>;
  private readonly log: (message: string) => void;
  /** 本次进程内最近一次成功写入的记录；注册状态不持久化（IPC 契约 4.1.4） */
  private readonly lastWrites = new Map<AiTool, LastWrite>();

  constructor(options: RegistrarOptions) {
    this.homeDir = options.homeDir;
    this.serverName = options.serverName;
    this.mcpBinPath = options.mcpBinPath;
    this.adapters = createToolAdapters(options.serverName);
    this.fs = options.fs ?? nodeFs;
    this.now = options.now ?? (() => new Date());
    this.resolveNodeFn = options.resolveNode ?? (() => resolveNodePath({ fs: this.fs }));
    this.log = options.log ?? (() => undefined);
  }

  /** 本服务名（{slots.mcp_server_name}），条目键名 */
  get name(): string {
    return this.serverName;
  }

  /** mcp.js 绝对路径（开发态仓内 / 打包态资源目录，由调用方解析） */
  get mcpBin(): string {
    return this.mcpBinPath;
  }

  configPathOf(tool: AiTool): string {
    return toConfigPath(this.homeDir, this.adapter(tool).relativeConfigPath);
  }

  resolveNode(): Promise<string | null> {
    return this.resolveNodeFn();
  }

  /** 当前安装应有的条目；未找到 Node 时 command 为占位符 */
  async expectedEntry(): Promise<{ nodePath: string | null; entry: McpEntry }> {
    const nodePath = await this.resolveNode();
    return { nodePath, entry: { command: nodePath ?? NODE_PLACEHOLDER, args: [this.mcpBinPath] } };
  }

  // ---------- ipc:mcp.status ----------

  async status(): Promise<McpRegistration[]> {
    const { nodePath, entry } = await this.expectedEntry();
    const out: McpRegistration[] = [];
    for (const adapter of this.adapters) {
      out.push(await this.inspectTool(adapter, entry, nodePath === null));
    }
    return out;
  }

  // ---------- ipc:mcp.register ----------

  /** 任一未知工具即整体拒绝（不写任何文件）；各工具失败在其记录内以 failed + error 表达 */
  async register(tools: AiTool[]): Promise<McpRegisterResultItem[]> {
    if (!Array.isArray(tools) || tools.length === 0) throw argInvalid('tools', '至少选择一个工具');
    for (const t of tools) {
      if (!isAiTool(t)) throw new ServiceError('MCP_TOOL_UNKNOWN', `未知的目标工具：${String(t)}`);
    }
    const nodePath = await this.resolveNode();
    const results: McpRegisterResultItem[] = [];
    for (const tool of tools) results.push(await this.registerOne(tool, nodePath));
    return results;
  }

  // ---------- ipc:mcp.export ----------

  async exportFragment(tool: AiTool): Promise<{ data: McpExport; warning?: IpcWarning }> {
    if (!isAiTool(tool)) throw new ServiceError('MCP_TOOL_UNKNOWN', `未知的目标工具：${String(tool)}`);
    const adapter = this.adapter(tool);
    const nodePath = await this.resolveNode();
    const entry: McpEntry = { command: nodePath ?? NODE_PLACEHOLDER, args: [this.mcpBinPath] };
    const data: McpExport = { tool, format: adapter.format, fragment: adapter.fragment(entry), entry };
    return nodePath ? { data } : { data, warning: { code: 'MCP_NODE_NOT_FOUND', message: '未找到 Node.js，片段中 command 为占位符，请替换为本机 node 路径' } };
  }

  // ---------- 内部 ----------

  private adapter(tool: AiTool): ToolAdapter {
    return this.adapters.find((a) => a.tool === tool) as ToolAdapter;
  }

  private async fileExists(path: string): Promise<boolean> {
    try {
      const st = await this.fs.stat(path);
      return st.isFile();
    } catch {
      return false;
    }
  }

  private async readText(path: string): Promise<string | Failure> {
    try {
      return await readText(this.fs, path);
    } catch (e) {
      return { ok: false, code: 'MCP_CONFIG_UNREADABLE', message: `配置文件不可读：${path}（${errMsg(e)}）` };
    }
  }

  private async latestBackupOnDisk(configPath: string): Promise<string | null> {
    try {
      const prefix = `${basename(configPath)}.bak-`;
      const names = await this.fs.readdir(configDirOf(configPath));
      const matches = names.filter((n) => n.startsWith(prefix)).sort();
      return matches.length > 0 ? join(configDirOf(configPath), matches[matches.length - 1]) : null;
    } catch {
      return null;
    }
  }

  private async inspectTool(adapter: ToolAdapter, expected: McpEntry, nodeMissing: boolean): Promise<McpRegistration> {
    const configPath = toConfigPath(this.homeDir, adapter.relativeConfigPath);
    const last = this.lastWrites.get(adapter.tool);
    const backupPath = last?.backupPath ?? (await this.latestBackupOnDisk(configPath));
    const base: McpRegistration = {
      tool: adapter.tool,
      configPath,
      exists: false,
      command: null,
      args: null,
      expectedCommand: expected.command,
      expectedArgs: expected.args,
      status: 'missing',
      backupPath,
      backupAt: last?.backupAt ?? (backupPath ? parseBackupTimestamp(backupPath) : null),
      registeredAt: last?.registeredAt ?? null,
      error: null,
    };
    if (!(await this.fileExists(configPath))) return base;
    base.exists = true;
    const text = await this.readText(configPath);
    if (typeof text !== 'string') return { ...base, status: 'failed', error: { code: text.code, message: text.message } };
    const inspected = adapter.inspect(text);
    if (!inspected.ok) return { ...base, status: 'failed', error: { code: inspected.code, message: inspected.message } };
    if (inspected.entry === null) return base;
    base.command = inspected.entry.command;
    base.args = inspected.entry.args;
    // INV-08：有条目且与 expected 相同 → registered，否则 stale。未找到 Node 时只比对 args（command 无法判定）
    const same = nodeMissing ? !!inspected.entry.command && argsEqual(inspected.entry.args, expected.args) : entriesEqual(inspected.entry, expected);
    base.status = same ? 'registered' : 'stale';
    return base;
  }

  private async registerOne(tool: AiTool, nodePath: string | null): Promise<McpRegisterResultItem> {
    const adapter = this.adapter(tool);
    const configPath = toConfigPath(this.homeDir, adapter.relativeConfigPath);
    const failed = (code: string, message: string): McpRegisterResultItem => ({ tool, status: 'failed', configPath, error: { code, message } });
    if (!nodePath) return failed('MCP_NODE_NOT_FOUND', '找不到 Node.js。安装 Node 22+ 并确保在 PATH 中后重试');
    const entry: McpEntry = { command: nodePath, args: [this.mcpBinPath] };
    // IPC-6：配置文件不存在时不创建（状态 missing），用户可经导出片段手工添加
    if (!(await this.fileExists(configPath))) return { tool, status: 'missing', configPath };

    const text = await this.readText(configPath);
    if (typeof text !== 'string') return failed(text.code, text.message);
    const inspected = adapter.inspect(text);
    if (!inspected.ok) return failed(inspected.code, `配置文件解析失败，未写入：${configPath}。${inspected.message}`);
    if (entriesEqual(inspected.entry, entry)) {
      this.lastWrites.set(tool, { backupPath: null, backupAt: null, registeredAt: this.now().toISOString() });
      return { tool, status: 'registered', configPath };
    }

    const upserted = adapter.upsert(text, entry);
    if (!upserted.ok) return failed(upserted.code, `未写入：${configPath}。${upserted.message}`);
    // 写入前校验：新文本可被同一解析器解析且本服务条目正确
    const verify = adapter.inspect(upserted.text);
    if (!verify.ok || !entriesEqual(verify.entry, entry)) {
      return failed('MCP_VALIDATION_FAILED', `写入前校验失败，未写入：${configPath}`);
    }

    // 备份（文件原已存在时必有备份）
    const at = this.now();
    const backupPath = backupPathFor(configPath, at);
    const backupAt = at.toISOString();
    try {
      await this.fs.copyFile(configPath, backupPath);
    } catch (e) {
      return failed('MCP_BACKUP_FAILED', `备份失败，未写入。检查目录权限：${configPath}（${errMsg(e)}）`);
    }

    // 原子写入
    try {
      await this.atomicWrite(configPath, upserted.text);
    } catch (e) {
      const restored = await this.rollback(configPath, text, backupPath);
      return failed('MCP_WRITE_FAILED', restored ? `写入失败，已恢复原文件。关闭占用该文件的程序后重试（${errMsg(e)}）` : `写入失败，且恢复原文件失败，请从备份 ${backupPath} 手工恢复（${errMsg(e)}）`);
    }

    // 复读校验
    const reread = await this.readText(configPath);
    const recheck = typeof reread === 'string' ? adapter.inspect(reread) : (reread as Failure);
    if (!recheck.ok || !entriesEqual(recheck.entry, entry)) {
      const restored = await this.rollback(configPath, text, backupPath);
      return failed('MCP_VALIDATION_FAILED', restored ? '写入后校验失败，已恢复原文件' : `写入后校验失败，且恢复原文件失败，请从备份 ${backupPath} 手工恢复`);
    }
    this.lastWrites.set(tool, { backupPath, backupAt, registeredAt: this.now().toISOString() });
    return { tool, status: 'registered', configPath, backupPath, backupAt };
  }

  private async atomicWrite(path: string, text: string): Promise<void> {
    const tmp = `${path}.tmp-${randomUUID().slice(0, 8)}`;
    try {
      await this.fs.writeFile(tmp, text);
      await this.fs.rename(tmp, path);
    } catch (e) {
      try {
        await this.fs.unlink(tmp);
      } catch {
        // 临时文件本就不存在
      }
      throw e;
    }
  }

  /** 回滚：以内存中的原文本原子写回；失败则从备份复制；仍失败返回 false */
  private async rollback(configPath: string, originalText: string, backupPath: string): Promise<boolean> {
    try {
      await this.atomicWrite(configPath, originalText);
      return true;
    } catch (e) {
      this.log(`[registrar] 回滚写回失败：${configPath}（${errMsg(e)}），尝试从备份复制`);
    }
    try {
      await this.fs.copyFile(backupPath, configPath);
      return true;
    } catch (e) {
      this.log(`[registrar] 从备份恢复失败：${backupPath}（${errMsg(e)}）`);
      return false;
    }
  }
}
