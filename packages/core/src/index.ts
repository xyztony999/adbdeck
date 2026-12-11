// @adbdeck/core —— adbdeck 共享核心（D3 契约 device-console-mcp.md §4.4.2 的全部 core.* 能力）。
// 零运行时依赖（MC-02）；全部 adb 调用只经本包（P-01）；测试注入 fake 执行器 / fake 套接字（P-06）。

export const CORE_NAME = '@adbdeck/core';

export { createCore } from './instance';

export * from './types';
export * from './enums';
export * from './errors';
export * from './constants';
export * from './events';
export * from './runner';
export * from './dgram';
export * from './mdns';
export * from './platform';
// 系统属性注释规则（契约 §3.4.4）：常量表 + annotateProperty / annotateProperties + 分组显示顺序 PROPERTY_GROUPS
export * from './props-meta';
// APK 显示名解析链（契约 §4.4.2 core.apps.label 实现要点②）：ZIP / AXML / ARSC 纯 JS 解析（MC-02）；
// 区间读取数（要点①）：readZipCentralDirectoryFromTail / zipEntryDataStart / zipEntryContent / resolveApkLabelFromParts
export {
  ApkParseError,
  parseManifestLabel,
  parseStringPool,
  readApkDisplayName,
  readZipArchive,
  readZipCentralDirectoryFromTail,
  resolveApkLabelFromParts,
  resolveResourceString,
  zipEntryContent,
  zipEntryDataStart,
} from './apk';
export type { ManifestLabel, ZipTailEntry, ZipTailInfo } from './apk';

export { parseAdbVersion } from './env';
export {
  ADDRESS_PROBE_COMMAND,
  annotateMdnsTransports,
  classifyConnectOutput,
  collapseMdnsTransports,
  connectionModeOf,
  isMdnsServiceSerial,
  isNotConnected,
  makeDevice,
  parseAddressProbe,
  parseDevicesOutput,
  parseDevicesOutputWithSkips,
  parseGetprop,
  parseMdnsServices,
  parseWmSize,
  pickDeviceAddress,
  splitAddress,
  transportOf,
  TrackerFramer,
} from './devices';
export type { DeviceAddresses } from './devices';
export { classifyPairOutput, validatePairArgs } from './pair';
export { createServiceCollector, validateDiscoverArgs } from './wireless';
export { hasPngEnd, parsePngSize, rawPrefix } from './screen';
export { escapeInputText, isAsciiPrintable, resolveKeyCode } from './input';
export {
  classifyStartOutput,
  expandComponent,
  mapWithConcurrency,
  parseDumpsysPackage,
  parseInstallOutcome,
  parsePackageList,
  parseResolveActivity,
} from './apps';
export {
  classifyLsError,
  estimateLocalSize,
  normalizeDir,
  parseLsLa,
  parseProgressLine,
  parseTransferSummary,
  transferTimeoutMs,
} from './files';
export { shellArgv, validateCommand, validateTimeoutMs } from './shell';
export { buildLogcatArgs, lineMatches, parseLogcatLine, validateLogcatArgs } from './logcat';
export { isoNow, preview } from './context';
