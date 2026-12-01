// API：本机工具与通道（ipc:dialog.* / clipboard.write / hub.status）；事件 ipc:event.hub / ipc:event.activity
import type { ActivityBroadcast, HubStatus } from '../../../shared/types';
import { invoke, subscribe } from './client';

export const openFiles = (options: { multiple?: boolean; filters?: { name: string; extensions: string[] }[] } = {}) => invoke('ipc:dialog.openFile', options);
export const openDirectory = () => invoke('ipc:dialog.openDirectory');
export const saveTextFile = (defaultName: string, content: string) => invoke('ipc:dialog.saveFile', { defaultName, content });
export const copyToClipboard = (text: string) => invoke('ipc:clipboard.write', { text });

export const getHubStatus = () => invoke('ipc:hub.status');
/** 通道状态（在线代理数 / 监听状态） */
export const onHubStatus = (handler: (s: HubStatus) => void) => subscribe('ipc:event.hub', handler);
/** 活动流水：本机与 MCP 两来源的事件（界面侧事实源 = 主进程事件总线，EC-06） */
export const onActivity = (handler: (e: ActivityBroadcast) => void) => subscribe('ipc:event.activity', handler);
