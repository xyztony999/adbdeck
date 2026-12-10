// core.wireless.discover —— 无线服务发现（C-02-03，契约 §4.4.2 / PRD 4.1.9 / ADR-016）。
// 在共享核心内以 UDP 组播自实现 mDNS 浏览（不调用 adb mdns）：套接字绑定 5353（被占用则随机端口）→ 加入组播组
// 224.0.0.251 → 发送 PTR 查询 → 解析应答中的 PTR / SRV / A 记录（编解码见 mdns.ts）。
// 尽力而为，永不因环境 reject（契约 1.3 D-12）：套接字创建 / 绑定 / 组播加入失败一律以 unavailable: true 返回，
// 只有参数非法才 reject（SYS_ARG_INVALID）。不产生活动事件、不改任何状态、结果不持久化；返回 / 取消即关闭套接字。
// 套接字经 ctx.dgram 注入取得（P-06）：本文件只使用契约列出的套接字成员（bind / addMembership / setMulticastTTL /
// send / on('message') / close，同步语义），不直接使用 node:dgram，也不枚举网卡——真实套接字与网卡只在 dgram.ts 处理。

import { DEFAULTS, LIMITS, MDNS, MDNS_SERVICE_NAMES } from './constants';
import { argError } from './errors';
import { assertInteger, type CoreContext } from './context';
import { describeError } from './events';
import { MDNS_SERVICE_TYPE_CODES, isCodeOf, type MdnsServiceTypeCode } from './enums';
import { MDNS_RECORD_TYPES, MDNS_TTL, encodeMdnsQuery, parseMdnsMessage, type MdnsMessage, type MdnsName } from './mdns';
import type { DgramRemoteInfo, DgramSocketLike } from './dgram';
import type { DiscoverMode, DiscoverResult, MdnsService, WirelessDiscoverOptions } from './types';

const DISCOVER_MODES: readonly DiscoverMode[] = ['window', 'first'];

export interface ValidatedDiscoverArgs {
  services: MdnsServiceTypeCode[];
  timeoutMs: number;
  mode: DiscoverMode;
  signal: AbortSignal | undefined;
}

function isAbortSignal(value: unknown): value is AbortSignal {
  if (!value || typeof value !== 'object') return false;
  const signal = value as { aborted?: unknown; addEventListener?: unknown; removeEventListener?: unknown };
  return (
    typeof signal.aborted === 'boolean' &&
    typeof signal.addEventListener === 'function' &&
    typeof signal.removeEventListener === 'function'
  );
}

/** 校验 core.wireless.discover 的参数；非法 → SYS_ARG_INVALID（details.field 指出字段） */
export function validateDiscoverArgs(options: unknown): ValidatedDiscoverArgs {
  if (options !== undefined && options !== null && typeof options !== 'object') {
    throw argError('options', 'options 须为对象');
  }
  const opts = (options ?? {}) as Record<string, unknown>;

  let services: MdnsServiceTypeCode[] = [...MDNS_SERVICE_TYPE_CODES];
  if (opts.services !== undefined) {
    const value = opts.services;
    const valid = Array.isArray(value) && value.length > 0 && value.every((s) => isCodeOf(MDNS_SERVICE_TYPE_CODES, s));
    if (!valid) {
      throw argError('services', 'services 须为非空数组，取值：pairing / connect', { valid: [...MDNS_SERVICE_TYPE_CODES] });
    }
    services = [...new Set<MdnsServiceTypeCode>(value as MdnsServiceTypeCode[])];
  }

  const timeoutMs =
    opts.timeoutMs === undefined
      ? DEFAULTS.discoverTimeoutMs
      : assertInteger(opts.timeoutMs, 'timeoutMs', LIMITS.discoverTimeoutMinMs, LIMITS.discoverTimeoutMaxMs);

  let mode: DiscoverMode = 'window';
  if (opts.mode !== undefined) {
    if (!isCodeOf(DISCOVER_MODES, opts.mode)) {
      throw argError('mode', 'mode 须为 window 或 first', { valid: [...DISCOVER_MODES] });
    }
    mode = opts.mode;
  }

  let signal: AbortSignal | undefined;
  if (opts.signal !== undefined) {
    if (!isAbortSignal(opts.signal)) throw argError('signal', 'signal 须为 AbortSignal');
    signal = opts.signal;
  }

  return { services, timeoutMs, mode, signal };
}

