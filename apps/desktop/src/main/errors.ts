// 主进程服务错误：与核心 CoreError 同形（{ code, message, details? }），经 shared/result.toIpcError 原样映射到 IPC error。
// code 取自全局错误码表（{ws.api}/device-console-mcp.md 3.4.2 + IPC 侧特有码），不自造。
export class ServiceError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.details = details;
  }
}

/** 参数校验失败：details.field 指出字段（SYS_ARG_INVALID 约定） */
export const argInvalid = (field: string, message: string): ServiceError =>
  new ServiceError('SYS_ARG_INVALID', message, { field });

export const isErrnoCode = (e: unknown, code: string): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === code;
