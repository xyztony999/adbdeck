// 文件：ipc:files.*（IPC 契约 4.4.2「文件」）。进度广播 ipc:event.transfer（每 200 ms，IPC 契约 3.1.3）；
// 推送多选顺序执行，第一个失败即 reject（IPC-7）。v1 契约无传输取消通道，队列不提供「取消」（UI-8）。
import { ok } from '../../shared/result';
import type { FileTransfer } from '../../shared/types';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needString, needStringArray, optString } from './validate';

export const TRANSFER_PROGRESS_INTERVAL_MS = 200;

/** 为一次传输创建节流进度回调：进行中每 200 ms 广播一次；终态（succeeded / failed）总是广播 */
export const createProgressSink = (broadcast: IpcDeps['broadcast'], intervalMs = TRANSFER_PROGRESS_INTERVAL_MS) => {
  const lastAt = new Map<string, number>();
  return (t: FileTransfer): void => {
    const now = Date.now();
    const prev = lastAt.get(t.id) ?? 0;
    const terminal = t.status !== 'running';
    if (!terminal && now - prev < intervalMs) return;
    lastAt.set(t.id, now);
    broadcast('ipc:event.transfer', t);
  };
};

/** 传输完成：把终态 FileTransfer 广播给传输队列（无论 invoke 最终成功与否，已完成的都可见） */
const announceTerminal = (deps: IpcDeps, t: FileTransfer): FileTransfer => {
  deps.broadcast('ipc:event.transfer', t);
  return t;
};

export function createFilesHandlers(deps: IpcDeps): HandlerEntry[] {
  const list: HandlerFn<'ipc:files.list'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      const path = optString(p, 'path');
      return ok(await deps.core.current.files.list(path === undefined ? { serial } : { serial, path }));
    });

  const push: HandlerFn<'ipc:files.push'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      const localPaths = needStringArray(p, 'localPaths', { allowEmpty: false });
      const remoteDir = needString(p, 'remoteDir');
      const onProgress = createProgressSink(deps.broadcast);
      const results: FileTransfer[] = [];
      for (const local of localPaths) results.push(announceTerminal(deps, await deps.core.current.files.push({ serial, local, remoteDir, onProgress })));
      return ok(results);
    });

  const pull: HandlerFn<'ipc:files.pull'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const t = await deps.core.current.files.pull({
        serial: needString(p, 'serial'),
        remote: needString(p, 'remotePath'),
        localDir: needString(p, 'localDir'),
        onProgress: createProgressSink(deps.broadcast),
      });
      return ok(announceTerminal(deps, t));
    });

  return [
    entry('ipc:files.list', list),
    entry('ipc:files.push', push),
    entry('ipc:files.pull', pull),
  ];
}
