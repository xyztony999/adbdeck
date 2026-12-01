// API：日志（ipc:logcat.start / updateFilters / stop）；日志行事件 ipc:event.logcat
import type { LogcatEvent, LogcatFilters } from '../../../shared/types';
import { invoke, subscribe } from './client';

export const startLogcat = (serial: string, filters?: LogcatFilters) => invoke('ipc:logcat.start', filters === undefined ? { serial } : { serial, filters });
export const updateLogcatFilters = (sessionId: string, filters: LogcatFilters) => invoke('ipc:logcat.updateFilters', { sessionId, filters });
export const stopLogcat = (sessionId: string) => invoke('ipc:logcat.stop', { sessionId });

/** 日志行批次与会话结束（ended） */
export const onLogcat = (handler: (e: LogcatEvent) => void) => subscribe('ipc:event.logcat', handler);
