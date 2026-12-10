import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  argError,
  CoreError,
  ERROR_CODES,
  ERROR_SUGGESTIONS,
  isCoreError,
  isErrorCode,
  toCoreError,
  type ErrorCode,
} from '../src';

// 错误码表在核心内只有 errors.ts 一个落点；本测试把码位与「代理自纠建议」逐项对齐契约（MC-07）。
const CONTRACT = readFileSync(
  resolve(__dirname, '../../../profiles/adbdeck/workspace/02-detailed/api/device-console-mcp.md'),
  'utf8',
);

/** 契约 §3.4.2 的表格行：[code, 触发条件, 抛出层, 代理自纠建议]（不含表头与分隔行） */
function parseErrorTable(text: string): string[][] {
  const section = text.split('#### 3.4.2 ')[1]?.split('\n#### ')[0];
  if (!section) throw new Error('契约缺少 §3.4.2 错误码总表');
  const rows = section
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .filter((cells) => !cells.every((cell) => /^[-: ]*$/.test(cell)))
    .filter((cells) => cells[0] !== 'code');
  // 行被单元格内的竖线撑破时宁可让测试失败，也不悄悄漏掉一行
  if (rows.some((cells) => cells.length !== 4)) throw new Error('契约 §3.4.2 存在非 4 列的表格行');
  return rows;
}

const contractRows = parseErrorTable(CONTRACT);
/** 契约标记「已退役」的码位：保留不复用 */
const contractRetired = contractRows
  .filter(([, trigger]) => trigger.startsWith('**已退役'))
  .map(([code]) => code);

// 契约 device-console-mcp.md §3.4.2：全局唯一错误码表（77 个），格式 {BIZ}_{OBJECT}_{ERROR}
describe('稳定错误码表（契约 §3.4.2）', () => {
  it('错误码与契约总表逐项一致（不多不少）', () => {
    expect(contractRows.length).toBeGreaterThan(0);
    expect(contractRows.map(([code]) => code).sort()).toEqual([...ERROR_CODES].sort());
  });

  it('代理自纠建议与契约逐字一致', () => {
    for (const [code, , , suggestion] of contractRows) {
      expect(ERROR_SUGGESTIONS[code as ErrorCode], code).toBe(suggestion);
    }
  });

  it('契约退役的码位保留在表中、不再赋予别的含义', () => {
    expect(contractRetired).toEqual(['CFG_PROFILE_ALIAS_DUPLICATE', 'CFG_PAIRING_NOT_FOUND']);
    for (const code of contractRetired) expect(isErrorCode(code), code).toBe(true);
  });

  it('错误码共 77 个且无重复', () => {
    expect(ERROR_CODES).toHaveLength(77);
    expect(new Set(ERROR_CODES).size).toBe(77);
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
    expect(Object.keys(ERROR_SUGGESTIONS)).toHaveLength(77);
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
