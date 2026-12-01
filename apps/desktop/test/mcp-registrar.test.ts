import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { McpRegistrar, NODE_PLACEHOLDER, backupPathFor, parseBackupTimestamp } from '../src/main/services/mcp-registrar';
import { type FsPort, nodeFs } from '../src/main/services/fs-port';
import { resolveNodePath } from '../src/main/services/node-resolver';

// P-04 / EC-05：注册器在临时「用户目录」上测试，不触碰真实 AI 工具配置
const SERVER = 'adbdeck-mcp';
const MCP_BIN = 'D:/repo/packages/mcp-server/dist/bin/mcp.js';
const NODE = 'C:/Program Files/nodejs/node.exe';
// 用本地时间构造，保证 .bak-<yyyyMMddHHmmss> 与时区无关
const NOW = () => new Date(2026, 11, 1, 10, 20, 30);

let home = '';
const paths = {
  zcode: () => join(home, '.zcode', 'cli', 'config.json'),
  cursor: () => join(home, '.cursor', 'mcp.json'),
  codex: () => join(home, '.codex', 'config.toml'),
};

const make = (fs: FsPort = nodeFs, resolveNode: () => Promise<string | null> = async () => NODE) =>
  new McpRegistrar({ homeDir: home, serverName: SERVER, mcpBinPath: MCP_BIN, fs, now: NOW, resolveNode });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'adbdeck-reg-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const write = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

const ENTRY = { command: NODE, args: [MCP_BIN] };
const TOML_BLOCK = `[mcp_servers.${SERVER}]\ncommand = "${NODE}"\nargs = ["${MCP_BIN}"]\n`;

describe('McpRegistrar · 注册状态检测（INV-08）', () => {
  it('固定顺序 zcode / cursor / codex；文件不存在 → missing，expected 为当前安装条目', async () => {
    const list = await make().status();
    expect(list.map((r) => r.tool)).toEqual(['zcode', 'cursor', 'codex']);
    for (const r of list) {
      expect(r.status).toBe('missing');
      expect(r.exists).toBe(false);
      expect(r.expectedCommand).toBe(NODE);
      expect(r.expectedArgs).toEqual([MCP_BIN]);
      expect(r.error).toBeNull();
    }
    expect(list[0].configPath).toBe(paths.zcode());
    expect(list[1].configPath).toBe(paths.cursor());
    expect(list[2].configPath).toBe(paths.codex());
  });

  it('有条目且与安装一致 → registered；不一致 → stale；文件存在但无条目 → missing', async () => {
    write(
      paths.cursor(),
      JSON.stringify({ mcpServers: { [SERVER]: ENTRY, other: { command: 'x' } }, theme: 'dark' }, null, 2),
    );
    write(paths.zcode(), JSON.stringify({ mcp: { servers: { [SERVER]: { command: 'old-node', args: [MCP_BIN] } } } }));
    write(paths.codex(), 'model = "gpt"\n\n[mcp_servers.other]\ncommand = "x"\n');
    const list = await make().status();
    expect(list[0]).toMatchObject({ tool: 'zcode', status: 'stale', exists: true, command: 'old-node', args: [MCP_BIN] });
    expect(list[1]).toMatchObject({ tool: 'cursor', status: 'registered', exists: true });
    expect(list[2]).toMatchObject({ tool: 'codex', status: 'missing', exists: true });
  });

  it('不可读 / JSON 损坏 / TOML 语法错误 / TOML 不支持的写法 → failed + 对应码', async () => {
    write(paths.zcode(), '{ not json');
    write(paths.codex(), 'model = "gpt"\nsaved = 2024-01-01T00:00:00Z\n');
    write(paths.cursor(), JSON.stringify({ mcpServers: { [SERVER]: ENTRY } }));
    const unreadable: FsPort = {
      ...nodeFs,
      readFile: async (p) => {
        if (p === paths.cursor()) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        return nodeFs.readFile(p);
      },
    };
    const list = await make(unreadable).status();
    expect(list[0]).toMatchObject({ status: 'failed', error: { code: 'MCP_CONFIG_INVALID' } });
    expect(list[1]).toMatchObject({ status: 'failed', error: { code: 'MCP_CONFIG_UNREADABLE' } });
    expect(list[2]).toMatchObject({ status: 'failed', error: { code: 'MCP_CONFIG_UNSUPPORTED' } });
  });
});

