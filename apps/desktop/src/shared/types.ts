// 桌面端共享类型：镜像 D3 契约 {ws.api}/device-console-mcp.md 4.1（核心领域对象）、
// IPC 契约 {ws.api}/device-console-ipc.md 4.1（桌面端聚合根）与 4.4.3（广播载荷）。
// 这些类型经 IPC（结构化克隆）在 main / preload / renderer 三端之间流动，只依赖 ES 与 DOM 共有的类型。
// 枚举 code 的取值以枚举池 / 公共枚举为准，这里的字面量联合只作类型约束（不在界面内联定义值表，G1-07）。

// ---------- 枚举 code（来源：{conv.enum_pool} / {conv.common_enums}） ----------

export type DeviceState = 'device' | 'offline' | 'unauthorized' | 'recovery' | 'connecting';
export type ConnectionMode = 'usb' | 'wireless_pairing' | 'wireless_tcpip';
/** 已配对设备只允许两种无线方式 */
export type WirelessConnectionMode = Exclude<ConnectionMode, 'usb'>;
export type PairingStatus = 'idle' | 'waiting' | 'pairing' | 'paired' | 'discovering' | 'connecting' | 'failed';
/** 配对方式（v1.2）：code 配对码；qr 二维码（仅桌面端） */
export type PairingMethod = 'code' | 'qr';
/** 无线调试服务类型（v1.2）：pairing 配对服务；connect 连接服务 */
export type MdnsServiceType = 'pairing' | 'connect';
/** 无线服务发现的返回方式：window 窗口结束返回全部；first 首个服务到达即返回 */
export type DiscoverMode = 'window' | 'first';
export type CommandStatus = 'running' | 'succeeded' | 'failed' | 'timeout' | 'cancelled';
export type ActivitySource = 'client' | 'mcp';
export type ActivityType = 'screenshot' | 'command' | 'input' | 'app' | 'file' | 'connection';
export type TransferDirection = 'push' | 'pull';
export type AiTool = 'zcode' | 'cursor' | 'codex';
export type RegistrationStatus = 'missing' | 'registered' | 'stale' | 'failed';
export type DeviceTransport = 'usb' | 'tcp';
export type DeviceChangeKind = 'added' | 'removed' | 'changed' | 'tracking' | 'untracked';
export type InputType = 'tap' | 'swipe' | 'text' | 'keyevent';
export type AppScope = 'third_party' | 'all';
export type AppAction = 'install' | 'uninstall' | 'start' | 'stop';
export type ConnectionAction = 'pair' | 'connect' | 'disconnect' | 'tcpip' | 'usb';
export type AdbSource = 'manual' | 'env' | 'path';
export type TransferStatus = 'running' | 'succeeded' | 'failed';
export type LogcatEndReason = 'stopped' | 'replaced' | 'device_lost' | 'host_exit' | 'error';
/** 系统属性分组（v1.6，枚举池 property_group）：13 个 code，顺序即界面上的分组显示顺序 */
export type PropertyGroup = 'build' | 'hardware' | 'product' | 'boot' | 'storage' | 'services' | 'network' | 'media' | 'runtime' | 'debug' | 'vendor' | 'config' | 'other';
export type LogLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'F';
export type Locale = 'zh-CN' | 'en-US';
export type Platform = 'win32' | 'darwin' | 'linux';
export type ConfigFormat = 'json' | 'toml';
export type OutputStream = 'stdout' | 'stderr';
export type HubCloseCode = 4001 | 4002 | 4003;
export type AndroidKeycode =
  | 'HOME'
  | 'BACK'
  | 'APP_SWITCH'
  | 'MENU'
  | 'BACKSPACE'
  | 'ENTER'
  | 'TAB'
  | 'SPACE'
  | 'ESCAPE'
  | 'DPAD_UP'
  | 'DPAD_DOWN'
  | 'DPAD_LEFT'
  | 'DPAD_RIGHT'
  | 'DPAD_CENTER'
  | 'VOLUME_UP'
  | 'VOLUME_DOWN'
  | 'VOLUME_MUTE'
  | 'POWER'
  | 'CAMERA';

// ---------- 核心：环境与设备（D3 4.4.2） ----------

export interface AdbEnv {
  ok: boolean;
  path: string | null;
  version: string | null;
  source: AdbSource | null;
  error: { code: string; message: string } | null;
}

export interface Device {
  serial: string;
  state: DeviceState;
  transport: DeviceTransport;
  connectionMode: ConnectionMode;
  model: string;
  product: string;
}

/** 设备属性（值对象）：原始键值原样保留；label / group 是共享核心按键名标注的派生信息（MCP 契约 3.4.4），桌面端透传、不另行标注（IPC-15） */
export interface DeviceProperty {
  key: string;
  value: string;
  /** 常见属性的中文名；键在核心的常见属性清单内才有，否则省略 */
  label?: string;
  /** 所属分组（枚举池 property_group 的 code）；每条属性恰有一个 */
  group: PropertyGroup;
}

