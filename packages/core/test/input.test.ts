import { describe, expect, it } from 'vitest';
import { escapeInputText, isAsciiPrintable, resolveKeyCode } from '../src';
import { eventsOf, expectRejection, makeRig } from './helpers';

function rigWithScreen() {
  const rig = makeRig();
  rig.fake
    .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }))
    .on('-s S1 shell input tap 100 200', () => ({ stdout: '' }))
    .on('-s S1 shell input swipe 10 20 300 400 300', () => ({ stdout: '' }))
    .on('-s S1 shell input swipe 10 20 300 400 900', () => ({ stdout: '' }))
    .on('-s S1 shell input text hello%sworld', () => ({ stdout: '' }))
    .on('-s S1 shell input text a\\&b\\|c\\$d', () => ({ stdout: '' }))
    .on('-s S1 shell input keyevent HOME', () => ({ stdout: '' }))
    .on('-s S1 shell input keyevent 187', () => ({ stdout: '' }))
    .on('-s S1 shell input keyevent 3', () => ({ stdout: '' }));
  return rig;
}

describe('core.input.tap / swipe（PRD 4.2.2）', () => {
  it('tap 成功：先取分辨率校验，再 input tap；事件 input(tap)', async () => {
    const rig = rigWithScreen();
    const event = await rig.core.input.tap({ serial: 'S1', x: 100, y: 200 });
    expect(event).toMatchObject({ id: expect.stringMatching(/^in_/), serial: 'S1', type: 'tap', args: { x: 100, y: 200 }, source: 'client' });
    expect(rig.fake.argsOf('-s S1 shell wm size')).toHaveLength(1);
    expect(rig.fake.argsOf('-s S1 shell input tap 100 200')).toEqual([['-s', 'S1', 'shell', 'input', 'tap', '100', '200']]);
    expect(eventsOf(rig, 'input')[0]!.payload).toEqual({ inputId: event.id, serial: 'S1', inputType: 'tap', args: { x: 100, y: 200 } });
  });

  it('坐标越界 → INP_ARG_OUT_OF_RANGE（附分辨率），不发 input', async () => {
    const rig = rigWithScreen();
    const err = await expectRejection(rig.core.input.tap({ serial: 'S1', x: 1080, y: 10 }), 'INP_ARG_OUT_OF_RANGE');
    expect(err.details).toMatchObject({ width: 1080, height: 2400, field: 'x' });
    await expectRejection(rig.core.input.tap({ serial: 'S1', x: 10, y: 2400 }), 'INP_ARG_OUT_OF_RANGE');
    await expectRejection(rig.core.input.tap({ serial: 'S1', x: -1, y: 10 }), 'SYS_ARG_INVALID');
    await expectRejection(rig.core.input.tap({ serial: 'S1', x: 1.5, y: 10 }), 'SYS_ARG_INVALID');
    expect(rig.fake.calls.some((c) => c.args.includes('input'))).toBe(false);
  });

  it('wm size 取不到 → 放行不校验', async () => {
    const rig = rigWithScreen();
    rig.fake
      .on('-s S1 shell wm size', () => ({ exitCode: 1, stderr: 'Error: Unknown command: size' }))
      .on('-s S1 shell input tap 5000 5000', () => ({ stdout: '' }));
    const event = await rig.core.input.tap({ serial: 'S1', x: 5000, y: 5000 });
    expect(event.type).toBe('tap');
  });

  it('input 命令非零退出 → INP_EXEC_FAILED', async () => {
    const rig = rigWithScreen();
    rig.fake.on('-s S1 shell input tap 100 200', () => ({ exitCode: 1, stderr: 'Error: Injecting to another application requires INJECT_EVENTS permission' }));
    await expectRejection(rig.core.input.tap({ serial: 'S1', x: 100, y: 200 }), 'INP_EXEC_FAILED');
    expect(eventsOf(rig, 'input')).toHaveLength(0);
  });

  it('swipe：默认 300 ms；时长越界 / 坐标越界 → INP_ARG_OUT_OF_RANGE', async () => {
    const rig = rigWithScreen();
    const event = await rig.core.input.swipe({ serial: 'S1', fromX: 10, fromY: 20, toX: 300, toY: 400 });
    expect(event).toMatchObject({ type: 'swipe', args: { fromX: 10, fromY: 20, toX: 300, toY: 400, durationMs: 300 } });
    expect((await rig.core.input.swipe({ serial: 'S1', fromX: 10, fromY: 20, toX: 300, toY: 400, durationMs: 900 })).args.durationMs).toBe(900);
    rig.fake.on('-s S1 shell input swipe 10 20 300 400 49', () => ({ stdout: '' }));
    await expectRejection(rig.core.input.swipe({ serial: 'S1', fromX: 10, fromY: 20, toX: 300, toY: 400, durationMs: 49 }), 'INP_ARG_OUT_OF_RANGE');
    rig.fake.on('-s S1 shell input swipe 10 20 300 9999 300', () => ({ stdout: '' }));
    const err = await expectRejection(rig.core.input.swipe({ serial: 'S1', fromX: 10, fromY: 20, toX: 300, toY: 9999 }), 'INP_ARG_OUT_OF_RANGE');
    expect(err.details?.field).toBe('toY');
  });
});

