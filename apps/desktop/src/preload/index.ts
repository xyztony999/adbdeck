// 渲染层唯一桥（IPC 契约 I-01；栈规则 EC-01）：全部 ipcRenderer.invoke 包装 + 事件订阅，只经 contextBridge 暴露一个对象 window.adbdeck。
// invoke(channel, payload?) → Promise<{ ok, data|error }>；on(channel, handler) → off()。通道名只允许契约登记的清单。
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { EVENT_CHANNEL_SET, REQUEST_CHANNEL_SET, type EventChannel, type IpcEventMap, type IpcRequestMap, type RequestChannel } from '../shared/channels';
import type { IpcResult } from '../shared/result';

export type Invoke = <C extends RequestChannel>(channel: C, payload?: IpcRequestMap[C]) => Promise<IpcResult<unknown>>;
export type Off = () => void;
export type On = <C extends EventChannel>(channel: C, handler: (payload: IpcEventMap[C]) => void) => Off;

const invoke: Invoke = (channel, payload) => {
  if (!REQUEST_CHANNEL_SET.has(channel)) {
    return Promise.resolve({ ok: false, error: { code: 'SYS_ARG_INVALID', message: `未知通道：${String(channel)}` } });
  }
  return ipcRenderer.invoke(channel, payload);
};

const on: On = (channel, handler) => {
  if (!EVENT_CHANNEL_SET.has(channel)) {
    console.error(`[adbdeck] 未知事件通道：${String(channel)}`);
    return () => undefined;
  }
  const wrapped = (_event: IpcRendererEvent, payload: IpcEventMap[typeof channel]) => handler(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
};

const bridge = { invoke, on };

export type AdbdeckBridge = typeof bridge;

contextBridge.exposeInMainWorld('adbdeck', bridge);
