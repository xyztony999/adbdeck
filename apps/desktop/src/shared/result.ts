// IPC 响应信封（IPC 契约 3.1.2 / EC-02）：
// 成功 { ok: true, data, warning? }；失败 { ok: false, error: { code, message, details? } }。
// warning 只在「已自动修复但需告知」时出现（IPC-1，如配置文件损坏后重建：CFG_STORE_CORRUPT）。

export interface IpcError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface IpcWarning {
  code: string;
  message: string;
}

export interface IpcOk<T> {
  ok: true;
  data: T;
  warning?: IpcWarning;
}

export interface IpcFail {
  ok: false;
  error: IpcError;
}

export type IpcResult<T> = IpcOk<T> | IpcFail;

export const ok = <T>(data: T, warning?: IpcWarning): IpcOk<T> =>
  warning ? { ok: true, data, warning } : { ok: true, data };

export const fail = (code: string, message: string, details?: Record<string, unknown>): IpcFail => ({
  ok: false,
  error: details ? { code, message, details } : { code, message },
});

/** 以已归一的 IpcError 构造失败信封 */
export const failWith = (error: IpcError): IpcFail => ({ ok: false, error });

/** 把任意抛出值归一为 IpcError：核心 CoreError 原样映射，其余归 SYS_INTERNAL_ERROR */
export const toIpcError = (err: unknown): IpcError => {
  if (isCoreErrorLike(err)) {
    const details = err.details && typeof err.details === 'object' ? { ...(err.details as Record<string, unknown>) } : undefined;
    return details ? { code: err.code, message: err.message, details } : { code: err.code, message: err.message };
  }
  if (err instanceof Error) return { code: 'SYS_INTERNAL_ERROR', message: err.message || err.name };
  return { code: 'SYS_INTERNAL_ERROR', message: typeof err === 'string' ? err : '未预期的错误' };
};

interface CoreErrorLike {
  code: string;
  message: string;
  details?: unknown;
}

const isCoreErrorLike = (v: unknown): v is CoreErrorLike =>
  typeof v === 'object' && v !== null && typeof (v as { code?: unknown }).code === 'string' && typeof (v as { message?: unknown }).message === 'string';
