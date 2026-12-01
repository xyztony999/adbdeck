// API：配对记录与连接档案（ipc:pairings.* / ipc:profiles.*）
import type { WirelessConnectionMode } from '../../../shared/types';
import { invoke } from './client';

export const listPairings = () => invoke('ipc:pairings.list');
export const savePairing = (args: { host: string; port: number; alias?: string }) => invoke('ipc:pairings.save', args);
export const deletePairing = (id: string) => invoke('ipc:pairings.delete', { id });

export const listProfiles = () => invoke('ipc:profiles.list');
export const saveProfile = (args: { id?: string; alias: string; host: string; port: number; connectionMode: WirelessConnectionMode }) =>
  invoke('ipc:profiles.save', args);
export const deleteProfile = (id: string) => invoke('ipc:profiles.delete', { id });
export const connectProfile = (id: string) => invoke('ipc:profiles.connect', { id });
