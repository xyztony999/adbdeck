// 日志：logcat.start / updateFilters / stop（IPC 契约 4.4.2「日志」）。
// 迁移自 apps/desktop/src/main/ipc/logcat.ts。
// 核心已按 100 ms / 50 行批量投递 onLines，sidecar 只转发为广播 event.logcat；会话结束附 ended（同一会话只广播一次）。
'use strict';

const { ServiceError } = require('../errors');
const { asRecord, needString, parseFilters } = require('../validate');

function createLogcatHandlers(deps) {
  const emitEnded = (sessionId, session) => {
    deps.sessions.noteSession(session);
    if (!deps.sessions.markEnded(sessionId)) return;
    deps.broadcast('event.logcat', { sessionId, serial: session.serial, lines: [], dropped: session.droppedLines, ended: session });
  };

  const start = async (payload) => {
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
        deps.broadcast('event.logcat', { sessionId, serial, lines, dropped });
      },
      onEnded: (session) => {
        sessionId = session.id;
        emitEnded(session.id, session);
      },
    });
    sessionId = handle.session.id;
    deps.sessions.registerLogcat(handle);
    return { data: handle.session };
  };

  const updateFilters = async (payload) => {
    const p = asRecord(payload);
    const sessionId = needString(p, 'sessionId');
    const filters = parseFilters(p.filters);
    const handle = deps.sessions.logcatHandle(sessionId);
    if (!handle) {
      // sessionId 不存在：契约 LOG_ARG_INVALID / SYS_ARG_INVALID（sessionId 不存在）
      throw new ServiceError('SYS_ARG_INVALID', '日志会话已结束，请重新开始', { field: 'sessionId' });
    }
    const session = await handle.updateFilters(filters);
    deps.sessions.noteSession(session);
    return { data: session };
  };

  const stop = async (payload) => {
    const sessionId = needString(asRecord(payload), 'sessionId');
    const handle = deps.sessions.logcatHandle(sessionId);
    if (!handle) {
      // 幂等成功：已结束的会话返回最近一次状态；未知 id 返回 stopped 的最小会话
      const known = deps.sessions.knownSession(sessionId);
      if (known) return { data: known };
      const now = deps.now().toISOString();
      const synthetic = { id: sessionId, serial: '', filters: {}, startedAt: now, endedAt: now, endReason: 'stopped', droppedLines: 0 };
      return { data: synthetic };
    }
    const session = await handle.stop();
    emitEnded(sessionId, { ...session, endReason: session.endReason ?? 'stopped' });
    return { data: { ...session, endReason: session.endReason ?? 'stopped' } };
  };

  return {
    'logcat.start': start,
    'logcat.updateFilters': updateFilters,
    'logcat.stop': stop,
  };
}

module.exports = { createLogcatHandlers };
