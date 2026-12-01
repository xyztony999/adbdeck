// API：环境与设置（ipc:env.* / ipc:settings.* / ipc:app.info）
import type { AdbEnv, AppAbout, ClientConfig } from '../../../shared/types';
import type { IpcResult } from '../../../shared/result';
import type { SettingsPatch } from '../../../shared/channels';
import { invoke, subscribe } from './client';

export const detectEnv = () => invoke('ipc:env.detect');
export const setAdbPath = (adbPath: string | null) => invoke('ipc:env.setAdbPath', { adbPath });
export const getSettings = () => invoke('ipc:settings.get');
export const updateSettings = (patch: SettingsPatch) => invoke('ipc:settings.update', { patch });
export const getAppInfo = () => invoke('ipc:app.info');

/** 环境变化（启动探测 / adb 路径变更 / 跟踪可用性变化） */
export const onEnvChanged = (handler: (env: AdbEnv) => void) => subscribe('ipc:event.env', handler);

export type { AdbEnv, AppAbout, ClientConfig, IpcResult };
