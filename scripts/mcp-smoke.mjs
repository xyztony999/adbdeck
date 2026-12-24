#!/usr/bin/env node
// MCP 冒烟：用 stdio 拉起 MCP 服务，走一遍 initialize → tools/list → device_list_devices；
// 给了 --serial 时再对这台设备截图并存成 PNG。用来在不开 AI 客户端的情况下验证「MCP 服务 ↔ 真实 adb ↔ 设备」这条链路。
//
// 用法（仓库根执行，先 pnpm run build）：
//   node scripts/mcp-smoke.mjs                       # 只列设备
//   node scripts/mcp-smoke.mjs --serial ABC123       # 列设备 + 截图
//   node scripts/mcp-smoke.mjs --serial ABC123 --screenshot shot.png --shell "getprop ro.product.model"
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { LATEST_PROTOCOL_VERSION } = require('@modelcontextprotocol/sdk/types.js');
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entry = resolve(repoRoot, 'packages', 'mcp-server', 'dist', 'bin', 'mcp.js');

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const serial = opt('--serial');
const screenshotPath = opt('--screenshot') ?? (serial ? resolve(repoRoot, 'mcp-smoke-shot.png') : undefined);
const shell = opt('--shell');

const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'] });
child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => process.stderr.write(`[mcp stderr] ${chunk}`));

let buffer = '';
const pending = new Map();
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let idx = buffer.indexOf('\n');
  while (idx >= 0) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    idx = buffer.indexOf('\n');
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

let nextId = 1;
const request = (method, params) =>
  new Promise((resolveRequest, reject) => {
    const id = nextId++;
    pending.set(id, (msg) => (msg.error ? reject(new Error(`${method}: ${JSON.stringify(msg.error)}`)) : resolveRequest(msg.result)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`${method}: 30 s 内无应答`));
      }
    }, 30_000);
  });

const textOf = (result) => (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');

try {
  const init = await request('initialize', { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'adbdeck-mcp-smoke', version: '0.0.0' } });
  console.log(`server: ${init.serverInfo.name} ${init.serverInfo.version}`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  const list = await request('tools/list', {});
  console.log(`tools: ${list.tools.length} 个`);
  console.log(`  ${list.tools.map((t) => t.name).join(', ')}`);

  const devices = await request('tools/call', { name: 'device_list_devices', arguments: {} });
  console.log('device_list_devices →');
  console.log(textOf(devices));
  if (devices.isError) throw new Error('device_list_devices 返回 isError');

  if (shell) {
    const r = await request('tools/call', { name: 'shell_run_command', arguments: { serial, command: shell } });
    console.log(`shell_run_command("${shell}") →`);
    console.log(textOf(r));
    if (r.isError) throw new Error('shell_run_command 返回 isError');
  }

  if (serial && screenshotPath) {
    const shot = await request('tools/call', { name: 'screen_take_screenshot', arguments: { serial } });
    if (shot.isError) {
      console.log('screen_take_screenshot →');
      console.log(textOf(shot));
      throw new Error('screen_take_screenshot 返回 isError');
    }
    const image = (shot.content ?? []).find((c) => c.type === 'image');
    if (!image) throw new Error('截图结果里没有 image 块');
    writeFileSync(resolve(screenshotPath), Buffer.from(image.data, 'base64'));
    console.log(`screen_take_screenshot → 已保存 ${resolve(screenshotPath)}（${image.mimeType}，${Buffer.from(image.data, 'base64').length} 字节）`);
  }
  console.log('OK');
} catch (e) {
  console.error(`FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  child.stdin.end();
}
