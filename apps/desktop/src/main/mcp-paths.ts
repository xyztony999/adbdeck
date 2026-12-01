// MCP 服务入口与用户目录的路径解析（IPC 契约 3.4.4「条目内容」/ IPC-5；profile.yaml slots）。
// 平台差异不写分支：用户目录由 Electron 的路径 API 给出（appData + adbdeck ≡ %APPDATA%/adbdeck、~/.config/adbdeck）。
import { join, resolve } from 'node:path';

/** {slots.mcp_server_name}：注册到 AI 工具时的 MCP 服务名，与 bin 名一致 */
export const MCP_SERVER_NAME = 'adbdeck-mcp';
/** 用户目录子目录名（{slots.config_dir_win} / {slots.config_dir_posix} 的最后一段） */
export const APP_DIR_NAME = 'adbdeck';

/** {slots.mcp_bin} 相对仓根：packages/mcp-server/dist/bin/mcp.js */
const MCP_BIN_REPO_RELATIVE = ['packages', 'mcp-server', 'dist', 'bin', 'mcp.js'] as const;

export interface McpPathContext {
  isPackaged: boolean;
  /** app.getAppPath()：开发态为 apps/desktop */
  appPath: string;
  /** process.resourcesPath（打包态有效） */
  resourcesPath: string;
}

/**
 * mcp.js 绝对路径：开发态为仓根相对路径；打包态为应用资源目录下的 mcp 子目录
 * （electron-builder 须用 extraResources 把 packages/mcp-server/dist 收录到 resources/mcp/packages/mcp-server/dist）。
 */
export function resolveMcpBinPath(ctx: McpPathContext): string {
  if (ctx.isPackaged) return join(ctx.resourcesPath, 'mcp', ...MCP_BIN_REPO_RELATIVE);
  return resolve(ctx.appPath, '..', '..', ...MCP_BIN_REPO_RELATIVE);
}

/** 用户配置目录：settings.json / profiles.json / pairings.json / hub.json 所在 */
export function resolveConfigDir(appDataPath: string): string {
  return join(appDataPath, APP_DIR_NAME);
}
