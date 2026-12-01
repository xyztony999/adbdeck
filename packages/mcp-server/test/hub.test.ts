import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActivityEvent } from '@adbdeck/core';
import { createHubClient, createMemoryLogger, HUB_FRAME_MAX_BYTES, type HubFrame, type HubClient } from '../src';
import { eventFrame, helloFrame, parseDiscovery } from '../src';
import { waitFor } from './helpers';


// 通道客户端降级测试（MC-04 / P-02）：桌面端离线、发现文件缺失 / 损坏、连接失败、被拒、帧超限 → 静默丢弃，永不抛出。
// 「桌面端」用进程内的 ws WebSocketServer 充当（只绑定 127.0.0.1，校验 token）——不涉及 adb / 真机。

interface FakeDesktop {
  port: number;
  token: string;
  frames: HubFrame[];
  connections: number;
  closedWith: number[];
  close(): Promise<void>;
}

async function startFakeDesktop(options: { token: string; rejectWith?: number; welcome?: boolean } = { token: 'secret-token' }): Promise<FakeDesktop> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss.on('listening', resolve));
  const { port } = wss.address() as { port: number };
  const desktop: FakeDesktop = { port, token: options.token, frames: [], connections: 0, closedWith: [], close: () => new Promise((r) => wss.close(() => r())) };
  wss.on('connection', (socket: WebSocket, req) => {
    desktop.connections += 1;
    // 关闭码对被拒与正常连接都记录（token 校验失败时服务端以 4001 关闭）
    socket.on('close', (code) => desktop.closedWith.push(code));
    const url = new URL(req.url ?? '/', 'ws://127.0.0.1');
    const token = url.searchParams.get('token');
    if (token !== options.token) {
      socket.close(options.rejectWith ?? 4001);
      return;
    }
    let helloSeen = false;
    socket.on('message', (data) => {
      const frame = JSON.parse(data.toString()) as HubFrame;
      desktop.frames.push(frame);
      if (frame.type === 'hub.hello' && !helloSeen && options.welcome !== false) {
        helloSeen = true;
        socket.send(JSON.stringify({ v: 1, type: 'hub.welcome', serverVersion: 'test' }));
      }
    });
  });
  return desktop;
}

function tempDiscovery(): { file: string; write(d: { protocol: number; port: number; token: string }): void } {
  const dir = mkdtempSync(join(tmpdir(), 'adbdeck-hub-'));
  const file = join(dir, 'hub.json');
  return { file, write: (d) => writeFileSync(file, JSON.stringify(d), 'utf8') };
}

const inputEvent: ActivityEvent<'input'> = {
  id: 'evt_1',
  type: 'input',
  serial: 'S1',
  source: 'mcp',
  at: '2026-12-01T00:00:00.000Z',
  payload: { inputId: 'in_1', serial: 'S1', inputType: 'tap', args: { x: 1, y: 2 } },
};

const screenshotEvent: ActivityEvent<'screenshot'> = {
  id: 'evt_2',
  type: 'screenshot',
  serial: 'S1',
  source: 'mcp',
  at: '2026-12-01T00:00:00.000Z',
  payload: { screenshotId: 'scr_1', serial: 'S1', width: 1, height: 2, tookMs: 3, bytes: 4 },
};

const SENT_AT = '2026-12-01T10:00:00.000Z';
const clients: HubClient[] = [];
const desktops: FakeDesktop[] = [];
function client(log: ReturnType<typeof createMemoryLogger>, file: () => string, extra: Partial<ConstructorParameters<typeof HubClient>[0]> = {}): HubClient {
  const c = createHubClient({ log, discoveryFile: file, now: () => SENT_AT, pid: 4242, connectTimeoutMs: 500, ...extra });
  clients.push(c);
  return c;
}
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await Promise.all(desktops.splice(0).map((d) => d.close()));
});

