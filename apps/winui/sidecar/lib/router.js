// 通道转发路由（api-client-winui v1.2 §2.4）：hub 通道请求 → 共享核心能力。
// 单一核心（MC-01 同款）：本目录只做「载荷校验随迁 + 调用核心 / 服务 + 载荷适配」，不实现任何设备能力的第二版本；
// 校验风格随迁自 apps/desktop/src/main/ipc/validate.ts（SYS_ARG_INVALID + details.field），
// 错误归一口径随迁自 shared/result.ts toIpcError（CoreError 原样透传，不新增、不改写——D-C5 / WC-06）。
//
// 批次②③收口（D0 v1.1 / PRD §10）：device-console-ipc v1.5 §4.4.2 的全部 49 个请求通道与 §4.4.3 的
// 8 个广播通道全部落地。批次①的「批次未实现」占位（ChannelNotImplementedError / PILOT_HANDLERS）
// 移除——全部可路由通道不再返回过渡码 WINUI_CHANNEL_NOT_IMPLEMENTED；该码按路由收窄语义保留给
// 唯一不由 sidecar 承载的一族（dialog.* / clipboard.write / screen.save，见 lib/handlers/host.js）。
// 契约清单之外的未知通道回结构化错误信封（既有码 SYS_INTERNAL_ERROR），不断开连接。
'use strict';

const { createAppsHandlers } = require('./handlers/apps');
const { createDevicesHandlers } = require('./handlers/devices');
const { createEnvSettingsHandlers } = require('./handlers/env-settings');
const { createFilesHandlers } = require('./handlers/files');
const { createHostHandlers } = require('./handlers/host');
const { createLogcatHandlers } = require('./handlers/logcat');
const { createMcpHandlers } = require('./handlers/mcp');
const { createPairedDevicesHandlers } = require('./handlers/paired-devices');
const { createScreenInputHandlers } = require('./handlers/screen-input');
const { createShellHandlers } = require('./handlers/shell');
const { createWirelessHandlers } = require('./handlers/wireless');

// ---------------------------------------------------------------------------
// 通道清单（事实源：device-console-ipc v1.5 §4.4.2 / §4.4.3）
// ---------------------------------------------------------------------------

/** 全部请求通道（ipc:<名> 去掉 ipc: 前缀），49 个（ipc 契约 v1.5 新增 apps.label） */
const REQUEST_CHANNELS = [
  // 环境与设置
  'env.detect',
  'env.setAdbPath',
  'settings.get',
  'settings.update',
  'app.info',
  // 设备
  'devices.list',
  'devices.detail',
  'devices.select',
  'devices.connect',
  'devices.disconnect',
  'devices.tcpip',
  'devices.usb',
  // 配对与无线
  'pair.start',
  'pair.prepare',
  'wireless.discover',
  'wireless.discoverCancel',
  'pairedDevices.list',
  'pairedDevices.save',
  'pairedDevices.delete',
  'pairedDevices.refreshPort',
  'pairedDevices.connect',
  // 截图与输入
  'screen.capture',
  'screen.save',
  'input.tap',
  'input.swipe',
  'input.text',
  'input.key',
  // 应用
  'apps.list',
  'apps.install',
  'apps.uninstall',
  'apps.start',
  'apps.stop',
  'apps.label',
  // 文件
  'files.list',
  'files.push',
  'files.pull',
  // 命令
  'shell.run',
  'shell.cancel',
  // 日志
  'logcat.start',
  'logcat.updateFilters',
  'logcat.stop',
  // MCP 注册
  'mcp.status',
  'mcp.register',
  'mcp.export',
  // 通道状态
  'hub.status',
  // 宿主对话框 / 剪贴板（承载在客户端进程，sidecar 回结构化说明——见 lib/handlers/host.js）
  'dialog.openFile',
  'dialog.openDirectory',
  'dialog.saveFile',
  'clipboard.write',
];

/** 全部广播通道（sidecar → 客户端），8 个；批次②③全部启用 */
const BROADCAST_CHANNELS = ['event.env', 'event.devices', 'event.pairing', 'event.activity', 'event.command', 'event.logcat', 'event.transfer', 'event.hub'];

/** 未知通道（契约清单之外）的结构化错误：不断开连接（批次①口径，码沿用既有 SYS_INTERNAL_ERROR） */
const unknownChannelError = (channel) => ({
  error: {
    code: 'SYS_INTERNAL_ERROR',
    message: `未知通道：${channel}（契约清单见 device-console-ipc §4.4.2）`,
    details: { channel, reason: 'unknown-channel' },
  },
});

class ChannelRouter {
  /**
   * @param {object} deps 同 apps/desktop IpcDeps 的 sidecar 形态（electron-free）：
   *   core（CoreManager，.current 取核心实例）/ config（ConfigStore）/ registrar（McpRegistrar）/
   *   hub（SidecarHubServer）/ sessions（SessionRegistry）/ discoveries（DiscoveryRegistry）/
   *   broadcast（(channel, payload) => void）/ appInfo / hostname / rebuildCore / now / log
   */
  constructor(deps) {
    this.deps = deps;
    /** @type {Record<string, (payload: unknown) => Promise<{data?: unknown, warning?: object, error?: object}>>} */
    this.handlers = {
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
      ...createHostHandlers(deps),
    };
    // 装配完整性自检（迁移源 createIpcHandlers 的 EC-02 同款）：49 通道逐一有 handler、无契约外通道
    const missing = REQUEST_CHANNELS.filter((c) => !Object.prototype.hasOwnProperty.call(this.handlers, c));
    if (missing.length > 0) throw new Error(`通道未实现：${missing.join(', ')}`);
    const extra = Object.keys(this.handlers).filter((c) => !REQUEST_CHANNELS.includes(c));
    if (extra.length > 0) throw new Error(`契约外通道：${extra.join(', ')}`);
  }

  /** 通道是否有 sidecar 侧转发（契约清单内但客户端本地承载的通道返回 false） */
  isImplemented(channel) {
    return Object.prototype.hasOwnProperty.call(this.handlers, channel);
  }

  /** 是否为契约登记的通道 */
  isKnownChannel(channel) {
    return REQUEST_CHANNELS.includes(channel) || BROADCAST_CHANNELS.includes(channel);
  }

  /**
   * 转发一个通道请求 → 响应载荷 { data, warning? }；抛错（服务端归一为错误信封）。
   * 未知通道回结构化错误信封，不断开连接；通道处理失败同样以错误信封返回（帧层归一）。
   * handler 统一经 Promise 链调用：同步抛出也归为 rejection → 错误信封，而非 4003 断开。
   */
  handle(channel, payload) {
    const handler = this.handlers[channel];
    if (!handler) return Promise.resolve(unknownChannelError(channel));
    return Promise.resolve().then(() => handler.call(this.deps, payload));
  }
}

module.exports = {
  REQUEST_CHANNELS,
  BROADCAST_CHANNELS,
  ChannelRouter,
};
