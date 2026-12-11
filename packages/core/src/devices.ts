// 设备能力（契约 §4.4.2）：list / track / detail / connect / disconnect / tcpip / usb。
// 纯解析函数全部导出以便单测；adb 原始输出止步于本文件的解析器（防腐层）。

import { DEFAULTS } from './constants';
import { CoreError, argError } from './errors';
import { DEVICE_STATE_CODES, isCodeOf } from './enums';
import type { DeviceStateCode, DeviceTransportCode } from './enums';
import { createActivityEvent } from './events';
import { assertInteger, assertNonEmptyString, isoNow, runAdb, sleep, type CoreContext } from './context';
import { annotateProperties } from './props-meta';
import type { LongProcess } from './runner';
import type {
  ConnectionMode,
  ConnectResult,
  Device,
  DeviceChangeEvent,
  DeviceDetail,
  DisconnectResult,
  RawProperty,
  TcpipResult,
  UsbSwitchResult,
} from './types';

// ---------------------------------------------------------------------------
// 解析器
// ---------------------------------------------------------------------------

export interface DeviceFields {
  serial: string;
  state?: DeviceStateCode;
  model?: string;
  product?: string;
  /** mDNS 自动连接传输解析到的 ip:port（见 isMdnsServiceSerial） */
  address?: string;
}

/**
 * mDNS 自动连接传输的序列号 = 服务的实例名.类型（`adb-<序列号>-<随机后缀>._adb-tls-connect._tcp`，TLS 配对连接；
 * `._adb._tcp` 为旧式）。adb 服务自己发现并连接，设备以这一长串服务名出现在 `adb devices -l` 里（真机实测）。
 * 这种传输按无线计；界面以 Device.address（解析到的 ip:port）代替 serial 展示，操作仍用 serial。
 */
export function isMdnsServiceSerial(serial: string): boolean {
  return /\._adb(-tls-connect)?\._tcp\.?$/.test(serial);
}

/** 服务名去掉类型与结尾的点 → 实例名（`adb-<序列号>-<随机后缀>`） */
const mdnsInstanceOf = (serial: string): string => serial.replace(/\._adb.*$/, '').replace(/\.+$/, '');

export function transportOf(serial: string): DeviceTransportCode {
  return serial.includes(':') || isMdnsServiceSerial(serial) ? 'tcp' : 'usb';
}

/** 由 serial 等信息组装设备（tcp 设备未命中记录时 connectionMode 默认 wireless_tcpip，D2-10） */
export function makeDevice(fields: DeviceFields): Device {
  const transport = transportOf(fields.serial);
  return {
    serial: fields.serial,
    state: fields.state ?? 'device',
    transport,
    connectionMode: transport === 'usb' ? 'usb' : 'wireless_tcpip',
    model: fields.model ?? '',
    product: fields.product ?? '',
    ...(fields.address ? { address: fields.address } : {}),
  };
}

/** 连接方式值对象：tcp 设备的 host / port 取自 serial（mDNS 自动连接的取自解析地址） */
export function connectionModeOf(device: Pick<Device, 'serial' | 'connectionMode' | 'address'>): ConnectionMode {
  if (device.connectionMode === 'usb') return { mode: 'usb', host: null, port: null };
  const { host, port } = splitAddress(device.address ?? device.serial);
  return { mode: device.connectionMode, host, port };
}

/** `ip:port` → 主机与端口（IPv6 主机保留方括号）；没有端口时主机取整串 */
export function splitAddress(address: string): { host: string; port: number | null } {
  const idx = address.lastIndexOf(':');
  const host = idx > 0 ? address.slice(0, idx) : address;
  const port = idx > 0 ? Number(address.slice(idx + 1)) : null;
  return { host, port: Number.isInteger(port) ? port : null };
}

/**
 * `adb mdns services` 的输出 → 服务名（实例.类型）到 ip:port 的映射。每行：`<实例>	<类型>	<ip:port>`；
 * 表头行与解析不了的行跳过。
 */
export function parseMdnsServices(text: string): Map<string, string> {
  const services = new Map<string, string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('List of') || line.startsWith('*')) continue;
    const tokens = line.split(/\s+/);
    const address = tokens[tokens.length - 1];
    if (tokens.length < 3 || !address.includes(':')) continue;
    services.set(`${tokens[0].replace(/\.+$/, '')}.${tokens[1].replace(/\.+$/, '')}`, address);
  }
  return services;
}

/** 给 mDNS 自动连接的设备填上解析地址；没有这类设备时原样返回（列表的常规路径零开销） */
export function annotateMdnsTransports(devices: Device[], services: Map<string, string>): Device[] {
  if (!devices.some((d) => isMdnsServiceSerial(d.serial))) return devices;
  return devices.map((d) => {
    if (!isMdnsServiceSerial(d.serial)) return d;
    const address = services.get(d.serial.replace(/\.+$/, ''));
    return address ? { ...d, address } : d;
  });
}

/** 服务名是否对应这台 USB 设备（USB 序列号嵌在实例名 `adb-<序列号>-<后缀>` 里） */
const isUsbTwinSerial = (mdnsSerial: string, usbSerial: string): boolean => mdnsInstanceOf(mdnsSerial).startsWith(`adb-${usbSerial}-`);

/** 非自动连接的设备里，按地址连接的主机集合与 USB 序列号（自动连接的传输并入这两类） */
function twinsOf(devices: Device[]): { hosts: Set<string>; usbSerials: string[] } {
  const hosts = new Set<string>();
  const usbSerials: string[] = [];
  for (const d of devices) {
    if (isMdnsServiceSerial(d.serial)) continue;
    if (d.transport === 'tcp') hosts.add(splitAddress(d.serial).host);
    else usbSerials.push(d.serial);
  }
  return { hosts, usbSerials };
}

