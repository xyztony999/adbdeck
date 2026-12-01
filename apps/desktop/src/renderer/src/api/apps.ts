// API：应用（ipc:apps.list / install / uninstall / start / stop）
import type { AppScope } from '../../../shared/types';
import { invoke } from './client';

export const listApps = (args: { serial: string; scope?: AppScope; keyword?: string; force?: boolean }) => invoke('ipc:apps.list', args);
export const installApps = (serial: string, apkPaths: string[], replace?: boolean) =>
  invoke('ipc:apps.install', replace === undefined ? { serial, apkPaths } : { serial, apkPaths, replace });
export const uninstallApp = (serial: string, pkg: string) => invoke('ipc:apps.uninstall', { serial, pkg });
export const startApp = (serial: string, pkg: string, component?: string) => invoke('ipc:apps.start', component === undefined ? { serial, pkg } : { serial, pkg, component });
export const stopApp = (serial: string, pkg: string) => invoke('ipc:apps.stop', { serial, pkg });
