import { describe, expect, it } from 'vitest';
import { parsePngSize, rawPrefix } from '../src';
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
    expect(call.opts).toMatchObject({ binary: true, timeoutMs: 10_000 });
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
  });
});
