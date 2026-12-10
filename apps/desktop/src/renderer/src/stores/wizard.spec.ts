import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import type { IpcResult } from '../../../shared/result';
import type { PairedDeviceView } from '../../../shared/types';
import { createFakeBridge, fail, ok, type FakeBridge, type FakeResponder } from '@/test-utils';
import { useDevicesStore } from '@/stores/devices';
import { usePairedDevicesStore } from '@/stores/pairedDevices';
import { useWizardStore } from '@/stores/wizard';

// 向导与已配对设备 store 经假桥驱动（不连真实 IPC / 设备 / 网络，EC-05）：
// 断言的是向导按契约逐步调用原子通道的顺序与载荷（I-17：流程编排在渲染层）。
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

const callsTo = (channel: string): Array<{ channel: string; payload: unknown }> => bridge.calls.filter((c) => c.channel === channel);
const lastCall = (channel: string): unknown => callsTo(channel).at(-1)?.payload;
/** 等异步链路走完（几次宏任务） */
const flush = async (times = 6): Promise<void> => {
  for (let i = 0; i < times; i += 1) await new Promise((r) => setTimeout(r, 0));
};

const pairedOk = { status: 'paired' as const, host: '192.168.1.8', port: 38001 };
const connected = (port: number) => ({ ok: true as const, serial: `192.168.1.8:${port}`, host: '192.168.1.8', port, state: 'device' as const });
const saved = (over: Partial<PairedDeviceView> = {}): PairedDeviceView => ({
  id: 'prd_1',
  alias: null,
  host: '192.168.1.8',
  port: 37123,
  connectionMode: 'wireless_pairing',
  pairedAt: '2026-12-01T10:00:00.000Z',
  lastConnectedAt: null,
  online: false,
  ...over,
});
const connectService = (host: string, port: number) => ({ name: 'adb-XXXX-YYYY', serviceType: 'connect' as const, host, port });

