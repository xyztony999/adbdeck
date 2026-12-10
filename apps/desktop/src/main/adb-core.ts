// 桌面端对共享核心的端口：按 D3 契约 {ws.api}/device-console-mcp.md 4.4.2 的函数签名逐条镜像。
// 主进程 IPC handler 只依赖本接口（可用 fake 注入，EC-05）；真实实例由 core-bridge.ts 经 @adbdeck/core 创建（EC-03 / P-01）。
import type {
  AdbEnv,
  ActivityEvent,
  ActivitySource,
  AppLabel,
  AppListResult,
  AppOpResult,
  AppScope,
  CommandRecord,
  ConnectResult,
  Device,
  DeviceChangeEvent,
  DeviceDetail,
  DiscoverMode,
  DiscoverResult,
  DisconnectResult,
  FileListResult,
  FileTransfer,
  InputEvent,
  LogcatFilters,
  LogcatHandle,
  LogcatLine,
  LogcatSession,
  MdnsServiceType,
  OutputStream,
  PairResult,
  Screenshot,
  TcpipResult,
  UsbSwitchResult,
} from '../shared/types';

export interface CoreCreateOptions {
  source: ActivitySource;
  adbPath?: string;
}

export interface AdbCore {
  env: {
    detect(options?: { adbPath?: string; timeoutMs?: number }): Promise<AdbEnv>;
  };
  devices: {
    list(): Promise<Device[]>;
    track(onEvent: (e: DeviceChangeEvent) => void): () => void;
    detail(serial: string): Promise<DeviceDetail>;
    connect(args: { host: string; port: number }): Promise<ConnectResult>;
    disconnect(args: { host?: string; port?: number; all?: boolean }): Promise<DisconnectResult>;
    tcpip(args: { serial: string; port?: number }): Promise<TcpipResult>;
    usb(args: { serial: string }): Promise<UsbSwitchResult>;
  };
  pair: {
    start(args: { host: string; port: number; code: string }): Promise<PairResult>;
  };
  /** 无线服务发现（mDNS 浏览，D3 契约 core.wireless.discover）：取消 → 以已发现的部分 resolve；环境问题不 reject（D-12） */
  wireless: {
    discover(args: { services?: MdnsServiceType[]; timeoutMs?: number; mode?: DiscoverMode; signal?: AbortSignal }): Promise<DiscoverResult>;
  };
  screen: {
    capture(serial: string): Promise<Screenshot>;
  };
  input: {
    tap(args: { serial: string; x: number; y: number }): Promise<InputEvent>;
    swipe(args: { serial: string; fromX: number; fromY: number; toX: number; toY: number; durationMs?: number }): Promise<InputEvent>;
    text(args: { serial: string; text: string }): Promise<InputEvent>;
    key(args: { serial: string; key: string }): Promise<InputEvent>;
  };
  apps: {
    /** 按需解析单个应用的显示名（v1.8）：拉取 base.apk 到临时目录（用完即删）并解析；不产生活动事件 */
    label(args: { serial: string; pkg: string }): Promise<AppLabel>;
    list(args: { serial: string; scope?: AppScope; keyword?: string }): Promise<AppListResult>;
    install(args: { serial: string; apk: string; replace?: boolean }): Promise<AppOpResult>;
    uninstall(args: { serial: string; pkg: string }): Promise<AppOpResult>;
    start(args: { serial: string; pkg: string; component?: string }): Promise<AppOpResult>;
    stop(args: { serial: string; pkg: string }): Promise<AppOpResult>;
  };
  files: {
    list(args: { serial: string; path?: string }): Promise<FileListResult>;
    push(args: { serial: string; local: string; remoteDir: string; onProgress?: (t: FileTransfer) => void; signal?: AbortSignal }): Promise<FileTransfer>;
    pull(args: { serial: string; remote: string; localDir: string; onProgress?: (t: FileTransfer) => void; signal?: AbortSignal }): Promise<FileTransfer>;
  };
  shell: {
    run(args: {
      serial: string;
      command: string;
      timeoutMs?: number;
      onOutput?: (chunk: { stream: OutputStream; text: string; commandId?: string }) => void;
      /** 记录创建（running）时回调，携带核心 commandId——「开始」广播与取消以它为准（核心契约外补充） */
      onStart?: (record: CommandRecord) => void;
      signal?: AbortSignal;
    }): Promise<CommandRecord>;
    cancel(commandId: string): Promise<boolean>;
  };
  logcat: {
    start(args: { serial: string; filters?: LogcatFilters; onLines: (lines: LogcatLine[], dropped: number) => void; onEnded?: (session: LogcatSession) => void }): Promise<LogcatHandle>;
  };
  events: {
    on(handler: (e: ActivityEvent) => void): () => void;
  };
  /** 宿主退出 / 重建前的清理：结束全部会话、停止设备跟踪（核心契约外补充；旧核心可能没有） */
  dispose?(): Promise<void>;
}
