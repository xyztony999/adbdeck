// API：已配对设备（ipc:pairedDevices.list / save / delete / refreshPort / connect）
import type { WirelessConnectionMode } from '../../../shared/types';
import { invoke } from './client';

export const listPairedDevices = () => invoke('ipc:pairedDevices.list');
/** 新建或编辑（upsert）：未传 id 且已有同 host:port 的记录时更新它；未传 alias / pairedAt 时保留原值 */
export const savePairedDevice = (args: { id?: string; alias?: string; host: string; port: number; connectionMode: WirelessConnectionMode; pairedAt?: string }) =>
  invoke('ipc:pairedDevices.save', args);
export const deletePairedDevice = (id: string) => invoke('ipc:pairedDevices.delete', { id });
export const refreshPairedDevicePort = (id: string) => invoke('ipc:pairedDevices.refreshPort', { id });
export const connectPairedDevice = (id: string) => invoke('ipc:pairedDevices.connect', { id });
