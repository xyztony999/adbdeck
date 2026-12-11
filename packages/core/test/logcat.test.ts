import { describe, expect, it } from 'vitest';
import type { FakeLongProcess, LogcatLine, LogcatSession } from '../src';
import { buildLogcatArgs, lineMatches, parseLogcatLine, validateLogcatArgs } from '../src';
import { expectRejection, makeRig, waitFor } from './helpers';

const line = (i: number, level = 'I'): string => `01-02 10:00:${String(Math.floor(i / 1000) % 60).padStart(2, '0')}.${String(i % 1000).padStart(3, '0')} ${level}/Tag${i % 2}( ${1000 + (i % 3)}): message ${i}`;

function rigForLogcat() {
  return makeRig({ timeouts: { logcatStartSettle: 10 } });
}

/** 「进程立即退出」场景：启动判定由退出事件结束，静默窗口给足，不与测试轮询比快慢（Windows 时钟节拍约 15.6 ms，会推迟轮询） */
function rigForLogcatExit() {
  return makeRig({ timeouts: { logcatStartSettle: 10_000 } });
}

type Handle = Awaited<ReturnType<ReturnType<typeof makeRig>['core']['logcat']['start']>>;

async function started(rig: ReturnType<typeof makeRig>): Promise<{ handle: Handle; proc: FakeLongProcess }> {
  let handle!: Handle;
  const startedPromise = rig.core.logcat.start({ serial: 'S1', onLines: () => undefined }).then((h) => (handle = h));
  await waitFor(() => rig.fake.processes.some((p) => p.args.includes('logcat')));
  const proc = rig.fake.processes.find((p) => p.args.includes('logcat'))!;
  proc.emitLine(line(0));
  await startedPromise;
  return { handle, proc };
}

describe('logcat：解析与参数（PRD 5.2 / 4.2.13）', () => {
  it('parseLogcatLine：`MM-DD HH:MM:SS.mmm L/Tag( PID): message`（-v time 格式，契约 API-7），年份取本机当前年', () => {
    expect(parseLogcatLine('01-02 10:00:00.123 E/ActivityManager( 4567): something happened', 2026)).toEqual({
      time: '2026-01-02T10:00:00.123',
      pid: 4567,
      level: 'E',
      tag: 'ActivityManager',
      message: 'something happened',
    });
    expect(parseLogcatLine('12-09 22:53:11.961 W/DevicePolicyManager( 2000): Unknown user type: UserInfo{999}', 2026)).toEqual({
      time: '2026-12-09T22:53:11.961',
      pid: 2000,
      level: 'W',
      tag: 'DevicePolicyManager',
      message: 'Unknown user type: UserInfo{999}',
    });
    expect(parseLogcatLine('garbage', 2026)).toBeNull();
    expect(parseLogcatLine('--------- beginning of main', 2026)).toBeNull();
    expect(parseLogcatLine('01-02 10:00:00.123 4567 E ActivityManager: threadtime 形态不匹配 -v time 解析', 2026)).toBeNull();
  });

  it('buildLogcatArgs：tag / level / pid 交给 logcat；有界读取追加 -t', () => {
    expect(buildLogcatArgs({})).toEqual(['-v', 'time']);
    expect(buildLogcatArgs({ pid: 42, tags: ['Foo', 'Bar:D'], levelMin: 'W' })).toEqual(['-v', 'time', '--pid=42', 'Foo', 'Bar:D', '*:W']);
    expect(buildLogcatArgs({ keyword: 'x' }, 200)).toEqual(['-v', 'time', '-t', '200']);
  });

  it('lineMatches：levelMin 与 keyword 在核心内匹配', () => {
    const l = parseLogcatLine('01-02 10:00:00.123 W/Tag( 1): hello world', 2026)!;
    expect(lineMatches(l, { levelMin: 'W' })).toBe(true);
    expect(lineMatches(l, { levelMin: 'E' })).toBe(false);
    expect(lineMatches(l, { keyword: 'world' })).toBe(true);
    expect(lineMatches(l, { keyword: 'nope' })).toBe(false);
    expect(lineMatches(l, { keyword: '' })).toBe(true);
  });

  it('validateLogcatArgs：maxLines > 1000 / durationMs > 5000 / 级别非法 → LOG_ARG_INVALID', () => {
    expect(validateLogcatArgs(undefined, 200, 2000)).toEqual({});
    expect(validateLogcatArgs({ levelMin: 'V', tags: ['A'], pid: 1, keyword: 'k' }, 1, 100)).toEqual({ levelMin: 'V', tags: ['A'], pid: 1, keyword: 'k' });
    for (const [filters, maxLines, durationMs] of [
      [{ levelMin: 'X' }, 200, 2000],
      [{ pid: 0 }, 200, 2000],
      [{ tags: [''] }, 200, 2000],
      [{}, 1001, 2000],
      [{}, 0, 2000],
      [{}, 200, 5001],
    ] as const) {
      expect(() => validateLogcatArgs(filters as never, maxLines, durationMs)).toThrowError(/LOG_ARG_INVALID|须为|非法/);
    }
  });
});

