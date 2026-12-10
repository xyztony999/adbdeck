import type { NetworkInterfaceInfo } from 'node:os';
import { networkInterfaces } from 'node:os';
import * as nodeDgram from 'node:dgram';
import { describe, expect, it, vi } from 'vitest';
import {
  createNodeDgram,
  FakeDgram,
  FakeDgramSocket,
  multicastInterfaceAddresses,
  NodeDgramSocket,
  type DgramRemoteInfo,
  type DgramSocketFactory,
  type UdpHandle,
} from '../src';

// UDP 套接字抽象（B3）：契约 §4.4.2 core.instance.create 的 dgram 注入点。
// 本文件不创建真实套接字、不枚举真实网卡（P-06）：默认工厂只检查形态，不执行 createSocket；
// 适配器 NodeDgramSocket 用假底层句柄驱动。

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
      throw new Error('P-06：测试中不得枚举真实网卡');
    }),
  };
});

const MAC = '00:00:00:00:00:00';
const GROUP = '224.0.0.251';

function info(address: string, family: 'IPv4' | 'IPv6', internal = false): NetworkInterfaceInfo {
  return family === 'IPv6'
    ? { address, netmask: '64', family, mac: MAC, internal, cidr: null, scopeid: 0 }
    : { address, netmask: '255.255.255.0', family, mac: MAC, internal, cidr: null };
}

function errno(syscall: string, code: string): Error {
  return Object.assign(new Error(`${syscall} ${code}`), { code });
}

/**
 * NodeDgramSocket 依赖的 node:dgram Socket 的替身。行为按 Node 22 的 lib/dgram.js 模拟：
 * bind 的成败与 'listening' 都在「地址查找」的回调里产生，查找同步则全部发生在 bind() 调用内（syncLookup=true，
 * 即本实现传给 node 的字面量查找）；查找异步则延后（syncLookup=false，即 node 默认的 dns.lookup）。
 * 没有 'error' 监听时 emit('error') 像 EventEmitter 一样抛出。
 */
class FakeUdpHandle implements UdpHandle {
  /** 底层句柄收到的方法调用（按发生顺序） */
  readonly calls: string[] = [];
  readonly sent: Array<{ msg: Uint8Array; offset: number; length: number; port: number; address: string; withCallback: boolean }> = [];
  /** bind 的错误（如 EADDRINUSE）；null = 成功 */
  bindError: Error | null = null;
  /** 网卡（undefined = 未指定）→ addMembership 抛出的错误；未登记 = 成功 */
  readonly membershipErrors = new Map<string | undefined, Error>();
  closed = false;
  syncLookup = true;
  private readonly listeners = new Map<string, Set<(...args: never[]) => void>>();

  bind(options: { port: number; address: string; exclusive: boolean }): void {
    this.calls.push(`bind ${options.port} ${options.address} exclusive=${options.exclusive}`);
    this.lookup(() => {
      if (this.closed) return;
      if (this.bindError) {
        this.emit('error', this.bindError);
        return;
      }
      this.emit('listening');
    });
  }

  addMembership(multicastAddress: string, multicastInterface?: string): void {
    this.calls.push(`addMembership ${multicastAddress}${multicastInterface === undefined ? '' : ` ${multicastInterface}`}`);
    const error = this.membershipErrors.get(multicastInterface);
    if (error) throw error;
  }

  setMulticastTTL(ttl: number): void {
    this.calls.push(`setMulticastTTL ${ttl}`);
  }

  setMulticastInterface(multicastInterface: string): void {
    this.calls.push(`setMulticastInterface ${multicastInterface}`);
  }

  send(
    msg: Uint8Array,
    offset: number,
    length: number,
    port: number,
    address: string,
    callback: (error: Error | null) => void,
  ): void {
    this.calls.push(`send ${length}B → ${address}:${port}`);
    this.sent.push({ msg, offset, length, port, address, withCallback: typeof callback === 'function' });
  }

  on(event: string, listener: (...args: never[]) => void): this {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
    return this;
  }

  close(): void {
    this.calls.push('close');
    this.closed = true;
  }

  emit(event: string, ...args: unknown[]): void {
    const listeners = this.listeners.get(event);
    if (!listeners || listeners.size === 0) {
      if (event === 'error') throw args[0] instanceof Error ? args[0] : new Error(String(args[0]));
      return;
    }
    for (const listener of [...listeners]) (listener as (...payload: unknown[]) => void)(...args);
  }

  private lookup(callback: () => void): void {
    if (this.syncLookup) callback();
    else queueMicrotask(callback);
  }
}

const QUERY = Uint8Array.of(0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 4, 0x5f, 0x74, 0x63, 0x70, 0);

