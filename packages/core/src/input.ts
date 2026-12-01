// core.input.* —— 点按 / 滑动 / 输入文字 / 按键（PRD 4.2.2 / 4.2.3，契约 §4.4.2）。
// 命令以参数数组传递给执行器，不经宿主 shell 二次解释；坐标以屏幕物理像素为单位，经 wm size 校验。

import { DEFAULTS, ID_PREFIX, LIMITS } from './constants';
import { CoreError, argError } from './errors';
import { ANDROID_KEYCODES } from './enums';
import type { InputTypeCode } from './enums';
import { createActivityEvent, newId } from './events';
import { assertInteger, assertNonEmptyString, isoNow, runAdb, type CoreContext } from './context';
import { parseWmSize } from './devices';
import type { InputEvent } from './types';

/** 需要在设备 shell 中转义的特殊字符（空格另走 %s 约定，% 不转义以免破坏 %s） */
const SHELL_SPECIAL = /[\\"'$`;&|<>()*?~#]/g;

/** 文本转义：空格 → %s；shell 特殊字符加反斜杠（PRD 4.2.3） */
export function escapeInputText(text: string): string {
  return text.replace(/ /g, '%s').replace(SHELL_SPECIAL, (ch) => `\\${ch}`);
}

/** ASCII 可打印字符（0x20–0x7E） */
export function isAsciiPrintable(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

/** 解析按键：android_keycode 的 code 或 0–300 的数字字符串；无法识别返回 null */
export function resolveKeyCode(key: string): string | null {
  if (key in ANDROID_KEYCODES) return key;
  if (/^\d{1,3}$/.test(key) && Number(key) <= LIMITS.keyCodeMax) return key;
  return null;
}

export interface ScreenSize {
  width: number;
  height: number;
}

export function createInput(ctx: CoreContext) {
  /** 取屏幕分辨率（Override 优先于 Physical）；取不到返回 null → 放行不校验（PRD 4.2.2） */
  async function screenSize(serial: string): Promise<ScreenSize | null> {
    try {
      const r = await runAdb(ctx, ['-s', serial, 'shell', 'wm', 'size'], {
        timeoutMs: ctx.timeouts.wmSize,
        timeoutCode: 'INP_EXEC_FAILED',
        what: '读取分辨率',
      });
      return r.exitCode === 0 ? parseWmSize(r.stdout) : null;
    } catch {
      return null;
    }
  }

  function checkPoint(x: number, y: number, size: ScreenSize | null, fieldX: string, fieldY: string): void {
    if (!size) return;
    if (x >= size.width || y >= size.height) {
      throw new CoreError('INP_ARG_OUT_OF_RANGE', `坐标 (${x}, ${y}) 超出屏幕范围（${size.width}×${size.height}）`, {
        width: size.width,
        height: size.height,
        field: x >= size.width ? fieldX : fieldY,
      });
    }
  }

  const emit = (event: InputEvent): void => {
    ctx.events.emit(
      createActivityEvent('input', ctx.source, event.at, event.serial, {
        inputId: event.id,
        serial: event.serial,
        inputType: event.type,
        args: event.args,
      }),
    );
  };

  const makeEvent = (serial: string, type: InputTypeCode, args: Record<string, string | number>): InputEvent => ({
    id: newId(ID_PREFIX.input),
    serial,
    at: isoNow(ctx),
    type,
    args,
    source: ctx.source,
  });

  /** 执行 input 命令并生成输入事件；非零退出 / 超时 → INP_EXEC_FAILED */
  async function execInput(serial: string, sub: string[], event: InputEvent): Promise<InputEvent> {
    const r = await runAdb(ctx, ['-s', serial, 'shell', 'input', ...sub], {
      timeoutMs: ctx.timeouts.input,
      timeoutCode: 'INP_EXEC_FAILED',
      what: 'input 命令',
    });
    if (r.exitCode !== 0) {
      throw new CoreError('INP_EXEC_FAILED', `input ${sub.join(' ')} 失败（退出码 ${r.exitCode}）：${(r.stderr.trim() || r.stdout.trim()).slice(0, 500)}`, {
        exitCode: r.exitCode,
        raw: `${r.stdout}\n${r.stderr}`.trim().slice(0, 2000),
      });
    }
    emit(event);
    return event;
  }

  async function tap(params: { serial: string; x: number; y: number }): Promise<InputEvent> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const x = assertInteger(params.x, 'x', 0, Number.MAX_SAFE_INTEGER);
    const y = assertInteger(params.y, 'y', 0, Number.MAX_SAFE_INTEGER);
    await ctx.assertDeviceReady(serial);
    const size = await screenSize(serial);
    checkPoint(x, y, size, 'x', 'y');
    return execInput(serial, ['tap', String(x), String(y)], makeEvent(serial, 'tap', { x, y }));
  }

  async function swipe(params: {
    serial: string;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    durationMs?: number;
  }): Promise<InputEvent> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const fromX = assertInteger(params.fromX, 'fromX', 0, Number.MAX_SAFE_INTEGER);
    const fromY = assertInteger(params.fromY, 'fromY', 0, Number.MAX_SAFE_INTEGER);
    const toX = assertInteger(params.toX, 'toX', 0, Number.MAX_SAFE_INTEGER);
    const toY = assertInteger(params.toY, 'toY', 0, Number.MAX_SAFE_INTEGER);
    const durationMs = params.durationMs ?? DEFAULTS.swipeDurationMs;
    if (!Number.isInteger(durationMs) || durationMs < LIMITS.swipeDurationMin || durationMs > LIMITS.swipeDurationMax) {
      throw new CoreError('INP_ARG_OUT_OF_RANGE', `durationMs 须为 ${LIMITS.swipeDurationMin}–${LIMITS.swipeDurationMax} 的整数`, {
        field: 'durationMs',
        durationMs,
      });
    }
    await ctx.assertDeviceReady(serial);
    const size = await screenSize(serial);
    checkPoint(fromX, fromY, size, 'fromX', 'fromY');
    checkPoint(toX, toY, size, 'toX', 'toY');
    const args = { fromX, fromY, toX, toY, durationMs };
    return execInput(
      serial,
      ['swipe', String(fromX), String(fromY), String(toX), String(toY), String(durationMs)],
      makeEvent(serial, 'swipe', args),
    );
  }

  async function text(params: { serial: string; text: string }): Promise<InputEvent> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    if (typeof params.text !== 'string' || params.text.length === 0) {
      throw argError('text', 'text 不能为空');
    }
    if (params.text.length > LIMITS.textLength) {
      throw argError('text', `text 不能超过 ${LIMITS.textLength} 个字符`);
    }
    if (!isAsciiPrintable(params.text)) {
      throw new CoreError('INP_TEXT_ASCII_ONLY', 'text 含非 ASCII 可打印字符；v1 仅支持 ASCII（中文需设备端输入法）', {
        field: 'text',
        length: params.text.length,
      });
    }
    await ctx.assertDeviceReady(serial);
    // 事件不回传文本明文，只含长度（API-4）
    const event = makeEvent(serial, 'text', { length: params.text.length });
    return execInput(serial, ['text', escapeInputText(params.text)], event);
  }

  async function key(params: { serial: string; key: string }): Promise<InputEvent> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const key = assertNonEmptyString(params.key, 'key');
    const code = resolveKeyCode(key);
    if (!code) {
      throw new CoreError('INP_KEY_UNKNOWN', `未知按键「${key}」：请用 android_keycode 的 code（${Object.keys(ANDROID_KEYCODES).join(' / ')}）或 0–${LIMITS.keyCodeMax} 的数字`, {
        field: 'key',
        key,
      });
    }
    await ctx.assertDeviceReady(serial);
    return execInput(serial, ['keyevent', code], makeEvent(serial, 'keyevent', { key }));
  }

  return { tap, swipe, text, key };
}
