// IPC 注册表：汇总全部 handler，保证与契约一致（EC-02：49 个请求通道全部有 handler、无重复、无契约外通道）。
import { REQUEST_CHANNELS, type EventChannel, type IpcEventMap, type RequestChannel } from '../../shared/channels';
import { failWith, toIpcError } from '../../shared/result';
import { createAppsHandlers } from './apps';
import { createDevicesHandlers } from './devices';
import { createEnvSettingsHandlers } from './env-settings';
import { createFilesHandlers } from './files';
import { createHubDialogHandlers } from './hub-dialog';
import { createLogcatHandlers } from './logcat';
import { createMcpHandlers } from './mcp';
import { createPairedDevicesHandlers } from './paired-devices';
import { createScreenInputHandlers } from './screen-input';
import { createShellHandlers } from './shell';
import { createWirelessHandlers } from './wireless';
import type { HandlerEntry, IpcDeps, IpcHandler } from './types';

export type { Broadcast, HandlerEntry, HostPort, IpcDeps, IpcHandler } from './types';
export type { EventChannel, IpcEventMap };

/** 构造全部请求通道的 handler 表（electron-free；index.ts 用 ipcMain.handle 逐条注册） */
export function createIpcHandlers(deps: IpcDeps): Map<RequestChannel, IpcHandler> {
  const entries: HandlerEntry[] = [
    ...createEnvSettingsHandlers(deps),
    ...createDevicesHandlers(deps),
    ...createWirelessHandlers(deps),
    ...createPairedDevicesHandlers(deps),
    ...createScreenInputHandlers(deps),
    ...createAppsHandlers(deps),
    ...createFilesHandlers(deps),
    ...createShellHandlers(deps),
    ...createLogcatHandlers(deps),
    ...createMcpHandlers(deps),
    ...createHubDialogHandlers(deps),
  ];
  const map = new Map<RequestChannel, IpcHandler>();
  for (const [channel, handler] of entries) {
    if (map.has(channel)) throw new Error(`IPC 通道重复注册：${channel}`);
    map.set(channel, async (payload: unknown) => {
      try {
        return await handler(payload as never);
      } catch (e) {
        // handler 内部已用 guard 归一；这里兜底同步抛出（如载荷解析在 guard 之前失败）
        return failWith(toIpcError(e));
      }
    });
  }
  const missing = REQUEST_CHANNELS.filter((c) => !map.has(c));
  if (missing.length > 0) throw new Error(`IPC 通道未实现：${missing.join(', ')}`);
  const extra = Array.from(map.keys()).filter((c) => !REQUEST_CHANNELS.includes(c));
  if (extra.length > 0) throw new Error(`契约外 IPC 通道：${extra.join(', ')}`);
  return map;
}