describe('UDP 套接字抽象（契约 §4.4.2 dgram 注入点）', () => {
  it('multicastInterfaceAddresses：只取非回环 IPv4 地址，按出现顺序去重', () => {
    expect(
      multicastInterfaceAddresses({
        'Loopback Pseudo-Interface 1': [info('127.0.0.1', 'IPv4', true), info('::1', 'IPv6', true)],
        eth0: [info('192.168.1.10', 'IPv4'), info('fe80::1', 'IPv6')],
        eth1: [info('10.0.0.3', 'IPv4')],
        'vEthernet (WSL)': [info('172.20.0.1', 'IPv4'), info('192.168.1.10', 'IPv4')],
        empty: [],
      }),
    ).toEqual(['192.168.1.10', '10.0.0.3', '172.20.0.1']);
    expect(multicastInterfaceAddresses({})).toEqual([]);
    expect(multicastInterfaceAddresses({ lo: undefined })).toEqual([]);
  });

  it('注入点与契约同形：默认工厂只有 createSocket 一个成员（真实套接字不在测试中创建，P-06）', () => {
    const factory = createNodeDgram();
    expect(Object.keys(factory).sort()).toEqual(['createSocket']);
    expect(nodeDgram.createSocket).not.toHaveBeenCalled();
  });

  it('默认工厂以地址复用创建套接字：5353 是 mDNS 的共享端口，不带复用在 Windows 上永远绑定失败（底层 createSocket 用替身，不建真实套接字）', () => {
    const createSocket = vi.mocked(nodeDgram.createSocket);
    createSocket.mockReturnValueOnce(new FakeUdpHandle() as never);
    try {
      createNodeDgram().createSocket().close();
      expect(createSocket).toHaveBeenCalledWith(expect.objectContaining({ type: 'udp4', reuseAddr: true }));
    } finally {
      // 清掉本次的调用记录：本文件其余用例断言 createSocket 从未被调用（P-06 守卫）
      createSocket.mockClear();
    }
  });

  it('契约形态的工厂与套接字在类型上即满足注入点（tsc 在本文件上校验）', () => {
    const contractShaped: DgramSocketFactory = { createSocket: () => new FakeDgramSocket(new FakeDgram()) };
    expect(typeof contractShaped.createSocket()).toBe('object');
  });
});

/** 已绑定 5353 的适配器 + 它的底层句柄替身（网卡列表由参数给出，不枚举真实网卡）；bind 的调用不记入 calls */
function bound(interfaces: string[]): { udp: FakeUdpHandle; socket: NodeDgramSocket } {
  const udp = new FakeUdpHandle();
  const socket = new NodeDgramSocket(udp, () => interfaces);
  socket.bind(5353, '0.0.0.0');
  udp.calls.length = 0;
  return { udp, socket };
}

