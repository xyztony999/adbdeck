// UDP 套接字抽象（B3 / 契约 §4.4.2 core.instance.create 的 dgram 注入点）。
//
// 注入点与契约同形，不多要任何成员：
//   dgram = { createSocket(): DgramSocketLike }
//   DgramSocketLike = { bind, addMembership, setMulticastTTL, setMulticastInterface, send, on('message', (buf, rinfo)), close }
// 核心只使用契约列出的这些成员、按「同步语义」驱动（见接口注释；实际只调用其中 6 个，不调 setMulticastInterface——
// 网卡由套接字实现决定）。成员名沿用 node:dgram，但 node:dgram 的异步细节不在核心里处理，全部收在默认实现的适配器
// NodeDgramSocket 里。
// 真实 UDP 套接字只在本模块出现（ADR-016，零运行时依赖）；测试注入契约形态的 FakeDgram，
// 不触碰真实套接字、不枚举真实网卡（P-06 / MC-03）。

import { createSocket as nodeCreateSocket, type SocketOptions } from 'node:dgram';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

/** node:dgram 的地址查找函数（SocketOptions.lookup） */
type Lookup = NonNullable<SocketOptions['lookup']>;

/** 应答报文的来源地址（node:dgram 的 rinfo 子集） */
export interface DgramRemoteInfo {
  address: string;
  port: number;
}

/**
 * 套接字（契约 §4.4.2）：成员与契约逐一同名。核心按同步语义使用——
 * - `bind(port, address)`：绑定；失败同步抛出（如端口被占用的 EADDRINUSE）。返回即已绑定，可以收发；
 * - `addMembership` / `setMulticastTTL` / `setMulticastInterface`：失败同步抛出；
 * - `send`：同步交给网络，失败同步抛出或静默；
 * - `on('message', (buf, rinfo))`：登记应答回调；`close()`：关闭。
 * 不带网卡参数的 `addMembership(group)` 由实现决定网卡（默认实现：每块非回环 IPv4 网卡，见 NodeDgramSocket）。
 */
export interface DgramSocketLike {
  bind(port: number, address: string): unknown;
  addMembership(multicastAddress: string, multicastInterface?: string): unknown;
  setMulticastTTL(ttl: number): unknown;
  setMulticastInterface(multicastInterface: string): unknown;
  send(msg: Uint8Array, offset: number, length: number, port: number, address: string): unknown;
  on(event: 'message', listener: (msg: Uint8Array, rinfo: DgramRemoteInfo) => void): unknown;
  close(): unknown;
}

/** 套接字工厂（契约 §4.4.2）：默认 Node dgram，只供 core.wireless.discover 使用；测试注入 fake（P-06） */
export interface DgramSocketFactory {
  createSocket(): DgramSocketLike;
}

/** 可用于组播的本机 IPv4 网卡地址（去掉回环与 IPv6；多网卡按出现顺序去重） */
export function multicastInterfaceAddresses(
  interfaces: Readonly<Record<string, readonly NetworkInterfaceInfo[] | undefined>>,
): string[] {
  const addresses: string[] = [];
  for (const list of Object.values(interfaces)) {
    for (const info of list ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      if (!addresses.includes(info.address)) addresses.push(info.address);
    }
  }
  return addresses;
}

// ---------------------------------------------------------------------------
// 默认实现：把 node:dgram 适配成契约的同步语义，并处理多网卡
// ---------------------------------------------------------------------------