describe('hub：帧与发现文件解析', () => {
  it('parseDiscovery：协议号 / 端口 / token 非法 → null', () => {
    expect(parseDiscovery(JSON.stringify({ protocol: 1, port: 5000, token: 'abc', pid: 1 }))).toEqual({ protocol: 1, port: 5000, token: 'abc', pid: 1, startedAt: undefined });
    expect(parseDiscovery('not json')).toBeNull();
    expect(parseDiscovery(JSON.stringify({ protocol: 2, port: 5000, token: 'abc' }))).toBeNull();
    expect(parseDiscovery(JSON.stringify({ protocol: 1, port: 0, token: 'abc' }))).toBeNull();
    expect(parseDiscovery(JSON.stringify({ protocol: 1, port: 5000, token: '' }))).toBeNull();
    expect(parseDiscovery(JSON.stringify({ protocol: 1, port: 5000 }))).toBeNull();
    expect(parseDiscovery('[]')).toBeNull();
  });

  it('hello / event 帧信封为 { v: 1, type, sentAt, … }；screenshot 另带 pngBase64', () => {
    expect(helloFrame({ name: 'adbdeck-mcp', version: '0.1.0', pid: 42 }, SENT_AT)).toEqual({ v: 1, type: 'hub.hello', sentAt: SENT_AT, name: 'adbdeck-mcp', version: '0.1.0', pid: 42 });
    const frame = eventFrame(inputEvent, SENT_AT);
    expect(frame).toMatchObject({ v: 1, type: 'hub.event.input', sentAt: SENT_AT, event: inputEvent });
    const shot = eventFrame(screenshotEvent, SENT_AT, 'AAAA');
    expect(shot.type).toBe('hub.event.screenshot');
    expect(shot.event.payload).toEqual({ ...screenshotEvent.payload, pngBase64: 'AAAA' });
    expect('pngBase64' in eventFrame(screenshotEvent, SENT_AT).event.payload).toBe(false);
    expect(HUB_FRAME_MAX_BYTES).toBe(8 * 1024 * 1024);
  });
});

describe('hub：桌面端在线 —— 握手与推送', () => {
  it('连接 → hub.hello → 事件帧；连接可复用；帧只发往 127.0.0.1 + token', async () => {
    const desktop = await startFakeDesktop();
    desktops.push(desktop);
    const log = createMemoryLogger();
    const discovery = tempDiscovery();
    discovery.write({ protocol: 1, port: desktop.port, token: desktop.token });
    const hub = client(log, () => discovery.file);

    hub.push(inputEvent);
    await waitFor(() => desktop.frames.length >= 2);
    expect(desktop.frames[0]).toEqual({ v: 1, type: 'hub.hello', sentAt: SENT_AT, name: 'adbdeck-mcp', version: expect.any(String), pid: 4242 });
    expect(desktop.frames[1]).toMatchObject({ v: 1, type: 'hub.event.input', sentAt: SENT_AT, event: inputEvent });
    expect(hub.stats).toMatchObject({ attempted: 1, pushed: 1, dropped: 0, connects: 1 });
    expect(hub.isConnected()).toBe(true);

    // 第二次推送复用连接
    hub.push(screenshotEvent, { pngBase64: 'QUJD' });
    await waitFor(() => desktop.frames.length >= 3);
    expect(desktop.connections).toBe(1);
    expect(desktop.frames[2]!.type).toBe('hub.event.screenshot');
    expect((desktop.frames[2] as { event: { payload: Record<string, unknown> } }).event.payload.pngBase64).toBe('QUJD');
    expect(hub.stats.pushed).toBe(2);
    await hub.close();
    expect(hub.isConnected()).toBe(false);
    await waitFor(() => desktop.closedWith.length === 1);
  });

  it('服务端不回 hub.welcome 也照常推送', async () => {
    const desktop = await startFakeDesktop({ token: 't', welcome: false });
    desktops.push(desktop);
    const discovery = tempDiscovery();
    discovery.write({ protocol: 1, port: desktop.port, token: 't' });
    const hub = client(createMemoryLogger(), () => discovery.file);
    hub.push(inputEvent);
    await waitFor(() => desktop.frames.length >= 2);
    expect(hub.stats.pushed).toBe(1);
  });
});

