// 载荷解析：只做最小必要的字段校验，失败抛 SYS_ARG_INVALID（details.field 指出字段）。
// 迁移自 apps/desktop/src/main/ipc/validate.ts。与迁移源的两处实现差异（均非语义分歧）：
//   - SYS_ARG_INVALID 用核心 argError 构造（批次①先例）：信封随带核心的「代理自纠建议」suggestion，
//     批次①测试（devices.detail 缺 serial）已断言该字段存在；
//   - isLogLevel 的取值池改用核心枚举 LOG_LEVEL_CODES（同一份池，不自建第二份）。
'use strict';

const { argError, LOG_LEVEL_CODES } = require('@adbdeck/core');

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

const asRecord = (payload) => (isRecord(payload) ? payload : {});

const needString = (p, key) => {
  const v = p[key];
  if (typeof v !== 'string' || v.length === 0) throw argError(key, `${key} 必填`);
  return v;
};

const optString = (p, key) => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw argError(key, `${key} 须为字符串`);
  return v;
};

/** 只查类型的必填字符串：空串也放行，取值是否合法由调用方判断（错误码随之不同，如 CFG_PROFILE_VALIDATE_FAILED） */
const needText = (p, key) => {
  const v = p[key];
  if (typeof v !== 'string') throw argError(key, `${key} 须为字符串`);
  return v;
};

/** 只查类型的必填整数：范围由调用方判断（错误码随之不同，如 CFG_PROFILE_VALIDATE_FAILED） */
const needInteger = (p, key) => {
  const v = p[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw argError(key, `${key} 须为整数`);
  return v;
};

const needBool = (p, key) => {
  const v = p[key];
  if (typeof v !== 'boolean') throw argError(key, `${key} 须为布尔值`);
  return v;
};

const optBool = (p, key) => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw argError(key, `${key} 须为布尔值`);
  return v;
};

const needInt = (p, key, min, max) => {
  const v = p[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw argError(key, `${key} 须为 ${min}–${max} 的整数`);
  return v;
};

const optInt = (p, key, min, max) => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw argError(key, `${key} 须为 ${min}–${max} 的整数`);
  return v;
};

const optNumber = (p, key, min, max) => {
  const v = p[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || Number.isNaN(v) || v < min || v > max) throw argError(key, `${key} 须为 ${min}–${max} 之间的数`);
  return v;
};

const needStringArray = (p, key, { allowEmpty = true } = {}) => {
  const v = p[key];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x.length > 0)) throw argError(key, `${key} 须为非空字符串数组`);
  if (!allowEmpty && v.length === 0) throw argError(key, `${key} 不能为空`);
  return v;
};

const nullableString = (p, key) => {
  const v = p[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw argError(key, `${key} 须为字符串或空`);
  return v;
};

/** LogcatFilters：{ levelMin?, tags?, pid?, keyword? }，全部可选 */
const parseFilters = (raw) => {
  if (raw === undefined || raw === null) return {};
  const p = asRecord(raw);
  const filters = {};
  if (p.levelMin !== undefined && p.levelMin !== null) {
    if (typeof p.levelMin !== 'string' || !LOG_LEVEL_CODES.includes(p.levelMin)) throw argError('levelMin', '日志级别须为 V / D / I / W / E / F');
    filters.levelMin = p.levelMin;
  }
  if (p.tags !== undefined && p.tags !== null) {
    const tags = needStringArray(p, 'tags');
    if (tags.length > 0) filters.tags = tags;
  }
  if (p.pid !== undefined && p.pid !== null) filters.pid = needInt(p, 'pid', 1, 2147483647);
  if (p.keyword !== undefined && p.keyword !== null) {
    if (typeof p.keyword !== 'string') throw argError('keyword', '关键字须为字符串');
    if (p.keyword.length > 0) filters.keyword = p.keyword;
  }
  return filters;
};

module.exports = {
  asRecord,
  needString,
  optString,
  needText,
  needInteger,
  needBool,
  optBool,
  needInt,
  optInt,
  optNumber,
  needStringArray,
  nullableString,
  parseFilters,
};
