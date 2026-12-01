import { describe, expect, it } from 'vitest';
import { argError, CoreError, ERROR_CODES, ERROR_SUGGESTIONS, isCoreError, isErrorCode, toCoreError } from '../src';

// 契约 device-console-mcp.md §3.4.2：全局唯一错误码表（73 个），格式 {BIZ}_{OBJECT}_{ERROR}
describe('稳定错误码表（契约 §3.4.2）', () => {
  it('错误码共 73 个且无重复', () => {
    expect(ERROR_CODES).toHaveLength(73);
    expect(new Set(ERROR_CODES).size).toBe(73);
  });

  it('全部符合三段式 {BIZ}_{OBJECT}_{ERROR}', () => {
    for (const code of ERROR_CODES) {
      expect(code, code).toMatch(/^[A-Z]{3,}_[A-Z]+_[A-Z_]+$/);
    }
  });

  it('每个错误码都有代理自纠建议', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_SUGGESTIONS[code], code).toMatch(/\S/);
    }
    expect(Object.keys(ERROR_SUGGESTIONS)).toHaveLength(73);
  });

  it('核心侧抛出的码与桌面端专属码均在表中', () => {
    for (const code of [
      'ADB_ENV_NOT_FOUND',
      'DEV_SERIAL_NOT_FOUND',
      'SCR_CAPTURE_INVALID',
      'INP_TEXT_ASCII_ONLY',
      'APP_INSTALL_FAILED',
      'FIL_TRANSFER_CANCELLED',
      'CMD_QUEUE_FULL',
      'LOG_ARG_INVALID',
      'SYS_ARG_INVALID',
      'SYS_INTERNAL_ERROR',
    ]) {
      expect(isErrorCode(code)).toBe(true);
    }
    for (const code of ['CFG_STORE_CORRUPT', 'MCP_WRITE_FAILED', 'HUB_TOKEN_REJECTED', 'SCR_SAVE_FAILED', 'SYS_WRITE_FAILED']) {
      expect(isErrorCode(code)).toBe(true);
    }
    expect(isErrorCode('NOT_A_CODE')).toBe(false);
  });

  it('CoreError 携带 code / details / suggestion', () => {
    const err = new CoreError('DEV_STATE_OFFLINE', '设备离线', { serial: 'S1' });
    expect(err.name).toBe('CoreError');
    expect(err.code).toBe('DEV_STATE_OFFLINE');
    expect(err.details).toEqual({ serial: 'S1' });
    expect(err.suggestion).toBe(ERROR_SUGGESTIONS.DEV_STATE_OFFLINE);
    expect(isCoreError(err)).toBe(true);
    expect(CoreError.isCoreError(new Error('x'))).toBe(false);
  });

  it('空 details 被归一为 undefined', () => {
    expect(new CoreError('SYS_INTERNAL_ERROR', 'x', {}).details).toBeUndefined();
  });

  it('argError 生成 SYS_ARG_INVALID 且 details.field 指出字段', () => {
    const err = argError('port', 'port 须为整数');
    expect(err.code).toBe('SYS_ARG_INVALID');
    expect(err.details).toEqual({ field: 'port', message: 'port 须为整数' });
  });

  it('toCoreError：CoreError 原样返回，其他异常包成 SYS_INTERNAL_ERROR 并附 cause', () => {
    const original = new CoreError('DEV_STATE_LOST', 'lost');
    expect(toCoreError(original)).toBe(original);
    const wrapped = toCoreError(new TypeError('boom'));
    expect(wrapped.code).toBe('SYS_INTERNAL_ERROR');
    expect(wrapped.details?.cause).toBe('TypeError: boom');
    expect(toCoreError('plain').message).toContain('plain');
  });
});
