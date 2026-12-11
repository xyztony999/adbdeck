// core.logcat.start / read —— 实时日志订阅（桌面端长驻）与有界读取（代理）（PRD 4.2.12 / 4.2.13 / 7.2，契约 §4.4.2）。
// 每设备 1 个活跃会话（新会话替换旧会话，endReason=replaced）；持续读取 stdout；环形缓冲 5 000 行；
// tag / level / pid 交给 logcat 参数，keyword 在核心内匹配；代理读取 ≤ 1 000 行且 ≤ 5 s。

import { DEFAULTS, ID_PREFIX, LIMITS } from './constants';
import { assertNonEmptyString, isoNow, type CoreContext } from './context';
import { CoreError } from './errors';
import { isCodeOf, LOG_LEVEL_CODES } from './enums';
import { newId } from './events';
import { isRunnerError, type ExitInfo, type LongProcess, type RunnerError } from './runner';
import type { LogcatEndReasonCode, LogLevelCode } from './enums';
import type { LogcatFilters, LogcatHandle, LogcatLine, LogcatReadResult, LogcatSession } from './types';

/** `logcat -v time` 行（契约 mcp §4.2.12 / API-7 设计注记）：`MM-DD HH:MM:SS.mmm L/Tag( PID): message`——level 在前、pid 在括号内，非 threadtime 的 `PID L Tag: message` */
const LINE_RE = /^(\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\s+([VDIWEF])\/(.*?)\(\s*(\d+)\s*\):\s(.*)$/;

const LEVEL_RANK: Record<LogLevelCode, number> = { V: 0, D: 1, I: 2, W: 3, E: 4, F: 5 };

export function parseLogcatLine(line: string, year: number): LogcatLine | null {
  const m = LINE_RE.exec(line);
  if (!m) return null;
  const [mm, dd] = m[1].slice(0, 5).split('-');
  const clock = m[1].slice(6);
  return {
    time: `${year}-${mm}-${dd}T${clock}`,
    level: m[2] as LogLevelCode,
    tag: m[3],
    pid: Number(m[4]),
    message: m[5],
  };
}

/** 过滤条件 → logcat 参数：`-v time [--pid=<pid>] [<tag>[:<level>] …] [*:<levelMin>]`；tail 为有界读取追加的 `-t N` */
export function buildLogcatArgs(filters: LogcatFilters, tail?: number): string[] {
  const args: string[] = ['-v', 'time'];
  if (tail !== undefined) args.push('-t', String(tail));
  if (filters.pid !== undefined) args.push(`--pid=${filters.pid}`);
  for (const tag of filters.tags ?? []) args.push(tag);
  if (filters.levelMin) args.push(`*:${filters.levelMin}`);
  return args;
}

/** 核心内过滤：levelMin 与 keyword（tag / pid 已交给 logcat） */
export function lineMatches(line: LogcatLine, filters: LogcatFilters): boolean {
  if (filters.levelMin && LEVEL_RANK[line.level] < LEVEL_RANK[filters.levelMin]) return false;
  if (filters.keyword && filters.keyword.length > 0 && !`${line.tag}: ${line.message}`.includes(filters.keyword)) return false;
  return true;
}

/** 过滤条件 / 有界读取参数校验：LOG_ARG_INVALID；返回归一后的过滤条件 */
export function validateLogcatArgs(filters: LogcatFilters | undefined, maxLines: number, durationMs: number): LogcatFilters {
  const f = filters ?? {};
  if (f.levelMin !== undefined && !isCodeOf(LOG_LEVEL_CODES, f.levelMin)) {
    throw new CoreError('LOG_ARG_INVALID', `levelMin 非法：${String(f.levelMin)}（须为 V/D/I/W/E/F）`, { field: 'levelMin' });
  }
  if (f.pid !== undefined && (!Number.isInteger(f.pid) || (f.pid as number) <= 0)) {
    throw new CoreError('LOG_ARG_INVALID', 'pid 须为正整数', { field: 'pid' });
  }
  if (f.tags !== undefined && (!Array.isArray(f.tags) || f.tags.some((t) => typeof t !== 'string' || t.trim().length === 0))) {
    throw new CoreError('LOG_ARG_INVALID', 'tags 须为非空字符串数组（tag 或 tag:level）', { field: 'tags' });
  }
  if (f.keyword !== undefined && typeof f.keyword !== 'string') {
    throw new CoreError('LOG_ARG_INVALID', 'keyword 须为字符串', { field: 'keyword' });
  }
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > LIMITS.logcatReadMaxLines) {
    throw new CoreError('LOG_ARG_INVALID', `maxLines 须为 1–${LIMITS.logcatReadMaxLines} 的整数`, { field: 'maxLines', maxLines });
  }
  if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > LIMITS.logcatReadMaxDurationMs) {
    throw new CoreError('LOG_ARG_INVALID', `durationMs 须为 1–${LIMITS.logcatReadMaxDurationMs} 的整数`, { field: 'durationMs', durationMs });
  }
  return { ...f };
}

