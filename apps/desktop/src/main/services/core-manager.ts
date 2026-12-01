// 核心实例生命周期（IPC 契约 I-07 / O-7）：应用启动时以设置中的 adbPath 创建；adb 路径变更时
// 先结束全部会话（日志 endReason=replaced、运行中命令 cancelled）再以新路径重建并自动恢复设备跟踪。
import type { AdbEnv } from '../../shared/types';
import type { AdbCore, CoreCreateOptions } from '../adb-core';
import { ServiceError } from '../errors';
import type { Broadcast } from '../ipc/types';
import type { ActivityBus } from './activity-bus';
import type { SessionRegistry } from './session-registry';

export type CoreFactory = (options: CoreCreateOptions) => AdbCore;

export interface CoreManagerOptions {
  createCore: CoreFactory;
  bus: ActivityBus;
  broadcast: Broadcast;
  sessions: SessionRegistry;
  log?: (message: string) => void;
}

export class CoreManager {
  private readonly options: CoreManagerOptions;
  private core: AdbCore | null = null;
  private subscriptions: Array<() => void> = [];

  constructor(options: CoreManagerOptions) {
    this.options = options;
  }

  /** 当前核心实例；尚未创建时抛 SYS_INTERNAL_ERROR */
  get current(): AdbCore {
    if (!this.core) throw new ServiceError('SYS_INTERNAL_ERROR', '核心实例尚未创建');
    return this.core;
  }

  get ready(): boolean {
    return this.core !== null;
  }

  /** 创建核心并接入事件总线 / 设备跟踪，探测环境并广播 ipc:event.env（已有实例先清理） */
  async create(adbPath: string | null): Promise<AdbEnv> {
    await this.disposeCurrent();
    const core = this.options.createCore(adbPath ? { source: 'client', adbPath } : { source: 'client' });
    this.core = core;
    // 本机活动事件 → 总线（EC-06）
    this.subscriptions.push(core.events.on((event) => this.options.bus.publishLocal(event)));
    // 设备变化 → 广播 ipc:event.devices
    try {
      this.subscriptions.push(
        core.devices.track((change) => {
          this.options.broadcast('ipc:event.devices', change);
        }),
      );
    } catch (e) {
      this.log(`[core] 启动设备跟踪失败：${e instanceof Error ? e.message : String(e)}`);
    }
    const env = await core.env.detect();
    this.options.broadcast('ipc:event.env', env);
    return env;
  }

  /** O-7：结束会话 → 核心清理（结束会话 / 停止跟踪）→ 以新路径重建 → 环境探测 → 广播 env */
  async rebuild(adbPath: string | null): Promise<AdbEnv> {
    await this.options.sessions.shutdown(this.options.broadcast);
    await this.disposeCurrent();
    return this.create(adbPath);
  }

  async dispose(): Promise<void> {
    await this.disposeCurrent();
  }

  /** 退订并让核心结束全部会话（宿主退出 / 重建前） */
  private async disposeCurrent(): Promise<void> {
    this.disposeSubscriptions();
    const core = this.core;
    this.core = null;
    if (core?.dispose) {
      try {
        await core.dispose();
      } catch (e) {
        this.log(`[core] 核心清理失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  private disposeSubscriptions(): void {
    for (const off of this.subscriptions) {
      try {
        off();
      } catch {
        // 忽略退订异常
      }
    }
    this.subscriptions = [];
  }

  private log(message: string): void {
    this.options.log?.(message);
  }
}
