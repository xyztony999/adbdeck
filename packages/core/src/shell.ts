// core.shell.run / cancel —— 命令执行（双投递对象，PRD 4.2.10 / 7.3 / 7.4，契约 §4.4.2）。
// 每设备：并发短命令上限 4、排队上限 32（FIFO，超出 CMD_QUEUE_FULL）；stdout / stderr 各截断至 1 MB；
// 超时与取消不 reject，而以 status=timeout / cancelled 的记录返回；设备丢失 → failed（stderr 注明 device lost）。

import { CoreError, toCoreError } from './errors';
import { createActivityEvent, newId } from './events';
import { isRunnerError, type RunResult } from './runner';
import { assertNonEmptyString, isoNow, preview, spawnFailureToCore, type CoreContext } from './context';
import { DEFAULTS, ID_PREFIX, LIMITS } from './constants';
import type { CommandStatusCode, OutputStreamCode } from './enums';
import type { CommandRecord } from './types';

export interface ShellRunParams {
  serial: string;
  command: string;
  timeoutMs?: number;
  onOutput?: (chunk: { stream: OutputStreamCode; text: string }) => void;
  onStart?: (record: CommandRecord) => void;
  signal?: AbortSignal;
}

/** 命令字符串校验：CMD_ARG_EMPTY / CMD_ARG_TOO_LONG；返回原始命令 */
export function validateCommand(command: unknown): string {
  if (typeof command !== 'string' || command.trim().length === 0) {
    throw new CoreError('CMD_ARG_EMPTY', '命令字符串不能为空', { field: 'command' });
  }
  if (command.length > LIMITS.commandLength) {
    throw new CoreError('CMD_ARG_TOO_LONG', `命令超过 ${LIMITS.commandLength} 个字符（当前 ${command.length}）`, {
      field: 'command',
      length: command.length,
    });
  }
  return command;
}

/** timeoutMs 校验：CMD_ARG_TIMEOUT_RANGE；返回生效值 */
export function validateTimeoutMs(timeoutMs: unknown): number {
  if (timeoutMs === undefined || timeoutMs === null) return DEFAULTS.shellTimeoutMs;
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < LIMITS.shellTimeoutMin || timeoutMs > LIMITS.shellTimeoutMax) {
    throw new CoreError('CMD_ARG_TIMEOUT_RANGE', `timeoutMs 须为 ${LIMITS.shellTimeoutMin}–${LIMITS.shellTimeoutMax} 的整数`, { field: 'timeoutMs' });
  }
  return timeoutMs;
}

/** 实际执行时传给 adb 的参数（不含 adb 本身）：`-s <serial> shell -T <command>`（API-8：非交互、stdout / stderr 分离） */
export function shellArgv(serial: string, command: string): string[] {
  return ['-s', serial, 'shell', '-T', command];
}

interface Entry {
  id: string;
  serial: string;
  command: string;
  timeoutMs: number;
  record: CommandRecord;
  controller: AbortController;
  callerSignal?: AbortSignal;
  onOutput?: ShellRunParams['onOutput'];
  onStart?: ShellRunParams['onStart'];
  started: boolean;
  lostReason: 'device_lost' | null;
  hostExit: boolean;
  resolve: (r: CommandRecord) => void;
  reject: (e: unknown) => void;
  done: Promise<void>;
  resolveDone: () => void;
}

interface DeviceQueue {
  running: Set<Entry>;
  waiting: Entry[];
  /** 已通过容量校验、尚在设备准入（异步）中的条数：计入排队上限，避免准入窗口内超收 */
  admitting: number;
}

