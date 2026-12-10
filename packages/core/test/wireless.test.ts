import { networkInterfaces } from 'node:os';
import * as nodeDgram from 'node:dgram';
import { describe, expect, it, vi } from 'vitest';
import {
  createServiceCollector,
  encodeMdnsQuery,
  FakeDgram,
  type FakeDgramSocket,
  LIMITS,
  MDNS,
  MDNS_RECORD_TYPES,
  MDNS_TTL,
  parseMdnsMessage,
  validateDiscoverArgs,
  type DgramSocketLike,
  type DiscoverResult,
  type MdnsMessage,
  type MdnsService,
  type Timeouts,
  type WirelessDiscoverOptions,
} from '../src';
import { expectRejection, makeRig, waitFor, type Rig } from './helpers';
import {
  addressResponse,
  buildMessage,
  CONNECT_NAME,
  DEVICE_IP,
  deviceResponse,
  HOST_NAME,
  OTHER_IP,
  pairingResponse,
  PAIRING_NAME,
  pseudoRandomBytes,
  queryName,
  queryType,
  type DnsLabel,
  type FixtureRecord,
} from './mdns-fixtures';

// core.wireless.discover（契约 §4.4.2 / PRD 4.1.9 / ADR-016）单测：全部经注入的 fake 套接字，不开真实 UDP 套接字、不连真实网络（P-06 / MC-03）。
// P-06 守卫：环境输入只能来自注入工厂。一旦有代码绕过工厂触碰 node:dgram 或 os.networkInterfaces，这里会以明确的错误使测试失败。
vi.mock('node:dgram', () => ({
  createSocket: vi.fn(() => {
    throw new Error('P-06：测试中不得创建真实 UDP 套接字');
  }),
}));
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return {
    ...actual,
    networkInterfaces: vi.fn(() => {
      throw new Error('P-06：注入套接字工厂时不得枚举真实网卡');
    }),
  };
});

const INSTANCE = ['adb-1a2b-3c4d', ...CONNECT_NAME];
/** 设备 192.168.1.23 广播的连接服务（deviceResponse() 解析后的期望条目） */
const SERVICE: MdnsService = { name: 'adb-1a2b-3c4d', serviceType: 'connect', host: DEVICE_IP, port: 37_123 };
/** 22 个 0xFF：非法 UTF-8 的实例名（宽松解码后单个标签 66 字节，超过 63——这样的名字无法回编码成查询） */
const ILL_FORMED: DnsLabel = Array.from({ length: 22 }, () => 0xff);

function discoverRig(options: { timeouts?: Partial<Timeouts>; source?: 'client' | 'mcp' } = {}): { rig: Rig; dgram: FakeDgram } {
  const dgram = new FakeDgram();
  return { dgram, rig: makeRig({ dgram, timeouts: options.timeouts, source: options.source }) };
}

/** 发起发现并等到套接字就绪（已发出首轮 PTR 查询） */
async function started(
  rig: Rig,
  options?: WirelessDiscoverOptions,
): Promise<{ promise: Promise<DiscoverResult>; socket: FakeDgramSocket }> {
  const dgram = rig.dgram as FakeDgram;
  const promise = rig.core.wireless.discover(options);
  await waitFor(() => dgram.sockets.some((s) => s.listening && s.sent.length > 0));
  return { promise, socket: dgram.last };
}

/** PTR + SRV（缺 A）的应答 */
function ptrSrvResponse(instance = INSTANCE, port = 37_123): Uint8Array {
  return buildMessage({
    answers: [{ kind: 'PTR', name: CONNECT_NAME, target: instance }],
    additionals: [{ kind: 'SRV', name: instance, port, target: HOST_NAME }],
  });
}

/**
 * 严格按契约 §4.4.2 的文字手写的套接字——只有契约列出的 7 个成员，不多一个事件、不多一个方法，
 * 按同步语义实现（bind 返回即已绑定）。它与 src 里的 FakeDgram 无关，用来证明「契约形态的套接字可以直接注入」。
 * 成员签名若与契约不符，`implements DgramSocketLike` 处通不过类型检查；核心若多调了任何成员，下面的调用序列断言会失败。
 */
class ContractSocket implements DgramSocketLike {
  /** 核心对套接字的全部调用（按发生顺序） */
  readonly calls: string[] = [];
  readonly sent: Uint8Array[] = [];
  private readonly listeners: Array<(msg: Uint8Array, rinfo: { address: string; port: number }) => void> = [];

  bind(port: number, address: string): void {
    this.calls.push(`bind ${port} ${address}`);
  }

  addMembership(multicastAddress: string, multicastInterface?: string): void {
    this.calls.push(`addMembership ${multicastAddress}${multicastInterface === undefined ? '' : ` ${multicastInterface}`}`);
  }

  setMulticastTTL(ttl: number): void {
    this.calls.push(`setMulticastTTL ${ttl}`);
  }

  setMulticastInterface(multicastInterface: string): void {
    this.calls.push(`setMulticastInterface ${multicastInterface}`);
  }

  send(msg: Uint8Array, offset: number, length: number, port: number, address: string): void {
    this.calls.push(`send ${length}B → ${address}:${port}`);
    this.sent.push(msg.slice(offset, offset + length));
  }

  on(event: 'message', listener: (msg: Uint8Array, rinfo: { address: string; port: number }) => void): void {
    this.calls.push(`on ${event}`);
    this.listeners.push(listener);
  }

  close(): void {
    this.calls.push('close');
  }

  /** 测试驱动：投递一条应答 */
  deliver(msg: Uint8Array, address = DEVICE_IP): void {
    for (const listener of [...this.listeners]) listener(Uint8Array.from(msg), { address, port: 5353 });
  }
}

