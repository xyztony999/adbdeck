import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MCP_SERVER_NAME } from '../src';

// 工程就绪冒烟测试：包可导入、bin 登记正确、SDK 依赖可解析。
describe('@adbdeck/mcp-server 脚手架', () => {
  const pkg = JSON.parse(
    readFileSync(resolve(__dirname, '../package.json'), 'utf8'),
  ) as { name: string; bin?: Record<string, string> };

  it('入口可导入且包名一致', () => {
    expect(MCP_SERVER_NAME).toBe(pkg.name);
  });

  it('bin 名为 adbdeck-mcp 且指向 dist/bin/mcp.js', () => {
    expect(pkg.bin?.['adbdeck-mcp']).toBe('dist/bin/mcp.js');
  });

  it('MCP SDK 可解析', async () => {
    const mod = await import('@modelcontextprotocol/sdk/server/mcp.js');
    const McpServer = (mod as unknown as { McpServer?: unknown; default?: { McpServer?: unknown } }).McpServer
      ?? (mod as unknown as { default?: { McpServer?: unknown } }).default?.McpServer;
    expect(typeof McpServer).toBe('function');
  });
});
