// MCP 服务入口的路径解析（IPC 契约 3.4.4「条目内容」/ IPC-5；profile.yaml slots）。
// 迁移自 apps/desktop/src/main/mcp-paths.ts 的开发态分支；打包态分支与 Electron 的差异见 resolveMcpBinPath 注释。
'use strict';

const { join, resolve } = require('node:path');

/** {slots.mcp_server_name}：注册到 AI 工具时的 MCP 服务名，与 bin 名一致 */
const MCP_SERVER_NAME = 'adbdeck-mcp';

/** {slots.mcp_bin} 相对仓根：packages/mcp-server/dist/bin/mcp.js */
const MCP_BIN_REPO_RELATIVE = ['packages', 'mcp-server', 'dist', 'bin', 'mcp.js'];

/**
 * mcp.js 绝对路径（sidecar 侧）：
 *   - 开发态（缺省）：仓根相对路径——本文件位于 apps/winui/sidecar/lib，向上四级即仓根（apps/winui/sidecar 的
 *     测试夹具 CORE_DIST 同一仓根）；
 *   - 环境变量 ADBDECK_MCP_BIN 覆盖：为打包态预留（W-1 打包布局未定稿前不发明固定路径；契约未登记该变量，
 *     此处仅作为解析出口登记，打包裁决落地后回写契约）。
 */
function resolveMcpBinPath() {
  const override = process.env.ADBDECK_MCP_BIN;
  if (typeof override === 'string' && override.length > 0) return resolve(override);
  return resolve(__dirname, '..', '..', '..', '..', ...MCP_BIN_REPO_RELATIVE);
}

module.exports = { MCP_SERVER_NAME, MCP_BIN_REPO_RELATIVE, resolveMcpBinPath };
