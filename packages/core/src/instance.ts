// core.instance.create —— 核心工厂（契约 D-01 / §4.4.2）。
// 执行器、来源、事件汇、时钟可注入（P-06）；每个进程一个实例（桌面端 source=client，MCP 服务 source=mcp）。
// 首次调用设备能力时解析 adb 路径；创建本身不调用 adb。

import { TIMEOUTS } from './constants';
import { buildContext, type CoreContext } from './context';
import { createDevices } from './devices';
import { argError } from './errors';
import { detectAdb } from './env';
import { createEventSink, defaultStderrWriter } from './events';
import { ACTIVITY_SOURCE_CODES, isCodeOf } from './enums';
import { createApps } from './apps';
import { createFiles } from './files';
import { createInput } from './input';
import { createLogcat } from './logcat';
import { createPair } from './pair';
import { createScreen } from './screen';
import { createShell } from './shell';
import { createSpawnRunner } from './runner';
import type { Core, CoreInstanceOptions, CoreLogger } from './types';

const defaultLogger: CoreLogger = {
  error: (message) => defaultStderrWriter(message),
  warn: (message) => defaultStderrWriter(message),
};

export function createCore(options: CoreInstanceOptions): Core {
  if (!options || !isCodeOf(ACTIVITY_SOURCE_CODES, options.source)) {
    throw argError('source', 'source 须为 client（桌面端）或 mcp（MCP 服务）');
  }
  const runner = options.runner ?? createSpawnRunner();
  const events = options.events ?? createEventSink();
  const now = options.now ?? Date.now;
  const log = options.log ?? defaultLogger;
  const timeouts = { ...TIMEOUTS, ...(options.timeouts ?? {}) };
  const adbPathOverride = options.adbPath && options.adbPath.trim().length > 0 ? options.adbPath.trim() : undefined;

  // 设备能力在上下文之后创建；上下文通过闭包引用它们（设备准入需要设备列表）
  let devicesApi: ReturnType<typeof createDevices> | null = null;
  const ctx: CoreContext = buildContext({
    runner,
    source: options.source,
    events,
    now,
    timeouts,
    log,
    adbPathOverride,
    detectAdb: () => detectAdb(ctx),
    listDevices: () => (devicesApi ? devicesApi.list() : Promise.resolve([])),
  });

  devicesApi = createDevices(ctx);
  const pair = createPair(ctx);
  const screen = createScreen(ctx);
  const input = createInput(ctx);
  const apps = createApps(ctx);
  const files = createFiles(ctx);
  const shell = createShell(ctx);
  const logcat = createLogcat(ctx);
  let disposed = false;

  const devices = devicesApi;
  return {
    source: options.source,
    events,
    env: {
      detect: (opts) => detectAdb(ctx, opts),
    },
    devices: {
      list: () => devices.list(),
      track: (onEvent) => devices.track(onEvent),
      detail: (serial) => devices.detail(serial),
      connect: (params) => devices.connect(params),
      disconnect: (params) => devices.disconnect(params),
      tcpip: (params) => devices.tcpip(params),
      usb: (params) => devices.usb(params),
    },
    pair,
    screen,
    input,
    apps,
    files,
    shell: { run: shell.run, cancel: shell.cancel },
    logcat,
    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      ctx.disposed.value = true;
      await Promise.all([devices.dispose(), shell.dispose(), logcat.dispose()]);
    },
  };
}
