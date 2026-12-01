// @adbdeck/core —— adbdeck 共享核心（D3 契约 device-console-mcp.md §4.4.2 的全部 core.* 能力）。
// 零运行时依赖（MC-02）；全部 adb 调用只经本包（P-01）；测试注入 fake 执行器（P-06）。

export const CORE_NAME = '@adbdeck/core';

export { createCore } from './instance';

export * from './types';
export * from './enums';
export * from './errors';
export * from './constants';
export * from './events';
export * from './runner';
export * from './platform';

export { parseAdbVersion } from './env';
export {
  classifyConnectOutput,
  connectionModeOf,
  isNotConnected,
  makeDevice,
  parseDevicesOutput,
  parseDevicesOutputWithSkips,
  parseGetprop,
  parseWmSize,
  transportOf,
} from './devices';
export { classifyPairOutput, validatePairArgs } from './pair';
export { parsePngSize, rawPrefix } from './screen';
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