// ---------------------------------------------------------------------------
// 服务条目汇总（纯逻辑，无 I/O）：把多条应答里的 PTR / SRV / A 拼成 MdnsService
// ---------------------------------------------------------------------------

/** DNS 名字的比较键（不区分大小写） */
function nameKey(name: MdnsName): string {
  return name.join('.').toLowerCase();
}

/** 服务类型名（_adb-tls-…._tcp.local）→ mdns_service_type 的 code */
function serviceTypeOfName(name: MdnsName): MdnsServiceTypeCode | null {
  const key = nameKey(name);
  for (const code of MDNS_SERVICE_TYPE_CODES) {
    if (MDNS_SERVICE_NAMES[code] === key) return code;
  }
  return null;
}

/** 服务实例名（<实例>.<服务类型名>）→ mdns_service_type 的 code */
function serviceTypeOfInstance(name: MdnsName): MdnsServiceTypeCode | null {
  return name.length >= 2 ? serviceTypeOfName(name.slice(1)) : null;
}

interface ServiceEntry {
  serviceType: MdnsServiceTypeCode;
  name: string;
  /** 实例的全名（去重后以小写键关联 SRV） */
  instance: MdnsName;
  port: number | null;
  /** SRV 的目标主机名 */
  target: MdnsName | null;
  /** 最近一条携带该服务 PTR / SRV 的应答报文源地址 */
  source: string;
}

export interface PendingLookups {
  /** 已知实例（PTR）但还缺端口（SRV）的实例名 */
  needSrv: MdnsName[];
  /** 已知端口（SRV）但目标主机名还缺地址（A）的主机名 */
  needA: MdnsName[];
}

export interface MdnsCollector {
  /** 吸收一条应答；返回此刻仍缺 SRV / 缺 A 的名字，供调用方补查 */
  absorb(message: MdnsMessage, sourceAddress: string): PendingLookups;
  /** 已完成的条目数（与 services() 一致） */
  size(): number;
  /** 去重后的服务条目（键 = serviceType + name），按发现顺序 */
  services(): MdnsService[];
}

/**
 * 汇总器：按 (serviceType, name) 去重；同一服务多次应答只保留一条，端口取最近一次 SRV。
 * host 取 A 记录的 IP（主机名有多个地址时，优先与应答源地址相同者，其次最早收到的），缺则取应答报文源地址。
 * 只收集所请求服务类型的条目；只有 PTR + SRV 都到齐的条目才算完成。
 * TTL 为 0 的记录是 mDNS 的「再见」通告（RFC 6762 §8.4：服务正在下线），据以撤回对应条目。
 * 跟踪的条目 / SRV / 主机名个数有防御上限（LIMITS.mdnsMaxNames）：局域网上的任意主机都能回应答，结果集必须可控。
 */
