// 字典（PageSpec 第 3 章）：由枚举池 / 公共枚举生成 code + label（+ 状态标签的 AntD 预设色）。
// 界面不内联定义值表（G1-07）；取值以 {conv.enum_pool} / {conv.common_enums} 为准。
import type {
  AdbSource,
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
  PairingMethod,
  PairingStatus,
  Platform,
  PropertyGroup,
  RegistrationStatus,
  TransferDirection,
  TransferStatus,
} from '../../../shared/types';

export type TagColor = 'default' | 'success' | 'processing' | 'error' | 'warning' | 'cyan' | 'purple' | 'geekblue' | 'blue' | 'gold' | 'green';

export interface DictItem<C extends string = string> {
  code: C;
  label: string;
}
export interface ColorDictItem<C extends string = string> extends DictItem<C> {
  color: TagColor;
  /** 加粗（如 Fatal 级别） */
  bold?: boolean;
}

export const deviceState: ColorDictItem<DeviceState>[] = [
  { code: 'device', label: '已连接', color: 'success' },
  { code: 'offline', label: '离线', color: 'default' },
  { code: 'unauthorized', label: '未授权', color: 'warning' },
  { code: 'recovery', label: 'Recovery', color: 'processing' },
  { code: 'connecting', label: '连接中', color: 'processing' },
];

export const deviceTransport: ColorDictItem<DeviceTransport>[] = [
  { code: 'usb', label: 'USB', color: 'default' },
  { code: 'tcp', label: 'TCP', color: 'processing' },
];

export const connectionMode: ColorDictItem<ConnectionMode>[] = [
  { code: 'usb', label: 'USB', color: 'default' },
  { code: 'wireless_pairing', label: '无线调试（配对）', color: 'processing' },
  { code: 'wireless_tcpip', label: '无线（TCP 端口）', color: 'cyan' },
];

export const pairingStatus: ColorDictItem<PairingStatus>[] = [
  { code: 'idle', label: '未开始', color: 'default' },
  { code: 'waiting', label: '等待扫码', color: 'processing' },
  { code: 'pairing', label: '配对中', color: 'processing' },
  { code: 'paired', label: '已配对', color: 'cyan' },
  { code: 'discovering', label: '发现端口中', color: 'processing' },
  { code: 'connecting', label: '连接中', color: 'processing' },
  { code: 'failed', label: '失败', color: 'error' },
];

export const pairingMethod: ColorDictItem<PairingMethod>[] = [
  { code: 'code', label: '配对码', color: 'default' },
  { code: 'qr', label: '二维码', color: 'cyan' },
];

export const registrationStatus: ColorDictItem<RegistrationStatus>[] = [
  { code: 'registered', label: '已注册', color: 'success' },
  { code: 'missing', label: '未注册', color: 'default' },
  { code: 'stale', label: '需更新', color: 'warning' },
  { code: 'failed', label: '失败', color: 'error' },
];

export const activityType: ColorDictItem[] = [
  { code: 'screenshot', label: '截图', color: 'cyan' },
  { code: 'command', label: '命令', color: 'geekblue' },
  { code: 'input', label: '输入', color: 'blue' },
  { code: 'app', label: '应用', color: 'purple' },
  { code: 'file', label: '文件', color: 'gold' },
  { code: 'connection', label: '连接', color: 'green' },
];

export const activitySource: ColorDictItem[] = [
  { code: 'client', label: '本机', color: 'default' },
  { code: 'mcp', label: 'MCP 代理', color: 'purple' },
];

export const transferDirection: ColorDictItem<TransferDirection>[] = [
  { code: 'push', label: '推送', color: 'blue' },
  { code: 'pull', label: '拉取', color: 'green' },
];

export const transferStatus: ColorDictItem<TransferStatus>[] = [
  { code: 'running', label: '进行中', color: 'processing' },
  { code: 'succeeded', label: '成功', color: 'success' },
  { code: 'failed', label: '失败', color: 'error' },
];

export const commandStatus: ColorDictItem<CommandStatus>[] = [
  { code: 'running', label: '执行中', color: 'processing' },
  { code: 'succeeded', label: '成功', color: 'success' },
  { code: 'failed', label: '失败', color: 'error' },
  { code: 'timeout', label: '超时', color: 'warning' },
  { code: 'cancelled', label: '已取消', color: 'default' },
];

export const logcatEndReason: ColorDictItem<LogcatEndReason>[] = [
  { code: 'stopped', label: '用户停止', color: 'default' },
  { code: 'replaced', label: '被替换', color: 'processing' },
  { code: 'device_lost', label: '设备丢失', color: 'warning' },
  { code: 'host_exit', label: '宿主退出', color: 'default' },
  { code: 'error', label: '错误', color: 'error' },
];

/** property_group（v1.6）：系统属性分组，顺序即界面上的分组显示顺序；只作折叠标题（纯文字 + 条数），不着色 */
export const propertyGroup: DictItem<PropertyGroup>[] = [
  { code: 'build', label: '系统版本与构建' },
  { code: 'hardware', label: '硬件平台' },
  { code: 'product', label: '产品信息' },
  { code: 'boot', label: '启动与安全' },
  { code: 'storage', label: '存储与加密' },
  { code: 'services', label: '系统服务状态' },
  { code: 'network', label: '网络与通话' },
  { code: 'media', label: '多媒体与外设' },
  { code: 'runtime', label: '运行时与兼容性' },
  { code: 'debug', label: '调试与日志' },
  { code: 'vendor', label: '厂商定制' },
  { code: 'config', label: '系统配置与状态' },
  { code: 'other', label: '其他' },
];