/**
 * 同一台设备只保留一条：mDNS 自动连接的那条，与 ip:port 连接落在同一主机（或与 USB 设备同序列号）时并入后者。
 * adb 服务自己连上手机之后，客户端再按地址连一次，就会出现两条传输（真机实测）——保留 ip:port / USB 那条。
 * 地址未知的自动连接传输没法判断是否同一台：保留（list 会先尽量补上地址）。
 */
export function collapseMdnsTransports(devices: Device[]): Device[] {
  if (!devices.some((d) => isMdnsServiceSerial(d.serial))) return devices;
  const { hosts, usbSerials } = twinsOf(devices);
  return devices.filter((d) => {
    if (!isMdnsServiceSerial(d.serial)) return true;
    if (d.address && hosts.has(splitAddress(d.address).host)) return false;
    return !usbSerials.some((s) => isUsbTwinSerial(d.serial, s));
  });
}

/**
 * `adb mdns services` 里已经没有这条自动连接传输时，向设备本身要地址用的脚本：
 * `__ADBDECK_ADDR__` 之后是 `ip -4 -o addr show` 的各条（`<序号>: <接口>  inet <ip>/<前缀> …`），
 * `__ADBDECK_PORT__` 之后是无线调试端口（AOSP 写在 service.adb.tls.port；部分厂商不写，留空）。
 */
export const ADDRESS_PROBE_COMMAND =
  'echo __ADBDECK_ADDR__; ip -4 -o addr show 2>/dev/null; echo __ADBDECK_PORT__; getprop service.adb.tls.port';

export interface DeviceAddresses {
  /** 非回环、非链路本地的 IPv4 地址及所在接口（按设备输出顺序） */
  interfaces: { name: string; ip: string }[];
  /** 无线调试端口；设备不写这个属性时为 null */
  tlsPort: number | null;
}

/** 解析 ADDRESS_PROBE_COMMAND 的输出（真机实测：小米 Android 13 的 `ip -o addr` 与不写端口的 getprop） */
export function parseAddressProbe(text: string): DeviceAddresses {
  const interfaces: DeviceAddresses['interfaces'] = [];
  let tlsPort: number | null = null;
  let section: 'none' | 'addr' | 'port' = 'none';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '__ADBDECK_ADDR__') {
      section = 'addr';
      continue;
    }
    if (line === '__ADBDECK_PORT__') {
      section = 'port';
      continue;
    }
    if (!line) continue;
    if (section === 'addr') {
      const m = /^(\d+):\s+(\S+)\s+inet\s+(\d{1,3}(?:\.\d{1,3}){3})\/\d+/.exec(line);
      if (!m) continue;
      const ip = m[3]!;
      if (ip.startsWith('127.') || ip.startsWith('169.254.')) continue;
      interfaces.push({ name: m[2]!, ip });
    } else if (section === 'port') {
      const port = Number(line);
      if (Number.isInteger(port) && port > 0 && port <= DEFAULTS.portMax) tlsPort = port;
      section = 'none';
    }
  }
  return { interfaces, tlsPort };
}

/**
 * 给自动连接的传输挑展示地址：与同机 ip:port 传输同主机的优先（与合并规则对齐），其次 wlan 接口，再次第一个；
 * 设备不写无线调试端口时只有主机、没有端口。
 */
export function pickDeviceAddress(found: DeviceAddresses, twinHosts: Iterable<string>): string | undefined {
  const hosts = new Set(twinHosts);
  const chosen =
    found.interfaces.find((i) => hosts.has(i.ip)) ?? found.interfaces.find((i) => i.name.startsWith('wlan')) ?? found.interfaces[0];
  if (!chosen) return undefined;
  return found.tlsPort === null ? chosen.ip : `${chosen.ip}:${found.tlsPort}`;
}

/** 自动连接传输的地址是否指向目标连接（同一台设备）：完整地址相等，或地址只知道主机时主机相等 */
function isTwinAddress(address: string | undefined, target: string): boolean {
  if (!address) return false;
  if (address === target) return true;
  const a = splitAddress(address);
  return a.port === null && a.host === splitAddress(target).host;
}

/** `adb devices -l` 行解析：跳过表头与 daemon 提示；无法解析的行返回给调用方记警告 */
export function parseDevicesOutputWithSkips(text: string): { devices: Device[]; skipped: string[] } {
  const devices: Device[] = [];
  const skipped: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (line.startsWith('List of devices')) continue;
    if (line.startsWith('*') || line.startsWith('adb ')) continue;
    const tokens = line.split(/\s+/);
    const serial = tokens[0];
    const state = tokens[1];
    if (!serial || !isCodeOf(DEVICE_STATE_CODES, state)) {
      skipped.push(line);
      continue;
    }
    let model = '';
    let product = '';
    for (const tok of tokens.slice(2)) {
      const eq = tok.indexOf(':');
      if (eq <= 0) continue;
      const key = tok.slice(0, eq);
      const value = tok.slice(eq + 1);
      if (key === 'model') model = value;
      else if (key === 'product') product = value;
    }
    devices.push(makeDevice({ serial, state, model, product }));
  }
  devices.sort((a, b) => (a.serial < b.serial ? -1 : a.serial > b.serial ? 1 : 0));
  return { devices, skipped };
}

export function parseDevicesOutput(text: string): Device[] {
  return parseDevicesOutputWithSkips(text).devices;
}