/** NodeDgramSocket 用到的 node:dgram Socket 部分；类型上 node:dgram 的 Socket 满足它（tsc 在 createNodeDgram 处校验） */
export interface UdpHandle {
  bind(options: { port: number; address: string; exclusive: boolean }): unknown;
  addMembership(multicastAddress: string, multicastInterface?: string): unknown;
  setMulticastTTL(ttl: number): unknown;
  setMulticastInterface(multicastInterface: string): unknown;
  send(msg: Uint8Array, offset: number, length: number, port: number, address: string, callback: (error: Error | null) => void): unknown;
  on(event: 'message', listener: (msg: Uint8Array, rinfo: DgramRemoteInfo) => void): unknown;
  on(event: 'listening', listener: () => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
  close(): unknown;
}

/**
 * 默认实现使用的套接字。
 *
 * 同步语义靠「同步回调的地址查找」成立：node:dgram 的 bind 与 send 都在地址查找的回调里执行（Node 22 lib/dgram.js），
 * 默认的 dns.lookup 即使对字面量 IP 也延后到下一个 tick，工厂因此传入同步回调的 lookup——
 * - bind() 返回时结果已定：失败时 node 在 bind() 调用内发出 'error'，这里转成同步抛出并关掉套接字；
 * - setMulticastInterface(网卡) 之后紧接的 send 立即发出，确实从该网卡出去（查找异步时发送被延后，
 *   会全部走最后一次设置的网卡）。
 *
 * 多网卡：`addMembership(group)` 在每块非回环 IPv4 网卡上加入组播组（单块失败只跳过，全部失败才抛出）；
 * `send` 对每块加入成功的网卡各发一份。VPN / WSL / 虚拟网卡常把组播默认路由带偏，只靠系统默认路由不可靠。
 * 契约 §4.4.2 只写「加入组播组」，未提多网卡——逐网卡加入 / 发送是契约外补充，待契约登记。
 */
export class NodeDgramSocket implements DgramSocketLike {
  private readonly messageListeners = new Set<(msg: Uint8Array, rinfo: DgramRemoteInfo) => void>();
  /** bind() 调用内收到的 'error' */
  private bindFailure: Error | null = null;
  private binding = false;
  private listening = false;
  private closed = false;
  /** 发送时使用的网卡；'' = 系统默认路由；null = 尚未调用 addMembership / setMulticastInterface */
  private interfaces: string[] | null = null;
  /** 尚未完成绑定时的待发报文（lookup 同步时用不到；留作 node 行为有变时的兜底） */
  private pending: Array<{ msg: Uint8Array; port: number; address: string }> = [];

  constructor(
    private readonly udp: UdpHandle,
    private readonly enumerateInterfaces: () => string[] = () => multicastInterfaceAddresses(networkInterfaces()),
  ) {
    // 'error' 必须有人接住：未监听的 'error' 事件会让进程崩溃
    udp.on('error', (err) => {
      if (this.binding) this.bindFailure = err;
      // 其余 'error'（单个报文发送失败、接收异常）不影响发现：丢弃
    });
    udp.on('message', (msg, rinfo) => {
      for (const listener of Array.from(this.messageListeners)) listener(msg, rinfo);
    });
    udp.on('listening', () => {
      this.listening = true;
      this.flush();
    });
  }

  bind(port: number, address: string): void {
    this.assertOpen();
    this.bindFailure = null;
    this.binding = true;
    try {
      // exclusive：不经 cluster 的共享句柄，绑定在本进程内完成
      this.udp.bind({ port, address, exclusive: true });
    } finally {
      this.binding = false;
    }
    if (this.bindFailure) {
      const failure = this.bindFailure;
      this.bindFailure = null;
      // 绑定失败的套接字没有用处：关掉，不留句柄
      this.close();
      throw failure;
    }
  }