describe('core.wireless.discover：参数校验（只有参数非法才 reject）', () => {
  it('timeoutMs 越界 / 非整数 / 非数字 → SYS_ARG_INVALID（details.field=timeoutMs），不创建套接字', async () => {
    const { rig, dgram } = discoverRig();
    for (const timeoutMs of [0, -1, 120_001, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '5000', null]) {
      const err = await expectRejection(rig.core.wireless.discover({ timeoutMs: timeoutMs as never }), 'SYS_ARG_INVALID');
      expect(err.details?.field, `timeoutMs=${String(timeoutMs)}`).toBe('timeoutMs');
    }
    expect(dgram.sockets).toHaveLength(0);
    // 无线服务发现不经 adb
    expect(rig.fake.calls).toHaveLength(0);
  });

  it('services / mode / signal / options 非法 → SYS_ARG_INVALID，details.field 指出字段', async () => {
    const { rig, dgram } = discoverRig();
    const cases: Array<[WirelessDiscoverOptions, string]> = [
      [{ services: ['pairing', 'bogus'] as never }, 'services'],
      [{ services: ['Pairing'] as never }, 'services'],
      [{ services: [] }, 'services'],
      [{ services: 'pairing' as never }, 'services'],
      [{ services: [['pairing']] as never }, 'services'],
      [{ services: {} as never }, 'services'],
      [{ mode: 'fast' as never }, 'mode'],
      [{ mode: 'FIRST' as never }, 'mode'],
      [{ mode: 1 as never }, 'mode'],
      [{ signal: {} as never }, 'signal'],
      [{ signal: 'abort' as never }, 'signal'],
    ];
    for (const [options, field] of cases) {
      const err = await expectRejection(rig.core.wireless.discover(options), 'SYS_ARG_INVALID');
      expect(err.details?.field, JSON.stringify(options)).toBe(field);
    }
    const whole = await expectRejection(rig.core.wireless.discover('x' as never), 'SYS_ARG_INVALID');
    expect(whole.details?.field).toBe('options');
    expect(dgram.sockets).toHaveLength(0);
  });

  it('validateDiscoverArgs：默认两类服务 + 5000 ms + window；边界 1 / 120 000 合法；重复的服务类型去重', () => {
    const defaults = { services: ['pairing', 'connect'], timeoutMs: 5_000, mode: 'window', signal: undefined };
    expect(validateDiscoverArgs(undefined)).toEqual(defaults);
    expect(validateDiscoverArgs({})).toEqual(defaults);
    expect(
      validateDiscoverArgs({ services: ['connect', 'connect'], timeoutMs: 120_000, mode: 'first' }),
    ).toEqual({ services: ['connect'], timeoutMs: 120_000, mode: 'first', signal: undefined });
    expect(validateDiscoverArgs({ timeoutMs: 1 }).timeoutMs).toBe(1);
    const ac = new AbortController();
    expect(validateDiscoverArgs({ signal: ac.signal }).signal).toBe(ac.signal);
  });
});

describe('环境问题永不 reject（契约 1.3 D-12）', () => {
  it('套接字创建失败 → { services: [], unavailable: true }，只记一行诊断', async () => {
    const { rig, dgram } = discoverRig();
    dgram.createError = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    const result = await rig.core.wireless.discover();
    expect(result).toEqual({ services: [], unavailable: true, scannedMs: 0 });
    expect(rig.logs.filter((l) => l.includes('无线服务发现不可用'))).toHaveLength(1);
    expect(rig.logs[0]).toContain('EPERM');
    expect(rig.events).toHaveLength(0);
  });

  it('5353 被占用（EADDRINUSE）→ 关掉旧套接字、换新套接字绑定随机端口，发现照常进行', async () => {
    const { rig, dgram } = discoverRig();
    dgram.bindErrors.set(MDNS.port, Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }));
    const { promise, socket } = await started(rig, { timeoutMs: 60 });
    expect(dgram.sockets).toHaveLength(2);
    expect(dgram.sockets[0]!.binds).toEqual([{ port: 5353, address: '0.0.0.0' }]);
    expect(dgram.sockets[0]!.closed).toBe(true);
    expect(dgram.sockets[0]!.sent).toHaveLength(0);
    // 失败的套接字上没有登记应答回调：它收到的任何报文都不会进入本轮发现
    expect(dgram.sockets[0]!.receive(deviceResponse({ instance: 'adb-stale-0001' }))).toBeUndefined();
    expect(socket.binds).toEqual([{ port: 0, address: '0.0.0.0' }]);
    socket.receive(deviceResponse());
    expect((await promise).services).toEqual([SERVICE]);
    expect(dgram.open).toHaveLength(0);
  });

  it('随机端口也绑定失败 → unavailable: true，两个套接字都已关闭', async () => {
    const { rig, dgram } = discoverRig();
    dgram.bindErrors.set(MDNS.port, Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }));
    dgram.bindErrors.set(0, Object.assign(new Error('bind EACCES'), { code: 'EACCES' }));
    const result = await rig.core.wireless.discover();
    expect(result).toEqual({ services: [], unavailable: true, scannedMs: 0 });
    expect(dgram.sockets).toHaveLength(2);
    expect(dgram.sockets.every((s) => s.closed)).toBe(true);
    expect(dgram.sockets.every((s) => s.sent.length === 0)).toBe(true);
  });

  it('组播加入失败 → unavailable: true：不发查询、不空等窗口、套接字关闭', async () => {
    const { rig, dgram } = discoverRig();
    dgram.membershipError = () => Object.assign(new Error('addMembership ENODEV'), { code: 'ENODEV' });
    // 窗口给 60 s：结果必须立即返回，否则本用例超时
    const result = await rig.core.wireless.discover({ timeoutMs: 60_000 });
    expect(result).toEqual({ services: [], unavailable: true, scannedMs: 0 });
    expect(dgram.sockets).toHaveLength(1);
    expect(dgram.sockets[0]!.sent).toHaveLength(0);
    expect(dgram.sockets[0]!.closed).toBe(true);
    expect(rig.logs.some((l) => l.includes('组播加入失败') && l.includes('ENODEV'))).toBe(true);
  });

  it('回退到随机端口后组播加入失败 → unavailable: true，两个套接字都已关闭，不发查询', async () => {
    const { rig, dgram } = discoverRig();
    dgram.bindErrors.set(MDNS.port, Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }));
    dgram.membershipError = () => new Error('no multicast interface');
    const result = await rig.core.wireless.discover({ timeoutMs: 60_000 });
    expect(result).toEqual({ services: [], unavailable: true, scannedMs: 0 });
    expect(dgram.sockets).toHaveLength(2);
    expect(dgram.sockets.every((s) => s.closed && s.sent.length === 0)).toBe(true);
  });

  it('setMulticastTTL 失败同样算组播加入失败 → unavailable: true，套接字关闭', async () => {
    const { rig, dgram } = discoverRig();
    dgram.ttlError = Object.assign(new Error('setMulticastTTL EINVAL'), { code: 'EINVAL' });
    const result = await rig.core.wireless.discover({ timeoutMs: 60_000 });
    expect(result).toEqual({ services: [], unavailable: true, scannedMs: 0 });
    expect(dgram.sockets).toHaveLength(1);
    expect(dgram.sockets[0]!.closed).toBe(true);
    expect(dgram.sockets[0]!.sent).toHaveLength(0);
    expect(rig.logs.some((l) => l.includes('组播加入失败') && l.includes('EINVAL'))).toBe(true);
  });

  it('窗口内无应答 → { services: [], unavailable: false }，scannedMs 为实际扫描时长', async () => {
    const { rig, dgram } = discoverRig();
    const promise = rig.core.wireless.discover({ timeoutMs: 60 });
    // 同步推进注入时钟 42 ms：一定发生在窗口结束之前
    for (let i = 0; i < 42; i++) rig.tick();
    const result = await promise;
    expect(result).toEqual({ services: [], unavailable: false, scannedMs: 42 });
    expect(dgram.sockets[0]!.sent).toHaveLength(2);
    expect(dgram.open).toHaveLength(0);
  });

  it('最短窗口（1 ms）不把「窗口太短」误报为不可用：没有环境失败就返回 unavailable=false', async () => {
    const { rig, dgram } = discoverRig();
    const result = await rig.core.wireless.discover({ timeoutMs: LIMITS.discoverTimeoutMinMs });
    expect(result).toMatchObject({ services: [], unavailable: false });
    expect(dgram.open).toHaveLength(0);
  });
});

