import { describe, expect, it } from 'vitest';
import type { DeviceChangeEvent } from '../src';
import {
  classifyConnectOutput,
  connectionModeOf,
  isNotConnected,
  makeDevice,
  parseDevicesOutput,
  parseDevicesOutputWithSkips,
  parseGetprop,
  parseWmSize,
  transportOf,
} from '../src';
import { eventsOf, expectRejection, lastEvent, makeRig, tick, waitFor } from './helpers';

const PROPS = [
  '[ro.product.model]: [Pixel 8]',
  '[ro.product.brand]: [google]',
  '[ro.build.version.release]: [14]',
  '[ro.build.version.sdk]: [34]',
  '',
].join('\n');

describe('devices：解析器（PRD 5.2 映射）', () => {
  it('devices -l：跳过表头与 daemon 提示，解析 serial / state / model / product，按 serial 排序', () => {
    const text = [
      'List of devices attached',
      '* daemon not running; starting now at tcp:5037',
      '* daemon started successfully',
      'List of devices attached',
      'ZY22 abc device product:sun model:A15 device:a10 transport_id:1',
      'emulator-5554 device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emulator-5554 transport_id:2',
      '192.168.1.5:5555 device product:whatever model:Pixel_8 device:tcp:192.168.1.5:5555 transport_id:3',
      'USB1 unauthorized usb:1-1 transport_id:4',
      'garbage line',
    ].join('\r\n');
    const { devices, skipped } = parseDevicesOutputWithSkips(text);
    // 「ZY22 abc …」第二列不是合法状态：整行跳过并记警告
    expect(skipped).toEqual(['ZY22 abc device product:sun model:A15 device:a10 transport_id:1', 'garbage line']);
    expect(devices.map((d) => d.serial)).toEqual(['192.168.1.5:5555', 'USB1', 'emulator-5554']);
    const tcp = devices[0]!;
    expect(tcp).toMatchObject({ state: 'device', transport: 'tcp', connectionMode: 'wireless_tcpip', model: 'Pixel_8', product: 'whatever' });
    expect(devices[1]).toMatchObject({ state: 'unauthorized', transport: 'usb', connectionMode: 'usb', model: '', product: '' });
    expect(devices[2]).toMatchObject({ transport: 'usb', model: 'sdk_gphone64_x86_64', product: 'sdk_gphone64_x86_64' });
    expect(parseDevicesOutput('')).toEqual([]);
  });

  it('transport / connectionMode 推断：serial 含冒号 → tcp，否则 usb（模拟器归本地传输）', () => {
    expect(transportOf('192.168.1.5:5555')).toBe('tcp');
    expect(transportOf('emulator-5554')).toBe('usb');
    expect(makeDevice({ serial: 'a.b:1' }).connectionMode).toBe('wireless_tcpip');
    expect(makeDevice({ serial: 'ABC' }).connectionMode).toBe('usb');
    expect(connectionModeOf(makeDevice({ serial: '192.168.1.5:5555' }))).toEqual({ mode: 'wireless_tcpip', host: '192.168.1.5', port: 5555 });
    expect(connectionModeOf(makeDevice({ serial: 'ABC' }))).toEqual({ mode: 'usb', host: null, port: null });
  });

  it('getprop / wm size', () => {
    const props = parseGetprop(`[ro.product.model]: [Pixel 8]\r\n[a]: []\r\nnot a prop\r\n`);
    expect(props).toEqual([
      { key: 'ro.product.model', value: 'Pixel 8' },
      { key: 'a', value: '' },
    ]);
    expect(parseWmSize('Physical size: 1080x2400\n')).toEqual({ width: 1080, height: 2400 });
    expect(parseWmSize('Physical size: 1080x2400\nOverride size: 720x1600\n')).toEqual({ width: 720, height: 1600 });
    expect(parseWmSize('error: no devices found')).toBeNull();
  });

  it('connect / disconnect 输出分类', () => {
    expect(classifyConnectOutput('connected to 1.2.3.4:5555')).toBe('connected');
    expect(classifyConnectOutput('already connected to 1.2.3.4:5555')).toBe('connected');
    expect(classifyConnectOutput('failed to authenticate to 1.2.3.4:5555')).toBe('unpaired');
    expect(classifyConnectOutput('failed to connect to 1.2.3.4:5555')).toBe('failed');
    expect(isNotConnected('1.2.3.4:5555 not connected')).toBe(true);
    expect(isNotConnected('disconnected 1.2.3.4:5555')).toBe(false);
  });
});

