import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, shellArgv, validateCommand, validateTimeoutMs } from '../src';
import type { CommandRecord } from '../src';
import { eventsOf, expectRejection, makeRig, tick, waitFor } from './helpers';

describe('shell：参数校验（PRD 9.2）', () => {
  it('命令 / 超时范围与 argv', () => {
    expect(() => validateCommand('')).toThrowError(/不能为空/);
    expect(() => validateCommand('   ')).toThrowError(/不能为空/);
    expect(() => validateCommand('x'.repeat(4097))).toThrowError(/超过/);
    expect(validateCommand('x'.repeat(4096))).toHaveLength(4096);
    expect(validateTimeoutMs(undefined)).toBe(30_000);
    expect(validateTimeoutMs(1000)).toBe(1000);
    expect(validateTimeoutMs(600_000)).toBe(600_000);
    expect(() => validateTimeoutMs(999)).toThrowError(/timeoutMs/);
    expect(() => validateTimeoutMs(600_001)).toThrowError(/timeoutMs/);
    expect(() => validateTimeoutMs(1.5)).toThrowError(/timeoutMs/);
    expect(shellArgv('S1', 'ls -la')).toEqual(['-s', 'S1', 'shell', '-T', 'ls -la']);
  });

  it('run：空命令 → CMD_ARG_EMPTY；超长 → CMD_ARG_TOO_LONG；超时越界 → CMD_ARG_TIMEOUT_RANGE', async () => {
    const rig = makeRig();
    await expectRejection(rig.core.shell.run({ serial: 'S1', command: '' }), 'CMD_ARG_EMPTY');
    await expectRejection(rig.core.shell.run({ serial: 'S1', command: 'x'.repeat(4097) }), 'CMD_ARG_TOO_LONG');
    await expectRejection(rig.core.shell.run({ serial: 'S1', command: 'ls', timeoutMs: 500 }), 'CMD_ARG_TIMEOUT_RANGE');
    await expectRejection(rig.core.shell.run({ serial: '', command: 'ls' }), 'SYS_ARG_INVALID');
    expect(rig.fake.calls.some((c) => c.args.includes('shell'))).toBe(false);
  });
});

