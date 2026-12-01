// API：截图（ipc:screen.capture / screen.save）
import { invoke } from './client';

export const captureScreen = (serial: string) => invoke('ipc:screen.capture', { serial });
export const saveScreenshot = (png: Uint8Array, suggestedName?: string) => invoke('ipc:screen.save', suggestedName === undefined ? { png } : { png, suggestedName });