describe('提问方式：绑定 5353 时组播提问，退到随机端口才请求单播应答', () => {
  /** 查询报文的 QCLASS（最后两个字节）：[0, 1] = IN（组播提问），[0x80, 1] = IN | QU（请求单播应答） */
  const qclass = (packet: Uint8Array): number[] => [packet[packet.length - 2]!, packet[packet.length - 1]!];

  it('绑定 5353：首轮 PTR 与补查都不置 QU——该端口通常被系统与其他 mDNS 监听者共享，单播应答不保证送达本套接字', async () => {
    const { rig, dgram } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 60 });
    expect(socket.binds).toEqual([{ port: MDNS.port, address: '0.0.0.0' }]);
    expect(qclass(socket.sent[0]!.msg)).toEqual([0x00, 0x01]);
    // 只回 PTR + SRV（缺 A）→ 触发对主机名的 A 补查
    socket.receive(ptrSrvResponse());
    expect(socket.sent.length).toBeGreaterThanOrEqual(2);
    expect(qclass(socket.sent[1]!.msg)).toEqual([0x00, 0x01]);
    await promise;
  });

  it('5353 被占用、退到随机端口：首轮 PTR 与补查都置 QU（旧式查询者，请求应答单播送到自己独占的端口）', async () => {
    const { rig, dgram } = discoverRig();
    dgram.bindErrors.set(MDNS.port, Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }));
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 60 });
    expect(socket.binds).toEqual([{ port: 0, address: '0.0.0.0' }]);
    expect(qclass(socket.sent[0]!.msg)).toEqual([0x80, 0x01]);
    socket.receive(ptrSrvResponse());
    expect(socket.sent.length).toBeGreaterThanOrEqual(2);
    expect(qclass(socket.sent[1]!.msg)).toEqual([0x80, 0x01]);
    await promise;
  });
});