describe('McpRegistrar · 一键注册 JSON（zcode / cursor）', () => {
  it('写前备份（.bak-<时间戳>）、只增改本服务条目、其他键原样保留、条目只写 command / args', async () => {
    const original = {
      theme: 'dark',
      mcp: { servers: { other: { command: 'node', args: ['o.js'], env: { A: '1' } } } },
      shortcuts: { open: 'ctrl+o' },
    };
    write(paths.zcode(), JSON.stringify(original, null, 2));
    const r = await make().register(['zcode']);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ tool: 'zcode', status: 'registered', configPath: paths.zcode(), backupAt: NOW().toISOString() });
    const backup = `${paths.zcode()}.bak-20261201102030`;
    expect(r[0].backupPath).toBe(backup);
    expect(existsSync(backup)).toBe(true);
    expect(JSON.parse(readFileSync(backup, 'utf8'))).toEqual(original);
    const after = JSON.parse(readFileSync(paths.zcode(), 'utf8'));
    expect(after.theme).toBe('dark');
    expect(after.shortcuts).toEqual(original.shortcuts);
    expect(after.mcp.servers.other).toEqual(original.mcp.servers.other);
    expect(after.mcp.servers[SERVER]).toEqual(ENTRY);
    expect(readFileSync(paths.zcode(), 'utf8').endsWith('\n')).toBe(true);
    // 注册后状态为 registered，备份路径可从目录推导
    const st = await make().status();
    expect(st[0]).toMatchObject({ status: 'registered', backupPath: backup });
  });

  it('cursor：无 mcpServers 时新建该键；文件不存在时不创建（状态 missing）', async () => {
    write(paths.cursor(), JSON.stringify({ other: 1 }));
    const [r] = await make().register(['cursor']);
    expect(r).toMatchObject({ status: 'registered' });
    expect(JSON.parse(readFileSync(paths.cursor(), 'utf8'))).toEqual({ other: 1, mcpServers: { [SERVER]: ENTRY } });
    const [missing] = await make().register(['zcode']);
    expect(missing).toMatchObject({ status: 'missing', configPath: paths.zcode() });
    expect(existsSync(paths.zcode())).toBe(false);
  });

  it('已注册且一致 → 幂等成功，不写不备份', async () => {
    write(paths.cursor(), JSON.stringify({ mcpServers: { [SERVER]: ENTRY } }));
    const [r] = await make().register(['cursor']);
    expect(r).toMatchObject({ status: 'registered' });
    expect(r.backupPath).toBeUndefined();
    expect(readdirSync(join(home, '.cursor'))).toEqual(['mcp.json']);
  });
});

