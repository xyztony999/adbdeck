import { beforeEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import type { IpcResult } from '../../../shared/result';
import type { AppLabel } from '../../../shared/types';
import { createFakeBridge, fail, ok, type FakeBridge, type FakeResponder } from '@/test-utils';
import { useAppsStore } from '@/stores/apps';
import { useDevicesStore } from '@/stores/devices';

// 应用显示名会话缓存（D0 R-N2 / IPC-16）经假桥驱动（不连真实 IPC / 设备，EC-05）：
// 缓存键 = 包名；换当前设备清空、刷新列表不清（视图层验证）；失败不写缓存；同包并发只发一次 ipc。
let bridge: FakeBridge;
const install = (responder: FakeResponder = () => undefined): FakeBridge => {
  bridge = createFakeBridge(responder);
  (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
  return bridge;
};

beforeEach(() => {
  setActivePinia(createPinia());
  install();
});

const setCurrent = (...serials: string[]): void => {
  const devices = useDevicesStore();
  devices.devices = serials.map((serial) => ({ serial, state: 'device' as const, transport: 'usb' as const, connectionMode: 'usb' as const, model: `Model-${serial}`, product: 'p' }));
  devices.currentSerial = serials[0] ?? null;
};

const callsTo = (channel: string): Array<{ channel: string; payload: unknown }> => bridge.calls.filter((c) => c.channel === channel);

describe('useAppsStore · 显示名会话缓存', () => {
  it('未命中发 ipc 并写缓存；命中直接返回、不再发 ipc；无缓存回退包名', async () => {
    setCurrent('ABC');
    install((channel, payload) =>
      channel === 'ipc:apps.label' ? ok({ package: (payload as { pkg: string }).pkg, name: '示例应用' }) : undefined,
    );
    const apps = useAppsStore();
    expect(apps.nameOf('com.example.app')).toBe('com.example.app');

    const first = await apps.fetchLabel('com.example.app');
    expect(first).toEqual({ ok: true, data: { package: 'com.example.app', name: '示例应用' } });
    expect(callsTo('ipc:apps.label')).toHaveLength(1);
    expect(callsTo('ipc:apps.label')[0].payload).toEqual({ serial: 'ABC', pkg: 'com.example.app' });
    expect(apps.nameOf('com.example.app')).toBe('示例应用');

    const second = await apps.fetchLabel('com.example.app');
    expect(second).toEqual({ ok: true, data: { package: 'com.example.app', name: '示例应用' } });
    expect(callsTo('ipc:apps.label')).toHaveLength(1);
  });

  it('进行中去重：同包并发只发一次 ipc；isLoading 只标进行中的那个包', async () => {
    setCurrent('ABC');
    let release!: (r: IpcResult<AppLabel>) => void;
    const gate = new Promise<IpcResult<AppLabel>>((resolve) => {
      release = resolve;
    });
    install((channel) => (channel === 'ipc:apps.label' ? gate : undefined));
    const apps = useAppsStore();
    const p1 = apps.fetchLabel('com.example.app');
    const p2 = apps.fetchLabel('com.example.app');
    expect(apps.isLoading('com.example.app')).toBe(true);
    expect(apps.isLoading('com.other.app')).toBe(false);

    release(ok({ package: 'com.example.app', name: '示例应用' }));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok && r1.data.name).toBe('示例应用');
    expect(r2.ok && r2.data.name).toBe('示例应用');
    expect(callsTo('ipc:apps.label')).toHaveLength(1);
    expect(apps.nameOf('com.example.app')).toBe('示例应用');
    expect(apps.isLoading('com.example.app')).toBe(false);
  });

  it('失败不写缓存（回退包名），再次点按重新发 ipc', async () => {
    setCurrent('ABC');
    install((channel) => (channel === 'ipc:apps.label' ? fail('APP_LABEL_PARSE_FAILED', '解析不出 label') : undefined));
    const apps = useAppsStore();
    const r = await apps.fetchLabel('com.example.app');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('APP_LABEL_PARSE_FAILED');
    expect(apps.labels['com.example.app']).toBeUndefined();
    expect(apps.nameOf('com.example.app')).toBe('com.example.app');
    expect(apps.isLoading('com.example.app')).toBe(false);

    const again = await apps.fetchLabel('com.example.app');
    expect(again.ok).toBe(false);
    expect(callsTo('ipc:apps.label')).toHaveLength(2);
  });

  it('换当前设备清空缓存；设备被移除（currentSerial 变 null）同样清空', async () => {
    setCurrent('ABC');
    install((channel, payload) => ok({ package: (payload as { pkg: string }).pkg, name: `名字-${(payload as { serial: string }).serial}` }));
    const apps = useAppsStore();
    await apps.fetchLabel('com.example.app');
    expect(apps.nameOf('com.example.app')).toBe('名字-ABC');

    const devices = useDevicesStore();
    devices.currentSerial = 'XYZ';
    await nextTick();
    expect(apps.labels).toEqual({});
    expect(apps.nameOf('com.example.app')).toBe('com.example.app');

    devices.currentSerial = null;
    await nextTick();
    expect(apps.labels).toEqual({});
  });

  it('换设备时仍在途的旧结果不写进新设备的缓存', async () => {
    setCurrent('ABC');
    let release!: (r: IpcResult<AppLabel>) => void;
    const gate = new Promise<IpcResult<AppLabel>>((resolve) => {
      release = resolve;
    });
    install((channel) => (channel === 'ipc:apps.label' ? gate : undefined));
    const apps = useAppsStore();
    const inflight = apps.fetchLabel('com.example.app');

    const devices = useDevicesStore();
    devices.currentSerial = 'XYZ';
    await nextTick();
    expect(apps.labels).toEqual({});

    release(ok({ package: 'com.example.app', name: '名字-ABC' }));
    const r = await inflight;
    expect(r.ok).toBe(true);
    expect(apps.labels).toEqual({});
  });

  it('跨设备在途：A 的在途请求不回应 B 的点按（B 重新发 ipc 并写 B 的缓存），也不给 B 的行转圈', async () => {
    setCurrent('ABC', 'XYZ');
    let release!: (r: IpcResult<AppLabel>) => void;
    const gate = new Promise<IpcResult<AppLabel>>((resolve) => {
      release = resolve;
    });
    // 设备 ABC 的请求挂在闸门上；设备 XYZ 的请求直接返回
    install((channel, payload) => {
      if (channel !== 'ipc:apps.label') return undefined;
      return (payload as { serial: string }).serial === 'ABC' ? gate : ok({ package: 'com.example.app', name: '名字-XYZ' });
    });
    const apps = useAppsStore();
    const onA = apps.fetchLabel('com.example.app');
    expect(apps.isLoading('com.example.app')).toBe(true);

    const devices = useDevicesStore();
    devices.currentSerial = 'XYZ';
    await nextTick();
    // 旧设备 ABC 的在途不给设备 XYZ 的行转圈
    expect(apps.isLoading('com.example.app')).toBe(false);

    // 在 B 上点按同一包名：不落在 A 的在途上，重新发 ipc（serial=XYZ）并写缓存
    const onB = await apps.fetchLabel('com.example.app');
    expect(onB).toEqual({ ok: true, data: { package: 'com.example.app', name: '名字-XYZ' } });
    expect(apps.nameOf('com.example.app')).toBe('名字-XYZ');
    expect(callsTo('ipc:apps.label')).toHaveLength(2);
    expect(callsTo('ipc:apps.label')[1].payload).toEqual({ serial: 'XYZ', pkg: 'com.example.app' });

    // A 的迟到结果：不覆盖 B 的缓存
    release(ok({ package: 'com.example.app', name: '名字-ABC' }));
    expect(await onA).toEqual({ ok: true, data: { package: 'com.example.app', name: '名字-ABC' } });
    expect(apps.nameOf('com.example.app')).toBe('名字-XYZ');
  });
});
