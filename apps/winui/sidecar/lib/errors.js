// 服务层错误：与核心 CoreError 同形（{ code, message, details? }），经 hub-server 的 toChannelError
// 原样映射到通道错误信封。整文件迁移自 apps/desktop/src/main/errors.ts（并存期 Electron 侧保留原文件）。
'use strict';

class ServiceError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
    this.details = details;
  }
}

/** 参数校验失败：details.field 指出字段（SYS_ARG_INVALID 约定） */
const argInvalid = (field, message) => new ServiceError('SYS_ARG_INVALID', message, { field });

const isErrnoCode = (e, code) => typeof e === 'object' && e !== null && e.code === code;

module.exports = { ServiceError, argInvalid, isErrnoCode };
