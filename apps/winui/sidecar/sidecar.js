#!/usr/bin/env node
// WinUI3 客户端的 sidecar 宿主（api-client-winui v1.1 §2 / D-C2 ~ D-C4；批次①，PRD §10）。
//
// 职责：装配共享核心（@adbdeck/core，唯一能力来源——P-01，本目录不实现任何设备能力）
//       + 运行 hub 服务端（lib/hub-server.js，迁移自 Electron 主进程 hub-server.ts）
//       + 写 / 删发现文件 hub-winui.json（用户配置目录，与 Electron 的 hub.json 隔离——D-C3 / WC-03）
//       + 父进程存活看门狗（5 s 周期——D-C4）
//       + core.devices.track 变化 → event.devices 广播（试点，PRD §10）。
//
// 启动（客户端拉起）：node sidecar.js --port 0（随机端口）；参数：
//   --port <n>            监听端口（0 = 系统分配；契约 §2.1）
//   --config-dir <dir>    用户配置目录（缺省为核心平台抽象 configDir()；测试注入临时目录——WC-04）
//   --adb-path <path>     覆盖 adb 路径；缺省读 settings.json 的 adbPath（须为存在的常规文件），再退回核心自动探测
//   --runner-module <abs> 测试专用：注入模块（导出 createRunner()，可导出 createDgram()），生产客户端不传（P-06）
//   --watchdog-ms <n>     看门狗周期（缺省 5000；测试可调短）
//   --quit-after <ms>     测试专用：N ms 后优雅退出，生产客户端不传
//   --help
//
// stdout 纪律（WC-05 同款 / 契约 §2.1）：sidecar 日志只走 stderr 与 <configDir>/logs/winui-sidecar.log，
// 每行一条；WebSocket 通道帧不与日志混流，stdout 恒为空。
'use strict';

const { mkdirSync, createWriteStream } = require('node:fs');
const { join } = require('node:path');
const { configDir, createCore, isRegularFile } = require('@adbdeck/core');
const { SidecarHubServer } = require('./lib/hub-server');
const { ChannelRouter } = require('./lib/router');
const { loadSettings } = require('./lib/settings');
const { startWatchdog, watchParentPipe } = require('./lib/watchdog');

const SIDECAR_VERSION = '0.1.0';
const WATCHDOG_INTERVAL_MS = 5000;
const LOG_FILE_NAME = join('logs', 'winui-sidecar.log');

/** 极简参数解析：--key value / --flag；未知参数报错退出（2） */
function parseCli(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      throw new Error(`无法识别的参数：${arg}`);
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    const value = next !== undefined && !next.startsWith('--') ? next : 'true';
    if (value !== 'true') i += 1;
    out[key] = value;
  }
  return out;
}