export function createShell(ctx: CoreContext) {
  const queues = new Map<string, DeviceQueue>();
  const entries = new Map<string, Entry>();

  const queueFor = (serial: string): DeviceQueue => {
    let q = queues.get(serial);
    if (!q) {
      q = { running: new Set(), waiting: [], admitting: 0 };
      queues.set(serial, q);
    }
    return q;
  };

  const emit = (record: CommandRecord): void => {
    ctx.events.emit(
      createActivityEvent('command', ctx.source, isoNow(ctx), record.serial, {
        commandId: record.id,
        serial: record.serial,
        command: preview(record.command, LIMITS.commandPreviewLength),
        status: record.status,
        exitCode: record.exitCode,
        durationMs: record.durationMs,
        truncated: record.truncated,
        stdoutPreview: preview(record.stdout, LIMITS.outputPreviewLength),
        stderrPreview: preview(record.stderr, LIMITS.outputPreviewLength),
      }),
    );
  };

  const finish = (entry: Entry, record: CommandRecord): void => {
    entries.delete(entry.id);
    const q = queueFor(entry.serial);
    q.running.delete(entry);
    entry.record = record;
    emit(record);
    entry.resolve(record);
    entry.resolveDone();
    pump(entry.serial);
  };

  const pump = (serial: string): void => {
    const q = queueFor(serial);
    while (q.running.size < LIMITS.shellConcurrencyPerDevice && q.waiting.length > 0) {
      const next = q.waiting.shift();
      if (!next) break;
      void execute(next);
    }
  };

  async function execute(entry: Entry): Promise<void> {
    const q = queueFor(entry.serial);
    q.running.add(entry);
    entry.started = true;
    const startedAtMs = ctx.now();
    const cap = LIMITS.outputBytes;
    let stdout = '';
    let stderr = '';
    let truncated = false;
    const collect = (which: 'stdout' | 'stderr', text: string): void => {
      const current = which === 'stdout' ? stdout : stderr;
      if (current.length < cap) {
        const room = cap - current.length;
        const kept = text.length > room ? text.slice(0, room) : text;
        if (which === 'stdout') stdout += kept;
        else stderr += kept;
        if (text.length > room) truncated = true;
      } else if (text.length > 0) {
        truncated = true;
      }
      if (entry.onOutput) {
        try {
          entry.onOutput({ stream: which, text });
        } catch (err) {
          ctx.log.error(`shell onOutput handler error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    };
    const onCallerAbort = (): void => entry.controller.abort();
    entry.callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

    let result: RunResult;
    try {
      const adb = await ctx.adb();
      result = await ctx.runner.run(adb, shellArgv(entry.serial, entry.command), {
        timeoutMs: entry.timeoutMs,
        signal: entry.controller.signal,
        onStdout: (t) => collect('stdout', t),
        onStderr: (t) => collect('stderr', t),
      });
    } catch (err) {
      entry.callerSignal?.removeEventListener('abort', onCallerAbort);
      q.running.delete(entry);
      entries.delete(entry.id);
      entry.reject(isRunnerError(err) ? spawnFailureToCore(err) : toCoreError(err));
      entry.resolveDone();
      pump(entry.serial);
      return;
    }
    entry.callerSignal?.removeEventListener('abort', onCallerAbort);

    let status: CommandStatusCode;
    if (entry.lostReason === 'device_lost') status = 'failed';
    else if (entry.hostExit) status = 'cancelled';
    else if (result.timedOut) status = 'timeout';
    else if (result.cancelled) status = 'cancelled';
    else status = result.exitCode === 0 ? 'succeeded' : 'failed';

    if (entry.lostReason === 'device_lost') {
      stderr += `${stderr.length > 0 ? '\n' : ''}[adbdeck] device lost`;
    }
    const record: CommandRecord = {
      ...entry.record,
      argv: result.argv,
      stdout,
      stderr,
      exitCode: status === 'timeout' || status === 'cancelled' ? null : result.exitCode,
      durationMs: ctx.now() - startedAtMs,
      status,
      truncated: truncated || result.truncated,
    };
    finish(entry, record);
  }

  async function run(params: ShellRunParams): Promise<CommandRecord> {
    const command = validateCommand(params.command);
    const timeoutMs = validateTimeoutMs(params.timeoutMs);
    const serial = assertNonEmptyString(params.serial, 'serial');
    const q = queueFor(serial);
    if (q.waiting.length + q.admitting >= LIMITS.shellQueuePerDevice) {
      throw new CoreError('CMD_QUEUE_FULL', `设备 ${serial} 的排队命令已达 ${LIMITS.shellQueuePerDevice} 条`, { serial, queued: q.waiting.length + q.admitting });
    }
    q.admitting += 1;
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    return new Promise<CommandRecord>((resolve, reject) => {
      const entry: Entry = {
        id: newId(ID_PREFIX.command),
        serial,
        command,
        timeoutMs,
        record: {
          id: '',
          serial,
          source: ctx.source,
          command,
          argv: [],
          stdout: '',
          stderr: '',
          exitCode: null,
          startedAt: isoNow(ctx),
          durationMs: 0,
          status: 'running',
          truncated: false,
        },
        controller: new AbortController(),
        callerSignal: params.signal,
        onOutput: params.onOutput,
        onStart: params.onStart,
        started: false,
        lostReason: null,
        hostExit: false,
        resolve,
        reject,
        done,
        resolveDone,
      };
      entry.record.id = entry.id;
      entries.set(entry.id, entry);
      try {
        entry.onStart?.(entry.record);
      } catch (err) {
        ctx.log.error(`shell onStart handler error: ${err instanceof Error ? err.message : String(err)}`);
      }
      // 设备准入在入队前完成：设备通用错误以 reject 表达，不生成记录；
      // 准入期间调用方已取消时，执行器不启动进程并直接返回 cancelled 记录
      ctx
        .assertDeviceReady(serial)
        .then(() => {
          q.admitting -= 1;
          q.waiting.push(entry);
          pump(serial);
        })
        .catch((err: unknown) => {
          q.admitting -= 1;
          entries.delete(entry.id);
          entry.reject(err);
          entry.resolveDone();
        });
    });
  }

  async function cancel(commandId: string): Promise<boolean> {
    const entry = entries.get(commandId);
    if (!entry) return false;
    if (!entry.started) {
      const q = queueFor(entry.serial);
      const idx = q.waiting.indexOf(entry);
      if (idx >= 0) q.waiting.splice(idx, 1);
      finish(entry, { ...entry.record, durationMs: 0, status: 'cancelled' });
      return true;
    }
    entry.controller.abort();
    return true;
  }

  // O-2 设备丢失清理：running → kill 并置 failed；排队 → cancelled
  ctx.onDeviceLost((serial) => {
    const q = queues.get(serial);
    if (!q) return;
    for (const entry of Array.from(q.waiting)) {
      const idx = q.waiting.indexOf(entry);
      if (idx >= 0) q.waiting.splice(idx, 1);
      finish(entry, { ...entry.record, durationMs: 0, status: 'cancelled' });
    }
    for (const entry of Array.from(q.running)) {
      entry.lostReason = 'device_lost';
      entry.controller.abort();
    }
  });

  /** 宿主退出：running / 排队命令统一标记 cancelled，并等待运行中的进程结束（≤ 2 s） */
  async function dispose(): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const entry of Array.from(entries.values())) {
      entry.hostExit = true;
      pending.push(entry.done);
      if (entry.started) entry.controller.abort();
      else void cancel(entry.id);
    }
    await Promise.race([Promise.all(pending), new Promise<void>((resolve) => setTimeout(resolve, 2_000))]);
  }

  return { run, cancel, dispose };
}
