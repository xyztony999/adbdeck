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
  TrackerFramer,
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
    // parseGetprop 只解析、不查表：返回裸的键值行，不附中文名与分组（标注见 props-meta.test.ts）
    expect(props).toEqual([
      { key: 'ro.product.model', value: 'Pixel 8' },
      { key: 'a', value: '' },
    ]);
    expect(parseWmSize('Physical size: 1080x2400\n')).toEqual({ width: 1080, height: 2400 });
    expect(parseWmSize('Physical size: 1080x2400\nOverride size: 720x1600\n')).toEqual({ width: 720, height: 1600 });
    expect(parseWmSize('error: no devices found')).toBeNull();
  });

  it('getprop：值里带换行的属性跨多行，拼成一条、换行原样保留（真机样本 persist.sys.boot.reason.history）', () => {
    // 采集自联调真机的 adb shell getprop（CRLF），前后各带一条相邻属性
    const text = [
      '[persist.sys.boot.reason]: []',
      '[persist.sys.boot.reason.history]: [reboot,userrequested,1792226294',
      'reboot,1792212890',
      'reboot,1792212859]',
      '[persist.sys.boot_audio.enabled]: [0]',
    ].join('\r\n');
    expect(parseGetprop(text)).toEqual([
      { key: 'persist.sys.boot.reason', value: '' },
      { key: 'persist.sys.boot.reason.history', value: 'reboot,userrequested,1792226294\nreboot,1792212890\nreboot,1792212859' },
      { key: 'persist.sys.boot_audio.enabled', value: '0' },
    ]);
    // LF 输出（执行器归一换行之后）结果相同
    expect(parseGetprop(text.replaceAll('\r\n', '\n'))).toEqual(parseGetprop(text));
  });

  it('getprop 多行值的边界：值以换行开头 / 含空行 / 各行带首尾空白都按原样保留；拼不到收尾的残缺条目跳过；噪声行照旧跳过', () => {
    expect(parseGetprop('[k]: [\nx]\n[j]: [a\n\nb]\n[h]: [a\n  b  \nc]\n')).toEqual([
      { key: 'k', value: '\nx' },
      { key: 'j', value: 'a\n\nb' },
      { key: 'h', value: 'a\n  b  \nc' },
    ]);
    // 开头一行的行尾空白也属于值；行首空白与以前一样被容忍（单行属性的行为不变）
    expect(parseGetprop('  [f]: [a  \nb]\n  [c]: [3]  \n')).toEqual([
      { key: 'f', value: 'a  \nb' },
      { key: 'c', value: '3' },
    ]);
    // 输出被截断：拼不到收尾的那一条不产出，也不抛异常
    expect(parseGetprop('[a]: [1]\n[b]: [2\n3')).toEqual([{ key: 'a', value: '1' }]);
    // 不在多行值之中的噪声行（提示、报错）照旧跳过
    expect(parseGetprop('error: device offline\n[c]: [3]\nnot a prop\n')).toEqual([{ key: 'c', value: '3' }]);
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

  it('properties 带核心标注的 label / group：常见属性在前（清单顺序），其余保持设备返回顺序；summary 不受重排影响', async () => {
    const rig = makeRig();
    rig.fake
      .on('-s S1 shell getprop', () => ({
        stdout: [
          '[dalvik.vm.heapsize]: [512]', // 清单 #52
          '[init.svc.adbd]: [running]',
          '[ro.build.version.sdk]: [34]', // 清单 #8
          '[ro.product.model]: [Pixel 8]', // 清单 #2
          '[ro.build.version.release]: [14]', // 清单 #7
          '[ro.product.brand]: [google]', // 清单 #3
          '[DEVICE_PROVISIONED]: [1]',
        ].join('\r\n'),
      }))
      .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\r\n' }));
    const detail = await rig.core.devices.detail('S1');
    expect(detail.summary).toEqual({
      model: 'Pixel 8',
      brand: 'google',
      androidVersion: '14',
      sdkLevel: '34',
      resolution: { width: 1080, height: 2400 },
    });
    expect(detail.properties).toEqual([
      { key: 'ro.product.model', value: 'Pixel 8', label: '型号', group: 'product' },
      { key: 'ro.product.brand', value: 'google', label: '品牌', group: 'product' },
      { key: 'ro.build.version.release', value: '14', label: 'Android 版本', group: 'build' },
      { key: 'ro.build.version.sdk', value: '34', label: 'SDK 级（API 级别）', group: 'build' },
      { key: 'dalvik.vm.heapsize', value: '512', label: '应用 Java 堆上限', group: 'runtime' },
      { key: 'init.svc.adbd', value: 'running', group: 'boot' },
      { key: 'DEVICE_PROVISIONED', value: '1', group: 'other' },
    ]);
    // 标注是纯计算：不新增设备读写（仍只有 devices -l / getprop / wm size），不产生活动事件
    expect(
      rig.fake.calls
        .map((c) => c.args.join(' '))
        .filter((k) => k !== 'version')
        .sort(),
    ).toEqual(['-s S1 shell getprop', '-s S1 shell wm size', 'devices -l']);
    expect(rig.events).toHaveLength(0);
  });

  it('属性集合以设备实际返回为准：设备没返回清单里的键时不补占位；getprop 无输出（退出码 0）→ properties 为空数组', async () => {
    const rig = rigWithProps();
    // 夹具只有 4 个键（都在清单里）：按清单顺序输出，清单其余 48 项不出现
    const detail = await rig.core.devices.detail('S1');
    expect(detail.properties.map((p) => p.key)).toEqual(['ro.product.model', 'ro.product.brand', 'ro.build.version.release', 'ro.build.version.sdk']);
    expect(detail.properties.map((p) => p.label)).toEqual(['型号', '品牌', 'Android 版本', 'SDK 级（API 级别）']);
    rig.fake.on('-s S1 shell getprop', () => ({ stdout: '' }));
    const empty = await rig.core.devices.detail('S1');
    expect(empty.properties).toEqual([]);
    expect(empty.summary).toEqual({ model: '', brand: '', androidVersion: '', sdkLevel: '', resolution: { width: 1080, height: 2400 } });
  });

  it('值里带换行的属性照常进入 properties（带分组、无中文名），summary 不受影响', async () => {
    const rig = makeRig();
    rig.fake
      .on('-s S1 shell getprop', () => ({
        // CRLF 与真机一致：执行器归一换行后交给 parseGetprop
        stdout: ['[ro.product.model]: [M2102J2SC]', '[persist.sys.boot.reason.history]: [reboot,userrequested,1792226294', 'reboot,1792212859]'].join('\r\n'),
      }))
      .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2340\n' }));
    const detail = await rig.core.devices.detail('S1');
    expect(detail.summary.model).toBe('M2102J2SC');
    expect(detail.properties).toEqual([
      { key: 'ro.product.model', value: 'M2102J2SC', label: '型号', group: 'product' },
      { key: 'persist.sys.boot.reason.history', value: 'reboot,userrequested,1792226294\nreboot,1792212859', group: 'config' },
    ]);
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

describe('TrackerFramer（adb track-devices 的输出：一帧 = 完整设备列表，负载可能跨多行）', () => {
  const D1 = '192.168.20.14:39201\tdevice'; // 26 字节
  const D2 = '192.168.20.22:37051\tdevice'; // 26 字节
  const D2_OFF = '192.168.20.22:37051\toffline'; // 27 字节

  it('单设备列表恰在本行：凑齐即交付并确认帧式', () => {
    const f = new TrackerFramer();
    // 001b = 27 = 26 + 被切行器吃掉的结尾换行；采集自 adb 37.0.3（Windows）
    expect(f.push(`001b${D1}`)).toEqual([D1]);
    expect(f.mode).toBe('framed');
    expect(f.push(`001b${D1}`)).toEqual([D1]);
  });

  it('两台设备的列表跨两行：按帧长拼回完整帧再逐行交付，帧头不残留进序列号（真机复现 0036192.168.20.14:39201）', () => {
    const f = new TrackerFramer();
    // 0x36 = 54 = D1(26) + 换行 + D2(26) + 换行；采集自真机（两台设备同时在线）
    expect(f.push(`0036${D1}`)).toEqual([]);
    expect(f.push(D2)).toEqual([D1, D2]);
    expect(f.mode).toBe('framed');
  });

  it('空帧（0000，列表更新结束标记）没有换行：粘在下一帧前、独自成行、连续两个各记一条', () => {
    const f = new TrackerFramer();
    expect(f.push(`0000001c${D2_OFF}`)).toEqual(['', D2_OFF]); // 001c = 28 = 27 + 换行
    expect(f.push('0000')).toEqual(['']);
    expect(f.push('00000000')).toEqual(['', '']);
  });

  it('多行负载前面粘着空帧：先交付空帧，再跨行凑帧', () => {
    const f = new TrackerFramer();
    expect(f.push(`00000036${D1}`)).toEqual(['']);
    expect(f.push(D2)).toEqual([D1, D2]);
  });

  it('空帧也能确认帧式（真机启动时没有设备会先发 0000）', () => {
    const f = new TrackerFramer();
    expect(f.push('0000')).toEqual(['']);
    expect(f.mode).toBe('framed');
  });

  it('经典格式（无帧头）：探测期攒住，settle 后原样重放；恰好像帧头的序列号不被误拆', () => {
    const f = new TrackerFramer();
    expect(f.push('List of devices attached')).toEqual([]);
    expect(f.push('S1 device')).toEqual([]);
    // ABCD 是合法的 USB 序列号形态：被当成帧长（0xabcd）悬置，settle 回退时原样交还
    expect(f.push('ABCD\tdevice')).toEqual([]);
    expect(f.settle()).toEqual(['List of devices attached', 'S1 device', 'ABCD\tdevice']);
    expect(f.push('S2 device')).toEqual(['S2 device']); // 已按经典格式逐行处理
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

  it('真实 adb 的输出（带帧长、没有表头）：同一台设备的 offline → device 是同一条记录，空帧不产生事件，启动后发出 tracking', async () => {
    const rig = makeRig({ devices: [{ serial: '192.168.20.22:42605', model: 'M2102J2SC', product: 'thyme' }] });
    const { changes, proc } = await startTrack(rig);
    // 采集自 adb 37.0.3（Windows）：启动时没有设备，0000 粘在 offline 帧前，之后是 device 帧，末尾是设备列表结束标记
    proc.emitLine('0000001c192.168.20.22:42605\toffline');
    proc.emitLine('001b192.168.20.22:42605\tdevice');
    proc.emitLine('0000');
    await waitFor(() => changes.some((c) => c.kind === 'changed'));
    await new Promise((r) => setTimeout(r, 20));
    expect(changes.filter((c) => c.kind !== 'tracking').map((c) => [c.kind, c.device!.serial, c.device!.state])).toEqual([
      ['added', '192.168.20.22:42605', 'offline'],
      ['changed', '192.168.20.22:42605', 'device'],
    ]);
    expect(changes.find((c) => c.kind === 'changed')!.device).toMatchObject({ model: 'M2102J2SC', product: 'thyme', transport: 'tcp' });
    expect(changes.filter((c) => c.kind === 'tracking')).toHaveLength(1);
  });

  it('断开（采集自 adb 37.0.3）：跟踪器只报离线，而设备列表里已经没有它 → removed，不会一直以离线状态留在列表里', async () => {
    const rig = makeRig({ devices: [{ serial: '192.168.20.22:42605', model: 'M2102J2SC', product: 'thyme' }] });
    const { changes, proc } = await startTrack(rig);
    proc.emitLine('001b192.168.20.22:42605\tdevice');
    await waitFor(() => changes.some((c) => c.kind === 'added'));
    // adb disconnect 之后 adb devices -l 不再列出它
    rig.fake.setDevices([]);
    proc.emitLine('001c192.168.20.22:42605\toffline');
    await waitFor(() => changes.some((c) => c.kind === 'removed'));
    await new Promise((r) => setTimeout(r, 20));
    expect(changes.filter((c) => c.kind !== 'tracking').map((c) => [c.kind, c.device!.state])).toEqual([
      ['added', 'device'],
      ['removed', 'device'],
    ]);
  });

  it('空帧（设备列表结束标记）：以 devices -l 为准对账，移除已经不在列表里的设备', async () => {
    const rig = makeRig({ devices: [{ serial: 'S1' }, { serial: 'S2' }] });
    const { changes, proc } = await startTrack(rig);
    // "S1\tdevice\n" 与 "S2\tdevice\n" 都是 10 字节
    proc.emitLine('000aS1\tdevice');
    proc.emitLine('000aS2\tdevice');
    await waitFor(() => changes.filter((c) => c.kind === 'added').length === 2);
    rig.fake.setDevices([{ serial: 'S1' }]);
    proc.emitLine('0000');
    await waitFor(() => changes.some((c) => c.kind === 'removed'));
    await new Promise((r) => setTimeout(r, 20));
    expect(changes.filter((c) => c.kind === 'removed').map((c) => c.device!.serial)).toEqual(['S2']);
    expect(changes.filter((c) => c.kind === 'added')).toHaveLength(2);
  });

  it('两台设备的列表在一帧里跨两行：两台都 added、序列号干净（真机复现：列表出现 0036192.168.20.14:39201）', async () => {
    const rig = makeRig({
      devices: [
        { serial: '192.168.20.14:39201', model: 'V2339A', product: 'PD2156' },
        { serial: '192.168.20.22:37051', model: 'M2102J2SC', product: 'thyme' },
      ],
    });
    const { changes, proc } = await startTrack(rig);
    // 采集自真机：0x36 = 两行设备行各带结尾换行（54 字节）；输出按行送来，帧负载跨两行
    proc.emitLine('0036192.168.20.14:39201\tdevice');
    proc.emitLine('192.168.20.22:37051\tdevice');
    await waitFor(() => changes.filter((c) => c.kind === 'added').length === 2);
    expect(changes.filter((c) => c.kind === 'added').map((c) => c.device!.serial)).toEqual([
      '192.168.20.14:39201',
      '192.168.20.22:37051',
    ]);
    expect(changes[0]!.device).toMatchObject({ model: 'V2339A', transport: 'tcp', state: 'device' });
    expect(changes[1]!.device).toMatchObject({ model: 'M2102J2SC', transport: 'tcp', state: 'device' });
    // 列表更新结束标记：对账以 devices -l 为准，两台都在 → 不产生多余事件
    proc.emitLine('0000');
    await new Promise((r) => setTimeout(r, 20));
    expect(changes.filter((c) => c.kind !== 'tracking')).toHaveLength(2);
  });

  it('断开：一帧列表里两行（另一台转 offline）而 devices -l 已不列它 → removed', async () => {
    const rig = makeRig({
      devices: [
        { serial: '192.168.20.14:39201', model: 'V2339A', product: 'PD2156' },
        { serial: '192.168.20.22:37051', model: 'M2102J2SC', product: 'thyme' },
      ],
    });
    const { changes, proc } = await startTrack(rig);
    proc.emitLine('0036192.168.20.14:39201\tdevice');
    proc.emitLine('192.168.20.22:37051\tdevice');
    await waitFor(() => changes.filter((c) => c.kind === 'added').length === 2);
    rig.fake.setDevices([{ serial: '192.168.20.14:39201', model: 'V2339A', product: 'PD2156' }]);
    // 0x37 = 55：第二台转 offline（+1 字节）；真机断开时采集到的就是这样的两行一帧
    proc.emitLine('0037192.168.20.14:39201\tdevice');
    proc.emitLine('192.168.20.22:37051\toffline');
    await waitFor(() => changes.some((c) => c.kind === 'removed'));
    // tracking 事件在 settle 定时器上后到，比较时排除
    const events = changes.filter((c) => c.kind !== 'tracking');
    expect(events.at(-1)).toMatchObject({ kind: 'removed', device: { serial: '192.168.20.22:37051' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(events.filter((c) => c.kind === 'removed')).toHaveLength(1);
  });

  it('两条消息紧挨着到：串行处理，最终状态是后到的 device（各消息各自查设备列表，并行不保证先后）', async () => {
    const rig = makeRig();
    let calls = 0;
    rig.fake.on('devices -l', () => {
      calls += 1;
      // offline 消息触发的那次查询慢，device 消息触发的快
      return {
        stdout: 'List of devices attached\n192.168.20.22:42605\tdevice product:thyme model:M2102J2SC device:thyme transport_id:9\n',
        ...(calls === 1 ? { delayMs: 15 } : {}),
      };
    });
    const { changes, proc } = await startTrack(rig);
    proc.emitLine('001c192.168.20.22:42605\toffline');
    proc.emitLine('001b192.168.20.22:42605\tdevice');
    await waitFor(() => changes.some((c) => c.kind === 'changed'));
    await new Promise((r) => setTimeout(r, 30));
    expect(changes.filter((c) => c.kind !== 'tracking').map((c) => [c.kind, c.device!.state])).toEqual([
      ['added', 'offline'],
      ['changed', 'device'],
    ]);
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
