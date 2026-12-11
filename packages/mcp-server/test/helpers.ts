// MCP 工具契约测试夹具：核心经 FakeRunner + FakeDgram 隔离、MCP 经 SDK InMemoryTransport 驱动——不触碰真实 adb / 真机 / 真实网络（MC-03 / P-06）。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  createCore,
  createEventSink,
  FakeDgram,
  FakeRunner,
  type ActivityEvent,
  type Core,
  type DgramSocketFactory,
  type Timeouts,
} from '@adbdeck/core';
import { createHubClient, createMcpServer, createMemoryLogger, HubClient, type McpServerBundle } from '../src';

export interface ToolResult {
  content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface Harness {
  client: Client;
  core: Core;
  fake: FakeRunner;
  /** 注入的 UDP 套接字工厂（默认 FakeDgram：测试永不打开真实套接字，P-06 / MC-03） */
  dgram: DgramSocketFactory;
  hub: HubClient;
  bundle: McpServerBundle;
  events: ActivityEvent[];
  logs: ReturnType<typeof createMemoryLogger>;
  call(name: string, args?: Record<string, unknown>): Promise<ToolResult>;
  close(): Promise<void>;
}

export interface HarnessOptions {
  devices?: Array<{ serial: string; state?: string; model?: string; product?: string }> | null;
  hub?: HubClient;
  /** 通道发现文件路径（默认指向不存在的文件 = 桌面端离线） */
  discoveryFile?: string;
  timeouts?: Partial<Timeouts>;
  /** UDP 套接字工厂；缺省为 FakeDgram（真实 dgram 永不进入测试） */
  dgram?: DgramSocketFactory;
}

/** 创建「客户端 ↔ InMemoryTransport ↔ McpServer ↔ 核心(fake 执行器 / fake 套接字)」的完整链路 */
export async function startHarness(options: HarnessOptions = {}): Promise<Harness> {
  const fake = new FakeRunner();
  fake.on('version', () => ({ stdout: 'Android Debug Bridge version 1.0.41\nVersion 35.0.2\n' }));
  if (options.devices !== null) fake.setDevices(options.devices ?? [{ serial: 'S1', state: 'device', model: 'Pixel_8', product: 'shiba' }]);
  const logs = createMemoryLogger();
  const events: ActivityEvent[] = [];
  const dgram = options.dgram ?? new FakeDgram();
  const core = createCore({
    runner: fake,
    dgram,
    source: 'mcp',
    adbPath: '/fake/adb',
    events: createEventSink(),
    now: Date.now,
    log: { error: (m) => logs.error(`core: ${m}`), warn: (m) => logs.warn(`core: ${m}`) },
    timeouts: { pollInterval: 2, waitOnline: 15, waitReappear: 15, logcatStartSettle: 10, trackSettle: 5, ...(options.timeouts ?? {}) },
  });
  core.events.on((e) => events.push(e));
  // 默认的通道客户端指向不存在的发现文件（桌面端离线）→ 静默降级
  const hub =
    options.hub ??
    createHubClient({ log: logs, discoveryFile: () => options.discoveryFile ?? join(mkdtempSync(join(tmpdir(), 'adbdeck-hub-')), 'hub.json'), connectTimeoutMs: 500 });
  const bundle = createMcpServer({ core, hub, log: logs });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await bundle.server.connect(serverTransport);
  const client = new Client({ name: 'adbdeck-contract-test', version: '1.0.0' });
  await client.connect(clientTransport);
  return {
    client,
    core,
    fake,
    dgram,
    hub,
    bundle,
    events,
    logs,
    async call(name, args) {
      return (await client.callTool({ name, arguments: args })) as unknown as ToolResult;
    },
    async close(): Promise<void> {
      await client.close();
      await bundle.close();
      await core.dispose();
      await hub.close();
    },
  };
}

export function textJson(result: ToolResult): Record<string, unknown> {
  const text = result.content.find((c) => c.type === 'text')?.text;
  if (text === undefined) throw new Error('结果中没有 text 块');
  return JSON.parse(text) as Record<string, unknown>;
}

/** 解析契约的错误形态 `{ error: { code, message, suggestion, details? } }` */
export function errorOf(result: ToolResult): { code: string; message: string; suggestion: string; details?: Record<string, unknown> } {
  const parsed = textJson(result) as { error: { code: string; message: string; suggestion: string; details?: Record<string, unknown> } };
  return parsed.error;
}

export type { CallToolResult };

/** 轮询等待直到条件成立或超时（默认 2 s） */
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 2_000, stepMs = 5): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await predicate();
    if (ok) return;
    if (Date.now() > deadline) throw new Error('waitFor: 条件在给定时间内未成立');
    await delay(stepMs);
  }
}