describe('core.input.text / key（PRD 4.2.3）', () => {
  it('text：空格 → %s、特殊字符加反斜杠；以单个参数传递；事件不回传明文', async () => {
    const rig = rigWithScreen();
    const event = await rig.core.input.text({ serial: 'S1', text: 'hello world' });
    expect(event).toMatchObject({ type: 'text', args: { length: 11 } });
    expect(rig.fake.calls.find((c) => c.args[3] === 'input')!.args).toEqual(['-s', 'S1', 'shell', 'input', 'text', 'hello%sworld']);
    const special = await rig.core.input.text({ serial: 'S1', text: 'a&b|c$d' });
    expect(special.args).toEqual({ length: 7 });
    expect(rig.fake.calls.filter((c) => c.args[4] === 'text')[1]!.args[5]).toBe('a\\&b\\|c\\$d');
    expect(JSON.stringify(eventsOf(rig, 'input'))).not.toContain('hello');
  });

  it('text：非 ASCII → INP_TEXT_ASCII_ONLY；空 / 超长 → SYS_ARG_INVALID', async () => {
    const rig = rigWithScreen();
    await expectRejection(rig.core.input.text({ serial: 'S1', text: '你好' }), 'INP_TEXT_ASCII_ONLY');
    await expectRejection(rig.core.input.text({ serial: 'S1', text: '' }), 'SYS_ARG_INVALID');
    await expectRejection(rig.core.input.text({ serial: 'S1', text: 'x'.repeat(1025) }), 'SYS_ARG_INVALID');
    await expectRejection(rig.core.input.text({ serial: 'S1', text: 'tab\there' }), 'INP_TEXT_ASCII_ONLY');
    expect(rig.fake.calls.some((c) => c.args.includes('input'))).toBe(false);
  });

  it('key：常用键名与数字键码均可；未知 → INP_KEY_UNKNOWN', async () => {
    const rig = rigWithScreen();
    expect(await rig.core.input.key({ serial: 'S1', key: 'HOME' })).toMatchObject({ type: 'keyevent', args: { key: 'HOME' } });
    expect(await rig.core.input.key({ serial: 'S1', key: '187' })).toMatchObject({ type: 'keyevent', args: { key: '187' } });
    expect(await rig.core.input.key({ serial: 'S1', key: '3' })).toMatchObject({ args: { key: '3' } });
    const err = await expectRejection(rig.core.input.key({ serial: 'S1', key: 'NOPE' }), 'INP_KEY_UNKNOWN');
    expect(err.message).toContain('APP_SWITCH');
    await expectRejection(rig.core.input.key({ serial: 'S1', key: '301' }), 'INP_KEY_UNKNOWN');
    await expectRejection(rig.core.input.key({ serial: 'S1', key: '' }), 'SYS_ARG_INVALID');
    expect(rig.fake.argsOf('-s S1 shell input keyevent HOME')).toHaveLength(1);
  });

  it('解析器：escapeInputText / isAsciiPrintable / resolveKeyCode', () => {
    expect(escapeInputText('a b')).toBe('a%sb');
    // 空格 → %s；' $ ; ( ) 加反斜杠；- 不转义；% 不转义以免破坏 %s
    expect(escapeInputText(`it's $HOME; rm -rf (x)`)).toBe(`it\\'s%s\\$HOME\\;%srm%s-rf%s\\(x\\)`);
    expect(escapeInputText('x%y')).toBe('x%y');
    expect(isAsciiPrintable('abc 123')).toBe(true);
    expect(isAsciiPrintable('中文')).toBe(false);
    expect(isAsciiPrintable('a\nb')).toBe(false);
    expect(resolveKeyCode('BACK')).toBe('BACK');
    expect(resolveKeyCode('300')).toBe('300');
    expect(resolveKeyCode('301')).toBeNull();
    expect(resolveKeyCode('12a')).toBeNull();
  });
});
