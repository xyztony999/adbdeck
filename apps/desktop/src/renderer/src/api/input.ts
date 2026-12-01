// API：输入（ipc:input.tap / swipe / text / key）
import { invoke } from './client';

export const tap = (serial: string, x: number, y: number) => invoke('ipc:input.tap', { serial, x, y });
export const swipe = (args: { serial: string; fromX: number; fromY: number; toX: number; toY: number; durationMs?: number }) => invoke('ipc:input.swipe', args);
export const inputText = (serial: string, text: string) => invoke('ipc:input.text', { serial, text });
export const inputKey = (serial: string, key: string) => invoke('ipc:input.key', { serial, key });
