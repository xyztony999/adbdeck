// handler 包装：统一把抛出的 CoreError / ServiceError 归一为 { ok: false, error }（IPC 契约 3.1.2 / I-03）。
import type { IpcResult } from '../../shared/result';
import { failWith, toIpcError } from '../../shared/result';

export const guard = <T>(fn: () => Promise<IpcResult<T>>): Promise<IpcResult<T>> => fn().catch((e: unknown) => failWith(toIpcError(e)));
