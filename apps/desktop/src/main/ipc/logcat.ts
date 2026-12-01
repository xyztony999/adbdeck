// 日志：ipc:logcat.start / updateFilters / stop（IPC 契约 4.4.2「日志」）。
// 核心已按 100 ms / 50 行批量投递 onLines，主进程只转发为广播 ipc:event.logcat；会话结束附 ended（同一会话只广播一次）。
import { fail, ok } from '../../shared/result';
import type { LogcatEvent, LogcatSession } from '../../shared/types';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needString, parseFilters } from './validate';

export function createLogcatHandlers(deps: IpcDeps): HandlerEntry[] {
  const emitEnded = (sessionId: string, session: LogcatSession): void => {
    deps.sessions.noteSession(session);
    if (!deps.sessions.markEnded(sessionId)) return;
    const event: LogcatEvent = { sessionId, serial: session.serial, lines: [], dropped: session.droppedLines, ended: session };
    deps.broadcast('ipc:event.logcat', event);
  };

  const start: HandlerFn<'ipc:logcat.start'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      const filters = parseFilters(p.filters);
      // sessionId 在 start 返回后才可知；核心的回调都在返回句柄之后触发
      let sessionId = '';
      const handle = await deps.core.current.logcat.start({
        serial,
        ...(Object.keys(filters).length > 0 ? { filters } : {}),
        onLines: (lines, dropped) => {
          if (!sessionId) return;
          const event: LogcatEvent = { sessionId, serial, lines, dropped };
          deps.broadcast('ipc:event.logcat', event);
        },
        onEnded: (session) => {
          sessionId = session.id;
          emitEnded(session.id, session);
        },
      });
      sessionId = handle.session.id;
      deps.sessions.registerLogcat(handle);
      return ok(handle.session);
    });

  const updateFilters: HandlerFn<'ipc:logcat.updateFilters'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const sessionId = needString(p, 'sessionId');
      const filters = parseFilters(p.filters);
      const handle = deps.sessions.logcatHandle(sessionId);
      if (!handle) {
        // sessionId 不存在：契约 LOG_ARG_INVALID / SYS_ARG_INVALID（sessionId 不存在）
        return fail('SYS_ARG_INVALID', '日志会话已结束，请重新开始', { field: 'sessionId' });
      }
      const session = await handle.updateFilters(filters);
      deps.sessions.noteSession(session);
      return ok(session);
    });

  const stop: HandlerFn<'ipc:logcat.stop'> = (payload) =>
    guard(async () => {
      const sessionId = needString(asRecord(payload), 'sessionId');
      const handle = deps.sessions.logcatHandle(sessionId);
      if (!handle) {
        // 幂等成功：已结束的会话返回最近一次状态；未知 id 返回 stopped 的最小会话
        const known = deps.sessions.knownSession(sessionId);
        if (known) return ok(known);
        const now = deps.now().toISOString();
        const synthetic: LogcatSession = { id: sessionId, serial: '', filters: {}, startedAt: now, endedAt: now, endReason: 'stopped', droppedLines: 0 };
        return ok(synthetic);
      }
      const session = await handle.stop();
      emitEnded(sessionId, { ...session, endReason: session.endReason ?? 'stopped' });
      return ok({ ...session, endReason: session.endReason ?? 'stopped' });
    });

  return [
    entry('ipc:logcat.start', start),
    entry('ipc:logcat.updateFilters', updateFilters),
    entry('ipc:logcat.stop', stop),
  ];
}