describe('core.wireless.discover：mDNS 浏览（PRD 4.1.9）', () => {
  it('绑定 5353、加入组播组 224.0.0.251、设 TTL 255，向 224.0.0.251:5353 发送两类服务的 PTR 查询', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 60 });
    expect(MDNS).toEqual({ group: '224.0.0.251', port: 5353 });
    expect(socket.binds).toEqual([{ port: 5353, address: '0.0.0.0' }]);
    expect(socket.memberships).toEqual([{ group: '224.0.0.251', multicastInterface: null }]);
    expect(socket.ttl).toBe(MDNS_TTL);
    expect(socket.sent.map((d) => [d.address, d.port, d.ttl])).toEqual([
      ['224.0.0.251', 5353, 255],
      ['224.0.0.251', 5353, 255],
    ]);
    expect(socket.sent.map((d) => queryName(d.msg))).toEqual([
      ['_adb-tls-pairing', '_tcp', 'local'],
      ['_adb-tls-connect', '_tcp', 'local'],
    ]);
    expect(socket.sent.map((d) => queryType(d.msg))).toEqual([12, 12]);
    // 发出的是查询（QR=0），不是应答
    expect(socket.sent.every((d) => !parseMdnsMessage(d.msg).isResponse)).toBe(true);
    await promise;
  });

  it('契约形态的套接字（只有契约列出的成员）可直接注入：核心只用契约列出的成员，不监听别的事件', async () => {
    const socket = new ContractSocket();
    const rig = makeRig({ dgram: { createSocket: () => socket } });
    const promise = rig.core.wireless.discover({ services: ['connect'], timeoutMs: 40 });
    const connectQuery = encodeMdnsQuery('_adb-tls-connect._tcp.local', MDNS_RECORD_TYPES.PTR).length;
    // 核心对套接字的全部调用：不多不少，顺序固定（网卡由套接字实现决定——核心不传网卡、不调 setMulticastInterface；
    // 也没有 on("error") / on("listening") 之类的额外事件）
    expect(socket.calls).toEqual([
      'on message',
      'bind 5353 0.0.0.0',
      'addMembership 224.0.0.251',
      'setMulticastTTL 255',
      `send ${connectQuery}B → 224.0.0.251:5353`,
    ]);
    socket.deliver(deviceResponse());
    expect(await promise).toEqual({ services: [SERVICE], unavailable: false, scannedMs: 0 });
    expect(socket.calls).toEqual([
      'on message',
      'bind 5353 0.0.0.0',
      'addMembership 224.0.0.251',
      'setMulticastTTL 255',
      `send ${connectQuery}B → 224.0.0.251:5353`,
      'close',
    ]);
    expect(rig.events).toHaveLength(0);
    expect(rig.fake.calls).toHaveLength(0);
  });

  it('应答含 PTR + SRV + A（名字压缩）→ 服务条目：name 不含服务后缀，host 取 A 记录，port 取 SRV', async () => {
    const { rig, dgram } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 60 });
    socket.receive(deviceResponse());
    expect(await promise).toEqual({ services: [SERVICE], unavailable: false, scannedMs: 0 });
    expect(dgram.open).toHaveLength(0);
    // 只读能力：不产生活动事件、不调用 adb
    expect(rig.events).toHaveLength(0);
    expect(rig.fake.calls).toHaveLength(0);
  });

  it('两类服务都发现：按发现顺序返回，配对服务与连接服务互不混淆', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 60 });
    socket.receive(deviceResponse({ instance: 'adb-aaaa-1111', port: 37000 }));
    socket.receive(pairingResponse('adb-aaaa-2222', 39001));
    const result = await promise;
    expect(result.services).toEqual([
      { name: 'adb-aaaa-1111', serviceType: 'connect', host: DEVICE_IP, port: 37000 },
      { name: 'adb-aaaa-2222', serviceType: 'pairing', host: DEVICE_IP, port: 39001 },
    ]);
    expect(result.unavailable).toBe(false);
  });

  it('只请求一类：只发对应的 PTR 查询，另一类的应答被忽略', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['pairing'], timeoutMs: 60 });
    expect(socket.sent.map((d) => queryName(d.msg))).toEqual([['_adb-tls-pairing', '_tcp', 'local']]);
    socket.receive(deviceResponse());
    socket.receive(pairingResponse());
    expect((await promise).services).toEqual([
      { name: 'adb-1a2b-aaaa', serviceType: 'pairing', host: DEVICE_IP, port: 39001 },
    ]);
  });

  it('去重：同一 (serviceType, name) 多次应答只保留一条（名字不区分大小写），端口取最近一次 SRV', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 60 });
    socket.receive(deviceResponse({ instance: 'adb-aaaa-1111', port: 37000 }));
    socket.receive(deviceResponse({ instance: 'adb-aaaa-1111', port: 37001 }), { address: '192.168.1.99' });
    socket.receive(deviceResponse({ instance: 'ADB-AAAA-1111', port: 37002 }));
    socket.receive(deviceResponse({ instance: 'adb-bbbb-2222', port: 38000 }));
    const result = await promise;
    expect(result.services).toEqual([
      { name: 'adb-aaaa-1111', serviceType: 'connect', host: DEVICE_IP, port: 37002 },
      { name: 'adb-bbbb-2222', serviceType: 'connect', host: DEVICE_IP, port: 38000 },
    ]);
  });

  it('两个来源身份（client / mcp）行为一致：发现结果与来源无关', async () => {
    for (const source of ['client', 'mcp'] as const) {
      const { rig } = discoverRig({ source });
      const { promise, socket } = await started(rig, { timeoutMs: 60 });
      socket.receive(deviceResponse());
      expect((await promise).services).toEqual([SERVICE]);
      expect(rig.events).toHaveLength(0);
    }
  });
});

