// IPC 通道清单与两端签名（契约：{ws.api}/device-console-ipc.md 4.4.2 / 4.4.3；5.1：请求 49、广播 8）。
// 两端共用本文件：主进程 ipcMain.handle 与渲染层 api/ 只从这里取通道名与载荷类型，保证签名一致（EC-02）。
import type {
  AdbEnv,
  ActivityBroadcast,
  AppAbout,
  AppLabel,
  AppListResult,
  AppOpResult,
  AppPackageInfo,
  AppScope,
  AiTool,
  ClientConfig,
  CommandEvent,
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
  HubStatus,
  InputEvent,
  LogcatEvent,
  LogcatFilters,
  LogcatSession,
  McpExport,
  McpRegistration,
  McpRegisterResultItem,
  MdnsServiceType,
  OutputStream,
  PairedDevice,
  PairedDeviceView,
  PairResult,
  PairingProgress,
  QrPairMaterial,
  Screenshot,
  TcpipResult,
  UsbSwitchResult,
  WirelessConnectionMode,
} from './types';

export const REQUEST_CHANNELS = [
  'ipc:env.detect',
  'ipc:env.setAdbPath',
  'ipc:settings.get',
  'ipc:settings.update',
  'ipc:app.info',
  'ipc:devices.list',
  'ipc:devices.detail',
  'ipc:devices.select',
  'ipc:devices.connect',
  'ipc:devices.disconnect',
  'ipc:devices.tcpip',
  'ipc:devices.usb',
  'ipc:pair.start',
  'ipc:pair.prepare',
  'ipc:wireless.discover',
  'ipc:wireless.discoverCancel',
  'ipc:pairedDevices.list',
  'ipc:pairedDevices.save',
  'ipc:pairedDevices.delete',
  'ipc:pairedDevices.refreshPort',
  'ipc:pairedDevices.connect',
  'ipc:screen.capture',
  'ipc:screen.save',
  'ipc:input.tap',
  'ipc:input.swipe',
  'ipc:input.text',
  'ipc:input.key',
  'ipc:apps.list',
  'ipc:apps.install',
  'ipc:apps.uninstall',
  'ipc:apps.start',
  'ipc:apps.stop',
  'ipc:apps.label',
  'ipc:files.list',
  'ipc:files.push',
  'ipc:files.pull',
  'ipc:shell.run',
  'ipc:shell.cancel',
  'ipc:logcat.start',
  'ipc:logcat.updateFilters',
  'ipc:logcat.stop',
  'ipc:mcp.status',
  'ipc:mcp.register',
  'ipc:mcp.export',
  'ipc:hub.status',
  'ipc:dialog.openFile',
  'ipc:dialog.openDirectory',
  'ipc:dialog.saveFile',
  'ipc:clipboard.write',
] as const;

export const EVENT_CHANNELS = [
  'ipc:event.env',
  'ipc:event.devices',
  'ipc:event.pairing',
  'ipc:event.activity',
  'ipc:event.command',
  'ipc:event.logcat',
  'ipc:event.transfer',
  'ipc:event.hub',
] as const;

export type RequestChannel = (typeof REQUEST_CHANNELS)[number];
export type EventChannel = (typeof EVENT_CHANNELS)[number];

export const REQUEST_CHANNEL_SET: ReadonlySet<string> = new Set<string>(REQUEST_CHANNELS);
export const EVENT_CHANNEL_SET: ReadonlySet<string> = new Set<string>(EVENT_CHANNELS);

export interface DialogChoice {
  canceled: boolean;
  paths: string[];
}

export interface SaveChoice {
  canceled: true;
}

export interface SaveDone {
  canceled: false;
  path: string;
}

export type SaveResult = SaveChoice | SaveDone;

export interface SettingsPatch {
  locale?: ClientConfig['locale'];
  lastSerial?: string | null;
  hubPort?: number | null;
  rememberLastDevice?: boolean;
}

