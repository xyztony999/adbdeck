// Pinia：日志（PageSpec 1.3 / 4.7）。当前会话、行缓冲（5 000）、丢弃计数、过滤条件；日志页挂载订阅、卸载退订。
import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { LogcatFilters, LogcatLine, LogcatSession } from '../../../shared/types';
import type { IpcResult } from '@/api/client';
import { onLogcat, startLogcat, stopLogcat, updateLogcatFilters } from '@/api/logcat';

export const LINE_RING = 5000;

export const useLogcatStore = defineStore('logcat', () => {
  const session = ref<LogcatSession | null>(null);
  const lines = ref<LogcatLine[]>([]);
  const received = ref(0);
  const dropped = ref(0);
  const filters = ref<LogcatFilters>({});
  const starting = ref(false);

  let offs: Array<() => void> = [];

  const ended = () => session.value?.endedAt !== null && session.value?.endedAt !== undefined;

  function subscribe(): void {
    if (offs.length > 0) return;
    offs.push(onLogcat(onEvent));
  }

  function unsubscribe(): void {
    for (const off of offs) off();
    offs = [];
  }

  function onEvent(e: { sessionId: string; lines: LogcatLine[]; dropped: number; ended?: LogcatSession }): void {
    if (e.sessionId !== session.value?.id) return;
    if (e.lines.length > 0) {
      const next = lines.value.concat(e.lines);
      lines.value = next.length > LINE_RING ? next.slice(next.length - LINE_RING) : next;
      received.value += e.lines.length;
    }
    dropped.value += e.dropped;
    if (e.ended) {
      session.value = e.ended;
      dropped.value = e.ended.droppedLines;
    }
  }

  async function start(serial: string): Promise<IpcResult<LogcatSession>> {
    stopIfNeeded();
    starting.value = true;
    try {
      const r = await startLogcat(serial, filters.value);
      if (r.ok) {
        session.value = r.data;
        lines.value = [];
        received.value = 0;
        dropped.value = r.data.droppedLines;
      }
      return r;
    } finally {
      starting.value = false;
    }
  }

  async function applyFilters(next: LogcatFilters): Promise<IpcResult<LogcatSession> | null> {
    filters.value = next;
    if (!session.value || ended()) return null;
    const r = await updateLogcatFilters(session.value.id, next);
    if (r.ok) session.value = r.data;
    return r;
  }

  function stopIfNeeded(): void {
    if (session.value && !ended()) void stopLogcat(session.value.id);
  }

  async function stop(): Promise<void> {
    if (session.value && !ended()) await stopLogcat(session.value.id);
  }

  /** 清屏：只清渲染缓冲 */
  function clearScreen(): void {
    lines.value = [];
  }

  return { session, lines, received, dropped, filters, starting, subscribe, unsubscribe, start, applyFilters, stop, clearScreen };
});
