// 三家 AI 工具的配置适配器（IPC 契约 3.4.4「工具适配器」；ADR-007）。
// 每家一套：配置路径、格式、条目位置、只增改本服务条目的写法、导出片段。注册器本身不含工具专有内容。
import { dirname, join } from 'node:path';
import type { AiTool, ConfigFormat } from '../../shared/types';
import { type TomlParseResult, type TomlTable, parseTomlSubset } from './toml-subset';
import { type ConfigEditError, type EntrySnapshot, type McpEntry, readTomlEntry, upsertTomlEntry } from './toml-edit';

export type { ConfigEditError, EntrySnapshot, McpEntry } from './toml-edit';

/** inspect：当前条目（不存在 → null）；不可解析 → 错误码（不写入） */
export type InspectResult = { ok: true; entry: EntrySnapshot | null } | ConfigEditError;
export type UpsertResult = { ok: true; text: string } | ConfigEditError;

export interface ToolAdapter {
  readonly tool: AiTool;
  readonly format: ConfigFormat;
  /** 相对用户目录的配置路径（posix 分隔符） */
  readonly relativeConfigPath: string;
  /** 解析并读取当前本服务条目 */
  inspect(text: string): InspectResult;
  /** 只增改本服务条目，其他内容保持不变 */
  upsert(text: string, entry: McpEntry): UpsertResult;
  /** 导出片段（供复制 / 保存） */
  fragment(entry: McpEntry): string;
}

export const toConfigPath = (homeDir: string, relativeConfigPath: string): string => join(homeDir, ...relativeConfigPath.split('/'));
export const configDirOf = (configPath: string): string => dirname(configPath);

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((a) => typeof a === 'string');

const invalid = (message: string): ConfigEditError => ({ ok: false, code: 'MCP_CONFIG_INVALID', message });

const snapshotOf = (raw: Record<string, unknown> | undefined): EntrySnapshot | null =>
  raw === undefined ? null : { command: typeof raw.command === 'string' ? raw.command : null, args: isStringArray(raw.args) ? raw.args : null };

const entryOf = (entry: McpEntry): Record<string, unknown> => ({ command: entry.command, args: entry.args });

/** 定位 JSON 中的 servers 容器（只读；不存在 → ok 且 servers 为 undefined） */
function locateJsonServers(obj: Record<string, unknown>, rootKey: string | null, serversKey: string): { ok: true; servers?: Record<string, unknown> } | ConfigEditError {
  let container: Record<string, unknown> = obj;
  if (rootKey) {
    const root = obj[rootKey];
    if (root !== undefined && root !== null) {
      if (!isPlainObject(root)) return invalid(`「${rootKey}」须为对象`);
      container = root;
    }
  }
  const servers = container[serversKey];
  if (servers === undefined || servers === null) return { ok: true };
  if (!isPlainObject(servers)) return invalid(`「${serversKey}」须为对象`);
  return { ok: true, servers };
}

/** JSON 适配器（zcode：mcp.servers.<name>；cursor：mcpServers.<name>）：JSON.parse / JSON.stringify(…, null, 2)，只写 command / args */
function createJsonAdapter(tool: AiTool, relativeConfigPath: string, rootKey: string | null, serversKey: string, serverName: string): ToolAdapter {
  const parseJson = (text: string): { ok: true; obj: Record<string, unknown> } | ConfigEditError => {
    let obj: unknown;
    try {
      obj = JSON.parse(text);
    } catch (e) {
      return invalid(`JSON 解析失败：${e instanceof Error ? e.message : String(e)}`);
    }
    return isPlainObject(obj) ? { ok: true, obj } : invalid('配置文件根节点须为对象');
  };

  return {
    tool,
    format: 'json',
    relativeConfigPath,
    inspect: (text) => {
      const parsed = parseJson(text);
      if (!parsed.ok) return parsed;
      const located = locateJsonServers(parsed.obj, rootKey, serversKey);
      if (!located.ok) return located;
      const raw = located.servers ? located.servers[serverName] : undefined;
      if (raw !== undefined && !isPlainObject(raw)) return invalid(`本服务条目「${serverName}」须为对象`);
      return { ok: true, entry: snapshotOf(raw as Record<string, unknown> | undefined) };
    },
    upsert: (text, entry) => {
      const parsed = parseJson(text);
      if (!parsed.ok) return parsed;
      const obj = parsed.obj;
      let container: Record<string, unknown> = obj;
      if (rootKey) {
        const root = obj[rootKey];
        if (isPlainObject(root)) {
          container = root;
        } else {
          if (root !== undefined && root !== null) return invalid(`「${rootKey}」须为对象`);
          container = {};
          obj[rootKey] = container;
        }
      }
      const existing = container[serversKey];
      let servers: Record<string, unknown>;
      if (isPlainObject(existing)) {
        servers = existing;
      } else {
        if (existing !== undefined && existing !== null) return invalid(`「${serversKey}」须为对象`);
        servers = {};
        container[serversKey] = servers;
      }
      servers[serverName] = entryOf(entry);
      return { ok: true, text: `${JSON.stringify(obj, null, 2)}\n` };
    },
    fragment: (entry) => {
      const obj = rootKey ? { [rootKey]: { [serversKey]: { [serverName]: entryOf(entry) } } } : { [serversKey]: { [serverName]: entryOf(entry) } };
      return JSON.stringify(obj, null, 2);
    },
  };
}

/** TOML 适配器（codex：[mcp_servers.<name>]）：子集解析器校验 + 文本块定点编辑，保留注释与格式 */
function createTomlAdapter(tool: AiTool, relativeConfigPath: string, tablePath: string[]): ToolAdapter {
  const parse = (text: string): TomlParseResult => parseTomlSubset(text);
  const describe = (parsed: Extract<TomlParseResult, { ok: false }>): ConfigEditError => ({
    ok: false,
    code: parsed.code,
    message: `${parsed.message}（第 ${parsed.line} 行第 ${parsed.column} 列）`,
  });
  return {
    tool,
    format: 'toml',
    relativeConfigPath,
    inspect: (text) => {
      const parsed = parse(text);
      return parsed.ok ? readTomlEntry(parsed.value, tablePath) : describe(parsed);
    },
    upsert: (text, entry) => {
      const parsed = parse(text);
      return parsed.ok ? upsertTomlEntry(text, parsed, tablePath, entry) : describe(parsed);
    },
    fragment: (entry) => {
      const parsed = parse('');
      if (!parsed.ok) return '';
      const text = upsertTomlEntry('', parsed, tablePath, entry);
      return text.ok ? text.text : '';
    },
  };
}

export const TOOL_CONFIG_PATHS: Record<AiTool, string> = {
  zcode: '.zcode/cli/config.json',
  cursor: '.cursor/mcp.json',
  codex: '.codex/config.toml',
};

/** 固定顺序 zcode / cursor / codex（ai_tool） */
export const createToolAdapters = (serverName: string): ToolAdapter[] => [
  createJsonAdapter('zcode', TOOL_CONFIG_PATHS.zcode, 'mcp', 'servers', serverName),
  createJsonAdapter('cursor', TOOL_CONFIG_PATHS.cursor, null, 'mcpServers', serverName),
  createTomlAdapter('codex', TOOL_CONFIG_PATHS.codex, ['mcp_servers', serverName]),
];
