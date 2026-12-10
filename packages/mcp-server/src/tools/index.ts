// 工具注册（B4）：23 个工具全部经 registerTool 登记（tools/list 的 inputSchema 由 zod 自动转 JSON Schema），
// 并接管 tools/call 以满足契约的错误形态（见下方 installToolCallHandler 的说明）。

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  McpError,
  type CallToolResult,
  type ServerNotification,
  type ServerRequest,
} from '@modelcontextprotocol/sdk/types.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import { APP_TOOLS } from './apps';
import { DEVICE_TOOLS } from './device';
import type { AnyToolDefinition, ToolEnv } from './define';
import { FILE_TOOLS } from './files';
import { INPUT_TOOLS } from './input';
import { LOGCAT_TOOLS } from './logcat';
import { SCREEN_TOOLS } from './screen';
import { SHELL_TOOLS } from './shell';
import { errorResult, okResult, validationError } from './result';

/** 契约登记的全部 MCP 工具（§4.4.1：23 个） */
export const TOOL_DEFINITIONS: readonly AnyToolDefinition[] = [
  ...DEVICE_TOOLS,
  ...SCREEN_TOOLS,
  ...INPUT_TOOLS,
  ...APP_TOOLS,
  ...FILE_TOOLS,
  ...SHELL_TOOLS,
  ...LOGCAT_TOOLS,
];

export const TOOL_NAMES: readonly string[] = TOOL_DEFINITIONS.map((t) => t.name);

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;
export type ToolCallbackLike = (args: unknown, extra: Extra) => Promise<CallToolResult>;

export interface RegisteredTool {
  def: AnyToolDefinition;
  cb: ToolCallbackLike;
}

/** 回调：参数已校验 → 调核心 → 组装结果；任何异常归一为 isError + 稳定错误码 + 建议（MC-07） */
export function makeToolCallback(def: AnyToolDefinition, env: ToolEnv): ToolCallbackLike {
  return async (args, extra) => {
    try {
      const result = await def.run(args as never, { ...env, signal: extra.signal });
      const structured = def.toStructured ? def.toStructured(result) : (result as Record<string, unknown>);
      return okResult(structured, def.image?.(result), def.notes?.(result));
    } catch (err) {
      env.log.error(`tool ${def.name} failed: ${err instanceof Error ? err.message : String(err)}`);
      return errorResult(err);
    }
  };
}

export function registerTools(server: McpServer, env: ToolEnv): Map<string, RegisteredTool> {
  const registry = new Map<string, RegisteredTool>();
  for (const def of TOOL_DEFINITIONS) {
    if (registry.has(def.name)) throw new Error(`duplicate tool name: ${def.name}`);
    const cb = makeToolCallback(def, env);
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.schema,
        annotations: { openWorldHint: true, ...def.annotations },
      },
      cb as never,
    );
    registry.set(def.name, { def, cb });
  }
  installToolCallHandler(server, registry);
  return registry;
}

/**
 * 接管 tools/call：SDK 内置的输入校验失败只会返回纯文本 isError（server/mcp.js validateToolInput → createToolError），
 * 不符合契约「参数校验失败为 SYS_ARG_INVALID 且 details.field 指出字段」（§4.4.3）。
 * 这里用同一份 zod schema 先行校验并给出契约形态，成功则调用同一回调；未知工具与 SDK 一致抛 InvalidParams。
 */
function installToolCallHandler(server: McpServer, registry: Map<string, RegisteredTool>): void {
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const entry = registry.get(request.params.name);
    if (!entry) {
      throw new McpError(ErrorCode.InvalidParams, `Tool ${request.params.name} not found`);
    }
    const parsed = entry.def.schema.safeParse(request.params.arguments ?? {});
    if (!parsed.success) {
      return errorResult(validationError(parsed.error));
    }
    return entry.cb(parsed.data as unknown, extra);
  });
}
