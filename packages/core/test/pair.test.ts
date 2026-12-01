import { describe, expect, it } from 'vitest';
import { classifyPairOutput, validatePairArgs } from '../src';
import { eventsOf, expectRejection, makeRig, tick } from './helpers';

const OK = 'Successfully paired to 192.168.1.23:37123 [guid=adb-xyz-1234]\n';

describe('core.pair.start（配对流程步骤 ①，PRD 4.1.7）', () => {
  it('配对码只经 stdin：argv / 日志 / 活动事件均不含配对码', async () => {
    const rig = makeRig();
    rig.fake.on('pair 192.168.1.23:37123', () => ({ stdout: OK }));
    const result = await rig.core.pair.start({ host: '192.168.1.23', port: 37123, code: '123456' });
    expect(result).toEqual({ status: 'paired', host: '192.168.1.23', port: 37123 });
    const call = rig.fake.calls.find((c) => c.args[0] === 'pair')!;
    expect(call.args).toEqual(['pair', '192.168.1.23:37123']);
    expect(call.opts?.stdin).toBe('123456\n');
    expect(call.opts?.timeoutMs).toBe(15_000);
    const evt = eventsOf(rig, 'connection')[0]!;
    expect(evt.serial).toBe('192.168.1.23:37123');
    expect(evt.payload).toMatchObject({ action: 'pair', host: '192.168.1.23', port: 37123, ok: true });
    expect(JSON.stringify(rig.events)).not.toContain('123456');
    expect(rig.logs.join('\n')).not.toContain('123456');
  });

  it('配对码错误 → DEV_PAIR_CODE_INVALID（事件 ok=false，原始输出已脱敏）', async () => {
    const rig = makeRig();
    rig.fake.on('pair 192.168.1.23:37123', () => ({ stdout: 'Failed: Wrong password or connection was dropped\n', exitCode: 1 }));
    const err = await expectRejection(rig.core.pair.start({ host: '192.168.1.23', port: 37123, code: '000000' }), 'DEV_PAIR_CODE_INVALID');
    expect(err.details?.raw).not.toContain('000000');
    expect(eventsOf(rig, 'connection')[0]!.payload).toMatchObject({ action: 'pair', ok: false, serial: null });
  });

  it('网段不通 / 连接被拒 → DEV_PAIR_UNREACHABLE', async () => {
    const rig = makeRig();
    rig.fake.on('pair 192.168.1.99:37123', () => ({ stderr: 'error: connection refused\n', exitCode: 1 }));
    await expectRejection(rig.core.pair.start({ host: '192.168.1.99', port: 37123, code: '123456' }), 'DEV_PAIR_UNREACHABLE');
  });

  it('超过 15 s → DEV_PAIR_TIMEOUT', async () => {
    const rig = makeRig({ timeouts: { pair: 15 } });
    rig.fake.on('pair 192.168.1.23:37123', () => ({ hang: true }));
    await expectRejection(rig.core.pair.start({ host: '192.168.1.23', port: 37123, code: '123456' }), 'DEV_PAIR_TIMEOUT');
  });

  it('已有配对流程进行中 → DEV_PAIR_BUSY', async () => {
    const rig = makeRig({ timeouts: { pair: 60 } });
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    rig.fake.on('pair 192.168.1.23:37123', async () => {
      await gate;
      return { stdout: OK };
    });
    const first = rig.core.pair.start({ host: '192.168.1.23', port: 37123, code: '123456' });
    await tick();
    await expectRejection(rig.core.pair.start({ host: '192.168.1.23', port: 37123, code: '654321' }), 'DEV_PAIR_BUSY');
    release();
    expect((await first).status).toBe('paired');
    // 流程结束后可再次配对
    rig.fake.on('pair 192.168.1.23:37123', () => ({ stdout: OK }));
    expect((await rig.core.pair.start({ host: '192.168.1.23', port: 37123, code: '111111' })).status).toBe('paired');
  });

  it('地址 / 配对码格式错误 → DEV_PAIR_INVALID_ARG，不发命令', async () => {
    const rig = makeRig();
    await expectRejection(rig.core.pair.start({ host: '192.168.1.23', port: 37123, code: '12345' }), 'DEV_PAIR_INVALID_ARG');
    await expectRejection(rig.core.pair.start({ host: '192.168.1.23', port: 0, code: '123456' }), 'DEV_PAIR_INVALID_ARG');
    await expectRejection(rig.core.pair.start({ host: 'a b', port: 37123, code: '123456' }), 'DEV_PAIR_INVALID_ARG');
    expect(rig.fake.calls.filter((c) => c.args[0] === 'pair')).toHaveLength(0);
    expect(eventsOf(rig, 'connection')).toHaveLength(0);
  });

  it('解析器：输出分类与参数校验', () => {
    expect(classifyPairOutput(OK, 0)).toBe('paired');
    expect(classifyPairOutput('Failed: Wrong password', 1)).toBe('code_invalid');
    expect(classifyPairOutput('error: connection refused', 1)).toBe('unreachable');
    expect(classifyPairOutput('error: closed', 1)).toBe('unreachable');
    expect(classifyPairOutput('weird', 1)).toBe('failed');
    expect(validatePairArgs('1.2.3.4', 1234, '123456')).toEqual({ host: '1.2.3.4', port: 1234, code: '123456' });
    expect(() => validatePairArgs('1.2.3.4', 1234, '12345a')).toThrowError(/6 位数字/);
  });
});