describe('NodeDgramSocket：把 node:dgram 适配成契约的同步语义', () => {
  it('bind 成功：返回即已就绪（exclusive：不经 cluster 的共享句柄），随后的发送立即进行', () => {
    const udp = new FakeUdpHandle();
    const socket = new NodeDgramSocket(udp, () => []);
    socket.bind(5353, '0.0.0.0');
    expect(udp.calls).toEqual(['bind 5353 0.0.0.0 exclusive=true']);
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    expect(udp.sent).toHaveLength(1);
  });

  it('bind 失败（5353 被占，EADDRINUSE）：同步抛出并关闭底层句柄；错误不会泄漏成未处理的 error 事件', () => {
    const udp = new FakeUdpHandle();
    udp.bindError = errno('bind', 'EADDRINUSE');
    const socket = new NodeDgramSocket(udp, () => []);
    let caught: unknown;
    try {
      socket.bind(5353, '0.0.0.0');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBe(udp.bindError);
    expect(udp.closed).toBe(true);
    expect(udp.calls).toEqual(['bind 5353 0.0.0.0 exclusive=true', 'close']);
    // 已关闭的套接字不再可用
    expect(() => socket.bind(0, '0.0.0.0')).toThrowError(/已关闭/);
    expect(() => socket.send(QUERY, 0, QUERY.length, 5353, GROUP)).toThrowError(/已关闭/);
  });

  it('bind 之后才到达的 error 事件（单个报文发送失败 / 接收异常）被丢弃：不抛出，不影响之后的收发', () => {
    const { udp, socket } = bound([]);
    const got: DgramRemoteInfo[] = [];
    socket.on('message', (msg, rinfo) => got.push(rinfo));
    expect(() => udp.emit('error', errno('send', 'ECONNREFUSED'))).not.toThrow();
    udp.emit('message', QUERY, { address: '192.168.1.23', port: 5353 });
    expect(got).toEqual([{ address: '192.168.1.23', port: 5353 }]);
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    expect(udp.sent).toHaveLength(1);
  });

  it('addMembership(group)：在每块非回环 IPv4 网卡上加入组播组', () => {
    const { udp, socket } = bound(['192.168.1.10', '10.0.0.3']);
    socket.addMembership(GROUP);
    expect(udp.calls).toEqual([`addMembership ${GROUP} 192.168.1.10`, `addMembership ${GROUP} 10.0.0.3`]);
  });

  it('多网卡发送：每块网卡「先设网卡、紧接发送」交替进行——设完网卡立即发出去，确实从该网卡出去', () => {
    const { udp, socket } = bound(['192.168.1.10', '10.0.0.3']);
    socket.addMembership(GROUP);
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    // 若发送被延后到「最后一次设置的网卡」之后，这里会是 setInterface ×2 再 send ×2（两份都从 10.0.0.3 出去）
    expect(udp.calls.slice(2)).toEqual([
      'setMulticastInterface 192.168.1.10',
      `send ${QUERY.length}B → ${GROUP}:5353`,
      'setMulticastInterface 10.0.0.3',
      `send ${QUERY.length}B → ${GROUP}:5353`,
    ]);
  });

  it('部分网卡加入失败（ENODEV）只跳过该网卡：其余网卡照常加入与发送', () => {
    const { udp, socket } = bound(['192.168.1.10', '10.0.0.3', '172.20.0.1']);
    udp.membershipErrors.set('10.0.0.3', errno('addMembership', 'ENODEV'));
    socket.addMembership(GROUP);
    expect(udp.calls).toEqual([
      `addMembership ${GROUP} 192.168.1.10`,
      `addMembership ${GROUP} 10.0.0.3`,
      `addMembership ${GROUP} 172.20.0.1`,
    ]);
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    // 发送只走加入成功的网卡
    expect(udp.calls.slice(3)).toEqual([
      'setMulticastInterface 192.168.1.10',
      `send ${QUERY.length}B → ${GROUP}:5353`,
      'setMulticastInterface 172.20.0.1',
      `send ${QUERY.length}B → ${GROUP}:5353`,
    ]);
  });

  it('发送带回调：node 把发送失败交给回调，而不是变成 error 事件', () => {
    const { udp, socket } = bound(['192.168.1.10']);
    socket.addMembership(GROUP);
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    expect(udp.sent).toHaveLength(1);
    expect(udp.sent[0]).toMatchObject({ port: 5353, address: GROUP, offset: 0, length: QUERY.length, withCallback: true });
  });

  it('setMulticastInterface(网卡) 之后的发送只走该网卡；TTL 原样设置', () => {
    const { udp, socket } = bound([]);
    socket.setMulticastInterface('10.0.0.3');
    socket.setMulticastTTL(255);
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    // 每次发送前都会重设网卡（不依赖缓存的「当前网卡」）：设置与发送成对出现
    expect(udp.calls).toEqual([
      'setMulticastInterface 10.0.0.3',
      'setMulticastTTL 255',
      'setMulticastInterface 10.0.0.3',
      `send ${QUERY.length}B → ${GROUP}:5353`,
    ]);
    expect(udp.sent).toHaveLength(1);
  });

  it('没有可用的网卡地址 → 退回系统默认组播网卡：不指定网卡加入，按系统默认路由发送', () => {
    const { udp, socket } = bound([]);
    socket.addMembership(GROUP);
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    expect(udp.calls).toEqual([`addMembership ${GROUP}`, `send ${QUERY.length}B → ${GROUP}:5353`]);
  });

  it('逐网卡全部失败后退回默认网卡；默认网卡也失败 → 抛出，套接字仍可关闭（不留句柄）', () => {
    const { udp, socket } = bound(['10.0.0.3']);
    udp.membershipErrors.set('10.0.0.3', errno('addMembership', 'ENODEV'));
    udp.membershipErrors.set(undefined, errno('addMembership', 'EADDRNOTAVAIL'));
    expect(() => socket.addMembership(GROUP)).toThrowError('EADDRNOTAVAIL');
    expect(udp.calls).toEqual([`addMembership ${GROUP} 10.0.0.3`, `addMembership ${GROUP}`]);
    socket.close();
    expect(udp.calls.at(-1)).toBe('close');
    expect(udp.closed).toBe(true);
  });

  it('指定网卡的 addMembership(group, 网卡)：失败即抛出（node:dgram 语义），成功后发送走该网卡', () => {
    const { udp, socket } = bound(['192.168.1.10']);
    udp.membershipErrors.set('10.0.0.3', errno('addMembership', 'ENODEV'));
    expect(() => socket.addMembership(GROUP, '10.0.0.3')).toThrowError('ENODEV');
    socket.addMembership(GROUP, '192.168.1.10');
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    expect(udp.calls).toEqual([
      `addMembership ${GROUP} 10.0.0.3`,
      `addMembership ${GROUP} 192.168.1.10`,
      'setMulticastInterface 192.168.1.10',
      `send ${QUERY.length}B → ${GROUP}:5353`,
    ]);
  });
});

describe('NodeDgramSocket：地址查找不是同步时的兜底（node 行为有变时不丢查询）', () => {
  it('listening 尚未到达时的 send 先入队，listening 到达后按原样发出', async () => {
    const udp = new FakeUdpHandle();
    udp.syncLookup = false;
    const socket = new NodeDgramSocket(udp, () => []);
    socket.bind(5353, '0.0.0.0');
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    expect(udp.sent).toHaveLength(0);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(udp.sent).toHaveLength(1);
    expect(udp.sent[0]).toMatchObject({ address: GROUP, port: 5353, length: QUERY.length });
  });

  it('close：关闭底层句柄、清空待发与回调；之后到达的报文不再转交', async () => {
    const udp = new FakeUdpHandle();
    udp.syncLookup = false;
    const socket = new NodeDgramSocket(udp, () => []);
    const got: number[] = [];
    socket.on('message', (msg) => got.push(msg.length));
    socket.bind(5353, '0.0.0.0');
    socket.send(QUERY, 0, QUERY.length, 5353, GROUP);
    socket.close();
    socket.close();
    expect(udp.calls.filter((c) => c === 'close')).toHaveLength(1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(udp.sent).toHaveLength(0);
    expect(got).toEqual([]);
  });
});

describe('FakeDgram（测试夹具自身的语义）', () => {
  it('bind 成功 → 同步就绪；bind 失败 → 同步抛出，端口取自 bindErrors', () => {
    const dgram = new FakeDgram();
    dgram.bindErrors.set(5353, errno('bind', 'EADDRINUSE'));
    const socket = dgram.createSocket() as FakeDgramSocket;
    expect(() => socket.bind(5353, '0.0.0.0')).toThrowError('EADDRINUSE');
    expect(socket.listening).toBe(false);
    socket.bind(0, '0.0.0.0');
    expect(socket.listening).toBe(true);
    expect(socket.binds).toEqual([
      { port: 5353, address: '0.0.0.0' },
      { port: 0, address: '0.0.0.0' },
    ]);
  });

  it('记录组播加入、TTL、网卡与发送；receive 以 Buffer 投递并带来源地址', () => {
    const dgram = new FakeDgram();
    dgram.membershipError = (iface) => (iface === '10.0.0.3' ? new Error('ENODEV') : null);
    dgram.createSocket();
    const socket = dgram.last;
    socket.setMulticastTTL(255);
    socket.addMembership('224.0.0.251', '192.168.1.10');
    expect(() => socket.addMembership('224.0.0.251', '10.0.0.3')).toThrowError('ENODEV');
    socket.setMulticastInterface('192.168.1.10');
    socket.send(Uint8Array.of(9, 1, 2, 3), 1, 2, 5353, '224.0.0.251');
    expect(socket.memberships).toEqual([{ group: '224.0.0.251', multicastInterface: '192.168.1.10' }]);
    expect(socket.failedMemberships).toEqual(['10.0.0.3']);
    expect(socket.sent).toEqual([{ msg: Uint8Array.of(1, 2), port: 5353, address: '224.0.0.251', ttl: 255, multicastInterface: '192.168.1.10' }]);

    const got: Array<[Uint8Array, { address: string; port: number }]> = [];
    socket.on('message', (msg, rinfo) => got.push([msg, rinfo]));
    socket.receive(Uint8Array.of(1, 2));
    expect(got).toHaveLength(1);
    expect(Array.from(got[0]![0])).toEqual([1, 2]);
    expect(got[0]![0]).toBeInstanceOf(Buffer);
    expect(got[0]![1]).toEqual({ address: '192.168.1.23', port: 5353 });
    expect(dgram.open).toEqual([socket]);
  });

  it('createSocket 失败可脚本化；未创建套接字时 last 报错', () => {
    const dgram = new FakeDgram();
    expect(() => dgram.last).toThrowError(/尚未创建套接字/);
    dgram.createError = new Error('EMFILE');
    expect(() => dgram.createSocket()).toThrowError('EMFILE');
    expect(dgram.sockets).toHaveLength(0);
  });

  it('P-06：本文件的任何路径都不触碰 node:dgram 与真实网卡', () => {
    expect(nodeDgram.createSocket).not.toHaveBeenCalled();
    expect(networkInterfaces).not.toHaveBeenCalled();
  });
});