describe('hub：降级 —— 任何失败都静默丢弃且不影响调用方（MC-04）', () => {
  it('无发现文件（桌面端离线）：push 立即返回、不抛出、只记一行诊断', async () => {
    const log = createMemoryLogger();
    const hub = client(log, () => join(mkdtempSync(join(tmpdir(), 'adbdeck-hub-')), 'missing.json'));
    expect(() => hub.push(inputEvent)).not.toThrow();
    expect(hub.stats.attempted).toBe(1);
    await waitFor(() => hub.stats.dropped === 1);
    expect(log.lines.filter((l) => l.includes('hub:') && l.includes('离线')).length).toBe(1);
    expect(hub.stats.pushed).toBe(0);
  });

  it('发现文件损坏：丢弃并记录', async () => {
    const log = createMemoryLogger();
    const discovery = tempDiscovery();
    writeFileSync(discovery.file, '{ not json', 'utf8');
    const hub = client(log, () => discovery.file);
    hub.push(inputEvent);
    await waitFor(() => hub.stats.dropped === 1);
    expect(log.lines.some((l) => l.includes('发现文件内容无效'))).toBe(true);
  });

  it('端口不通 / 服务端已下线：连接失败静默丢弃，下次推送重连', async () => {
    const desktop = await startFakeDesktop();
    desktops.push(desktop);
    const log = createMemoryLogger();
    const discovery = tempDiscovery();
    discovery.write({ protocol: 1, port: desktop.port, token: desktop.token });
    const hub = client(log, () => discovery.file);
    await desktop.close();
    hub.push(inputEvent);
    await waitFor(() => hub.stats.dropped === 1);
    expect(log.lines.some((l) => l.includes('连接失败'))).toBe(true);
    expect(hub.stats.pushed).toBe(0);
  });

  it('token 被拒（服务端以 4001 关闭）：记录后丢弃；发现文件更新为新 token 后重连成功', async () => {
    const desktop = await startFakeDesktop({ token: 'new-token' });
    desktops.push(desktop);
    const log = createMemoryLogger();
    const discovery = tempDiscovery();
    discovery.write({ protocol: 1, port: desktop.port, token: 'old-token' });
    const hub = client(log, () => discovery.file);
    hub.push(inputEvent);
    await waitFor(() => desktop.closedWith.includes(4001));
    await waitFor(() => hub.stats.dropped === 1);
    expect(log.lines.some((l) => l.includes('4001'))).toBe(true);
    discovery.write({ protocol: 1, port: desktop.port, token: 'new-token' });
    hub.push(inputEvent);
    await waitFor(() => desktop.frames.length >= 2);
    expect(hub.stats.pushed).toBe(1);
    expect(desktop.connections).toBe(2);
  });

  it('帧超过 8 MB：不连接直接丢弃', async () => {
    const desktop = await startFakeDesktop();
    desktops.push(desktop);
    const log = createMemoryLogger();
    const discovery = tempDiscovery();
    discovery.write({ protocol: 1, port: desktop.port, token: desktop.token });
    const hub = client(log, () => discovery.file);
    hub.push(screenshotEvent, { pngBase64: 'A'.repeat(HUB_FRAME_MAX_BYTES + 1024) });
    await waitFor(() => hub.stats.dropped === 1);
    expect(log.lines.some((l) => l.includes('超过 8 MB'))).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(desktop.connections).toBe(0);
    expect(hub.stats.connects).toBe(0);
  });

  it('close() 之后的推送被忽略', async () => {
    const log = createMemoryLogger();
    const hub = client(log, () => join(tmpdir(), 'none-hub.json'));
    await hub.close();
    hub.push(inputEvent);
    expect(hub.stats.attempted).toBe(0);
  });
});
