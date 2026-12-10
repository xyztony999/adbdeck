// 通道转发路由（api-client-winui v1.1 §2.4）：hub 通道请求 → 共享核心能力。
// 单一核心（MC-01 同款）：本文件只做「载荷校验随迁 + 调用核心 + 载荷适配」，不实现任何设备能力的第二版本；
// 校验风格随迁自 apps/desktop/src/main/ipc/validate.ts（SYS_ARG_INVALID + details.field），
// 错误归一口径随迁自 shared/result.ts toIpcError（CoreError 原样透传，不新增、不改写——D-C5 / WC-06）。
//
// 路由骨架覆盖 device-console-ipc v1.5 §4.4.2 的全部请求通道与 §4.4.3 的 8 个广播通道；
// 批次①只落地试点 4 个请求通道 + 广播 event.devices（PRD §10），其余通道返回结构化
// 「批次未实现」错误信封。错误码用既有的 SYS_INTERNAL_ERROR（契约 §5「本模块不新增错误码」——
// 该码与 Electron shared/result.ts toIpcError 的未知错误归一同码，属 77 码表既有码位；
// 具体原因走 message 与 details.channel 表达，不占用新码位）。
'use strict';

const { argError } = require('@adbdeck/core');
const { loadSettings } = require('./settings');

/** 「批次未实现」错误：CoreError 形状（code/message/details），码位复用既有的 SYS_INTERNAL_ERROR */
class ChannelNotImplementedError extends Error {
  constructor(channel) {
    super(`通道属于后续批次，尚未实现：${channel}`);
    this.name = 'ChannelNotImplementedError';
    this.code = 'SYS_INTERNAL_ERROR';
    this.details = { channel, reason: 'channel-not-implemented' };
  }
}

// ---------------------------------------------------------------------------
// 载荷校验（随迁 validate.ts 的最小必要风格；只校验类型与范围，取值合法性由核心判定）
// ---------------------------------------------------------------------------

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const asRecord = (payload) => (isRecord(payload) ? payload : {});
const needString = (p, key) => {
  const v = p[key];
  if (typeof v !== 'string' || v.length === 0) throw argError(key, `${key} 必填`);
  return v;
};

// ---------------------------------------------------------------------------
// 通道清单（骨架事实源：device-console-ipc v1.5 §4.4.2 / §4.4.3；批次②③逐通道落地）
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
  // 宿主对话框 / 剪贴板（这些通道的承载在客户端进程，sidecar 侧转发结构预留）
  'dialog.openFile',
  'dialog.openDirectory',
  'dialog.saveFile',
  'clipboard.write',
];

/** 全部广播通道（sidecar → 客户端），8 个；批次①只有 event.devices */
const BROADCAST_CHANNELS = ['event.env', 'event.devices', 'event.pairing', 'event.activity', 'event.command', 'event.logcat', 'event.transfer', 'event.hub'];

/** 批次①试点：已实现转发的请求通道 → 处理器（契约 §2.4 试点表 / PRD §10） */
const PILOT_HANDLERS = {
  'devices.list': {
    // 契约 ipc:devices.list：请求载荷无；响应 data: Device[]
    async run(ctx) {
      return { data: await ctx.core.devices.list() };
    },
  },
  'devices.detail': {
    // 契约 ipc:devices.detail：载荷 { serial }；响应 data: DeviceDetail（label/group 随核心透传）
    async run(ctx, payload) {
      const serial = needString(asRecord(payload), 'serial');
      return { data: await ctx.core.devices.detail(serial) };
    },
  },
  'screen.capture': {
    // 契约 ipc:screen.capture：载荷 { serial }；响应 data: Screenshot（契约类型 png: Uint8Array）。
    // JSON 文本帧不携带字节：png 以 base64 字符串传输，字段名保持契约的 png——与客户端镜像
    // WinClient/Models/Screenshot.cs:41 的 [JsonPropertyName("png")] byte[] Png 对应
    //（System.Text.Json 原生把 base64 JSON 字符串解码为 byte[]）。
    // 「Uint8Array ↔ JSON base64 字符串」的传输形态适配待设计侧回写 device-console-ipc §4.4.2
    // （profiles/ 本目录无权修改；此注释即该适配的登记处，直到契约回写为止）。
    async run(ctx, payload) {
      const serial = needString(asRecord(payload), 'serial');
      const shot = await ctx.core.screen.capture(serial);
      const { png, ...rest } = shot;
      const pngBase64 = Buffer.from(png.buffer, png.byteOffset, png.byteLength).toString('base64');
      return { data: { ...rest, png: pngBase64 } };
    },
  },
  'settings.get': {
    // 契约 ipc:settings.get：请求载荷无；响应 data: ClientConfig，warning?: CFG_STORE_CORRUPT。
    // sidecar 侧只读同一份 <configDir>/settings.json（与 Electron 并存期共享读取，写路径随批次②迁移）
    async run(ctx) {
      const loaded = loadSettings(ctx.settingsDir);
      return { data: loaded.data, ...(loaded.warning ? { warning: loaded.warning } : {}) };
    },
  },
};

class ChannelRouter {
  /**
   * @param {object} options
   * @param {import('@adbdeck/core').Core} options.core 装配好的核心实例（唯一能力来源）
   * @param {string} options.settingsDir 客户端配置目录（settings.json 所在）
   */
  constructor(options) {
    this.core = options.core;
    this.settingsDir = options.settingsDir;
  }

  /** 通道是否在批次①试点清单内 */
  isImplemented(channel) {
    return Object.prototype.hasOwnProperty.call(PILOT_HANDLERS, channel);
  }

  /** 是否为契约登记的通道（含未落地批次） */
  isKnownChannel(channel) {
    return REQUEST_CHANNELS.includes(channel) || BROADCAST_CHANNELS.includes(channel);
  }

  /**
   * 转发一个通道请求 → 响应载荷 { data, warning? } 或抛错（服务端归一为错误信封）。
   * 未实现的契约通道与未知通道一律「批次未实现」结构化错误，不断开连接。
   */
  async handle(channel, payload) {
    const handler = PILOT_HANDLERS[channel];
    if (!handler) throw new ChannelNotImplementedError(channel);
    return handler.run({ core: this.core, settingsDir: this.settingsDir }, payload);
  }
}

module.exports = {
  REQUEST_CHANNELS,
  BROADCAST_CHANNELS,
  PILOT_HANDLERS,
  ChannelNotImplementedError,
  ChannelRouter,
};
