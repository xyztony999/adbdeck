// API：设备与配对（ipc:devices.* / ipc:pair.start）；事件 ipc:event.devices / ipc:event.pairing
import type { Device, DeviceChangeEvent, PairingProgress } from '../../../shared/types';
import { invoke, subscribe } from './client';

export const listDevices = () => invoke('ipc:devices.list');
export const getDeviceDetail = (serial: string) => invoke('ipc:devices.detail', { serial });
export const selectDevice = (serial: string | null) => invoke('ipc:devices.select', { serial });
export const connectDevice = (host: string, port: number) => invoke('ipc:devices.connect', { host, port });
export const disconnectDevice = (args: { host?: string; port?: number; all?: boolean }) => invoke('ipc:devices.disconnect', args);
export const switchTcpip = (serial: string, port?: number) => invoke('ipc:devices.tcpip', port === undefined ? { serial } : { serial, port });
export const switchUsb = (serial: string) => invoke('ipc:devices.usb', { serial });
export const startPairing = (host: string, port: number, code: string) => invoke('ipc:pair.start', { host, port, code });

export const onDevicesChanged = (handler: (e: DeviceChangeEvent) => void) => subscribe('ipc:event.devices', handler);
/** 配对 / 连接进度（添加无线设备向导打开期间订阅） */
export const onPairingProgress = (handler: (p: PairingProgress) => void) => subscribe('ipc:event.pairing', handler);

export type { Device };
