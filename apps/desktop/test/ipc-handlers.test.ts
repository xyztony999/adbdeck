import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_CHANNELS, type EventChannel, type IpcEventMap, type RequestChannel } from '../src/shared/channels';
import type { CommandRecord } from '../src/shared/types';
import type { AdbCore } from '../src/main/adb-core';
import { createIpcHandlers } from '../src/main/ipc';
import type { Broadcast, HostPort, IpcDeps } from '../src/main/ipc';
import { ActivityBus } from '../src/main/services/activity-bus';
import { ConfigStore } from '../src/main/services/config-store';
import { HubServer } from '../src/main/services/hub-server';
import { McpRegistrar } from '../src/main/services/mcp-registrar';
import { SessionRegistry } from '../src/main/services/session-registry';

// EC-05：handler 测试用 fake 核心（不触碰 adb / 真实设备）与临时目录
type Calls = Array<{ channel: EventChannel; payload: unknown }>;

const coreError = (code: string, message = code) => Object.assign(new Error(message), { code });

/** fake 核心：叶子为 vi.fn，类型放宽以便断言调用次数与覆盖实现 */
type FakeCore = Record<string, any>;

const makeCore = (): FakeCore => {
  const device = { serial: 'ABC123', state: 'device' as const, transport: 'usb' as const, connectionMode: 'usb' as const, model: 'Pixel 8', product: 'akita' };
  const shot = { id: 'scr_1', serial: 'ABC123', width: 1080, height: 2400, bytes: 4, tookMs: 320, takenAt: '2026-12-01T10:00:00.000Z', source: 'client' as const, png: new Uint8Array([1, 2, 3, 4]) };
  const inputEvent = { id: 'in_1', serial: 'ABC123', at: '2026-12-01T10:00:00.000Z', type: 'tap' as const, args: { x: 1, y: 2 }, source: 'client' as const };
  const appOp = { ok: true as const, action: 'start' as const, package: 'com.x', durationMs: 5 };
  const transfer = (status: 'running' | 'succeeded' | 'failed', bytes: number, id = 'ft_1') => ({ id, serial: 'ABC123', direction: 'pull' as const, local: 'C:/a', remote: '/sdcard/a', bytes, status, startedAt: 't', endedAt: null, durationMs: null, message: null });
  const record: CommandRecord = { id: 'cmd_core', serial: 'ABC123', source: 'client', command: 'ls', argv: ['adb', 'shell', 'ls'], stdout: 'a', stderr: '', exitCode: 0, startedAt: 't', durationMs: 12, status: 'succeeded', truncated: false };
  const session = { id: 'log_1', serial: 'ABC123', filters: {}, startedAt: 't', endedAt: null, endReason: null, droppedLines: 0 };
  const core = {
    env: { detect: vi.fn(async () => ({ ok: true, path: 'C:/adb.exe', version: '1.0.41', source: 'manual', error: null })) },
    devices: {
      list: vi.fn(async () => [device]),
      track: vi.fn(() => () => undefined),
      detail: vi.fn(async () => ({ serial: 'ABC123', summary: { model: null, brand: null, androidVersion: null, sdkLevel: null, resolution: null }, properties: [] })),
      connect: vi.fn(async () => ({ ok: true as const, serial: '192.168.1.8:5555', host: '192.168.1.8', port: 5555, state: 'device' as const })),
      disconnect: vi.fn(async () => ({ ok: true as const, target: 'all' })),
      tcpip: vi.fn(async () => ({ ok: true as const, serial: 'ABC123', port: 5555, transport: 'tcp' as const })),
      usb: vi.fn(async () => ({ ok: true as const, serial: 'x' })),
    },
    pair: { start: vi.fn(async () => ({ status: 'paired' as const, host: 'h', port: 1 })) },
    screen: { capture: vi.fn(async () => shot) },
    input: { tap: vi.fn(async () => inputEvent), swipe: vi.fn(async () => ({ ...inputEvent, type: 'swipe' as const })), text: vi.fn(async () => ({ ...inputEvent, type: 'text' as const, args: { length: 3 } })), key: vi.fn(async () => ({ ...inputEvent, type: 'keyevent' as const })) },
    apps: {
      list: vi.fn(async () => ({ items: [], partial: false })),
      install: vi.fn(async () => appOp),
      uninstall: vi.fn(async () => ({ ...appOp, action: 'uninstall' as const })),
      start: vi.fn(async () => appOp),
      stop: vi.fn(async () => ({ ...appOp, action: 'stop' as const })),
    },
    files: {
      list: vi.fn(async () => ({ path: '/sdcard', entries: [] })),
      push: vi.fn(async (a: { local: string; onProgress?: (t: ReturnType<typeof transfer>) => void }) => {
        const id = `ft_${a.local}`;
        a.onProgress?.(transfer('running', 10, id));
        a.onProgress?.(transfer('running', 20, id));
        return transfer('succeeded', 20, id);
      }),
      pull: vi.fn(async (a: { onProgress?: (t: ReturnType<typeof transfer>) => void }) => {
        a.onProgress?.(transfer('running', 5));
        return transfer('succeeded', 5);
      }),
    },
    shell: {
      run: vi.fn(async (a: { command: string; onOutput?: (c: { stream: 'stdout' | 'stderr'; text: string }) => void; onStart?: (r: CommandRecord) => void }) => {
        a.onStart?.({ ...record, command: a.command, status: 'running', stdout: '', stderr: '', exitCode: null, durationMs: 0 });
        a.onOutput?.({ stream: 'stdout', text: 'a' });
        a.onOutput?.({ stream: 'stdout', text: 'b' });
        a.onOutput?.({ stream: 'stderr', text: 'e' });
        return record;
      }),
      cancel: vi.fn(async () => true),
    },
    logcat: {
      start: vi.fn(async (a: { onLines: (l: unknown[], d: number) => void; onEnded?: (s: typeof session) => void }) => {
        const handle = {
          session,
          stop: vi.fn(async () => ({ ...session, endedAt: 't2', endReason: 'stopped' as const })),
          updateFilters: vi.fn(async () => ({ ...session, filters: { levelMin: 'W' } })),
        };
        setTimeout(() => a.onLines([{ time: 't', pid: 1, level: 'I', tag: 'x', message: 'm' }], 0), 5);
        return handle;
      }),
    },
    events: { on: vi.fn(() => () => undefined) },
  };
  return core;
};