describe('缺记录时的补查（契约 §4.4.2 实现要点）', () => {
  it('缺 A 记录：host 取应答报文源地址，并对 SRV 目标主机名补发一次 A 查询', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
    socket.receive(ptrSrvResponse(), { address: '10.0.0.9' });
    // 补查：一条发给组播端点的 A 查询，目标 = SRV 的目标主机名
    expect(socket.sent).toHaveLength(2);
    expect(queryName(socket.sent[1]!.msg)).toEqual(['Pixel-8', 'local']);
    expect(queryType(socket.sent[1]!.msg)).toBe(1);
    expect([socket.sent[1]!.address, socket.sent[1]!.port]).toEqual(['224.0.0.251', 5353]);
    // 同一应答再来一次仍然缺 A：每个名字只补一次
    socket.receive(ptrSrvResponse(), { address: '10.0.0.9' });
    expect(socket.sent).toHaveLength(2);
    const result = await promise;
    expect(result.services).toEqual([{ name: 'adb-1a2b-3c4d', serviceType: 'connect', host: '10.0.0.9', port: 37_123 }]);
    expect(result.unavailable).toBe(false);
  });

  it('补查的 A 应答到达后，host 改取 A 记录', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
    socket.receive(ptrSrvResponse(), { address: '10.0.0.9' });
    socket.receive(addressResponse(DEVICE_IP), { address: '10.0.0.9' });
    expect((await promise).services).toEqual([SERVICE]);
  });

  it('主机名有多个 A 记录：优先与应答源地址相同者，否则取最早收到的', async () => {
    const cases: Array<{ source: string; host: string }> = [
      { source: DEVICE_IP, host: DEVICE_IP },
      { source: OTHER_IP, host: OTHER_IP },
      { source: '10.0.0.9', host: OTHER_IP },
    ];
    for (const testCase of cases) {
      const { rig, dgram } = discoverRig();
      const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
      const additionals: FixtureRecord[] = [
        { kind: 'SRV', name: INSTANCE, port: 37_123, target: HOST_NAME },
        { kind: 'A', name: HOST_NAME, address: OTHER_IP },
        { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
      ];
      socket.receive(buildMessage({ compress: true, answers: [{ kind: 'PTR', name: CONNECT_NAME, target: INSTANCE }], additionals }), {
        address: testCase.source,
      });
      const result = await promise;
      expect(result.services, testCase.source).toEqual([
        { name: 'adb-1a2b-3c4d', serviceType: 'connect', host: testCase.host, port: 37_123 },
      ]);
      // 应答自带 A 记录：不需要补查
      expect(socket.sent, testCase.source).toHaveLength(1);
      expect(dgram.open).toHaveLength(0);
    }
  });

  it('只有 PTR 没有 SRV：对实例名补查一次 SRV；SRV 应答到达后条目完成', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 120 });
    socket.receive(buildMessage({ answers: [{ kind: 'PTR', name: CONNECT_NAME, target: INSTANCE }] }));
    expect(socket.sent).toHaveLength(2);
    expect(queryName(socket.sent[1]!.msg)).toEqual(INSTANCE);
    expect(queryType(socket.sent[1]!.msg)).toBe(33);
    socket.receive(
      buildMessage({
        answers: [{ kind: 'SRV', name: INSTANCE, port: 37500, target: HOST_NAME }],
        additionals: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }],
      }),
    );
    expect((await promise).services).toEqual([{ name: 'adb-1a2b-3c4d', serviceType: 'connect', host: DEVICE_IP, port: 37500 }]);
  });

  it('SRV 先于 PTR 到达：没有 PTR 就没有可补查的条目，PTR 到达时条目随即完成', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 120 });
    socket.receive(
      buildMessage({
        answers: [{ kind: 'SRV', name: INSTANCE, port: 37_123, target: HOST_NAME }],
        additionals: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }],
      }),
    );
    expect(socket.sent).toHaveLength(1);
    socket.receive(buildMessage({ answers: [{ kind: 'PTR', name: CONNECT_NAME, target: INSTANCE }] }));
    expect((await promise).services).toEqual([SERVICE]);
  });

  it('应答源地址是 IPv4 映射的 IPv6 形式（::ffff:a.b.c.d）时归一为 IPv4', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
    socket.receive(ptrSrvResponse(), { address: '::ffff:10.0.0.9' });
    expect((await promise).services).toEqual([{ name: 'adb-1a2b-3c4d', serviceType: 'connect', host: '10.0.0.9', port: 37_123 }]);
  });

  it('设备下线的「再见」通告（TTL 0）在窗口内到达：该服务退出结果集', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 120 });
    socket.receive(deviceResponse());
    socket.receive(deviceResponse({ ttl: 0 }));
    expect((await promise).services).toEqual([]);
  });
});

describe('不可回编码的名字（非法 UTF-8）不拖累同一报文里的合法记录', () => {
  const GOOD = ['adb-good-0001', ...CONNECT_NAME];
  const OTHER = ['adb-good-0002', ...CONNECT_NAME];
  const badPtr: FixtureRecord = { kind: 'PTR', name: CONNECT_NAME, target: [ILL_FORMED, ...CONNECT_NAME] };
  const goodSrv = (port = 37555): Uint8Array =>
    buildMessage({
      answers: [{ kind: 'SRV', name: GOOD, port, target: HOST_NAME }],
      additionals: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }],
    });

  it('两条 PTR 应答（实例名一非法一合法）都没有 SRV：合法实例的 SRV 补查照常发出且只发一次，最终被发现', async () => {
    const goodPtr: FixtureRecord = { kind: 'PTR', name: CONNECT_NAME, target: GOOD };
    const orders: Array<[string, FixtureRecord[]]> = [
      ['非法在前', [badPtr, goodPtr]],
      ['合法在前', [goodPtr, badPtr]],
    ];
    for (const [order, answers] of orders) {
      const { rig, dgram } = discoverRig();
      const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
      const mixed = buildMessage({ answers });
      socket.receive(mixed);
      // 非法实例名不产生补查；合法实例补查一次 SRV
      expect(socket.sent, order).toHaveLength(2);
      expect(queryName(socket.sent[1]!.msg), order).toEqual(GOOD);
      expect(queryType(socket.sent[1]!.msg), order).toBe(33);
      // 同一报文再来一次：合法实例已补查过，不重复发
      socket.receive(mixed);
      expect(socket.sent, order).toHaveLength(2);
      socket.receive(goodSrv());
      const result = await promise;
      expect(result.services, order).toEqual([{ name: 'adb-good-0001', serviceType: 'connect', host: DEVICE_IP, port: 37555 }]);
      expect(result.unavailable, order).toBe(false);
      // 不是靠「记一行然后放弃」兜住的：没有任何缺陷日志
      expect(rig.logs.filter((l) => l.includes('mdns')), order).toHaveLength(0);
      expect(dgram.open, order).toHaveLength(0);
    }
  });

  it('SRV 的目标主机名非法：该 SRV 作废，实例仍在等 SRV（补查照发），条目不会被标成完成', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
    socket.receive(
      buildMessage({
        answers: [
          { kind: 'PTR', name: CONNECT_NAME, target: GOOD },
          { kind: 'SRV', name: GOOD, port: 37555, target: [ILL_FORMED, 'local'] },
          { kind: 'A', name: [ILL_FORMED, 'local'], address: DEVICE_IP },
        ],
      }),
    );
    // SRV 被丢弃 → 实例缺 SRV → 补查一次
    expect(socket.sent).toHaveLength(2);
    expect(queryName(socket.sent[1]!.msg)).toEqual(GOOD);
    expect(queryType(socket.sent[1]!.msg)).toBe(33);
    socket.receive(goodSrv());
    expect((await promise).services).toEqual([{ name: 'adb-good-0001', serviceType: 'connect', host: DEVICE_IP, port: 37555 }]);
    expect(rig.logs.filter((l) => l.includes('mdns'))).toHaveLength(0);
  });

  it('同一报文里三条 PTR：中间一条非法，前后两条合法的补查都发出', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
    socket.receive(
      buildMessage({
        answers: [
          { kind: 'PTR', name: CONNECT_NAME, target: GOOD },
          badPtr,
          { kind: 'PTR', name: CONNECT_NAME, target: OTHER },
        ],
      }),
    );
    expect(socket.sent).toHaveLength(3);
    expect(socket.sent.slice(1).map((d) => queryName(d.msg))).toEqual([GOOD, OTHER]);
    expect(rig.logs.filter((l) => l.includes('mdns'))).toHaveLength(0);
    await promise;
  });
});