describe('core.devices.list', () => {
  it('成功：每次实时查询，argv 为 devices -l', async () => {
    const rig = makeRig({ devices: [{ serial: 'B' }, { serial: 'A', state: 'offline', model: 'M' }] });
    const devices = await rig.core.devices.list();
    expect(devices.map((d) => d.serial)).toEqual(['A', 'B']);
    expect(rig.fake.argsOf('devices -l')).toEqual([['devices', '-l']]);
    expect(eventsOf(rig, 'connection')).toHaveLength(0);
  });

  it('adb devices -l 退出码非零 → SYS_INTERNAL_ERROR（附 raw）', async () => {
    const rig = makeRig({ devices: null });
    rig.fake.on('devices -l', () => ({ exitCode: 1, stderr: 'adb: failed' }));
    const err = await expectRejection(rig.core.devices.list(), 'SYS_INTERNAL_ERROR');
    expect(err.details?.raw).toBe('adb: failed');
  });

  it('超过 5 s → DEV_LIST_TIMEOUT', async () => {
    const rig = makeRig({ devices: null, timeouts: { devicesList: 15 } });
    rig.fake.on('devices -l', () => ({ hang: true }));
    await expectRejection(rig.core.devices.list(), 'DEV_LIST_TIMEOUT');
  });
});

describe('core.devices.detail', () => {
  function rigWithProps() {
    const rig = makeRig();
    rig.fake
      .on('-s S1 shell getprop', () => ({ stdout: PROPS }))
      .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\r\n' }));
    return rig;
  }

  it('成功：summary + 全量属性', async () => {
    const rig = rigWithProps();
    const detail = await rig.core.devices.detail('S1');
    expect(detail.serial).toBe('S1');
    expect(detail.summary).toEqual({
      model: 'Pixel 8',
      brand: 'google',
      androidVersion: '14',
      sdkLevel: '34',
      resolution: { width: 1080, height: 2400 },
    });
    expect(detail.properties).toHaveLength(4);
  });

  it('wm size 失败不致命：resolution=null', async () => {
    const rig = rigWithProps();
    rig.fake.on('-s S1 shell wm size', () => ({ exitCode: 1, stderr: 'Error: Unknown command: size' }));
    expect((await rig.core.devices.detail('S1')).summary.resolution).toBeNull();
  });

  it('serial 不在列表 → DEV_SERIAL_NOT_FOUND；空 serial → SYS_ARG_INVALID', async () => {
    const rig = rigWithProps();
    await expectRejection(rig.core.devices.detail('NOPE'), 'DEV_SERIAL_NOT_FOUND');
    await expectRejection(rig.core.devices.detail(''), 'SYS_ARG_INVALID');
  });

  it('离线设备 → DEV_STATE_OFFLINE（不执行 getprop）', async () => {
    const rig = makeRig({ devices: [{ serial: 'S1', state: 'offline' }] });
    await expectRejection(rig.core.devices.detail('S1'), 'DEV_STATE_OFFLINE');
    expect(rig.fake.argsOf('-s S1 shell getprop')).toBeUndefined();
  });

  it('getprop 超时 → DEV_PROPS_TIMEOUT；未授权 → DEV_STATE_UNAUTHORIZED', async () => {
    const rig = makeRig({ timeouts: { getprop: 15 } });
    rig.fake
      .on('-s S1 shell getprop', () => ({ hang: true }))
      .on('-s S1 shell wm size', () => ({ stdout: '' }));
    await expectRejection(rig.core.devices.detail('S1'), 'DEV_PROPS_TIMEOUT');
    const rig2 = makeRig({ devices: [{ serial: 'S1', state: 'unauthorized' }] });
    rig2.fake
      .on('-s S1 shell getprop', () => ({ exitCode: 1, stderr: 'adb: device unauthorized.\nThis adb server\'s $ADB_VENDOR_KEYS is not set' }))
      .on('-s S1 shell wm size', () => ({ exitCode: 1, stderr: 'error: device unauthorized.' }));
    await expectRejection(rig2.core.devices.detail('S1'), 'DEV_STATE_UNAUTHORIZED');
  });
});

