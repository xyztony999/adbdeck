// API：MCP 接入（ipc:mcp.status / register / export）
import type { AiTool } from '../../../shared/types';
import { invoke } from './client';

export const getMcpStatus = () => invoke('ipc:mcp.status');
export const registerMcp = (tools: AiTool[]) => invoke('ipc:mcp.register', { tools });
export const exportMcpFragment = (tool: AiTool) => invoke('ipc:mcp.export', { tool });