export function createServiceCollector(serviceTypes: readonly MdnsServiceTypeCode[]): MdnsCollector {
  const wanted = new Set<MdnsServiceTypeCode>(serviceTypes);
  const entries = new Map<string, ServiceEntry>();
  const byInstance = new Map<string, ServiceEntry>();
  const srvs = new Map<string, { port: number; target: MdnsName }>();
  const addresses = new Map<string, string[]>();

  const rememberAddress = (name: MdnsName, address: string, goodbye: boolean): void => {
    const key = nameKey(name);
    const list = addresses.get(key);
    if (goodbye) {
      if (!list) return;
      const at = list.indexOf(address);
      if (at >= 0) list.splice(at, 1);
      if (list.length === 0) addresses.delete(key);
      return;
    }
    if (list) {
      if (!list.includes(address) && list.length < LIMITS.mdnsMaxAddressesPerHost) list.push(address);
      return;
    }
    if (addresses.size < LIMITS.mdnsMaxNames) addresses.set(key, [address]);
  };

  const resolveHost = (entry: ServiceEntry): string => {
    const list = entry.target ? addresses.get(nameKey(entry.target)) : undefined;
    return list?.find((address) => address === entry.source) ?? list?.[0] ?? entry.source;
  };

  const complete = (entry: ServiceEntry): boolean => entry.port !== null && entry.source.length > 0;

  return {
    absorb(message, sourceAddress) {
      const records = [...message.answers, ...message.additionals];
      for (const record of records) {
        if (record.kind === 'A') rememberAddress(record.name, record.address, record.ttl === 0);
      }
      const touched = new Set<ServiceEntry>();
      for (const record of records) {
        if (record.kind === 'SRV') {
          const type = serviceTypeOfInstance(record.name);
          if (!type || !wanted.has(type) || record.port === 0) continue;
          const key = nameKey(record.name);
          const known = byInstance.get(key);
          if (record.ttl === 0) {
            // 再见通告：该实例不再提供服务——清掉端口，条目随之退出结果集
            srvs.delete(key);
            if (known) {
              known.port = null;
              known.target = null;
              touched.add(known);
            }
            continue;
          }
          if (!srvs.has(key) && srvs.size >= LIMITS.mdnsMaxNames) continue;
          srvs.set(key, { port: record.port, target: record.target });
          // SRV 可能先于 PTR 到达，或单独出现在后续应答里：已登记的条目直接补端口
          if (known) touched.add(known);
        } else if (record.kind === 'PTR') {
          const type = serviceTypeOfName(record.name) ?? serviceTypeOfInstance(record.target);
          const name = record.target[0];
          if (!type || !wanted.has(type) || !name) continue;
          const key = `${type}\u0000${name.toLowerCase()}`;
          const existing = entries.get(key);
          if (record.ttl === 0) {
            // 再见通告：服务正在下线，撤回条目
            if (existing) {
              entries.delete(key);
              byInstance.delete(nameKey(existing.instance));
            }
            continue;
          }
          if (!existing) {
            if (entries.size >= LIMITS.mdnsMaxNames) continue;
            const entry: ServiceEntry = { serviceType: type, name, instance: record.target, port: null, target: null, source: '' };
            entries.set(key, entry);
            byInstance.set(nameKey(record.target), entry);
            touched.add(entry);
            continue;
          }
          touched.add(existing);
        }
      }
      for (const entry of touched) {
        const srv = srvs.get(nameKey(entry.instance));
        if (srv) {
          entry.port = srv.port;
          entry.target = srv.target;
        }
        entry.source = sourceAddress;
      }
      const needSrv: MdnsName[] = [];
      const needA: MdnsName[] = [];
      for (const entry of entries.values()) {
        if (entry.port === null) needSrv.push(entry.instance);
        else if (entry.target && !addresses.has(nameKey(entry.target))) needA.push(entry.target);
      }
      return { needSrv, needA };
    },
    size() {
      let count = 0;
      for (const entry of entries.values()) if (complete(entry)) count += 1;
      return count;
    },
    services() {
      const services: MdnsService[] = [];
      for (const entry of entries.values()) {
        if (entry.port === null || entry.source.length === 0) continue;
        services.push({ name: entry.name, serviceType: entry.serviceType, host: resolveHost(entry), port: entry.port });
      }
      return services;
    },
  };
}

/** 应答源地址：去掉 IPv4 映射的 IPv6 前缀（::ffff:a.b.c.d）；拿不到地址返回空串 */
function normalizeAddress(address: unknown): string {
  if (typeof address !== 'string' || address.length === 0) return '';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  return mapped ? mapped[1]! : address;
}

/** 诊断用：错误描述 + Node 错误码（如有，如 EADDRINUSE / ENODEV） */
function describeCause(err: unknown): string {
  const text = describeError(err);
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? `${text} [${code}]` : text;
}

/** 绑定地址：IPv4 全部接口 */
const BIND_ADDRESS = '0.0.0.0';

// ---------------------------------------------------------------------------
// 能力实现：套接字生命周期 + 汇总器
// ---------------------------------------------------------------------------

export interface WirelessApi {
  discover(options?: WirelessDiscoverOptions): Promise<DiscoverResult>;
  /** 宿主退出：进行中的发现立即以已发现的部分结束并关闭套接字 */
  dispose(): void;
}

/** openBound 的结果：成功，或失败的阶段与原因 */
type Opened = { socket: DgramSocketLike } | { stage: 'create' | 'bind'; error: unknown };