let configDir = '';
let homeDir = '';
const calls: Calls = [];
const broadcast: Broadcast = (channel, payload) => {
  calls.push({ channel, payload });
};
const host: HostPort = {
  showOpenDialog: vi.fn(async () => ({ canceled: false, paths: ['C:/a.apk', 'C:/b.apk'] })),
  showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: 'C:/out/x.png' })),
  writeText: vi.fn(),
};
const events = <C extends EventChannel>(channel: C): IpcEventMap[C][] => calls.filter((c) => c.channel === channel).map((c) => c.payload as IpcEventMap[C]);

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
  configDir = mkdtempSync(join(tmpdir(), 'adbdeck-ipc-cfg-'));
  homeDir = mkdtempSync(join(tmpdir(), 'adbdeck-ipc-home-'));
});

afterEach(() => {
  rmSync(configDir, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
});

const setup = (coreOverrides: Record<string, unknown> = {}, extra: Partial<IpcDeps> = {}) => {
  const core = makeCore();
  const mergedRaw: FakeCore = { ...core, ...coreOverrides };
  const merged = mergedRaw as unknown as AdbCore;
  const bus = new ActivityBus();
  const config = new ConfigStore({ dir: configDir, now: () => new Date('2026-12-01T10:00:00.000Z') });
  const hub = new HubServer({ port: null, dir: configDir, bus, token: 'hub-secret-token-9f3a' });
  const registrar = new McpRegistrar({ homeDir, serverName: 'adbdeck-mcp', mcpBinPath: 'D:/mcp.js', resolveNode: async () => 'C:/node.exe', now: () => new Date(2026, 11, 1, 10, 0, 0) });
  const deps: IpcDeps = {
    core: { get current() { return merged; } },
    config,
    bus,
    registrar,
    hub,
    sessions: new SessionRegistry(),
    broadcast,
    host,
    appInfo: () => ({ version: '0.1.0', coreVersion: '0.1.0', nodeVersion: '22', electron: '45', platform: 'win32' }),
    rebuildCore: vi.fn(async (adbPath: string | null) => ({ ok: true as const, path: adbPath, version: 'v', source: 'manual' as const, error: null })),
    isRegularFile: vi.fn(async (p: string) => p === 'C:/adb.exe'),
    writeFile: vi.fn(async () => undefined),
    now: () => new Date('2026-12-01T10:00:00.000Z'),
    ...extra,
  };
  const handlers = createIpcHandlers(deps);
  const call = async <C extends RequestChannel>(channel: C, payload?: unknown) => (handlers.get(channel) as (p: unknown) => Promise<any>)(payload);
  return { deps, handlers, call, core: mergedRaw };
};

describe('IPC 注册表 · 与契约一致（EC-02）', () => {
  it('47 个请求通道全部有 handler，且没有契约外通道', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual([...REQUEST_CHANNELS].sort());
    expect(handlers.size).toBe(47);
  });

  it('CoreError 原样映射为 error.code / message / details；未知异常归 SYS_INTERNAL_ERROR', async () => {
    const core: FakeCore = makeCore();
    core.devices.detail = vi.fn(async () => {
      throw coreError('DEV_STATE_OFFLINE', '设备离线');
    });
    const { call } = setup({ devices: { ...core.devices, detail: core.devices.detail } });
    const r = await call('ipc:devices.detail', { serial: 'x' });
    expect(r).toEqual({ ok: false, error: { code: 'DEV_STATE_OFFLINE', message: '设备离线' } });

    core.apps.stop = vi.fn(async () => {
      throw new Error('boom');
    });
    const s2 = setup({ apps: { ...core.apps, stop: core.apps.stop } });
    const r2 = await s2.call('ipc:apps.stop', { serial: 'x', pkg: 'p' });
    expect(r2).toMatchObject({ ok: false, error: { code: 'SYS_INTERNAL_ERROR', message: 'boom' } });
  });

  it('载荷字段缺失 / 类型错误 → SYS_ARG_INVALID + details.field', async () => {
    const { call } = setup();
    expect(await call('ipc:devices.detail', {})).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'serial' } } });
    expect(await call('ipc:devices.connect', { host: 'h', port: 70000 })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'port' } } });
    expect(await call('ipc:input.tap', { serial: 's', x: 1.5, y: 2 })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'x' } } });
    expect(await call('ipc:screen.save', { png: 'not-bytes' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'png' } } });
    expect(await call('ipc:apps.install', { serial: 's', apkPaths: [] })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
  });
});