describe('useWizardStore · 配对码方式', () => {
  it('配对 → 自动发现连接端口（与配对 IP 相同者优先）→ 自动连接 → 自动保存为已配对设备（只带连接地址）', async () => {
    install((channel) => {
      if (channel === 'ipc:pair.start') return ok(pairedOk);
      if (channel === 'ipc:wireless.discover') return ok({ services: [connectService('192.168.1.50', 40000), connectService('192.168.1.8', 37123)], unavailable: false, scannedMs: 5000 });
      if (channel === 'ipc:devices.connect') return ok(connected(37123));
      if (channel === 'ipc:pairedDevices.save') return ok(saved());
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    expect(wizard.method).toBe('code');
    expect(wizard.stepTitles).toEqual(['配对', '连接']);
    wizard.pairHost = ' 192.168.1.8 ';
    wizard.pairPort = 38001;
    wizard.pairCode = '123456';
    await wizard.primary();

    expect(lastCall('ipc:pair.start')).toEqual({ host: '192.168.1.8', port: 38001, code: '123456' });
    const discover = callsTo('ipc:wireless.discover')[0]?.payload as { id: string; services: string[]; timeoutMs: number };
    expect(discover).toMatchObject({ services: ['connect'], timeoutMs: 5000 });
    expect(typeof discover.id).toBe('string');
    // 取到 → 预填端口并自动继续连接（连接端口 37123，不是配对端口 38001）
    expect(lastCall('ipc:devices.connect')).toEqual({ host: '192.168.1.8', port: 37123 });
    // 自动保存（upsert）：连接地址 + 连接方式 + 配对成功时间；别名留空不传
    const save = lastCall('ipc:pairedDevices.save') as Record<string, unknown>;
    expect(save).toMatchObject({ host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing' });
    expect(Object.keys(save).sort()).toEqual(['connectionMode', 'host', 'pairedAt', 'port']);
    expect(wizard.pairCode).toBe('');
    expect(wizard.open).toBe(false);
    expect(wizard.notice).toMatchObject({ level: 'success', text: '已连接，设备出现在列表中' });
    expect(usePairedDevicesStore().items.map((p) => p.id)).toEqual(['prd_1']);
    // 调用顺序：pair.start → wireless.discover → devices.connect → pairedDevices.save
    expect(bridge.calls.map((c) => c.channel)).toEqual(['ipc:pair.start', 'ipc:wireless.discover', 'ipc:devices.connect', 'ipc:pairedDevices.save']);
  });

  it('配对后未发现连接端口：端口留空并提示手填（不算失败）；发现服务不可用时附防火墙提示', async () => {
    let unavailable = false;
    install((channel) => {
      if (channel === 'ipc:pair.start') return ok(pairedOk);
      if (channel === 'ipc:wireless.discover') return ok({ services: [connectService('192.168.1.50', 40000)], unavailable, scannedMs: 5000 });
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    wizard.pairHost = '192.168.1.8';
    wizard.pairPort = 38001;
    wizard.pairCode = '123456';
    await wizard.primary();
    // 只有别的设备的连接服务：不拿来当本机的端口
    expect(wizard.step).toBe(1);
    expect(wizard.connectHost).toBe('192.168.1.8');
    expect(wizard.connectPort).toBeUndefined();
    expect(wizard.portFound).toBe(false);
    expect(wizard.error).toBeNull();
    expect(wizard.state).toBe('paired');
    expect(wizard.hint).toBe('没有自动找到连接端口，请输入手机 无线调试 主页面的端口');
    expect(callsTo('ipc:devices.connect')).toHaveLength(0);
    expect(callsTo('ipc:pairedDevices.save')).toHaveLength(0);

    unavailable = true;
    wizard.back();
    wizard.pairCode = '123456';
    await wizard.primary();
    expect(wizard.unavailable).toBe(true);
    expect(wizard.hint).toContain('没有自动找到连接端口');
    expect(wizard.hint).toContain('防火墙');
    expect(wizard.error).toBeNull();
  });

  it('手填连接端口后连接并自动保存（别名去首尾空白）', async () => {
    install((channel) => {
      if (channel === 'ipc:pair.start') return ok(pairedOk);
      if (channel === 'ipc:wireless.discover') return ok({ services: [], unavailable: false, scannedMs: 5000 });
      if (channel === 'ipc:devices.connect') return ok(connected(37123));
      if (channel === 'ipc:pairedDevices.save') return ok(saved({ alias: '客厅手机' }));
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    wizard.pairHost = '192.168.1.8';
    wizard.pairPort = 38001;
    wizard.pairCode = '123456';
    await wizard.primary();
    // 端口未填：字段级提示，不发请求
    await wizard.primary();
    expect(wizard.error).toMatchObject({ code: 'FORM', field: 'port' });
    expect(callsTo('ipc:devices.connect')).toHaveLength(0);
    wizard.connectPort = 37123;
    wizard.alias = ' 客厅手机 ';
    await wizard.primary();
    expect(lastCall('ipc:devices.connect')).toEqual({ host: '192.168.1.8', port: 37123 });
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ alias: '客厅手机', host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing' });
    expect(wizard.open).toBe(false);
  });

  it('配对失败：显示原因、停在第一步，配对码随即清空；表单不合法时不发请求并给出字段级提示', async () => {
    install((channel) => (channel === 'ipc:pair.start' ? fail('DEV_PAIR_CODE_INVALID', 'Wrong password') : undefined));
    const wizard = useWizardStore();
    wizard.show();
    await wizard.primary();
    expect(wizard.error).toMatchObject({ code: 'FORM', field: 'host', text: '请输入 IP 地址' });
    expect(bridge.calls).toHaveLength(0);
    wizard.pairHost = '192.168.1.8';
    wizard.pairPort = 38001;
    wizard.pairCode = '12345';
    await wizard.primary();
    expect(wizard.error).toMatchObject({ code: 'FORM', field: 'code', text: '配对码须为 6 位数字' });
    expect(bridge.calls).toHaveLength(0);
    wizard.pairCode = '123456';
    await wizard.primary();
    expect(wizard.error).toMatchObject({ code: 'DEV_PAIR_CODE_INVALID', text: '配对码不对。核对手机上的六位数字后重试' });
    expect(wizard.step).toBe(0);
    expect(wizard.busy).toBe(false);
    expect(wizard.state).toBe('failed');
    // 配对码只在这次调用的内存中存在
    expect(wizard.pairCode).toBe('');
    expect(callsTo('ipc:pair.start')).toHaveLength(1);
  });
});

describe('useWizardStore · 二维码方式', () => {
  const material = { name: 'DESKTOP-TEST', password: '246810', uri: 'WIFI:T:ADB;S:DESKTOP-TEST;P:246810;;' };
  const pairService = { name: 'adb-XXXX-YYYY', serviceType: 'pairing' as const, host: '192.168.1.8', port: 38001 };

  it('取材料 → 展示二维码 → 等待配对服务（120 s、首个即返回）→ 以二维码密码自动配对 → 连接 → 自动保存', async () => {
    install((channel, payload) => {
      if (channel === 'ipc:pair.prepare') return ok(material);
      if (channel === 'ipc:wireless.discover') {
        return (payload as { services: string[] }).services[0] === 'pairing'
          ? ok({ services: [pairService], unavailable: false, scannedMs: 3000 })
          : ok({ services: [connectService('192.168.1.8', 37123)], unavailable: false, scannedMs: 5000 });
      }
      if (channel === 'ipc:pair.start') return ok({ status: 'paired' as const, host: pairService.host, port: pairService.port });
      if (channel === 'ipc:devices.connect') return ok(connected(37123));
      if (channel === 'ipc:pairedDevices.save') return ok(saved());
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(wizard.open).toBe(false));

    const wait = callsTo('ipc:wireless.discover')[0]?.payload;
    expect(wait).toMatchObject({ services: ['pairing'], mode: 'first', timeoutMs: 120000 });
    // 二维码密码作为配对码传给 pair.start；配对地址取自发现的配对服务
    expect(lastCall('ipc:pair.start')).toEqual({ host: '192.168.1.8', port: 38001, code: '246810' });
    expect(lastCall('ipc:devices.connect')).toEqual({ host: '192.168.1.8', port: 37123 });
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing' });
    // 二维码含配对密码：配对成功后即清空；密码只出现在 pair.start 的载荷里，不进保存载荷（P-11）
    expect(wizard.qrUri).toBe('');
    expect(wizard.qrName).toBe('');
    for (const c of bridge.calls) {
      if (c.channel !== 'ipc:pair.start' && c.channel !== 'ipc:pair.prepare') expect(JSON.stringify(c.payload)).not.toContain('246810');
    }
  });

  it('120 秒内未发现配对服务 → 回到本步并提示（不算失败）；发现服务不可用 → 提示可改用配对码', async () => {
    let outcome: 'timeout' | 'unavailable' = 'timeout';
    install((channel) => {
      if (channel === 'ipc:pair.prepare') return ok(material);
      if (channel === 'ipc:wireless.discover') return ok({ services: [], unavailable: outcome === 'unavailable', scannedMs: 120000 });
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'qr' });
    expect(wizard.stepTitles).toEqual(['扫码配对', '连接']);
    // 发现请求已发出并返回
    await vi.waitFor(() => expect(callsTo('ipc:wireless.discover')).toHaveLength(1));
    await flush();
    expect(callsTo('ipc:pair.prepare')).toHaveLength(1);
    expect(wizard.waiting).toBe(false);
    expect(wizard.step).toBe(0);
    expect(wizard.error).toBeNull();
    expect(wizard.state).toBe('idle');
    expect(wizard.unavailable).toBe(false);
    expect(wizard.hint).toBe('没有发现手机。请确认手机已扫码，并且和电脑在同一个 Wi-Fi');
    expect(callsTo('ipc:pair.start')).toHaveLength(0);
    // 二维码仍在：可以重新等待
    expect(wizard.qrName).toBe('DESKTOP-TEST');
    expect(wizard.qrUri).toBe(material.uri);
    outcome = 'unavailable';
    await wizard.restartWait();
    await flush();
    expect(wizard.unavailable).toBe(true);
    expect(wizard.hint).toContain('防火墙');
    expect(wizard.hint).toContain('改用配对码');
    expect(callsTo('ipc:wireless.discover')).toHaveLength(2);
    // 改用配对码：不再等待，二维码材料清空
    await wizard.setMethod('code');
    expect(wizard.method).toBe('code');
    expect(wizard.qrUri).toBe('');
    expect(wizard.hint).toBeNull();
  });

  it('取消等待 → wireless.discoverCancel(id) 并回到 idle，迟到的返回值作废；等待中关闭向导同样取消', async () => {
    let late: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:pair.prepare') return ok(material);
      if (channel === 'ipc:wireless.discover') return new Promise<IpcResult<unknown>>((resolve) => (late = resolve));
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(wizard.waiting).toBe(true));
    const id = (callsTo('ipc:wireless.discover')[0]?.payload as { id: string }).id;
    await wizard.cancelWait();
    expect(lastCall('ipc:wireless.discoverCancel')).toEqual({ id });
    expect(wizard.waiting).toBe(false);
    expect(wizard.state).toBe('idle');
    // 取消后主进程以已发现的部分 resolve：不触发配对
    late?.(ok({ services: [pairService], unavailable: false, scannedMs: 100 }));
    await flush();
    expect(callsTo('ipc:pair.start')).toHaveLength(0);
    expect(wizard.step).toBe(0);

    // 等待中关闭向导：取消等待，二维码（含密码）清空（发现尚未返回，不 await restartWait）
    void wizard.restartWait();
    await vi.waitFor(() => expect(wizard.waiting).toBe(true));
    const second = (callsTo('ipc:wireless.discover')[1]?.payload as { id: string }).id;
    expect(second).not.toBe(id);
    wizard.close();
    expect(wizard.open).toBe(false);
    expect(wizard.waiting).toBe(false);
    expect(callsTo('ipc:wireless.discoverCancel').map((c) => c.payload)).toEqual([{ id }, { id: second }]);
    expect(wizard.qrUri).toBe('');
  });

  it('改二维码名称：非法字符替换为 -、用同一密码重新拼 uri；防抖后取消旧等待并重新开始（窗口重计）', async () => {
    install((channel) => {
      if (channel === 'ipc:pair.prepare') return ok(material);
      if (channel === 'ipc:wireless.discover') return new Promise<IpcResult<unknown>>(() => undefined);
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(wizard.waiting).toBe(true));
    const first = (callsTo('ipc:wireless.discover')[0]?.payload as { id: string }).id;
    wizard.remaining = 3;
    wizard.setQrName('我的 PC!');
    wizard.setQrName('我的 PC!!');
    wizard.setQrName('我的 PC!!!');
    // 二维码立即更新；连续输入只触发一次重启
    expect(wizard.qrName).toBe('---PC---');
    expect(wizard.qrUri).toBe('WIFI:T:ADB;S:---PC---;P:246810;;');
    expect(callsTo('ipc:wireless.discoverCancel')).toHaveLength(0);
    await flush(2);
    expect(callsTo('ipc:wireless.discover')).toHaveLength(1);
    await vi.waitFor(() => expect(callsTo('ipc:wireless.discover')).toHaveLength(2), { timeout: 2000 });
    expect(lastCall('ipc:wireless.discoverCancel')).toEqual({ id: first });
    expect(wizard.waiting).toBe(true);
    expect(wizard.remaining).toBe(120);
    // 清空名称：二维码内容用兜底名称
    wizard.setQrName('');
    expect(wizard.qrUri).toBe('WIFI:T:ADB;S:adbdeck;P:246810;;');
    // 名称只剩 - / .（如纯中文）：不含任何字母或数字，二维码内容同样用兜底名称
    wizard.setQrName('我的电脑');
    expect(wizard.qrName).toBe('----');
    expect(wizard.qrUri).toBe('WIFI:T:ADB;S:adbdeck;P:246810;;');
    wizard.close();
  });
});

describe('useWizardStore · TCP 端口 / 已知地址', () => {
  it('TCP 端口：切换端口 → 连接步预填端口 → 连接 → 保存为 wireless_tcpip（不带 pairedAt）', async () => {
    install((channel) => {
      if (channel === 'ipc:devices.tcpip') return ok({ ok: true, serial: 'ABC', port: 5555, transport: 'tcp' });
      if (channel === 'ipc:devices.connect') return ok(connected(5555));
      if (channel === 'ipc:pairedDevices.save') return ok(saved({ port: 5555, connectionMode: 'wireless_tcpip', pairedAt: null }));
      return undefined;
    });
    const devices = useDevicesStore();
    devices.devices = [
      { serial: 'ABC', state: 'device', transport: 'usb', connectionMode: 'usb', model: 'Pixel 8', product: 'akita' },
      { serial: 'XYZ', state: 'device', transport: 'usb', connectionMode: 'usb', model: 'Pixel 9', product: 'x' },
    ];
    const wizard = useWizardStore();
    wizard.show({ method: 'tcpip', presetSerial: 'XYZ' });
    expect(wizard.usbSerial).toBe('XYZ');
    expect(wizard.tcpipPort).toBe(5555);
    expect(wizard.stepTitles).toEqual(['切换端口', '连接']);
    wizard.tcpipPort = 1023;
    await wizard.primary();
    expect(wizard.error).toMatchObject({ code: 'FORM', field: 'port' });
    expect(bridge.calls).toHaveLength(0);
    wizard.tcpipPort = 5555;
    await wizard.primary();
    expect(lastCall('ipc:devices.tcpip')).toEqual({ serial: 'XYZ', port: 5555 });
    expect(wizard.step).toBe(1);
    expect(wizard.connectPort).toBe(5555);
    expect(wizard.connectHost).toBe('');
    wizard.connectHost = '192.168.1.8';
    await wizard.primary();
    expect(lastCall('ipc:devices.connect')).toEqual({ host: '192.168.1.8', port: 5555 });
    expect(lastCall('ipc:pairedDevices.save')).toEqual({ host: '192.168.1.8', port: 5555, connectionMode: 'wireless_tcpip' });
    expect(wizard.open).toBe(false);
  });

  it('切换端口失败：留在第一步并给出对应文案', async () => {
    install((channel) => (channel === 'ipc:devices.tcpip' ? fail('DEV_TCPIP_REAPPEAR_TIMEOUT', 'timeout') : undefined));
    const wizard = useWizardStore();
    wizard.show({ method: 'tcpip', presetSerial: 'ABC' });
    await wizard.primary();
    expect(wizard.step).toBe(0);
    expect(wizard.busy).toBe(false);
    expect(wizard.error?.text).toBe('设备没有以无线方式重新出现。确认手机 IP 后用「已知地址」');
    expect(callsTo('ipc:devices.connect')).toHaveLength(0);
  });

  it('已知地址：连接方式默认按端口推断（5555 → TCP 端口），用户选择优先；连接成功即保存', async () => {
    install((channel) => {
      if (channel === 'ipc:devices.connect') return ok(connected(37000));
      if (channel === 'ipc:pairedDevices.save') return ok(saved({ port: 37000 }));
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'direct' });
    expect(wizard.stepTitles).toEqual(['连接']);
    wizard.connectHost = '192.168.1.8';
    expect(wizard.directMode).toBe('wireless_pairing');
    wizard.connectPort = 5555;
    expect(wizard.directMode).toBe('wireless_tcpip');
    wizard.connectPort = 37000;
    expect(wizard.directMode).toBe('wireless_pairing');
    wizard.setDirectMode('wireless_tcpip');
    wizard.connectPort = 5555;
    wizard.connectPort = 37000;
    expect(wizard.directMode).toBe('wireless_tcpip');
    await wizard.primary();
    expect(lastCall('ipc:pairedDevices.save')).toEqual({ host: '192.168.1.8', port: 37000, connectionMode: 'wireless_tcpip' });
    expect(wizard.open).toBe(false);
  });
});

describe('useWizardStore · 自动保存与关闭', () => {
  it('自动保存失败不影响连接结果：向导照常关闭并给出 warning', async () => {
    install((channel) => (channel === 'ipc:devices.connect' ? ok(connected(5555)) : channel === 'ipc:pairedDevices.save' ? fail('CFG_WRITE_FAILED', 'x') : undefined));
    const wizard = useWizardStore();
    wizard.show({ method: 'direct' });
    wizard.connectHost = '192.168.1.8';
    wizard.connectPort = 5555;
    await wizard.primary();
    expect(wizard.open).toBe(false);
    expect(wizard.noticeSeq).toBe(2);
    expect(wizard.notice?.level).toBe('warning');
    expect(wizard.notice?.text).toContain('设备已连接，但没能保存到已配对设备');
    expect(usePairedDevicesStore().items).toHaveLength(0);
  });

  it('设备尚未上线（ConnectResult.message）：按「已发送连接请求」提示，仍自动保存', async () => {
    install((channel) => (channel === 'ipc:devices.connect' ? ok({ ...connected(5555), state: 'offline', message: '设备尚未上线' }) : channel === 'ipc:pairedDevices.save' ? ok(saved({ port: 5555 })) : undefined));
    const wizard = useWizardStore();
    wizard.show({ method: 'direct' });
    wizard.connectHost = '192.168.1.8';
    wizard.connectPort = 5555;
    await wizard.primary();
    expect(wizard.notice?.text).toBe('已发送连接请求，设备尚未上线，稍后自动刷新');
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ port: 5555 });
  });

  it('连接进行中关闭向导：流程自然结束（仍自动保存并提示），重新打开不被旧流程影响', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:devices.connect') return new Promise<IpcResult<unknown>>((resolve) => (release = resolve));
      if (channel === 'ipc:pairedDevices.save') return ok(saved({ port: 5555 }));
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'direct' });
    wizard.connectHost = '192.168.1.8';
    wizard.connectPort = 5555;
    const pending = wizard.primary();
    expect(wizard.busy).toBe(true);
    // 不可取消的步骤进行中：关闭只隐藏界面
    wizard.close();
    expect(wizard.open).toBe(false);
    expect(callsTo('ipc:wireless.discoverCancel')).toHaveLength(0);
    // 重新打开：新流程从初始状态开始
    wizard.show({ method: 'code' });
    expect(wizard.busy).toBe(false);
    expect(wizard.connectHost).toBe('');
    expect(wizard.open).toBe(true);
    release?.(ok(connected(5555)));
    await pending;
    // 旧流程走完：连接成功仍自动保存并提示，但不会关掉新打开的向导、也不改它的界面状态
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ host: '192.168.1.8', port: 5555, connectionMode: 'wireless_tcpip' });
    expect(wizard.open).toBe(true);
    expect(wizard.busy).toBe(false);
    expect(wizard.noticeSeq).toBe(1);
  });
});

describe('useWizardStore · 进行中关闭再重新打开：旧流程不动新一轮', () => {
  const pairService = { name: 'adb-XXXX-YYYY', serviceType: 'pairing' as const, host: '192.168.1.8', port: 38001 };
  const pairForm = (wizard: ReturnType<typeof useWizardStore>): void => {
    wizard.pairHost = '192.168.1.8';
    wizard.pairPort = 38001;
    wizard.pairCode = '123456';
  };

  it('配对码方式：配对进行中关闭并重开 → 旧流程在后台走完（发现端口 → 连接 → 自动保存并提示），新一轮的界面与输入不动', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:pair.start') return new Promise<IpcResult<unknown>>((resolve) => (release = resolve));
      if (channel === 'ipc:wireless.discover') return ok({ services: [connectService('192.168.1.8', 37123)], unavailable: false, scannedMs: 5000 });
      if (channel === 'ipc:devices.connect') return ok(connected(37123));
      if (channel === 'ipc:pairedDevices.save') return ok(saved());
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    pairForm(wizard);
    const pending = wizard.primary();
    expect(wizard.busy).toBe(true);
    wizard.close();
    wizard.show({ method: 'code' });
    wizard.pairHost = '192.168.1.50';
    wizard.pairCode = '654321';
    release?.(ok(pairedOk));
    await pending;
    // 旧流程走完（PageSpec：关闭向导只隐藏界面、流程自然结束）：自动发现连接端口 → 连接 → 自动保存，并提示一次
    expect(callsTo('ipc:wireless.discover').map((c) => (c.payload as { services: string[] }).services)).toEqual([['connect']]);
    expect(lastCall('ipc:devices.connect')).toEqual({ host: '192.168.1.8', port: 37123 });
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing', pairedAt: expect.any(String) });
    expect(wizard.noticeSeq).toBe(1);
    expect(wizard.notice).toEqual({ level: 'success', text: '已连接，设备出现在列表中' });
    // 新一轮的界面没有被旧流程改动
    expect(wizard.open).toBe(true);
    expect(wizard.step).toBe(0);
    expect(wizard.state).toBe('idle');
    expect(wizard.connectHost).toBe('');
    expect(wizard.pairHost).toBe('192.168.1.50');
    expect(wizard.pairCode).toBe('654321');
    expect(wizard.busy).toBe(false);
    expect(wizard.error).toBeNull();
    expect(wizard.hint).toBeNull();
  });

  it('旧流程在后台走完时发出的进度广播，新一轮不采纳', async () => {
    let releasePair: ((r: IpcResult<unknown>) => void) | undefined;
    let releaseConnect: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:pair.start') return new Promise<IpcResult<unknown>>((resolve) => (releasePair = resolve));
      if (channel === 'ipc:wireless.discover') return ok({ services: [connectService('192.168.1.8', 37123)], unavailable: false, scannedMs: 5000 });
      if (channel === 'ipc:devices.connect') return new Promise<IpcResult<unknown>>((resolve) => (releaseConnect = resolve));
      if (channel === 'ipc:pairedDevices.save') return ok(saved());
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    pairForm(wizard);
    const pending = wizard.primary();
    wizard.close();
    releasePair?.(ok(pairedOk));
    await vi.waitFor(() => expect(callsTo('ipc:devices.connect')).toHaveLength(1));
    // 旧流程的连接进行中：新一轮此时没有进行中的步骤
    wizard.show();
    bridge.emit('ipc:event.pairing', { state: 'connecting', host: '192.168.1.8', port: 37123 });
    expect(wizard.state).toBe('idle');
    releaseConnect?.(ok(connected(37123)));
    await pending;
    expect(wizard.open).toBe(true);
    expect(wizard.step).toBe(0);
    expect(wizard.state).toBe('idle');
  });

  it('配对码方式：旧调用失败返回 → 不把失败写进新一轮的表单', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => (channel === 'ipc:pair.start' ? new Promise<IpcResult<unknown>>((resolve) => (release = resolve)) : undefined));
    const wizard = useWizardStore();
    wizard.show();
    pairForm(wizard);
    const pending = wizard.primary();
    wizard.close();
    wizard.show();
    pairForm(wizard);
    release?.(fail('DEV_PAIR_CODE_INVALID', 'Wrong password'));
    await pending;
    expect(wizard.error).toBeNull();
    expect(wizard.state).toBe('idle');
    expect(wizard.pairCode).toBe('123456');
  });

  it('二维码方式：旧一轮配对进行中关闭并重开 → 新一轮的二维码与密码不被清空，手机扫码后用新一轮的密码配对', async () => {
    const material = (n: number): { name: string; password: string; uri: string } => {
      const password = String(n).repeat(6);
      return { name: `PC-${n}`, password, uri: `WIFI:T:ADB;S:PC-${n};P:${password};;` };
    };
    let round = 0;
    let waits = 0;
    let releasePair: ((r: IpcResult<unknown>) => void) | undefined;
    let releaseNewWait: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel, payload) => {
      if (channel === 'ipc:pair.prepare') {
        round += 1;
        return ok(material(round));
      }
      if (channel === 'ipc:wireless.discover') {
        if ((payload as { services: string[] }).services[0] !== 'pairing') return ok({ services: [], unavailable: false, scannedMs: 5000 });
        waits += 1;
        // 第一轮：很快发现配对服务；第二轮：一直等到用例放行
        return waits === 1 ? ok({ services: [pairService], unavailable: false, scannedMs: 3000 }) : new Promise<IpcResult<unknown>>((resolve) => (releaseNewWait = resolve));
      }
      if (channel === 'ipc:pair.start') {
        // 第一轮的配对挂起；其余立即成功
        return (payload as { code: string }).code === '111111' ? new Promise<IpcResult<unknown>>((resolve) => (releasePair = resolve)) : ok({ status: 'paired' as const, host: pairService.host, port: pairService.port });
      }
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(callsTo('ipc:pair.start')).toHaveLength(1));
    expect(wizard.busy).toBe(true);
    // adb pair 未返回时关闭，再重新打开：新一轮取到新的二维码材料并开始等待
    wizard.close();
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(wizard.waiting).toBe(true));
    const fresh = wizard.qrUri;
    expect(fresh).toBe(material(2).uri);
    releasePair?.(ok({ status: 'paired', host: pairService.host, port: pairService.port }));
    await flush();
    // 旧一轮配对成功返回：新一轮的二维码仍在，仍停在扫码步；旧流程只在后台做了一次连接端口发现（没发现到，到此为止）
    expect(wizard.open).toBe(true);
    expect(wizard.step).toBe(0);
    expect(wizard.qrUri).toBe(fresh);
    expect(wizard.waiting).toBe(true);
    expect(callsTo('ipc:wireless.discover').map((c) => (c.payload as { services: string[] }).services)).toEqual([['pairing'], ['pairing'], ['connect']]);
    expect(callsTo('ipc:devices.connect')).toHaveLength(0);
    // 新一轮：手机扫码 → 以新一轮的密码配对
    releaseNewWait?.(ok({ services: [pairService], unavailable: false, scannedMs: 3000 }));
    await vi.waitFor(() => expect(callsTo('ipc:pair.start')).toHaveLength(2));
    expect(lastCall('ipc:pair.start')).toEqual({ host: '192.168.1.8', port: 38001, code: '222222' });
  });

  it('TCP 端口：切换进行中关闭并重开 → 返回后不进入连接步、不覆盖新一轮的表单', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => (channel === 'ipc:devices.tcpip' ? new Promise<IpcResult<unknown>>((resolve) => (release = resolve)) : undefined));
    useDevicesStore().devices = [{ serial: 'ABC', state: 'device', transport: 'usb', connectionMode: 'usb', model: 'Pixel 8', product: 'akita' }];
    const wizard = useWizardStore();
    wizard.show({ method: 'tcpip', presetSerial: 'ABC' });
    const pending = wizard.primary();
    expect(wizard.busy).toBe(true);
    wizard.close();
    wizard.show({ method: 'direct' });
    wizard.connectHost = '192.168.1.50';
    wizard.connectPort = 5555;
    release?.(ok({ ok: true, serial: 'ABC', port: 5555, transport: 'tcp' }));
    await pending;
    expect(wizard.open).toBe(true);
    expect(wizard.step).toBe(0);
    expect(wizard.method).toBe('direct');
    expect(wizard.connectHost).toBe('192.168.1.50');
    expect(wizard.connectPort).toBe(5555);
    expect(wizard.busy).toBe(false);
    expect(callsTo('ipc:devices.connect')).toHaveLength(0);
  });

  it('不可取消的步骤进行中关闭：向导立即复位（步骤、表单、配对码）；旧调用返回后流程只在后台走完，不动已关闭的界面', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:pair.start') return new Promise<IpcResult<unknown>>((resolve) => (release = resolve));
      if (channel === 'ipc:wireless.discover') return ok({ services: [], unavailable: false, scannedMs: 5000 });
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    pairForm(wizard);
    const pending = wizard.primary();
    wizard.close();
    expect(wizard.open).toBe(false);
    expect(wizard.step).toBe(0);
    expect(wizard.busy).toBe(false);
    expect(wizard.pairHost).toBe('');
    expect(wizard.pairCode).toBe('');
    release?.(ok(pairedOk));
    await pending;
    // 后台发现连接端口（没发现到，流程到此为止）：界面保持关闭时的初始状态
    expect(callsTo('ipc:wireless.discover')).toHaveLength(1);
    expect(wizard.open).toBe(false);
    expect(wizard.step).toBe(0);
    expect(wizard.connectHost).toBe('');
    expect(wizard.noticeSeq).toBe(0);
  });

  it('发现连接端口期间关闭向导：流程在后台走完（连接 → 自动保存 → 提示），不动已关闭的界面', async () => {
    let releaseDiscover: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:pair.start') return ok(pairedOk);
      if (channel === 'ipc:wireless.discover') return new Promise<IpcResult<unknown>>((resolve) => (releaseDiscover = resolve));
      if (channel === 'ipc:devices.connect') return ok(connected(37123));
      if (channel === 'ipc:pairedDevices.save') return ok(saved());
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    pairForm(wizard);
    const pending = wizard.primary();
    await vi.waitFor(() => expect(callsTo('ipc:wireless.discover')).toHaveLength(1));
    expect(wizard.step).toBe(1);
    wizard.close();
    releaseDiscover?.(ok({ services: [connectService('192.168.1.8', 37123)], unavailable: false, scannedMs: 5000 }));
    await pending;
    expect(lastCall('ipc:devices.connect')).toEqual({ host: '192.168.1.8', port: 37123 });
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ host: '192.168.1.8', port: 37123, pairedAt: expect.any(String) });
    expect(wizard.noticeSeq).toBe(1);
    expect(wizard.open).toBe(false);
    expect(wizard.step).toBe(0);
    expect(wizard.connectHost).toBe('');
  });

  it('切换方式时「取消等待」的调用未返回，向导已被关闭并重开 → 不改新一轮的方式', async () => {
    let releaseCancel: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:pair.prepare') return ok({ name: 'PC', password: '123456', uri: 'WIFI:T:ADB;S:PC;P:123456;;' });
      if (channel === 'ipc:wireless.discover') return new Promise<IpcResult<unknown>>(() => undefined);
      if (channel === 'ipc:wireless.discoverCancel') return new Promise<IpcResult<unknown>>((resolve) => (releaseCancel = resolve));
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(wizard.waiting).toBe(true));
    const switching = wizard.setMethod('code');
    expect(callsTo('ipc:wireless.discoverCancel')).toHaveLength(1);
    wizard.close();
    wizard.show({ method: 'direct' });
    releaseCancel?.(ok({ cancelled: true }));
    await switching;
    expect(wizard.method).toBe('direct');
    expect(wizard.open).toBe(true);
    expect(callsTo('ipc:pair.prepare')).toHaveLength(1);
  });
});