export interface DeviceDetail {
  serial: string;
  summary: {
    model: string | null;
    brand: string | null;
    androidVersion: string | null;
    sdkLevel: string | null;
    resolution: { width: number; height: number } | null;
  };
  properties: DeviceProperty[];
}

export interface DeviceChangeEvent {
  kind: DeviceChangeKind;
  device?: Device;
  at: string;
}

export interface ConnectResult {
  ok: true;
  serial: string;
  host: string;
  port: number;
  state: DeviceState;
  message?: string;
}

export interface DisconnectResult {
  ok: true;
  target: string;
  message?: string;
}

export interface TcpipResult {
  ok: true;
  serial: string;
  port: number;
  transport: 'tcp';
}

export interface UsbSwitchResult {
  ok: true;
  serial: string;
}

export interface PairResult {
  status: 'paired';
  host: string;
  port: number;
}

// ---------- 核心：无线服务发现（D3 4.4.2 core.wireless.discover，v1.2） ----------

/** mDNS 服务条目（值对象，不持久化）：name 为服务实例名，port 是该服务的端口（配对端口或连接端口） */
export interface MdnsService {
  name: string;
  serviceType: MdnsServiceType;
  host: string;
  port: number;
}

export interface DiscoverResult {
  services: MdnsService[];
  /** true = 环境不可用（套接字 / 组播失败、无网络）；不表现为错误（D-12 / INV-14） */
  unavailable: boolean;
  scannedMs: number;
}

/** 二维码配对的准备材料（ipc:pair.prepare 响应，I-16）：只在内存与向导内存在，不落盘、不记日志（P-11） */
export interface QrPairMaterial {
  name: string;
  password: string;
  uri: string;
}

// ---------- 核心：隶属设备的对象（D3 4.1.1） ----------

export interface AppPackageInfo {
  package: string;
  name: string;
  versionName: string | null;
  versionCode: number | null;
  system: boolean;
  enabled: boolean;
}

export interface AppListResult {
  items: AppPackageInfo[];
  partial: boolean;
}

export interface AppOpResult {
  ok: true;
  action: AppAction;
  package: string;
  message?: string;
  durationMs: number;
}

/** 应用显示名（core.apps.label 返回的内联结构，v1.8 / IPC 契约 v1.5）：name 为 APK 内声明的显示名 */
export interface AppLabel {
  package: string;
  name: string;
}

export interface FileEntry {
  path: string;
  name: string;
  size: number;
  isDir: boolean;
  mtime: string | null;
}

export interface FileListResult {
  path: string;
  entries: FileEntry[];
}

export interface FileTransfer {
  id: string;
  serial: string;
  direction: TransferDirection;
  local: string;
  remote: string;
  bytes: number;
  status: TransferStatus;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  message: string | null;
}

export interface Screenshot {
  id: string;
  serial: string;
  width: number;
  height: number;
  bytes: number;
  tookMs: number;
  takenAt: string;
  source: ActivitySource;
  png: Uint8Array;
}

export interface InputEvent {
  id: string;
  serial: string;
  at: string;
  type: InputType;
  args: Record<string, string | number>;
  source: ActivitySource;
}

export interface CommandRecord {
  id: string;
  serial: string;
  source: ActivitySource;
  command: string;
  argv: string[];
  stdout: string;
  stderr: string;
  exitCode: number | null;
  startedAt: string;
  durationMs: number;
  status: CommandStatus;
  truncated: boolean;
}

export interface LogcatFilters {
  levelMin?: LogLevel;
  tags?: string[];
  pid?: number;
  keyword?: string;
}

export interface LogcatSession {
  id: string;
  serial: string;
  filters: LogcatFilters;
  startedAt: string;
  endedAt: string | null;
  endReason: LogcatEndReason | null;
  droppedLines: number;
}

export interface LogcatLine {
  time: string;
  pid: number;
  level: LogLevel;
  tag: string;
  message: string;
}

export interface LogcatHandle {
  session: LogcatSession;
  stop(): Promise<LogcatSession>;
  updateFilters(filters: LogcatFilters): Promise<LogcatSession>;
}

// ---------- 核心：活动事件（D3 4.1.2） ----------

export interface ScreenshotPayload {
  screenshotId: string;
  serial: string;
  width: number;
  height: number;
  tookMs: number;
  bytes: number;
}

export interface CommandPayload {
  commandId: string;
  serial: string;
  command: string;
  status: CommandStatus;
  exitCode: number | null;
  durationMs: number;
  truncated: boolean;
  stdoutPreview: string;
  stderrPreview: string;
}

export interface InputPayload {
  inputId: string;
  serial: string;
  inputType: InputType;
  args: Record<string, string | number>;
}