/** 请求载荷：字段照抄 IPC 契约 4.4.2「请求载荷」，不增不减 */
export interface IpcRequestMap {
  'ipc:env.detect': undefined;
  'ipc:env.setAdbPath': { adbPath: string | null };
  'ipc:settings.get': undefined;
  'ipc:settings.update': { patch: SettingsPatch };
  'ipc:app.info': undefined;
  'ipc:devices.list': undefined;
  'ipc:devices.detail': { serial: string };
  'ipc:devices.select': { serial: string | null };
  'ipc:devices.connect': { host: string; port: number };
  'ipc:devices.disconnect': { host?: string; port?: number; all?: boolean };
  'ipc:devices.tcpip': { serial: string; port?: number };
  'ipc:devices.usb': { serial: string };
  'ipc:pair.start': { host: string; port: number; code: string };
  'ipc:pair.prepare': undefined;
  'ipc:wireless.discover': { id: string; services?: MdnsServiceType[]; timeoutMs?: number; mode?: DiscoverMode };
  'ipc:wireless.discoverCancel': { id: string };
  'ipc:pairedDevices.list': undefined;
  'ipc:pairedDevices.save': { id?: string; alias?: string; host: string; port: number; connectionMode: WirelessConnectionMode; pairedAt?: string };
  'ipc:pairedDevices.delete': { id: string };
  'ipc:pairedDevices.refreshPort': { id: string };
  'ipc:pairedDevices.connect': { id: string };
  'ipc:screen.capture': { serial: string };
  'ipc:screen.save': { png: Uint8Array; suggestedName?: string };
  'ipc:input.tap': { serial: string; x: number; y: number };
  'ipc:input.swipe': { serial: string; fromX: number; fromY: number; toX: number; toY: number; durationMs?: number };
  'ipc:input.text': { serial: string; text: string };
  'ipc:input.key': { serial: string; key: string };
  'ipc:apps.label': { serial: string; pkg: string };
  'ipc:apps.list': { serial: string; scope?: AppScope; keyword?: string };
  'ipc:apps.install': { serial: string; apkPaths: string[]; replace?: boolean };
  'ipc:apps.uninstall': { serial: string; pkg: string };
  'ipc:apps.start': { serial: string; pkg: string; component?: string };
  'ipc:apps.stop': { serial: string; pkg: string };
  'ipc:files.list': { serial: string; path?: string };
  'ipc:files.push': { serial: string; localPaths: string[]; remoteDir: string };
  'ipc:files.pull': { serial: string; remotePath: string; localDir: string };
  'ipc:shell.run': { serial: string; command: string; timeoutMs?: number };
  'ipc:shell.cancel': { commandId: string };
  'ipc:logcat.start': { serial: string; filters?: LogcatFilters };
  'ipc:logcat.updateFilters': { sessionId: string; filters: LogcatFilters };
  'ipc:logcat.stop': { sessionId: string };
  'ipc:mcp.status': undefined;
  'ipc:mcp.register': { tools: AiTool[] };
  'ipc:mcp.export': { tool: AiTool };
  'ipc:hub.status': undefined;
  'ipc:dialog.openFile': { multiple?: boolean; filters?: { name: string; extensions: string[] }[] };
  'ipc:dialog.openDirectory': undefined;
  'ipc:dialog.saveFile': { defaultName?: string; content: string };
  'ipc:clipboard.write': { text: string };
}

/** 响应 data：类型名照抄 IPC 契约 4.4.2「响应」 */
export interface IpcResponseMap {
  'ipc:env.detect': AdbEnv;
  'ipc:env.setAdbPath': { env: AdbEnv };
  'ipc:settings.get': ClientConfig;
  'ipc:settings.update': ClientConfig;
  'ipc:app.info': AppAbout;
  'ipc:devices.list': Device[];
  'ipc:devices.detail': DeviceDetail;
  'ipc:devices.select': { serial: string | null };
  'ipc:devices.connect': ConnectResult;
  'ipc:devices.disconnect': DisconnectResult;
  'ipc:devices.tcpip': TcpipResult;
  'ipc:devices.usb': UsbSwitchResult;
  'ipc:pair.start': PairResult;
  'ipc:pair.prepare': QrPairMaterial;
  'ipc:wireless.discover': DiscoverResult;
  'ipc:wireless.discoverCancel': { cancelled: boolean };
  'ipc:pairedDevices.list': PairedDeviceView[];
  'ipc:pairedDevices.save': PairedDevice;
  'ipc:pairedDevices.delete': void;
  'ipc:pairedDevices.refreshPort': { updated: boolean; port: number; device: PairedDeviceView; unavailable: boolean };
  'ipc:pairedDevices.connect': { result: ConnectResult; device: PairedDeviceView };
  'ipc:screen.capture': Screenshot;
  'ipc:screen.save': SaveResult;
  'ipc:input.tap': InputEvent;
  'ipc:input.swipe': InputEvent;
  'ipc:input.text': InputEvent;
  'ipc:input.key': InputEvent;
  'ipc:apps.label': AppLabel;
  'ipc:apps.list': AppListResult;
  'ipc:apps.install': AppOpResult[];
  'ipc:apps.uninstall': AppOpResult;
  'ipc:apps.start': AppOpResult;
  'ipc:apps.stop': AppOpResult;
  'ipc:files.list': FileListResult;
  'ipc:files.push': FileTransfer[];
  'ipc:files.pull': FileTransfer;
  'ipc:shell.run': CommandRecord;
  'ipc:shell.cancel': boolean;
  'ipc:logcat.start': LogcatSession;
  'ipc:logcat.updateFilters': LogcatSession;
  'ipc:logcat.stop': LogcatSession;
  'ipc:mcp.status': McpRegistration[];
  'ipc:mcp.register': McpRegisterResultItem[];
  'ipc:mcp.export': McpExport;
  'ipc:hub.status': HubStatus;
  'ipc:dialog.openFile': DialogChoice;
  'ipc:dialog.openDirectory': DialogChoice;
  'ipc:dialog.saveFile': SaveResult;
  'ipc:clipboard.write': void;
}

/** 广播载荷：照抄 IPC 契约 4.4.3 */
export interface IpcEventMap {
  'ipc:event.env': AdbEnv;
  'ipc:event.devices': DeviceChangeEvent;
  'ipc:event.pairing': PairingProgress;
  'ipc:event.activity': ActivityBroadcast;
  'ipc:event.command': CommandEvent;
  'ipc:event.logcat': LogcatEvent;
  'ipc:event.transfer': FileTransfer;
  'ipc:event.hub': HubStatus;
}

export type RequestOf<C extends RequestChannel> = IpcRequestMap[C];
export type ResponseOf<C extends RequestChannel> = IpcResponseMap[C];
export type EventOf<C extends EventChannel> = IpcEventMap[C];

/** 页面引用的 AppInfo 在契约里指设备上的应用；这里保留别名以免与 app.info 的应用信息混淆 */
export type { AppPackageInfo, OutputStream };
