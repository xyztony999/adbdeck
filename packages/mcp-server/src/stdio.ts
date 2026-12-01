// stdio 启动流程（bin/mcp.ts 调用）：stdout 只写 MCP 协议流量，日志一律 stderr（MC-06）。
// 启动不依赖桌面端在线：通道客户端只在推送时尝试连接，失败静默降级（MC-04 / P-02）。

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { createCore, readClientAdbPath, type Core } from '@adbdeck/core';
import { createHubClient } from './hub/client';
import { createStderrLogger, type Logger } from './log';
import { createMcpServer, type McpServerBundle } from './server';

export interface StdioRunOptions {
  /** 测试注入：传输层 / 日志 / 退出函数；默认为真实 stdio */
  transport?: Transport;
  logger?: Logger;
  exit?: (code: number) => void;
  /** 是否在启动时经核心探测 adb（默认 true；结果只写 stderr，不阻塞就绪） */
  probeEnv?: boolean;
  /** 测试注入：客户端设置里的 adbPath 读取（默认读取用户目录 settings.json）；返回 null 表示走自动探测 */
  clientAdbPath?: () => string | null;
}

export interface StdioRun {
  bundle: McpServerBundle;
  core: Core;
  shutdown(code?: number): Promise<void>;
}

/**
 * 启动 MCP 服务（stdio）：解析 adb 路径（客户端已配置的 adbPath 优先，否则自动探测——与桌面端同一口径，PRD 4.1.1）
 * → 创建核心实例（source=mcp）→ 组装工具 → 连接传输；登记 stdin 结束 / 信号 → 清理退出
 */
export async function runStdio(options: StdioRunOptions = {}): Promise<StdioRun> {
  const log = options.logger ?? createStderrLogger();
  const exit = options.exit ?? ((code: number) => process.exit(code));
  // 读不到客户端设置（未安装客户端 / 未配置 / 文件损坏）一律回退自动探测，不阻塞启动（MC-04 / P-02）
  const adbPath = (options.clientAdbPath ?? readClientAdbPath)();
  if (adbPath) log.info(`adb path from client settings: ${adbPath}`);
  const core = createCore({
    source: 'mcp',
    ...(adbPath ? { adbPath } : {}),
    log: { error: (m) => log.error(`core: ${m}`), warn: (m) => log.warn(`core: ${m}`) },
  });
  const hub = createHubClient({ log });
  const bundle = createMcpServer({ core, hub, log });
  const transport = options.transport ?? new StdioServerTransport();

  let closing = false;
  const shutdown = async (code = 0): Promise<void> => {
    if (closing) return;
    closing = true;
    try {
      await bundle.close();
    } catch {
      // 传输已关闭
    }
    try {
      await hub.close();
    } catch {
      // 连接已断开
    }
    try {
      // 结束全部会话（日志会话 endReason=host_exit、命令 cancelled）、停止 track-devices
      await core.dispose();
    } catch {
      // 清理失败不影响退出
    }
    exit(code);
  };

  await bundle.server.connect(transport);

  if (options.probeEnv !== false) {
    // 启动时经核心探测 adb（契约 §4.4.1 #1）；不可用时工具各自返回 ADB_ENV_*，这里只记一行日志
    void core.env
      .detect()
      .then((env) => {
        if (env.ok) log.info(`adb ready: ${env.path} (${env.version}, source=${env.source})`);
        else log.warn(`adb unavailable: ${env.error?.code ?? 'ADB_ENV_NOT_FOUND'} ${env.error?.message ?? ''}`);
      })
      .catch((err: unknown) => {
        log.warn(`adb probe failed: ${err instanceof Error ? err.message : String(err)}`);
      });
  }

  if (!options.transport) {
    process.on('SIGINT', () => void shutdown(0));
    process.on('SIGTERM', () => void shutdown(0));
    // 调用方关闭 stdin = 服务结束
    process.stdin.on('end', () => void shutdown(0));
    process.stdin.on('error', () => void shutdown(0));
  }

  return { bundle, core, shutdown };
}
