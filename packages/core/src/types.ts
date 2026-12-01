// 领域类型（D3 契约 device-console-mcp.md §4.1.1 / §4.1.2 / §4.4.2）。
// 这些接口是 MCP 服务与桌面端 IPC 层的唯一契约：签名或字段变更须两端同步评估（mcp-specs §4）。
// 枚举字段的类型一律为枚举码类型（见 enums.ts），不在本文件内联值表。

import type {
  ActivitySourceCode,
  ActivityTypeCode,
  AdbSourceCode,
  AppActionCode,
  AppScopeCode,
  CommandStatusCode,
  ConnectionActionCode,
  ConnectionModeCode,
  DeviceChangeKindCode,
  DeviceStateCode,
  DeviceTransportCode,
  InputTypeCode,
  LogcatEndReasonCode,
  LogLevelCode,
  OutputStreamCode,
  TransferDirectionCode,
  TransferStatusCode,
} from './enums';
import type { EventSink } from './events';
import type { Runner } from './runner';
import type { ErrorCode } from './errors';

// ---------------------------------------------------------------------------
// 枚举 / 常量字面量联合（契约中以行内字面量定义的取值）
// ---------------------------------------------------------------------------

/** logcat 行的级别取公共枚举 log_level 的 code */
export type LogLevel = LogLevelCode;

// ---------------------------------------------------------------------------
// 设备聚合根（§4.1.1）
// ---------------------------------------------------------------------------

/** 连接方式（值对象）：嵌入设备；tcp 设备的 host / port 取自 serial */
export interface ConnectionMode {
  mode: ConnectionModeCode;
  host: string | null;
  port: number | null;
}

/** 设备（聚合根）：事实源 = adb，每次查询即真值（P-03），核心不缓存 */
export interface Device {
  /** adb 序列号（tcp 设备为 ip:port） */
  serial: string;
  /** device_state 的 code；不含 connecting（客户端进度态） */
  state: DeviceStateCode;
  /** device_transport 的 code；由 serial 推断（含冒号 → tcp） */
  transport: DeviceTransportCode;
  /** connection_mode 的 code；usb 设备为 usb；tcp 设备未命中记录时为 wireless_tcpip */
  connectionMode: ConnectionModeCode;
  /** 来自 `devices -l` 的 model 字段 */
  model: string;
  /** 来自 `devices -l` 的 product 字段 */
  product: string;
}

/** 设备属性（值对象）：getprop 行 */
export interface DeviceProperty {
  key: string;
  value: string;
}

/** 应用（实体） */
export interface AppInfo {
  package: string;
  /** v1 取包名 */
  name: string;
  versionName: string | null;
  versionCode: number | null;
  system: boolean;
  enabled: boolean;
}

/** 文件条目（值对象） */
export interface FileEntry {
  /** 完整路径 */
  path: string;
  name: string;
  /** 字节 */
  size: number;
  isDir: boolean;
  /** ISO 时间（设备时区未知，按原值换算）；无法解析为 null */
  mtime: string | null;
}

/** 截图（实体）：双投递对象（P-05） */
export interface Screenshot {
  /** `scr_` 前缀 */
  id: string;
  serial: string;
  width: number;
  height: number;
  /** 字节数 */
  bytes: number;
  /** 核心侧耗时 */
  tookMs: number;
  /** ISO */
  takenAt: string;
  source: ActivitySourceCode;
  /** PNG 字节 */
  png: Uint8Array;
}

/** 输入事件（实体） */
export interface InputEvent {
  /** `in_` 前缀 */
  id: string;
  serial: string;
  /** ISO */
  at: string;
  type: InputTypeCode;
  /** 坐标 / 文本长度 / 键码；text 类型只含 length，不回传文本明文 */
  args: Record<string, string | number>;
  source: ActivitySourceCode;
}

/** 文件传输（实体） */
export interface FileTransfer {
  /** `ft_` 前缀 */
  id: string;
  serial: string;
  direction: TransferDirectionCode;
  /** 本地路径 */
  local: string;
  /** 设备路径 */
  remote: string;
  /** 已传输字节 */
  bytes: number;
  status: TransferStatusCode;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  /** 失败原因 */
  message: string | null;
}

/** 命令记录（实体）：双投递对象（P-05） */
export interface CommandRecord {
  /** `cmd_` 前缀 */
  id: string;
  serial: string;
  source: ActivitySourceCode;
  /** 原始命令字符串 */
  command: string;
  /** 实际执行的 argv（含 `-s serial shell -T`） */
  argv: string[];
  /** ≤ 1 MB */
  stdout: string;
  /** ≤ 1 MB */
  stderr: string;
  /** 超时 / 取消为 null */
  exitCode: number | null;
  /** ISO */
  startedAt: string;
  durationMs: number;
  status: CommandStatusCode;
  /** 输出被截断 */
  truncated: boolean;
}

/** 日志过滤条件 */
export interface LogcatFilters {
  levelMin?: LogLevelCode;
  /** `tag` 或 `tag:level` */
  tags?: string[];
  pid?: number;
  /** 包含匹配（核心内匹配） */
  keyword?: string;
}

