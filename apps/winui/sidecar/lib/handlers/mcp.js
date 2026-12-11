// MCP 接入：mcp.status / mcp.register / mcp.export（IPC 契约 4.4.2「MCP 接入」）。
// 迁移自 apps/desktop/src/main/ipc/mcp.ts。
// 只做载荷校验 → 调注册器 → 归一错误；status 不整体失败（failed 表达在每条记录内），register / export 仅在工具未知时整体拒绝。
'use strict';

const { ServiceError, argInvalid } = require('../errors');
const { AI_TOOLS, isAiTool } = require('../mcp-registrar');
const { asRecord } = require('../validate');

function createMcpHandlers(deps) {
  const status = async () => ({ data: await deps.registrar.status() });

  const register = async (payload) => {
    const tools = asRecord(payload).tools;
    if (!Array.isArray(tools) || tools.length === 0) throw argInvalid('tools', '至少选择一个工具');
    // 任一未知即整体拒绝（不写任何文件）
    for (const t of tools) if (!isAiTool(t)) throw new ServiceError('MCP_TOOL_UNKNOWN', `未知的目标工具：${String(t)}`);
    return { data: await deps.registrar.register(tools) };
  };

  const exportFragment = async (payload) => {
    const tool = asRecord(payload).tool;
    if (!isAiTool(tool)) throw new ServiceError('MCP_TOOL_UNKNOWN', `未知的目标工具：${String(tool)}（可选：${AI_TOOLS.join(' / ')}）`);
    const { data, warning } = await deps.registrar.exportFragment(tool);
    return { data, ...(warning ? { warning } : {}) };
  };

  return {
    'mcp.status': status,
    'mcp.register': register,
    'mcp.export': exportFragment,
  };
}

module.exports = { createMcpHandlers };