describe('core.shell.run（双投递对象，PRD 4.2.10）', () => {
  it('成功：记录字段齐全，argv 含 -s serial shell -T，输出流式回调，活动事件 command', async () => {
    const rig = makeRig({ source: 'mcp' });
    rig.fake.on('-s S1 shell -T echo hi', () => ({ stdout: 'hi\n', stderr: 'warn\n' }));
    const chunks: Array<{ stream: string; text: string }> = [];
    let started: CommandRecord | undefined;
    const record = await rig.core.shell.run({ serial: 'S1', command: 'echo hi', onOutput: (c) => chunks.push(c), onStart: (r) => (started = r) });
    expect(record).toMatchObject({
      id: expect.stringMatching(/^cmd_[0-9a-f-]{36}$/),
      serial: 'S1',
      source: 'mcp',
      command: 'echo hi',
      argv: ['/fake/adb', '-s', 'S1', 'shell', '-T', 'echo hi'],
      stdout: 'hi\n',
      stderr: 'warn\n',
      exitCode: 0,
      status: 'succeeded',
      truncated: false,
      startedAt: expect.stringMatching(/Z$/),
    });
    expect(started).toMatchObject({ id: record.id, status: 'running' });
    expect(chunks).toEqual([
      { stream: 'stdout', text: 'hi\n' },
      { stream: 'stderr', text: 'warn\n' },
    ]);
    const evt = eventsOf(rig, 'command')[0]!;
    expect(evt.payload).toMatchObject({ commandId: record.id, serial: 'S1', command: 'echo hi', status: 'succeeded', exitCode: 0, truncated: false });
    expect(evt.source).toBe('mcp');
    expect(rig.fake.calls.find((c) => c.args[4] === 'echo hi')!.opts?.timeoutMs).toBe(30_000);
  });

  it('非零退出 → status=failed 且 stderr 含原文', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell -T ls /nope', () => ({ exitCode: 1, stderr: "ls: /nope: No such file or directory\n" }));
    const record = await rig.core.shell.run({ serial: 'S1', command: 'ls /nope' });
    expect(record.status).toBe('failed');
    expect(record.exitCode).toBe(1);
    expect(record.stderr).toContain('No such file');
    expect(eventsOf(rig, 'command')[0]!.payload.status).toBe('failed');
  });

  it('超过 timeoutMs → status=timeout（exitCode=null），不 reject', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const rig = makeRig();
      rig.fake.on('-s S1 shell -T sleep 10', () => ({ hang: true }));
      const pending = rig.core.shell.run({ serial: 'S1', command: 'sleep 10', timeoutMs: 1000 });
      await vi.advanceTimersByTimeAsync(1500);
      const record = await pending;
      expect(record.status).toBe('timeout');
      expect(record.exitCode).toBeNull();
      expect(eventsOf(rig, 'command')[0]!.payload).toMatchObject({ status: 'timeout', exitCode: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('调用方取消（signal）与 core.shell.cancel → status=cancelled；cancel 不存在的 id → false', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell -T sleep 10', () => ({ hang: true }));
    const ac = new AbortController();
    const pending = rig.core.shell.run({ serial: 'S1', command: 'sleep 10', signal: ac.signal });
    await waitFor(() => rig.fake.argsOf('-s S1 shell -T sleep 10') !== undefined);
    ac.abort();
    expect((await pending).status).toBe('cancelled');
    expect(await rig.core.shell.cancel('cmd_does-not-exist')).toBe(false);

    let id = '';
    rig.fake.on('-s S1 shell -T sleep 20', () => ({ hang: true }));
    const second = rig.core.shell.run({ serial: 'S1', command: 'sleep 20', onStart: (r) => (id = r.id) });
    await waitFor(() => rig.fake.argsOf('-s S1 shell -T sleep 20') !== undefined);
    expect(await rig.core.shell.cancel(id)).toBe(true);
    const cancelled = await second;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.exitCode).toBeNull();
    expect(await rig.core.shell.cancel(id)).toBe(false);
    expect(eventsOf(rig, 'command').map((e) => e.payload.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('排队中的命令被取消 → cancelled（不执行）', async () => {
    const rig = makeRig();
    const runningIds: string[] = [];
    const running = [0, 1, 2, 3].map((i) => {
      rig.fake.on(`-s S1 shell -T job${i}`, () => ({ hang: true }));
      return rig.core.shell.run({ serial: 'S1', command: `job${i}`, onStart: (r) => runningIds.push(r.id) });
    });
    await waitFor(() => rig.fake.calls.filter((c) => c.args[4]?.startsWith('job')).length === 4);
    rig.fake.on('-s S1 shell -T job9', () => ({ stdout: 'should not run\n' }));
    let queuedId = '';
    const queued = rig.core.shell.run({ serial: 'S1', command: 'job9', onStart: (r) => (queuedId = r.id) });
    await tick();
    expect(await rig.core.shell.cancel(queuedId)).toBe(true);
    expect((await queued).status).toBe('cancelled');
    expect(rig.fake.argsOf('-s S1 shell -T job9')).toBeUndefined();
    for (const id of runningIds) expect(await rig.core.shell.cancel(id)).toBe(true);
    for (const p of running) expect((await p).status).toBe('cancelled');
  });

  it('每设备并发 4、排队 32：超出 → CMD_QUEUE_FULL；另一台设备独立；释放后按 FIFO 执行', async () => {
    const rig = makeRig({ devices: [{ serial: 'S1' }, { serial: 'S2' }] });
    const runningIds: string[] = [];
    const running = [0, 1, 2, 3].map((i) => {
      rig.fake.on(`-s S1 shell -T run${i}`, () => ({ hang: true }));
      return rig.core.shell.run({ serial: 'S1', command: `run${i}`, onStart: (r) => runningIds.push(r.id) });
    });
    await waitFor(() => rig.fake.calls.filter((c) => c.args[4]?.startsWith('run')).length === 4);
    const queued: Array<Promise<CommandRecord>> = [];
    for (let i = 0; i < LIMITS.shellQueuePerDevice; i += 1) {
      rig.fake.on(`-s S1 shell -T q${i}`, () => ({ stdout: `q${i}\n` }));
      queued.push(rig.core.shell.run({ serial: 'S1', command: `q${i}` }));
    }
    await expectRejection(rig.core.shell.run({ serial: 'S1', command: 'overflow' }), 'CMD_QUEUE_FULL');
    // 另一台设备的队列独立
    rig.fake.on('-s S2 shell -T other', () => ({ stdout: 'ok\n' }));
    expect((await rig.core.shell.run({ serial: 'S2', command: 'other' })).status).toBe('succeeded');
    // 排队命令尚未执行
    expect(rig.fake.calls.some((c) => c.args[4] === 'q0')).toBe(false);
    // 取消运行中的 4 条 → 排队命令按序执行
    for (const id of runningIds) await rig.core.shell.cancel(id);
    for (const p of running) expect((await p).status).toBe('cancelled');
    const results = await Promise.all(queued);
    expect(results.every((r) => r.status === 'succeeded')).toBe(true);
    const order = rig.fake.calls.map((c) => String(c.args[4] ?? '')).filter((a) => a.startsWith('q'));
    expect(order).toEqual(Array.from({ length: LIMITS.shellQueuePerDevice }, (_, i) => `q${i}`));
  });

  it('输出超过 1 MB → 截断并置 truncated；事件预览不超过 4 KB', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell -T big', () => ({ stdout: 'x'.repeat(LIMITS.outputBytes + 5000), stderr: 'y'.repeat(LIMITS.outputBytes + 10) }));
    const record = await rig.core.shell.run({ serial: 'S1', command: 'big' });
    expect(record.stdout).toHaveLength(LIMITS.outputBytes);
    expect(record.stderr).toHaveLength(LIMITS.outputBytes);
    expect(record.truncated).toBe(true);
    const evt = eventsOf(rig, 'command')[0]!;
    expect(evt.payload.stdoutPreview.length).toBeLessThanOrEqual(4096 + 32);
    expect(evt.payload.truncated).toBe(true);
  });

  it('设备通用错误以 reject 表达：不在列表 → DEV_SERIAL_NOT_FOUND；离线 → DEV_STATE_OFFLINE', async () => {
    const rig = makeRig({ devices: [{ serial: 'S1', state: 'offline' }] });
    await expectRejection(rig.core.shell.run({ serial: 'S1', command: 'ls' }), 'DEV_STATE_OFFLINE');
    await expectRejection(rig.core.shell.run({ serial: 'S2', command: 'ls' }), 'DEV_SERIAL_NOT_FOUND');
    expect(eventsOf(rig, 'command')).toHaveLength(0);
  });

  it('dispose：running 与排队命令统一 cancelled（PRD 3.3「宿主退出 → cancelled」）', async () => {
    const rig = makeRig();
    const running = [0, 1, 2, 3].map((i) => {
      rig.fake.on(`-s S1 shell -T long${i}`, () => ({ hang: true }));
      return rig.core.shell.run({ serial: 'S1', command: `long${i}` });
    });
    await waitFor(() => rig.fake.calls.filter((c) => c.args[4]?.startsWith('long')).length === 4);
    rig.fake.on('-s S1 shell -T never', () => ({ stdout: '' }));
    const queued = rig.core.shell.run({ serial: 'S1', command: 'never' });
    await tick();
    await rig.core.dispose();
    for (const p of running) expect((await p).status).toBe('cancelled');
    expect((await queued).status).toBe('cancelled');
    expect(rig.fake.argsOf('-s S1 shell -T never')).toBeUndefined();
  });
});

afterEach(() => {
  vi.useRealTimers();
});
