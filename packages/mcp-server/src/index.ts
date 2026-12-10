// @adbdeck/mcp-server —— adbdeck MCP 服务（D3 契约 device-console-mcp.md §4.4.3 的 23 个工具 + §4.4.4 通道客户端）。
// 只做参数校验 → 调核心 → 组装结果；外部进程只由核心启动（MC-01）；stdout 只写协议流量（MC-06）。

export { createMcpServer, type McpServerOptions, type McpServerBundle } from './server';
export { MCP_SERVER_NAME, MCP_SERVER_VERSION, MCP_SERVICE_NAME, MCP_IMPLEMENTATION } from './packageInfo';
export { createStderrLogger, createMemoryLogger, type Logger } from './log';
export { TOOL_DEFINITIONS, TOOL_NAMES, registerTools, makeToolCallback } from './tools';
export * from './tools/schemas';
export * from './tools/result';
export * from './hub/frames';
export { HubClient, createHubClient, type HubClientOptions, type HubPushExtra, type HubStats } from './hub/client';
export { runStdio, type StdioRunOptions, type StdioRun } from './stdio';