export interface AppPayload {
  serial: string;
  action: AppAction;
  package: string;
  ok: boolean;
  message: string | null;
}

export interface FilePayload {
  transferId: string;
  serial: string;
  direction: TransferDirection;
  local: string;
  remote: string;
  bytes: number;
  status: TransferStatus;
  message: string | null;
}

export interface ConnectionPayload {
  serial: string | null;
  host: string;
  port: number;
  action: ConnectionAction;
  ok: boolean;
  message: string | null;
}

export interface ActivityEvent<T extends ActivityType = ActivityType> {
  id: string;
  type: T;
  serial: string | null;
  source: ActivitySource;
  at: string;
  payload: T extends 'screenshot'
    ? ScreenshotPayload
    : T extends 'command'
      ? CommandPayload
      : T extends 'input'
        ? InputPayload
        : T extends 'app'
          ? AppPayload
          : T extends 'file'
            ? FilePayload
            : T extends 'connection'
              ? ConnectionPayload
              : never;
}

/** 广播到渲染层的活动事件：MCP 来源的截图由主进程把 pngBase64 解码为 png 附加（IPC-8） */
export type ActivityBroadcast<T extends ActivityType = ActivityType> = ActivityEvent<T> & { png?: Uint8Array };

export type ActivityPayloadOf<T extends ActivityType> = ActivityEvent<T>['payload'];

// ---------- 桌面端聚合根（IPC 契约 4.1） ----------

export interface ClientConfig {
  adbPath: string | null;
  locale: Locale;
  lastSerial: string | null;
  hubPort: number | null;
  rememberLastDevice: boolean;
}

/**
 * 已配对设备（v1.2 合并原连接档案 / 配对记录）：只存连接地址；port 固定表示连接端口。
 * 配对端口、配对码、二维码密码永不写入（INV-13 / P-11）；别名不要求唯一。
 */
export interface PairedDevice {
  id: string;
  alias: string | null;
  host: string;
  port: number;
  connectionMode: WirelessConnectionMode;
  /** 配对成功时间；wireless_tcpip 记录为 null */
  pairedAt: string | null;
  /** 连接已配对设备成功时更新 */
  lastConnectedAt: string | null;
}

/** 响应视图：online 按 adb 当前列表实时计算、不存储（ADR-003 / IPC-13） */
export interface PairedDeviceView extends PairedDevice {
  online: boolean;
}

export interface McpRegistration {
  tool: AiTool;
  configPath: string;
  exists: boolean;
  command: string | null;
  args: string[] | null;
  expectedCommand: string;
  expectedArgs: string[];
  status: RegistrationStatus;
  backupPath: string | null;
  backupAt: string | null;
  registeredAt: string | null;
  error: { code: string; message: string } | null;
}

export interface McpRegisterResultItem {
  tool: AiTool;
  status: RegistrationStatus;
  configPath: string;
  backupPath?: string;
  backupAt?: string;
  error?: { code: string; message: string };
}

export interface McpExport {
  tool: AiTool;
  format: ConfigFormat;
  fragment: string;
  entry: { command: string; args: string[] };
}

export interface HubStatus {
  port: number | null;
  connections: number;
  status: 'listening' | 'stopped';
}

export interface AppAbout {
  version: string;
  coreVersion: string;
  nodeVersion: string;
  electron: string;
  platform: Platform;
}

// ---------- 广播载荷（IPC 契约 4.4.3） ----------

/** 配对 / 连接进度（v1.2：新增 waiting / discovering 态与 method；waiting / discovering 时 host / port 可缺省） */
export interface PairingProgress {
  state: PairingStatus;
  method?: PairingMethod;
  host?: string;
  port?: number;
  error?: { code: string; message: string };
}

export interface CommandEvent {
  commandId: string;
  serial: string;
  kind: 'start' | 'chunk' | 'state';
  record?: CommandRecord;
  stream?: OutputStream;
  text?: string;
}

export interface LogcatEvent {
  sessionId: string;
  serial: string;
  lines: LogcatLine[];
  dropped: number;
  ended?: LogcatSession;
}

// ---------- 本地同步通道帧（D3 4.4.4；服务端在桌面端） ----------

export interface HubHello {
  v: 1;
  type: 'hub.hello';
  name: string;
  version: string;
  pid: number;
}

export interface HubWelcome {
  v: 1;
  type: 'hub.welcome';
  serverVersion: string;
}

export interface HubEventFrame {
  v: 1;
  type: `hub.event.${ActivityType}`;
  sentAt: string;
  event: ActivityEvent & { pngBase64?: string };
}

/** 发现文件 hub.json 的内容；渲染层永远拿不到 token（INV-12） */
export interface HubDiscovery {
  protocol: 1;
  port: number;
  token: string;
  pid: number;
  startedAt: string;
}
