// Pinia：终端（PageSpec 1.3 / 4.6）。每设备命令历史（200 条）与运行中命令的输出缓冲（按广播的 commandId）。
// 事件 ipc:event.command：start（回显）/ chunk / state（终态 record）。历史是会话内状态（I-09），重跑 = 再次 shell.run。
// 说明：订阅在应用级常驻（首个调用方触发），避免离开终端页期间丢失终态；PageSpec 标注为页内订阅，此处为健壮性放宽。
import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { CommandEvent, CommandRecord, CommandStatus } from '../../../shared/types';
import { onCommand } from '@/api/shell';

export const HISTORY_LIMIT = 200;
export const OUTPUT_CAP = 1024 * 1024;
const FINISHED_STREAM_KEEP = 20;

export interface StreamEntry {
  /** 广播的 commandId（主进程流 id）；终态 record.id 为核心命令记录 id */
  commandId: string;
  serial: string;
  command: string;
  status: CommandStatus;
  startedAt: string;
  stdout: string;
  stderr: string;
  record: CommandRecord | null;
}

export const useTerminalStore = defineStore('terminal', () => {
  /** 每设备的历史（新的在前） */
  const history = ref<Record<string, CommandRecord[]>>({});
  /** 每设备的输出缓冲：commandId → 条目（运行中 + 最近若干条终态） */
  const streams = ref<Record<string, Record<string, StreamEntry>>>({});

  let offs: Array<() => void> = [];

  function bucketOf(serial: string): Record<string, StreamEntry> | null {
    return streams.value[serial] ?? null;
  }

  function setBucket(serial: string, bucket: Record<string, StreamEntry>): void {
    streams.value = { ...streams.value, [serial]: bucket };
  }

  function pushHistory(record: CommandRecord): void {
    const list = (history.value[record.serial] ?? []).filter((r) => r.id !== record.id);
    history.value = { ...history.value, [record.serial]: [record, ...list].slice(0, HISTORY_LIMIT) };
  }

  function handle(e: CommandEvent): void {
    const bucket = bucketOf(e.serial) ?? {};
    if (e.kind === 'start' && e.record) {
      bucket[e.commandId] = { commandId: e.commandId, serial: e.serial, command: e.record.command, status: 'running', startedAt: e.record.startedAt, stdout: '', stderr: '', record: e.record };
      setBucket(e.serial, bucket);
      return;
    }
    const entry = bucket[e.commandId];
    if (!entry) return;
    if (e.kind === 'chunk' && e.text) {
      if (e.stream === 'stderr') entry.stderr = (entry.stderr + e.text).slice(-OUTPUT_CAP);
      else entry.stdout = (entry.stdout + e.text).slice(-OUTPUT_CAP);
      return;
    }
    if (e.kind === 'state' && e.record) {
      entry.record = e.record;
      entry.status = e.record.status;
      pushHistory(e.record);
      // 每设备只保留最近若干条已结束的输出缓冲
      const finished = Object.keys(bucket).filter((id) => bucket[id].status !== 'running');
      if (finished.length > FINISHED_STREAM_KEEP) {
        for (const id of finished.slice(FINISHED_STREAM_KEEP)) delete bucket[id];
      }
      setBucket(e.serial, bucket);
    }
  }

  function ensureSubscribed(): void {
    if (offs.length > 0) return;
    offs.push(onCommand(handle));
  }

  function runningCount(serial: string): number {
    const bucket = bucketOf(serial);
    return bucket ? Object.values(bucket).filter((s) => s.status === 'running').length : 0;
  }

  function historyOf(serial: string): CommandRecord[] {
    return history.value[serial] ?? [];
  }

  function streamOf(serial: string, commandId: string): StreamEntry | null {
    return bucketOf(serial)?.[commandId] ?? null;
  }

  /** 历史记录 → 对应的输出缓冲（按 record.id 反查） */
  function streamOfRecord(serial: string, recordId: string): StreamEntry | null {
    const bucket = bucketOf(serial);
    return bucket ? (Object.values(bucket).find((s) => s.record?.id === recordId) ?? null) : null;
  }

  function clearHistory(serial: string): void {
    history.value = { ...history.value, [serial]: [] };
  }

  return { history, streams, ensureSubscribed, runningCount, historyOf, streamOf, streamOfRecord, clearHistory };
});