/** 日志会话（实体） */
export interface LogcatSession {
  /** `log_` 前缀 */
  id: string;
  serial: string;
  filters: LogcatFilters;
  startedAt: string;
  endedAt: string | null;
  endReason: LogcatEndReasonCode | null;
  /** 缓冲溢出丢弃行数 */
  droppedLines: number;
}

/** 日志行（值对象） */
export interface LogcatLine {
  /** ISO（年份取本机当前年） */
  time: string;
  pid: number;
  level: LogLevelCode;
  tag: string;
  message: string;
}

// ---------------------------------------------------------------------------
// 活动事件（§4.1.2）
// ---------------------------------------------------------------------------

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
  /** ≤ 256 字符预览 */
  command: string;
  status: CommandStatusCode;
  exitCode: number | null;
  durationMs: number;
  truncated: boolean;
  /** ≤ 4 KB */
  stdoutPreview: string;
  /** ≤ 4 KB */
  stderrPreview: string;
}

export interface InputPayload {
  inputId: string;
  serial: string;
  inputType: InputTypeCode;
  args: Record<string, string | number>;
}

export interface AppPayload {
  serial: string;
  action: AppActionCode;
  package: string;
  ok: boolean;
  message: string | null;
}

export interface FilePayload {
  transferId: string;
  serial: string;
  direction: TransferDirectionCode;
  local: string;
  remote: string;
  bytes: number;
  status: TransferStatusCode;
  message: string | null;
}

export interface ConnectionPayload {
  /** 配对事件在设备上线前为 null */
  serial: string | null;
  host: string;
  port: number;
  action: ConnectionActionCode;
  ok: boolean;
  message: string | null;
}

export interface ActivityPayloadMap {
  screenshot: ScreenshotPayload;
  command: CommandPayload;
  input: InputPayload;
  app: AppPayload;
  file: FilePayload;
  connection: ConnectionPayload;
}

export type ActivityPayload<T extends ActivityTypeCode = ActivityTypeCode> = ActivityPayloadMap[T];

/** 活动事件（聚合根）：不可变；id 全局唯一；payload 只含 id 与摘要（INV-02） */
export interface ActivityEvent<T extends ActivityTypeCode = ActivityTypeCode> {
  /** `evt_` 前缀 */
  id: string;
  type: T;
  serial: string | null;
  source: ActivitySourceCode;
  /** ISO */
  at: string;
  payload: ActivityPayloadMap[T];
}

/** 设备变化事件（core.devices.track） */
export interface DeviceChangeEvent {
  kind: DeviceChangeKindCode;
  device?: Device;
  at: string;
}

// ---------------------------------------------------------------------------
// 能力返回结构（§4.4.2）
// ---------------------------------------------------------------------------

/** 环境探测结果 */
export interface AdbEnv {
  ok: boolean;
  /** adb 绝对路径 */
  path: string | null;
  /** 如 `Android Debug Bridge version 1.0.41` */
  version: string | null;
  /** manual / env / path */
  source: AdbSourceCode | null;
  /** 不可用时的原因 */
  error: { code: ErrorCode; message: string } | null;
}

export interface DeviceDetail {
  serial: string;
  summary: {
    model: string;
    brand: string;
    androidVersion: string;
    sdkLevel: string;
    resolution: { width: number; height: number } | null;
  };
  properties: DeviceProperty[];
}

export interface ConnectResult {
  ok: true;
  /** host:port */
  serial: string;
  host: string;
  port: number;
  state: DeviceStateCode;
  /** 设备 5 s 内未达 device 时为「设备尚未上线」 */
  message?: string;
}

