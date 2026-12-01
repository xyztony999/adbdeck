// 命令：ipc:shell.run / shell.cancel（IPC 契约 4.4.2「命令」）。
// 实时输出经广播 ipc:event.command：先 kind=start（命令回显，record 来自核心 onStart 回调），随后 chunk（每 50 ms 合并），终态 state。
// commandId 以核心命令记录 id 为准（核心 onStart 回调给出）；取消经 AbortSignal 触发核心 cancel（核心以 status=cancelled 返回）。
import { randomUUID } from 'node:crypto';
import { fail, ok } from '../../shared/result';
import type { CommandEvent, CommandRecord, OutputStream } from '../../shared/types';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needString } from './validate';

export const COMMAND_MAX_LENGTH = 4096;
export const COMMAND_TIMEOUT_MIN_MS = 1000;
export const COMMAND_TIMEOUT_MAX_MS = 600000;
export const COMMAND_OUTPUT_COALESCE_MS = 50;

/** 输出块合并：每 50 ms 把累积的 stdout / stderr 各广播一次（IPC 契约 3.1.3） */
export class OutputCoalescer {
  private readonly buffers: Record<OutputStream, string> = { stdout: '', stderr: '' };
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly emit: (event: CommandEvent) => void,
    private readonly commandId: string,
    private readonly serial: string,
    private readonly intervalMs = COMMAND_OUTPUT_COALESCE_MS,
  ) {}

  push(stream: OutputStream, text: string): void {
    this.buffers[stream] += text;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), this.intervalMs);
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    for (const stream of ['stdout', 'stderr'] as const) {
      if (this.buffers[stream].length > 0) {
        this.emit({ commandId: this.commandId, serial: this.serial, kind: 'chunk', stream, text: this.buffers[stream] });
        this.buffers[stream] = '';
      }
    }
  }
}

export function createShellHandlers(deps: IpcDeps): HandlerEntry[] {
  const run: HandlerFn<'ipc:shell.run'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      if (typeof p.command !== 'string' || p.command.trim().length === 0) return fail('CMD_ARG_EMPTY', '请输入命令');
      const command = p.command;
      if (command.length > COMMAND_MAX_LENGTH) return fail('CMD_ARG_TOO_LONG', `命令超过 ${COMMAND_MAX_LENGTH} 字符，拆成多条`);
      let timeoutMs: number | undefined;
      if (p.timeoutMs !== undefined && p.timeoutMs !== null) {
        const t = p.timeoutMs;
        if (typeof t !== 'number' || !Number.isInteger(t) || t < COMMAND_TIMEOUT_MIN_MS || t > COMMAND_TIMEOUT_MAX_MS) {
          return fail('CMD_ARG_TIMEOUT_RANGE', '超时须在 1–600 秒');
        }
        timeoutMs = t;
      }

      // 取消信号先建好传给核心；命令 id 以核心 onStart 回调为准（旧核心无 onStart 时退回本地流 id）
      // 回调在闭包中赋值：用持有对象避免控制流收窄丢失
      const controller = new AbortController();
      const state: { commandId: string; coalescer: OutputCoalescer | null } = { commandId: '', coalescer: null };
      const begin = (id: string, record: CommandRecord): void => {
        if (state.commandId) return;
        state.commandId = id;
        deps.sessions.attachCommand(id, serial, record.startedAt, controller);
        state.coalescer = new OutputCoalescer((event) => deps.broadcast('ipc:event.command', event), id, serial);
        deps.broadcast('ipc:event.command', { commandId: id, serial, kind: 'start', record });
      };
      const fallbackRecord = (): CommandRecord => ({
        id: `cmd_${randomUUID()}`,
        serial,
        source: 'client',
        command,
        argv: [],
        stdout: '',
        stderr: '',
        exitCode: null,
        startedAt: deps.now().toISOString(),
        durationMs: 0,
        status: 'running',
        truncated: false,
      });

      try {
        const record = await deps.core.current.shell.run({
          serial,
          command,
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
          onStart: (r) => begin(r.id, r),
          onOutput: (chunk) => {
            if (!state.coalescer) {
              const fallback = fallbackRecord();
              begin(fallback.id, fallback);
            }
            state.coalescer?.push(chunk.stream, chunk.text);
          },
          signal: controller.signal,
        });
        // 核心未回调 onStart（契约外情形）：补一次 start 回显，保证渲染层能看到该命令
        if (!state.commandId) {
          begin(record.id, { ...record, status: 'running', stdout: '', stderr: '', exitCode: null, durationMs: 0 });
        }
        state.coalescer?.flush();
        deps.broadcast('ipc:event.command', { commandId: state.commandId, serial, kind: 'state', record });
        return ok(record);
      } finally {
        state.coalescer?.flush();
        if (state.commandId) deps.sessions.finishCommand(state.commandId);
      }
    });

  const cancel: HandlerFn<'ipc:shell.cancel'> = (payload) =>
    guard(async () => {
      const commandId = needString(asRecord(payload), 'commandId');
      // 本进程发起的运行中命令：经 AbortSignal 触发核心取消（核心以 status=cancelled 返回）
      const controller = deps.sessions.controllerFor(commandId);
      if (controller) {
        controller.abort();
        return ok(true);
      }
      return ok(await deps.core.current.shell.cancel(commandId));
    });

  return [
    entry('ipc:shell.run', run),
    entry('ipc:shell.cancel', cancel),
  ];
}
