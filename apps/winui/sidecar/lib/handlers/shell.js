// 命令：shell.run / shell.cancel（IPC 契约 4.4.2「命令」）。
// 迁移自 apps/desktop/src/main/ipc/shell.ts。
// 实时输出经广播 event.command：先 kind=start（命令回显，record 来自核心 onStart 回调），随后 chunk（每 50 ms 合并），终态 state。
// commandId 以核心命令记录 id 为准（核心 onStart 回调给出）；取消经 AbortSignal 触发核心 cancel（核心以 status=cancelled 返回）。
'use strict';

const { randomUUID } = require('node:crypto');
const { ServiceError } = require('../errors');
const { asRecord, needString } = require('../validate');

const COMMAND_MAX_LENGTH = 4096;
const COMMAND_TIMEOUT_MIN_MS = 1000;
const COMMAND_TIMEOUT_MAX_MS = 600000;
const COMMAND_OUTPUT_COALESCE_MS = 50;

/** 输出块合并：每 50 ms 把累积的 stdout / stderr 各广播一次（IPC 契约 3.1.3） */
class OutputCoalescer {
  constructor(emit, commandId, serial, intervalMs = COMMAND_OUTPUT_COALESCE_MS) {
    this.buffers = { stdout: '', stderr: '' };
    this.timer = null;
    this.emit = emit;
    this.commandId = commandId;
    this.serial = serial;
    this.intervalMs = intervalMs;
  }

  push(stream, text) {
    this.buffers[stream] += text;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), this.intervalMs);
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    for (const stream of ['stdout', 'stderr']) {
      if (this.buffers[stream].length > 0) {
        this.emit({ commandId: this.commandId, serial: this.serial, kind: 'chunk', stream, text: this.buffers[stream] });
        this.buffers[stream] = '';
      }
    }
  }
}

function createShellHandlers(deps) {
  const run = async (payload) => {
    const p = asRecord(payload);
    const serial = needString(p, 'serial');
    if (typeof p.command !== 'string' || p.command.trim().length === 0) throw new ServiceError('CMD_ARG_EMPTY', '请输入命令');
    const command = p.command;
    if (command.length > COMMAND_MAX_LENGTH) throw new ServiceError('CMD_ARG_TOO_LONG', `命令超过 ${COMMAND_MAX_LENGTH} 字符，拆成多条`);
    let timeoutMs;
    if (p.timeoutMs !== undefined && p.timeoutMs !== null) {
      const t = p.timeoutMs;
      if (typeof t !== 'number' || !Number.isInteger(t) || t < COMMAND_TIMEOUT_MIN_MS || t > COMMAND_TIMEOUT_MAX_MS) {
        throw new ServiceError('CMD_ARG_TIMEOUT_RANGE', '超时须在 1–600 秒');
      }
      timeoutMs = t;
    }

    // 取消信号先建好传给核心；命令 id 以核心 onStart 回调为准（旧核心无 onStart 时退回本地流 id）
    // 回调在闭包中赋值：用持有对象避免控制流收窄丢失
    const controller = new AbortController();
    const state = { commandId: '', coalescer: null };
    const begin = (id, record) => {
      if (state.commandId) return;
      state.commandId = id;
      deps.sessions.attachCommand(id, serial, record.startedAt, controller);
      state.coalescer = new OutputCoalescer((event) => deps.broadcast('event.command', event), id, serial);
      deps.broadcast('event.command', { commandId: id, serial, kind: 'start', record });
    };
    const fallbackRecord = () => ({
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
      // 核心未回调 onStart（契约外情形）：补一次 start 回显，保证客户端能看到该命令
      if (!state.commandId) {
        begin(record.id, { ...record, status: 'running', stdout: '', stderr: '', exitCode: null, durationMs: 0 });
      }
      state.coalescer?.flush();
      deps.broadcast('event.command', { commandId: state.commandId, serial, kind: 'state', record });
      return { data: record };
    } finally {
      state.coalescer?.flush();
      if (state.commandId) deps.sessions.finishCommand(state.commandId);
    }
  };

  const cancel = async (payload) => {
    const commandId = needString(asRecord(payload), 'commandId');
    // 本进程发起的运行中命令：经 AbortSignal 触发核心取消（核心以 status=cancelled 返回）
    const controller = deps.sessions.controllerFor(commandId);
    if (controller) {
      controller.abort();
      return { data: true };
    }
    return { data: await deps.core.current.shell.cancel(commandId) };
  };

  return {
    'shell.run': run,
    'shell.cancel': cancel,
  };
}

module.exports = { createShellHandlers, OutputCoalescer, COMMAND_MAX_LENGTH, COMMAND_TIMEOUT_MIN_MS, COMMAND_TIMEOUT_MAX_MS, COMMAND_OUTPUT_COALESCE_MS };