describe('core.devices.connect / disconnect', () => {
  it('connect 成功：轮询设备上线，活动事件 connection(connect, ok=true)', async () => {
    const rig = makeRig({ devices: [{ serial: '192.168.1.5:5555', model: 'P' }] });
    rig.fake.on('connect 192.168.1.5:5555', () => ({ stdout: 'connected to 192.168.1.5:5555\n' }));
    const result = await rig.core.devices.connect({ host: '192.168.1.5', port: 5555 });
    expect(result).toEqual({ ok: true, serial: '192.168.1.5:5555', host: '192.168.1.5', port: 5555, state: 'device' });
    const evt = lastEvent(rig, 'connection');
    expect(evt.serial).toBe('192.168.1.5:5555');
    expect(evt.payload).toMatchObject({ action: 'connect', host: '192.168.1.5', port: 5555, ok: true, message: null });
    expect(evt.source).toBe('client');
  });

  it('connect 成功但设备 5 s 内未上线 → ok=true + message「设备尚未上线」', async () => {
    const rig = makeRig({ devices: [] });
    rig.fake.on('connect 10.0.0.2:5555', () => ({ stdout: 'connected to 10.0.0.2:5555\n' }));
    const result = await rig.core.devices.connect({ host: '10.0.0.2', port: 5555 });
    expect(result.message).toBe('设备尚未上线');
    expect(result.state).toBe('offline');
  });

  it('connect：failed to authenticate → DEV_CONNECT_UNPAIRED；failed → DEV_CONNECT_FAILED；均发 ok=false 事件', async () => {
    const rig = makeRig();
    rig.fake.on('connect 1.1.1.1:1', () => ({ stdout: 'failed to authenticate to 1.1.1.1:1\n' }));
    await expectRejection(rig.core.devices.connect({ host: '1.1.1.1', port: 1 }), 'DEV_CONNECT_UNPAIRED');
    rig.fake.on('connect 2.2.2.2:2', () => ({ stdout: 'failed to connect to 2.2.2.2:2\n' }));
    const err = await expectRejection(rig.core.devices.connect({ host: '2.2.2.2', port: 2 }), 'DEV_CONNECT_FAILED');
    expect(err.message).toContain('failed to connect');
    const evts = eventsOf(rig, 'connection');
    expect(evts.map((e) => [e.payload.ok, e.serial])).toEqual([
      [false, null],
      [false, null],
    ]);
  });

  it('connect 超时 → DEV_CONNECT_TIMEOUT；参数非法 → SYS_ARG_INVALID', async () => {
    const rig = makeRig({ timeouts: { connect: 15 } });
    rig.fake.on('connect 3.3.3.3:3', () => ({ hang: true }));
    await expectRejection(rig.core.devices.connect({ host: '3.3.3.3', port: 3 }), 'DEV_CONNECT_TIMEOUT');
    await expectRejection(rig.core.devices.connect({ host: '', port: 5555 }), 'SYS_ARG_INVALID');
    await expectRejection(rig.core.devices.connect({ host: 'bad host', port: 5555 }), 'SYS_ARG_INVALID');
    await expectRejection(rig.core.devices.connect({ host: '1.1.1.1', port: 70000 }), 'SYS_ARG_INVALID');
  });

  it('disconnect：单台 / 全部；未连接视为幂等成功', async () => {
    const rig = makeRig();
    rig.fake.on('disconnect 1.2.3.4:5555', () => ({ stdout: 'disconnected 1.2.3.4:5555\n' }));
    const one = await rig.core.devices.disconnect({ host: '1.2.3.4', port: 5555 });
    expect(one).toEqual({ ok: true, target: '1.2.3.4:5555' });
    rig.fake.on('disconnect 1.2.3.4:5555', () => ({ stdout: '1.2.3.4:5555 not connected\n' }));
    expect((await rig.core.devices.disconnect({ host: '1.2.3.4', port: 5555 })).message).toContain('未连接');
    rig.fake.on('disconnect', () => ({ stdout: 'disconnected everything\n' }));
    const all = await rig.core.devices.disconnect({ all: true });
    expect(all.target).toBe('all');
    expect(rig.fake.argsOf('disconnect')).toEqual([['disconnect']]);
    expect(eventsOf(rig, 'connection').map((e) => e.payload.action)).toEqual(['disconnect', 'disconnect', 'disconnect']);
    expect(eventsOf(rig, 'connection')[2]!.serial).toBeNull();
  });

  it('disconnect 失败 → DEV_DISCONNECT_FAILED；未给目标 → SYS_ARG_INVALID', async () => {
    const rig = makeRig();
    rig.fake.on('disconnect 1.2.3.4:5555', () => ({ exitCode: 1, stderr: 'error: something' }));
    await expectRejection(rig.core.devices.disconnect({ host: '1.2.3.4', port: 5555 }), 'DEV_DISCONNECT_FAILED');
    await expectRejection(rig.core.devices.disconnect({}), 'SYS_ARG_INVALID');
  });
});

