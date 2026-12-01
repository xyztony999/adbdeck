// MCP 接入：ipc:mcp.status / mcp.register / mcp.export（IPC 契约 4.4.2「MCP 接入」）。
// 只做载荷校验 → 调注册器 → 归一错误；status 不整体失败（failed 表达在每条记录内），register / export 仅在工具未知时整体拒绝。
import { ok } from '../../shared/result';
import { AI_TOOLS, isAiTool } from '../../shared/codes';
import type { McpExport, McpRegistration, McpRegisterResultItem } from '../../shared/types';
import { ServiceError, argInvalid } from '../errors';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord } from './validate';

export function createMcpHandlers(deps: IpcDeps): HandlerEntry[] {
  const status: HandlerFn<'ipc:mcp.status'> = () => guard(async () => ok<McpRegistration[]>(await deps.registrar.status()));

  const register: HandlerFn<'ipc:mcp.register'> = (payload) =>
    guard(async () => {
      const tools = asRecord(payload).tools;
      if (!Array.isArray(tools) || tools.length === 0) throw argInvalid('tools', '至少选择一个工具');
      // 任一未知即整体拒绝（不写任何文件）
      for (const t of tools) if (!isAiTool(t)) throw new ServiceError('MCP_TOOL_UNKNOWN', `未知的目标工具：${String(t)}`);
      return ok<McpRegisterResultItem[]>(await deps.registrar.register(tools as McpRegisterResultItem['tool'][]));
    });

  const exportFragment: HandlerFn<'ipc:mcp.export'> = (payload) =>
    guard(async () => {
      const tool = asRecord(payload).tool;
      if (!isAiTool(tool)) throw new ServiceError('MCP_TOOL_UNKNOWN', `未知的目标工具：${String(tool)}（可选：${AI_TOOLS.join(' / ')}）`);
      const { data, warning } = await deps.registrar.exportFragment(tool);
      return ok<McpExport>(data, warning);
    });

  return [
    entry('ipc:mcp.status', status),
    entry('ipc:mcp.register', register),
    entry('ipc:mcp.export', exportFragment),
  ];
}
