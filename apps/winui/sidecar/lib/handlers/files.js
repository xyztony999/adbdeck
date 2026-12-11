// 文件：files.*（IPC 契约 4.4.2「文件」）。进度广播 event.transfer（每 200 ms，IPC 契约 3.1.3）；
// 推送多选顺序执行，第一个失败即 reject（IPC-7）。v1 契约无传输取消通道，队列不提供「取消」（UI-8）。
// 迁移自 apps/desktop/src/main/ipc/files.ts。
'use strict';

const { asRecord, needString, needStringArray, optString } = require('../validate');

const TRANSFER_PROGRESS_INTERVAL_MS = 200;

/** 为一次传输创建节流进度回调：进行中每 200 ms 广播一次；终态（succeeded / failed）总是广播 */
const createProgressSink = (broadcast, intervalMs = TRANSFER_PROGRESS_INTERVAL_MS) => {
  const lastAt = new Map();
  return (t) => {
    const now = Date.now();
    const prev = lastAt.get(t.id) ?? 0;
    const terminal = t.status !== 'running';
    if (!terminal && now - prev < intervalMs) return;
    lastAt.set(t.id, now);
    broadcast('event.transfer', t);
  };
};

/** 传输完成：把终态 FileTransfer 广播给传输队列（无论调用最终成功与否，已完成的都可见） */
const announceTerminal = (deps, t) => {
  deps.broadcast('event.transfer', t);
  return t;
};

function createFilesHandlers(deps) {
  const list = async (payload) => {
    const p = asRecord(payload);
    const serial = needString(p, 'serial');
    const path = optString(p, 'path');
    return { data: await deps.core.current.files.list(path === undefined ? { serial } : { serial, path }) };
  };

  const push = async (payload) => {
    const p = asRecord(payload);
    const serial = needString(p, 'serial');
    const localPaths = needStringArray(p, 'localPaths', { allowEmpty: false });
    const remoteDir = needString(p, 'remoteDir');
    const onProgress = createProgressSink(deps.broadcast);
    const results = [];
    for (const local of localPaths) results.push(announceTerminal(deps, await deps.core.current.files.push({ serial, local, remoteDir, onProgress })));
    return { data: results };
  };

  const pull = async (payload) => {
    const p = asRecord(payload);
    const t = await deps.core.current.files.pull({
      serial: needString(p, 'serial'),
      remote: needString(p, 'remotePath'),
      localDir: needString(p, 'localDir'),
      onProgress: createProgressSink(deps.broadcast),
    });
    return { data: announceTerminal(deps, t) };
  };

  return {
    'files.list': list,
    'files.push': push,
    'files.pull': pull,
  };
}

module.exports = { createFilesHandlers, createProgressSink, TRANSFER_PROGRESS_INTERVAL_MS };
