// 会话登记：日志会话句柄与运行中命令的内存登记（I-07：adb 路径变更时先结束全部会话再重建核心）。
// 迁移自 apps/desktop/src/main/services/session-registry.ts；差异仅一处：broadcast 的通道名用 sidecar
// 侧的广播帧类型（event.*，去 ipc: 前缀），帧形态由 hub-server.broadcastEvent 统一包信封。
'use strict';

class SessionRegistry {
  constructor() {
    this.logcatHandles = new Map();
    this.knownSessions = new Map();
    this.endedSessions = new Set();
    this.controllers = new Map();
    this.running = new Map();
  }

  // ---------- 日志会话 ----------

  registerLogcat(handle) {
    this.logcatHandles.set(handle.session.id, handle);
    this.noteSession(handle.session);
  }

  logcatHandle(sessionId) {
    return this.logcatHandles.get(sessionId);
  }

  noteSession(session) {
    this.knownSessions.set(session.id, session);
  }

  knownSession(sessionId) {
    return this.knownSessions.get(sessionId);
  }

  /** 首次标记结束返回 true（同一会话只广播一次 ended） */
  markEnded(sessionId) {
    this.logcatHandles.delete(sessionId);
    if (this.endedSessions.has(sessionId)) return false;
    this.endedSessions.add(sessionId);
    return true;
  }

  isEnded(sessionId) {
    return this.endedSessions.has(sessionId);
  }

  // ---------- 运行中命令 ----------

  startCommand(streamId, serial, startedAt) {
    const controller = new AbortController();
    this.controllers.set(streamId, controller);
    this.running.set(streamId, { serial, startedAt });
    return controller;
  }

  /** 登记已创建的控制器（核心 onStart 回调给出真正的 commandId 时使用） */
  attachCommand(streamId, serial, startedAt, controller) {
    this.controllers.set(streamId, controller);
    this.running.set(streamId, { serial, startedAt });
  }

  finishCommand(streamId) {
    this.controllers.delete(streamId);
    this.running.delete(streamId);
  }

  controllerFor(streamId) {
    return this.controllers.get(streamId);
  }

  runningCount(serial) {
    let n = 0;
    for (const r of this.running.values()) if (r.serial === serial) n += 1;
    return n;
  }

  // ---------- 全部结束（O-7：日志会话 endReason=replaced，运行中命令 cancelled） ----------

  async shutdown(broadcast, now = () => new Date()) {
    for (const [streamId] of Array.from(this.controllers)) {
      try {
        this.controllers.get(streamId)?.abort();
      } catch {
        // 忽略：abort 不抛
      }
    }
    for (const [sessionId, handle] of Array.from(this.logcatHandles)) {
      const base = this.knownSessions.get(sessionId) ?? handle.session;
      try {
        await handle.stop();
      } catch {
        // 核心侧已结束或无法停止：以本地登记的会话广播 replaced
      }
      if (this.markEnded(sessionId)) {
        const ended = { ...base, endedAt: now().toISOString(), endReason: 'replaced' };
        this.knownSessions.set(sessionId, ended);
        broadcast('event.logcat', { sessionId, serial: base.serial, lines: [], dropped: base.droppedLines, ended });
      }
    }
    this.logcatHandles.clear();
  }
}

module.exports = { SessionRegistry };