/**
 * adb track-devices 的输出帧式解析（含经典格式回退）。
 *
 * 协议（adb 37.0.3 实测）：每帧 = 4 位十六进制帧长（负载字节数，含负载结尾的换行）+ 负载；
 * 负载是**当前完整设备列表**（经典 `adb devices` 格式：`serial\tstate`，每行一台，设备 ≥ 2 时
 * 负载跨多行），每次列表更新以空帧（0000，负载为空）收尾。空帧没有换行，会粘在下一帧的帧头前。
 *
 * 长驻进程的输出按行送来（行尾换行已被切行器吃掉）。此前按「一行 = 若干空帧 + 至多一条消息」
 * 处理，单设备时恰好成立；设备 ≥ 2 时帧长比首行长、按单行校验必然失败，帧头 4 个十六进制
 * 字符就残留进序列号（真机复现：设备列表出现 `0036192.168.10.14:39201`）。这里按帧长把跨行
 * 负载拼回完整帧再逐行交付。
 *
 * 帧式与经典格式（个别 adb 变体把 `adb devices` 的输出直接打在 track-devices 上）无法从单行
 * 区分——经典格式的序列号可能恰好是 4 位十六进制（如 USB 序列号 ABCD3F42）——所以进程启动后
 * 先探测：攒住原始行，凑齐任意一帧（含空帧）即确认帧式；trackSettle 毫秒仍没凑齐任何帧 →
 * 经典格式，原始行原样逐行处理。探测期的悬置帧（十六进制序列号会把「帧长」算成大数）由
 * 回退兜底，不会吞掉设备行。
 */
export class TrackerFramer {
  /** 帧内剩余的协议字节数；每行按 内容字节数 + 1（被切行器吃掉的换行）计。null = 不在帧内 */
  private need: number | null = null;
  private parts: string[] = [];
  /** 探测期攒住的原始行（确认经典格式后原样重放） */
  private probeLines: string[] = [];
  /** probe = 探测中；framed = 已确认帧式；classic = 已确认经典格式 */
  mode: 'probe' | 'framed' | 'classic' = 'probe';

  /** 输入一行；返回这一行产出的消息（负载里的一行设备行，'' = 空帧；经典格式 = 原样）。探测期返回 [] */
  push(line: string): string[] {
    if (this.mode === 'classic') return [line];
    const out: string[] = [];
    const sawFrame = this.consume(line, out);
    if (this.mode === 'probe') {
      this.probeLines.push(line);
      if (!sawFrame) return [];
      // 凑齐了一帧（含空帧）→ 确认帧式，补交付探测期攒下的消息
      this.mode = 'framed';
      this.probeLines = [];
      return out;
    }
    return out;
  }

  /** 探测静默超时：仍未凑齐任何帧 → 按经典格式逐行处理；返回要重放的原始行（已确认时返回 []） */
  settle(): string[] {
    if (this.mode !== 'probe') return [];
    this.mode = 'classic';
    const lines = this.probeLines;
    this.probeLines = [];
    this.reset();
    return lines;
  }

  private reset(): void {
    this.need = null;
    this.parts = [];
  }

  /** 推进一行；返回是否凑齐了帧（含空帧）。凑齐的消息与透传的经典行按到达顺序进 out */
  private consume(line: string, out: string[]): boolean {
    let rest = line;
    let sawFrame = false;
    for (;;) {
      if (this.need !== null) {
        // 帧内：整行都是负载内容；行尾换行已被切行器吃掉，按 1 字节计
        this.parts.push(rest);
        this.need -= rest.length + 1;
        rest = '';
        if (this.need === 0) {
          for (const message of this.parts.join('\n').split('\n')) out.push(message);
          this.reset();
          sawFrame = true;
        } else if (this.need < 0) {
          // 帧长与实际输出对不上（不该发生）：丢弃悬置帧，等下一个帧头
          this.reset();
        }
        return sawFrame;
      }
      const head = /^([0-9a-fA-F]{4})([\s\S]*)$/.exec(rest);
      if (!head) {
        // 经典行（表头、`*` 行、`serial state`）透传
        if (rest.length > 0) out.push(rest);
        return sawFrame;
      }
      const frameLength = Number.parseInt(head[1], 16);
      const body = head[2] ?? '';
      if (frameLength === 0) {
        // 空帧 = 设备列表结束标记
        out.push('');
        sawFrame = true;
        rest = body;
        if (rest.length === 0) return sawFrame;
        continue;
      }
      // 完整的一帧恰在本行（单设备列表）：帧长比本行剩余内容多 1（结尾换行已被切行器吃掉）
      if (frameLength === body.length + 1) {
        out.push(body);
        return true;
      }
      if (frameLength <= body.length) {
        // 帧长比负载还短：违例（帧长对不上且为负），整行按经典行透传
        out.push(rest);
        return sawFrame;
      }
      // 帧长比首行长 → 多行负载，跨行凑齐；也可能是经典格式的十六进制序列号（帧长是乱值，
      // 探测期由 settle 回退兜底，帧式确认后由 need < 0 的违例分支丢弃）
      this.need = frameLength - (body.length + 1);
      this.parts = [body];
      return sawFrame;
    }
  }
}

