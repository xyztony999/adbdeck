import { describe, expect, it } from 'vitest';
import { CoreError, DEFAULTS, LIMITS, MDNS, MDNS_SERVICE_NAMES, MDNS_TTL, TIMEOUTS } from '../src';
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
    expect(TIMEOUTS.appLabel).toBe(30_000);
    expect(TIMEOUTS.transfer).toBe(60_000);
    expect(TIMEOUTS.transferPerMb).toBe(1_000);
    expect(TIMEOUTS.shellDefault).toBe(30_000);
    expect(TIMEOUTS.trackBackoff).toEqual([1_000, 2_000, 5_000, 10_000, 30_000]);
    expect(LIMITS.shellConcurrencyPerDevice).toBe(4);
    expect(LIMITS.shellQueuePerDevice).toBe(32);
    expect(LIMITS.outputBytes).toBe(1024 * 1024);
    // 截图输出单独计（彩色桌面的 PNG 远超命令输出的 1 MB）
    expect(LIMITS.screenshotBytes).toBe(32 * 1024 * 1024);
    expect(LIMITS.logcatBufferLines).toBe(5_000);
    expect(LIMITS.logcatReadMaxLines).toBe(1_000);
    expect(LIMITS.logcatReadMaxDurationMs).toBe(5_000);
    expect(LIMITS.commandLength).toBe(4_096);
    // core.apps.label 拉取 base.apk 的单次上限（§3.4.3「上限：应用 APK 拉取」）
    expect(LIMITS.appLabelApkBytes).toBe(300 * 1024 * 1024);
    expect(DEFAULTS.tcpipPort).toBe(5_555);
    expect(DEFAULTS.swipeDurationMs).toBe(300);
    expect(DEFAULTS.shellTimeoutMs).toBe(30_000);
  });

  it('无线服务发现（契约 §3.4.3）：窗口默认 5 000 ms、范围 1–120 000 ms；组播端点 224.0.0.251:5353；去重键 = (serviceType, name)', () => {
    expect(DEFAULTS.discoverTimeoutMs).toBe(5_000);
    expect(LIMITS.discoverTimeoutMinMs).toBe(1);
    expect(LIMITS.discoverTimeoutMaxMs).toBe(120_000);
    // 组播端点只有地址与端口：契约 §3.4.3「组播端点：mDNS = 224.0.0.251:5353」，不含 IP TTL
    expect(MDNS).toEqual({ group: '224.0.0.251', port: 5353 });
    expect(MDNS_SERVICE_NAMES).toEqual({
      pairing: '_adb-tls-pairing._tcp.local',
      connect: '_adb-tls-connect._tcp.local',
    });
    // 查询重发 1 s 起倍增、封顶 4 s（RFC 6762 §5.2）；跟踪名字数 / 每主机地址数的防御上限；
    // IP TTL 255 是协议常量（RFC 6762 §11），不放在组播端点里
    expect(TIMEOUTS.mdnsRequeryMs).toBe(1_000);
    expect(TIMEOUTS.mdnsRequeryMaxMs).toBe(4_000);
    expect(LIMITS.mdnsMaxNames).toBe(256);
    expect(LIMITS.mdnsMaxAddressesPerHost).toBe(16);
    expect(MDNS_TTL).toBe(255);
    expect('ttl' in MDNS).toBe(false);
  });
});