describe('core.logcat.start（实时日志，PRD 4.2.12 / 7.2）', () => {
  it('启动：argv、会话记录、批量投递（每 50 行或 100 ms）', async () => {
    const rig = rigForLogcat();
    const batches: Array<{ lines: LogcatLine[]; dropped: number }> = [];
    let ended: LogcatSession | undefined;
    const startPromise = rig.core.logcat.start({
      serial: 'S1',
      filters: { tags: ['Cat'] },
      onLines: (lines, dropped) => batches.push({ lines, dropped }),
      onEnded: (s) => (ended = s),
    });
    await waitFor(() => rig.fake.processes.some((p) => p.args.includes('logcat')));
    const proc = rig.fake.processes[0]!;
    expect(proc.args).toEqual(['-s', 'S1', 'logcat', '-v', 'time', 'Cat']);
    for (let i = 0; i < 60; i += 1) proc.emitLine(line(i));
    proc.emitLine('not a logcat line');
    const handle = await startPromise;
    expect(handle.session).toMatchObject({ id: expect.stringMatching(/^log_/), serial: 'S1', filters: { tags: ['Cat'] }, startedAt: expect.any(String), endedAt: null, endReason: null, droppedLines: 0 });
    expect(batches[0]!.lines).toHaveLength(50);
    await waitFor(() => batches.length === 2);
    expect(batches[1]!.lines).toHaveLength(10);
    expect(batches[1]!.lines[0]!.message).toBe('message 50');
    expect(batches[0]!.lines[0]).toMatchObject({ pid: 1000, level: 'I', tag: 'Tag0', time: expect.stringMatching(/^\d{4}-01-02T10:00:00\.000$/) });
    // stop → endReason=stopped，onEnded 收到终态
    const session = await handle.stop();
    expect(session).toMatchObject({ endedAt: expect.any(String), endReason: 'stopped' });
    expect(handle.session.endReason).toBe('stopped');
    expect(ended).toEqual(session);
    expect(proc.killed).toBe(true);
  });

  it('每设备 1 个活跃会话：新会话替换旧会话（endReason=replaced）', async () => {
    const rig = rigForLogcat();
    const ended: string[] = [];
    let first!: Handle;
    const firstPromise = rig.core.logcat.start({ serial: 'S1', onLines: () => undefined, onEnded: (s) => ended.push(s.endReason!) }).then((h) => (first = h));
    await waitFor(() => rig.fake.processes.length === 1);
    const proc = rig.fake.processes[0]!;
    proc.emitLine(line(0));
    await firstPromise;
    let second!: Handle;
    const p = rig.core.logcat.start({ serial: 'S1', onLines: () => undefined, onEnded: (s) => ended.push(s.endReason!) }).then((h) => (second = h));
    await waitFor(() => rig.fake.processes.length === 2);
    const proc2 = rig.fake.processes[1]!;
    proc2.emitLine(line(1));
    await p;
    expect(proc.killed).toBe(true);
    expect(first.session.endReason).toBe('replaced');
    expect(ended).toEqual(['replaced']);
    expect(second.session.id).not.toBe(first.session.id);
    await second.stop();
    expect(second.session.endReason).toBe('stopped');
  });

  it('updateFilters：重建 logcat 参数并重启进程，会话 id 不变（IPC-9）', async () => {
    const rig = rigForLogcat();
    const { handle, proc } = await started(rig);
    const id = handle.session.id;
    const p = handle.updateFilters({ levelMin: 'E', pid: 77 });
    await waitFor(() => rig.fake.processes.length === 2);
    rig.fake.processes[1]!.emitLine(line(2, 'E'));
    const session = await p;
    expect(session.id).toBe(id);
    expect(session.filters).toEqual({ levelMin: 'E', pid: 77 });
    expect(rig.fake.processes[1]!.args).toEqual(['-s', 'S1', 'logcat', '-v', 'time', '--pid=77', '*:E']);
    expect(proc.killed).toBe(true);
    await expectRejection(handle.updateFilters({ levelMin: 'X' } as never), 'LOG_ARG_INVALID');
    await handle.stop();
    await expectRejection(handle.updateFilters({}), 'SYS_ARG_INVALID');
  });

  it('环形缓冲溢出：丢最旧并累计 droppedLines', async () => {
    const rig = rigForLogcat();
    const { handle, proc } = await started(rig);
    // started() 已推入 1 行；再推 5000 行 → 缓冲 5001 行 → 丢最旧 1 行
    for (let i = 1; i <= 5000; i += 1) proc.emitLine(line(i));
    expect(handle.session.droppedLines).toBe(1);
    proc.emitLine(line(9999));
    expect(handle.session.droppedLines).toBe(2);
    await handle.stop();
  });

  it('启动失败：adb 不存在 → ADB_ENV_NOT_FOUND；进程立即退出 → LOG_START_FAILED / DEV_STATE_OFFLINE', async () => {
    const rig = rigForLogcat();
    rig.fake.failNextSpawn = 'ENOENT';
    await expectRejection(rig.core.logcat.start({ serial: 'S1', onLines: () => undefined }), 'ADB_ENV_NOT_FOUND');

    const rig2 = rigForLogcatExit();
    const p2 = rig2.core.logcat.start({ serial: 'S1', onLines: () => undefined });
    await waitFor(() => rig2.fake.processes.length === 1);
    rig2.fake.processes[0]!.emitStderr('error: device offline');
    rig2.fake.processes[0]!.end(1);
    await expectRejection(p2, 'DEV_STATE_OFFLINE');

    const rig3 = rigForLogcatExit();
    const p3 = rig3.core.logcat.start({ serial: 'S1', onLines: () => undefined });
    await waitFor(() => rig3.fake.processes.length === 1);
    rig3.fake.processes[0]!.end(1);
    const err = await expectRejection(p3, 'LOG_START_FAILED');
    expect(err.message).toContain('退出码 1');

    await expectRejection(rigForLogcat().core.logcat.start({ serial: 'S9', onLines: () => undefined }), 'DEV_SERIAL_NOT_FOUND');
  });

  it('运行中进程异常退出 → 会话 endReason=error（设备自行断开等）', async () => {
    const rig = rigForLogcat();
    let ended: LogcatSession | undefined;
    const startPromise = rig.core.logcat.start({ serial: 'S1', onLines: () => undefined, onEnded: (s) => (ended = s) });
    await waitFor(() => rig.fake.processes.length === 1);
    const proc = rig.fake.processes[0]!;
    proc.emitLine(line(3));
    const handle = await startPromise;
    proc.end(1);
    await waitFor(() => ended !== undefined);
    expect(ended!.endReason).toBe('error');
    expect(handle.session.endReason).toBe('error');
  });
});

