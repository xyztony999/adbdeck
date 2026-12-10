import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_CHANNELS, REQUEST_CHANNELS, type EventChannel, type IpcEventMap, type RequestChannel } from '../src/shared/channels';
import type { CommandRecord } from '../src/shared/types';
import type { AdbCore } from '../src/main/adb-core';
import { createIpcHandlers } from '../src/main/ipc';
import type { Broadcast, HostPort, IpcDeps } from '../src/main/ipc';
import { ActivityBus } from '../src/main/services/activity-bus';
import { ConfigStore, PAIRED_DEVICES_FILE } from '../src/main/services/config-store';
import { DiscoveryRegistry } from '../src/main/services/discovery-registry';
import { HubServer } from '../src/main/services/hub-server';
import { McpRegistrar } from '../src/main/services/mcp-registrar';
import { SessionRegistry } from '../src/main/services/session-registry';

// EC-05：handler 测试用 fake 核心（不触碰 adb / 真实设备 / 网络）与临时目录（不写真实用户目录）
type Calls = Array<{ channel: EventChannel; payload: unknown }>;

const coreError = (code: string, message = code) => Object.assign(new Error(message), { code });

/** 契约 5.1 的通道清单（{ws.api}/device-console-ipc.md v1.5：请求 49、广播 8，顺序照抄）。
 *  这里不引用 src/shared/channels.ts：代码里的清单与注册表一起漂移时，要在这份契约副本上变红。 */