describe('core.devices.tcpip / usb（O-4）', () => {
  it('tcpip 成功：USB 设备切到端口并重新出现，事件 action=tcpip', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 tcpip 5555', () => ({ stdout: 'restarting in TCP mode port: 5555\n' }));
    const result = await rig.core.devices.tcpip({ serial: 'S1' });
    expect(result).toEqual({ ok: true, serial: 'S1', port: 5555, transport: 'tcp' });
    expect(lastEvent(rig, 'connection').payload).toMatchObject({ action: 'tcpip', port: 5555, ok: true, serial: 'S1' });
    rig.fake.on('-s S1 tcpip 7777', () => ({ stdout: '' }));
    expect((await rig.core.devices.tcpip({ serial: 'S1', port: 7777 })).port).toBe(7777);
    await expectRejection(rig.core.devices.tcpip({ serial: 'S1', port: 80 }), 'SYS_ARG_INVALID');
  });

  it('tcpip：非 USB / 非 device 状态 → DEV_TCPIP_NOT_USB；不在列表 → DEV_SERIAL_NOT_FOUND', async () => {
    const rig = makeRig({ devices: [{ serial: '1.2.3.4:5555' }, { serial: 'S2', state: 'unauthorized' }] });
    await expectRejection(rig.core.devices.tcpip({ serial: '1.2.3.4:5555' }), 'DEV_TCPIP_NOT_USB');
    await expectRejection(rig.core.devices.tcpip({ serial: 'S2' }), 'DEV_STATE_UNAUTHORIZED');
    await expectRejection(rig.core.devices.tcpip({ serial: 'S9' }), 'DEV_SERIAL_NOT_FOUND');
    expect(rig.fake.argsOf('-s S2 tcpip 5555')).toBeUndefined();
  });

  it('adb tcpip 非零退出 → DEV_TCPIP_FAILED；设备未重新出现 → DEV_TCPIP_REAPPEAR_TIMEOUT', async () => {
    const rig = makeRig({ timeouts: { waitReappear: 15 } });
    rig.fake.on('-s S1 tcpip 5555', () => ({ exitCode: 1, stderr: 'error: device offline' }));
    await expectRejection(rig.core.devices.tcpip({ serial: 'S1' }), 'DEV_TCPIP_FAILED');
    expect(lastEvent(rig, 'connection').payload.ok).toBe(false);
    let switched = false;
    rig.fake.devicesText('');
    rig.fake.on('-s S1 tcpip 5555', () => {
      switched = true;
      return { stdout: 'restarting in TCP mode port: 5555' };
    });
    // 准入校验需要设备在列表中：准入通过后（tcpip 调用发生）列表变空
    rig.fake.on('devices -l', () => ({
      stdout: switched ? '' : 'List of devices attached\nS1 device product:x model:M device:usb transport_id:1\n',
    }));
    await expectRejection(rig.core.devices.tcpip({ serial: 'S1' }), 'DEV_TCPIP_REAPPEAR_TIMEOUT');
  });

  it('usb 成功 / 失败', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 usb', () => ({ stdout: 'restarting in USB mode\n' }));
    expect(await rig.core.devices.usb({ serial: 'S1' })).toEqual({ ok: true, serial: 'S1' });
    expect(lastEvent(rig, 'connection').payload).toMatchObject({ action: 'usb', ok: true });
    rig.fake.on('-s S1 usb', () => ({ exitCode: 1, stderr: 'error: no devices found' }));
    await expectRejection(rig.core.devices.usb({ serial: 'S1' }), 'DEV_USB_SWITCH_FAILED');
    expect(lastEvent(rig, 'connection').payload.ok).toBe(false);
  });
});

