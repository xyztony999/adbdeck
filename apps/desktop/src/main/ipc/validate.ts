// 载荷解析：只做最小必要的字段校验，失败抛 SYS_ARG_INVALID（details.field 指出字段）。
import type { LogcatFilters } from '../../shared/types';
import { isLogLevel } from '../../shared/codes';
import { argInvalid } from '../errors';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const asRecord = (payload: unknown): Record<string, unknown> => (isRecord(payload) ? payload : {});

export const needString = (p: Record<string, unknown>, key: string): string => {
  const v = p[key];
  if (typeof v !== 'string' || v.length === 0) throw argInvalid(key, `${key} 必填`);
  return v;
};

export const optString = (p: Record<string, unknown>, key: string): string | undefined => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw argInvalid(key, `${key} 须为字符串`);
  return v;
};

/** 只查类型的必填字符串：空串也放行，取值是否合法由调用方判断（错误码随之不同，如 CFG_PROFILE_VALIDATE_FAILED） */
export const needText = (p: Record<string, unknown>, key: string): string => {
  const v = p[key];
  if (typeof v !== 'string') throw argInvalid(key, `${key} 须为字符串`);
  return v;
};

/** 只查类型的必填整数：范围由调用方判断（错误码随之不同，如 CFG_PROFILE_VALIDATE_FAILED） */
export const needInteger = (p: Record<string, unknown>, key: string): number => {
  const v = p[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw argInvalid(key, `${key} 须为整数`);
  return v;
};

export const needBool = (p: Record<string, unknown>, key: string): boolean => {
  const v = p[key];
  if (typeof v !== 'boolean') throw argInvalid(key, `${key} 须为布尔值`);
  return v;
};

export const optBool = (p: Record<string, unknown>, key: string): boolean | undefined => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw argInvalid(key, `${key} 须为布尔值`);
  return v;
};

export const needInt = (p: Record<string, unknown>, key: string, min: number, max: number): number => {
  const v = p[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw argInvalid(key, `${key} 须为 ${min}–${max} 的整数`);
  return v;
};

export const optInt = (p: Record<string, unknown>, key: string, min: number, max: number): number | undefined => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw argInvalid(key, `${key} 须为 ${min}–${max} 的整数`);
  return v;
};

export const optNumber = (p: Record<string, unknown>, key: string, min: number, max: number): number | undefined => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || Number.isNaN(v) || v < min || v > max) throw argInvalid(key, `${key} 须为 ${min}–${max} 之间的数`);
  return v;
};

export const needStringArray = (p: Record<string, unknown>, key: string, { allowEmpty = true }: { allowEmpty?: boolean } = {}): string[] => {
  const v = p[key];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x.length > 0)) throw argInvalid(key, `${key} 须为非空字符串数组`);
  if (!allowEmpty && v.length === 0) throw argInvalid(key, `${key} 不能为空`);
  return v as string[];
};

export const nullableString = (p: Record<string, unknown>, key: string): string | null => {
  const v = p[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw argInvalid(key, `${key} 须为字符串或空`);
  return v;
};

export const needBytes = (p: Record<string, unknown>, key: string): Uint8Array => {
  const v = p[key];
  if (!(v instanceof Uint8Array)) throw argInvalid(key, `${key} 须为字节数组`);
  return v;
};

/** LogcatFilters：{ levelMin?, tags?, pid?, keyword? }，全部可选 */
export const parseFilters = (raw: unknown): LogcatFilters => {
  if (raw === undefined || raw === null) return {};
  const p = asRecord(raw);
  const filters: LogcatFilters = {};
  if (p.levelMin !== undefined && p.levelMin !== null) {
    if (!isLogLevel(p.levelMin)) throw argInvalid('levelMin', '日志级别须为 V / D / I / W / E / F');
    filters.levelMin = p.levelMin;
  }
  if (p.tags !== undefined && p.tags !== null) {
    const tags = needStringArray(p, 'tags');
    if (tags.length > 0) filters.tags = tags;
  }
  if (p.pid !== undefined && p.pid !== null) filters.pid = needInt(p, 'pid', 1, 2147483647);
  if (p.keyword !== undefined && p.keyword !== null) {
    if (typeof p.keyword !== 'string') throw argInvalid('keyword', '关键字须为字符串');
    if (p.keyword.length > 0) filters.keyword = p.keyword;
  }
  return filters;
};