const CONTRACT_REQUEST_CHANNELS = [
  'ipc:env.detect',
  'ipc:env.setAdbPath',
  'ipc:settings.get',
  'ipc:settings.update',
  'ipc:app.info',
  'ipc:devices.list',
  'ipc:devices.detail',
  'ipc:devices.select',
  'ipc:devices.connect',
  'ipc:devices.disconnect',
  'ipc:devices.tcpip',
  'ipc:devices.usb',
  'ipc:pair.start',
  'ipc:pair.prepare',
  'ipc:wireless.discover',
  'ipc:wireless.discoverCancel',
  'ipc:pairedDevices.list',
  'ipc:pairedDevices.save',
  'ipc:pairedDevices.delete',
  'ipc:pairedDevices.refreshPort',
  'ipc:pairedDevices.connect',
  'ipc:screen.capture',
  'ipc:screen.save',
  'ipc:input.tap',
  'ipc:input.swipe',
  'ipc:input.text',
  'ipc:input.key',
  'ipc:apps.list',
  'ipc:apps.install',
  'ipc:apps.uninstall',
  'ipc:apps.start',
  'ipc:apps.stop',
  'ipc:apps.label',
  'ipc:files.list',
  'ipc:files.push',
  'ipc:files.pull',
  'ipc:shell.run',
  'ipc:shell.cancel',
  'ipc:logcat.start',
  'ipc:logcat.updateFilters',
  'ipc:logcat.stop',
  'ipc:mcp.status',
  'ipc:mcp.register',
  'ipc:mcp.export',
  'ipc:hub.status',
  'ipc:dialog.openFile',
  'ipc:dialog.openDirectory',
  'ipc:dialog.saveFile',
  'ipc:clipboard.write',
];
/** 契约 4.4.3 的广播通道清单 */
const CONTRACT_EVENT_CHANNELS = ['ipc:event.env', 'ipc:event.devices', 'ipc:event.pairing', 'ipc:event.activity', 'ipc:event.command', 'ipc:event.logcat', 'ipc:event.transfer', 'ipc:event.hub'];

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
    wireless: { discover: vi.fn(async () => ({ services: [], unavailable: false, scannedMs: 5000 })) },
    screen: { capture: vi.fn(async () => shot) },
    input: { tap: vi.fn(async () => inputEvent), swipe: vi.fn(async () => ({ ...inputEvent, type: 'swipe' as const })), text: vi.fn(async () => ({ ...inputEvent, type: 'text' as const, args: { length: 3 } })), key: vi.fn(async () => ({ ...inputEvent, type: 'keyevent' as const })) },
    apps: {
      label: vi.fn(async () => ({ package: 'com.x', name: '显示名' })),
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
    discoveries: new DiscoveryRegistry(),
    broadcast,
    host,
    appInfo: () => ({ version: '0.1.0', coreVersion: '0.1.0', nodeVersion: '22', electron: '45', platform: 'win32' }),
    hostname: () => 'DESKTOP-TEST',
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
  it('shared/channels 与契约 5.1 逐条一致：请求 49（顺序照抄）、广播 8', () => {
    expect([...REQUEST_CHANNELS]).toEqual(CONTRACT_REQUEST_CHANNELS);
    expect(REQUEST_CHANNELS).toHaveLength(49);
    expect([...EVENT_CHANNELS]).toEqual(CONTRACT_EVENT_CHANNELS);
    expect(EVENT_CHANNELS).toHaveLength(8);
    // v1.2 退役的 7 个通道不在清单里
    for (const gone of ['ipc:pairings.list', 'ipc:pairings.save', 'ipc:pairings.delete', 'ipc:profiles.list', 'ipc:profiles.save', 'ipc:profiles.delete', 'ipc:profiles.connect']) {
      expect(REQUEST_CHANNELS).not.toContain(gone);
    }
  });

  it('49 个请求通道全部有 handler，且没有契约外通道', () => {
    const { handlers } = setup();
    expect([...handlers.keys()].sort()).toEqual([...CONTRACT_REQUEST_CHANNELS].sort());
    expect(handlers.size).toBe(49);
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

  it('detail：属性的中文名与分组由核心标注，响应原样透传（v1.4 契约 4.4.2 / IPC-15：桌面端不另行标注、不重排）', async () => {
    const properties = [
      { key: 'ro.product.model', value: 'Pixel 8', label: '型号', group: 'product' },
      { key: 'ro.build.version.release', value: '14', label: 'Android 版本', group: 'build' },
      { key: 'ro.build.date', value: 'd', group: 'build' },
      { key: 'DEVICE_PROVISIONED', value: '1', group: 'other' },
    ];
    const base = makeCore();
    const summary = { model: 'Pixel 8', brand: 'google', androidVersion: '14', sdkLevel: '34', resolution: null };
    base.devices.detail = vi.fn(async () => ({ serial: 'ABC123', summary, properties }));
    const { call } = setup({ devices: { ...base.devices, detail: base.devices.detail } });
    expect(await call('ipc:devices.detail', { serial: 'ABC123' })).toEqual({ ok: true, data: { serial: 'ABC123', summary, properties } });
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

describe('IPC · 无线服务发现与二维码材料（C-02-03 / I-15 / I-16）', () => {
  it('pair.prepare：名称 = 主机名 ASCII 安全化（≤ 32，不含字母或数字时取 adbdeck）、密码 6 位数字、uri 按契约拼装；不落盘、不广播', async () => {
    const r = await setup({}, { hostname: () => 'Zhang-PC' }).call('ipc:pair.prepare');
    expect(r.ok).toBe(true);
    expect(r.data.name).toBe('Zhang-PC');
    expect(r.data.password).toMatch(/^\d{6}$/);
    expect(r.data.uri).toBe(`WIFI:T:ADB;S:Zhang-PC;P:${r.data.password};;`);
    // Windows 主机名常含中文：非 ASCII 字符逐个替换为 -（S: 段不做转义）；「张三的-PC」→「----PC」
    const cn = await setup({}, { hostname: () => '张三的-PC' }).call('ipc:pair.prepare');
    expect(cn.data.name).toBe('----PC');
    expect(cn.data.uri).toContain('S:----PC;');
    // 纯中文主机名安全化后只剩 -：不含任何字母 / 数字，同样取 adbdeck
    expect((await setup({}, { hostname: () => '张三的电脑' }).call('ipc:pair.prepare')).data.name).toBe('adbdeck');
    // 超长截断到 32；主机名取不到 → adbdeck
    expect((await setup({}, { hostname: () => `a${'b'.repeat(40)}` }).call('ipc:pair.prepare')).data.name).toHaveLength(32);
    const none = await setup({}, { hostname: () => '' }).call('ipc:pair.prepare');
    expect(none.data).toMatchObject({ name: 'adbdeck' });
    expect(none.data.uri).toBe(`WIFI:T:ADB;S:adbdeck;P:${none.data.password};;`);
    // 不落盘（配置目录里没有任何含密码的文件）、不广播
    for (const name of readdirSync(configDir)) {
      expect(readFileSync(join(configDir, name), 'utf8')).not.toMatch(/\d{6}|WIFI:/);
    }
    expect(events('ipc:event.pairing')).toHaveLength(0);
  });

  it('wireless.discover：按载荷调核心；开始时广播一次进度（二维码等待 → waiting / qr，其余 → discovering）；结束不广播', async () => {
    const { call, core } = setup();
    const waiting = await call('ipc:wireless.discover', { id: 'w1', services: ['pairing'], mode: 'first', timeoutMs: 120000 });
    expect(waiting).toEqual({ ok: true, data: { services: [], unavailable: false, scannedMs: 5000 } });
    expect(core.wireless.discover).toHaveBeenCalledTimes(1);
    expect(core.wireless.discover.mock.calls[0][0]).toMatchObject({ services: ['pairing'], timeoutMs: 120000, mode: 'first' });
    expect(core.wireless.discover.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    expect(events('ipc:event.pairing')).toEqual([{ state: 'waiting', method: 'qr' }]);
    calls.length = 0;
    await call('ipc:wireless.discover', { id: 'w2' });
    expect(core.wireless.discover.mock.calls[1][0]).toMatchObject({ services: ['pairing', 'connect'], timeoutMs: 5000, mode: 'window' });
    expect(events('ipc:event.pairing')).toEqual([{ state: 'discovering' }]);
    // 只找配对服务但不是首个即返回（window）→ 不算二维码等待
    calls.length = 0;
    await call('ipc:wireless.discover', { id: 'w3', services: ['pairing'] });
    expect(events('ipc:event.pairing')).toEqual([{ state: 'discovering' }]);
    calls.length = 0;
    await call('ipc:wireless.discover', { id: 'w4', services: ['connect'] });
    expect(events('ipc:event.pairing')).toEqual([{ state: 'discovering' }]);
  });

  it('wireless.discover：参数非法 → SYS_ARG_INVALID（不调核心、不广播）；环境不可用以 unavailable 表达而不是失败（INV-14）', async () => {
    const { call, core } = setup();
    const bad = [
      { services: ['connect'] },
      { id: 'x', services: [] },
      { id: 'x', services: ['nope'] },
      { id: 'x', services: 'connect' },
      { id: 'x', timeoutMs: 0 },
      { id: 'x', timeoutMs: 120001 },
      { id: 'x', timeoutMs: 1.5 },
      { id: 'x', mode: 'any' },
    ];
    for (const payload of bad) {
      expect(await call('ipc:wireless.discover', payload)).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID' } });
    }
    expect(core.wireless.discover).not.toHaveBeenCalled();
    expect(events('ipc:event.pairing')).toHaveLength(0);
    core.wireless.discover = vi.fn(async () => ({ services: [], unavailable: true, scannedMs: 0 }));
    const down = await setup({ wireless: core.wireless }).call('ipc:wireless.discover', { id: 'w5' });
    expect(down).toEqual({ ok: true, data: { services: [], unavailable: true, scannedMs: 0 } });
  });

  it('wireless.discoverCancel：让进行中的发现 abort（核心以已发现的部分 resolve）；无匹配时 cancelled=false（幂等）', async () => {
    const core = makeCore();
    let signal: AbortSignal | undefined;
    core.wireless.discover = vi.fn(
      (a: { signal?: AbortSignal }) =>
        new Promise((resolve) => {
          signal = a.signal;
          signal?.addEventListener('abort', () => resolve({ services: [{ name: 'adb-1', serviceType: 'pairing', host: '192.168.1.8', port: 38001 }], unavailable: false, scannedMs: 100 }));
        }),
    );
    const { call } = setup({ wireless: core.wireless });
    const running = call('ipc:wireless.discover', { id: 'wait-1', services: ['pairing'], mode: 'first', timeoutMs: 120000 });
    await new Promise((r) => setTimeout(r, 5));
    expect(await call('ipc:wireless.discoverCancel', { id: 'nope' })).toEqual({ ok: true, data: { cancelled: false } });
    expect(await call('ipc:wireless.discoverCancel', { id: 'wait-1' })).toEqual({ ok: true, data: { cancelled: true } });
    expect(signal?.aborted).toBe(true);
    expect((await running).ok).toBe(true);
    // 发现已结束：再取消返回 false
    expect(await call('ipc:wireless.discoverCancel', { id: 'wait-1' })).toEqual({ ok: true, data: { cancelled: false } });
    expect(await call('ipc:wireless.discoverCancel', {})).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'id' } } });
  });
});

describe('DiscoveryRegistry · 进行中的发现登记', () => {
  it('同一 id 再 start 取消旧的；finish 只注销自己那次；cancelAll 取消全部', () => {
    const reg = new DiscoveryRegistry();
    const first = reg.start('a');
    const second = reg.start('a');
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);
    const other = reg.start('b');
    // 旧调用的 finish 不误删取代它的那次
    reg.finish('a', first);
    expect(reg.cancel('a')).toBe(true);
    expect(second.signal.aborted).toBe(true);
    expect(reg.cancel('a')).toBe(false);
    expect(reg.cancelAll()).toBe(1);
    expect(other.signal.aborted).toBe(true);
    expect(reg.cancelAll()).toBe(0);
  });
});

describe('IPC · 已配对设备（D-02-01 / D-02-02）', () => {
  const saveOne = (call: <C extends RequestChannel>(c: C, p?: unknown) => Promise<any>, extra: Record<string, unknown> = {}) =>
    call('ipc:pairedDevices.save', { alias: '手机', host: '192.168.1.8', port: 5555, connectionMode: 'wireless_pairing', ...extra });

  it('list：online 按 adb 当前列表实时计算，按上次连接倒序（null 在后）；adb 不可用不失败', async () => {
    const { call, deps, core } = setup();
    const a = (await call('ipc:pairedDevices.save', { host: '192.168.1.8', port: 5555, connectionMode: 'wireless_tcpip' })).data;
    const b = (await call('ipc:pairedDevices.save', { host: '192.168.1.9', port: 5555, connectionMode: 'wireless_pairing' })).data;
    const c = (await call('ipc:pairedDevices.save', { host: '192.168.1.10', port: 5555, connectionMode: 'wireless_pairing' })).data;
    await deps.config.touchPairedDeviceConnected(b.id);
    expect((await call('ipc:pairedDevices.list')).data.map((p: { id: string; online: boolean }) => [p.id, p.online])).toEqual([
      [b.id, false],
      [a.id, false],
      [c.id, false],
    ]);
    // 在线 = host:port 等于某 state=device 的 tcp 设备的 serial
    core.devices.list = vi.fn(async () => [
      { serial: '192.168.1.8:5555', state: 'device', transport: 'tcp', connectionMode: 'wireless_tcpip', model: 'Pixel 8', product: 'akita' },
      { serial: '192.168.1.9:5555', state: 'offline', transport: 'tcp', connectionMode: 'wireless_pairing', model: '', product: '' },
    ]);
    const online = await setup({ devices: { ...core.devices, list: core.devices.list } }).call('ipc:pairedDevices.list');
    expect(online.data.find((p: { id: string }) => p.id === a.id).online).toBe(true);
    expect(online.data.find((p: { id: string }) => p.id === b.id).online).toBe(false);
    // adb 不可用（读不到设备列表）：不失败，全部按离线返回
    core.devices.list = vi.fn(async () => {
      throw coreError('ADB_ENV_NOT_FOUND');
    });
    const noAdb = await setup({ devices: { ...core.devices, list: core.devices.list } }).call('ipc:pairedDevices.list');
    expect(noAdb.ok).toBe(true);
    expect(noAdb.data.every((p: { online: boolean }) => p.online === false)).toBe(true);
  });

  it('save：upsert（无 id 且已有同 host:port → 更新它）；未传 alias / pairedAt 保留原值；只存连接地址（INV-13）', async () => {
    const { call } = setup();
    const first = (await saveOne(call, { pairedAt: '2026-12-01T09:00:00.000Z' })).data;
    expect(first.id.startsWith('prd_')).toBe(true);
    expect(first).toEqual({ id: first.id, alias: '手机', host: '192.168.1.8', port: 5555, connectionMode: 'wireless_pairing', pairedAt: '2026-12-01T09:00:00.000Z', lastConnectedAt: null });
    // 自动保存：同一地址再存一次（不带别名）→ 更新同一条，别名与配对时间保留
    expect((await call('ipc:pairedDevices.save', { host: '192.168.1.8', port: 5555, connectionMode: 'wireless_pairing' })).data).toEqual(first);
    expect((await call('ipc:pairedDevices.list')).data).toHaveLength(1);
    // 编辑：带 id 更新该条
    expect((await saveOne(call, { id: first.id, alias: '客厅手机', port: 5556 })).data).toMatchObject({ id: first.id, alias: '客厅手机', port: 5556, pairedAt: '2026-12-01T09:00:00.000Z' });
    // 别名可重复；另一地址 = 另一条
    const second = (await saveOne(call, { host: '192.168.1.9' })).data;
    expect(second.alias).toBe('手机');
    expect((await call('ipc:pairedDevices.list')).data).toHaveLength(2);
    expect(await saveOne(call, { id: 'prd_missing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_NOT_FOUND' } });
    // 文件里只有连接地址：配对端口 / 配对码 / 二维码密码即使混进载荷也不落盘
    expect(readFileSync(join(configDir, PAIRED_DEVICES_FILE), 'utf8')).not.toMatch(/code|password|pairPort|123456|38001/i);
    expect(JSON.parse(readFileSync(join(configDir, PAIRED_DEVICES_FILE), 'utf8'))[0]).toEqual({ ...first, port: 5556, alias: '客厅手机' });
  });

  it('save：载荷缺字段 / 类型错 → SYS_ARG_INVALID；host / port / connectionMode / alias 取值非法 → CFG_PROFILE_VALIDATE_FAILED（字段级）', async () => {
    const { call } = setup();
    // 结构问题（缺字段、类型不对）→ SYS_ARG_INVALID
    expect(await call('ipc:pairedDevices.save', { port: 5555, connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'host' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'h', connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'port' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'h', port: '5555', connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'port' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'h', port: 5555, alias: 3, connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'alias' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'h', port: 5555 })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'connectionMode' } } });
    // 取值非法 → CFG_PROFILE_VALIDATE_FAILED（契约 4.4.2：host / port / connectionMode 同一类错误码）
    expect(await call('ipc:pairedDevices.save', { host: 'h', port: 70000, connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_VALIDATE_FAILED', details: { field: 'port' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'h', port: 0, connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_VALIDATE_FAILED', details: { field: 'port' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'h', port: 5555, connectionMode: 'usb' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_VALIDATE_FAILED', details: { field: 'connectionMode' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'not a host', port: 5555, connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_VALIDATE_FAILED', details: { field: 'host' } } });
    expect(await call('ipc:pairedDevices.save', { host: '', port: 5555, connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_VALIDATE_FAILED', details: { field: 'host' } } });
    expect(await call('ipc:pairedDevices.save', { host: 'h', port: 5555, alias: 'x'.repeat(33), connectionMode: 'wireless_pairing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_VALIDATE_FAILED', details: { field: 'alias' } } });
    expect((await call('ipc:pairedDevices.list')).data).toHaveLength(0);
  });

  it('delete：只删记录（不动设备）；已不存在时幂等成功', async () => {
    const { call, core } = setup();
    const saved = (await saveOne(call)).data;
    expect(await call('ipc:pairedDevices.delete', { id: saved.id })).toEqual({ ok: true, data: undefined });
    expect(await call('ipc:pairedDevices.delete', { id: saved.id })).toEqual({ ok: true, data: undefined });
    expect(core.devices.disconnect).not.toHaveBeenCalled();
    expect((await call('ipc:pairedDevices.list')).data).toHaveLength(0);
    expect(events('ipc:event.pairing')).toHaveLength(0);
  });

  it('refreshPort：取 host 相同的首个连接服务回写 port；发现不到 / 不可用 → updated=false 不报错；记录不存在 → CFG_PROFILE_NOT_FOUND', async () => {
    const core = makeCore();
    core.wireless.discover = vi.fn(async () => ({
      services: [
        { name: 'adb-other', serviceType: 'connect', host: '192.168.1.50', port: 40000 },
        { name: 'adb-1', serviceType: 'connect', host: '192.168.1.8', port: 37123 },
        { name: 'adb-1b', serviceType: 'connect', host: '192.168.1.8', port: 37124 },
      ],
      unavailable: false,
      scannedMs: 5000,
    }));
    const { call, deps } = setup({ wireless: core.wireless });
    const saved = (await call('ipc:pairedDevices.save', { host: '192.168.1.8', port: 5555, connectionMode: 'wireless_pairing' })).data;
    calls.length = 0;
    const r = await call('ipc:pairedDevices.refreshPort', { id: saved.id });
    expect(r.data).toMatchObject({ updated: true, port: 37123, unavailable: false, device: { id: saved.id, host: '192.168.1.8', port: 37123, online: false } });
    expect(core.wireless.discover).toHaveBeenCalledWith({ services: ['connect'], timeoutMs: 5000 });
    expect(events('ipc:event.pairing')).toEqual([{ state: 'discovering', host: '192.168.1.8', port: 5555 }]);
    expect((await deps.config.listPairedDevices()).data[0].port).toBe(37123);
    // 发现不到：不报错，端口保持原值
    core.wireless.discover = vi.fn(async () => ({ services: [], unavailable: false, scannedMs: 5000 }));
    const none = setup({ wireless: core.wireless });
    expect((await none.call('ipc:pairedDevices.refreshPort', { id: saved.id })).data).toMatchObject({ updated: false, port: 37123, unavailable: false });
    // 环境不可用（防火墙 / 无网络）：同样不算失败
    core.wireless.discover = vi.fn(async () => ({ services: [], unavailable: true, scannedMs: 0 }));
    const down = setup({ wireless: core.wireless });
    expect((await down.call('ipc:pairedDevices.refreshPort', { id: saved.id })).data).toMatchObject({ updated: false, unavailable: true });
    // 发现意外抛出：按不可用处理并记日志，刷新端口不因发现而失败（INV-14）
    core.wireless.discover = vi.fn(async () => {
      throw new Error('boom');
    });
    const thrown = setup({ wireless: core.wireless }, { log: vi.fn() });
    expect((await thrown.call('ipc:pairedDevices.refreshPort', { id: saved.id })).data).toMatchObject({ updated: false, unavailable: true });
    expect(thrown.deps.log).toHaveBeenCalled();
    expect(await call('ipc:pairedDevices.refreshPort', { id: 'prd_missing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_NOT_FOUND' } });
  });

  it('refreshPort：发现到的新端口与另一条记录相同时合并为一条（INV-13）；响应里是被刷新的那条（带上被并入记录的别名）', async () => {
    const core = makeCore();
    core.wireless.discover = vi.fn(async () => ({ services: [{ name: 'adb-1', serviceType: 'connect', host: '192.168.1.8', port: 39000 }], unavailable: false, scannedMs: 5000 }));
    const { call, deps } = setup({ wireless: core.wireless });
    // 同一台手机重新配对后在新的连接端口留下第二条记录
    const stale = (await call('ipc:pairedDevices.save', { host: '192.168.1.8', port: 38000, connectionMode: 'wireless_pairing' })).data;
    const fresh = (await call('ipc:pairedDevices.save', { host: '192.168.1.8', port: 39000, connectionMode: 'wireless_pairing', alias: '新记录' })).data;
    const r = await call('ipc:pairedDevices.refreshPort', { id: stale.id });
    expect(r.data).toMatchObject({ updated: true, port: 39000, device: { id: stale.id, alias: '新记录', host: '192.168.1.8', port: 39000 } });
    expect((await deps.config.listPairedDevices()).data.map((p: { id: string }) => p.id)).toEqual([stale.id]);
    expect(fresh.id).not.toBe(stale.id);
  });

  it('connect：离线 → core.devices.connect；成功更新 lastConnectedAt，失败不更新、错误码透传', async () => {
    const { call, deps, core } = setup();
    const saved = (await call('ipc:pairedDevices.save', { host: '192.168.1.8', port: 5555, connectionMode: 'wireless_pairing' })).data;
    calls.length = 0;
    const r = await call('ipc:pairedDevices.connect', { id: saved.id });
    expect(r.data.result).toMatchObject({ ok: true, serial: '192.168.1.8:5555', host: '192.168.1.8', port: 5555, state: 'device' });
    expect(r.data.device).toMatchObject({ id: saved.id, lastConnectedAt: '2026-12-01T10:00:00.000Z' });
    expect(core.devices.connect).toHaveBeenCalledWith({ host: '192.168.1.8', port: 5555 });
    // 广播同 ipc:devices.connect
    expect(events('ipc:event.pairing').map((p) => p.state)).toEqual(['connecting']);
    expect((await deps.config.listPairedDevices()).data[0].lastConnectedAt).toBe('2026-12-01T10:00:00.000Z');
    core.devices.connect = vi.fn(async () => {
      throw coreError('DEV_CONNECT_TIMEOUT');
    });
    const bad = setup({ devices: { ...core.devices, connect: core.devices.connect } });
    calls.length = 0;
    expect(await bad.call('ipc:pairedDevices.connect', { id: saved.id })).toMatchObject({ ok: false, error: { code: 'DEV_CONNECT_TIMEOUT' } });
    expect(events('ipc:event.pairing').map((p) => p.state)).toEqual(['connecting', 'failed']);
    expect((await bad.deps.config.listPairedDevices()).data[0].lastConnectedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(await call('ipc:pairedDevices.connect', { id: 'prd_missing' })).toMatchObject({ ok: false, error: { code: 'CFG_PROFILE_NOT_FOUND' } });
  });

  it('connect：host:port 已是在线 tcp 设备 → 不发 adb 命令，直接返回 state=device', async () => {
    const core = makeCore();
    core.devices.list = vi.fn(async () => [{ serial: '192.168.1.8:5555', state: 'device', transport: 'tcp', connectionMode: 'wireless_tcpip', model: 'Pixel 8', product: 'akita' }]);
    const { call, core: fake } = setup({ devices: core.devices });
    const saved = (await call('ipc:pairedDevices.save', { host: '192.168.1.8', port: 5555, connectionMode: 'wireless_pairing' })).data;
    calls.length = 0;
    const r = await call('ipc:pairedDevices.connect', { id: saved.id });
    expect(r.data).toEqual({
      result: { ok: true, serial: '192.168.1.8:5555', host: '192.168.1.8', port: 5555, state: 'device' },
      device: { ...saved, online: true },
    });
    expect(fake.devices.connect).not.toHaveBeenCalled();
    expect(events('ipc:event.pairing')).toHaveLength(0);
    // 同地址但 state ≠ device 的设备不算在线 → 仍然发 adb connect
    core.devices.list = vi.fn(async () => [{ serial: '192.168.1.8:5555', state: 'offline', transport: 'tcp', connectionMode: 'wireless_pairing', model: '', product: '' }]);
    const offline = setup({ devices: core.devices });
    calls.length = 0;
    await offline.call('ipc:pairedDevices.connect', { id: saved.id });
    expect(offline.core.devices.connect).toHaveBeenCalledWith({ host: '192.168.1.8', port: 5555 });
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
  it('list 透传 scope / keyword，多余字段（已移除的 force）被忽略；install 顺序执行，第一个失败即 reject', async () => {
    const { call, core } = setup();
    await call('ipc:apps.list', { serial: 'ABC', scope: 'all', keyword: 'ca', force: true });
    expect(core.apps.list).toHaveBeenCalledWith({ serial: 'ABC', scope: 'all', keyword: 'ca' });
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

  it('label 原样透传 core.apps.label（IPC-16：主进程不解析不缓存），CoreError 归一为信封错误', async () => {
    const { call, core } = setup();
    const r = await call('ipc:apps.label', { serial: 'ABC', pkg: 'com.x' });
    expect(r).toEqual({ ok: true, data: { package: 'com.x', name: '显示名' } });
    expect(core.apps.label).toHaveBeenCalledWith({ serial: 'ABC', pkg: 'com.x' });

    core.apps.label = vi.fn(async () => {
      throw coreError('APP_LABEL_PARSE_FAILED', '解析不出 label');
    });
    const bad = setup({ apps: { ...core.apps, label: core.apps.label } });
    expect(await bad.call('ipc:apps.label', { serial: 'ABC', pkg: 'com.x' })).toEqual({ ok: false, error: { code: 'APP_LABEL_PARSE_FAILED', message: '解析不出 label' } });
    expect(await bad.call('ipc:apps.label', {})).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'serial' } } });
    expect(await bad.call('ipc:apps.label', { serial: 'ABC' })).toMatchObject({ ok: false, error: { code: 'SYS_ARG_INVALID', details: { field: 'pkg' } } });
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