describe("mode: 'first'（二维码配对等待设备广播，契约 §2.3 O-1）", () => {
  it('首个服务到达即返回、不等窗口；scannedMs 为已扫描时长；套接字随即关闭', async () => {
    const { rig, dgram } = discoverRig();
    // 窗口给 60 s：首个服务到达后必须立即返回，否则本用例超时
    const promise = rig.core.wireless.discover({ services: ['pairing'], mode: 'first', timeoutMs: 60_000 });
    await waitFor(() => dgram.last.listening);
    for (let i = 0; i < 7; i++) rig.tick();
    dgram.last.receive(pairingResponse('adb-1a2b-aaaa', 39001));
    expect(await promise).toEqual({
      services: [{ name: 'adb-1a2b-aaaa', serviceType: 'pairing', host: DEVICE_IP, port: 39001 }],
      unavailable: false,
      scannedMs: 7,
    });
    expect(dgram.open).toHaveLength(0);
  });

  it('只算所请求类型的服务：另一类的应答不触发返回', async () => {
    const { rig, dgram } = discoverRig();
    const promise = rig.core.wireless.discover({ services: ['connect'], mode: 'first', timeoutMs: 60_000 });
    await waitFor(() => dgram.last.listening);
    dgram.last.receive(pairingResponse());
    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    dgram.last.receive(deviceResponse());
    expect((await promise).services).toEqual([SERVICE]);
  });

  it('first 模式下窗口内没有服务 → 窗口结束返回空，unavailable=false', async () => {
    const { rig, dgram } = discoverRig();
    const result = await rig.core.wireless.discover({ mode: 'first', timeoutMs: 40 });
    expect(result).toEqual({ services: [], unavailable: false, scannedMs: 0 });
    expect(dgram.open).toHaveLength(0);
  });
});

describe('取消与套接字生命周期', () => {
  it('signal 取消 → 立即以已发现的部分 resolve，套接字关闭，之后的应答不再处理', async () => {
    const { rig, dgram } = discoverRig();
    const ac = new AbortController();
    const promise = rig.core.wireless.discover({ timeoutMs: 60_000, signal: ac.signal });
    await waitFor(() => dgram.last.listening);
    dgram.last.receive(deviceResponse({ instance: 'adb-aaaa-1111', port: 37000 }));
    for (let i = 0; i < 3; i++) rig.tick();
    ac.abort();
    expect(await promise).toEqual({
      services: [{ name: 'adb-aaaa-1111', serviceType: 'connect', host: DEVICE_IP, port: 37000 }],
      unavailable: false,
      scannedMs: 3,
    });
    expect(dgram.open).toHaveLength(0);
    dgram.last.receive(deviceResponse({ instance: 'adb-late-0000' }));
    expect(dgram.open).toHaveLength(0);
  });

  it('取消时还没有应答 → 空结果（不算不可用）', async () => {
    const { rig, dgram } = discoverRig();
    const ac = new AbortController();
    const promise = rig.core.wireless.discover({ timeoutMs: 60_000, signal: ac.signal });
    await waitFor(() => dgram.last.listening);
    ac.abort();
    expect(await promise).toEqual({ services: [], unavailable: false, scannedMs: 0 });
    expect(dgram.open).toHaveLength(0);
  });

  it('调用时 signal 已取消 → 立即返回空结果，不创建套接字', async () => {
    const { rig, dgram } = discoverRig();
    const ac = new AbortController();
    ac.abort();
    const result = await rig.core.wireless.discover({ timeoutMs: 60_000, signal: ac.signal });
    expect(result).toEqual({ services: [], unavailable: false, scannedMs: 0 });
    expect(dgram.sockets).toHaveLength(0);
  });

  it('dispose：进行中的发现立即以已发现的部分结束并关闭套接字；之后再调用 → unavailable: true', async () => {
    const { rig, dgram } = discoverRig();
    const promise = rig.core.wireless.discover({ timeoutMs: 60_000 });
    await waitFor(() => dgram.last.listening);
    dgram.last.receive(deviceResponse());
    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);
    await rig.core.dispose();
    expect((await promise).services).toEqual([SERVICE]);
    expect(dgram.open).toHaveLength(0);
    expect(await rig.core.wireless.discover()).toEqual({ services: [], unavailable: true, scannedMs: 0 });
    expect(dgram.sockets).toHaveLength(1);
  });

  it('窗口 / first / 取消 / 不可用四条路径结束后都不留未关闭的套接字', async () => {
    const { rig, dgram } = discoverRig();
    await rig.core.wireless.discover({ timeoutMs: 20 });
    expect(dgram.open).toHaveLength(0);

    const ac = new AbortController();
    const cancelling = rig.core.wireless.discover({ timeoutMs: 60_000, signal: ac.signal });
    await waitFor(() => dgram.last.listening);
    ac.abort();
    await cancelling;
    expect(dgram.open).toHaveLength(0);

    const first = rig.core.wireless.discover({ mode: 'first', timeoutMs: 60_000 });
    await waitFor(() => dgram.last.listening);
    dgram.last.receive(deviceResponse());
    await first;
    expect(dgram.open).toHaveLength(0);

    dgram.createError = new Error('EACCES');
    expect((await rig.core.wireless.discover()).unavailable).toBe(true);
    expect(dgram.sockets.every((s) => s.closed)).toBe(true);
  });
});