/** 读取会话的进程终态（绕开 TS 对对象属性的收窄） */
function exitState(s: Session): { startError: RunnerError | null; exitInfo: ExitInfo | null } {
  return { startError: s.startError, exitInfo: s.exitInfo };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

interface Session {
  readonly serial: string;
  /** 当前会话记录（结束 / 更新过滤时整体替换） */
  session: LogcatSession;
  proc: LongProcess | null;
  /** 进程代数：重启后忽略旧进程的回调 */
  procGen: number;
  buffer: LogcatLine[];
  dropped: number;
  batch: LogcatLine[];
  batchTimer: NodeJS.Timeout | undefined;
  readonly onLines: (lines: LogcatLine[], dropped: number) => void;
  readonly onEnded: ((session: LogcatSession) => void) | undefined;
  ending: boolean;
  endReason: LogcatEndReasonCode | null;
  stopRequested: boolean;
  stderrTail: string[];
  startError: RunnerError | null;
  exitInfo: ExitInfo | null;
  /** 首行到达或进程退出 / 启动失败时 resolve */
  readonly ready: Promise<void>;
  resolveReady: () => void;
}

export function createLogcat(ctx: CoreContext) {
  const active = new Map<string, Session>();

  const flush = (s: Session): void => {
    if (s.batchTimer) clearTimeout(s.batchTimer);
    s.batchTimer = undefined;
    if (s.batch.length === 0) return;
    const lines = s.batch;
    s.batch = [];
    try {
      s.onLines(lines, s.dropped);
    } catch (err) {
      ctx.log.error(`logcat onLines handler error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const scheduleFlush = (s: Session): void => {
    if (s.batch.length >= LIMITS.logcatBatchLines) {
      flush(s);
      return;
    }
    if (s.batchTimer) return;
    s.batchTimer = setTimeout(() => flush(s), LIMITS.logcatBatchMs);
    s.batchTimer.unref?.();
  };

  const pushLine = (s: Session, line: LogcatLine): void => {
    s.buffer.push(line);
    if (s.buffer.length > LIMITS.logcatBufferLines) {
      s.buffer.shift();
      s.dropped += 1;
      s.session = { ...s.session, droppedLines: s.dropped };
    }
    if (!lineMatches(line, s.session.filters)) return;
    s.batch.push(line);
    scheduleFlush(s);
  };

  const endSession = async (s: Session, reason: LogcatEndReasonCode): Promise<LogcatSession> => {
    if (s.ending) return s.session;
    s.ending = true;
    s.endReason = reason;
    flush(s);
    const proc = s.proc;
    s.proc = null;
    s.procGen += 1;
    if (proc) await proc.kill().catch(() => undefined);
    s.session = { ...s.session, endedAt: isoNow(ctx), endReason: reason };
    if (active.get(s.serial) === s) active.delete(s.serial);
    s.resolveReady();
    try {
      s.onEnded?.(s.session);
    } catch (err) {
      ctx.log.error(`logcat onEnded handler error: ${err instanceof Error ? err.message : String(err)}`);
    }
    return s.session;
  };

  const spawnFailureToCore = (err: RunnerError): CoreError =>
    err.causeCode === 'ENOENT'
      ? new CoreError('ADB_ENV_NOT_FOUND', `未找到 adb：${err.message}`, { cause: err.message })
      : new CoreError('LOG_START_FAILED', `logcat 启动失败：${err.message}`, { cause: err.message });

  /** 启动 / 重启 logcat 进程，并在首行到达或进程退出前判定启动失败（LOG_START_FAILED） */
  const startProcess = async (s: Session, tail?: number): Promise<void> => {
    const adb = await ctx.adb();
    const gen = ++s.procGen;
    s.stderrTail = [];
    s.startError = null;
    s.exitInfo = null;
    s.stopRequested = false;
    let proc: LongProcess;
    try {
      proc = ctx.runner.spawn({
        cmd: adb,
        args: ['-s', s.serial, 'logcat', ...buildLogcatArgs(s.session.filters, tail)],
        onStdoutLine: (line) => {
          if (s.procGen !== gen) return;
          const parsed = parseLogcatLine(line, new Date(ctx.now()).getFullYear());
          if (parsed) pushLine(s, parsed);
          s.resolveReady();
        },
        onStderrLine: (line) => {
          if (s.procGen !== gen) return;
          s.stderrTail.push(line);
          if (s.stderrTail.length > 20) s.stderrTail.shift();
        },
      });
    } catch (err) {
      throw isRunnerError(err) ? spawnFailureToCore(err) : new CoreError('LOG_START_FAILED', `logcat 启动失败：${err instanceof Error ? err.message : String(err)}`);
    }
    s.proc = proc;
    void proc.started.catch((err: RunnerError) => {
      if (s.procGen !== gen) return;
      s.startError = err;
      s.resolveReady();
    });
    void proc.exited.then((info) => {
      if (s.procGen !== gen) return;
      s.proc = null;
      s.exitInfo = info;
      s.resolveReady();
      if (!s.ending) void endSession(s, s.stopRequested ? 'stopped' : 'error');
    });
    // 首行到达、进程退出 / 启动失败，或静默超过 logcatStartSettle（缓冲为空时仍视为启动成功）
    await Promise.race([s.ready, sleep(ctx.timeouts.logcatStartSettle)]);
    // 经访问器读取：TS 的属性收窄看不到异步回调中的赋值
    const startError = exitState(s).startError;
    const exitInfo = exitState(s).exitInfo;
    if (startError) {
      await endSession(s, 'error');
      throw spawnFailureToCore(startError);
    }
    if (exitInfo && !s.stopRequested) {
      await endSession(s, 'error');
      const raw = s.stderrTail.join('\n').trim();
      if (/unauthorized/i.test(raw)) throw new CoreError('DEV_STATE_UNAUTHORIZED', `设备 ${s.serial} 未授权：请在设备上允许 USB 调试`, { serial: s.serial });
      if (/offline/i.test(raw)) throw new CoreError('DEV_STATE_OFFLINE', `设备 ${s.serial} 离线（offline）`, { serial: s.serial });
      throw new CoreError(
        'LOG_START_FAILED',
        `logcat 进程启动后立即退出（退出码 ${exitInfo.exitCode ?? 'null'}）${raw ? `：${raw.slice(0, 500)}` : ''}`,
        { raw: raw.slice(0, 2000) },
      );
    }
  };

  const createSession = (params: {
    serial: string;
    filters: LogcatFilters;
    onLines: (lines: LogcatLine[], dropped: number) => void;
    onEnded?: (session: LogcatSession) => void;
  }): Session => {
    const session: LogcatSession = {
      id: newId(ID_PREFIX.logcat),
      serial: params.serial,
      filters: params.filters,
      startedAt: isoNow(ctx),
      endedAt: null,
      endReason: null,
      droppedLines: 0,
    };
    let resolveReady: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    return {
      serial: params.serial,
      session,
      proc: null,
      procGen: 0,
      buffer: [],
      dropped: 0,
      batch: [],
      batchTimer: undefined,
      onLines: params.onLines,
      onEnded: params.onEnded,
      ending: false,
      endReason: null,
      stopRequested: false,
      stderrTail: [],
      startError: null,
      exitInfo: null,
      ready,
      resolveReady,
    };
  };

  const makeHandle = (s: Session): LogcatHandle => ({
    get session(): LogcatSession {
      return s.session;
    },
    async stop(): Promise<LogcatSession> {
      s.stopRequested = true;
      return endSession(s, 'stopped');
    },
    async updateFilters(filters: LogcatFilters): Promise<LogcatSession> {
      if (s.ending) throw new CoreError('SYS_ARG_INVALID', '日志会话已结束', { field: 'sessionId', sessionId: s.session.id });
      const next = validateLogcatArgs(filters, DEFAULTS.logcatReadLines, DEFAULTS.logcatReadDurationMs);
      const oldProc = s.proc;
      s.proc = null;
      s.procGen += 1;
      s.session = { ...s.session, filters: next };
      if (oldProc) await oldProc.kill().catch(() => undefined);
      await startProcess(s);
      return s.session;
    },
  });

  const replaceActive = async (serial: string): Promise<void> => {
    // INV-06：每设备 1 个活跃会话，新会话替换旧会话
    const prev = active.get(serial);
    if (prev) await endSession(prev, 'replaced');
  };

  async function start(params: {
    serial: string;
    filters?: LogcatFilters;
    onLines: (lines: LogcatLine[], dropped: number) => void;
    onEnded?: (session: LogcatSession) => void;
  }): Promise<LogcatHandle> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    if (typeof params.onLines !== 'function') throw new CoreError('SYS_ARG_INVALID', 'onLines 必须为函数', { field: 'onLines' });
    const filters = validateLogcatArgs(params.filters, DEFAULTS.logcatReadLines, DEFAULTS.logcatReadDurationMs);
    await ctx.assertDeviceReady(serial);
    await replaceActive(serial);
    const s = createSession({ serial, filters, onLines: params.onLines, onEnded: params.onEnded });
    active.set(serial, s);
    try {
      await startProcess(s);
    } catch (err) {
      active.delete(serial);
      throw err;
    }
    return makeHandle(s);
  }

  async function read(params: {
    serial: string;
    filters?: LogcatFilters;
    maxLines?: number;
    durationMs?: number;
  }): Promise<LogcatReadResult> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const maxLines = params.maxLines ?? DEFAULTS.logcatReadLines;
    const durationMs = params.durationMs ?? DEFAULTS.logcatReadDurationMs;
    const filters = validateLogcatArgs(params.filters, maxLines, durationMs);
    await ctx.assertDeviceReady(serial);
    await replaceActive(serial);
    const collected: LogcatLine[] = [];
    let overflowed = false;
    const s = createSession({
      serial,
      filters,
      onLines: (lines) => {
        for (const line of lines) {
          if (collected.length >= maxLines) {
            overflowed = true;
            break;
          }
          collected.push(line);
        }
      },
    });
    active.set(serial, s);
    let session: LogcatSession;
    try {
      // 有界读取追加 -t <maxLines>：logcat 先输出最新 N 行再持续输出，满足「最新若干行」语义
      await startProcess(s, maxLines);
      const deadline = Date.now() + durationMs;
      while (!s.ending && collected.length < maxLines && overflowed === false && Date.now() < deadline) {
        await sleep(Math.min(50, Math.max(1, deadline - Date.now())));
      }
    } finally {
      session = await endSession(s, s.ending ? (s.endReason ?? 'stopped') : 'stopped');
    }
    const truncated = overflowed || collected.length >= maxLines;
    return { session: session as LogcatSession, lines: collected.slice(0, maxLines), truncated };
  }

  ctx.onDeviceLost((serial) => {
    const s = active.get(serial);
    if (s) void endSession(s, 'device_lost');
  });

  async function dispose(): Promise<void> {
    await Promise.all(Array.from(active.values()).map((s) => endSession(s, 'host_exit')));
  }

  return { start, read, dispose };
}