function intOption(value, name, fallback) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} 须为非负整数，收到：${String(value)}`);
  return n;
}

/** stderr + 日志文件双写；文件打不开时只走 stderr（日志故障不阻塞宿主） */
function createLogger(dir) {
  const line = (message) => `${new Date().toISOString()} ${message}\n`;
  let file = null;
  try {
    mkdirSync(join(dir, 'logs'), { recursive: true });
    file = createWriteStream(join(dir, LOG_FILE_NAME), { flags: 'a' });
    file.on('error', () => {
      file = null;
    });
  } catch {
    file = null;
  }
  return (message) => {
    const text = line(message);
    process.stderr.write(text);
    try {
      file?.write(text);
    } catch {
      // 文件写入失败只丢日志
    }
  };
}

/** adb 路径：--adb-path（须为存在的常规文件）→ settings.json 的 adbPath（同口径校验）→ undefined（核心自动探测） */
function resolveAdbPath(cli, dir, log) {
  const fromCli = cli['adb-path'];
  if (typeof fromCli === 'string' && fromCli.length > 0) {
    if (!isRegularFile(fromCli)) {
      log(`[sidecar] --adb-path 不是常规文件，忽略：${fromCli}`);
    } else {
      return fromCli;
    }
  }
  const fromSettings = loadSettings(dir).data.adbPath;
  if (typeof fromSettings === 'string' && fromSettings.length > 0 && isRegularFile(fromSettings)) return fromSettings;
  return undefined;
}

/** 测试专用注入模块：须导出 createRunner(): Runner；可导出 createDgram(): DgramSocketFactory
 * （makeRig 同款纪律：真实 dgram 永不进测试，P-06——批次② wireless 通道测试沿用此夹具）。 */
function loadRunnerModule(path) {
  const mod = require(path);
  if (!mod || typeof mod.createRunner !== 'function') {
    throw new Error(`--runner-module 须导出 createRunner()：${path}`);
  }
  const runner = mod.createRunner();
  const dgram = typeof mod.createDgram === 'function' ? mod.createDgram() : undefined;
  return { runner, dgram };
}

async function main() {
  let cli;
  try {
    cli = parseCli(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`[sidecar] ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  }
  if (cli.help === 'true') {
    process.stderr.write('用法：node sidecar.js [--port 0] [--config-dir <dir>] [--adb-path <path>] [--watchdog-ms 5000]\n');
    process.exit(0);
  }

  const dir = typeof cli['config-dir'] === 'string' && cli['config-dir'].length > 0 ? cli['config-dir'] : configDir();
  const log = createLogger(dir);
  log(`[sidecar] 启动：adbdeck winui sidecar v${SIDECAR_VERSION} pid=${process.pid} configDir=${dir} node=${process.version}`);

  const injection = typeof cli['runner-module'] === 'string' ? loadRunnerModule(cli['runner-module']) : undefined;
  const core = createCore({
    source: 'client',
    adbPath: resolveAdbPath(cli, dir, log),
    ...(injection?.runner ? { runner: injection.runner } : {}),
    ...(injection?.dgram ? { dgram: injection.dgram } : {}),
    log: { error: (m) => log(`[core] ${m}`), warn: (m) => log(`[core] warn: ${m}`) },
  });

  const router = new ChannelRouter({ core, settingsDir: dir });
  const server = new SidecarHubServer({
    port: intOption(cli.port, '--port', 0),
    dir,
    router,
    log,
    serverVersion: SIDECAR_VERSION,
  });

  let shuttingDown = false;
  let watchdog = null;
  let pipeWatch = null;
  let untrack = null;

  const shutdown = (code, reason) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`[sidecar] 关闭：${reason}`);
    void Promise.resolve()
      .then(async () => {
        watchdog?.stop();
        pipeWatch?.stop();
        try {
          untrack?.();
        } catch {
          // 退订失败不影响退出
        }
        // 顺序：关连接 + 删发现文件（hub-server.stop）→ 结束核心会话（track-devices 等）
        await server.stop();
        await core.dispose();
        log('[sidecar] 已退出');
      })
      .catch((e) => {
        log(`[sidecar] 关闭异常：${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => process.exit(code));
  };

  try {
    await server.start();
    // 试点广播：core.devices.track 变化 → event.devices（载荷只带 kind / device / at，契约 §2.4）
    untrack = core.devices.track((e) => {
      server.broadcastEvent('event.devices', { kind: e.kind, device: e.device, at: e.at });
    });

    watchdog = startWatchdog({
      intervalMs: intOption(cli['watchdog-ms'], '--watchdog-ms', WATCHDOG_INTERVAL_MS),
      onOrphaned: () => shutdown(0, '父进程已消失（D-C4 孤儿自防）'),
      log,
    });

    // stdin 管道监视：stdin 是管道时武装——父进程死亡/关闭管道 → EOF → 优雅退出。
    // 这是 Windows 上不受「父 pid 被复用」影响的死亡信号，补 ESRCH 看门狗的漏判盲区；
    // 生产客户端（.NET 未重定向 stdin）与 TTY / stdio ignore 下不武装，行为不变。
    pipeWatch = watchParentPipe({
      onClosed: () => shutdown(0, '父进程侧 stdin 管道关闭（D-C4 孤儿自防）'),
      log,
    });
    if (pipeWatch.armed) log('[sidecar] 父进程管道监视已武装（stdin=FIFO）');

    // 测试专用：定时优雅退出（不能 unref：它是本次运行唯一的退出触发器）
    const quitAfter = intOption(cli['quit-after'], '--quit-after', 0);
    if (quitAfter > 0) {
      setTimeout(() => shutdown(0, '--quit-after 到期'), quitAfter);
    }

    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.on(signal, () => shutdown(0, `收到信号 ${signal}`));
    }
    process.on('uncaughtException', (err) => {
      log(`[sidecar] 未捕获异常：${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
      shutdown(1, '未捕获异常');
    });
    process.on('unhandledRejection', (reason) => {
      // 只记录不退出：通道请求失败已归一为错误信封，未处理的拒绝视为缺陷日志
      log(`[sidecar] 未处理的拒绝：${reason instanceof Error ? reason.message : String(reason)}`);
    });

    // 启动横幅：实际端口（契约 §2.1）；stdout 恒为空。token 状态如实呈现——写失败时不谎称已写入
    log(
      `[sidecar] listening port=${server.port} pid=${server.options.pid ?? process.pid} discovery=${server.discoveryPath} token=${
        server.discoveryWritten ? '<已写入发现文件>' : '<发现文件写入失败，客户端将无法经发现文件连接（见上方日志）>'
      }`,
    );
  } catch (e) {
    log(`[sidecar] 启动失败：${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    try {
      await core.dispose();
    } catch {
      // 忽略
    }
    process.exit(1);
  }
}

main();
