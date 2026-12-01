import { describe, expect, it } from 'vitest';
import { CoreError, DEFAULTS, LIMITS, TIMEOUTS } from '../src';
import { createCore } from '../src/instance';
import { expectRejection, makeRig, tick } from './helpers';

describe('core.instance.create（契约 D-01）', () => {
  it('source 非法 → SYS_ARG_INVALID（details.field=source）', () => {
    expect(() => createCore({ source: 'robot' as never })).toThrowError(CoreError);
    try {
      createCore({ source: '' as never });
    } catch (err) {
      expect((err as CoreError).code).toBe('SYS_ARG_INVALID');
      expect((err as CoreError).details?.field).toBe('source');
    }
  });

  it('创建实例不调用 adb；首次设备能力才解析 adb 路径并缓存', async () => {
    const rig = makeRig();
    expect(rig.fake.calls).toHaveLength(0);
    await rig.core.devices.list();
    const versionCalls = rig.fake.calls.filter((c) => c.args.join(' ') === 'version');
    expect(versionCalls).toHaveLength(1);
    expect(versionCalls[0]!.cmd).toBe('/fake/adb');
    await rig.core.devices.list();
    // 第二次不再探测 version
    expect(rig.fake.calls.filter((c) => c.args.join(' ') === 'version')).toHaveLength(1);
    expect(rig.core.source).toBe('client');
  });

  it('adb version 失败：所有设备能力返回同一环境错误（PRD 8.2）', async () => {
    const rig = makeRig();
    rig.fake.on('version', () => ({ exitCode: 1, stderr: 'adb: broken' }));
    await expectRejection(rig.core.devices.list(), 'ADB_ENV_UNUSABLE');
    await expectRejection(rig.core.screen.capture('S1'), 'ADB_ENV_UNUSABLE');
    // 探测失败不缓存：每次调用都会重试探测
    expect(rig.fake.calls.filter((c) => c.args.join(' ') === 'version')).toHaveLength(2);
  });

  it('adb 不存在（ENOENT）→ ADB_ENV_NOT_FOUND', async () => {
    const rig = makeRig();
    rig.fake.on('version', () => ({ spawnError: 'ENOENT' }));
    await expectRejection(rig.core.devices.list(), 'ADB_ENV_NOT_FOUND');
  });

  it('events.on：handler 异常被捕获，不影响其他 handler 与能力返回（契约 core.events.on）', async () => {
    const rig = makeRig();
    const seen: string[] = [];
    const off1 = rig.core.events.on(() => {
      throw new Error('bad handler');
    });
    const off2 = rig.core.events.on((e) => seen.push(e.type));
    rig.fake.on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }));
    rig.fake.on('-s S1 shell input tap 10 20', () => ({ stdout: '' }));
    const event = await rig.core.input.tap({ serial: 'S1', x: 10, y: 20 });
    expect(event.type).toBe('tap');
    expect(seen).toEqual(['input']);
    expect(rig.logs.some((l) => l.includes('handler error (input)') && l.includes('bad handler'))).toBe(true);
    off1();
    off2();
  });

  it('dispose 幂等，之后 track 不再启动进程', async () => {
    const rig = makeRig();
    await rig.core.dispose();
    await rig.core.dispose();
    rig.core.devices.track(() => undefined);
    await tick();
    await tick();
    expect(rig.fake.processes).toHaveLength(0);
  });
});

describe('业务规则常量（契约 §3.4.3）', () => {
  it('超时与上限与契约一致', () => {
    expect(TIMEOUTS.adbVersion).toBe(5_000);
    expect(TIMEOUTS.devicesList).toBe(5_000);
    expect(TIMEOUTS.connect).toBe(15_000);
    expect(TIMEOUTS.pair).toBe(15_000);
    expect(TIMEOUTS.waitOnline).toBe(5_000);
    expect(TIMEOUTS.waitReappear).toBe(10_000);
    expect(TIMEOUTS.screenshot).toBe(10_000);
    expect(TIMEOUTS.input).toBe(10_000);
    expect(TIMEOUTS.appList).toBe(20_000);
    expect(TIMEOUTS.install).toBe(120_000);
    expect(TIMEOUTS.uninstall).toBe(60_000);
    expect(TIMEOUTS.appStart).toBe(15_000);
    expect(TIMEOUTS.transfer).toBe(60_000);
    expect(TIMEOUTS.transferPerMb).toBe(1_000);
    expect(TIMEOUTS.shellDefault).toBe(30_000);
    expect(TIMEOUTS.trackBackoff).toEqual([1_000, 2_000, 5_000, 10_000, 30_000]);
    expect(LIMITS.shellConcurrencyPerDevice).toBe(4);
    expect(LIMITS.shellQueuePerDevice).toBe(32);
    expect(LIMITS.outputBytes).toBe(1024 * 1024);
    expect(LIMITS.logcatBufferLines).toBe(5_000);
    expect(LIMITS.logcatReadMaxLines).toBe(1_000);
    expect(LIMITS.logcatReadMaxDurationMs).toBe(5_000);
    expect(LIMITS.commandLength).toBe(4_096);
    expect(DEFAULTS.tcpipPort).toBe(5_555);
    expect(DEFAULTS.swipeDurationMs).toBe(300);
    expect(DEFAULTS.shellTimeoutMs).toBe(30_000);
  });
});