describe('core.devices.track（C-01-02 / O-2）', () => {
  async function startTrack(rig: ReturnType<typeof makeRig>) {
    const changes: DeviceChangeEvent[] = [];
    const off = rig.core.devices.track((e) => changes.push(e));
    await waitFor(() => rig.fake.processes.length === 1);
    const proc = rig.fake.processes[0]!;
    expect(proc.args).toEqual(['track-devices']);
    return { changes, off, proc };
  }

  it('首轮快照 → added，随后 tracking；型号信息与 devices -l 合并', async () => {
    const rig = makeRig({ devices: [{ serial: 'S1', model: 'Pixel 8', product: 'shiba' }] });
    const { changes, off, proc } = await startTrack(rig);
    proc.emitLine('List of devices attached');
    proc.emitLine('S1 device usb:1-1 transport_id:1');
    await waitFor(() => changes.some((c) => c.kind === 'tracking'));
    expect(changes.map((c) => c.kind)).toEqual(['added', 'tracking']);
    expect(changes[0]!.device).toMatchObject({ serial: 'S1', state: 'device', model: 'Pixel_8', product: 'shiba', transport: 'usb' });
    expect(typeof changes[0]!.at).toBe('string');
    off();
    expect(proc.killed).toBe(true);
  });

  it('状态变化 → changed；离开 device 触发设备丢失清理（INV-01）', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell -T sleep 100', () => ({ hang: true }));
    const { changes, proc } = await startTrack(rig);
    const recordPromise = rig.core.shell.run({ serial: 'S1', command: 'sleep 100' });
    await waitFor(() => rig.fake.argsOf('-s S1 shell -T sleep 100') !== undefined);
    const ended: unknown[] = [];
    const logHandle = await rig.core.logcat.start({ serial: 'S1', onLines: () => undefined, onEnded: (s) => ended.push(s) });
    const logProc = rig.fake.processes.find((p) => p.args.includes('logcat'))!;
    logProc.emitLine('01-02 10:00:00.000 123 E Tag: hello');
    proc.emitLine('List of devices attached');
    proc.emitLine('S1 device');
    await waitFor(() => changes.some((c) => c.kind === 'tracking'));
    proc.emitLine('S1 offline');
    await waitFor(() => changes.some((c) => c.kind === 'changed'));
    expect(changes.find((c) => c.kind === 'changed')!.device!.state).toBe('offline');
    const record = await recordPromise;
    expect(record.status).toBe('failed');
    expect(record.stderr).toContain('device lost');
    await waitFor(() => ended.length === 1);
    expect(ended[0]).toMatchObject({ endReason: 'device_lost' });
    expect(logHandle.session.endReason).toBe('device_lost');
    expect(rig.fake.processes.length).toBe(2);
  });

  it('移除行（只有 serial）→ removed；未知状态词被忽略', async () => {
    const rig = makeRig();
    const { changes, proc } = await startTrack(rig);
    proc.emitLine('List of devices attached');
    proc.emitLine('S1 device');
    await waitFor(() => changes.some((c) => c.kind === 'tracking'));
    proc.emitLine('S1 authorizing');
    proc.emitLine('S1');
    await waitFor(() => changes.some((c) => c.kind === 'removed'));
    expect(changes.map((c) => c.kind)).toEqual(['added', 'tracking', 'removed']);
    expect(changes[2]!.device!.serial).toBe('S1');
    expect(rig.logs.some((l) => l.includes('忽略未知状态'))).toBe(true);
  });

  it('进程崩溃：按退避重启；连续 5 次失败后暂停并发 untracked；重新订阅可恢复', async () => {
    const rig = makeRig({ timeouts: { trackBackoff: [5, 5, 5, 5, 5] } });
    const { changes, proc } = await startTrack(rig);
    for (let i = 0; i < 5; i += 1) {
      const current = rig.fake.processes[i]!;
      current.emitLine('List of devices attached');
      await waitFor(() => changes.some((c) => c.kind === 'tracking'));
      current.end(1);
      if (i < 4) await waitFor(() => rig.fake.processes.length === i + 2);
    }
    await waitFor(() => changes.some((c) => c.kind === 'untracked'));
    await new Promise((r) => setTimeout(r, 30));
    expect(rig.fake.processes).toHaveLength(5);
    expect(changes.filter((c) => c.kind === 'untracked')).toHaveLength(1);
    expect(rig.logs.some((l) => l.includes('连续失败 5 次'))).toBe(true);
    void proc;
    // 最后一个订阅者离开后再订阅 → 重新尝试
    rig.core.devices.track(() => undefined);
    await waitFor(() => rig.fake.processes.length === 6);
  });

  it('adb 不可用：不启动进程，直接 untracked', async () => {
    const rig = makeRig();
    rig.fake.on('version', () => ({ spawnError: 'ENOENT' }));
    const changes: DeviceChangeEvent[] = [];
    rig.core.devices.track((e) => changes.push(e));
    await waitFor(() => changes.length === 1);
    expect(changes[0]!.kind).toBe('untracked');
    expect(rig.fake.processes).toHaveLength(0);
  });

  it('track 进程启动失败（ENOENT）→ untracked 且不重试', async () => {
    const rig = makeRig({ timeouts: { trackBackoff: [5, 5, 5, 5, 5] } });
    const { changes, proc } = await startTrack(rig);
    proc.fail('ENOENT');
    await waitFor(() => changes.some((c) => c.kind === 'untracked'));
    await new Promise((r) => setTimeout(r, 30));
    expect(rig.fake.processes).toHaveLength(1);
  });

  it('最后一个订阅者离开后停止进程；多订阅者共享一个进程', async () => {
    const rig = makeRig();
    const a = rig.core.devices.track(() => undefined);
    const b = rig.core.devices.track(() => undefined);
    await waitFor(() => rig.fake.processes.length === 1);
    a();
    await tick();
    expect(rig.fake.processes[0]!.killed).toBe(false);
    b();
    expect(rig.fake.processes[0]!.killed).toBe(true);
  });
});