  addMembership(multicastAddress: string, multicastInterface?: string): void {
    this.assertOpen();
    if (multicastInterface !== undefined) {
      // 指定网卡：node:dgram 语义，失败即抛出
      this.udp.addMembership(multicastAddress, multicastInterface);
      this.interfaces = [multicastInterface];
      return;
    }
    const joined: string[] = [];
    let failure: unknown;
    for (const address of this.enumerateInterfaces()) {
      try {
        this.udp.addMembership(multicastAddress, address);
        joined.push(address);
      } catch (err) {
        // 该网卡加入失败（不支持组播 / 已失效）：不影响其余网卡
        failure = err;
      }
    }
    if (joined.length === 0) {
      // 没有可用的网卡地址（或逐网卡全部失败）：退回系统默认组播网卡
      try {
        this.udp.addMembership(multicastAddress);
        joined.push('');
      } catch (err) {
        failure = err;
      }
    }
    if (joined.length === 0) throw failure ?? new Error(`addMembership ${multicastAddress} 失败`);
    this.interfaces = joined;
  }

  setMulticastTTL(ttl: number): void {
    this.assertOpen();
    this.udp.setMulticastTTL(ttl);
  }

  setMulticastInterface(multicastInterface: string): void {
    this.assertOpen();
    this.udp.setMulticastInterface(multicastInterface);
    this.interfaces = [multicastInterface];
  }

  send(msg: Uint8Array, offset: number, length: number, port: number, address: string): void {
    this.assertOpen();
    if (!this.listening) {
      this.pending.push({ msg: Uint8Array.from(msg.subarray(offset, offset + length)), port, address });
      return;
    }
    this.transmit(msg, offset, length, port, address);
  }

  on(event: 'message', listener: (msg: Uint8Array, rinfo: DgramRemoteInfo) => void): this {
    if (event === 'message') this.messageListeners.add(listener);
    return this;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pending = [];
    this.messageListeners.clear();
    try {
      this.udp.close();
    } catch {
      // 已关闭
    }
  }

  private transmit(msg: Uint8Array, offset: number, length: number, port: number, address: string): void {
    for (const multicastInterface of this.interfaces ?? ['']) {
      try {
        if (multicastInterface) this.udp.setMulticastInterface(multicastInterface);
        // 带回调：发送失败交给回调，而不是变成 'error' 事件
        this.udp.send(msg, offset, length, port, address, () => undefined);
      } catch {
        // 单个网卡发送失败不影响其余
      }
    }
  }

  private flush(): void {
    const queued = this.pending;
    this.pending = [];
    for (const { msg, port, address } of queued) this.transmit(msg, 0, msg.length, port, address);
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('UDP 套接字已关闭');
  }
}

/** 同步回调的地址查找：核心只用字面量 IP（绑定 0.0.0.0、发往组播组），不需要 dns.lookup */
const literalLookup: Lookup = (hostname, _options, callback) => callback(null, hostname, 4);

/** 默认实现：Node dgram（udp4），经 NodeDgramSocket 适配成契约的同步语义 */
export function createNodeDgram(): DgramSocketFactory {
  return {
    createSocket: () => {
      // reuseAddr：5353 是 mDNS 的共享端口（RFC 6762 §18.1），Windows 的 DNS 客户端、浏览器等监听者都以地址复用共同占用。
      // 不带复用则绑定必然失败、只能退到随机端口，而随机端口收不到设备主动发出的组播通告
      //（如扫码后才开始广播的配对服务）。
      const udp: UdpHandle = nodeCreateSocket({ type: 'udp4', reuseAddr: true, lookup: literalLookup });
      return new NodeDgramSocket(udp);
    },
  };
}

// ---------------------------------------------------------------------------
// 测试用 fake：严格按契约形态实现，是「契约形态的套接字可以直接注入」的活样本。
// 记录 bind / 组播 / 发送，可脚本化创建失败、端口被占、组播加入失败；测试经 receive 投递应答
// ---------------------------------------------------------------------------

export interface FakeDatagram {
  msg: Uint8Array;
  port: number;
  address: string;
  /** 发送时生效的组播 TTL；未设定为 null */
  ttl: number | null;
  /** 发送时生效的组播网卡；未设定为 null */
  multicastInterface: string | null;
}

export class FakeDgramSocket implements DgramSocketLike {
  /** bind 调用（按发生顺序） */
  readonly binds: Array<{ port: number; address: string }> = [];
  /** 全部发送（按发生顺序） */
  readonly sent: FakeDatagram[] = [];
  /** 成功加入的组播组 */
  readonly memberships: Array<{ group: string; multicastInterface: string | null }> = [];
  /** 加入失败的网卡（null = 未指定网卡） */
  readonly failedMemberships: Array<string | null> = [];
  /** bind 成功 */
  listening = false;
  closed = false;
  ttl: number | null = null;
  multicastInterface: string | null = null;
  private readonly listeners = new Set<(msg: Uint8Array, rinfo: DgramRemoteInfo) => void>();

