// 枚举 code 清单（值）——与 {conv.enum_pool} / {conv.common_enums} 一一对应，G1-07：不在界面内联定义值表。
// 界面显示用的 label / 颜色由渲染层 constants/dict.ts 生成；主进程只用这里的 code 做校验。
import type {
  AdbSource,
  ActivitySource,
  ActivityType,
  AiTool,
  AndroidKeycode,
  AppAction,
  AppScope,
  CommandStatus,
  ConfigFormat,
  ConnectionAction,
  ConnectionMode,
  DeviceChangeKind,
  DeviceState,
  DeviceTransport,
  InputType,
  Locale,
  LogcatEndReason,
  LogLevel,
  MdnsServiceType,
  PairingMethod,
  PairingStatus,
  RegistrationStatus,
  TransferDirection,
  TransferStatus,
  WirelessConnectionMode,
} from './types';

export const DEVICE_STATES = ['device', 'offline', 'unauthorized', 'recovery', 'connecting'] as const satisfies readonly DeviceState[];
export const CONNECTION_MODES = ['usb', 'wireless_pairing', 'wireless_tcpip'] as const satisfies readonly ConnectionMode[];
export const WIRELESS_CONNECTION_MODES = ['wireless_pairing', 'wireless_tcpip'] as const satisfies readonly WirelessConnectionMode[];
export const PAIRING_STATUSES = ['idle', 'waiting', 'pairing', 'paired', 'discovering', 'connecting', 'failed'] as const satisfies readonly PairingStatus[];
export const PAIRING_METHODS = ['code', 'qr'] as const satisfies readonly PairingMethod[];
export const MDNS_SERVICE_TYPES = ['pairing', 'connect'] as const satisfies readonly MdnsServiceType[];
export const COMMAND_STATUSES = ['running', 'succeeded', 'failed', 'timeout', 'cancelled'] as const satisfies readonly CommandStatus[];
export const ACTIVITY_SOURCES = ['client', 'mcp'] as const satisfies readonly ActivitySource[];
export const ACTIVITY_TYPES = ['screenshot', 'command', 'input', 'app', 'file', 'connection'] as const satisfies readonly ActivityType[];
export const TRANSFER_DIRECTIONS = ['push', 'pull'] as const satisfies readonly TransferDirection[];
export const AI_TOOLS = ['zcode', 'cursor', 'codex'] as const satisfies readonly AiTool[];
export const REGISTRATION_STATUSES = ['missing', 'registered', 'stale', 'failed'] as const satisfies readonly RegistrationStatus[];
export const DEVICE_TRANSPORTS = ['usb', 'tcp'] as const satisfies readonly DeviceTransport[];
export const DEVICE_CHANGE_KINDS = ['added', 'removed', 'changed', 'tracking', 'untracked'] as const satisfies readonly DeviceChangeKind[];
export const INPUT_TYPES = ['tap', 'swipe', 'text', 'keyevent'] as const satisfies readonly InputType[];
export const APP_SCOPES = ['third_party', 'all'] as const satisfies readonly AppScope[];
export const APP_ACTIONS = ['install', 'uninstall', 'start', 'stop'] as const satisfies readonly AppAction[];
export const CONNECTION_ACTIONS = ['pair', 'connect', 'disconnect', 'tcpip', 'usb'] as const satisfies readonly ConnectionAction[];
export const ADB_SOURCES = ['manual', 'env', 'path'] as const satisfies readonly AdbSource[];
export const TRANSFER_STATUSES = ['running', 'succeeded', 'failed'] as const satisfies readonly TransferStatus[];
export const LOGCAT_END_REASONS = ['stopped', 'replaced', 'device_lost', 'host_exit', 'error'] as const satisfies readonly LogcatEndReason[];
export const LOG_LEVELS = ['V', 'D', 'I', 'W', 'E', 'F'] as const satisfies readonly LogLevel[];
export const ANDROID_KEYCODES = [
  'HOME',
  'BACK',
  'APP_SWITCH',
  'MENU',
  'BACKSPACE',
  'ENTER',
  'TAB',
  'SPACE',
  'ESCAPE',
  'DPAD_UP',
  'DPAD_DOWN',
  'DPAD_LEFT',
  'DPAD_RIGHT',
  'DPAD_CENTER',
  'VOLUME_UP',
  'VOLUME_DOWN',
  'VOLUME_MUTE',
  'POWER',
  'CAMERA',
] as const satisfies readonly AndroidKeycode[];
export const LOCALES = ['zh-CN', 'en-US'] as const satisfies readonly Locale[];
export const CONFIG_FORMATS = ['json', 'toml'] as const satisfies readonly ConfigFormat[];

/** 日志级别由低到高的顺序（用于 levelMin 比较） */
export const LOG_LEVEL_ORDER: readonly LogLevel[] = LOG_LEVELS;

export const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

export const isLogLevel = (v: unknown): v is LogLevel => isOneOf(LOG_LEVELS, v);
export const isLogcatEndReason = (v: unknown): v is LogcatEndReason => isOneOf(LOGCAT_END_REASONS, v);
export const isActivityType = (v: unknown): v is ActivityType => isOneOf(ACTIVITY_TYPES, v);
export const isAiTool = (v: unknown): v is AiTool => isOneOf(AI_TOOLS, v);
export const isMdnsServiceType = (v: unknown): v is MdnsServiceType => isOneOf(MDNS_SERVICE_TYPES, v);
