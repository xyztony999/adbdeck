import { describe, expect, it } from 'vitest';
import { LIMITS, hasPngEnd, parsePngSize, rawPrefix } from '../src';
import { eventsOf, expectRejection, makeRig, pngBytes } from './helpers';

describe('core.screen.capture（双投递对象，PRD 4.2.1）', () => {
  it('成功：exec-out 二进制收集，PNG 宽高来自 IHDR，活动事件 screenshot 只带 id 与摘要', async () => {
    const rig = makeRig({ source: 'mcp' });
    const png = pngBytes(1080, 2400, 64);
    rig.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: png }));
    const shot = await rig.core.screen.capture('S1');
    const again = await rig.core.screen.capture('S1');
    expect(shot).toMatchObject({ id: expect.stringMatching(/^scr_[0-9a-f-]{36}$/), serial: 'S1', width: 1080, height: 2400, bytes: png.length, tookMs: 0, source: 'mcp' });
    expect(shot.takenAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(shot.png).toBeInstanceOf(Uint8Array);
    expect(Array.from(shot.png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(again.id).not.toBe(shot.id);
    const call = rig.fake.calls.find((c) => c.args.join(' ') === '-s S1 exec-out screencap -p')!;
    // 彩色桌面的 PNG（1080×2340 实测 2.66 MB）远超命令输出默认的 1 MB 上限：按截图专用的上限收集
    expect(call.opts).toMatchObject({ binary: true, timeoutMs: 10_000, maxOutputBytes: LIMITS.screenshotBytes });
    expect(LIMITS.screenshotBytes).toBeGreaterThan(3 * 1024 * 1024);
    const evt = eventsOf(rig, 'screenshot')[0]!;
    expect(evt.source).toBe('mcp');
    expect(evt.payload).toEqual({ screenshotId: shot.id, serial: 'S1', width: 1080, height: 2400, tookMs: 0, bytes: png.length });
    // INV-02：事件不复制截图字节
    expect('png' in evt.payload).toBe(false);
  });

  it('输出不是合法 PNG（设备返回错误文本）→ SCR_CAPTURE_INVALID，details.raw 为前 200 字节', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: new TextEncoder().encode('/system/bin/sh: screencap: not found\n'.repeat(20)) }));
    const err = await expectRejection(rig.core.screen.capture('S1'), 'SCR_CAPTURE_INVALID');
    expect(err.details?.raw).toBeTypeOf('string');
    expect((err.details?.raw as string).length).toBeLessThanOrEqual(200);
    expect(err.details?.raw).toContain('screencap: not found');
    expect(eventsOf(rig, 'screenshot')).toHaveLength(0);
  });

  it('非零退出 → SCR_CAPTURE_INVALID（附 stderr）', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 exec-out screencap -p', () => ({ exitCode: 1, stderr: 'error: device offline\n', stdout: new Uint8Array() }));
    const err = await expectRejection(rig.core.screen.capture('S1'), 'SCR_CAPTURE_INVALID');
    expect(err.details?.stderr).toContain('device offline');
  });

  it('输出超过上限被截断 → SCR_CAPTURE_INVALID：文件头完好但只收到一部分，不能当成功（真机现象：彩色桌面只显示上半截）', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: pngBytes(1080, 2340).slice(0, 36), truncated: true }));
    const err = await expectRejection(rig.core.screen.capture('S1'), 'SCR_CAPTURE_INVALID');
    expect(err.message).toContain('超过上限');
    expect(eventsOf(rig, 'screenshot')).toHaveLength(0);
  });

  it('输出不完整（没有 PNG 结束块，如 screencap 中途退出）→ SCR_CAPTURE_INVALID', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: pngBytes(1080, 2340).slice(0, 36) }));
    const err = await expectRejection(rig.core.screen.capture('S1'), 'SCR_CAPTURE_INVALID');
    expect(err.message).toContain('不完整');
    expect(eventsOf(rig, 'screenshot')).toHaveLength(0);
  });

  it('超过 10 s → SCR_CAPTURE_TIMEOUT', async () => {
    const rig = makeRig({ timeouts: { screenshot: 15 } });
    rig.fake.on('-s S1 exec-out screencap -p', () => ({ hang: true }));
    await expectRejection(rig.core.screen.capture('S1'), 'SCR_CAPTURE_TIMEOUT');
  });

  it('设备通用错误：不在列表 → DEV_SERIAL_NOT_FOUND；未授权 → DEV_STATE_UNAUTHORIZED', async () => {
    const rig = makeRig({ devices: [{ serial: 'S1', state: 'unauthorized' }] });
    await expectRejection(rig.core.screen.capture('S9'), 'DEV_SERIAL_NOT_FOUND');
    await expectRejection(rig.core.screen.capture('S1'), 'DEV_STATE_UNAUTHORIZED');
    expect(rig.fake.argsOf('-s S1 exec-out screencap -p')).toBeUndefined();
  });

  it('parsePngSize / rawPrefix', () => {
    expect(parsePngSize(pngBytes(3, 4))).toEqual({ width: 3, height: 4 });
    expect(parsePngSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 2]))).toEqual({ width: 1, height: 2 });
    // 签名正确但首块不是 IHDR → null
    expect(parsePngSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x44, 0x41, 0x54, 0, 0, 0, 1, 0, 0, 0, 2]))).toBeNull();
    expect(parsePngSize(new Uint8Array(10))).toBeNull();
    expect(parsePngSize(new TextEncoder().encode('not a png at all, really not a png'))).toBeNull();
    expect(rawPrefix(new TextEncoder().encode('hello'))).toBe('hello');
    expect(rawPrefix(new TextEncoder().encode('x'.repeat(500)))).toHaveLength(200);
    // PNG 数据（含被截断的）不拼文本：拼进消息只会是一串乱码
    expect(rawPrefix(pngBytes(3, 4).slice(0, 40))).toBe('');
    expect(rawPrefix(pngBytes(1080, 2340))).toBe('');
    // 非 PNG 的二进制：只留可读部分
    expect(rawPrefix(new TextEncoder().encode('\u0000\u0001device offline\u0002\n'))).toBe('device offline');
    // 结束块：完整夹具为真；掐掉结尾为假
    expect(hasPngEnd(pngBytes(1080, 2340))).toBe(true);
    expect(hasPngEnd(pngBytes(1080, 2340).slice(0, -1))).toBe(false);
    expect(hasPngEnd(new Uint8Array(4))).toBe(false);
  });
});
