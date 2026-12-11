#!/usr/bin/env node
// WinUI3 客户端的 sidecar 宿主（api-client-winui v1.2 §2 / D-C2 ~ D-C4；批次②③收口，PRD §10）。
//
// 职责：装配共享核心（@adbdeck/core，唯一能力来源——P-01，本目录不实现任何设备能力）
//       + 运行 hub 服务端（lib/hub-server.js，迁移自 Electron 主进程 hub-server.ts）
//       + 写 / 删发现文件 hub-winui.json（用户配置目录，与 Electron 的 hub.json 隔离——D-C3 / WC-03）
//       + 父进程存活看门狗（5 s 周期——D-C4）
//       + 全量通道转发（lib/router.js，49 请求 + 8 广播；批次①试点的超集）
//       + Electron 主进程四项承载职责的迁入（api-client-winui §2.4 承载迁移表）：
//         config-store（settings.json 读写 + paired-devices.json）、已配对设备 CRUD、发现登记（长驻发现取消）、
//         MCP 注册器（mcp.register / status / export 背后）。
//
// 启动（客户端拉起）：node sidecar.js --port 0（随机端口）；参数：
//   --port <n>            监听端口（0 = 系统分配；契约 §2.1）
//   --config-dir <dir>    用户配置目录（缺省为核心平台抽象 configDir()；测试注入临时目录——WC-04）
//   --adb-path <path>     覆盖 adb 路径；缺省读 settings.json 的 adbPath（须为存在的常规文件），再退回核心自动探测
//   --runner-module <abs> 测试专用：注入模块（导出 createRunner()，可导出 createDgram() / homeDir()），
//                         生产客户端不传（P-06）
//   --watchdog-ms <n>     看门狗周期（缺省 5000；测试可调短）
//   --quit-after <ms>     测试专用：N ms 后优雅退出，生产客户端不传
//   --help
//
// stdout 纪律（WC-05 同款 / 契约 §2.1）：sidecar 日志只走 stderr 与 <configDir>/logs/winui-sidecar.log，
// 每行一条；WebSocket 通道帧不与日志混流，stdout 恒为空。
'use strict';

const { createRequire } = require('node:module');
const { hostname, homedir } = require('node:os');
const { configDir, createCore, isRegularFile, platformName } = require('@adbdeck/core');
const { createLogger } = require('./lib/logger');
const { SidecarHubServer } = require('./lib/hub-server');
const { ChannelRouter } = require('./lib/router');
const { ConfigStore } = require('./lib/config-store');
const { CoreManager } = require('./lib/core-manager');
const { DiscoveryRegistry } = require('./lib/discovery-registry');
const { SessionRegistry } = require('./lib/session-registry');
const { McpRegistrar } = require('./lib/mcp-registrar');
const { MCP_SERVER_NAME, resolveMcpBinPath } = require('./lib/mcp-paths');
const { startWatchdog, watchParentPipe } = require('./lib/watchdog');

const SIDECAR_VERSION = '0.1.0';
const WATCHDOG_INTERVAL_MS = 5000;
/** 关闭流程的兜底时限：清理没走完也强制退出，不留占着发现文件的僵尸 */
const SHUTDOWN_DEADLINE_MS = 5000;

