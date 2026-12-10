import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer } from 'ws';
import { describe, expect, it } from 'vitest';
import { MCP_SERVER_VERSION, MCP_SERVICE_NAME, TOOL_NAMES } from '../src';
import { startHarness, textJson, waitFor } from './helpers';

// stdio 入口冒烟：真实启动 dist/bin/mcp.js（node 子进程），经 stdin/stdout 走 JSON-RPC。
// 环境变量清空 PATH / ANDROID_*，使启动探测找不到 adb（不调用真实 adb，MC-03）。

interface RpcMessage {
  jsonrpc: '2.0';
  id?: number;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

function launch(appData?: string): ReturnType<typeof spawn> {
  const child = spawn(process.execPath, [join(__dirname, '..', 'dist', 'bin', 'mcp.js')], {
    env: { PATH: '', ANDROID_HOME: '', ANDROID_SDK_ROOT: '', APPDATA: appData ?? mkdtempSync(join(tmpdir(), 'adbdeck-appdata-')), HOME: tmpdir(), NODE_NO_WARNINGS: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return child;
}

/** 启动子进程并收集 stderr，等 initialize 应答回来后关闭 stdin、等退出；返回 stderr 全文 */
async function launchAndCollectStderr(appData?: string): Promise<string> {
  const child = launch(appData);
  const stderrText: string[] = [];
  let stdout = '';
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => stderrText.push(chunk));
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => (stdout += chunk));
  const exitCode = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'smoke', version: '0.0.0' } } })}\n`);
  await waitFor(() => stdout.includes('"id":1'));
  child.stdin!.end();
  await Promise.race([exitCode, new Promise<null>((r) => setTimeout(() => r(null), 5_000))]);
  return stderrText.join('');
}

// PRD 4.1.1 / W-03：MCP 服务与桌面端同一口径——客户端设置里已配置的 adbPath 优先于自动探测（Gate 2 W-03）。
describe('MCP 启动读取客户端设置的 adbPath（与桌面端同口径）', () => {
  it('settings.json 有 adbPath 且文件存在 → 以该路径创建核心（stderr 记一行来源）', async () => {
    const appData = mkdtempSync(join(tmpdir(), 'adbdeck-appdata-'));
    mkdirSync(join(appData, 'adbdeck'), { recursive: true });
    writeFileSync(join(appData, 'adbdeck', 'settings.json'), JSON.stringify({ adbPath: process.execPath }), 'utf8');
    const stderr = await launchAndCollectStderr(appData);
    expect(stderr).toContain(`adb path from client settings: ${process.execPath}`);
    expect(stderr).not.toContain('ADB_ENV_NOT_FOUND');
  });

  it('adbPath 指向不存在的文件 → 忽略客户端设置，回退自动探测', async () => {
    const appData = mkdtempSync(join(tmpdir(), 'adbdeck-appdata-'));
    mkdirSync(join(appData, 'adbdeck'), { recursive: true });
    writeFileSync(join(appData, 'adbdeck', 'settings.json'), JSON.stringify({ adbPath: join(appData, 'nope.exe') }), 'utf8');
    const stderr = await launchAndCollectStderr(appData);
    expect(stderr).not.toContain('adb path from client settings');
    expect(stderr).toContain('adb unavailable: ADB_ENV_NOT_FOUND');
  });
});

describe('MC-04 / MC-06：stdio 入口可独立运行，stdout 只有协议流量', () => {
  it('initialize + tools/list 经 stdio 返回 23 个工具；stdout 每行均为 JSON-RPC；stdin 关闭后退出码 0', async () => {
    const child = launch();
    const stdoutLines: string[] = [];
    const stderrText: string[] = [];
    let buffer = '';
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      buffer += chunk;
      let idx = buffer.indexOf('\n');
      while (idx >= 0) {
        stdoutLines.push(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
        idx = buffer.indexOf('\n');
      }
    });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (chunk: string) => stderrText.push(chunk));

    const exitCode = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    const messages = (): RpcMessage[] => stdoutLines.map((l) => JSON.parse(l) as RpcMessage);

    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'smoke', version: '0.0.0' } } })}\n`);
    await waitFor(() => messages().some((m) => m.id === 1));
    const init = messages().find((m) => m.id === 1)!;
    expect(init.error).toBeUndefined();
    expect(init.result).toMatchObject({ serverInfo: { name: MCP_SERVICE_NAME, version: MCP_SERVER_VERSION }, capabilities: { tools: {} } });

    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    await waitFor(() => messages().some((m) => m.id === 2));
    const tools = (messages().find((m) => m.id === 2)!.result!.tools as Array<{ name: string }>).map((t) => t.name);
    expect(tools).toEqual([...TOOL_NAMES]);
    expect(tools).toHaveLength(23);

    // stdout 每一行都能被解析为 JSON-RPC（MC-06：没有日志混入）
    for (const line of stdoutLines) expect(() => JSON.parse(line)).not.toThrow();

    child.stdin!.end();
    const code = await Promise.race([exitCode, new Promise<null>((r) => setTimeout(() => r(null), 5_000))]);
    expect(code).toBe(0);
    // 启动探测结果写 stderr
    expect(stderrText.join('')).toContain('adb unavailable: ADB_ENV_NOT_FOUND');
  });
});