describe('健壮性：套接字上的异常输入不影响进程与结果', () => {
  it('畸形 / 截断报文经套接字到达：不抛出、不记缺陷日志，也不影响其后的合法应答', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 200 });
    const valid = deviceResponse({ instance: 'adb-aaaa-1111' });
    for (let length = 0; length < valid.length; length++) socket.receive(valid.subarray(0, length));
    for (let seed = 1; seed <= 50; seed++) socket.receive(pseudoRandomBytes(12 + (seed % 120), seed));
    socket.receive(new Uint8Array(0));
    socket.receive(valid);
    const result = await promise;
    expect(result.services).toEqual([{ name: 'adb-aaaa-1111', serviceType: 'connect', host: DEVICE_IP, port: 37_123 }]);
    expect(result.unavailable).toBe(false);
    expect(rig.logs.filter((l) => l.includes('mdns 应答处理失败'))).toHaveLength(0);
  });

  it('查询报文（QR=0：本机回环的自身查询、他机查询里携带的 known-answer）被忽略', async () => {
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 60 });
    socket.receive(socket.sent[0]!.msg);
    socket.receive(buildMessage({ response: false, answers: [{ kind: 'PTR', name: CONNECT_NAME, target: INSTANCE }] }));
    expect((await promise).services).toEqual([]);
  });

  it('send 抛出（查询发不出去）被吞掉：不抛出、不使发现失败、只记一行，窗口照常走完', async () => {
    const { rig, dgram } = discoverRig();
    dgram.sendError = Object.assign(new Error('send ENETUNREACH'), { code: 'ENETUNREACH' });
    const promise = rig.core.wireless.discover({ services: ['connect'], timeoutMs: 40 });
    const socket = dgram.last;
    // 首轮查询发送即抛出：没有任何一条发出；套接字仍然开着，窗口照常计时
    expect(socket.sent).toHaveLength(0);
    expect(socket.closed).toBe(false);
    // 已到达的应答照常处理；它触发的补查同样发不出去，但不影响已到的记录
    socket.receive(ptrSrvResponse());
    expect(socket.sent).toHaveLength(0);
    const result = await promise;
    expect(result).toEqual({ services: [SERVICE], unavailable: false, scannedMs: 0 });
    const failures = rig.logs.filter((l) => l.includes('mdns 查询发送失败'));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('ENETUNREACH');
    expect(dgram.open).toHaveLength(0);
  });

  it('P-06：注入套接字工厂时，核心不触碰 node:dgram，也不枚举真实网卡', async () => {
    vi.mocked(nodeDgram.createSocket).mockClear();
    vi.mocked(networkInterfaces).mockClear();
    const { rig } = discoverRig();
    const { promise, socket } = await started(rig, { timeoutMs: 40 });
    socket.receive(deviceResponse());
    await promise;
    expect(nodeDgram.createSocket).not.toHaveBeenCalled();
    expect(networkInterfaces).not.toHaveBeenCalled();
  });
});

describe('查询重发（RFC 6762 §5.2：窗口内无应答时按递增间隔重发）', () => {
  it('首轮之后按 mdnsRequeryMs 起倍增、封顶 mdnsRequeryMaxMs 的间隔重发 PTR 查询；结束后停止', async () => {
    const { rig, dgram } = discoverRig({ timeouts: { mdnsRequeryMs: 5, mdnsRequeryMaxMs: 40 } });
    const promise = rig.core.wireless.discover({ services: ['connect'], timeoutMs: 260 });
    await waitFor(() => dgram.last.sent.length >= 2);
    await promise;
    const total = dgram.last.sent.length;
    // 5 → 10 → 20 → 40 → 40 …：260 ms 内连同首轮约 9 轮（Windows 时钟节拍约 15.6 ms，放宽到 3–14）
    expect(total).toBeGreaterThanOrEqual(3);
    expect(total).toBeLessThanOrEqual(14);
    expect(dgram.last.sent.every((d) => queryType(d.msg) === 12 && queryName(d.msg)[0] === '_adb-tls-connect')).toBe(true);
    await new Promise((r) => setTimeout(r, 90));
    expect(dgram.last.sent.length).toBe(total);
    expect(dgram.open).toHaveLength(0);
  });

  it('重发让「窗口中途才开始广播」的设备也能在随机端口（legacy）下被发现', async () => {
    const { rig, dgram } = discoverRig({ timeouts: { mdnsRequeryMs: 5, mdnsRequeryMaxMs: 5 } });
    dgram.bindErrors.set(MDNS.port, Object.assign(new Error('bind EADDRINUSE'), { code: 'EADDRINUSE' }));
    const promise = rig.core.wireless.discover({ services: ['connect'], timeoutMs: 60_000, mode: 'first' });
    await waitFor(() => dgram.last.listening);
    const initial = dgram.last.sent.length;
    // 设备稍后才开始广播：核心无从得知，只能靠重发查询去问
    await waitFor(() => dgram.last.sent.length >= initial + 2);
    dgram.last.receive(deviceResponse());
    expect((await promise).services).toEqual([SERVICE]);
  });
});

