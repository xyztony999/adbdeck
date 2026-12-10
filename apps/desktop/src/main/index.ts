// Electron 主进程入口：窗口生命周期、应用级服务启动（核心实例 / 配置存储 / 活动事件总线 / 通道服务端 / MCP 注册器）、IPC 注册。
// 安全基线（EC-01）：contextIsolation / sandbox 开、渲染层无 Node；主进程↔渲染层唯一通道 = preload 的 contextBridge 桥。
import { BrowserWindow, Menu, app, clipboard, dialog, ipcMain } from 'electron';
import { stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { fail } from '../shared/result';
import { createIpcHandlers } from './ipc';
import type { Broadcast, HostPort, IpcDeps } from './ipc';
import { MCP_SERVER_NAME, resolveMcpBinPath } from './mcp-paths';
import { configDir as coreConfigDir, coreVersion, createAdbCore, platformName } from './core-bridge';
import { ActivityBus, connectActivityBroadcast } from './services/activity-bus';
import { ConfigStore } from './services/config-store';
import { CoreManager } from './services/core-manager';
import { DiscoveryRegistry } from './services/discovery-registry';
import { HubServer } from './services/hub-server';
import { McpRegistrar } from './services/mcp-registrar';
import { SessionRegistry } from './services/session-registry';

const log = (message: string): void => {
  console.error(`[adbdeck] ${message}`);
};

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    title: 'adbdeck',
    // 窗口 / 任务栏图标：开发态与打包态同一路径（resources/ 随 files 进 asar）；资产由 npm run icons 生成
    icon: join(__dirname, '../../resources/icon.png'),
    // 与渲染层 --adb-bg 同色（品牌深端），避免窗口出现时先闪一帧灰底
    backgroundColor: '#0b111c',
    autoHideMenuBar: true,
    // 真客户端化（ADR-017）：自绘扁平标题栏见渲染层 AppTitleBar.vue；系统窗口控制钮以 titleBarOverlay 叠在右端，底色与标题栏同色
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#131d2e', symbolColor: '#a9b4c4', height: 40 },
    // 最小窗口：自绘标题栏 + 右侧系统控制钮（约 140px）与侧栏导航在更小的尺寸下放不下
    minWidth: 960,
    minHeight: 640,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.on('ready-to-show', () => win.show());

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

app.whenReady().then(() => {
  let mainWindow: BrowserWindow | null = null;

  // 菜单栏：不要 Electron 默认的英文菜单（File / Edit / View / Window）。
  // 打包态彻底移除；开发态只留一个自动隐藏（按 Alt 才出现）的「视图」菜单，放重新加载与开发者工具。
  if (app.isPackaged) {
    Menu.setApplicationMenu(null);
  } else {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: '视图',
          submenu: [
            { role: 'reload', label: '重新加载' },
            { role: 'toggleDevTools', label: '开发者工具' },
          ],
        },
      ]),
    );
  }

  // 配置目录经核心平台抽象层解析，与 MCP 服务读取 hub.json / settings.json 的位置一致（W-09）
  const configDir = coreConfigDir();
  const homeDir = app.getPath('home');

  // 广播：主进程 → 全部窗口（实时数据经广播驱动，渲染层订阅而非轮询）
  const broadcast: Broadcast = (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    }
  };

  const bus = new ActivityBus();
  // EC-06 链路：核心事件 / hub 帧 → 总线 → ipc:event.activity → 渲染层 store。
  // 订阅必须先于 HubServer 与 CoreManager 的创建（二者只向总线发布），保证启动起的事件不丢；退出时在 before-quit 退订。
  const disconnectActivity = connectActivityBroadcast(bus, broadcast);
  const config = new ConfigStore({ dir: configDir, log });
  const sessions = new SessionRegistry();
  const hub = new HubServer({
    port: null,
    dir: configDir,
    bus,
    pid: process.pid,
    serverVersion: app.getVersion(),
    onStatus: (status) => broadcast('ipc:event.hub', status),
    log,
  });
  const registrar = new McpRegistrar({
    homeDir,
    serverName: MCP_SERVER_NAME,
    mcpBinPath: resolveMcpBinPath({ isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath }),
    log,
  });
  const coreManager = new CoreManager({ createCore: createAdbCore, bus, broadcast, sessions, log });
  // 进行中的无线服务发现（二维码等待扫码等）：核心重建 / 退出前统一取消，让长驻 invoke 以已发现的部分结束
  const discoveries = new DiscoveryRegistry();

  const host: HostPort = {
    showOpenDialog: async (options) => {
      const properties: Electron.OpenDialogOptions['properties'] = [options.directory ? 'openDirectory' : 'openFile'];
      if (options.multiple) properties.push('multiSelections');
      const dialogOptions: Electron.OpenDialogOptions = { ...(options.title ? { title: options.title } : {}), properties, ...(options.filters ? { filters: options.filters } : {}) };
      const result = mainWindow && !mainWindow.isDestroyed() ? await dialog.showOpenDialog(mainWindow, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
      return { canceled: result.canceled, paths: result.filePaths };
    },
    showSaveDialog: async (options) => {
      const dialogOptions: Electron.SaveDialogOptions = { ...(options.title ? { title: options.title } : {}), ...(options.defaultPath ? { defaultPath: options.defaultPath } : {}), ...(options.filters ? { filters: options.filters } : {}) };
      const result = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
      return { canceled: result.canceled, filePath: result.filePath };
    },
    writeText: (text) => clipboard.writeText(text),
  };

  const deps: IpcDeps = {
    core: coreManager,
    config,
    bus,
    registrar,
    hub,
    sessions,
    discoveries,
    broadcast,
    host,
    appInfo: () => ({
      version: app.getVersion(),
      coreVersion: coreVersion(),
      nodeVersion: process.versions.node ?? '',
      electron: process.versions.electron ?? '',
      platform: platformName(),
    }),
    hostname: () => hostname(),
    // O-7：旧核心实例上的发现不再有意义，先取消再重建
    rebuildCore: (adbPath) => {
      discoveries.cancelAll();
      return coreManager.rebuild(adbPath);
    },
    isRegularFile: async (path) => {
      try {
        return (await stat(path)).isFile();
      } catch {
        return false;
      }
    },
    writeFile: async (path, data) => {
      await writeFile(path, data);
    },
    now: () => new Date(),
    log,
  };

  // IPC：全部通道走 ipcMain.handle，统一 {ok, data|error}（EC-02）；只接受主窗口的请求
  const handlers = createIpcHandlers(deps);
  for (const [channel, handler] of handlers) {
    ipcMain.handle(channel, (event, payload: unknown) => {
      if (!mainWindow || event.sender !== mainWindow.webContents) {
        return Promise.resolve(fail('SYS_INTERNAL_ERROR', '拒绝非本窗口的 IPC 请求'));
      }
      return handler(payload);
    });
  }

  mainWindow = createWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
      mainWindow.on('closed', () => {
        mainWindow = null;
      });
    }
  });

  // 应用级服务：读取设置 → 以 adbPath 创建核心并恢复设备跟踪（O-7）→ 启动通道服务端（设置 hubPort 或随机端口）。
  // 任一服务失败都不阻断窗口：adb 不可用经 env(ok=false) 引导到设置页；通道是尽力而为（P-02）。
  void (async () => {
    let adbPath: string | null = null;
    let hubPort: number | null = null;
    try {
      const settings = (await config.getSettings()).data;
      adbPath = settings.adbPath;
      hubPort = settings.hubPort;
    } catch (e) {
      log(`读取设置失败：${e instanceof Error ? e.message : String(e)}`);
    }
    hub.setPort(hubPort);
    await coreManager.create(adbPath).catch((e: unknown) => log(`核心初始化失败：${e instanceof Error ? e.message : String(e)}`));
    await hub.start().catch((e: unknown) => log(`通道服务端启动失败：${e instanceof Error ? e.message : String(e)}`));
  })();

  app.on('before-quit', () => {
    disconnectActivity();
    discoveries.cancelAll();
    void hub.stop().catch(() => undefined);
    coreManager.dispose();
  });
});

app.on('window-all-closed', () => {
  // macOS 约定：关完全部窗口不退出应用；平台值经核心取（MW-03）
  if (platformName() !== 'darwin') app.quit();
});
