// IPC 访问统一层（PageSpec 6.1；IPC 契约 I-01）：
// invoke<C>(channel, payload) 按通道名推导载荷与响应类型；subscribe<C>(channel, handler) 返回退订函数。
// 响应统一 { ok, data | error }；错误经 IpcRequestError 抛出（文案由 locales/zh-CN 的 errorText 映射，6.3）。
import type { EventChannel, EventOf, RequestChannel, RequestOf, ResponseOf } from '../../../shared/channels';
import type { IpcError, IpcResult } from '../../../shared/result';
import { getBridge } from './bridge';

export async function invoke<C extends RequestChannel>(channel: C, payload?: RequestOf<C>): Promise<IpcResult<ResponseOf<C>>> {
  return (await getBridge().invoke(channel, payload)) as IpcResult<ResponseOf<C>>;
}

export function subscribe<C extends EventChannel>(channel: C, handler: (payload: EventOf<C>) => void): () => void {
  return getBridge().on(channel, handler);
}

/** 失败响应抛出的错误：保留 code / details 供文案映射 */
export class IpcRequestError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;
  constructor(error: IpcError) {
    super(error.message);
    this.name = 'IpcRequestError';
    this.code = error.code;
    this.details = error.details;
  }
}

export const isIpcError = (e: unknown): e is IpcRequestError => e instanceof IpcRequestError;

/** 成功取 data，失败抛 IpcRequestError */
export function unwrap<T>(result: IpcResult<T>): T {
  if (result.ok) return result.data;
  throw new IpcRequestError(result.error);
}

/** 失败取 error（供字段级提示），成功返回 null */
export const errorOf = (result: IpcResult<unknown>): IpcError | null => (result.ok ? null : result.error);

export type { IpcError, IpcResult };
