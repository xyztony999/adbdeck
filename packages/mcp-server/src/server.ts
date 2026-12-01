// MCP 服务组装（B4）：McpServer + 22 个工具 + 活动事件 → 通道客户端。
// 每个工具完成后，核心产出的活动事件经通道推送给在线的桌面端；推送结果不影响返回（O-3 / P-02 / MC-04）。

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Core } from '@adbdeck/core';
import type { HubClient } from './hub/client';
import { createStderrLogger, type Logger } from './log';
import { MCP_IMPLEMENTATION, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './packageInfo';
import { registerTools, TOOL_NAMES } from './tools';

export interface McpServerOptions {
  core: Core;
  hub: HubClient;
  log?: Logger;
}

export interface McpServerBundle {
  server: McpServer;
  hub: HubClient;
  toolNames: readonly string[];
  close(): Promise<void>;
}

export function createMcpServer(options: McpServerOptions): McpServerBundle {
  const log = options.log ?? createStderrLogger();
  const server = new McpServer(MCP_IMPLEMENTATION, { capabilities: { tools: {} } });
  const env = { core: options.core, hub: options.hub, log, signal: undefined };
  registerTools(server, env);

  // 全局订阅：本实例（source=mcp）的事件全部来自工具调用，统一交给通道客户端；
  // screenshot 事件由截图工具附带 pngBase64 自行推送（事件本身不携带字节，INV-02）。
  const off = options.core.events.on((event) => {
    if (event.type === 'screenshot') return;
    options.hub.push(event);
  });

  return {
    server,
    hub: options.hub,
    toolNames: TOOL_NAMES,
    async close(): Promise<void> {
      off();
      await server.close();
    },
  };
}

export { MCP_SERVER_NAME, MCP_SERVER_VERSION };
export { McpServer };