describe('IPC · 环境与设置', () => {
  it('env.detect / settings.get（warning 透传）/ settings.update / app.info', async () => {
    const { call, deps } = setup();
    expect(await call('ipc:env.detect')).toMatchObject({ ok: true, data: { ok: true, path: 'C:/adb.exe' } });
    expect(await call('ipc:settings.get')).toEqual({ ok: true, data: { adbPath: null, locale: 'zh-CN', lastSerial: null, hubPort: null, rememberLastDevice: true } });
    const upd = await call('ipc:settings.update', { patch: { hubPort: 52000, rememberLastDevice: false } });
    expect(upd.data).toMatchObject({ hubPort: 52000, rememberLastDevice: false });
    expect((await deps.config.getSettings()).data.hubPort).toBe(52000);
    expect(await call('ipc:settings.update', { patch: { adbPath: 'x' } })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'adbPath' } } });
    expect(await call('ipc:app.info')).toMatchObject({ ok: true, data: { version: '0.1.0', platform: 'win32' } });
  });

  it('settings.get 在配置损坏时返回 CFG_STORE_CORRUPT warning', async () => {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(configDir, 'settings.json'), '{ broken');
    const r = await setup().call('ipc:settings.get');
    expect(r.ok).toBe(true);
    expect(r.warning?.code).toBe('CFG_STORE_CORRUPT');
  });

  it('env.setAdbPath：非文件 → SYS_ARG_INVALID 不保存；有效路径 → 持久化 + 重建核心 + 返回 env', async () => {
    const { call, deps } = setup();
    const bad = await call('ipc:env.setAdbPath', { adbPath: 'C:/missing.exe' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
    expect((await deps.config.getSettings()).data.adbPath).toBeNull();
    const good = await call('ipc:env.setAdbPath', { adbPath: 'C:/adb.exe' });
    expect(good).toMatchObject({ ok: true, data: { env: { ok: true, path: 'C:/adb.exe' } } });
    expect((await deps.config.getSettings()).data.adbPath).toBe('C:/adb.exe');
    expect(deps.rebuildCore).toHaveBeenCalledWith('C:/adb.exe');
    const reset = await call('ipc:env.setAdbPath', { adbPath: null });
    expect(reset.ok).toBe(true);
    expect((await deps.config.getSettings()).data.adbPath).toBeNull();
  });
});

