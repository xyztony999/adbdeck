// 设备能力（契约 §4.4.2）：list / track / detail / connect / disconnect / tcpip / usb。
// 纯解析函数全部导出以便单测；adb 原始输出止步于本文件的解析器（防腐层）。

import { DEFAULTS } from './constants';
import { CoreError, argError } from './errors';
import { DEVICE_STATE_CODES, isCodeOf } from './enums';
import type { DeviceStateCode, DeviceTransportCode } from './enums';
import { createActivityEvent } from './events';
import { assertInteger, assertNonEmptyString, isoNow, runAdb, sleep, type CoreContext } from './context';
import type { LongProcess } from './runner';
import type {
  ConnectionMode,
  ConnectResult,
  Device,
  DeviceChangeEvent,
  DeviceDetail,
  DeviceProperty,
  DisconnectResult,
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
}

export function transportOf(serial: string): DeviceTransportCode {
  return serial.includes(':') ? 'tcp' : 'usb';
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
  };
}

/** 连接方式值对象：tcp 设备的 host / port 取自 serial */
export function connectionModeOf(device: Pick<Device, 'serial' | 'connectionMode'>): ConnectionMode {
  if (device.connectionMode === 'usb') return { mode: 'usb', host: null, port: null };
  const idx = device.serial.lastIndexOf(':');
  const host = idx > 0 ? device.serial.slice(0, idx) : device.serial;
  const port = idx > 0 ? Number(device.serial.slice(idx + 1)) : null;
  return { mode: device.connectionMode, host, port: Number.isInteger(port) ? port : null };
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

/** `adb shell getprop` 行：`[key]: [value]` */
export function parseGetprop(text: string): DeviceProperty[] {
  const props: DeviceProperty[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.length === 0) continue;
    const match = /^\[(.+)\]: \[(.*)\]$/.exec(line);
    if (!match) continue;
    props.push({ key: match[1], value: match[2] });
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
  return /not connected/i.test(text);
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
  async function list(): Promise<Device[]> {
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
    return devices;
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
    if (p) void p.kill().catch(() => undefined);
  };

  const applyLine = async (line: string): Promise<void> => {
    const tokens = line.trim().split(/\s+/);
    const serial = tokens[0];
    const state = tokens[1];
    if (!serial) return;
    if (state === undefined) {
      // 只有 serial 的行 = 设备移除
      const prev = known.get(serial);
      known.delete(serial);
      if (prev) {
        emit({ kind: 'removed', device: prev });
        ctx.deviceLost(serial);
      }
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
    // 与 adb-devices 合并型号信息；失败则沿用上次已知值
    try {
      const all = await list();
      const found = all.find((d) => d.serial === serial);
      if (found) {
        model = found.model;
        product = found.product;
      }
    } catch {
      // 合并失败不影响事件
    }
    const device = makeDevice({ serial, state, model, product });
    known.set(serial, device);
    emit({ kind: prev ? 'changed' : 'added', device });
    if (device.state !== 'device') ctx.deviceLost(serial);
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

  const onLine = (gen: number, line: string): void => {
    if (gen !== generation) return;
    if (line.trim() === 'List of devices attached') {
      snapshot = true;
      sawHeader = true;
      snapshotLines = [];
      scheduleSettle(gen);
      return;
    }
    if (line.length === 0 || line.startsWith('*')) return;
    if (snapshot) {
      snapshotLines.push(line);
      scheduleSettle(gen);
      return;
    }
    void applyLine(line);
  };

  // 首轮快照没有结束标记：输出静默 trackSettle ms 视为快照结束，随后发出 tracking
  const scheduleSettle = (gen: number): void => {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      if (gen !== generation || !snapshot) return;
      snapshot = false;
      const lines = snapshotLines;
      snapshotLines = [];
      void (async () => {
        for (const l of lines) await applyLine(l);
        if (gen !== generation) return;
        emit({ kind: 'tracking' });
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
    void current.started.catch((err: Error) => {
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
    const properties = parseGetprop(propsRun.stdout);
    if (properties.length === 0 && propsRun.exitCode !== 0) {
      throw new CoreError('SYS_INTERNAL_ERROR', `getprop 退出码 ${propsRun.exitCode}：${propsRun.stderr.trim()}`, {
        exitCode: propsRun.exitCode,
        raw: propsRun.stderr.trim(),
      });
    }
    const get = (key: string): string => properties.find((p) => p.key === key)?.value ?? '';
    return {
      serial,
      summary: {
        model: get('ro.product.model'),
        brand: get('ro.product.brand'),
        androidVersion: get('ro.build.version.release'),
        sdkLevel: get('ro.build.version.sdk'),
        resolution: sizeRun.exitCode === 0 ? parseWmSize(sizeRun.stdout) : null,
      },
      properties,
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
      const r = await runAdb(ctx, args, {
        timeoutMs: ctx.timeouts.disconnect,
        timeoutCode: 'DEV_DISCONNECT_FAILED',
        what: `断开 ${target}`,
      });
      const text = `${r.stdout}\n${r.stderr}`;
      if (r.exitCode !== 0 && !isNotConnected(text)) {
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
