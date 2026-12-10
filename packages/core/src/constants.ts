// 业务规则常量（D3 契约 §3.4.3 配置项与常量）。全部超时 / 上限集中在此，能力模块只引用不内联。
// 标注「契约外补充」的条目是 v1.2 无线服务发现引入、契约 §3.4.3 尚未登记的取值。

import type { MdnsServiceTypeCode } from './enums';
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
  /** 显示名解析整体（core.apps.label 拉取 + 解析的上限） */
  appLabel: 30_000,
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
  /**
   * 无线服务发现窗口内重发 PTR 查询的间隔（契约 §3.4.3）——
   * 首次 mdnsRequeryMs，之后逐次加倍，封顶 mdnsRequeryMaxMs（RFC 6762 §5.2）。
   */
  mdnsRequeryMs: 1_000,
  mdnsRequeryMaxMs: 4_000,
};

export const LIMITS = {
  /** 每设备并发短命令 / 排队上限 */
  shellConcurrencyPerDevice: 4,
  shellQueuePerDevice: 32,
  /** 命令输出：stdout、stderr 各 1 MB */
  outputBytes: 1024 * 1024,
  /** 截图输出（exec-out screencap -p）：彩色桌面的 PNG 远超命令输出的 1 MB（1080×2340 实测 2.66 MB） */
  screenshotBytes: 32 * 1024 * 1024,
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
  /** 显示名区间条目 DEFLATED 解压的输出上限（解压炸弹防护）；超过归 APP_LABEL_PARSE_FAILED */
  appLabelApkBytes: 300 * 1024 * 1024,
  /** 显示名区间读：首块尾块（覆盖 EOCD 与常见规模的中央目录；不够时按 cdSize 自适应重读，上限用 appLabelRangeBytes） */
  appLabelRangeTailBytes: 1024 * 1024,
  /** 显示名区间读：单次 exec-out 输出与条目（resources.arsc 等）的大小上限 */
  appLabelRangeBytes: 16 * 1024 * 1024,
  /** 活动事件载荷预览长度 */
  commandPreviewLength: 256,
  outputPreviewLength: 4_096,
  /** SCR_CAPTURE_INVALID 附带的原始字节数 */
  screenshotRawPrefixBytes: 200,
  /** 无线服务发现窗口的范围（ms） */
  discoverTimeoutMinMs: 1,
  discoverTimeoutMaxMs: 120_000,
  /**
   * 契约外补充（v1.2 实现引入，§3.4.3 尚未登记）——无线服务发现的防御上限：
   * 一次发现跟踪的服务条目 / SRV / 主机名个数，及每个主机名保留的地址数。
   * 局域网内任意主机都能回 mDNS 应答，结果集与内存占用必须有界。
   */
  mdnsMaxNames: 256,
  mdnsMaxAddressesPerHost: 16,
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
  /** 无线服务发现的默认窗口（ms）：配对后取连接端口 / 已配对设备刷新端口 */
  discoverTimeoutMs: 5_000,
} as const;

/** mDNS 组播端点 `224.0.0.251:5353`（契约 §3.4.3；ADR-016：核心以 dgram 自实现，不依赖 adb mdns） */
export const MDNS = {
  group: '224.0.0.251',
  port: 5353,
} as const;

/** mdns_service_type 的 code → mDNS 服务类型名（DNS 名字不区分大小写；比较前统一小写） */
export const MDNS_SERVICE_NAMES: Record<MdnsServiceTypeCode, string> = {
  pairing: '_adb-tls-pairing._tcp.local',
  connect: '_adb-tls-connect._tcp.local',
};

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