describe('core.logcat.read（代理有界读取，PRD 7.2）', () => {
  it('到达 maxLines 即停止：返回最新 N 行，truncated=true，会话 endReason=stopped', async () => {
    const rig = rigForLogcat();
    const p = rig.core.logcat.read({ serial: 'S1', maxLines: 5, durationMs: 2000 });
    await waitFor(() => rig.fake.processes.length === 1);
    const proc = rig.fake.processes[0]!;
    expect(proc.args).toEqual(['-s', 'S1', 'logcat', '-v', 'time', '-t', '5']);
    for (let i = 0; i < 20; i += 1) proc.emitLine(line(i));
    const result = await p;
    expect(result.lines).toHaveLength(5);
    expect(result.truncated).toBe(true);
    expect(result.lines.map((l) => l.message)).toEqual(['message 0', 'message 1', 'message 2', 'message 3', 'message 4']);
    expect(result.session).toMatchObject({ id: expect.stringMatching(/^log_/), filters: {}, endReason: 'stopped', endedAt: expect.any(String) });
    expect(proc.killed).toBe(true);
  });

  it('日志不足时等到 durationMs 后返回，truncated=false；核心内 keyword 过滤', async () => {
    const rig = rigForLogcat();
    const p = rig.core.logcat.read({ serial: 'S1', durationMs: 120, filters: { keyword: 'needle' } });
    await waitFor(() => rig.fake.processes.length === 1);
    const proc = rig.fake.processes[0]!;
    proc.emitLine('01-02 10:00:00.000 I/Tag( 1): haystack needle here');
    proc.emitLine('01-02 10:00:00.001 I/Tag( 1): nothing here');
    const result = await p;
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]!.message).toBe('haystack needle here');
    expect(result.truncated).toBe(false);
    expect(result.session.filters).toEqual({ keyword: 'needle' });
    expect(proc.killed).toBe(true);
  });

  it('参数非法 → LOG_ARG_INVALID，不启动进程', async () => {
    const rig = rigForLogcat();
    await expectRejection(rig.core.logcat.read({ serial: 'S1', maxLines: 1001 }), 'LOG_ARG_INVALID');
    await expectRejection(rig.core.logcat.read({ serial: 'S1', durationMs: 5001 }), 'LOG_ARG_INVALID');
    await expectRejection(rig.core.logcat.read({ serial: 'S1', filters: { levelMin: 'Z' } as never }), 'LOG_ARG_INVALID');
    expect(rig.fake.processes).toHaveLength(0);
  });
});
