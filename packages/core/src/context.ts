// 核心内部上下文：执行器、事件汇、时钟、超时、日志、adb 懒解析与设备准入校验在能力模块间共享。
// 本文件不对外导出（对外只暴露 types.ts 的 Core 接口与各能力的纯解析函数）。

import { CoreError, argError, toCoreError, type ErrorCode } from './errors';
import type { ErrorDetails } from './errors';
import type { CoreLogger, Timeouts } from './types';
import type { EventSink } from './events';
import { isRunnerError, type RunOptions, type RunResult, type Runner, type RunnerError } from './runner';
import type { DgramSocketFactory } from './dgram';
import type { ActivitySourceCode, DeviceStateCode } from './enums';
import type { Device } from './types';

export interface CoreContext {
  readonly runner: Runner;
  /** UDP 套接字工厂：只供 core.wireless.discover 使用（P-06：测试注入 fake） */
  readonly dgram: DgramSocketFactory;
  readonly source: ActivitySourceCode;
  readonly events: EventSink;
  readonly now: () => number;
  readonly timeouts: Timeouts;
  readonly log: CoreLogger;
  /** 实例级 adb 路径覆盖（来自 core.instance.create 的 adbPath） */
  readonly adbPathOverride: string | undefined;
  /** 懒解析 adb 路径：首次调用设备能力时探测；不可用 → reject ADB_ENV_* */
  adb(): Promise<string>;
  /**
   * 设备准入（INV-07）：serial 不在列表 → DEV_SERIAL_NOT_FOUND；state 不在允许集合 → DEV_STATE_*。
   * 默认只允许 device；detail 可放宽。
   */
  assertDeviceReady(serial: string, opts?: { allow?: readonly DeviceStateCode[] }): Promise<Device>;
  /** 登记设备丢失清理回调（O-2） */
  onDeviceLost(handler: (serial: string) => void): void;
  /** 触发设备丢失清理（由 devices.track 调用） */
  deviceLost(serial: string): void;
  readonly disposed: { value: boolean };
}

export function isoNow(ctx: CoreContext): string {
  return new Date(ctx.now()).toISOString();
}

export function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw argError(field, `${field} 不能为空`);
  }
  return value;
}

export function assertInteger(value: unknown, field: string, min: number, max: number, code?: ErrorCode): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    const message = `${field} 须为 ${min}–${max} 的整数`;
    throw code ? new CoreError(code, message, { field, message }) : argError(field, message);
  }
  return value;
}

/** 执行器启动失败 → 核心错误码：adb 不存在 vs 不可执行 */
export function spawnFailureToCore(err: RunnerError): CoreError {
  if (err.causeCode === 'ENOENT') {
    return new CoreError('ADB_ENV_NOT_FOUND', `未找到 adb：${err.message}`, { cause: err.message });
  }
  return new CoreError('ADB_ENV_UNUSABLE', `adb 无法执行：${err.message}`, { cause: err.message, causeCode: err.causeCode });
}

export interface RunAdbOptions extends RunOptions {
  timeoutMs: number;
  /** 超过 timeoutMs 时的错误码 */
  timeoutCode: ErrorCode;
  /** 错误消息中的动作名（如「设备列表」） */
  what: string;
}

/** 统一的 adb 调用：解析路径 → 执行 → 启动失败 / 超时归一为 CoreError；退出码与输出交由调用方判断 */
export async function runAdb(ctx: CoreContext, args: string[], opts: RunAdbOptions): Promise<RunResult> {
  const adb = await ctx.adb();
  let result: RunResult;
  try {
    result = await ctx.runner.run(adb, args, opts);
  } catch (err) {
    throw isRunnerError(err) ? spawnFailureToCore(err) : toCoreError(err);
  }
  if (result.timedOut) {
    throw new CoreError(opts.timeoutCode, `${opts.what}超过 ${opts.timeoutMs} ms 未响应`, {
      timeoutMs: opts.timeoutMs,
      argv: result.argv,
    } as ErrorDetails);
  }
  return result;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, Math.max(0, ms));
    t.unref?.();
  });
}

/** 截断预览（按字符） */
export function preview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}…[${text.length - maxChars} more chars]`;
}

export function buildContext(deps: {
  runner: Runner;
  dgram: DgramSocketFactory;
  source: ActivitySourceCode;
  events: EventSink;
  now: () => number;
  timeouts: Timeouts;
  log: CoreLogger;
  adbPathOverride: string | undefined;
  detectAdb: () => Promise<{ ok: boolean; path: string | null; error: { code: ErrorCode; message: string } | null }>;
  listDevices: () => Promise<Device[]>;
}): CoreContext {
  let cachedAdb: string | null = null;
  const lostHandlers = new Set<(serial: string) => void>();
  const disposed = { value: false };

  return {
    runner: deps.runner,
    dgram: deps.dgram,
    source: deps.source,
    events: deps.events,
    now: deps.now,
    timeouts: deps.timeouts,
    log: deps.log,
    adbPathOverride: deps.adbPathOverride,
    disposed,
    async adb(): Promise<string> {
      if (cachedAdb) return cachedAdb;
      const env = await deps.detectAdb();
      if (!env.ok || !env.path) {
        const err = env.error ?? { code: 'ADB_ENV_NOT_FOUND' as const, message: '未找到 adb' };
        throw new CoreError(err.code, err.message);
      }
      cachedAdb = env.path;
      return cachedAdb;
    },
    async assertDeviceReady(serial, opts = {}) {
      assertNonEmptyString(serial, 'serial');
      const devices = await deps.listDevices();
      const device = devices.find((d) => d.serial === serial);
      if (!device) {
        throw new CoreError('DEV_SERIAL_NOT_FOUND', `设备 ${serial} 不在当前设备列表中`, { serial });
      }
      const allowed = opts.allow ?? ['device'];
      if (!allowed.includes(device.state)) {
        if (device.state === 'offline') {
          throw new CoreError('DEV_STATE_OFFLINE', `设备 ${serial} 离线（offline）`, { serial, state: device.state });
        }
        if (device.state === 'unauthorized') {
          throw new CoreError('DEV_STATE_UNAUTHORIZED', `设备 ${serial} 未授权：请在设备上允许 USB 调试`, { serial, state: device.state });
        }
        throw new CoreError('DEV_STATE_OFFLINE', `设备 ${serial} 处于 ${device.state} 状态，不可操作`, { serial, state: device.state });
      }
      return device;
    },
    onDeviceLost(handler) {
      lostHandlers.add(handler);
    },
    deviceLost(serial) {
      for (const handler of Array.from(lostHandlers)) {
        try {
          handler(serial);
        } catch (err) {
          deps.log.error(`device-lost cleanup failed for ${serial}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    },
  };
}