describe('IPC · 设备与配对', () => {
  it('list / detail 透传核心', async () => {
    const { call, core } = setup();
    expect((await call('ipc:devices.list')).data[0].serial).toBe('ABC123');
    expect(core.devices.list).toHaveBeenCalledTimes(1);
    await call('ipc:devices.detail', { serial: 'ABC123' });
    expect(core.devices.detail).toHaveBeenCalledWith('ABC123');
  });

  it('select：rememberLastDevice=true 写 lastSerial；false 不写；null 清除', async () => {
    const { call, deps } = setup();
    expect(await call('ipc:devices.select', { serial: 'ABC' })).toEqual({ ok: true, data: { serial: 'ABC' } });
    expect((await deps.config.getSettings()).data.lastSerial).toBe('ABC');
    expect(await call('ipc:devices.select', { serial: null })).toEqual({ ok: true, data: { serial: null } });
    await deps.config.updateSettings({ rememberLastDevice: false });
    await call('ipc:devices.select', { serial: 'XYZ' });
    expect((await deps.config.getSettings()).data.lastSerial).toBeNull();
  });

  it('connect：广播 pairing connecting；失败广播 failed 并返回错误', async () => {
    const core = makeCore();
    const okRun = setup();
    expect((await okRun.call('ipc:devices.connect', { host: '192.168.1.8', port: 5555 })).ok).toBe(true);
    expect(events('ipc:event.pairing').map((p) => p.state)).toEqual(['connecting']);

    calls.length = 0;
    const failFn = vi.fn(async () => {
      throw coreError('DEV_CONNECT_UNPAIRED', 'failed to authenticate');
    });
    const bad = setup({ devices: { ...core.devices, connect: failFn } });
    const r = await bad.call('ipc:devices.connect', { host: '192.168.1.8', port: 5555 });
    expect(r).toMatchObject({ ok: false, error: { code: 'DEV_CONNECT_UNPAIRED' } });
    expect(events('ipc:event.pairing').map((p) => p.state)).toEqual(['connecting', 'failed']);
    expect(events('ipc:event.pairing')[1]?.error?.code).toBe('DEV_CONNECT_UNPAIRED');
  });

  it('disconnect all / tcpip 默认端口 / usb', async () => {
    const { call, core } = setup();
    await call('ipc:devices.disconnect', { all: true });
    expect(core.devices.disconnect).toHaveBeenCalledWith({ all: true });
    await call('ipc:devices.disconnect', { host: 'h', port: 1 });
    expect(core.devices.disconnect).toHaveBeenLastCalledWith({ host: 'h', port: 1 });
    await call('ipc:devices.tcpip', { serial: 'ABC' });
    expect(core.devices.tcpip).toHaveBeenCalledWith({ serial: 'ABC' });
    await call('ipc:devices.tcpip', { serial: 'ABC', port: 4444 });
    expect(core.devices.tcpip).toHaveBeenLastCalledWith({ serial: 'ABC', port: 4444 });
    await call('ipc:devices.usb', { serial: 'x' });
    expect(core.devices.usb).toHaveBeenCalledWith({ serial: 'x' });
    expect(await call('ipc:devices.tcpip', { serial: 'ABC', port: 80 })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
  });

  it('pair.start：配对码校验；pairing → paired；失败 → failed', async () => {
    const { call, core } = setup();
    expect(await call('ipc:pair.start', { host: 'h', port: 1, code: '12345' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'code' } } });
    expect(core.pair.start).not.toHaveBeenCalled();
    expect((await call('ipc:pair.start', { host: 'h', port: 1, code: '123456' })).ok).toBe(true);
    expect(events('ipc:event.pairing').map((p) => p.state)).toEqual(['pairing', 'paired']);
    core.pair.start = vi.fn(async () => {
      throw coreError('DEV_PAIR_TIMEOUT');
    });
    calls.length = 0;
    const bad = setup({ pair: core.pair });
    expect((await bad.call('ipc:pair.start', { host: 'h', port: 1, code: '000000' })).ok).toBe(false);
    expect(events('ipc:event.pairing').map((p) => p.state)).toEqual(['pairing', 'failed']);
  });
});

