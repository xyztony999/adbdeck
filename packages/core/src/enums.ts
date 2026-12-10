// 枚举码：核心内的唯一镜像。来源 = 枚举池（enum-pool.md）与公共枚举（common-enums.md）。
// 规则（mcp-specs §4）：枚举字段一律引用池，不在代码各处内联定义字面量；本文件是池在代码中的唯一落点，
// 由 test/enums.test.ts 与两份池文件逐项对齐（池变更 → 本文件必须同步）。

/** device_state（枚举池）——adb 原生状态；`connecting` 为客户端进度态，不进入 Device.state */
export const DEVICE_STATE_CODES = ['device', 'offline', 'unauthorized', 'recovery'] as const;
export type DeviceStateCode = (typeof DEVICE_STATE_CODES)[number];

/** connection_mode（枚举池） */
export const CONNECTION_MODE_CODES = ['usb', 'wireless_pairing', 'wireless_tcpip'] as const;
export type ConnectionModeCode = (typeof CONNECTION_MODE_CODES)[number];

/** pairing_status（枚举池）：配对流程状态；pairing / connecting 等进度态只作界面进度，不进入返回结构（契约 D-04） */
export const PAIRING_STATUS_CODES = ['idle', 'waiting', 'pairing', 'paired', 'discovering', 'connecting', 'failed'] as const;
export type PairingStatusCode = (typeof PAIRING_STATUS_CODES)[number];

/** pairing_method（枚举池，v1.2 新登记）：配对方式——code 配对码（两端可用）/ qr 二维码（仅桌面端） */
export const PAIRING_METHOD_CODES = ['code', 'qr'] as const;
export type PairingMethodCode = (typeof PAIRING_METHOD_CODES)[number];

/** mdns_service_type（枚举池，v1.2 新登记）：无线调试服务类型，MdnsService.serviceType 与 core.wireless.discover 的 services 参数 */
export const MDNS_SERVICE_TYPE_CODES = ['pairing', 'connect'] as const;
export type MdnsServiceTypeCode = (typeof MDNS_SERVICE_TYPE_CODES)[number];

/** command_status（枚举池） */
export const COMMAND_STATUS_CODES = ['running', 'succeeded', 'failed', 'timeout', 'cancelled'] as const;
export type CommandStatusCode = (typeof COMMAND_STATUS_CODES)[number];

/** activity_source（枚举池）：本进程身份 */
export const ACTIVITY_SOURCE_CODES = ['client', 'mcp'] as const;
export type ActivitySourceCode = (typeof ACTIVITY_SOURCE_CODES)[number];

/** activity_type（枚举池）：活动事件类型 = hub.event.<type> */
export const ACTIVITY_TYPE_CODES = ['screenshot', 'command', 'input', 'app', 'file', 'connection'] as const;
export type ActivityTypeCode = (typeof ACTIVITY_TYPE_CODES)[number];

/** transfer_direction（枚举池） */
export const TRANSFER_DIRECTION_CODES = ['push', 'pull'] as const;
export type TransferDirectionCode = (typeof TRANSFER_DIRECTION_CODES)[number];

/** device_transport（枚举池） */
export const DEVICE_TRANSPORT_CODES = ['usb', 'tcp'] as const;
export type DeviceTransportCode = (typeof DEVICE_TRANSPORT_CODES)[number];

/** device_change_kind（枚举池） */
export const DEVICE_CHANGE_KIND_CODES = ['added', 'removed', 'changed', 'tracking', 'untracked'] as const;
export type DeviceChangeKindCode = (typeof DEVICE_CHANGE_KIND_CODES)[number];

/** input_type（枚举池） */
export const INPUT_TYPE_CODES = ['tap', 'swipe', 'text', 'keyevent'] as const;
export type InputTypeCode = (typeof INPUT_TYPE_CODES)[number];

/** app_scope（枚举池） */
export const APP_SCOPE_CODES = ['third_party', 'all'] as const;
export type AppScopeCode = (typeof APP_SCOPE_CODES)[number];

/** app_action（枚举池） */
export const APP_ACTION_CODES = ['install', 'uninstall', 'start', 'stop'] as const;
export type AppActionCode = (typeof APP_ACTION_CODES)[number];

/** connection_action（枚举池） */
export const CONNECTION_ACTION_CODES = ['pair', 'connect', 'disconnect', 'tcpip', 'usb'] as const;
export type ConnectionActionCode = (typeof CONNECTION_ACTION_CODES)[number];

/** adb_source（枚举池） */
export const ADB_SOURCE_CODES = ['manual', 'env', 'path'] as const;
export type AdbSourceCode = (typeof ADB_SOURCE_CODES)[number];

/** transfer_status（枚举池） */
export const TRANSFER_STATUS_CODES = ['running', 'succeeded', 'failed'] as const;
export type TransferStatusCode = (typeof TRANSFER_STATUS_CODES)[number];

/** logcat_end_reason（枚举池） */
export const LOGCAT_END_REASON_CODES = ['stopped', 'replaced', 'device_lost', 'host_exit', 'error'] as const;
export type LogcatEndReasonCode = (typeof LOGCAT_END_REASON_CODES)[number];

/** property_group（枚举池，v1.5 新登记）：系统属性分组；顺序即界面上的分组显示顺序，也是契约 §3.4.4 分组规则的匹配顺序（先匹配者优先） */
export const PROPERTY_GROUP_CODES = ['build', 'hardware', 'product', 'boot', 'storage', 'services', 'network', 'media', 'runtime', 'debug', 'vendor', 'config', 'other'] as const;
export type PropertyGroupCode = (typeof PROPERTY_GROUP_CODES)[number];

/** log_level（公共枚举）：由低到高 */
export const LOG_LEVEL_CODES = ['V', 'D', 'I', 'W', 'E', 'F'] as const;
export type LogLevelCode = (typeof LOG_LEVEL_CODES)[number];

/** android_keycode（公共枚举）：常用键 code → Android 键码数字 */
export const ANDROID_KEYCODES = {
  HOME: 3,
  BACK: 4,
  APP_SWITCH: 187,
  MENU: 82,
  BACKSPACE: 67,
  ENTER: 66,
  TAB: 61,
  SPACE: 62,
  ESCAPE: 111,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  DPAD_CENTER: 23,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  VOLUME_MUTE: 164,
  POWER: 26,
  CAMERA: 27,
} as const;
export type AndroidKeyCode = keyof typeof ANDROID_KEYCODES;

/** output_stream（公共枚举） */
export const OUTPUT_STREAM_CODES = ['stdout', 'stderr'] as const;
export type OutputStreamCode = (typeof OUTPUT_STREAM_CODES)[number];

/** hub_close_code（公共枚举）：服务端关闭连接时使用的 WebSocket 关闭码 */
export const HUB_CLOSE_CODES = { TOKEN_REJECTED: 4001, HANDSHAKE_TIMEOUT: 4002, FRAME_INVALID: 4003 } as const;

/** platform（公共枚举） */
export const PLATFORM_CODES = ['win32', 'darwin', 'linux'] as const;
export type PlatformCode = (typeof PLATFORM_CODES)[number];

/** 判断值是否属于某个枚举码元组 */
export function isCodeOf<T extends string>(codes: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (codes as readonly string[]).includes(value);
}