describe('useWizardStore · 进度（ipc:event.pairing）', () => {
  it('进度状态由 event.pairing 驱动；只采纳本向导发起、且设备一致的进度', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => (channel === 'ipc:devices.connect' ? new Promise<IpcResult<unknown>>((resolve) => (release = resolve)) : undefined));
    const wizard = useWizardStore();
    wizard.show({ method: 'direct' });
    // 流程未开始：不采纳
    bridge.emit('ipc:event.pairing', { state: 'connecting', host: '192.168.1.8', port: 5555 });
    expect(wizard.state).toBe('idle');
    wizard.connectHost = '192.168.1.8';
    wizard.connectPort = 5555;
    const pending = wizard.primary();
    await nextTick();
    // 别的设备（侧栏「连接」）的进度不打扰向导
    bridge.emit('ipc:event.pairing', { state: 'connecting', host: '192.168.1.9', port: 5555 });
    expect(wizard.state).toBe('idle');
    bridge.emit('ipc:event.pairing', { state: 'connecting', host: '192.168.1.8', port: 5555 });
    expect(wizard.state).toBe('connecting');
    release?.(fail('DEV_CONNECT_UNPAIRED', 'failed to authenticate'));
    await pending;
    expect(wizard.state).toBe('failed');
    expect(wizard.error).toMatchObject({ code: 'DEV_CONNECT_UNPAIRED', text: '这台设备还没配对，先完成配对再连接' });
    // 流程已结束：后续事件不再采纳
    bridge.emit('ipc:event.pairing', { state: 'connecting', host: '192.168.1.8', port: 5555 });
    expect(wizard.state).toBe('failed');
  });

  it('终态以调用返回为准：同一设备旧流程迟到的 failed / paired、侧栏的 discovering / connecting、不带设备的广播，都不改这一步的状态', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => (channel === 'ipc:pair.start' ? new Promise<IpcResult<unknown>>((resolve) => (release = resolve)) : undefined));
    const wizard = useWizardStore();
    wizard.show();
    wizard.pairHost = '192.168.1.8';
    wizard.pairPort = 38001;
    wizard.pairCode = '123456';
    const pending = wizard.primary();
    bridge.emit('ipc:event.pairing', { state: 'pairing', host: '192.168.1.8', port: 38001 });
    expect(wizard.state).toBe('pairing');
    // 同一 host：旧流程迟到的终态（广播没有流程标识）
    bridge.emit('ipc:event.pairing', { state: 'failed', host: '192.168.1.8', port: 38001, error: { code: 'DEV_PAIR_TIMEOUT', message: 'x' } });
    bridge.emit('ipc:event.pairing', { state: 'paired', host: '192.168.1.8', port: 38001 });
    // 同一 host：侧栏「刷新端口」「连接」的进度
    bridge.emit('ipc:event.pairing', { state: 'discovering', host: '192.168.1.8', port: 5555 });
    bridge.emit('ipc:event.pairing', { state: 'connecting', host: '192.168.1.8', port: 5555 });
    // 不带设备的进度（配对 / 连接是带设备的调用，只认带同一设备的事件）
    bridge.emit('ipc:event.pairing', { state: 'discovering' });
    bridge.emit('ipc:event.pairing', { state: 'waiting', method: 'qr' });
    expect(wizard.state).toBe('pairing');
    expect(wizard.error).toBeNull();
    // 这一步真正的结果：失败 → failed + 原因
    release?.(fail('DEV_PAIR_TIMEOUT', 'timeout'));
    await pending;
    expect(wizard.state).toBe('failed');
    expect(wizard.error).toMatchObject({ code: 'DEV_PAIR_TIMEOUT' });
  });

  it('配对成功后的 paired 取 pair.start 的返回；连接端口发现进行中的 discovering 取广播', async () => {
    let releaseDiscover: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => {
      if (channel === 'ipc:pair.start') return ok(pairedOk);
      if (channel === 'ipc:wireless.discover') return new Promise<IpcResult<unknown>>((resolve) => (releaseDiscover = resolve));
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show();
    wizard.pairHost = '192.168.1.8';
    wizard.pairPort = 38001;
    wizard.pairCode = '123456';
    const pending = wizard.primary();
    await vi.waitFor(() => expect(callsTo('ipc:wireless.discover')).toHaveLength(1));
    expect(wizard.step).toBe(1);
    expect(wizard.state).toBe('paired');
    bridge.emit('ipc:event.pairing', { state: 'discovering' });
    expect(wizard.state).toBe('discovering');
    releaseDiscover?.(ok({ services: [], unavailable: false, scannedMs: 5000 }));
    await pending;
    expect(wizard.state).toBe('paired');
  });

  it('二维码等待的进度事件带 method=qr（不带 host）', async () => {
    install((channel) => {
      if (channel === 'ipc:pair.prepare') return ok({ name: 'PC', password: '000000', uri: 'WIFI:T:ADB;S:PC;P:000000;;' });
      if (channel === 'ipc:wireless.discover') return new Promise<IpcResult<unknown>>(() => undefined);
      return undefined;
    });
    const wizard = useWizardStore();
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(wizard.waiting).toBe(true));
    bridge.emit('ipc:event.pairing', { state: 'waiting', method: 'qr' });
    expect(wizard.state).toBe('waiting');
    wizard.close();
  });
});

