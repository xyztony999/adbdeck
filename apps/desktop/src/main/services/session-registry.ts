// 会话登记：日志会话句柄与运行中命令的内存登记（I-07：adb 路径变更时主进程先结束全部会话再重建核心）。
import type { LogcatEvent, LogcatHandle, LogcatSession } from '../../shared/types';
import type { Broadcast } from '../ipc/types';

export class SessionRegistry {
  private readonly logcatHandles = new Map<string, LogcatHandle>();
  private readonly knownSessions = new Map<string, LogcatSession>();
  private readonly endedSessions = new Set<string>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly running = new Map<string, { serial: string; startedAt: string }>();

  // ---------- 日志会话 ----------

  registerLogcat(handle: LogcatHandle): void {
    this.logcatHandles.set(handle.session.id, handle);
    this.noteSession(handle.session);
  }

  logcatHandle(sessionId: string): LogcatHandle | undefined {
    return this.logcatHandles.get(sessionId);
  }

  noteSession(session: LogcatSession): void {
    this.knownSessions.set(session.id, session);
  }

  knownSession(sessionId: string): LogcatSession | undefined {
    return this.knownSessions.get(sessionId);
  }

  /** 首次标记结束返回 true（同一会话只广播一次 ended） */
  markEnded(sessionId: string): boolean {
    this.logcatHandles.delete(sessionId);
    if (this.endedSessions.has(sessionId)) return false;
    this.endedSessions.add(sessionId);
    return true;
  }

  isEnded(sessionId: string): boolean {
    return this.endedSessions.has(sessionId);
  }

  // ---------- 运行中命令 ----------

  startCommand(streamId: string, serial: string, startedAt: string): AbortController {
    const controller = new AbortController();
    this.controllers.set(streamId, controller);
    this.running.set(streamId, { serial, startedAt });
    return controller;
  }

  /** 登记已创建的控制器（核心 onStart 回调给出真正的 commandId 时使用） */
  attachCommand(streamId: string, serial: string, startedAt: string, controller: AbortController): void {
    this.controllers.set(streamId, controller);
    this.running.set(streamId, { serial, startedAt });
  }

  finishCommand(streamId: string): void {
    this.controllers.delete(streamId);
    this.running.delete(streamId);
  }

  controllerFor(streamId: string): AbortController | undefined {
    return this.controllers.get(streamId);
  }

  runningCount(serial: string): number {
    let n = 0;
    for (const r of this.running.values()) if (r.serial === serial) n += 1;
    return n;
  }

  // ---------- 全部结束（O-7：日志会话 endReason=replaced，运行中命令 cancelled） ----------

  async shutdown(broadcast: Broadcast, now: () => Date = () => new Date()): Promise<void> {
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
        const ended: LogcatSession = { ...base, endedAt: now().toISOString(), endReason: 'replaced' };
        this.knownSessions.set(sessionId, ended);
        const event: LogcatEvent = { sessionId, serial: base.serial, lines: [], dropped: base.droppedLines, ended };
        broadcast('ipc:event.logcat', event);
      }
    }
    this.logcatHandles.clear();
  }
}
