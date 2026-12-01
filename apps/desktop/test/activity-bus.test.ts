import { describe, expect, it } from 'vitest';
import type { ActivityEvent } from '../src/shared/types';
import { ActivityBus, HubFrameError, decodeHubFrame, parseActivityEvent } from '../src/main/services/activity-bus';

const shot: ActivityEvent<'screenshot'> = {
  id: 'evt_1',
  type: 'screenshot',
  serial: '192.168.1.8:5555',
  source: 'mcp',
  at: '2026-12-01T10:00:00.000Z',
  payload: { screenshotId: 'scr_1', serial: '192.168.1.8:5555', width: 1080, height: 2400, tookMs: 320, bytes: 3 },
};

const frame = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ v: 1, type: 'hub.event.screenshot', sentAt: shot.at, event: { ...shot, payload: { ...shot.payload, pngBase64: 'AAECAw==' } }, ...overrides });

describe('ActivityBus · 通道帧解码', () => {
  it('合法帧：解码事件并把 pngBase64 解码为 png，payload 中移除 pngBase64', () => {
    const e = decodeHubFrame(frame());
    expect(e.id).toBe('evt_1');
    expect(e.source).toBe('mcp');
    expect(Array.from(e.png ?? [])).toEqual([0, 1, 2, 3]);
    const payload = e.payload as unknown as Record<string, unknown>;
    expect(payload.pngBase64).toBeUndefined();
    expect(payload.width).toBe(1080);
  });

  it('非 screenshot 事件不附 png', () => {
    const e = decodeHubFrame(
      JSON.stringify({
        v: 1,
        type: 'hub.event.command',
        sentAt: shot.at,
        event: { id: 'evt_2', type: 'command', serial: 's', source: 'mcp', at: shot.at, payload: { commandId: 'cmd_1', command: 'ls', status: 'succeeded' } },
      }),
    );
    expect(e.png).toBeUndefined();
    expect(e.type).toBe('command');
  });

  it('v ≠ 1 / 非 JSON / 类型非法 / 超限 → HUB_FRAME_INVALID（4003 依据）', () => {
    const bad = [
      frame({ v: 2 }),
      'not json',
      JSON.stringify([]),
      frame({ type: 'hub.hello' }),
      frame({ type: 'hub.event.unknown' }),
      frame({ sentAt: undefined }),
      frame({ event: { id: 'x' } }),
      frame({ type: 'hub.event.command' }), // 与 event.type 不一致
      JSON.stringify({ v: 1, type: 'hub.event.screenshot', sentAt: shot.at, event: shot, pad: 'x'.repeat(9 * 1024 * 1024) }),
    ];
    for (const text of bad) {
      expect(() => decodeHubFrame(text)).toThrow(HubFrameError);
    }
    expect(() => decodeHubFrame('bad')).toThrow(/JSON/);
  });

  it('parseActivityEvent 对结构不合法的输入返回 null', () => {
    expect(parseActivityEvent(null)).toBeNull();
    expect(parseActivityEvent({ ...shot, type: 'nope' })).toBeNull();
    expect(parseActivityEvent({ ...shot, source: 'robot' })).toBeNull();
    expect(parseActivityEvent({ ...shot, payload: 'str' })).toBeNull();
    expect(parseActivityEvent({ ...shot, serial: 42 })).toBeNull();
    expect(parseActivityEvent({ ...shot, serial: null })).not.toBeNull();
  });
});

describe('ActivityBus · 订阅与发布', () => {
  it('订阅者收到本机事件与通道帧事件；退订后不再收到', () => {
    const bus = new ActivityBus();
    const got: string[] = [];
    const off = bus.subscribe((e) => got.push(e.id));
    bus.publishLocal(shot);
    expect(bus.publishHubFrame(frame())).toMatchObject({ ok: true });
    off();
    bus.publishLocal(shot);
    expect(got).toEqual(['evt_1', 'evt_1']);
  });

  it('订阅者抛异常不影响其他订阅者；非法帧返回 ok=false 且不发布', () => {
    const bus = new ActivityBus();
    const got: string[] = [];
    bus.subscribe(() => {
      throw new Error('boom');
    });
    bus.subscribe((e) => got.push(e.id));
    bus.publishLocal(shot);
    expect(got).toEqual(['evt_1']);
    expect(bus.publishHubFrame('{')).toMatchObject({ ok: false });
    expect(got).toEqual(['evt_1']);
  });
});
