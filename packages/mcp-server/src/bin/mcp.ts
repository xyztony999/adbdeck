#!/usr/bin/env node
// 命令行入口（bin: adbdeck-mcp）：stdio 传输；stdout 只允许 MCP 协议流量，日志一律走 stderr（MC-06）。
import { runStdio } from '../stdio';

runStdio().catch((err: unknown) => {
  process.stderr.write(`[adbdeck-mcp] fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}
`);
  process.exit(1);
});