export const appScope: DictItem<AppScope>[] = [
  { code: 'third_party', label: '第三方' },
  { code: 'all', label: '全部' },
];

export const appAction: DictItem<AppAction>[] = [
  { code: 'install', label: '安装' },
  { code: 'uninstall', label: '卸载' },
  { code: 'start', label: '启动' },
  { code: 'stop', label: '停止' },
];

export const connectionAction: DictItem<ConnectionAction>[] = [
  { code: 'pair', label: '配对' },
  { code: 'connect', label: '连接' },
  { code: 'disconnect', label: '断开' },
  { code: 'tcpip', label: '切换端口' },
  { code: 'usb', label: '切回 USB' },
];

export const inputType: DictItem<InputType>[] = [
  { code: 'tap', label: '点按' },
  { code: 'swipe', label: '滑动' },
  { code: 'text', label: '文本' },
  { code: 'keyevent', label: '按键' },
];

export const deviceChangeKind: DictItem<DeviceChangeKind>[] = [
  { code: 'added', label: '新增' },
  { code: 'removed', label: '移除' },
  { code: 'changed', label: '状态变化' },
  { code: 'tracking', label: '跟踪中' },
  { code: 'untracked', label: '未跟踪' },
];

export const adbSource: ColorDictItem<AdbSource>[] = [
  { code: 'manual', label: '手动指定', color: 'cyan' },
  { code: 'env', label: '环境变量', color: 'blue' },
  { code: 'path', label: '系统路径', color: 'default' },
];

/** log_level：V – F（由低到高） */
export const logLevel: ColorDictItem<LogLevel>[] = [
  { code: 'V', label: 'Verbose', color: 'default' },
  { code: 'D', label: 'Debug', color: 'blue' },
  { code: 'I', label: 'Info', color: 'green' },
  { code: 'W', label: 'Warn', color: 'warning' },
  { code: 'E', label: 'Error', color: 'error' },
  { code: 'F', label: 'Fatal', color: 'error', bold: true },
];
/** 级别顺序（levelMin 比较） */
export const logLevelOrder: LogLevel[] = ['V', 'D', 'I', 'W', 'E', 'F'];

export const androidKeycode: DictItem<AndroidKeycode>[] = [
  { code: 'HOME', label: '主页' },
  { code: 'BACK', label: '返回' },
  { code: 'APP_SWITCH', label: '最近任务' },
  { code: 'MENU', label: '菜单' },
  { code: 'BACKSPACE', label: '退格' },
  { code: 'ENTER', label: '回车' },
  { code: 'TAB', label: 'Tab' },
  { code: 'SPACE', label: '空格' },
  { code: 'ESCAPE', label: 'Esc' },
  { code: 'DPAD_UP', label: '方向上' },
  { code: 'DPAD_DOWN', label: '方向下' },
  { code: 'DPAD_LEFT', label: '方向左' },
  { code: 'DPAD_RIGHT', label: '方向右' },
  { code: 'DPAD_CENTER', label: '方向确认' },
  { code: 'VOLUME_UP', label: '音量加' },
  { code: 'VOLUME_DOWN', label: '音量减' },
  { code: 'VOLUME_MUTE', label: '静音' },
  { code: 'POWER', label: '电源' },
  { code: 'CAMERA', label: '相机' },
];
/** 输入面板的常用键按钮 */
export const commonKeys: AndroidKeycode[] = ['HOME', 'BACK', 'APP_SWITCH', 'POWER', 'VOLUME_UP', 'VOLUME_DOWN'];

/** ai_tool：固定顺序 zcode / cursor / codex */
export const aiTool: DictItem<AiTool>[] = [
  { code: 'zcode', label: 'ZCode' },
  { code: 'cursor', label: 'Cursor' },
  { code: 'codex', label: 'Codex' },
];
export const aiToolOrder: AiTool[] = ['zcode', 'cursor', 'codex'];

export const configFormat: DictItem<ConfigFormat>[] = [
  { code: 'json', label: 'JSON' },
  { code: 'toml', label: 'TOML' },
];

export const locale: DictItem<Locale>[] = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'en-US', label: 'English' },
];

export const platform: DictItem<Platform>[] = [
  { code: 'win32', label: 'Windows' },
  { code: 'darwin', label: 'macOS' },
  { code: 'linux', label: 'Linux' },
];

export const labelOf = <C extends string>(dict: DictItem<C>[], code: C | null | undefined, fallback = '—'): string =>
  code === null || code === undefined ? fallback : (dict.find((d) => d.code === code)?.label ?? fallback);

export const colorOf = <C extends string>(dict: ColorDictItem<C>[], code: C | null | undefined): TagColor =>
  dict.find((d) => d.code === code)?.color ?? 'default';

/** 取整条字典项（不存在时返回 undefined） */
export const itemOf = <C extends string, D extends DictItem<C>>(dict: D[], code: C | null | undefined): D | undefined =>
  code === null || code === undefined ? undefined : dict.find((d) => d.code === code);
