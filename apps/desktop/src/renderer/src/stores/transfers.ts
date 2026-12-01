// Pinia：文件传输队列（PageSpec 1.3 / 4.5）。进行中与最近的传输按 transferId 去重，最近 50 条保留；文件页挂载订阅。
import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { FileTransfer } from '../../../shared/types';
import { onTransfer } from '@/api/files';

export const TRANSFER_KEEP = 50;

export const useTransfersStore = defineStore('transfers', () => {
  /** 新的在前 */
  const transfers = ref<FileTransfer[]>([]);

  let offs: Array<() => void> = [];

  function subscribe(): void {
    if (offs.length > 0) return;
    offs.push(
      onTransfer((t) => {
        const i = transfers.value.findIndex((x) => x.id === t.id);
        if (i >= 0) transfers.value.splice(i, 1, t);
        else transfers.value.unshift(t);
        if (transfers.value.length > TRANSFER_KEEP) transfers.value.length = TRANSFER_KEEP;
      }),
    );
  }

  function unsubscribe(): void {
    for (const off of offs) off();
    offs = [];
  }

  /** invoke 结果中的终态也进入队列（取消/失败时保证可见） */
  function upsert(items: FileTransfer[]): void {
    for (const t of items) {
      const i = transfers.value.findIndex((x) => x.id === t.id);
      if (i >= 0) transfers.value.splice(i, 1, t);
      else transfers.value.unshift(t);
    }
    if (transfers.value.length > TRANSFER_KEEP) transfers.value.length = TRANSFER_KEEP;
  }

  function clear(): void {
    transfers.value = [];
  }

  return { transfers, subscribe, unsubscribe, upsert, clear };
});
