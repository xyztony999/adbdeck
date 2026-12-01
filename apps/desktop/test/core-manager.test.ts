import { describe, expect, it, vi } from 'vitest';
import type { AdbCore } from '../src/main/adb-core';
import { ActivityBus } from '../src/main/services/activity-bus';
import { CoreManager } from '../src/main/services/core-manager';
import { SessionRegistry } from '../src/main/services/session-registry';

// I-07 / O-7：核心实例生命周期与会话清理（fake 核心，不触碰 adb）
// 职责边界：CoreManager 只把核心事件发布到总线（publishLocal）；总线 → ipc:event.activity 的广播属于装配层
// （connectActivityBroadcast，见 activity-wiring.test.ts）。下面的断言只统计 CoreManager 自己发出的广播，不含活动事件。
const calls: Array<{ channel: string; payload: unknown }> = [];
const broadcast = (channel: string, payload: unknown) => {
  calls.push({ channel, payload });
};

const makeCore = () => {
  const events = new Set<(e: { id: string }) => void>();
  const trackers = new Set<(e: { kind: string }) => void>();
  const core = {
    env: { detect: vi.fn(async () => ({ ok: true, path: 'adb', version: '1', source: 'path', error: null })) },
    devices: {
      track: vi.fn((cb: (e: { kind: string }) => void) => {
        trackers.add(cb);
        return () => trackers.delete(cb);
      }),
    },
    events: { on: vi.fn((cb: (e: { id: string }) => void) => {
      events.add(cb);
      return () => events.delete(cb);
    }) },
    dispose: vi.fn(async () => undefined),
    emit: (e: { id: string }) => events.forEach((cb) => cb(e)),
    track: (e: { kind: string }) => trackers.forEach((cb) => cb(e)),
  };
  return core as unknown as AdbCore & { emit: (e: { id: string }) => void; track: (e: { kind: string }) => void };
};

describe('CoreManager · 实例生命周期（I-07 / O-7）', () => {
  it('create：订阅活动事件与设备跟踪；探测环境并广播 ipc:event.env', async () => {
    calls.length = 0;
    const bus = new ActivityBus();
    const core = makeCore();
    const manager = new CoreManager({ createCore: () => core, bus, broadcast, sessions: new SessionRegistry() });
    const env = await manager.create(null);
    expect(env.ok).toBe(true);
    expect(manager.current).toBe(core);
    expect(calls).toEqual([{ channel: 'ipc:event.env', payload: env }]);
    core.emit({ id: 'evt_1' });
    core.track({ kind: 'added' });
    expect(calls.map((c) => c.channel)).toEqual(['ipc:event.env', 'ipc:event.devices']);
    expect(bus.publishHubFrame(JSON.stringify({ v: 1, type: 'hub.event.command', sentAt: 't', event: { id: 'e', type: 'command', serial: 's', source: 'mcp', at: 't', payload: {} } })).ok).toBe(true);
  });

  it('rebuild：先结束会话（日志 replaced）再以新路径重建；旧订阅退订', async () => {
    calls.length = 0;
    const bus = new ActivityBus();
    const sessions = new SessionRegistry();
    const coreA = makeCore();
    const coreB = makeCore();
    const created: unknown[] = [];
    const factory = vi.fn((opts: unknown) => {
      created.push(opts);
      return created.length === 1 ? coreA : coreB;
    });
    const manager = new CoreManager({ createCore: factory, bus, broadcast, sessions });
    await manager.create(null);
    // 登记一个活跃日志会话与一条运行中命令
    const stop = vi.fn(async () => ({ id: 'log_1', serial: 'S', filters: {}, startedAt: 't', endedAt: 't2', endReason: 'stopped' as const, droppedLines: 0 }));
    sessions.registerLogcat({ session: { id: 'log_1', serial: 'S', filters: {}, startedAt: 't', endedAt: null, endReason: null, droppedLines: 0 }, stop, updateFilters: vi.fn() });
    sessions.startCommand('cmd_x', 'S', 't');
    expect(sessions.runningCount('S')).toBe(1);

    await manager.rebuild('C:/new/adb.exe');
    expect(created).toEqual([{ source: 'client' }, { source: 'client', adbPath: 'C:/new/adb.exe' }]);
    expect(manager.current).toBe(coreB);
    expect(stop).toHaveBeenCalled();
    // 重建前让旧核心结束全部会话并停止跟踪
    expect(coreA.dispose).toHaveBeenCalledTimes(1);
    expect(coreB.dispose).not.toHaveBeenCalled();
    const ended = calls.find((c) => c.channel === 'ipc:event.logcat');
    expect((ended?.payload as { ended: { endReason: string } }).ended.endReason).toBe('replaced');
    expect(calls.filter((c) => c.channel === 'ipc:event.env')).toHaveLength(2);
    expect(coreA.events.on).toHaveBeenCalledTimes(1);
    // 旧实例不再收到事件
    calls.length = 0;
    coreA.emit({ id: 'old' });
    expect(calls.filter((c) => c.channel === 'ipc:event.activity')).toHaveLength(0);
    coreB.emit({ id: 'new' });
    expect(bus.publishHubFrame(JSON.stringify({ v: 1, type: 'hub.event.command', sentAt: 't', event: { id: 'e', type: 'command', serial: 's', source: 'mcp', at: 't', payload: {} } })).ok).toBe(true);
  });

  it('未创建时 current 抛 SYS_INTERNAL_ERROR；dispose 后退订', async () => {
    const core = makeCore();
    const manager = new CoreManager({ createCore: () => core, bus: new ActivityBus(), broadcast, sessions: new SessionRegistry() });
    expect(() => manager.current).toThrow(expect.objectContaining({ code: 'SYS_INTERNAL_ERROR' }));
    await manager.create(null);
    await manager.dispose();
    expect(manager.ready).toBe(false);
    expect(core.dispose).toHaveBeenCalledTimes(1);
    calls.length = 0;
    core.emit({ id: 'x' });
    expect(calls).toHaveLength(0);
  });
});

describe('SessionRegistry · 会话登记', () => {
  it('命令：start / finish / runningCount；日志：ended 只标记一次', () => {
    const sessions = new SessionRegistry();
    sessions.startCommand('a', 'S1', 't');
    sessions.startCommand('b', 'S1', 't');
    sessions.startCommand('c', 'S2', 't');
    expect(sessions.runningCount('S1')).toBe(2);
    expect(sessions.controllerFor('a')?.signal.aborted).toBe(false);
    sessions.finishCommand('a');
    expect(sessions.controllerFor('a')).toBeUndefined();
    expect(sessions.runningCount('S1')).toBe(1);
    expect(sessions.markEnded('log_1')).toBe(true);
    expect(sessions.markEnded('log_1')).toBe(false);
    expect(sessions.isEnded('log_1')).toBe(true);
  });
});
