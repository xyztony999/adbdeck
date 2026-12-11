// 截图与输入：screen.* / input.*（IPC 契约 4.4.2「截图与输入」）。
// 迁移自 apps/desktop/src/main/ipc/screen-input.ts。
// PNG 字节的传输形态适配（批次①登记，经契约 §2.4 v1.2 回写）：JSON 文本帧不携带字节——png 以 base64
// 字符串置于字段 png（System.Text.Json 原生把 base64 JSON 字符串解码为 C# byte[]）。
// screen.save 的对话框与写文件承载在客户端进程（FileSavePicker + 本地写文件，见 host.js 的承载说明）。
'use strict';

const { argError } = require('@adbdeck/core');
const { asRecord, needInt, needString, optInt } = require('../validate');

const MAX_COORD = 100000;
const MAX_SWIPE_MS = 60000;
const MAX_TEXT_LENGTH = 1024;

/** Screenshot.png（Uint8Array）→ base64 字符串（保持契约字段名 png） */
const pngToBase64 = (png) => Buffer.from(png.buffer, png.byteOffset, png.byteLength).toString('base64');

function createScreenInputHandlers(deps) {
  const capture = async (payload) => {
    const serial = needString(asRecord(payload), 'serial');
    const shot = await deps.core.current.screen.capture(serial);
    const { png, ...rest } = shot;
    return { data: { ...rest, png: pngToBase64(png) } };
  };

  const tap = async (payload) => {
    const p = asRecord(payload);
    return { data: await deps.core.current.input.tap({ serial: needString(p, 'serial'), x: needInt(p, 'x', 0, MAX_COORD), y: needInt(p, 'y', 0, MAX_COORD) }) };
  };

  const swipe = async (payload) => {
    const p = asRecord(payload);
    const base = { serial: needString(p, 'serial') };
    const fromX = needInt(p, 'fromX', 0, MAX_COORD);
    const fromY = needInt(p, 'fromY', 0, MAX_COORD);
    const toX = needInt(p, 'toX', 0, MAX_COORD);
    const toY = needInt(p, 'toY', 0, MAX_COORD);
    const durationMs = optInt(p, 'durationMs', 1, MAX_SWIPE_MS);
    return {
      data: await deps.core.current.input.swipe(
        durationMs === undefined ? { ...base, fromX, fromY, toX, toY } : { ...base, fromX, fromY, toX, toY, durationMs },
      ),
    };
  };

  const text = async (payload) => {
    const p = asRecord(payload);
    const value = needString(p, 'text');
    if (value.length > MAX_TEXT_LENGTH) throw argError('text', `文本不能超过 ${MAX_TEXT_LENGTH} 字符`);
    return { data: await deps.core.current.input.text({ serial: needString(p, 'serial'), text: value }) };
  };

  const key = async (payload) => {
    const p = asRecord(payload);
    return { data: await deps.core.current.input.key({ serial: needString(p, 'serial'), key: needString(p, 'key') }) };
  };

  return {
    'screen.capture': capture,
    'input.tap': tap,
    'input.swipe': swipe,
    'input.text': text,
    'input.key': key,
  };
}

module.exports = { createScreenInputHandlers, pngToBase64 };