  constructor(private readonly owner: FakeDgram) {}

  bind(port: number, address: string): void {
    this.binds.push({ port, address });
    // 同步语义：绑定失败同步抛出
    const error = this.owner.bindErrors.get(port);
    if (error) throw error;
    this.listening = true;
  }

  addMembership(multicastAddress: string, multicastInterface?: string): void {
    const error = this.owner.membershipError?.(multicastInterface ?? null) ?? null;
    if (error) {
      this.failedMemberships.push(multicastInterface ?? null);
      throw error;
    }
    this.memberships.push({ group: multicastAddress, multicastInterface: multicastInterface ?? null });
  }

  setMulticastTTL(ttl: number): void {
    if (this.owner.ttlError) throw this.owner.ttlError;
    this.ttl = ttl;
  }

  setMulticastInterface(multicastInterface: string): void {
    this.multicastInterface = multicastInterface;
  }

  send(msg: Uint8Array, offset: number, length: number, port: number, address: string): void {
    if (this.owner.sendError) throw this.owner.sendError;
    this.sent.push({
      msg: Uint8Array.from(msg.subarray(offset, offset + length)),
      port,
      address,
      ttl: this.ttl,
      multicastInterface: this.multicastInterface,
    });
  }

  on(event: 'message', listener: (msg: Uint8Array, rinfo: DgramRemoteInfo) => void): this {
    if (event === 'message') this.listeners.add(listener);
    return this;
  }

  close(): void {
    this.closed = true;
  }

  /** 测试驱动：投递一条报文（默认来源 = 设备 192.168.1.23:5353）；已关闭的套接字同样投递，模拟关闭前已入队的数据 */
  receive(msg: Uint8Array, rinfo: { address?: string; port?: number } = {}): void {
    const remote = { address: rinfo.address ?? '192.168.1.23', port: rinfo.port ?? 5353 };
    for (const listener of Array.from(this.listeners)) listener(Buffer.from(msg), remote);
  }
}

export class FakeDgram implements DgramSocketFactory {
  readonly sockets: FakeDgramSocket[] = [];
  /** 模拟 createSocket 抛出（套接字创建失败） */
  createError: Error | null = null;
  /** 端口 → bind 抛出的错误（如 5353 → EADDRINUSE：端口被其他 mDNS 程序占用） */
  readonly bindErrors = new Map<number, Error>();
  /** 返回 Error 表示加入组播组失败（参数 null = 未指定网卡）；缺省一律成功 */
  membershipError: ((multicastInterface: string | null) => Error | null) | null = null;
  /** 模拟 setMulticastTTL / send 同步抛出 */
  ttlError: Error | null = null;
  sendError: Error | null = null;

  createSocket(): DgramSocketLike {
    if (this.createError) throw this.createError;
    const socket = new FakeDgramSocket(this);
    this.sockets.push(socket);
    return socket;
  }

  /** 最近创建的套接字 */
  get last(): FakeDgramSocket {
    const socket = this.sockets.at(-1);
    if (!socket) throw new Error('FakeDgram：尚未创建套接字');
    return socket;
  }

  /** 尚未关闭的套接字 */
  get open(): FakeDgramSocket[] {
    return this.sockets.filter((s) => !s.closed);
  }
}
