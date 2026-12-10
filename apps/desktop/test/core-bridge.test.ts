import { describe, expect, it } from 'vitest';
// 真实 @adbdeck/core 的桥接冒烟：只验证工厂与能力面形状，不调用任何设备能力（EC-05：不触碰 adb / 真实设备）
import { coreVersion, createAdbCore } from '../src/main/core-bridge';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('core-bridge · 接入真实 @adbdeck/core（P-01 单一核心）', () => {
  it('createCore({ source: "client" }) 返回的能力面与 D3 契约一致', () => {
    const core = createAdbCore({ source: 'client' });
    expect(typeof core.env.detect).toBe('function');
    for (const m of ['list', 'track', 'detail', 'connect', 'disconnect', 'tcpip', 'usb']) expect(typeof (core.devices as Record<string, unknown>)[m], m).toBe('function');
    expect(typeof core.pair.start).toBe('function');
    // v1.2 新增能力：桌面端端口（src/main/adb-core.ts）与真实核心的签名在这一个集成点上对接
    expect(typeof core.wireless.discover).toBe('function');
    expect(typeof core.screen.capture).toBe('function');
    for (const m of ['tap', 'swipe', 'text', 'key']) expect(typeof (core.input as Record<string, unknown>)[m], m).toBe('function');
    for (const m of ['list', 'install', 'uninstall', 'start', 'stop', 'label']) expect(typeof (core.apps as Record<string, unknown>)[m], m).toBe('function');
    for (const m of ['list', 'push', 'pull']) expect(typeof (core.files as Record<string, unknown>)[m], m).toBe('function');
    expect(typeof core.shell.run).toBe('function');
    expect(typeof core.shell.cancel).toBe('function');
    expect(typeof core.logcat.start).toBe('function');
    expect(typeof core.events.on).toBe('function');
    expect(typeof core.dispose).toBe('function');
    // 事件订阅与退订不触碰 adb
    const off = core.events.on(() => undefined);
    expect(typeof off).toBe('function');
    off();
    // 宿主清理在无会话时应可安全调用
    return expect(core.dispose?.()).resolves.toBeUndefined();
  });

  it('coreVersion 读取 @adbdeck/core 包版本', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../../node_modules/@adbdeck/core/package.json'), 'utf8')) as { version: string };
    expect(coreVersion()).toBe(pkg.version);
  });
});
