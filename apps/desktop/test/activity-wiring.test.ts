import { describe, expect, it, vi } from 'vitest';
import type { AdbCore } from '../src/main/adb-core';
import type { Broadcast } from '../src/main/ipc/types';
import { ActivityBus, connectActivityBroadcast } from '../src/main/services/activity-bus';
import { CoreManager } from '../src/main/services/core-manager';
import { SessionRegistry } from '../src/main/services/session-registry';
import type { ActivityBroadcast, ActivityEvent } from '../src/shared/types';

// EC-06 / P-05 装配级测试：真实 ActivityBus + 收集型 broadcast，覆盖「总线 → ipc:event.activity」这段生产装配
// （index.ts 用同一个 connectActivityBroadcast）。不起窗口、不连真实设备（EC-05 / P-06）。
type Call = { channel: string; payload: unknown };

const makeBroadcast = () => {
  const calls: Call[] = [];
  const broadcast: Broadcast = (channel, payload) => {
    calls.push({ channel, payload });
  };
  return { calls, broadcast };
};

const at = '2026-12-01T10:00:00.000Z';

const localShot: ActivityEvent<'screenshot'> = {
  id: 'evt_local',
  type: 'screenshot',
  serial: 'ABC',
  source: 'client',
  at,
  payload: { screenshotId: 'scr_local', serial: 'ABC', width: 1080, height: 2400, tookMs: 320, bytes: 4 },
};

const mcpShot: ActivityEvent<'screenshot'> = { ...localShot, id: 'evt_mcp', source: 'mcp', payload: { ...localShot.payload, screenshotId: 'scr_mcp' } };

/** MCP 来源的截图帧：payload 内带 pngBase64（AAECAw== = 字节 0 1 2 3） */
const shotFrame = JSON.stringify({
  v: 1,
  type: 'hub.event.screenshot',
  sentAt: at,
  event: { ...mcpShot, payload: { ...mcpShot.payload, pngBase64: 'AAECAw==' } },
});

const commandFrame = JSON.stringify({
  v: 1,
  type: 'hub.event.command',
  sentAt: at,
  event: {
    id: 'evt_cmd',
    type: 'command',
    serial: 'ABC',
    source: 'mcp',
    at,
    payload: { commandId: 'cmd_1', serial: 'ABC', command: 'ls', status: 'succeeded' },
  },
});

describe('connectActivityBroadcast · 总线 → ipc:event.activity（EC-06 / P-05）', () => {
  it('(a) 本机核心事件：publishLocal 后收到 ipc:event.activity，载荷与事件一致', () => {
    const bus = new ActivityBus();
    const { calls, broadcast } = makeBroadcast();
    connectActivityBroadcast(bus, broadcast);

    bus.publishLocal(localShot);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.channel).toBe('ipc:event.activity');
    expect(calls[0]?.payload).toEqual(localShot);
    // 本机事件原样转发：同一对象，不做拷贝或改写
    expect(calls[0]?.payload).toBe(localShot);
  });

  it('(b) hub 截图帧：publishHubFrame 后收到 ipc:event.activity，png 为 Uint8Array 且 payload 不再含 pngBase64', () => {
    const bus = new ActivityBus();
    const { calls, broadcast } = makeBroadcast();
    connectActivityBroadcast(bus, broadcast);

    expect(bus.publishHubFrame(shotFrame)).toMatchObject({ ok: true });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.channel).toBe('ipc:event.activity');
    const event = calls[0]?.payload as ActivityBroadcast<'screenshot'>;
    expect(event).toMatchObject({ id: 'evt_mcp', type: 'screenshot', serial: 'ABC', source: 'mcp', at });
    expect(event.png).toBeInstanceOf(Uint8Array);
    expect(Array.from(event.png ?? [])).toEqual([0, 1, 2, 3]);
    expect(event.payload).not.toHaveProperty('pngBase64');
    expect(event.payload).toEqual(mcpShot.payload);
  });

  it('(b′) hub 命令帧：命令记录同样经 ipc:event.activity 到达，不附 png', () => {
    const bus = new ActivityBus();
    const { calls, broadcast } = makeBroadcast();
    connectActivityBroadcast(bus, broadcast);

    expect(bus.publishHubFrame(commandFrame)).toMatchObject({ ok: true });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.channel).toBe('ipc:event.activity');
    const event = calls[0]?.payload as ActivityBroadcast<'command'>;
    expect(event.type).toBe('command');
    expect(event.source).toBe('mcp');
    expect(event.payload).toMatchObject({ commandId: 'cmd_1', command: 'ls', status: 'succeeded' });
    expect(event.png).toBeUndefined();
  });

  it('(c) 退订后不再收到：本机事件与 hub 帧都不再广播，重复退订无副作用', () => {
    const bus = new ActivityBus();
    const { calls, broadcast } = makeBroadcast();
    const disconnect = connectActivityBroadcast(bus, broadcast);

    bus.publishLocal(localShot);
    expect(calls).toHaveLength(1);

    disconnect();
    bus.publishLocal(localShot);
    expect(bus.publishHubFrame(shotFrame)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    expect(() => disconnect()).not.toThrow();
    bus.publishLocal(localShot);
    expect(calls).toHaveLength(1);
  });

  it('两来源共用同一订阅：按发布顺序到达', () => {
    const bus = new ActivityBus();
    const { calls, broadcast } = makeBroadcast();
    connectActivityBroadcast(bus, broadcast);

    bus.publishLocal(localShot);
    expect(bus.publishHubFrame(commandFrame)).toMatchObject({ ok: true });
    expect(bus.publishHubFrame(shotFrame)).toMatchObject({ ok: true });

    expect(calls.map((c) => (c.payload as ActivityBroadcast).id)).toEqual(['evt_local', 'evt_cmd', 'evt_mcp']);
    expect(calls.every((c) => c.channel === 'ipc:event.activity')).toBe(true);
  });
});

describe('装配 · 核心事件 → CoreManager → 总线 → ipc:event.activity', () => {
  it('核心实例发出的活动事件经装配层广播出去；dispose 后不再广播', async () => {
    // fake 核心：不触碰 adb（EC-05）
    const listeners = new Set<(e: ActivityEvent) => void>();
    const core = {
      env: { detect: vi.fn(async () => ({ ok: true, path: 'adb', version: '1', source: 'path', error: null })) },
      devices: { track: vi.fn(() => () => undefined) },
      events: {
        on: vi.fn((cb: (e: ActivityEvent) => void) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        }),
      },
      dispose: vi.fn(async () => undefined),
    };
    const fake = core as unknown as AdbCore & { emit: (e: ActivityEvent) => void };
    fake.emit = (e) => listeners.forEach((cb) => cb(e));

    const bus = new ActivityBus();
    const { calls, broadcast } = makeBroadcast();
    connectActivityBroadcast(bus, broadcast);
    const manager = new CoreManager({ createCore: () => fake, bus, broadcast, sessions: new SessionRegistry() });

    await manager.create(null);
    calls.length = 0;
    fake.emit(localShot);
    expect(calls).toEqual([{ channel: 'ipc:event.activity', payload: localShot }]);

    await manager.dispose();
    calls.length = 0;
    fake.emit(localShot);
    expect(calls).toHaveLength(0);
  });
});
