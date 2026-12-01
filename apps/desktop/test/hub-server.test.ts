import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { HubStatus } from '../src/shared/types';
import { ActivityBus } from '../src/main/services/activity-bus';
import { HUB_DISCOVERY_FILE, HubServer, isLoopbackAddress, tokenMatches } from '../src/main/services/hub-server';

// EC-04 / EC-05：通道服务端在临时目录 + 随机端口上测试，不写真实用户目录、不连真实设备
const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';
let dir = '';
const bus = new ActivityBus();
const statuses: HubStatus[] = [];

const waitForClose = (ws: WebSocket) =>
  new Promise<number>((resolve) => {
    ws.on('close', (code) => resolve(code));
  });

const waitForOpen = (ws: WebSocket) =>
  new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (e) => (ws.readyState === WebSocket.CONNECTING ? resolve() : reject(e)));
  });

const waitForMessage = (ws: WebSocket) =>
  new Promise<string>((resolve) => {
    ws.once('message', (data) => resolve(data.toString()));
  });

const url = (port: number, token: string | null) => `ws://127.0.0.1:${port}/hub${token === null ? '' : `?token=${token}`}`;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'adbdeck-hub-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('HubServer · token 校验与握手', () => {
  it('错误 token / 缺少 token 被拒绝（4001），不进入握手', async () => {
    const hub = new HubServer({ port: null, dir, bus, token: TOKEN, helloTimeoutMs: 1000 });
    const st = await hub.start();
    try {
      for (const bad of ['wrong-token', null, '']) {
        const ws = new WebSocket(url(st.port as number, bad));
        const code = await waitForClose(ws);
        expect(code).toBe(4001);
      }
      expect(hub.status().connections).toBe(0);
    } finally {
      await hub.stop();
    }
  });

  it('5 s 内未收到 hub.hello → 关闭 4002（测试注入短超时）', async () => {
    const hub = new HubServer({ port: null, dir, bus, token: TOKEN, helloTimeoutMs: 60 });
    const st = await hub.start();
    try {
      const ws = new WebSocket(url(st.port as number, TOKEN));
      await waitForOpen(ws);
      expect(await waitForClose(ws)).toBe(4002);
    } finally {
      await hub.stop();
    }
  });

  it('握手前发送非 hello 帧 → 关闭 4003', async () => {
    const hub = new HubServer({ port: null, dir, bus, token: TOKEN, helloTimeoutMs: 1000 });
    const st = await hub.start();
    try {
      const ws = new WebSocket(url(st.port as number, TOKEN));
      await waitForOpen(ws);
      ws.send(JSON.stringify({ v: 1, type: 'hub.event.command', sentAt: 'x', event: {} }));
      expect(await waitForClose(ws)).toBe(4003);
    } finally {
      await hub.stop();
    }
  });

  it('hello → welcome；非法帧（v 错 / 非 JSON / 二进制）→ 关闭 4003', async () => {
    const hub = new HubServer({ port: null, dir, bus, token: TOKEN, helloTimeoutMs: 1000, serverVersion: '1.2.3' });
    const st = await hub.start();
    try {
      for (const bad of [JSON.stringify({ v: 9, type: 'hub.event.command', sentAt: 'x', event: {} }), 'garbage']) {
        const ws = new WebSocket(url(st.port as number, TOKEN));
        await waitForOpen(ws);
        ws.send(JSON.stringify({ v: 1, type: 'hub.hello', name: 'adbdeck-mcp', version: '0', pid: 1 }));
        const welcome = JSON.parse(await waitForMessage(ws));
        expect(welcome).toEqual({ v: 1, type: 'hub.welcome', serverVersion: '1.2.3' });
        ws.send(bad);
        expect(await waitForClose(ws)).toBe(4003);
      }
      const bin = new WebSocket(url(st.port as number, TOKEN));
      await waitForOpen(bin);
      bin.send(JSON.stringify({ v: 1, type: 'hub.hello', name: 'adbdeck-mcp', version: '0', pid: 1 }));
      await waitForMessage(bin);
      bin.send(Buffer.from([1, 2, 3]));
      expect(await waitForClose(bin)).toBe(4003);
    } finally {
      await hub.stop();
    }
  });
});