/** getprop 的一条属性：`[key]: [value]`（值里没有换行时正好一行） */
const PROPERTY_LINE = /^\[(.+)\]: \[(.*)\]$/;
/** 一条属性的开头：值里带换行时右括号落在后面的行上，这一行只到 `[value…` */
const PROPERTY_HEAD = /^\[(.+)\]: \[(.*)$/;

/**
 * `adb shell getprop` 把每条属性打印成 `[key]: [value]`。只负责解析、不查表——中文名与分组的标注见 props-meta.ts。
 * 值里带换行的属性（如 persist.sys.boot.reason.history）跨多行：从开头一行起到以 `]` 收尾的行为止拼成一条，
 * 值里的换行与各行首尾空白原样保留。不像属性行的行、拼不到收尾的残缺条目跳过；
 * 值的第一行恰好以 `]` 结尾时文本上无法与单行属性区分，仍按单行属性处理。
 */
export function parseGetprop(text: string): RawProperty[] {
  const props: RawProperty[] = [];
  let pending: { key: string; lines: string[] } | null = null;
  for (const raw of text.split('\n')) {
    // 行尾的 \r（CRLF 输入）不是内容，先去掉
    const line = raw.replace(/\r+$/, '');
    if (pending) {
      const closed = line.endsWith(']');
      pending.lines.push(closed ? line.slice(0, -1) : line);
      if (closed) {
        props.push({ key: pending.key, value: pending.lines.join('\n') });
        pending = null;
      }
      continue;
    }
    const match = PROPERTY_LINE.exec(line.trim());
    if (match) {
      props.push({ key: match[1], value: match[2] });
      continue;
    }
    // 开头一行只去行首空白：值的第一段一直到行尾，行尾空白属于值
    const head = PROPERTY_HEAD.exec(line.trimStart());
    if (head) pending = { key: head[1], lines: [head[2]] };
  }
  return props;
}

/** `adb shell wm size`：优先 Override size，其次 Physical size */
export function parseWmSize(text: string): { width: number; height: number } | null {
  const pick = (label: string): { width: number; height: number } | null => {
    const match = new RegExp(`^${label} size: (\\d+)x(\\d+)$`, 'm').exec(text);
    return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
  };
  return pick('Override') ?? pick('Physical');
}

export type ConnectOutcome = 'connected' | 'unpaired' | 'failed';

/** `adb connect` 输出分类（PRD 5.2） */
export function classifyConnectOutput(text: string): ConnectOutcome {
  if (/failed to authenticate/i.test(text)) return 'unpaired';
  if (/(connected to|already connected)/i.test(text)) return 'connected';
  return 'failed';
}

/** `adb disconnect`：未连接视为幂等成功 */
export function isNotConnected(text: string): boolean {
  // 两代 adb 的幂等回执：旧版「not connected」，platform-tools 37「no such device '…'」（真机实测）
  return /not connected|no such device/i.test(text);
}

function validateHostPort(host: unknown, port: unknown): { host: string; port: number } {
  const h = assertNonEmptyString(host, 'host');
  if (!/^[A-Za-z0-9.\-]+$/.test(h) || h.length > 255) {
    throw argError('host', 'host 须为 IPv4 或主机名');
  }
  const p = assertInteger(port, 'port', DEFAULTS.portMin, DEFAULTS.portMax);
  return { host: h, port: p };
}

// ---------------------------------------------------------------------------
// 能力
// ---------------------------------------------------------------------------

export function createDevices(ctx: CoreContext) {
  /** 设备列表：`adb devices -l` + mDNS 自动连接传输的地址解析（同机的重复传输并入）；collapse=false 时保留重复传输 */
  async function list(opts: { collapse?: boolean } = {}): Promise<Device[]> {
    const r = await runAdb(ctx, ['devices', '-l'], {
      timeoutMs: ctx.timeouts.devicesList,
      timeoutCode: 'DEV_LIST_TIMEOUT',
      what: '设备列表查询',
    });
    if (r.exitCode !== 0) {
      throw new CoreError('SYS_INTERNAL_ERROR', `adb devices -l 退出码 ${r.exitCode}：${r.stderr.trim()}`, {
        exitCode: r.exitCode,
        raw: r.stderr.trim(),
      });
    }
    const { devices, skipped } = parseDevicesOutputWithSkips(r.stdout);
    for (const line of skipped) ctx.log.warn(`devices -l: 无法解析的行已跳过：${line}`);
    const resolved = await resolveMdns(devices);
    return opts.collapse === false ? resolved : collapseMdnsTransports(resolved);
  }

  /** 最近一次列表里有没有 mDNS 自动连接的设备（断开时据此决定要不要找同机的重复传输） */
  let mdnsSeen = false;

  /**
   * 自动连接传输上次解析到的地址（按 serial）。adb 只在 mDNS 里发现服务时才会自己连上去，所以传输刚出现时
   * `adb mdns services` 一定查得到；手机息屏后不再广播，发现记录随之消失，TLS 连接却还在——此后沿用这里的地址。
   * 传输从列表里消失即作废（重连后端口会变）。
   */
  const mdnsAddresses = new Map<string, string>();
  /** 向设备本身问地址：进行中的请求（并发的 list 共用一次）与上次失败的时刻（冷却期内不再问） */
  const addressProbes = new Map<string, Promise<string | undefined>>();
  const probeFailedAt = new Map<string, number>();
  const PROBE_RETRY_MS = 5_000;

  /**
   * 给 mDNS 自动连接的设备补地址：先查一次 `adb mdns services`（本机 adb 服务的查询，不碰设备），查不到的沿用上次解析结果；
   * 仍然没有地址、又不是并入 USB 那条的话，向设备本身问一次（每条传输只问一次，结果留到传输消失）。
   * 没有地址就没法和按地址连接的同机传输合并，同一台手机会在列表里出现两条——其中一条是一长串服务名。失败不影响列表。
   */
  async function resolveMdns(devices: Device[]): Promise<Device[]> {
    const mdns = devices.filter((d) => isMdnsServiceSerial(d.serial));
    mdnsSeen = mdns.length > 0;
    if (!mdnsSeen) {
      mdnsAddresses.clear();
      probeFailedAt.clear();
      return devices;
    }
    for (const serial of [...mdnsAddresses.keys(), ...probeFailedAt.keys()]) {
      if (!mdns.some((d) => d.serial === serial)) {
        mdnsAddresses.delete(serial);
        probeFailedAt.delete(serial);
      }
    }

    let resolved = devices;
    try {
      const r = await runAdb(ctx, ['mdns', 'services'], {
        timeoutMs: Math.min(3_000, ctx.timeouts.devicesList),
        timeoutCode: 'SYS_INTERNAL_ERROR',
        what: '查询 mDNS 服务',
      });
      resolved = annotateMdnsTransports(devices, parseMdnsServices(r.stdout));
    } catch (err) {
      ctx.log.warn(`adb mdns services 查询失败，自动连接的设备沿用上次解析到的地址：${err instanceof Error ? err.message : String(err)}`);
    }
    resolved = resolved.map((d) =>
      isMdnsServiceSerial(d.serial) && !d.address && mdnsAddresses.has(d.serial) ? { ...d, address: mdnsAddresses.get(d.serial)! } : d,
    );
    for (const d of resolved) {
      if (d.address) mdnsAddresses.set(d.serial, d.address);
    }

    const missing = resolved.filter((d) => isMdnsServiceSerial(d.serial) && !d.address);
    if (missing.length === 0) return resolved;
    const { hosts, usbSerials } = twinsOf(resolved);
    const found = new Map<string, string>();
    // 会并入 USB 那条的不用问（服务名里带着 USB 序列号）
    await Promise.all(
      missing
        .filter((d) => !usbSerials.some((s) => isUsbTwinSerial(d.serial, s)))
        .map(async (d) => {
          const address = await probeAddress(d.serial, hosts);
          if (address) found.set(d.serial, address);
        }),
    );
    if (found.size === 0) return resolved;
    return resolved.map((d) => (found.has(d.serial) ? { ...d, address: found.get(d.serial)! } : d));
  }

  /** 向自动连接的设备本身问一次地址（只读的 ip addr / getprop）；问不到的话冷却期内不再问，免得拖慢每一次列表 */
  function probeAddress(serial: string, twinHosts: Set<string>): Promise<string | undefined> {
    const inflight = addressProbes.get(serial);
    if (inflight) return inflight;
    const failedAt = probeFailedAt.get(serial);
    if (failedAt !== undefined && ctx.now() - failedAt < PROBE_RETRY_MS) return Promise.resolve(undefined);
    const task = (async (): Promise<string | undefined> => {
      try {
        const r = await runAdb(ctx, ['-s', serial, 'shell', ADDRESS_PROBE_COMMAND], {
          timeoutMs: Math.min(3_000, ctx.timeouts.devicesList),
          timeoutCode: 'SYS_INTERNAL_ERROR',
          what: '读取自动连接设备的网络地址',
        });
        return pickDeviceAddress(parseAddressProbe(r.stdout), twinHosts);
      } catch (err) {
        ctx.log.warn(`向自动连接的设备 ${serial} 读取网络地址失败：${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      } finally {
        addressProbes.delete(serial);
      }
    })().then((address) => {
      if (address) {
        mdnsAddresses.set(serial, address);
        probeFailedAt.delete(serial);
      } else {
        probeFailedAt.set(serial, ctx.now());
      }
      return address;
    });
    addressProbes.set(serial, task);
    return task;
  }

  // ---- track -------------------------------------------------------------
  const subscribers = new Set<(e: DeviceChangeEvent) => void>();
  const known = new Map<string, Device>();
  let proc: LongProcess | null = null;
  let restartTimer: NodeJS.Timeout | undefined;
  let settleTimer: NodeJS.Timeout | undefined;
  let generation = 0;
  let failures = 0;
  let paused = false;
  let snapshot = false;
  let sawHeader = false;
  let snapshotLines: string[] = [];
  // 消息处理队列（见 enqueue）
  let applying: Promise<void> = Promise.resolve();
  let trackingAnnounced = false;

  const emit = (e: Omit<DeviceChangeEvent, 'at'>): void => {
    const event: DeviceChangeEvent = { ...e, at: isoNow(ctx) };
    for (const s of Array.from(subscribers)) {
      try {
        s(event);
      } catch (err) {
        ctx.log.error(`track subscriber error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };

  /** 每个跟踪进程只发一次 tracking（重启后的新进程重新发） */
  const announceTracking = (): void => {
    if (trackingAnnounced) return;
    trackingAnnounced = true;
    emit({ kind: 'tracking' });
  };

  const clearTimers = (): void => {
    if (restartTimer) clearTimeout(restartTimer);
    if (settleTimer) clearTimeout(settleTimer);
    restartTimer = undefined;
    settleTimer = undefined;
  };

  const stopTracking = (): void => {
    generation += 1;
    clearTimers();
    starting = false;
    const p = proc;
    proc = null;
    known.clear();
    failures = 0;
    paused = false;
    snapshot = false;
    sawHeader = false;
    snapshotLines = [];
    applying = Promise.resolve();
    trackingAnnounced = false;
    if (p) void p.kill().catch(() => undefined);
  };

  const removeKnown = (serial: string): void => {
    const prev = known.get(serial);
    known.delete(serial);
    if (prev) {
      emit({ kind: 'removed', device: prev });
      ctx.deviceLost(serial);
    }
  };

  const applyLine = async (line: string): Promise<void> => {
    const tokens = line.trim().split(/\s+/);
    const serial = tokens[0];
    const state = tokens[1];
    if (!serial) return;
    if (state === undefined) {
      // 只有 serial 的行 = 设备移除
      removeKnown(serial);
      return;
    }
    if (!isCodeOf(DEVICE_STATE_CODES, state)) {
      // 未知状态词（如 authorizing）：忽略，等下一行给出正式状态
      ctx.log.warn(`track-devices: 忽略未知状态的行：${line}`);
      return;
    }
    const prev = known.get(serial);
    let model = prev?.model ?? '';
    let product = prev?.product ?? '';
    let address = prev?.address;
    // 与 adb-devices 合并型号信息；失败则沿用上次已知值
    let listed: boolean | null = null;
    try {
      const all = await list();
      const found = all.find((d) => d.serial === serial);
      listed = found !== undefined;
      if (found) {
        model = found.model;
        product = found.product;
        address = found.address;
      }
    } catch {
      // 合并失败不影响事件
    }
    // 跟踪器报它离开了 device，而 devices -l 已经不列它：它已被移除。
    // adb 在设备断开后只补发一帧设备列表（以空帧收尾），不单独通知移除了谁。
    // mDNS 自动连接的传输被并入同机的 ip:port 连接时（列表里不再有它）同样按移除处理，否则会以空型号重新出现。
    if (listed === false && (state !== 'device' || isMdnsServiceSerial(serial))) {
      removeKnown(serial);
      return;
    }
    const device = makeDevice({ serial, state, model, product, ...(address ? { address } : {}) });
    known.set(serial, device);
    emit({ kind: prev ? 'changed' : 'added', device });
    if (device.state !== 'device') ctx.deviceLost(serial);
  };

  /** 空帧（设备列表结束标记）之后的对账：以 devices -l 为准移除已经不在列表里的设备。查询失败则保持现状 */
  const reconcileRemoved = async (): Promise<void> => {
    let current: Device[];
    try {
      current = await list();
    } catch {
      return;
    }
    for (const serial of Array.from(known.keys())) {
      if (!current.some((d) => d.serial === serial)) removeKnown(serial);
    }
  };

  /** 消息逐条串行处理：真机连接 / 断开时 offline 与 device 两条消息紧挨着到，并行处理不保证先后 */
  const enqueue = (gen: number, task: () => Promise<void>): void => {
    applying = applying
      .then(() => (gen === generation ? task() : undefined))
      .catch((err: unknown) => {
        ctx.log.error(`track-devices 处理消息失败：${err instanceof Error ? err.message : String(err)}`);
      });
  };

  const onExit = (gen: number, info: { exitCode: number | null }): void => {
    if (gen !== generation) return;
    proc = null;
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = undefined;
    if (ctx.disposed.value) return;
    if (info.exitCode === null && !sawHeader) {
      // 进程未能启动（等同启动失败）：不重试，直接「未跟踪」
      paused = true;
      ctx.log.warn(`track-devices 启动失败（DEV_TRACK_UNAVAILABLE）`);
      emit({ kind: 'untracked' });
      return;
    }
    // 稳定运行超过 trackStable 后的退出不计入「连续失败」；否则累加
    if (Date.now() - procStartedAt >= ctx.timeouts.trackStable) failures = 0;
    failures += 1;
    const backoff = ctx.timeouts.trackBackoff;
    if (failures >= backoff.length) {
      paused = true;
      ctx.log.warn(`track-devices 连续失败 ${failures} 次后暂停（DEV_TRACK_UNAVAILABLE）`);
      emit({ kind: 'untracked' });
      return;
    }
    const delay = backoff[Math.min(failures, backoff.length) - 1];
    ctx.log.warn(`track-devices 退出（exit=${info.exitCode ?? 'null'}），${delay} ms 后重启`);
    restartTimer = setTimeout(() => {
      restartTimer = undefined;
      void start();
    }, delay);
    restartTimer.unref?.();
  };

  const framer = new TrackerFramer();

  const onMessage = (gen: number, line: string): void => {
    if (line.trim() === 'List of devices attached') {
      snapshot = true;
      sawHeader = true;
      snapshotLines = [];
      scheduleSettle(gen);
      return;
    }
    if (line.startsWith('*')) return;
    if (line.length === 0) {
      // 空帧 = 设备列表结束标记（经典格式里是空行）：adb 不单独通知移除了谁，以 devices -l 为准对账
      if (!snapshot) enqueue(gen, reconcileRemoved);
      return;
    }
    if (snapshot) {
      snapshotLines.push(line);
      scheduleSettle(gen);
      return;
    }
    enqueue(gen, () => applyLine(line));
  };

  const onLine = (gen: number, raw: string): void => {
    if (gen !== generation) return;
    for (const message of framer.push(raw)) onMessage(gen, message);
    // 探测期：有输出就推迟经典格式回退（回退只在真正的静默后发生）
    if (framer.mode === 'probe') scheduleSettle(gen);
  };

  // 输出静默 trackSettle ms 后触发：带表头（首轮快照没有结束标记）= 快照结束；
  // 不带表头（真实 adb track-devices 没有表头）= 进程已在正常跟踪。两种情况都随后发出 tracking
  const scheduleSettle = (gen: number): void => {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      if (gen !== generation) return;
      // 探测静默超时：没凑齐任何帧 → 经典格式，攒住的原始行逐行重放（可能带表头，走快照流程）
      for (const message of framer.settle()) onMessage(gen, message);
      if (!snapshot) {
        announceTracking();
        return;
      }
      snapshot = false;
      const lines = snapshotLines;
      snapshotLines = [];
      void (async () => {
        for (const l of lines) await applyLine(l);
        if (gen !== generation) return;
        announceTracking();
      })();
    }, ctx.timeouts.trackSettle);
    settleTimer.unref?.();
  };

  let starting = false;
  let procStartedAt = 0;

  const start = async (): Promise<void> => {
    if (proc || starting || restartTimer || paused || ctx.disposed.value) return;
    if (subscribers.size === 0) return;
    // 串行化启动：并发订阅只触发一次 spawn
    starting = true;
    const gen = generation;
    let adb: string;
    try {
      adb = await ctx.adb();
    } catch (err) {
      starting = false;
      // adb 不可用：不启动、不重试，直接「未跟踪」（PRD 4.1.4）
      paused = true;
      ctx.log.warn(`track-devices 未启动：${err instanceof Error ? err.message : String(err)}（DEV_TRACK_UNAVAILABLE）`);
      emit({ kind: 'untracked' });
      return;
    }
    starting = false;
    if (gen !== generation || subscribers.size === 0) return;
    procStartedAt = Date.now();
    try {
      proc = ctx.runner.spawn({
        cmd: adb,
        args: ['track-devices'],
        onStdoutLine: (line) => onLine(gen, line),
        onStderrLine: (line) => ctx.log.warn(`track-devices stderr: ${line}`),
      });
    } catch (err) {
      paused = true;
      ctx.log.error(`track-devices 启动失败：${err instanceof Error ? err.message : String(err)}`);
      emit({ kind: 'untracked' });
      return;
    }
    const current = proc;
    trackingAnnounced = false;
    void current.started
      .then(() => {
        if (gen !== generation) return;
        scheduleSettle(gen);
      })
      .catch((err: Error) => {
        if (gen !== generation) return;
        proc = null;
        paused = true;
        ctx.log.warn(`track-devices 启动失败：${err.message}（DEV_TRACK_UNAVAILABLE）`);
        emit({ kind: 'untracked' });
      });
    void current.exited.then((info) => onExit(gen, info));
  };

  function track(onEvent: (e: DeviceChangeEvent) => void): () => void {
    subscribers.add(onEvent);
    // 暂停后再次订阅 → 重新尝试（环境检测通过后的恢复入口）
    if (paused && subscribers.size > 0) {
      paused = false;
      failures = 0;
    }
    void start();
    return () => {
      subscribers.delete(onEvent);
      if (subscribers.size === 0) stopTracking();
    };
  }

  // ---- detail ------------------------------------------------------------
  async function detail(serial: string): Promise<DeviceDetail> {
    assertNonEmptyString(serial, 'serial');
    const devices = await list();
    const device = devices.find((d) => d.serial === serial);
    if (!device) throw new CoreError('DEV_SERIAL_NOT_FOUND', `设备 ${serial} 不在当前设备列表中`, { serial });
    if (device.state === 'offline') throw new CoreError('DEV_STATE_OFFLINE', `设备 ${serial} 离线（offline）`, { serial });
    const what = '读取设备属性';
    const [propsRun, sizeRun] = await Promise.all([
      runAdb(ctx, ['-s', serial, 'shell', 'getprop'], { timeoutMs: ctx.timeouts.getprop, timeoutCode: 'DEV_PROPS_TIMEOUT', what }),
      runAdb(ctx, ['-s', serial, 'shell', 'wm', 'size'], { timeoutMs: ctx.timeouts.wmSize, timeoutCode: 'DEV_PROPS_TIMEOUT', what }),
    ]);
    const combined = `${propsRun.stderr}\n${sizeRun.stderr}`;
    if (propsRun.exitCode !== 0 || sizeRun.exitCode !== 0) {
      if (/unauthorized/i.test(combined)) {
        throw new CoreError('DEV_STATE_UNAUTHORIZED', `设备 ${serial} 未授权：请在设备上允许 USB 调试`, { serial });
      }
      if (/offline/i.test(combined)) {
        throw new CoreError('DEV_STATE_OFFLINE', `设备 ${serial} 离线（offline）`, { serial });
      }
    }
    const rawProps = parseGetprop(propsRun.stdout);
    if (rawProps.length === 0 && propsRun.exitCode !== 0) {
      throw new CoreError('SYS_INTERNAL_ERROR', `getprop 退出码 ${propsRun.exitCode}：${propsRun.stderr.trim()}`, {
        exitCode: propsRun.exitCode,
        raw: propsRun.stderr.trim(),
      });
    }
    // summary 按键从解析结果取值，不受 properties 的重排（常见属性在前）影响
    const get = (key: string): string => rawProps.find((p) => p.key === key)?.value ?? '';
    return {
      serial,
      summary: {
        model: get('ro.product.model'),
        brand: get('ro.product.brand'),
        androidVersion: get('ro.build.version.release'),
        sdkLevel: get('ro.build.version.sdk'),
        resolution: sizeRun.exitCode === 0 ? parseWmSize(sizeRun.stdout) : null,
      },
      // 每条附中文名（仅常见属性）与分组，常见属性在前（契约 §3.4.4；设备没返回的键不补占位）
      properties: annotateProperties(rawProps),
    };
  }

  const emitConnection = (params: {
    action: 'connect' | 'disconnect' | 'tcpip' | 'usb';
    host: string;
    port: number;
    serial: string | null;
    ok: boolean;
    message: string | null;
  }): void => {
    ctx.events.emit(createActivityEvent('connection', ctx.source, isoNow(ctx), params.serial, params));
  };

  /** 轮询 devices -l 直到 serial 以 device 状态出现，或超时（真实时间计） */
  const waitForDevice = async (serial: string, timeoutMs: number): Promise<Device | null> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = (await list().catch(() => [] as Device[])).find((d) => d.serial === serial && d.state === 'device');
      if (found) return found;
      if (Date.now() >= deadline) return null;
      await sleep(ctx.timeouts.pollInterval);
    }
  };

  // ---- connect -----------------------------------------------------------
  async function connect(params: { host: string; port: number }): Promise<ConnectResult> {
    const { host, port } = validateHostPort(params.host, params.port);
    const address = `${host}:${port}`;
    let message: string | null = null;
    try {
      const r = await runAdb(ctx, ['connect', address], {
        timeoutMs: ctx.timeouts.connect,
        timeoutCode: 'DEV_CONNECT_TIMEOUT',
        what: `连接 ${address}`,
      });
      const text = `${r.stdout}\n${r.stderr}`;
      const outcome = classifyConnectOutput(text);
      if (outcome === 'unpaired') {
        throw new CoreError('DEV_CONNECT_UNPAIRED', `连接 ${address} 失败：设备未配对（failed to authenticate）`, { host, port, raw: text.trim() });
      }
      if (outcome === 'failed' || r.exitCode !== 0) {
        throw new CoreError('DEV_CONNECT_FAILED', `连接 ${address} 失败：${(r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(0, 500)}`, {
          host,
          port,
          exitCode: r.exitCode,
          raw: text.trim().slice(0, 2000),
        });
      }
      const device = await waitForDevice(address, ctx.timeouts.waitOnline);
      const state = device?.state ?? 'offline';
      if (!device) message = '设备尚未上线';
      const result: ConnectResult = { ok: true, serial: address, host, port, state, ...(message ? { message } : {}) };
      emitConnection({ action: 'connect', host, port, serial: address, ok: true, message });
      return result;
    } catch (err) {
      if (err instanceof CoreError && err.code.startsWith('DEV_CONNECT')) {
        emitConnection({ action: 'connect', host, port, serial: null, ok: false, message: err.message });
      }
      throw err;
    }
  }

  // ---- disconnect --------------------------------------------------------
  async function disconnect(params: { host?: string; port?: number; all?: boolean }): Promise<DisconnectResult> {
    const all = params.all === true;
    let target = 'all';
    let host = '';
    let port = 0;
    if (all) {
      target = 'all';
    } else {
      if (!params.host || params.port === undefined) {
        throw argError('host', '既未指定 all=true，也未给出 host + port');
      }
      ({ host, port } = validateHostPort(params.host, params.port));
      target = `${host}:${port}`;
    }
    const args = all ? ['disconnect'] : ['disconnect', target];
    try {
      // 同机的 mDNS 自动连接传输一并断开（按服务名断，真机验证有效且 adb 不会自行重连）：
      // 只断 ip:port 那条时，adb 服务自己连上的那条会顶上来，设备看起来「断不开」。
      // 只在最近的列表里见过自动连接的设备时才多查一次（常规路径不多调 adb）
      let twins: string[] = [];
      if (!all && mdnsSeen) {
        twins = await list({ collapse: false }).then(
          (ds) => ds.filter((d) => isMdnsServiceSerial(d.serial) && isTwinAddress(d.address, target)).map((d) => d.serial),
          () => [] as string[],
        );
        for (const serial of twins) {
          await runAdb(ctx, ['disconnect', serial], {
            timeoutMs: ctx.timeouts.disconnect,
            timeoutCode: 'DEV_DISCONNECT_FAILED',
            what: `断开自动连接的传输 ${serial}`,
          });
        }
      }
      const r = await runAdb(ctx, args, {
        timeoutMs: ctx.timeouts.disconnect,
        timeoutCode: 'DEV_DISCONNECT_FAILED',
        what: `断开 ${target}`,
      });
      const text = `${r.stdout}\n${r.stderr}`;
      // 自动连接的传输已按服务名断掉时，再按地址断一次只会得到「no such device」：同样按幂等成功处理
      if (r.exitCode !== 0 && !isNotConnected(text) && twins.length === 0) {
        throw new CoreError('DEV_DISCONNECT_FAILED', `断开 ${target} 失败：${(r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(0, 500)}`, {
          target,
          exitCode: r.exitCode,
          raw: text.trim().slice(0, 2000),
        });
      }
      const message = isNotConnected(text) ? `${target} 未连接（幂等成功）` : undefined;
      const result: DisconnectResult = { ok: true, target, ...(message ? { message } : {}) };
      emitConnection({ action: 'disconnect', host, port, serial: all ? null : target, ok: true, message: message ?? null });
      return result;
    } catch (err) {
      if (err instanceof CoreError && err.code === 'DEV_DISCONNECT_FAILED') {
        emitConnection({ action: 'disconnect', host, port, serial: all ? null : target, ok: false, message: err.message });
      }
      throw err;
    }
  }

  // ---- tcpip -------------------------------------------------------------
  async function tcpip(params: { serial: string; port?: number }): Promise<TcpipResult> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const port = assertInteger(params.port ?? DEFAULTS.tcpipPort, 'port', DEFAULTS.tcpipPortMin, DEFAULTS.portMax);
    // 设备通用错误（DEV_SERIAL_NOT_FOUND / DEV_STATE_*）原样透传
    const device = await ctx.assertDeviceReady(serial);
    if (device.transport !== 'usb') {
      throw new CoreError('DEV_TCPIP_NOT_USB', `设备 ${serial} 不是 USB 设备，无法切换 TCP 端口`, { serial, transport: device.transport });
    }
    try {
      const r = await runAdb(ctx, ['-s', serial, 'tcpip', String(port)], {
        timeoutMs: ctx.timeouts.tcpip,
        timeoutCode: 'DEV_TCPIP_FAILED',
        what: `切换 TCP 端口 ${serial}`,
      });
      if (r.exitCode !== 0) {
        throw new CoreError('DEV_TCPIP_FAILED', `adb tcpip ${port} 失败：${(r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(0, 500)}`, {
          serial,
          port,
          exitCode: r.exitCode,
          raw: `${r.stdout}\n${r.stderr}`.trim().slice(0, 2000),
        });
      }
      const reappeared = await waitForDevice(serial, ctx.timeouts.waitReappear);
      if (!reappeared) {
        throw new CoreError('DEV_TCPIP_REAPPEAR_TIMEOUT', `设备 ${serial} 在 ${ctx.timeouts.waitReappear} ms 内未重新出现`, { serial, port });
      }
      const result: TcpipResult = { ok: true, serial, port, transport: 'tcp' };
      emitConnection({ action: 'tcpip', host: '', port, serial, ok: true, message: null });
      return result;
    } catch (err) {
      if (err instanceof CoreError && err.code.startsWith('DEV_TCPIP')) {
        emitConnection({ action: 'tcpip', host: '', port, serial, ok: false, message: err.message });
      }
      throw err;
    }
  }

  // ---- usb ---------------------------------------------------------------
  async function usb(params: { serial: string }): Promise<UsbSwitchResult> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    await ctx.assertDeviceReady(serial);
    try {
      const r = await runAdb(ctx, ['-s', serial, 'usb'], {
        timeoutMs: ctx.timeouts.usb,
        timeoutCode: 'DEV_USB_SWITCH_FAILED',
        what: `切回 USB ${serial}`,
      });
      if (r.exitCode !== 0) {
        throw new CoreError('DEV_USB_SWITCH_FAILED', `adb usb 失败：${(r.stderr.trim() || r.stdout.trim() || `退出码 ${r.exitCode}`).slice(0, 500)}`, {
          serial,
          exitCode: r.exitCode,
          raw: `${r.stdout}\n${r.stderr}`.trim().slice(0, 2000),
        });
      }
    } catch (err) {
      if (err instanceof CoreError && err.code === 'DEV_USB_SWITCH_FAILED') {
        emitConnection({ action: 'usb', host: '', port: 0, serial, ok: false, message: err.message });
      }
      throw err;
    }
    emitConnection({ action: 'usb', host: '', port: 0, serial, ok: true, message: null });
    return { ok: true, serial };
  }

  async function dispose(): Promise<void> {
    stopTracking();
    subscribers.clear();
  }

  return { list, track, detail, connect, disconnect, tcpip, usb, dispose };
}
