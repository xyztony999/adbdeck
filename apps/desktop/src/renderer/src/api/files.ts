// API：文件（ipc:files.list / push / pull）；传输进度事件 ipc:event.transfer
import type { FileTransfer } from '../../../shared/types';
import { invoke, subscribe } from './client';

export const listFiles = (serial: string, path?: string) => invoke('ipc:files.list', path === undefined ? { serial } : { serial, path });
export const pushFiles = (serial: string, localPaths: string[], remoteDir: string) => invoke('ipc:files.push', { serial, localPaths, remoteDir });
export const pullFile = (serial: string, remotePath: string, localDir: string) => invoke('ipc:files.pull', { serial, remotePath, localDir });

/** 传输进度（进行中每 200 ms 与终态） */
export const onTransfer = (handler: (t: FileTransfer) => void) => subscribe('ipc:event.transfer', handler);
