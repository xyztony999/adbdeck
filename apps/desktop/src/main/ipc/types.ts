// IPC handler 的依赖与公共类型（electron-free：测试可直接构造 deps 调用 handler，EC-05）。
import type { EventChannel, IpcEventMap, IpcRequestMap, IpcResponseMap, RequestChannel } from '../../shared/channels';
import type { IpcResult } from '../../shared/result';
import type { AdbEnv, AppAbout } from '../../shared/types';
import type { AdbCore } from '../adb-core';
import type { ActivityBus } from '../services/activity-bus';
import type { ConfigStore } from '../services/config-store';
import type { DiscoveryRegistry } from '../services/discovery-registry';
import type { HubServer } from '../services/hub-server';
import type { McpRegistrar } from '../services/mcp-registrar';
import type { SessionRegistry } from '../services/session-registry';

/** 统一 handler 形态：解析载荷 → 调核心 / 服务 → 归一错误 */
export type IpcHandler = (payload: unknown) => Promise<IpcResult<unknown>>;
export type Broadcast = <C extends EventChannel>(channel: C, payload: IpcEventMap[C]) => void;
/** 单个通道的 handler 函数：载荷与响应类型由通道名推导（与 shared/channels 的契约表一致） */
export type HandlerFn<C extends RequestChannel> = (payload: IpcRequestMap[C]) => Promise<IpcResult<IpcResponseMap[C]>>;
/** 注册表条目：通道名 + 放宽后的 handler（载荷按 unknown 进入，由 handler 自己解析） */
export type HandlerEntry = readonly [RequestChannel, IpcHandler];

/** 构造注册表条目：fn 的载荷 / 响应类型按 channel 校验（EC-02 两端签名一致在编译期保证） */
export const entry = <C extends RequestChannel>(channel: C, fn: HandlerFn<C>): HandlerEntry => [
  channel,
  (payload: unknown) => fn(payload as IpcRequestMap[C]),
];

export interface DialogFilter {
  name: string;
  extensions: string[];
}

/** 主进程宿主能力（Electron dialog / clipboard 的端口；测试注入 fake） */
export interface HostPort {
  showOpenDialog(options: { title?: string; multiple?: boolean; directory?: boolean; filters?: DialogFilter[] }): Promise<{ canceled: boolean; paths: string[] }>;
  showSaveDialog(options: { title?: string; defaultPath?: string; filters?: DialogFilter[] }): Promise<{ canceled: boolean; filePath?: string }>;
  writeText(text: string): void;
}

/** 当前核心实例的持有者（adb 路径变更时重建，I-07） */
export interface CoreHolder {
  readonly current: AdbCore;
}

export interface IpcDeps {
  core: CoreHolder;
  config: ConfigStore;
  bus: ActivityBus;
  registrar: McpRegistrar;
  hub: HubServer;
  sessions: SessionRegistry;
  /** 进行中的无线服务发现（ipc:wireless.discover 的取消登记） */
  discoveries: DiscoveryRegistry;
  broadcast: Broadcast;
  host: HostPort;
  appInfo: () => AppAbout;
  /** 电脑主机名：二维码配对的名称来源（I-16；只有主进程能取） */
  hostname: () => string;
  /** O-7：结束会话 → 以新 adbPath 重建核心 → 环境探测 → 广播 ipc:event.env */
  rebuildCore: (adbPath: string | null) => Promise<AdbEnv>;
  /** 路径存在且是普通文件 */
  isRegularFile: (path: string) => Promise<boolean>;
  writeFile: (path: string, data: Uint8Array | string) => Promise<void>;
  now: () => Date;
  log?: (message: string) => void;
}

export type IpcRequestOf<C extends RequestChannel> = IpcRequestMap[C];