describe('createServiceCollector：服务条目汇总（纯逻辑）', () => {
  const parse = (packet: Uint8Array): MdnsMessage => parseMdnsMessage(packet);

  it('未请求的服务类型不登记', () => {
    const collector = createServiceCollector(['connect']);
    collector.absorb(parse(pairingResponse()), DEVICE_IP);
    expect(collector.services()).toEqual([]);
    expect(collector.size()).toBe(0);
    const onlyPairing = createServiceCollector(['pairing']);
    onlyPairing.absorb(parse(deviceResponse()), DEVICE_IP);
    expect(onlyPairing.services()).toEqual([]);
  });

  it('只有 PTR + SRV 齐全才算完成；缺 A 时 host 取应答源地址，并报告需要补查 A', () => {
    const collector = createServiceCollector(['connect']);
    const afterPtr = collector.absorb(parse(buildMessage({ answers: [{ kind: 'PTR', name: CONNECT_NAME, target: INSTANCE }] })), DEVICE_IP);
    expect(collector.services()).toEqual([]);
    expect(afterPtr).toEqual({ needSrv: [INSTANCE], needA: [] });
    const afterSrv = collector.absorb(parse(ptrSrvResponse()), DEVICE_IP);
    expect(collector.services()).toEqual([{ ...SERVICE, host: DEVICE_IP }]);
    expect(afterSrv).toEqual({ needSrv: [], needA: [HOST_NAME] });
    const afterA = collector.absorb(parse(addressResponse(OTHER_IP)), DEVICE_IP);
    expect(collector.services()).toEqual([{ ...SERVICE, host: OTHER_IP }]);
    expect(afterA).toEqual({ needSrv: [], needA: [] });
  });

  it('没有源地址的应答不产出条目（host 无从确定）；源地址随携带 PTR / SRV 的应答补齐', () => {
    const collector = createServiceCollector(['connect']);
    collector.absorb(parse(deviceResponse()), '');
    expect(collector.size()).toBe(0);
    expect(collector.services()).toEqual([]);
    collector.absorb(parse(addressResponse()), DEVICE_IP);
    expect(collector.services()).toEqual([]);
    collector.absorb(parse(ptrSrvResponse()), DEVICE_IP);
    expect(collector.services()).toEqual([SERVICE]);
  });

  it('端口为 0 的 SRV 不算有效记录', () => {
    const collector = createServiceCollector(['connect']);
    collector.absorb(parse(ptrSrvResponse(INSTANCE, 0)), DEVICE_IP);
    expect(collector.services()).toEqual([]);
  });

  it('返回的条目是副本：改动结果不影响汇总器', () => {
    const collector = createServiceCollector(['connect']);
    collector.absorb(parse(deviceResponse()), DEVICE_IP);
    const first = collector.services();
    first[0]!.port = 1;
    first.length = 0;
    expect(collector.services()).toEqual([SERVICE]);
  });

  it('TTL 0 的「再见」通告撤回对应记录：A 撤地址（host 回落源地址）、SRV 清端口（条目未完成）、PTR 撤条目', () => {
    const collector = createServiceCollector(['connect']);
    collector.absorb(parse(deviceResponse()), '10.0.0.9');
    expect(collector.services()).toEqual([{ ...SERVICE, host: DEVICE_IP }]);
    collector.absorb(parse(buildMessage({ ttl: 0, answers: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }] })), '10.0.0.9');
    expect(collector.services()).toEqual([{ ...SERVICE, host: '10.0.0.9' }]);
    collector.absorb(parse(buildMessage({ ttl: 0, answers: [{ kind: 'SRV', name: INSTANCE, port: 37_123, target: HOST_NAME }] })), '10.0.0.9');
    expect(collector.services()).toEqual([]);
    // 设备重新广播：条目恢复
    collector.absorb(parse(deviceResponse()), '10.0.0.9');
    expect(collector.services()).toEqual([SERVICE]);
    collector.absorb(parse(buildMessage({ ttl: 0, answers: [{ kind: 'PTR', name: CONNECT_NAME, target: INSTANCE }] })), '10.0.0.9');
    expect(collector.services()).toEqual([]);
    expect(collector.size()).toBe(0);
  });

  it('防御上限：唯一名字的洪泛应答不会让结果集与补查清单无限增长', () => {
    const full = createServiceCollector(['connect']);
    for (let i = 0; i < 1_000; i++) {
      const pending = full.absorb(parse(deviceResponse({ instance: `adb-flood-${i}`, port: 30_000 + i })), DEVICE_IP);
      expect(pending.needSrv.length + pending.needA.length).toBeLessThanOrEqual(LIMITS.mdnsMaxNames);
    }
    expect(full.services()).toHaveLength(LIMITS.mdnsMaxNames);
    expect(full.services()[0]).toEqual({ name: 'adb-flood-0', serviceType: 'connect', host: DEVICE_IP, port: 30_000 });
    // 上限之前到达的条目不受之后洪泛的影响
    expect(full.services()[255]).toMatchObject({ name: 'adb-flood-255', port: 30_255 });

    const ptrOnly = createServiceCollector(['connect']);
    let pending = { needSrv: [] as string[][], needA: [] as string[][] };
    for (let i = 0; i < 1_000; i++) {
      pending = ptrOnly.absorb(parse(buildMessage({ answers: [{ kind: 'PTR', name: CONNECT_NAME, target: [`adb-flood-${i}`, ...CONNECT_NAME] }] })), DEVICE_IP);
    }
    expect(pending.needSrv).toHaveLength(LIMITS.mdnsMaxNames);
    expect(ptrOnly.services()).toEqual([]);
  });
});