describe('IPC · 配对记录与连接档案', () => {
  it('CRUD 经配置存储；warning 透传', async () => {
    const { call, deps } = setup();
    const p = await call('ipc:pairings.save', { host: '192.168.1.8', port: 38001, alias: '客厅' });
    expect(p.data).toMatchObject({ host: '192.168.1.8', alias: '客厅', pairedAt: '2026-12-01T10:00:00.000Z' });
    expect((await call('ipc:pairings.list')).data).toHaveLength(1);
    expect(await call('ipc:pairings.delete', { id: p.data.id })).toEqual({ ok: true, data: undefined });
    expect((await call('ipc:pairings.list')).data).toHaveLength(0);
    const prof = await call('ipc:profiles.save', { alias: '手机', host: '192.168.1.8', port: 5555, connectionMode: 'wireless_pairing' });
    expect(prof.data.id.startsWith('prf_')).toBe(true);
    expect(await call('ipc:profiles.save', { alias: 'x', host: 'h', port: 1, connectionMode: 'usb' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
    expect(await call('ipc:profiles.save', { alias: '手机', host: 'h', port: 1, connectionMode: 'wireless_tcpip' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_ALIAS_DUPLICATE' } });
    expect((await call('ipc:profiles.list')).data).toHaveLength(1);
    expect((await deps.config.listProfiles()).warning).toBeUndefined();
  });

  it('profiles.connect：成功更新 lastConnectedAt；失败不更新并透传错误码', async () => {
    const { call, core } = setup();
    const prof = (await call('ipc:profiles.save', { alias: '手机', host: '192.168.1.8', port: 5555, connectionMode: 'wireless_tcpip' })).data;
    const r = await call('ipc:profiles.connect', { id: prof.id });
    expect(r.ok).toBe(true);
    expect(r.data.profile.lastConnectedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(r.data.result.state).toBe('device');
    expect(events('ipc:event.pairing').map((p) => p.state)).toEqual(['connecting']);
    expect(await call('ipc:profiles.connect', { id: 'prf_missing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_NOT_FOUND' } });
    core.devices.connect = vi.fn(async () => {
      throw coreError('DEV_CONNECT_TIMEOUT');
    });
    const bad = setup({ devices: { ...core.devices, connect: core.devices.connect } });
    const r2 = await bad.call('ipc:profiles.connect', { id: prof.id });
    expect(r2).toMatchObject({ ok: false, error: { code: 'DEV_CONNECT_TIMEOUT' } });
    expect((await bad.deps.config.listProfiles()).data[0].lastConnectedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(await bad.call('ipc:profiles.delete', { id: prof.id })).toEqual({ ok: true, data: undefined });
    expect(await bad.call('ipc:profiles.delete', { id: prof.id })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_NOT_FOUND' } });
  });
});

describe('IPC · 截图与输入', () => {
  it('capture / save（取消 / 写入 / 写失败 SCR_SAVE_FAILED）', async () => {
    const { call, deps } = setup();
    const shot = await call('ipc:screen.capture', { serial: 'ABC' });
    expect(shot.data.png).toBeInstanceOf(Uint8Array);
    vi.mocked(host.showSaveDialog).mockResolvedValueOnce({ canceled: true, filePath: undefined });
    expect(await call('ipc:screen.save', { png: new Uint8Array([1]), suggestedName: 'a.png' })).toEqual({ ok: true, data: { canceled: true } });
    expect(await call('ipc:screen.save', { png: new Uint8Array([1, 2]) })).toEqual({ ok: true, data: { canceled: false, path: 'C:/out/x.png' } });
    expect(deps.writeFile).toHaveBeenCalledWith('C:/out/x.png', new Uint8Array([1, 2]));
    const failing = setup({}, { writeFile: vi.fn(async () => {
      throw new Error('EACCES');
    }) });
    expect(await failing.call('ipc:screen.save', { png: new Uint8Array([1]) })).toMatchObject({ ok: false, error: { code: 'SCR_SAVE_FAILED' } });
  });

  it('tap / swipe / text / key 按契约字段调用核心', async () => {
    const { call, core } = setup();
    expect((await call('ipc:input.tap', { serial: 'ABC', x: 10, y: 20 })).data.type).toBe('tap');
    expect(core.input.tap).toHaveBeenCalledWith({ serial: 'ABC', x: 10, y: 20 });
    await call('ipc:input.swipe', { serial: 'ABC', fromX: 1, fromY: 2, toX: 3, toY: 4 });
    expect(core.input.swipe).toHaveBeenCalledWith({ serial: 'ABC', fromX: 1, fromY: 2, toX: 3, toY: 4 });
    await call('ipc:input.swipe', { serial: 'ABC', fromX: 1, fromY: 2, toX: 3, toY: 4, durationMs: 500 });
    expect(core.input.swipe).toHaveBeenLastCalledWith({ serial: 'ABC', fromX: 1, fromY: 2, toX: 3, toY: 4, durationMs: 500 });
    await call('ipc:input.text', { serial: 'ABC', text: 'hi' });
    expect(core.input.text).toHaveBeenCalledWith({ serial: 'ABC', text: 'hi' });
    expect(await call('ipc:input.text', { serial: 'ABC', text: 'x'.repeat(1025) })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
    await call('ipc:input.key', { serial: 'ABC', key: 'HOME' });
    expect(core.input.key).toHaveBeenCalledWith({ serial: 'ABC', key: 'HOME' });
  });
});

describe('IPC · 应用', () => {
  it('list 透传 scope / keyword / force；install 顺序执行，第一个失败即 reject', async () => {
    const { call, core } = setup();
    await call('ipc:apps.list', { serial: 'ABC', scope: 'all', keyword: 'ca', force: true });
    expect(core.apps.list).toHaveBeenCalledWith({ serial: 'ABC', scope: 'all', keyword: 'ca', force: true });
    await call('ipc:apps.list', { serial: 'ABC' });
    expect(core.apps.list).toHaveBeenLastCalledWith({ serial: 'ABC' });
    expect(await call('ipc:apps.list', { serial: 'ABC', scope: 'system' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });

    const ok = await call('ipc:apps.install', { serial: 'ABC', apkPaths: ['a.apk', 'b.apk'], replace: false });
    expect(ok.data).toHaveLength(2);
    expect(core.apps.install).toHaveBeenNthCalledWith(1, { serial: 'ABC', apk: 'a.apk', replace: false });
    core.apps.install = vi.fn(async (a: { apk: string }) => {
      if (a.apk === 'bad.apk') throw coreError('APP_INSTALL_FAILED', 'INSTALL_FAILED_UPDATE_INCOMPATIBLE');
      return { ok: true as const, action: 'install' as const, package: 'p', durationMs: 1 };
    });
    const bad = setup({ apps: { ...core.apps, install: core.apps.install } });
    const r = await bad.call('ipc:apps.install', { serial: 'ABC', apkPaths: ['good.apk', 'bad.apk', 'never.apk'] });
    expect(r).toMatchObject({ ok: false, error: { code: 'APP_INSTALL_FAILED' } });
    expect(core.apps.install).toHaveBeenCalledTimes(2);
  });

  it('uninstall / start（含 component）/ stop', async () => {
    const { call, core } = setup();
    (await call('ipc:apps.uninstall', { serial: 'ABC', pkg: 'p' })).data.action === 'uninstall';
    expect(core.apps.uninstall).toHaveBeenCalledWith({ serial: 'ABC', pkg: 'p' });
    await call('ipc:apps.start', { serial: 'ABC', pkg: 'p', component: 'p/.Main' });
    expect(core.apps.start).toHaveBeenCalledWith({ serial: 'ABC', pkg: 'p', component: 'p/.Main' });
    await call('ipc:apps.start', { serial: 'ABC', pkg: 'p' });
    expect(core.apps.start).toHaveBeenLastCalledWith({ serial: 'ABC', pkg: 'p' });
    await call('ipc:apps.stop', { serial: 'ABC', pkg: 'p' });
    expect(core.apps.stop).toHaveBeenCalledWith({ serial: 'ABC', pkg: 'p' });
  });
});

describe('IPC · 文件', () => {
  it('list / push（进度广播：进行中每 200 ms 一次，终态必播）/ pull', async () => {
    const { call, core } = setup();
    await call('ipc:files.list', { serial: 'ABC', path: '/sdcard/DCIM' });
    expect(core.files.list).toHaveBeenCalledWith({ serial: 'ABC', path: '/sdcard/DCIM' });
    const pushed = await call('ipc:files.push', { serial: 'ABC', localPaths: ['a', 'b'], remoteDir: '/sdcard' });
    expect(pushed.data).toHaveLength(2);
    expect(core.files.push).toHaveBeenCalledTimes(2);
    const evs = events('ipc:event.transfer');
    // 两次 push 各：running(10) → 同一 200 ms 内 running(20) 被合并 → succeeded 必播
    expect(evs.map((t) => t.status)).toEqual(['running', 'succeeded', 'running', 'succeeded']);
    calls.length = 0;
    const pulled = await call('ipc:files.pull', { serial: 'ABC', remotePath: '/sdcard/a', localDir: 'C:/out' });
    expect(pulled.data.status).toBe('succeeded');
    expect(core.files.pull.mock.calls[0][0]).toMatchObject({ serial: 'ABC', remote: '/sdcard/a', localDir: 'C:/out' });
    expect(events('ipc:event.transfer').map((t) => t.status)).toEqual(['running', 'succeeded']);
  });

  it('push 第一个失败即 reject（FIL_*）', async () => {
    const core = makeCore();
    core.files.push = vi.fn(async (a: { local: string }) => {
      if (a.local === 'bad') throw coreError('FIL_LOCAL_NOT_FOUND');
      return { id: 'ft', serial: 'ABC', direction: 'push', local: 'a', remote: '/r', bytes: 1, status: 'succeeded', startedAt: 't', endedAt: 't', durationMs: 1, message: null } as never;
    });
    const { call } = setup({ files: { ...core.files, push: core.files.push } });
    expect(await call('ipc:files.push', { serial: 'ABC', localPaths: ['bad'], remoteDir: '/r' })).toMatchObject({ ok: false, error: { code: 'FIL_LOCAL_NOT_FOUND' } });
  });
});

describe('IPC · 命令', () => {
  it('run：广播 start → chunk（50 ms 合并）→ state；返回终态记录；取消经 AbortSignal', async () => {
    const { call, core, deps } = setup();
    const r = await call('ipc:shell.run', { serial: 'ABC', command: 'ls -la', timeoutMs: 5000 });
    expect(r.data.id).toBe('cmd_core');
    expect(r.data.status).toBe('succeeded');
    const evs = events('ipc:event.command');
    expect(evs[0].kind).toBe('start');
    expect(evs[0].record?.command).toBe('ls -la');
    expect(evs[0].record?.status).toBe('running');
    // commandId 以核心 onStart 回调的命令记录 id 为准
    expect(evs[0].commandId).toBe('cmd_core');
    expect(evs[0].record?.id).toBe('cmd_core');
    const chunks = evs.filter((e) => e.kind === 'chunk');
    expect(chunks.map((c) => [c.stream, c.text])).toEqual([['stdout', 'ab'], ['stderr', 'e']]);
    expect(evs[evs.length - 1].kind).toBe('state');
    expect(evs[evs.length - 1].record?.id).toBe('cmd_core');
    expect(evs[evs.length - 1].commandId).toBe(evs[0].commandId);
    expect(core.shell.run.mock.calls[0][0]).toMatchObject({ serial: 'ABC', command: 'ls -la', timeoutMs: 5000 });
    expect(deps.sessions.controllerFor(evs[0].commandId)).toBeUndefined();

    // 运行中取消：controller 触发 abort
    let aborted = false;
    const rec: Record<string, unknown> = r.data;
    core.shell.run = vi.fn((a: { signal?: AbortSignal; onStart?: (rec: Record<string, unknown>) => void }) => new Promise((resolve) => {
      a.onStart?.({ ...rec, id: 'cmd_core2', status: 'running', stdout: '', stderr: '', exitCode: null, durationMs: 0 });
      a.signal?.addEventListener('abort', () => {
        aborted = true;
        resolve({ ...r.data, status: 'cancelled', exitCode: null });
      });
    }));
    const run2 = setup({ shell: { ...core.shell, run: core.shell.run } });
    calls.length = 0;
    const pending = run2.call('ipc:shell.run', { serial: 'ABC', command: 'sleep 100' });
    await new Promise((res) => setTimeout(res, 5));
    const streamId = 'cmd_core2';
    expect(events('ipc:event.command')[0].commandId).toBe(streamId);
    expect(await run2.call('ipc:shell.cancel', { commandId: streamId })).toEqual({ ok: true, data: true });
    const done = await pending;
    expect(aborted).toBe(true);
    expect(done.data.status).toBe('cancelled');
    calls.length = 0;
    expect(await run2.call('ipc:shell.cancel', { commandId: 'cmd_other' })).toEqual({ ok: true, data: true });
    expect(core.shell.cancel).toHaveBeenCalledWith('cmd_other');
  });

  it('参数校验：CMD_ARG_EMPTY / CMD_ARG_TOO_LONG / CMD_ARG_TIMEOUT_RANGE（不广播）', async () => {
    const { call } = setup();
    expect(await call('ipc:shell.run', { serial: 'ABC', command: '  ' })).toMatchObject({ ok: false, error: { code: 'CMD_ARG_EMPTY' } });
    expect(await call('ipc:shell.run', { serial: 'ABC', command: 'x'.repeat(4097) })).toMatchObject({ ok: false, error: { code: 'CMD_ARG_TOO_LONG' } });
    expect(await call('ipc:shell.run', { serial: 'ABC', command: 'ls', timeoutMs: 500 })).toMatchObject({ ok: false, error: { code: 'CMD_ARG_TIMEOUT_RANGE' } });
    expect(events('ipc:event.command')).toHaveLength(0);
  });
});

describe('IPC · 日志', () => {
  it('start → 行广播；updateFilters 透传；stop 广播 ended（只一次）且幂等', async () => {
    const { call, core } = setup();
    const started = await call('ipc:logcat.start', { serial: 'ABC', filters: { levelMin: 'I', tags: ['ActivityManager:I'] } });
    expect(started.data.id).toBe('log_1');
    expect(core.logcat.start.mock.calls[0][0]).toMatchObject({ serial: 'ABC', filters: { levelMin: 'I', tags: ['ActivityManager:I'] } });
    await new Promise((res) => setTimeout(res, 15));
    expect(events('ipc:event.logcat')[0]).toMatchObject({ sessionId: 'log_1', serial: 'ABC', dropped: 0, lines: [{ level: 'I', tag: 'x', message: 'm' }] });
    const updated = await call('ipc:logcat.updateFilters', { sessionId: 'log_1', filters: { pid: 123 } });
    expect(updated.data.filters).toEqual({ levelMin: 'W' });
    expect(await call('ipc:logcat.updateFilters', { sessionId: 'log_1', filters: { levelMin: 'X' } })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
    const stopped = await call('ipc:logcat.stop', { sessionId: 'log_1' });
    expect(stopped.data.endReason).toBe('stopped');
    expect(events('ipc:event.logcat').filter((e) => e.ended)).toHaveLength(1);
    expect(events('ipc:event.logcat').find((e) => e.ended)?.ended?.endReason).toBe('stopped');
    const again = await call('ipc:logcat.stop', { sessionId: 'log_1' });
    expect(again.data.endReason).toBe('stopped');
    expect(events('ipc:event.logcat').filter((e) => e.ended)).toHaveLength(1);
    const unknown = await call('ipc:logcat.stop', { sessionId: 'log_unknown' });
    expect(unknown.data).toMatchObject({ id: 'log_unknown', endReason: 'stopped' });
    expect(await call('ipc:logcat.updateFilters', { sessionId: 'log_unknown', filters: {} })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
  });
});

describe('IPC · MCP 接入 / 通道 / 本机工具', () => {
  it('mcp.status / register（未知工具整体拒绝）/ export（未找到 Node 附 warning）', async () => {
    const { call } = setup();
    const st = await call('ipc:mcp.status');
    expect(st.data.map((r: { tool: string }) => r.tool)).toEqual(['zcode', 'cursor', 'codex']);
    expect(await call('ipc:mcp.register', { tools: ['cursor', 'nope'] })).toMatchObject({ ok: false, error: { code: 'MCP_TOOL_UNKNOWN' } });
    expect(await call('ipc:mcp.register', { tools: [] })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
    const reg = await call('ipc:mcp.register', { tools: ['cursor'] });
    expect(reg.data[0]).toMatchObject({ tool: 'cursor', status: 'missing' });
    const exp = await call('ipc:mcp.export', { tool: 'codex' });
    expect(exp.data.format).toBe('toml');
    expect(exp.data.fragment).toContain('[mcp_servers.adbdeck-mcp]');
    expect(exp.warning).toBeUndefined();
    expect(await call('ipc:mcp.export', { tool: 'nope' })).toMatchObject({ ok: false, error: { code: 'MCP_TOOL_UNKNOWN' } });
    const noNode = setup({}, { registrar: new McpRegistrar({ homeDir, serverName: 'adbdeck-mcp', mcpBinPath: 'D:/mcp.js', resolveNode: async () => null }) });
    const warn = await noNode.call('ipc:mcp.export', { tool: 'zcode' });
    expect(warn.warning.code).toBe('MCP_NODE_NOT_FOUND');
    expect(warn.data.entry.command).toBe('<node 路径>');
    const failed = await noNode.call('ipc:mcp.register', { tools: ['zcode'] });
    expect(failed.data[0]).toMatchObject({ status: 'failed', error: { code: 'MCP_NODE_NOT_FOUND' } });
  });

  it('hub.status 不含 token；dialog.openFile 单选只取第一个 / 过滤器清理；saveFile 写失败 SYS_WRITE_FAILED；clipboard', async () => {
    const { call, deps } = setup();
    const hs = await call('ipc:hub.status');
    expect(hs.data).toEqual({ port: null, connections: 0, status: 'stopped' });
    expect(JSON.stringify(hs)).not.toContain('hub-secret-token-9f3a');
    const single = await call('ipc:dialog.openFile', { filters: [{ name: 'APK', extensions: ['.apk', ''] }] });
    expect(single.data).toEqual({ canceled: false, paths: ['C:/a.apk'] });
    expect(host.showOpenDialog).toHaveBeenLastCalledWith({ filters: [{ name: 'APK', extensions: ['apk'] }] });
    const multi = await call('ipc:dialog.openFile', { multiple: true });
    expect(multi.data.paths).toHaveLength(2);
    expect(host.showOpenDialog).toHaveBeenLastCalledWith({ multiple: true });
    await call('ipc:dialog.openDirectory');
    expect(host.showOpenDialog).toHaveBeenLastCalledWith({ directory: true });
    const saved = await call('ipc:dialog.saveFile', { defaultName: 'adbdeck-mcp.json', content: '{}' });
    expect(saved.data).toEqual({ canceled: false, path: 'C:/out/x.png' });
    expect(deps.writeFile).toHaveBeenCalledWith('C:/out/x.png', '{}');
    const failing = setup({}, { writeFile: vi.fn(async () => {
      throw new Error('EACCES');
    }) });
    expect(await failing.call('ipc:dialog.saveFile', { content: 'x' })).toMatchObject({ ok: false, error: { code: 'SYS_WRITE_FAILED' } });
    expect(await call('ipc:clipboard.write', { text: 'abc' })).toEqual({ ok: true, data: undefined });
    expect(host.writeText).toHaveBeenCalledWith('abc');
  });
});
