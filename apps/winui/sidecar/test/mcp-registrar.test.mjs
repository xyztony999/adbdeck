// MCP 注册器迁移测试（批次②③，IPC 契约 4.3 注册子流程 / O-5）：mcp.status / mcp.register / mcp.export。
// 注册器的 homeDir 经注入模块指向临时目录内的 home/——绝不读写真实 AI 工具配置（WC-04 / P-04）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startSidecar, cleanupAll, connectHubClient } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

async function startWithClient(options = {}) {
  const sidecar = await startSidecar(options);
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });
  return { sidecar, discovery, client, home: join(sidecar.configDir, 'home') };
}

test('mcp.status：三家工具逐一检查；配置不存在 → status=missing（IPC-6：不创建文件）', async () => {
  const { home, client } = await startWithClient();
  mkdirSync(home, { recursive: true });
  const res = await client.request('mcp.status');
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.deepEqual(res.data.map((r) => r.tool), ['zcode', 'cursor', 'codex'], '固定顺序 zcode / cursor / codex');
  for (const record of res.data) {
    assert.equal(record.status, 'missing');
    assert.equal(record.exists, false);
    assert.ok(record.configPath.startsWith(home), `configPath 在注入主目录下：${record.configPath}`);
    assert.match(record.expectedCommand, /node(\.exe)?$/, 'expectedCommand 为系统 Node 绝对路径');
    assert.match(record.expectedArgs[0], /mcp\.js$/);
  }
  assert.equal(readdirSync(home).length, 0, 'status 只读，不创建任何文件');
});

test('mcp.register：zcode（JSON）注册 → registered + 备份 + 只增改本服务条目；重复注册幂等', async () => {
  const { home, client } = await startWithClient();
  // 预置用户的既有配置（含一条其他服务，验证只增改本条）
  const zcodeDir = join(home, '.zcode', 'cli');
  mkdirSync(zcodeDir, { recursive: true });
  const original = `${JSON.stringify({ mcp: { servers: { other: { command: 'uvx', args: ['foo'] } } } }, null, 2)}\n`;
  writeFileSync(join(zcodeDir, 'config.json'), original, 'utf8');

  const res = await client.request('mcp.register', { tools: ['zcode'] });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  const item = res.data[0];
  assert.equal(item.tool, 'zcode');
  assert.equal(item.status, 'registered');
  assert.ok(item.backupPath, '写入前必有备份');
  assert.ok(existsBackup(join(zcodeDir), item.backupPath), '备份文件在原文件旁');
  const after = JSON.parse(readFileSync(join(zcodeDir, 'config.json'), 'utf8'));
  const entry = after.mcp.servers['adbdeck-mcp'];
  assert.match(entry.command, /node(\.exe)?$/, '注册条目 command 为系统 Node');
  assert.match(entry.args[0], /mcp\.js$/, '注册条目 args 指向 mcp.js');
  assert.deepEqual(after.mcp.servers.other, { command: 'uvx', args: ['foo'] }, '用户既有条目原样保留');

  // 再注册：条目已相同 → registered（幂等，无新备份）
  const res2 = await client.request('mcp.register', { tools: ['zcode'] });
  assert.equal(res2.data[0].status, 'registered');
  assert.equal(res2.data[0].backupPath, undefined, '幂等注册不产生新备份');
});

function existsBackup(dir, backupPath) {
  if (!backupPath) return false;
  try {
    readFileSync(backupPath, 'utf8');
    return true;
  } catch {
    return false;
  }
}

test('mcp.register：codex（TOML）注册保留注释与格式（定点编辑，IPC-3）', async () => {
  const { home, client } = await startWithClient();
  const codexDir = join(home, '.codex');
  mkdirSync(codexDir, { recursive: true });
  const original = [
    '# 顶层注释：用户手写',
    'model = "gpt-5"',
    '',
    '[mcp_servers.other]',
    'command = "uvx"',
    'args = ["foo"]',
    '',
  ].join('\n');
  writeFileSync(join(codexDir, 'config.toml'), original, 'utf8');

  const res = await client.request('mcp.register', { tools: ['codex'] });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data[0].status, 'registered');
  const text = readFileSync(join(codexDir, 'config.toml'), 'utf8');
  assert.match(text, /# 顶层注释：用户手写/, '注释保留');
  assert.match(text, /model = "gpt-5"/, '既有键保留');
  assert.match(text, /\[mcp_servers\.adbdeck-mcp\]/, '本服务表块写入');
  assert.match(text, /command = ".*node.*"/, 'command 为系统 Node');
  assert.match(text, /mcp\.js/, 'args 指向 mcp.js');
  assert.match(text, /\[mcp_servers\.other\]/, '其他服务条目保留');
});

test('mcp.register：任一未知工具即整体拒绝（不写任何文件，MCP_TOOL_UNKNOWN）', async () => {
  const { home, client } = await startWithClient();
  const zcodeDir = join(home, '.zcode', 'cli');
  mkdirSync(zcodeDir, { recursive: true });
  writeFileSync(join(zcodeDir, 'config.json'), '{"mcp":{"servers":{}}}', 'utf8');
  const res = await client.request('mcp.register', { tools: ['zcode', 'nope'] });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'MCP_TOOL_UNKNOWN');
  const after = readFileSync(join(zcodeDir, 'config.json'), 'utf8');
  assert.equal(JSON.parse(after).mcp.servers['adbdeck-mcp'], undefined, '整体拒绝：未写入');
});

test('mcp.register：配置文件不存在 → missing（IPC-6：保守写入面，不创建）', async () => {
  const { home, client } = await startWithClient();
  mkdirSync(join(home, '.cursor'), { recursive: true });
  const res = await client.request('mcp.register', { tools: ['cursor'] });
  assert.equal(res.ok, true);
  assert.equal(res.data[0].status, 'missing');
  assert.equal(res.data[0].configPath, join(home, '.cursor', 'mcp.json'));
  assert.equal(existsSync(join(home, '.cursor', 'mcp.json')), false, '未创建配置文件');
});

test('mcp.register：TOML 解析失败 → failed + MCP_CONFIG_INVALID，不写入', async () => {
  const { home, client } = await startWithClient();
  const codexDir = join(home, '.codex');
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(join(codexDir, 'config.toml'), 'not = [broken', 'utf8');
  const res = await client.request('mcp.register', { tools: ['codex'] });
  assert.equal(res.ok, true, `失败以记录内 status=failed 表达：${JSON.stringify(res)}`);
  assert.equal(res.data[0].status, 'failed');
  assert.equal(res.data[0].error.code, 'MCP_CONFIG_INVALID');
  assert.equal(readFileSync(join(codexDir, 'config.toml'), 'utf8'), 'not = [broken', '原文件未被改动');
});

test('mcp.export：导出片段（format / fragment / entry），tools 未知 → MCP_TOOL_UNKNOWN', async () => {
  const { client } = await startWithClient();
  const res = await client.request('mcp.export', { tool: 'cursor' });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.format, 'json');
  assert.match(res.data.fragment, /mcpServers/);
  assert.deepEqual(res.data.entry.args.filter((a) => a.endsWith('mcp.js')).length, 1, 'entry.args 指向 mcp.js');
  assert.equal(typeof res.data.entry.command, 'string');

  const bad = await client.request('mcp.export', { tool: 'nope' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'MCP_TOOL_UNKNOWN');
});