export function createWireless(ctx: CoreContext): WirelessApi {
  /** 进行中的发现（每个元素 = 其结束函数）；dispose 时全部立即结束 */
  const active = new Set<() => void>();
  let disposed = false;

  async function discover(options: WirelessDiscoverOptions = {}): Promise<DiscoverResult> {
    const args = validateDiscoverArgs(options);
    const startedAt = ctx.now();
    // 时长为整数毫秒（契约 §3.1.3）
    const elapsed = (): number => Math.max(0, Math.round(ctx.now() - startedAt));
    // 取消先于一切：不建套接字，立即返回
    if (args.signal?.aborted) return { services: [], unavailable: false, scannedMs: elapsed() };
    if (disposed) {
      ctx.log.warn('无线服务发现不可用：核心实例已释放');
      return { services: [], unavailable: true, scannedMs: elapsed() };
    }

    return new Promise<DiscoverResult>((resolve) => {
      const collector = createServiceCollector(args.services);
      let ptrQueries: Uint8Array[] = [];
      /** 已补查过的名字：每个名字在一次发现里只补发一次 */
      const followed = new Set<string>();
      let socket: DgramSocketLike | null = null;
      let unavailable = false;
      /** 是否退到了随机端口（旧式查询者）：只有这时才在查询里置 QU 位请求单播应答，见 start() */
      let legacy = false;
      let finished = false;
      /** 套接字 / 报文处理的问题只记一行诊断 */
      let logged = false;
      let windowTimer: NodeJS.Timeout | undefined;
      let requeryTimer: NodeJS.Timeout | undefined;
      let requeryDelay = ctx.timeouts.mdnsRequeryMs;

      const closeQuietly = (sock: DgramSocketLike): void => {
        try {
          sock.close();
        } catch {
          // 套接字已关闭
        }
      };

      const finish = (): void => {
        if (finished) return;
        finished = true;
        clearTimeout(windowTimer);
        clearTimeout(requeryTimer);
        args.signal?.removeEventListener('abort', finish);
        const sock = socket;
        socket = null;
        if (sock) closeQuietly(sock);
        active.delete(finish);
        resolve({ services: collector.services(), unavailable, scannedMs: elapsed() });
      };

      /** 环境问题：不 reject（D-12），以 unavailable: true 结束并记一行诊断 */
      const fail = (reason: string, err?: unknown): void => {
        if (finished) return;
        unavailable = true;
        ctx.log.warn(`无线服务发现不可用：${reason}${err === undefined ? '' : `（${describeCause(err)}）`}`);
        finish();
      };

      const logOnce = (message: string, err: unknown): void => {
        if (logged) return;
        logged = true;
        ctx.log.warn(`${message}：${describeCause(err)}`);
      };

      // --- 收发 -------------------------------------------------------------------------

      const sendAll = (packets: readonly Uint8Array[]): void => {
        const sock = socket;
        if (!sock || finished) return;
        for (const packet of packets) {
          try {
            sock.send(packet, 0, packet.length, MDNS.port, MDNS.group);
          } catch (err) {
            // 单个报文发送失败不影响其余
            logOnce('mdns 查询发送失败（已忽略）', err);
          }
        }
      };

      const armRequery = (): void => {
        // 契约 §4.4.2 实现要点只写「发送 PTR 查询」，未提重发；这里按 RFC 6762 §5.2 在窗口内无应答时重发——
        // 5353 被占用（随机端口收不到组播通告）时，只有重发才能发现「窗口中途才开始广播」的设备。
        // 间隔由 mdnsRequeryMs 起逐次加倍，封顶 mdnsRequeryMaxMs（下限 1 ms，防止误配成 0 后空转）。
        const delay = Math.max(1, Math.min(requeryDelay, ctx.timeouts.mdnsRequeryMaxMs));
        requeryDelay = delay * 2;
        requeryTimer = setTimeout(() => {
          requeryTimer = undefined;
          if (finished) return;
          sendAll(ptrQueries);
          armRequery();
        }, delay);
        requeryTimer.unref?.();
      };

      const onMessage = (buf: Uint8Array, rinfo: DgramRemoteInfo): void => {
        if (finished) return;
        try {
          if (!(buf instanceof Uint8Array)) return;
          const message = parseMdnsMessage(buf);
          // 只收应答：查询（含本机经组播回环收到的自身查询、他机的 known-answer）一律忽略
          if (!message.isResponse) return;
          const pending = collector.absorb(message, normalizeAddress(rinfo?.address));
          if (args.mode === 'first' && collector.size() > 0) {
            finish();
            return;
          }
          // 缺 SRV 的实例补查 SRV；缺 A 记录时对 SRV 目标主机名补发一次 A 查询（每个名字只补一次）。
          // 契约 §4.4.2 实现要点只写了补查 A；补查 SRV 是契约外补充（只有 PTR 的应答缺了它条目永远不完成），待契约登记
          const packets: Uint8Array[] = [];
          const lookups: Array<[MdnsName[], number]> = [
            [pending.needSrv, MDNS_RECORD_TYPES.SRV],
            [pending.needA, MDNS_RECORD_TYPES.A],
          ];
          for (const [names, type] of lookups) {
            for (const name of names) {
              const key = nameKey(name);
              if (followed.has(key)) continue;
              followed.add(key);
              try {
                packets.push(encodeMdnsQuery(name, type, legacy));
              } catch (err) {
                // 逐名隔离：一个名字编码不了只放弃它自己，不拖累同一报文里其他名字的补查。
                // 解析器只产出可原样回编码的名字，正常不会走到这里。
                logOnce(`mdns 补查编码失败（已跳过 ${key}）`, err);
              }
            }
          }
          if (packets.length > 0) sendAll(packets);
        } catch (err) {
          // 安全网：上面每一步各自兜底——解析器对任何输入都不抛出（mdns.ts，模糊测试覆盖）、补查编码逐名隔离、发送逐包隔离。
          // 走到这里只可能是实现缺陷（含注入的套接字 / 日志器自身抛出）；记一行后丢弃这条报文，发现照常进行
          logOnce('mdns 应答处理失败（已丢弃）', err);
        }
      };

      // --- 套接字建立：契约的同步语义，任一步失败都是同步抛出 -------------------------------------

      /** 创建套接字、登记应答回调并绑定端口；失败时返回阶段与原因（失败的套接字已关闭） */
      const openBound = (port: number): Opened => {
        let sock: DgramSocketLike;
        try {
          sock = ctx.dgram.createSocket();
        } catch (err) {
          return { stage: 'create', error: err };
        }
        try {
          // 回调绑定到这一个套接字：5353 被占用时换过套接字，旧套接字关闭前已入队的报文不得进入本轮发现
          sock.on('message', (buf, rinfo) => {
            if (socket === sock) onMessage(buf, rinfo);
          });
          sock.bind(port, BIND_ADDRESS);
          return { socket: sock };
        } catch (err) {
          closeQuietly(sock);
          return { stage: 'bind', error: err };
        }
      };

      /** 建立套接字并发出首轮查询；环境失败经 fail() 以 unavailable 结束 */
      const start = (): void => {
        // 先绑 5353（可收到组播应答与设备的主动通告）；被占用（或其他绑定失败）则换新套接字绑定随机端口——
        // 成为旧式（legacy）查询者：应答方改为单播回应查询方，本实现并在查询里置 QU 位。
        // 绑定 5353 时不置 QU：这个端口通常被系统与其他 mDNS 监听者以地址复用共享，发到 5353 的单播应答
        // 不保证投递到本套接字，经组播送达的应答才是所有组成员都收得到
        let opened = openBound(MDNS.port);
        if (!('socket' in opened)) {
          if (opened.stage === 'create') {
            fail('UDP 套接字创建失败', opened.error);
            return;
          }
          ctx.log.warn(`无线服务发现：UDP ${MDNS.port} 端口绑定失败，改用随机端口（${describeCause(opened.error)}）`);
          opened = openBound(0);
          if (!('socket' in opened)) {
            fail(opened.stage === 'create' ? 'UDP 套接字创建失败' : 'UDP 端口绑定失败', opened.error);
            return;
          }
          legacy = true;
        }
        socket = opened.socket;
        try {
          socket.addMembership(MDNS.group);
          socket.setMulticastTTL(MDNS_TTL);
        } catch (err) {
          // finish() 负责关闭套接字
          fail('组播加入失败', err);
          return;
        }
        try {
          ptrQueries = args.services.map((type) => encodeMdnsQuery(MDNS_SERVICE_NAMES[type], MDNS_RECORD_TYPES.PTR, legacy));
        } catch (err) {
          // 服务类型名是常量，实际不会到这里；兜底以保证「只有参数非法才 reject」
          fail('PTR 查询编码失败', err);
          return;
        }
        sendAll(ptrQueries);
        armRequery();
      };

      // --- 启动 -------------------------------------------------------------------------

      args.signal?.addEventListener('abort', finish, { once: true });
      active.add(finish);
      // 窗口从调用时刻起算；窗口结束时如实返回（环境失败在各失败点当场以 unavailable 表达）
      windowTimer = setTimeout(finish, args.timeoutMs);
      windowTimer.unref?.();
      start();
    });
  }

  return {
    discover,
    dispose(): void {
      disposed = true;
      for (const finish of Array.from(active)) finish();
    },
  };
}
