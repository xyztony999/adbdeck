// MCP 工具结果组装（契约 §4.4.3 通用约定 / MC-07）。
// 成功：{ content: [text(JSON)], structuredContent }；截图另在最前加入 image 块。
// 失败：{ content: [text(JSON { error: { code, message, suggestion, details? } })], isError: true }，不向调用方抛未捕获异常。

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { argError, CoreError, ERROR_SUGGESTIONS, toCoreError, type ErrorCode } from '@adbdeck/core';
import type { z } from 'zod';

export interface ToolErrorPayload {
  error: {
    code: ErrorCode;
    message: string;
    suggestion: string;
    details?: Record<string, unknown>;
  };
}

export function okResult(structured: Record<string, unknown>, image?: { data: string; mimeType: string }): CallToolResult {
  const text = { type: 'text' as const, text: JSON.stringify(structured, null, 2) };
  const content: CallToolResult['content'] = image ? [{ type: 'image', data: image.data, mimeType: image.mimeType }, text] : [text];
  return { content, structuredContent: structured };
}

/** 把任意异常归一为契约的错误结果：CoreError 带 code / details；其余包成 SYS_INTERNAL_ERROR */
export function errorResult(err: unknown): CallToolResult {
  const core = toCoreError(err);
  const payload: ToolErrorPayload = {
    error: {
      code: core.code,
      message: core.message,
      suggestion: ERROR_SUGGESTIONS[core.code],
      ...(core.details ? { details: core.details } : {}),
    },
  };
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError: true };
}

/** zod 校验失败 → SYS_ARG_INVALID（details.field 指出首个出错字段，details.issues 列出全部） */
export function validationError(error: z.ZodError): CoreError {
  const issues = error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message }));
  const first = issues[0];
  const field = first?.path && first.path.length > 0 ? first.path : '(root)';
  return argError(field, first?.message ?? '参数校验失败', { issues });
}
