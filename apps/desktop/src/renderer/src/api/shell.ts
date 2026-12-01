// API：命令（ipc:shell.run / shell.cancel）；实时输出事件 ipc:event.command
import type { CommandEvent } from '../../../shared/types';
import { invoke, subscribe } from './client';

export const runShell = (serial: string, command: string, timeoutMs?: number) =>
  invoke('ipc:shell.run', timeoutMs === undefined ? { serial, command } : { serial, command, timeoutMs });
export const cancelShell = (commandId: string) => invoke('ipc:shell.cancel', { commandId });

/** 命令输出流：kind=start（回显）/ chunk（stdout / stderr 合并块）/ state（终态记录） */
export const onCommand = (handler: (e: CommandEvent) => void) => subscribe('ipc:event.command', handler);
