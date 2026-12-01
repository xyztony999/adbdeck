// MCP 服务入口的路径解析（IPC 契约 3.4.4「条目内容」/ IPC-5；profile.yaml slots）。
// 用户配置目录不在这里解析：桌面端与 MCP 服务统一经核心平台抽象层的 configDir()（见 core-bridge.ts），避免两处各算一次。
import { join, resolve } from 'node:path';

/** {slots.mcp_server_name}：注册到 AI 工具时的 MCP 服务名，与 bin 名一致 */
export const MCP_SERVER_NAME = 'adbdeck-mcp';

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
