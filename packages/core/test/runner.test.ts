import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS, createSpawnRunner, FakeRunner, formatDevicesOutput, RunnerError, SpawnRunner } from '../src';
import { spawnFailureToCore } from '../src/context';

// B3 执行器：默认 spawn 实现以 node 自身（process.execPath）作为被测进程——不触碰 adb / 真机（MC-03）。
const NODE = process.execPath;

describe('SpawnRunner.run（一次性命令）', () => {
  const runner = new SpawnRunner();

  it('文本输出按 UTF-8 收集并归一 CRLF', async () => {
    const r = await runner.run(NODE, ['-e', "process.stdout.write('a\\r\\nb\\n'); process.stderr.write('e\\r\\n')"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toBe('a\nb\n');
    expect(r.stderr).toBe('e\n');
    expect(r.stdoutBytes).toBeNull();
    expect(r.timedOut).toBe(false);
    expect(r.cancelled).toBe(false);
    expect(r.truncated).toBe(false);
    expect(r.argv[0]).toBe(NODE);
  });

  it('stdin 写入后子进程可读到（配对码传递路径）', async () => {
    const r = await runner.run(NODE, ['-e', "process.stdin.once('data', d => process.stdout.write('got:' + d.toString().trim()))"], { stdin: '123456\n' });
    expect(r.stdout).toBe('got:123456');
  });

  it('超时：kill 后以 timedOut 表达，exitCode=null', async () => {
    const r = await runner.run(NODE, ['-e', 'setTimeout(() => {}, 5000)'], { timeoutMs: 100 });
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBeNull();
    expect(r.cancelled).toBe(false);
  });

  it('取消：signal 触发后以 cancelled 表达', async () => {
    const ac = new AbortController();
    const p = runner.run(NODE, ['-e', 'setTimeout(() => {}, 5000)'], { signal: ac.signal });
    setTimeout(() => ac.abort(), 50);
    const r = await p;
    expect(r.cancelled).toBe(true);
    expect(r.exitCode).toBeNull();
  });

  it('已触发的 signal：不启动进程直接返回 cancelled', async () => {
    const ac = new AbortController();
    ac.abort();
    const r = await runner.run(NODE, ['-e', "process.stdout.write('should not run')"], { signal: ac.signal });
    expect(r.cancelled).toBe(true);
    expect(r.stdout).toBe('');
  });

  it('二进制模式：以字节收集，不按文本处理', async () => {
    const r = await runner.run(NODE, ['-e', "process.stdout.write(Buffer.from([0x89,0x50,0x4e,0x47,0xff,0x00,0x0d,0x0a]))"], { binary: true });
    expect(r.stdoutBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(r.stdoutBytes!)).toEqual([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0x0d, 0x0a]);
    expect(r.stdout).toBe('');
  });

  it('输出超过上限：截断并置 truncated，但仍持续读取至进程结束', async () => {
    const r = await runner.run(NODE, ['-e', "process.stdout.write('x'.repeat(100000))"], { maxOutputBytes: 1000 });
    expect(r.truncated).toBe(true);
    expect(r.stdout.length).toBeLessThanOrEqual(1000);
    expect(r.exitCode).toBe(0);
  });

  it('二进制输出：默认 1 MB 上限会截断 3 MB 的输出；按截图专用上限收集才完整（真机截图 2.66 MB）', async () => {
    const threeMb = "process.stdout.write(Buffer.alloc(3 * 1024 * 1024, 0x61))";
    const capped = await runner.run(NODE, ['-e', threeMb], { binary: true });
    expect(capped.truncated).toBe(true);
    expect(capped.stdoutBytes!.length).toBe(1024 * 1024);
    const full = await runner.run(NODE, ['-e', threeMb], { binary: true, maxOutputBytes: LIMITS.screenshotBytes });
    expect(full.truncated).toBe(false);
    expect(full.stdoutBytes!.length).toBe(3 * 1024 * 1024);
    expect(full.stdoutBytes![3 * 1024 * 1024 - 1]).toBe(0x61);
  });

  it('流式回调拿到增量输出', async () => {
    const chunks: string[] = [];
    await runner.run(NODE, ['-e', "process.stdout.write('1\\n'); setTimeout(() => process.stdout.write('2\\n'), 20)"], {
      onStdout: (t) => chunks.push(t),
    });
    expect(chunks.join('')).toBe('1\n2\n');
  });

  it('可执行文件不存在：reject RunnerError(SPAWN_FAILED, ENOENT) → ADB_ENV_NOT_FOUND', async () => {
    const missing = resolve(mkdtempSync(resolve(tmpdir(), 'adbdeck-runner-')), 'no-such-adb');
    await expect(runner.run(missing, ['version'])).rejects.toMatchObject({ name: 'RunnerError', kind: 'SPAWN_FAILED', causeCode: 'ENOENT' });
    const err = new RunnerError('SPAWN_FAILED', 'x', 'ENOENT');
    expect(spawnFailureToCore(err).code).toBe('ADB_ENV_NOT_FOUND');
    expect(spawnFailureToCore(new RunnerError('SPAWN_FAILED', 'x', 'EACCES')).code).toBe('ADB_ENV_UNUSABLE');
  });

  it('非零退出码原样返回', async () => {
    const r = await runner.run(NODE, ['-e', "process.stderr.write('boom'); process.exit(3)"]);
    expect(r.exitCode).toBe(3);
    expect(r.stderr).toBe('boom');
  });
});

describe('SpawnRunner.spawn（长驻进程）', () => {
  const runner = createSpawnRunner();

  it('逐行回调 stdout / stderr，kill 后 exited 落定', async () => {
    const lines: string[] = [];
    const errs: string[] = [];
    const p = runner.spawn({
      cmd: NODE,
      args: ['-e', "console.log('a'); console.log('b'); console.error('e'); setInterval(() => {}, 1000)"],
      onStdoutLine: (l) => lines.push(l),
      onStderrLine: (l) => errs.push(l),
    });
    await p.started;
    expect(typeof p.pid).toBe('number');
    await new Promise<void>((resolveWait) => {
      const check = (): void => {
        if (lines.length >= 2) resolveWait();
        else setTimeout(check, 5);
      };
      check();
    });
    expect(lines).toEqual(['a', 'b']);
    expect(errs).toEqual(['e']);
    const info = await p.kill();
    expect(info).toBeDefined();
    expect(await p.exited).toEqual(info);
  });

  it('进程自然退出：exited 携带退出码', async () => {
    const p = runner.spawn({ cmd: NODE, args: ['-e', "console.log('x'); process.exit(7)"], onStdoutLine: () => undefined });
    await p.started;
    expect(await p.exited).toMatchObject({ exitCode: 7 });
  });

  it('启动失败：started reject，exited 落定为 null', async () => {
    const p = runner.spawn({ cmd: resolve(tmpdir(), 'definitely-missing-adb-binary'), args: [], onStdoutLine: () => undefined });
    await expect(p.started).rejects.toMatchObject({ kind: 'SPAWN_FAILED', causeCode: 'ENOENT' });
    expect(await p.exited).toEqual({ exitCode: null, signal: null });
  });
});

describe('FakeRunner（测试替身）', () => {
  it('按 argv 脚本化返回并记录调用', async () => {
    const fake = new FakeRunner();
    fake.setDevices([{ serial: 'S1', model: 'M' }]);
    const r = await fake.run('/fake/adb', ['devices', '-l']);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('S1 device');
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.argv).toEqual(['/fake/adb', 'devices', '-l']);
    expect(formatDevicesOutput([{ serial: 'A' }, { serial: 'B', state: 'offline', product: 'p' }])).toContain('B offline product:p');
  });

  it('模拟超时 / 取消 / 启动失败 / 二进制输出', async () => {
    const fake = new FakeRunner();
    fake
      .on('hang', () => ({ hang: true }))
      .on('bin', () => ({ stdout: new Uint8Array([1, 2, 3]) }))
      .on('enoent', () => ({ spawnError: 'ENOENT' }));
    const timedOut = await fake.run('/fake/adb', ['hang'], { timeoutMs: 20 });
    expect(timedOut.timedOut).toBe(true);
    const ac = new AbortController();
    const hanging = fake.run('/fake/adb', ['hang'], { signal: ac.signal });
    ac.abort();
    expect((await hanging).cancelled).toBe(true);
    const bin = await fake.run('/fake/adb', ['bin']);
    expect(Array.from(bin.stdoutBytes!)).toEqual([1, 2, 3]);
    await expect(fake.run('/fake/adb', ['enoent'])).rejects.toMatchObject({ kind: 'SPAWN_FAILED', causeCode: 'ENOENT' });
  });

  it('长驻进程可由测试驱动', async () => {
    const fake = new FakeRunner();
    const lines: string[] = [];
    const p = fake.spawn({ cmd: '/fake/adb', args: ['track-devices'], onStdoutLine: (l) => lines.push(l) });
    await p.started;
    p.emitLine('a');
    p.emitLine('b');
    expect(lines).toEqual(['a', 'b']);
    await p.kill();
    expect(p.killed).toBe(true);
    expect(await p.exited).toEqual({ exitCode: null, signal: 'SIGTERM' });
    expect(fake.processes).toHaveLength(1);
  });

  it('参数数组原样传递：不经 shell', async () => {
    const fake = new FakeRunner();
    await fake.run('/fake/adb', ['shell', 'echo "a b"']);
    expect(fake.calls[0]!.args).toEqual(['shell', 'echo "a b"']);
  });
});