export interface DisconnectResult {
  ok: true;
  /** host:port 或 'all' */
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

export interface AppListResult {
  items: AppInfo[];
  /** 部分包的版本信息未解析完 */
  partial: boolean;
}

export interface AppOpResult {
  ok: true;
  action: AppActionCode;
  package: string;
  message?: string;
  durationMs: number;
}

export interface FileListResult {
  path: string;
  entries: FileEntry[];
}

export interface LogcatReadResult {
  session: LogcatSession;
  lines: LogcatLine[];
  /** 因 maxLines 截断 */
  truncated: boolean;
}

export interface LogcatHandle {
  session: LogcatSession;
  stop(): Promise<LogcatSession>;
  updateFilters(filters: LogcatFilters): Promise<LogcatSession>;
}

// ---------------------------------------------------------------------------
// 核心实例（D-01：core.instance.create 工厂）
// ---------------------------------------------------------------------------

/** 写 stderr 的日志出口（默认 process.stderr） */
export interface CoreLogger {
  error(message: string): void;
  warn(message: string): void;
}

export interface CoreInstanceOptions {
  /** 默认真实执行器（spawn）；测试注入 fake（P-06） */
  runner?: Runner;
  /** 本进程身份：client（桌面端）/ mcp（MCP 服务） */
  source: ActivitySourceCode;
  /** 覆盖探测到的 adb 路径 */
  adbPath?: string;
  /** 事件汇；默认进程内事件汇 */
  events?: EventSink;
  /** 时钟注入（测试），返回毫秒 epoch */
  now?: () => number;
  /** 日志出口（默认写 stderr） */
  log?: CoreLogger;
  /** 超时覆盖（测试用；字段见 constants.ts TIMEOUTS） */
  timeouts?: Partial<Timeouts>;
}

/** core.env.detect 参数（契约：adbPath? / timeoutMs?；env 为测试注入的环境变量来源） */
export interface EnvDetectOptions {
  /** 覆盖实例的 adbPath；空串 = 回到自动探测 */
  adbPath?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/** 全部超时 / 轮询间隔（ms），默认值见 constants.ts */
export interface Timeouts {
  adbVersion: number;
  devicesList: number;
  getprop: number;
  wmSize: number;
  connect: number;
  pair: number;
  disconnect: number;
  tcpip: number;
  usb: number;
  waitOnline: number;
  waitReappear: number;
  pollInterval: number;
  screenshot: number;
  input: number;
  appList: number;
  install: number;
  uninstall: number;
  appStart: number;
  appStop: number;
  filesList: number;
  transfer: number;
  transferPerMb: number;
  shellDefault: number;
  /** logcat 进程启动后等待首行的最长时间（超时且进程仍存活视为启动成功） */
  logcatStartSettle: number;
  /** track-devices 首轮同步的判定间隔（输出静默多久视为快照结束） */
  trackSettle: number;
  /** track-devices 稳定运行多久后的退出不计入连续失败 */
  trackStable: number;
  /** track-devices 重启退避序列；连续失败达到序列长度后暂停 */
  trackBackoff: number[];
}

export interface Core {
  readonly source: ActivitySourceCode;
  readonly events: EventSink;
  readonly env: {
    detect(options?: EnvDetectOptions): Promise<AdbEnv>;
  };
  readonly devices: {
    list(): Promise<Device[]>;
    track(onEvent: (e: DeviceChangeEvent) => void): () => void;
    detail(serial: string): Promise<DeviceDetail>;
    connect(params: { host: string; port: number }): Promise<ConnectResult>;
    disconnect(params: { host?: string; port?: number; all?: boolean }): Promise<DisconnectResult>;
    tcpip(params: { serial: string; port?: number }): Promise<TcpipResult>;
    usb(params: { serial: string }): Promise<UsbSwitchResult>;
  };
  readonly pair: {
    start(params: { host: string; port: number; code: string }): Promise<PairResult>;
  };
  readonly screen: {
    capture(serial: string): Promise<Screenshot>;
  };
  readonly input: {
    tap(params: { serial: string; x: number; y: number }): Promise<InputEvent>;
    swipe(params: { serial: string; fromX: number; fromY: number; toX: number; toY: number; durationMs?: number }): Promise<InputEvent>;
    text(params: { serial: string; text: string }): Promise<InputEvent>;
    key(params: { serial: string; key: string }): Promise<InputEvent>;
  };
  readonly apps: {
    list(params: { serial: string; scope?: AppScopeCode; keyword?: string }): Promise<AppListResult>;
    install(params: { serial: string; apk: string; replace?: boolean }): Promise<AppOpResult>;
    uninstall(params: { serial: string; pkg: string }): Promise<AppOpResult>;
    start(params: { serial: string; pkg: string; component?: string }): Promise<AppOpResult>;
    stop(params: { serial: string; pkg: string }): Promise<AppOpResult>;
  };
  readonly files: {
    list(params: { serial: string; path?: string }): Promise<FileListResult>;
    push(params: {
      serial: string;
      local: string;
      remoteDir: string;
      onProgress?: (t: FileTransfer) => void;
      signal?: AbortSignal;
    }): Promise<FileTransfer>;
    pull(params: {
      serial: string;
      remote: string;
      localDir: string;
      onProgress?: (t: FileTransfer) => void;
      signal?: AbortSignal;
    }): Promise<FileTransfer>;
  };
  readonly shell: {
    run(params: {
      serial: string;
      command: string;
      timeoutMs?: number;
      onOutput?: (chunk: { stream: OutputStreamCode; text: string }) => void;
      /** 记录创建（running）时回调，携带 commandId——桌面端取消与「开始」广播需要（契约外补充） */
      onStart?: (record: CommandRecord) => void;
      signal?: AbortSignal;
    }): Promise<CommandRecord>;
    cancel(commandId: string): Promise<boolean>;
  };
  readonly logcat: {
    start(params: {
      serial: string;
      filters?: LogcatFilters;
      onLines: (lines: LogcatLine[], dropped: number) => void;
      onEnded?: (session: LogcatSession) => void;
    }): Promise<LogcatHandle>;
    read(params: {
      serial: string;
      filters?: LogcatFilters;
      maxLines?: number;
      durationMs?: number;
    }): Promise<LogcatReadResult>;
  };
  /**
   * 宿主退出清理：结束全部会话（日志会话 endReason=host_exit）、running / 排队命令置 cancelled、
   * 停止 track-devices。契约外补充（IPC I-07「重建核心前结束全部会话」需要）。
   */
  dispose(): Promise<void>;
}