/** @adbdeck/core 包版本（app.info 的 coreVersion；迁移自 Electron core-bridge.ts coreVersion()） */
function coreVersion() {
  try {
    const pkg = createRequire(__filename)('@adbdeck/core/package.json');
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}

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

/** adb 路径：--adb-path（须为存在的常规文件）→ settings.json 的 adbPath（同口径校验）→ undefined（核心自动探测） */
async function resolveAdbPath(cli, config, log) {
  const fromCli = cli['adb-path'];
  if (typeof fromCli === 'string' && fromCli.length > 0) {
    if (!isRegularFile(fromCli)) {
      log(`[sidecar] --adb-path 不是常规文件，忽略：${fromCli}`);
    } else {
      return fromCli;
    }
  }
  const fromSettings = (await config.getSettings()).data.adbPath;
  if (typeof fromSettings === 'string' && fromSettings.length > 0 && isRegularFile(fromSettings)) return fromSettings;
  return undefined;
}

/** 测试专用注入模块：须导出 createRunner(): Runner；可导出 createDgram(): DgramSocketFactory、homeDir(): string
 * （makeRig 同款纪律：真实 dgram 永不进测试，P-06——wireless 通道测试沿用此夹具；
 *  homeDir 供 MCP 注册器测试注入临时主目录，绝不触碰真实用户目录——WC-04）。 */
function loadRunnerModule(path) {
  const mod = require(path);
  if (!mod || typeof mod.createRunner !== 'function') {
    throw new Error(`--runner-module 须导出 createRunner()：${path}`);
  }
  const runner = mod.createRunner();
  const dgram = typeof mod.createDgram === 'function' ? mod.createDgram() : undefined;
  const homeDir = typeof mod.homeDir === 'function' ? mod.homeDir() : undefined;
  return { runner, dgram, homeDir };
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
  // stderr 管道断开 = 父进程已退出：退出回调经闭包晚绑定（shutdown 在下方 server 之后定义）
  let onBrokenPipe = null;
  const log = createLogger({ dir, onBroken: () => onBrokenPipe?.() });
  log(`[sidecar] 启动：adbdeck winui sidecar v${SIDECAR_VERSION} pid=${process.pid} configDir=${dir} node=${process.version}`);

  const injection = typeof cli['runner-module'] === 'string' ? loadRunnerModule(cli['runner-module']) : undefined;

  // 广播闭包：先于 server 定义（core 装配时的活动 / 设备 / 环境事件不丢）；调用时 server 已就绪
  let server = null;
  const broadcast = (channel, payload) => server?.broadcastEvent(channel, payload);

  // Electron 主进程承载职责的 sidecar 对应物（api-client-winui §2.4 承载迁移表）
  const config = new ConfigStore({ dir, log });
  const sessions = new SessionRegistry();
  // 进行中的无线服务发现（二维码等待扫码等）：核心重建 / 退出前统一取消，让长驻调用以已发现的部分结束
  const discoveries = new DiscoveryRegistry();
  const registrar = new McpRegistrar({
    // 测试注入临时主目录；生产取真实用户主目录（AI 工具配置文件的定位基准）
    homeDir: injection?.homeDir ?? homedir(),
    serverName: MCP_SERVER_NAME,
    mcpBinPath: resolveMcpBinPath(),
    log,
  });

  const coreManager = new CoreManager({
    createCore: (adbPath) =>
      createCore({
        source: 'client',
        ...(adbPath ? { adbPath } : {}),
        ...(injection?.runner ? { runner: injection.runner } : {}),
        ...(injection?.dgram ? { dgram: injection.dgram } : {}),
        log: { error: (m) => log(`[core] ${m}`), warn: (m) => log(`[core] warn: ${m}`) },
      }),
    broadcast,
    sessions,
    log,
  });

  // 通道 deps（hub 稍后回填：server 在 router 之后构造，二者互相引用经同一对象解环）
  const deps = {
    core: coreManager,
    config,
    registrar,
    sessions,
    discoveries,
    broadcast,
    // O-7：旧核心实例上的发现不再有意义，先取消再重建（迁移自 Electron IpcDeps.rebuildCore）
    rebuildCore: (adbPath) => {
      discoveries.cancelAll();
      return coreManager.rebuild(adbPath);
    },
    // 关于与版本：sidecar 无 Electron（契约字段 electron 置空串——WinUI3 承载下恒无值）
    appInfo: () => ({
      version: SIDECAR_VERSION,
      coreVersion: coreVersion(),
      nodeVersion: process.versions.node ?? '',
      electron: process.versions.electron ?? '',
      platform: platformName(),
    }),
    hostname: () => hostname(),
    now: () => new Date(),
    log,
  };
  const router = new ChannelRouter(deps);

  server = new SidecarHubServer({
    port: intOption(cli.port, '--port', 0),
    dir,
    router,
    log,
    serverVersion: SIDECAR_VERSION,
    // 连接数 / 状态变化 → 广播 event.hub（契约 4.4.3；迁移自 Electron hub-server.ts onStatus）
    onStatus: (status) => broadcast('event.hub', status),
  });
  deps.hub = server;

  let shuttingDown = false;
  let watchdog = null;
  let pipeWatch = null;

  const shutdown = (code, reason) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`[sidecar] 关闭：${reason}`);
    // 兜底时限不 ref：正常情况下清理流程走完先退出，它不会单独吊住事件循环
    const deadline = setTimeout(() => process.exit(code), SHUTDOWN_DEADLINE_MS);
    deadline.unref?.();
    void Promise.resolve()
      .then(async () => {
        watchdog?.stop();
        pipeWatch?.stop();
        // 顺序：取消进行中发现 → 关连接 + 删发现文件（hub-server.stop）→ 结束核心会话（O-7 口径）
        discoveries.cancelAll();
        await server.stop();
        await coreManager.dispose();
        log('[sidecar] 已退出');
      })
      .catch((e) => {
        log(`[sidecar] 关闭异常：${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(async () => {
        // 最后几行日志还在文件流缓冲里：落盘再退（process.exit 不等 write stream）
        await log.close();
        process.exit(code);
      });
  };
  // stderr 管道断开 = 父进程已退出：立即走关闭流程（比 5 s 看门狗更早、且不依赖 pid）
  onBrokenPipe = () => shutdown(0, 'stderr 管道断开（父进程已退出，D-C4 孤儿自防）');

  try {
    // 读取设置 → 以 adbPath 创建核心（探测环境并广播 event.env / 恢复设备跟踪 event.devices）→ 启动通道服务端。
    // 顺序同 Electron 主进程（index.ts）。设置读取失败不致命（index.ts:197-207 同口径降级）：
    // 并存期两进程共享同一 settings.json，非 ENOENT 读失败（EACCES/EBUSY/EISDIR 等）记日志后以自动探测继续，
    // 而不是让宿主退出——adb 不可用本身经 env(ok=false) 引导到设置页。
    let adbPath = null;
    try {
      adbPath = (await resolveAdbPath(cli, config, log)) ?? null;
    } catch (e) {
      log(`[sidecar] 读取设置失败，以自动探测继续：${e instanceof Error ? e.message : String(e)}`);
    }
    await coreManager.create(adbPath);
    await server.start();
    log(
      `[sidecar] listening port=${server.port} pid=${process.pid} discovery=${server.discoveryPath} token=${
        server.discoveryWritten ? '<已写入发现文件>' : '<发现文件写入失败，客户端将无法经发现文件连接（见上方日志）>'
      }`,
    );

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
    onBrokenPipe = () => shutdown(0, 'stderr 管道断开（父进程已退出，D-C4 孤儿自防）');
    let handlingUncaught = false;
    process.on('uncaughtException', (err) => {
      // 处理过程中再抛（含记日志本身抛出）→ 直接退出，不再记日志：否则可能形成「记日志 → 抛 → 记日志」的死循环
      if (handlingUncaught) process.exit(1);
      handlingUncaught = true;
      log(`[sidecar] 未捕获异常：${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
      shutdown(1, '未捕获异常');
    });
    process.on('unhandledRejection', (reason) => {
      // 只记录不退出：通道请求失败已归一为错误信封，未处理的拒绝视为缺陷日志
      log(`[sidecar] 未处理的拒绝：${reason instanceof Error ? reason.message : String(reason)}`);
    });
  } catch (e) {
    log(`[sidecar] 启动失败：${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    try {
      await coreManager.dispose();
    } catch {
      // 忽略
    }
    process.exit(1);
  }
}

main();
