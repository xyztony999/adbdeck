// core.pair.start —— Android 11+ 配对码配对（配对流程步骤 ①，契约 §4.3 / §4.4.2）。
// 配对码只经 stdin 传给 adb：不进 argv、不进日志、不进活动事件。

import { DEFAULTS } from './constants';
import { CoreError } from './errors';
import { createActivityEvent } from './events';
import { assertNonEmptyString, isoNow, runAdb, type CoreContext } from './context';
import type { PairResult } from './types';

export type PairOutcome = 'paired' | 'code_invalid' | 'unreachable' | 'failed';

/** `adb pair` 输出分类（PRD 5.2） */
export function classifyPairOutput(text: string, exitCode: number | null): PairOutcome {
  if (/Successfully paired/i.test(text)) return 'paired';
  if (/wrong password|password|pairing code|incorrect|无效|密码/i.test(text)) return 'code_invalid';
  if (/refused|unreachable|no route|timed out|timeout|cannot connect|failed to connect|closed|network/i.test(text)) {
    return 'unreachable';
  }
  if (exitCode === 0) return 'paired';
  return 'failed';
}

/** 校验配对参数；返回 host / port 或抛 DEV_PAIR_INVALID_ARG */
export function validatePairArgs(host: unknown, port: unknown, code: unknown): { host: string; port: number; code: string } {
  const h = assertNonEmptyString(host, 'host');
  const c = typeof code === 'string' ? code : '';
  const portOk = typeof port === 'number' && Number.isInteger(port) && port >= DEFAULTS.portMin && port <= DEFAULTS.portMax;
  const hostOk = /^[A-Za-z0-9.\-]+$/.test(h) && h.length <= 255;
  const codeOk = /^\d{6}$/.test(c);
  if (!hostOk || !portOk || !codeOk) {
    const fields: string[] = [];
    if (!hostOk) fields.push('host');
    if (!portOk) fields.push('port');
    if (!codeOk) fields.push('code');
    throw new CoreError('DEV_PAIR_INVALID_ARG', '配对地址须为 ip:port（端口 1–65535），配对码须为 6 位数字', {
      field: fields[0] ?? 'code',
      fields,
    });
  }
  return { host: h, port: port as number, code: c };
}

export function createPair(ctx: CoreContext) {
  let busy = false;

  async function start(params: { host: string; port: number; code: string }): Promise<PairResult> {
    const { host, port, code } = validatePairArgs(params.host, params.port, params.code);
    if (busy) {
      throw new CoreError('DEV_PAIR_BUSY', '已有配对流程进行中，请等待其结束后重试', { host, port });
    }
    const address = `${host}:${port}`;
    const emit = (ok: boolean, message: string | null): void => {
      ctx.events.emit(
        createActivityEvent('connection', ctx.source, isoNow(ctx), ok ? address : null, { action: 'pair', host, port, serial: ok ? address : null, ok, message }),
      );
    };
    busy = true;
    try {
      const r = await runAdb(ctx, ['pair', address], {
        timeoutMs: ctx.timeouts.pair,
        timeoutCode: 'DEV_PAIR_TIMEOUT',
        what: `配对 ${address}`,
        // 配对码只经 stdin
        stdin: `${code}\n`,
      });
      const text = `${r.stdout}\n${r.stderr}`;
      const outcome = classifyPairOutput(text, r.exitCode);
      if (outcome === 'paired') {
        emit(true, null);
        return { status: 'paired', host, port };
      }
      const summary = text.trim().replace(code, '******').slice(0, 500);
      if (outcome === 'unreachable') {
        throw new CoreError('DEV_PAIR_UNREACHABLE', `无法连接配对地址 ${address}：${summary}`, { host, port, raw: summary });
      }
      // 配对码错误或 adb 未说明原因的失败：附原始输出（已脱敏）供排查
      throw new CoreError('DEV_PAIR_CODE_INVALID', `配对失败（${address}）：${summary || '请核对设备上的配对码'}`, { host, port, raw: summary });
    } catch (err) {
      if (err instanceof CoreError && err.code.startsWith('DEV_PAIR') && err.code !== 'DEV_PAIR_BUSY') {
        emit(false, err.message);
      }
      throw err;
    } finally {
      busy = false;
    }
  }

  return { start };
}
