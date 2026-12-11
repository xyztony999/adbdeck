// 核心实例生命周期（IPC 契约 I-07 / O-7）：sidecar 启动时以设置中的 adbPath 创建；adb 路径变更时
// 先结束全部会话（日志 endReason=replaced、运行中命令 cancelled）再以新路径重建并自动恢复设备跟踪。
// 迁移自 apps/desktop/src/main/services/core-manager.ts；与迁移源的一处结构差异：
// Electron 侧核心事件先进 ActivityBus 再广播（总线还汇入 MCP hub 帧）；sidecar 的 hub 只服务 WinUI3 客户端
//（并存期 MCP 仍走 Electron 的 hub.json，见 api-client-winui §4.1），总线退化为直连——核心活动事件直接
// 广播 event.activity，双投递语义（P-05）不变：事件照常产出，invoke 结果与广播各自到达。
'use strict';

const { ServiceError } = require('./errors');

class CoreManager {
  /**
   * @param {object} options
   * @param {(adbPath: string | null) => import('@adbdeck/core').Core} options.createCore 工厂（sidecar 装配注入 runner / dgram）
   * @param {(channel: string, payload: unknown) => void} options.broadcast 广播（hub-server.broadcastEvent 的闭包）
   * @param {import('./session-registry').SessionRegistry} options.sessions
   * @param {(message: string) => void} [options.log]
   */
  constructor(options) {
    this.options = options;
    this.core = null;
    this.subscriptions = [];
  }

  /** 当前核心实例；尚未创建时抛 SYS_INTERNAL_ERROR */
  get current() {
    if (!this.core) throw new ServiceError('SYS_INTERNAL_ERROR', '核心实例尚未创建');
    return this.core;
  }

  get ready() {
    return this.core !== null;
  }

  /** 创建核心并接入事件广播 / 设备跟踪，探测环境并广播 event.env（已有实例先清理） */
  async create(adbPath) {
    await this.disposeCurrent();
    const core = this.options.createCore(adbPath);
    this.core = core;
    // 本机活动事件 → event.activity 广播（EC-06 链路，sidecar 直连形态）
    this.subscriptions.push(core.events.on((event) => this.options.broadcast('event.activity', event)));
    // 设备变化 → 广播 event.devices
    try {
      this.subscriptions.push(
        core.devices.track((change) => {
          this.options.broadcast('event.devices', change);
        }),
      );
    } catch (e) {
      this.log(`[core] 启动设备跟踪失败：${e instanceof Error ? e.message : String(e)}`);
    }
    const env = await core.env.detect();
    this.options.broadcast('event.env', env);
    return env;
  }

  /** O-7：结束会话 → 核心清理（结束会话 / 停止跟踪）→ 以新路径重建 → 环境探测 → 广播 env */
  async rebuild(adbPath) {
    await this.options.sessions.shutdown(this.options.broadcast);
    await this.disposeCurrent();
    return this.create(adbPath);
  }

  async dispose() {
    await this.disposeCurrent();
  }

  /** 退订并让核心结束全部会话（宿主退出 / 重建前） */
  async disposeCurrent() {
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

  disposeSubscriptions() {
    for (const off of this.subscriptions) {
      try {
        off();
      } catch {
        // 忽略退订异常
      }
    }
    this.subscriptions = [];
  }

  log(message) {
    this.options.log?.(message);
  }
}

module.exports = { CoreManager };