describe('McpRegistrar · 一键注册 TOML（codex）', () => {
  it('替换本服务表块（含相邻子表 .env），其他字节（注释、格式）不动', async () => {
    const original = [
      '# 我的 Codex 配置',
      'model = "gpt-5"',
      '',
      '[mcp_servers]',
      'other = { command = "node", args = ["o.js"] }',
      '',
      '[mcp_servers.adbdeck-mcp]',
      '# 旧条目',
      'command = "old-node"',
      'args = ["old.js"]',
      '',
      '[mcp_servers.adbdeck-mcp.env]',
      'TOKEN = "secret"',
      '',
      '[after]',
      'k = 1',
    ].join('\n');
    write(paths.codex(), original);
    const [r] = await make().register(['codex']);
    expect(r).toMatchObject({ status: 'registered', backupPath: `${paths.codex()}.bak-20261201102030` });
    expect(readFileSync(`${paths.codex()}.bak-20261201102030`, 'utf8')).toBe(original);
    const after = readFileSync(paths.codex(), 'utf8');
    const head = original.slice(0, original.indexOf('[mcp_servers.adbdeck-mcp]'));
    const tail = original.slice(original.indexOf('[after]'));
    expect(after.startsWith(head)).toBe(true);
    expect(after.endsWith(tail)).toBe(true);
    expect(after).toContain(TOML_BLOCK);
    expect(after).not.toContain('old-node');
    expect(after).not.toContain('TOKEN');
    // 结果可解析且条目正确
    const st = await make().status();
    expect(st[2]).toMatchObject({ status: 'registered' });
  });

  it('不存在时在文件末尾追加（空行分隔）；空文件直接写入；Windows 路径反斜杠被转义', async () => {
    write(paths.codex(), 'model = "gpt"');
    await make().register(['codex']);
    expect(readFileSync(paths.codex(), 'utf8')).toBe(`model = "gpt"\n\n${TOML_BLOCK}`);
    write(paths.codex(), '');
    const [r] = await make(nodeFs, async () => 'C:\\nodejs\\node.exe').register(['codex']);
    expect(r.status).toBe('registered');
    expect(readFileSync(paths.codex(), 'utf8')).toBe('[mcp_servers.adbdeck-mcp]\ncommand = "C:\\\\nodejs\\\\node.exe"\nargs = ["D:/repo/packages/mcp-server/dist/bin/mcp.js"]\n');
    // 反斜杠路径的条目同样能被识别为 registered（转义可逆）
    expect((await make(nodeFs, async () => 'C:\\nodejs\\node.exe').status())[2].status).toBe('registered');
  });

  it('条目以点分键 / 行内表定义 → MCP_CONFIG_UNSUPPORTED，不写入', async () => {
    for (const text of ['mcp_servers.adbdeck-mcp.command = "x"\nmcp_servers.adbdeck-mcp.args = []\n', '[mcp_servers]\nadbdeck-mcp = { command = "x", args = [] }\n']) {
      write(paths.codex(), text);
      const [r] = await make().register(['codex']);
      expect(r).toMatchObject({ status: 'failed', error: { code: 'MCP_CONFIG_UNSUPPORTED' } });
      expect(readFileSync(paths.codex(), 'utf8')).toBe(text);
      expect(readdirSync(join(home, '.codex'))).toEqual(['config.toml']);
    }
  });

  it('损坏文件不写：JSON 语法错误 → MCP_CONFIG_INVALID；无备份产生', async () => {
    write(paths.zcode(), '{ broken');
    const [r] = await make().register(['zcode']);
    expect(r).toMatchObject({ status: 'failed', error: { code: 'MCP_CONFIG_INVALID' } });
    expect(readFileSync(paths.zcode(), 'utf8')).toBe('{ broken');
    expect(readdirSync(join(home, '.zcode', 'cli'))).toEqual(['config.json']);
  });
});

describe('McpRegistrar · 失败路径（P-04）', () => {
  it('任一未知工具即整体拒绝（MCP_TOOL_UNKNOWN），不写任何文件；空列表 SYS_ARG_INVALID', async () => {
    write(paths.cursor(), JSON.stringify({ mcpServers: {} }));
    const before = readFileSync(paths.cursor(), 'utf8');
    await expect(make().register(['cursor', 'windsurf' as never])).rejects.toMatchObject({ code: 'MCP_TOOL_UNKNOWN' });
    await expect(make().register([])).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
    expect(readFileSync(paths.cursor(), 'utf8')).toBe(before);
  });

  it('找不到 Node → failed MCP_NODE_NOT_FOUND，未写入', async () => {
    write(paths.cursor(), JSON.stringify({ mcpServers: {} }));
    const [r] = await make(nodeFs, async () => null).register(['cursor']);
    expect(r).toMatchObject({ status: 'failed', error: { code: 'MCP_NODE_NOT_FOUND' } });
    expect(JSON.parse(readFileSync(paths.cursor(), 'utf8'))).toEqual({ mcpServers: {} });
  });

  it('备份失败 → MCP_BACKUP_FAILED，未写入', async () => {
    write(paths.cursor(), JSON.stringify({ mcpServers: { keep: { command: 'k' } } }));
    const fs: FsPort = {
      ...nodeFs,
      copyFile: async () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    };
    const [r] = await make(fs).register(['cursor']);
    expect(r).toMatchObject({ status: 'failed', error: { code: 'MCP_BACKUP_FAILED' } });
    expect(JSON.parse(readFileSync(paths.cursor(), 'utf8'))).toEqual({ mcpServers: { keep: { command: 'k' } } });
    expect(readdirSync(join(home, '.cursor'))).toEqual(['mcp.json']);
  });

  it('写入失败（重命名被拒）→ MCP_WRITE_FAILED，原文件完整、无临时文件残留', async () => {
    const original = JSON.stringify({ mcpServers: { keep: { command: 'k' } } }, null, 2);
    write(paths.cursor(), original);
    const fs: FsPort = {
      ...nodeFs,
      rename: async () => {
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      },
    };
    const [r] = await make(fs).register(['cursor']);
    expect(r).toMatchObject({ status: 'failed', error: { code: 'MCP_WRITE_FAILED' } });
    expect(readFileSync(paths.cursor(), 'utf8')).toBe(original);
    expect(readdirSync(join(home, '.cursor')).filter((f) => f.includes('.tmp-'))).toEqual([]);
    // 备份已生成（写前必有备份）
    expect(readdirSync(join(home, '.cursor')).some((f) => f.startsWith('mcp.json.bak-'))).toBe(true);
  });

  it('写入后复读不一致 → MCP_VALIDATION_FAILED，回滚到原文件', async () => {
    const original = JSON.stringify({ mcpServers: { keep: { command: 'k' } } }, null, 2);
    write(paths.cursor(), original);
    let renames = 0;
    const fs: FsPort = {
      ...nodeFs,
      rename: async (from, to) => {
        renames += 1;
        // 第一次写入（临时文件 → 目标）被外部程序破坏成别的内容；之后的回滚正常
        if (renames === 1) {
          writeFileSync(to, '{ "mcpServers": { "adbdeck-mcp": { "command": "tampered" } } }');
          await nodeFs.unlink(from);
          return;
        }
        return nodeFs.rename(from, to);
      },
    };
    const [r] = await make(fs).register(['cursor']);
    expect(r).toMatchObject({ status: 'failed', error: { code: 'MCP_VALIDATION_FAILED' } });
    expect(readFileSync(paths.cursor(), 'utf8')).toBe(original);
  });

  it('各工具互不影响：第一个失败不阻断后续工具', async () => {
    write(paths.zcode(), '{ broken');
    write(paths.cursor(), JSON.stringify({ mcpServers: {} }));
    const r = await make().register(['zcode', 'cursor']);
    expect(r[0]).toMatchObject({ status: 'failed', error: { code: 'MCP_CONFIG_INVALID' } });
    expect(r[1]).toMatchObject({ status: 'registered' });
  });
});

