// 工具定义框架：每个工具 = 名称 + 面向代理的描述 + zod schema（单一事实源）+ annotations + run。
// 工具只做「参数校验 → 调核心 → 组装结果」，不含 adb 规则（MC-01 / mcp-specs §2）。

import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { Core } from '@adbdeck/core';
import type { z } from 'zod';
import type { HubClient } from '../hub/client';
import type { Logger } from '../log';

/** 工具执行环境：核心实例、通道客户端、日志、调用方的取消信号 */
export interface ToolEnv {
  core: Core;
  hub: HubClient;
  log: Logger;
  /** MCP 请求的取消信号（调用方 notifications/cancelled） */
  signal: AbortSignal | undefined;
}

export interface ToolImage {
  data: string;
  mimeType: string;
}

export interface ToolDefinition<S extends z.ZodObject<z.ZodRawShape> = z.ZodObject<z.ZodRawShape>, R = Record<string, unknown>> {
  /** `<域>_<动词>_<对象>`（MW-01） */
  name: string;
  title: string;
  /** 面向 AI 代理：何时用、返回什么 */
  description: string;
  /** 输入 schema：zod 定义导出，不手写 JSON Schema（MW-02） */
  schema: S;
  annotations: ToolAnnotations;
  run(args: z.output<S>, env: ToolEnv): Promise<R>;
  /** structuredContent 形态；默认即返回值（含字节的返回值须去除字节） */
  toStructured?(result: R): Record<string, unknown>;
  /** content 最前的 image 块（截图） */
  image?(result: R): ToolImage | undefined;
  /** content 末尾追加的提示文本块（如无线服务发现不可用时的手动输入提示）；不改变 structuredContent */
  notes?(result: R): readonly string[] | undefined;
}

/** 全部工具共有的 annotations：操作真实设备（契约 §4.4.3） */
export const OPEN_WORLD = { openWorldHint: true } as const;

export function defineTool<S extends z.ZodObject<z.ZodRawShape>, R = Record<string, unknown>>(def: ToolDefinition<S, R>): ToolDefinition<S, R> {
  return def;
}

export type AnyToolDefinition = ToolDefinition<z.ZodObject<z.ZodRawShape>, unknown>;

export function baseName(tool: AnyToolDefinition): string {
  return tool.name;
}