describe('HubServer · 事件转发与状态', () => {
  it('合法事件帧经总线发布；连接数变化触发 onStatus；status() 不含 token', async () => {
    const hub = new HubServer({
      port: null,
      dir,
      bus,
      token: TOKEN,
      helloTimeoutMs: 1000,
      onStatus: (s) => statuses.push(s),
    });
    const got: string[] = [];
    const off = bus.subscribe((e) => got.push(e.id));
    const st = await hub.start();
    try {
      expect(st.status).toBe('listening');
      expect(st.port).toBeTypeOf('number');
      expect('token' in st).toBe(false);
      expect(JSON.stringify(st)).not.toContain(TOKEN);

      const ws = new WebSocket(url(st.port as number, TOKEN));
      await waitForOpen(ws);
      ws.send(JSON.stringify({ v: 1, type: 'hub.hello', name: 'adbdeck-mcp', version: '0.1.0', pid: 4242 }));
      await waitForMessage(ws);
      ws.send(
        JSON.stringify({
          v: 1,
          type: 'hub.event.command',
          sentAt: '2026-12-01T10:00:00.000Z',
          event: { id: 'evt_c1', type: 'command', serial: 'ABC', source: 'mcp', at: '2026-12-01T10:00:00.000Z', payload: { commandId: 'cmd_1', command: 'ls' } },
        }),
      );
      await new Promise((r) => setTimeout(r, 50));
      expect(got).toEqual(['evt_c1']);
      expect(hub.status().connections).toBe(1);
      ws.close(1000);
      await waitForClose(ws);
      await new Promise((r) => setTimeout(r, 30));
      expect(hub.status().connections).toBe(0);
      expect(statuses.some((s) => s.connections === 1 && s.status === 'listening')).toBe(true);
    } finally {
      off();
      await hub.stop();
    }
  });

  it('发现文件 hub.json：启动写入（protocol/port/token/pid），停止删除', async () => {
    const hub = new HubServer({ port: null, dir, bus, token: TOKEN, pid: 777, now: () => new Date('2026-12-01T10:00:00.000Z') });
    const st = await hub.start();
    const path = join(dir, HUB_DISCOVERY_FILE);
    try {
      expect(existsSync(path)).toBe(true);
      const disc = JSON.parse(readFileSync(path, 'utf8'));
      expect(disc).toEqual({ protocol: 1, port: st.port, token: TOKEN, pid: 777, startedAt: '2026-12-01T10:00:00.000Z' });
    } finally {
      await hub.stop();
    }
    expect(existsSync(path)).toBe(false);
    expect(hub.status()).toEqual({ port: null, connections: 0, status: 'stopped' });
  });

  it('固定端口（设置 hubPort）生效；端口被占用时 start 拒绝', async () => {
    const probe = new HubServer({ port: null, dir, bus, token: TOKEN });
    const p = (await probe.start()).port as number;
    await probe.stop();
    const fixed = new HubServer({ port: p, dir, bus, token: TOKEN });
    const st = await fixed.start();
    expect(st.port).toBe(p);
    const clash = new HubServer({ port: p, dir, bus, token: 'other' });
    await expect(clash.start()).rejects.toThrow();
    await clash.stop();
    await fixed.stop();
  });
});

describe('HubServer · 纯函数', () => {
  it('tokenMatches 恒定时间比较：匹配 / 不匹配 / 非字符串', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abc', 'abd')).toBe(false);
    expect(tokenMatches('abc', 'abcd')).toBe(false);
    expect(tokenMatches('abc', undefined)).toBe(false);
    expect(tokenMatches('abc', '')).toBe(false);
  });

  it('isLoopbackAddress 只接受回环地址', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('192.168.1.2')).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });
});
