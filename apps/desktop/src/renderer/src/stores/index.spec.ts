import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createFakeBridge, ok, type FakeBridge } from '@/test-utils';
import { useActivityStore } from '@/stores/activity';
import { useDevicesStore } from '@/stores/devices';
import { useLogcatStore } from '@/stores/logcat';
import { useTerminalStore } from '@/stores/terminal';
import { useTransfersStore } from '@/stores/transfers';

// store 逻辑经假桥的 emit 驱动（不连真实 IPC）
let bridge: FakeBridge;
beforeEach(() => {
  setActivePinia(createPinia());
  bridge = createFakeBridge();
  (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
  (globalThis as { URL: unknown }).URL = { createObjectURL: () => 'blob:mock', revokeObjectURL: () => undefined };
});

const shot = (id: string, serial: string | null, source: 'client' | 'mcp', png?: Uint8Array) => ({
  id: `evt_${id}`,
  type: 'screenshot' as const,
  serial,
  source,
  at: '2026-12-01T10:00:00.000Z',
  payload: { screenshotId: `scr_${id}`, serial: serial ?? '', width: 1080, height: 2400, tookMs: 100, bytes: 4 },
  ...(png ? { png } : {}),
});

describe('useActivityStore · 活动流水与截图墙（EC-06）', () => {
  it('订阅 ipc:event.activity：事件进流水、未读计数、截图进墙并更新设备最近截图', () => {
    const store = useActivityStore();
    store.init();
    bridge.emit('ipc:event.activity', shot('1', 'ABC', 'mcp', new Uint8Array([1, 2, 3])));
    bridge.emit('ipc:event.activity', { id: 'evt_2', type: 'command', serial: 'ABC', source: 'client', at: 't', payload: { commandId: 'c', serial: 'ABC', command: 'ls', status: 'succeeded', exitCode: 0, durationMs: 1, truncated: false, stdoutPreview: '', stderrPreview: '' } });
    expect(store.events).toHaveLength(2);
    expect(store.events[0].id).toBe('evt_2');
    expect(store.unread).toBe(2);
    expect(store.shots).toHaveLength(1);
    expect(store.shots[0].url).toBe('blob:mock');
    expect(store.lastScreenshotBySerial.ABC?.id).toBe('scr_1');
    expect(store.mcpDots.ABC).toBe(true);
    store.markRead();
    expect(store.unread).toBe(0);
    store.clearDot('ABC');
    expect(store.mcpDots.ABC).toBeUndefined();
  });

  it('本机截图字节与事件先后到达都能接上（两来源共用一条更新链路）', () => {
    const store = useActivityStore();
    store.init();
    // 事件先到（无 png），invoke 结果后到
    bridge.emit('ipc:event.activity', shot('a', 'ABC', 'client'));
    expect(store.shots[0].png).toBeNull();
    store.attachLocalScreenshot({ id: 'scr_a', serial: 'ABC', width: 1, height: 1, bytes: 3, tookMs: 1, takenAt: 't', source: 'client', png: new Uint8Array([1, 2, 3]) });
    expect(Array.from(store.shots[0].png ?? [])).toEqual([1, 2, 3]);
    expect(store.shots[0].url).toBe('blob:mock');
    // invoke 结果先到，事件后到
    store.attachLocalScreenshot({ id: 'scr_b', serial: 'ABC', width: 1, height: 1, bytes: 3, tookMs: 1, takenAt: 't', source: 'client', png: new Uint8Array([9]) });
    bridge.emit('ipc:event.activity', shot('b', 'ABC', 'client'));
    expect(store.shots[0].id).toBe('scr_b');
    expect(Array.from(store.shots[0].png ?? [])).toEqual([9]);
  });

  it('环形上限 2 000 条 / 200 张；重复 id 去重；清空流水不影响截图墙', () => {
    const store = useActivityStore();
    store.init();
    for (let i = 0; i < 2100; i += 1) {
      bridge.emit('ipc:event.activity', { id: `e${i}`, type: 'input', serial: 'A', source: 'client', at: 't', payload: { inputId: `i${i}`, serial: 'A', inputType: 'tap', args: {} } });
    }
    expect(store.events).toHaveLength(2000);
    bridge.emit('ipc:event.activity', { id: 'e2099', type: 'input', serial: 'A', source: 'client', at: 't', payload: { inputId: 'i', serial: 'A', inputType: 'tap', args: {} } });
    expect(store.events).toHaveLength(2000);
    for (let i = 0; i < 205; i += 1) bridge.emit('ipc:event.activity', shot(`s${i}`, 'A', 'mcp', new Uint8Array([1])));
    expect(store.shots).toHaveLength(200);
    store.clearEvents();
    expect(store.events).toHaveLength(0);
    expect(store.shots).toHaveLength(200);
    // 2 000+ 次事件写入在覆盖率插桩下会超过默认 5 s（Gate 2 W-04），单独放宽；正常运行远低于此
  }, 30_000);
});

describe('useDevicesStore · 设备镜像与当前设备', () => {
  it('init 拉取列表；广播 added / changed / removed 更新镜像；移除当前设备时清空并清除记忆值', async () => {
    const b = createFakeBridge((channel) => (channel === 'ipc:devices.list' ? ok([{ serial: 'B', state: 'device', transport: 'usb', connectionMode: 'usb', model: 'Pixel', product: 'p' }]) : undefined));
    (globalThis as { adbdeck?: unknown }).adbdeck = b;
    const store = useDevicesStore();
    await store.init();
    expect(store.devices.map((d) => d.serial)).toEqual(['B']);
    b.emit('ipc:event.devices', { kind: 'added', at: 't', device: { serial: 'A', state: 'device', transport: 'tcp', connectionMode: 'wireless_tcpip', model: '', product: '' } });
    expect(store.devices.map((d) => d.serial)).toEqual(['A', 'B']);
    expect(store.displayName(store.devices[0])).toBe('A');
    b.emit('ipc:event.devices', { kind: 'changed', at: 't', device: { serial: 'B', state: 'offline', transport: 'usb', connectionMode: 'usb', model: 'Pixel', product: 'p' } });
    expect(store.bySerial('B')?.state).toBe('offline');
    await store.select('A');
    expect(store.current?.serial).toBe('A');
    expect(store.currentReady).toBe(true);
    expect(b.calls.some((c) => c.channel === 'ipc:devices.select' && JSON.stringify(c.payload) === JSON.stringify({ serial: 'A' }))).toBe(true);
    b.emit('ipc:event.devices', { kind: 'removed', at: 't', device: store.devices[0] });
    expect(store.current).toBeNull();
    expect(store.devices.map((d) => d.serial)).toEqual(['B']);
    expect(b.calls.some((c) => c.channel === 'ipc:devices.select' && JSON.stringify(c.payload) === JSON.stringify({ serial: null }))).toBe(true);
    b.emit('ipc:event.devices', { kind: 'untracked', at: 't' });
    expect(store.tracking).toBe('untracked');
  });
});

describe('useTerminalStore · 命令输出缓冲与历史', () => {
  it('start → chunk → state：缓冲累积、历史记录、运行计数；streamOfRecord 按 record.id 反查', () => {
    const store = useTerminalStore();
    store.ensureSubscribed();
    bridge.emit('ipc:event.command', { commandId: 'cmd_1', serial: 'A', kind: 'start', record: { id: 'cmd_1', serial: 'A', source: 'client', command: 'ls', argv: [], stdout: '', stderr: '', exitCode: null, startedAt: 't1', durationMs: 0, status: 'running', truncated: false } });
    expect(store.runningCount('A')).toBe(1);
    bridge.emit('ipc:event.command', { commandId: 'cmd_1', serial: 'A', kind: 'chunk', stream: 'stdout', text: 'a' });
    bridge.emit('ipc:event.command', { commandId: 'cmd_1', serial: 'A', kind: 'chunk', stream: 'stderr', text: 'e' });
    const record = { id: 'cmd_core', serial: 'A', source: 'client' as const, command: 'ls', argv: [], stdout: 'a', stderr: 'e', exitCode: 0, startedAt: 't1', durationMs: 5, status: 'succeeded' as const, truncated: false };
    bridge.emit('ipc:event.command', { commandId: 'cmd_1', serial: 'A', kind: 'state', record });
    expect(store.runningCount('A')).toBe(0);
    expect(store.historyOf('A')).toEqual([record]);
    const s = store.streamOfRecord('A', 'cmd_core');
    expect(s?.stdout).toBe('a');
    expect(s?.stderr).toBe('e');
    expect(s?.status).toBe('succeeded');
    store.clearHistory('A');
    expect(store.historyOf('A')).toEqual([]);
  });
});

describe('useLogcatStore · 日志会话', () => {
  it('start 登记会话；行批次累积到 5 000；ended 结束会话并采用核心的丢弃计数', async () => {
    const b = createFakeBridge((channel) => (channel === 'ipc:logcat.start' ? ok({ id: 'log_1', serial: 'A', filters: {}, startedAt: 't', endedAt: null, endReason: null, droppedLines: 0 }) : undefined));
    (globalThis as { adbdeck?: unknown }).adbdeck = b;
    const store = useLogcatStore();
    store.subscribe();
    expect((await store.start('A')).ok).toBe(true);
    const line = (i: number) => ({ time: 't', pid: 1, level: 'I' as const, tag: 'x', message: `m${i}` });
    for (let i = 0; i < 2600; i += 1) b.emit('ipc:event.logcat', { sessionId: 'log_1', serial: 'A', lines: [line(i)], dropped: 0 });
    b.emit('ipc:event.logcat', { sessionId: 'log_1', serial: 'A', lines: [], dropped: 3 });
    // 其他会话的事件被忽略
    b.emit('ipc:event.logcat', { sessionId: 'log_other', serial: 'A', lines: [line(0)], dropped: 0 });
    expect(store.lines).toHaveLength(2600);
    expect(store.dropped).toBe(3);
    b.emit('ipc:event.logcat', { sessionId: 'log_1', serial: 'A', lines: [], dropped: 0, ended: { id: 'log_1', serial: 'A', filters: {}, startedAt: 't', endedAt: 't2', endReason: 'device_lost', droppedLines: 7 } });
    expect(store.session?.endReason).toBe('device_lost');
    expect(store.dropped).toBe(7);
    store.clearScreen();
    expect(store.lines).toHaveLength(0);
  });
});

describe('useTransfersStore · 传输队列', () => {
  it('进度事件按 id 去重更新，最近 50 条', () => {
    const store = useTransfersStore();
    store.subscribe();
    const t = (id: string, status: 'running' | 'succeeded', bytes: number) => ({ id, serial: 'A', direction: 'push' as const, local: 'l', remote: 'r', bytes, status, startedAt: 't', endedAt: null, durationMs: null, message: null });
    bridge.emit('ipc:event.transfer', t('ft_1', 'running', 10));
    bridge.emit('ipc:event.transfer', t('ft_1', 'running', 20));
    expect(store.transfers).toHaveLength(1);
    expect(store.transfers[0].bytes).toBe(20);
    for (let i = 0; i < 60; i += 1) bridge.emit('ipc:event.transfer', t(`ft_${i}`, 'succeeded', 1));
    expect(store.transfers).toHaveLength(50);
  });
});
