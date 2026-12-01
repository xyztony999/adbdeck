// 业务规则常量（D3 契约 §3.4.3 配置项与常量）。全部超时 / 上限集中在此，能力模块只引用不内联。

import type { Timeouts } from './types';

/** 超时（ms） */
export const TIMEOUTS: Timeouts = {
  /** adb version */
  adbVersion: 5_000,
  /** devices -l */
  devicesList: 5_000,
  /** getprop */
  getprop: 5_000,
  /** wm size */
  wmSize: 5_000,
  /** adb connect */
  connect: 15_000,
  /** adb pair */
  pair: 15_000,
  /** adb disconnect */
  disconnect: 10_000,
  /** adb tcpip（命令本身） */
  tcpip: 10_000,
  /** adb usb */
  usb: 10_000,
  /** connect 之后等待设备上线 */
  waitOnline: 5_000,
  /** tcpip 之后等待设备重新出现 */
  waitReappear: 10_000,
  /** connect / tcpip 轮询 devices -l 的间隔 */
  pollInterval: 500,
  /** 截图 */
  screenshot: 10_000,
  /** input */
  input: 10_000,
  /** 应用列表整体 */
  appList: 20_000,
  /** 安装 */
  install: 120_000,
  /** 卸载 */
  uninstall: 60_000,
  /** 启动应用（resolve-activity 与 am start 各计） */
  appStart: 15_000,
  /** 停止应用 */
  appStop: 10_000,
  /** ls -la */
  filesList: 10_000,
  /** 文件传输基础超时 */
  transfer: 60_000,
  /** 文件传输每 MB 追加 */
  transferPerMb: 1_000,
  /** shell 命令默认超时 */
  shellDefault: 30_000,
  logcatStartSettle: 300,
  trackSettle: 50,
  trackStable: 30_000,
  /** track-devices 退避重启 1 / 2 / 5 / 10 / 30 s */
  trackBackoff: [1_000, 2_000, 5_000, 10_000, 30_000],
};

export const LIMITS = {
  /** 每设备并发短命令 / 排队上限 */
  shellConcurrencyPerDevice: 4,
  shellQueuePerDevice: 32,
  /** 命令输出：stdout、stderr 各 1 MB */
  outputBytes: 1024 * 1024,
  /** 命令字符串长度 */
  commandLength: 4_096,
  shellTimeoutMin: 1_000,
  shellTimeoutMax: 600_000,
  /** 输入文本 */
  textLength: 1_024,
  swipeDurationMin: 50,
  swipeDurationMax: 5_000,
  /** 数字键码上限（0–300） */
  keyCodeMax: 300,
  /** logcat 会话环形缓冲 */
  logcatBufferLines: 5_000,
  logcatBatchMs: 100,
  logcatBatchLines: 50,
  /** 代理有界读取 */
  logcatReadMaxLines: 1_000,
  logcatReadMaxDurationMs: 5_000,
  /** 应用列表 detail 并发 */
  appDetailConcurrency: 4,
  /** 活动事件载荷预览长度 */
  commandPreviewLength: 256,
  outputPreviewLength: 4_096,
  /** SCR_CAPTURE_INVALID 附带的原始字节数 */
  screenshotRawPrefixBytes: 200,
} as const;

export const DEFAULTS = {
  tcpipPort: 5_555,
  tcpipPortMin: 1_024,
  swipeDurationMs: 300,
  shellTimeoutMs: 30_000,
  logcatReadLines: 200,
  logcatReadDurationMs: 2_000,
  filesPath: '/sdcard',
  /** 连接端口范围 */
  portMin: 1,
  portMax: 65_535,
} as const;

/** id 前缀（契约 §3.1.3「标识」） */
export const ID_PREFIX = {
  screenshot: 'scr',
  input: 'in',
  transfer: 'ft',
  command: 'cmd',
  logcat: 'log',
  event: 'evt',
} as const;

/** MB（字节），用于传输超时估算 */
export const BYTES_PER_MB = 1024 * 1024;