describe('MC-04：通道在线 / 离线时工具结果一致（桌面端只是尽力而为）', () => {
  it('桌面端在线：事件经通道送达；桌面端离线：同一工具返回完全相同的结果', async () => {
    // ① 桌面端在线（进程内 ws 服务端）
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => wss.on('listening', resolve));
    const port = (wss.address() as { port: number }).port;
    const frames: Array<{ type: string }> = [];
    wss.on('connection', (socket) => {
      socket.on('message', (data) => frames.push(JSON.parse(data.toString()) as { type: string }));
    });
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-hub-'));
    writeFileSync(join(dir, 'hub.json'), JSON.stringify({ protocol: 1, port, token: 'smoke', pid: 1 }), 'utf8');
    const online = await startHarness({ discoveryFile: join(dir, 'hub.json') });
    online.fake.on('-s S1 shell -T echo hi', () => ({ stdout: 'hi\n' }));
    const onlineResult = await online.call('shell_run_command', { serial: 'S1', command: 'echo hi' });
    await waitFor(() => frames.length >= 2);
    expect(frames.map((f) => f.type)).toEqual(['hub.hello', 'hub.event.command']);
    expect(online.hub.stats.pushed).toBe(1);
    await online.close();
    await new Promise<void>((resolve) => wss.close(() => resolve()));

    // ② 桌面端离线（无发现文件）：结果相同，推送被静默丢弃
    const offline = await startHarness({ discoveryFile: join(dir, 'missing-hub.json') });
    offline.fake.on('-s S1 shell -T echo hi', () => ({ stdout: 'hi\n' }));
    const offlineResult = await offline.call('shell_run_command', { serial: 'S1', command: 'echo hi' });
    expect(offlineResult.isError).toBeUndefined();
    expect(stripVolatile(textJson(offlineResult))).toEqual(stripVolatile(textJson(onlineResult)));
    expect(offline.hub.stats).toMatchObject({ attempted: 1, pushed: 0, dropped: 1 });
    await offline.close();
  });

  it('截图双投递：在线时通道帧含 pngBase64；离线时 image 仍返回调用方', async () => {
    // 签名 + IHDR + 4 个填充字节 + IEND 结束块（核心会校验文件完整）
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 8, 0, 0, 0, 8, 0, 0, 0, 0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve) => wss.on('listening', resolve));
    const port = (wss.address() as { port: number }).port;
    const frames: Array<{ type: string; event: { payload: Record<string, unknown> } }> = [];
    wss.on('connection', (socket) => {
      socket.on('message', (data) => frames.push(JSON.parse(data.toString()) as (typeof frames)[number]));
    });
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-hub-'));
    writeFileSync(join(dir, 'hub.json'), JSON.stringify({ protocol: 1, port, token: 'smoke' }), 'utf8');
    const online = await startHarness({ discoveryFile: join(dir, 'hub.json') });
    online.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: png }));
    const r = await online.call('screen_take_screenshot', { serial: 'S1' });
    await waitFor(() => frames.length >= 2);
    const frame = frames.find((f) => f.type === 'hub.event.screenshot')!;
    expect(frame.event.payload.pngBase64).toBe(Buffer.from(png).toString('base64'));
    expect(frame.event.payload).toMatchObject({ width: 8, height: 8, bytes: png.length });
    expect(r.content[0]!.data).toBe(Buffer.from(png).toString('base64'));
    await online.close();
    await new Promise<void>((resolve) => wss.close(() => resolve()));

    const offline = await startHarness({ discoveryFile: join(dir, 'nope.json') });
    offline.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: png }));
    const r2 = await offline.call('screen_take_screenshot', { serial: 'S1' });
    expect(r2.isError).toBeUndefined();
    expect(r2.content[0]).toMatchObject({ type: 'image', data: Buffer.from(png).toString('base64') });
    expect(offline.hub.stats.dropped).toBe(1);
    await offline.close();
  });
});

/** 去掉每次调用必然不同的字段（id / 时间 / 耗时）后比较 */
function stripVolatile(result: Record<string, unknown>): Record<string, unknown> {
  const { id, startedAt, durationMs, ...rest } = result as Record<string, unknown> & { id?: unknown; startedAt?: unknown; durationMs?: unknown };
  return rest;
}
