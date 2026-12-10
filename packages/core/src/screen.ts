// core.screen.capture —— 截图（双投递对象，PRD 4.2.1 / 契约 §4.4.2）。
// 走 exec-out 以字节收集；校验 PNG 签名并从 IHDR 读宽高（PRD 5.2）。

import { LIMITS, ID_PREFIX } from './constants';
import { CoreError } from './errors';
import { newId, createActivityEvent } from './events';
import { isoNow, runAdb, type CoreContext } from './context';
import type { Screenshot } from './types';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** PNG 结束块 IEND：完整文件的最后 12 字节 */
const PNG_IEND = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

/** 输出是否以 PNG 结束块收尾。被截断或中途退出的文件头是完好的，能解出上半截——不能当成功 */
export function hasPngEnd(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_IEND.length) return false;
  const start = bytes.length - PNG_IEND.length;
  for (let i = 0; i < PNG_IEND.length; i += 1) {
    if (bytes[start + i] !== PNG_IEND[i]) return false;
  }
  return true;
}

/** 校验 PNG 签名并读取 IHDR 宽高；不是合法 PNG 返回 null */
export function parsePngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13) return null;
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null; // IHDR
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * SCR_CAPTURE_INVALID 的 details.raw：前 n 字节里的可读文本。原始输出以 PNG 签名开头（含被截断的
 * 截图）时不返回文本——PNG 是二进制，拼进消息只会是一串乱码，诊断信息（字节数、退出码、有无结束块）
 * 已在错误消息里；设备返回错误文本时保留可读部分，便于定位原因。
 */
export function rawPrefix(bytes: Uint8Array, n = LIMITS.screenshotRawPrefixBytes): string {
  const buf = Buffer.from(bytes.subarray(0, Math.min(n, bytes.length)));
  const isPng = buf.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => buf[i] === b);
  if (isPng) return '';
  return buf.toString('latin1').replace(/[^\x20-\x7e\n\t]/g, '').trim().slice(0, n);
}

export function createScreen(ctx: CoreContext) {
  async function capture(serial: string): Promise<Screenshot> {
    if (typeof serial !== 'string' || serial.trim().length === 0) {
      throw new CoreError('SYS_ARG_INVALID', 'serial 不能为空', { field: 'serial', message: 'serial 不能为空' });
    }
    await ctx.assertDeviceReady(serial);
    const startedAt = ctx.now();
    const r = await runAdb(ctx, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      timeoutMs: ctx.timeouts.screenshot,
      timeoutCode: 'SCR_CAPTURE_TIMEOUT',
      what: '截图',
      binary: true,
      // 彩色桌面的截图远超命令输出的 1 MB 上限：按截图专用的上限收集
      maxOutputBytes: LIMITS.screenshotBytes,
    });
    const png = r.stdoutBytes ?? new Uint8Array(0);
    const size = r.exitCode === 0 ? parsePngSize(png) : null;
    if (!size) {
      throw new CoreError('SCR_CAPTURE_INVALID', `截图输出不是合法 PNG（退出码 ${r.exitCode ?? 'null'}，${png.length} 字节）`, {
        raw: rawPrefix(png),
        stderr: r.stderr.slice(0, LIMITS.screenshotRawPrefixBytes),
      });
    }
    if (r.truncated || !hasPngEnd(png)) {
      throw new CoreError(
        'SCR_CAPTURE_INVALID',
        r.truncated
          ? `截图输出超过上限（${LIMITS.screenshotBytes} 字节），只收到前 ${png.length} 字节，不是完整的 PNG`
          : `截图输出不完整（${png.length} 字节，没有 PNG 结束块）`,
        { raw: rawPrefix(png), stderr: r.stderr.slice(0, LIMITS.screenshotRawPrefixBytes) },
      );
    }
    const tookMs = ctx.now() - startedAt;
    const screenshot: Screenshot = {
      id: newId(ID_PREFIX.screenshot),
      serial,
      width: size.width,
      height: size.height,
      bytes: png.length,
      tookMs,
      takenAt: isoNow(ctx),
      source: ctx.source,
      png,
    };
    ctx.events.emit(
      createActivityEvent('screenshot', ctx.source, screenshot.takenAt, serial, {
        screenshotId: screenshot.id,
        serial,
        width: screenshot.width,
        height: screenshot.height,
        tookMs,
        bytes: screenshot.bytes,
      }),
    );
    return screenshot;
  }

  return { capture };
}