describe('McpRegistrar · 导出片段', () => {
  it('JSON 片段只含本服务条目；TOML 片段为表块；未找到 Node 时占位并附 warning', async () => {
    const reg = make();
    const z = await reg.exportFragment('zcode');
    expect(z.data.format).toBe('json');
    expect(JSON.parse(z.data.fragment)).toEqual({ mcp: { servers: { [SERVER]: ENTRY } } });
    expect(z.warning).toBeUndefined();
    const c = await reg.exportFragment('cursor');
    expect(JSON.parse(c.data.fragment)).toEqual({ mcpServers: { [SERVER]: ENTRY } });
    const t = await reg.exportFragment('codex');
    expect(t.data.format).toBe('toml');
    expect(t.data.fragment).toBe(TOML_BLOCK);
    const noNode = await make(nodeFs, async () => null).exportFragment('codex');
    expect(noNode.data.entry.command).toBe(NODE_PLACEHOLDER);
    expect(noNode.warning?.code).toBe('MCP_NODE_NOT_FOUND');
    await expect(reg.exportFragment('nope' as never)).rejects.toMatchObject({ code: 'MCP_TOOL_UNKNOWN' });
  });
});

describe('McpRegistrar · 辅助函数', () => {
  it('备份文件名时间戳为本地时间，且可还原', () => {
    const p = backupPathFor('C:/x/mcp.json', new Date(2026, 11, 1, 10, 20, 30));
    expect(p).toBe('C:/x/mcp.json.bak-20261201102030');
    expect(parseBackupTimestamp('C:/x/mcp.json.bak-20261201102030')).toBe(new Date(2026, 11, 1, 10, 20, 30).toISOString());
    expect(parseBackupTimestamp('C:/x/mcp.json')).toBeNull();
  });

  it('resolveNodePath 在 PATH 各目录按名查找 node.exe / node（不 spawn）', async () => {
    const dirs = ['/opt/node/bin', '/usr/bin'];
    const files = new Set([join(dirs[0], 'node.exe'), join(dirs[1], 'node'), join(dirs[1], 'other')]);
    const fs: FsPort = {
      ...nodeFs,
      stat: async (p) => {
        if (!files.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return { isFile: () => true, isDirectory: () => false };
      },
    };
    const PATH = [`"/missing dir"`, ...dirs].join(delimiter);
    expect(await resolveNodePath({ env: { PATH }, fs })).toBe(join(dirs[0], 'node.exe'));
    expect(await resolveNodePath({ env: { PATH: dirs[1] }, fs })).toBe(join(dirs[1], 'node'));
    expect(await resolveNodePath({ env: { PATH: '/bin' }, fs })).toBeNull();
    expect(await resolveNodePath({ env: {}, fs })).toBeNull();
  });
});