describe('usePairedDevicesStore · 已配对设备', () => {
  const view = (over: Partial<PairedDeviceView> = {}): PairedDeviceView => ({ ...saved({ alias: 'Pixel 8', port: 5555 }), ...over });

  it('加载列表（含 warning）；online 随设备列表变化本地重算；显示名回退型号与 host:port', async () => {
    const corrupted: IpcResult<PairedDeviceView[]> = {
      ok: true,
      data: [view({ online: true }), view({ id: 'prd_2', alias: null, host: '192.168.1.9' })],
      warning: { code: 'CFG_STORE_CORRUPT', message: '配置文件 paired-devices.json 损坏，已备份并重置为默认值' },
    };
    install((channel) => (channel === 'ipc:pairedDevices.list' ? corrupted : undefined));
    const paired = usePairedDevicesStore();
    await paired.load();
    expect(paired.loaded).toBe(true);
    expect(paired.items.map((p) => p.id)).toEqual(['prd_1', 'prd_2']);
    // 提示文案走 locales（PageSpec 区块 B「加载」行），不直接显示主进程的 message
    expect(paired.warning).toBe('配置文件损坏，已备份并重置为默认值');
    expect(paired.items.map((p) => p.online)).toEqual([true, false]);
    // 设备列表变化（ipc:event.devices 的镜像）：在线状态按规则重算，不存储
    const devices = useDevicesStore();
    devices.devices = [{ serial: '192.168.1.9:5555', state: 'device', transport: 'tcp', connectionMode: 'wireless_pairing', model: 'Pixel 9', product: 'x' }];
    await nextTick();
    expect(paired.items.map((p) => p.online)).toEqual([false, true]);
    // 别名 → 该地址在线设备的型号 → host:port
    expect(paired.displayName(paired.items[0])).toBe('Pixel 8');
    expect(paired.displayName(paired.items[1])).toBe('Pixel 9');
    devices.devices = [];
    await nextTick();
    expect(paired.displayName(paired.items[1])).toBe('192.168.1.9:5555');
  });

  it('连接：离线 → pairedDevices.connect 并设为当前设备；已在线 → 只切换当前设备，不发 adb', async () => {
    install((channel) =>
      channel === 'ipc:pairedDevices.connect'
        ? ok({ result: connected(5555), device: view({ online: true, lastConnectedAt: '2026-12-01T10:00:00.000Z' }) })
        : undefined,
    );
    const paired = usePairedDevicesStore();
    paired.items = [view()];
    expect(await paired.connect(paired.items[0])).toEqual({ level: 'success', text: '已连接 Pixel 8' });
    expect(lastCall('ipc:pairedDevices.connect')).toEqual({ id: 'prd_1' });
    expect(lastCall('ipc:devices.select')).toEqual({ serial: '192.168.1.8:5555' });
    expect(paired.items[0]).toMatchObject({ online: true, lastConnectedAt: '2026-12-01T10:00:00.000Z' });
    expect(paired.connecting.size).toBe(0);
    // 已在线：切换到该设备（devices.select），不再调 pairedDevices.connect
    expect(await paired.connect(paired.items[0])).toBeNull();
    expect(callsTo('ipc:pairedDevices.connect')).toHaveLength(1);
    expect(callsTo('ipc:devices.select')).toHaveLength(2);
  });

  it('连接失败：按码给出「地址可能变了」的文案；记录已不存在时刷新列表', async () => {
    let code = 'DEV_CONNECT_FAILED';
    install((channel) => (channel === 'ipc:pairedDevices.connect' ? fail(code, 'failed to connect') : channel === 'ipc:pairedDevices.list' ? ok([]) : undefined));
    const paired = usePairedDevicesStore();
    paired.items = [view()];
    expect(await paired.connect(paired.items[0])).toEqual({ level: 'error', text: '连接失败。核对 IP 和端口是否变了：可「刷新端口」或「编辑」' });
    expect(paired.connecting.size).toBe(0);
    code = 'CFG_PROFILE_NOT_FOUND';
    expect(await paired.connect(paired.items[0])).toMatchObject({ level: 'error', text: '这台设备已从已配对设备中移除，列表已刷新' });
    expect(callsTo('ipc:pairedDevices.list')).toHaveLength(1);
    expect(paired.items).toHaveLength(0);
  });

  it('刷新端口：发现不到 → 提示、端口不变、不算失败；发现到 → 回写端口并提示', async () => {
    let updated = false;
    install((channel) =>
      channel === 'ipc:pairedDevices.refreshPort' ? ok({ updated, port: updated ? 37123 : 5555, device: view({ port: updated ? 37123 : 5555 }), unavailable: false }) : undefined,
    );
    const paired = usePairedDevicesStore();
    paired.items = [view()];
    expect(await paired.refreshPort(paired.items[0])).toEqual({ level: 'warning', text: '没有发现这台设备。请确认手机已开启无线调试，或手动修改端口' });
    expect(paired.items[0].port).toBe(5555);
    expect(paired.refreshing.size).toBe(0);
    updated = true;
    expect(await paired.refreshPort(paired.items[0])).toEqual({ level: 'success', text: '已更新端口：37123' });
    expect(callsTo('ipc:pairedDevices.refreshPort').map((c) => c.payload)).toEqual([{ id: 'prd_1' }, { id: 'prd_1' }]);
    expect(paired.items[0].port).toBe(37123);
  });

  it('删除：成功后移出列表；编辑：带 id 保存（连接方式沿用原值），校验失败给出字段', async () => {
    let rejectAlias = false;
    install((channel) => {
      if (channel === 'ipc:pairedDevices.delete') return ok(undefined);
      if (channel === 'ipc:pairedDevices.save') return rejectAlias ? fail('CFG_PROFILE_VALIDATE_FAILED', 'x', { field: 'alias' }) : ok(saved({ alias: '客厅手机', host: '192.168.1.20', port: 5556 }));
      return undefined;
    });
    const paired = usePairedDevicesStore();
    paired.items = [view()];
    expect(await paired.save({ id: 'prd_1', connectionMode: 'wireless_pairing', alias: ' 客厅手机 ', host: ' 192.168.1.20 ', port: 5556 })).toEqual({ level: 'success', text: '已保存' });
    expect(lastCall('ipc:pairedDevices.save')).toEqual({ id: 'prd_1', connectionMode: 'wireless_pairing', alias: '客厅手机', host: '192.168.1.20', port: 5556 });
    expect(paired.items[0]).toMatchObject({ alias: '客厅手机', host: '192.168.1.20', port: 5556 });
    rejectAlias = true;
    expect(await paired.save({ id: 'prd_1', connectionMode: 'wireless_pairing', alias: '', host: '192.168.1.20', port: 5556 })).toEqual({ level: 'error', text: '别名不能超过 32 个字符', field: 'alias' });
    expect(await paired.remove(paired.items[0])).toEqual({ level: 'success', text: '已删除 客厅手机' });
    expect(lastCall('ipc:pairedDevices.delete')).toEqual({ id: 'prd_1' });
    expect(paired.items).toHaveLength(0);
  });

  it('刷新端口的行内转圈：由 event.pairing 的 discovering 置位，调用返回时清除；别的设备 / 别的状态 / 迟到的广播不采纳', async () => {
    let release: ((r: IpcResult<unknown>) => void) | undefined;
    install((channel) => (channel === 'ipc:pairedDevices.refreshPort' ? new Promise<IpcResult<unknown>>((resolve) => (release = resolve)) : undefined));
    const paired = usePairedDevicesStore();
    paired.items = [view(), view({ id: 'prd_2', alias: 'Pixel 9', host: '192.168.1.9' })];
    const pending = paired.refreshPort(paired.items[0]);
    expect(paired.refreshing.size).toBe(0);
    // 别的设备的 discovering、同一设备的 connecting：都不是这一行的「刷新端口」
    bridge.emit('ipc:event.pairing', { state: 'discovering', host: '192.168.1.9', port: 5555 });
    bridge.emit('ipc:event.pairing', { state: 'connecting', host: '192.168.1.8', port: 5555 });
    expect(paired.refreshing.size).toBe(0);
    bridge.emit('ipc:event.pairing', { state: 'discovering', host: '192.168.1.8', port: 5555 });
    expect(paired.isBusy(paired.items[0])).toBe(true);
    expect(paired.isBusy(paired.items[1])).toBe(false);
    release?.(ok({ updated: false, port: 5555, device: view(), unavailable: false }));
    await pending;
    expect(paired.refreshing.size).toBe(0);
    // 调用已返回：迟到的广播不会让转圈停不下来；没有进行中的刷新时也不置位
    bridge.emit('ipc:event.pairing', { state: 'discovering', host: '192.168.1.8', port: 5555 });
    expect(paired.refreshing.size).toBe(0);
  });

  it('刷新后的地址与另一条记录相同：主进程已把两条合并为一条（INV-13）→ 本地移除那一条，并提示合并', async () => {
    install((channel) => (channel === 'ipc:pairedDevices.refreshPort' ? ok({ updated: true, port: 39000, device: view({ alias: '旧记录', port: 39000 }), unavailable: false }) : undefined));
    const paired = usePairedDevicesStore();
    paired.items = [view({ alias: '旧记录', port: 38000 }), view({ id: 'prd_2', alias: '新记录', port: 39000 })];
    expect(await paired.refreshPort(paired.items[0])).toEqual({ level: 'warning', text: '已更新端口：39000（与「新记录」是同一地址，已合并为一条）' });
    expect(paired.items.map((p) => [p.id, p.alias, p.port])).toEqual([['prd_1', '旧记录', 39000]]);
  });

  it('读列表失败（文件不可读等）：记下错误文案、不算已加载；重试成功后清除。桥异常同样不抛出', async () => {
    let failing = true;
    install((channel) => (channel === 'ipc:pairedDevices.list' ? (failing ? fail('SYS_INTERNAL_ERROR', '读取配置失败：paired-devices.json（EACCES）') : ok([view()])) : undefined));
    const paired = usePairedDevicesStore();
    await paired.load();
    expect(paired.loaded).toBe(false);
    expect(paired.loading).toBe(false);
    expect(paired.listError).toBe('操作失败：读取配置失败：paired-devices.json（EACCES）（SYS_INTERNAL_ERROR）');
    failing = false;
    await paired.load();
    expect(paired.listError).toBeNull();
    expect(paired.loaded).toBe(true);
    expect(paired.items).toHaveLength(1);
    // 再次加载失败：已有列表保留，只记错误
    failing = true;
    await paired.load();
    expect(paired.items).toHaveLength(1);
    expect(paired.listError).toContain('EACCES');
    // 桥不可用（invoke 抛出）：同样落到 listError
    (globalThis as { adbdeck?: unknown }).adbdeck = {
      invoke: async () => {
        throw new Error('桌面桥不可用');
      },
      on: () => () => undefined,
    };
    paired.listError = null;
    await paired.load();
    expect(paired.listError).toBe('桌面桥不可用');
    (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
  });

  it('自动保存的别名：用户填了用用户的；没填时新记录取设备型号（超过 32 字符截断），已有记录保持原别名；型号取不到就不传', async () => {
    install((channel, payload) => {
      const p = payload as { host: string; port: number; connectionMode: 'wireless_pairing' | 'wireless_tcpip'; alias?: string };
      return channel === 'ipc:pairedDevices.save' ? ok(saved({ host: p.host, port: p.port, connectionMode: p.connectionMode, alias: p.alias ?? null })) : undefined;
    });
    const paired = usePairedDevicesStore();
    useDevicesStore().devices = [
      { serial: '192.168.1.8:37123', state: 'device', transport: 'tcp', connectionMode: 'wireless_pairing', model: 'Pixel 8', product: 'x' },
      { serial: '192.168.1.9:5555', state: 'device', transport: 'tcp', connectionMode: 'wireless_tcpip', model: 'M'.repeat(40), product: 'x' },
    ];
    expect(await paired.saveAuto({ host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing' })).toBeNull();
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ host: '192.168.1.8', port: 37123, alias: 'Pixel 8' });
    // 型号存进了记录：设备离线后侧栏与卡片上显示的仍是它，而不是只剩 host:port
    expect(paired.items[0]).toMatchObject({ alias: 'Pixel 8' });
    await paired.saveAuto({ host: '192.168.1.9', port: 5555, connectionMode: 'wireless_tcpip' });
    expect((lastCall('ipc:pairedDevices.save') as { alias: string }).alias).toBe('M'.repeat(32));
    // 型号取不到（设备尚未出现在列表里）：不传别名，显示时再回退 host:port
    await paired.saveAuto({ host: '192.168.1.10', port: 5555, connectionMode: 'wireless_tcpip' });
    expect(lastCall('ipc:pairedDevices.save')).toEqual({ host: '192.168.1.10', port: 5555, connectionMode: 'wireless_tcpip' });
    // 已有记录（别名可能被用户特意清空过）：不传别名，保持原样
    paired.items = [view({ alias: null, host: '192.168.1.8', port: 37123 })];
    await paired.saveAuto({ host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing' });
    expect(lastCall('ipc:pairedDevices.save')).toEqual({ host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing' });
    // 用户在向导里填了别名：以用户的为准（新记录与已有记录都是）
    await paired.saveAuto({ host: '192.168.1.8', port: 37123, connectionMode: 'wireless_pairing', alias: '客厅手机' });
    expect(lastCall('ipc:pairedDevices.save')).toMatchObject({ alias: '客厅手机' });
  });
});
