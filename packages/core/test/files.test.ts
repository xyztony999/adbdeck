import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyLsError, estimateLocalSize, parseLsLa, parseProgressLine, parseTransferSummary, transferTimeoutMs } from '../src';
import { eventsOf, expectRejection, makeRig } from './helpers';

const LS_OUTPUT = [
  'total 128',
  'drwxrwx--x 2 root sdcard 4096 2026-12-01 10:00 .',
  'drwxrwx--x 4 root sdcard 4096 2026-12-01 10:00 ..',
  '-rw-rw---- 1 root sdcard 1234 2026-12-01 10:00 notes.txt',
  'drwxrws--- 2 root sdcard 4096 2025-11-30 23:59:59 My Folder',
  'lrwxrwxrwx 1 root root 12 2026-12-01 09:00 link -> /data/local/tmp',
  '-rwxr-xr-x 1 root root 999999 2026-12-01 10:00:01 app.apk',
  'unparsable line',
].join('\r\n');

describe('files：解析器（PRD 5.2 映射）', () => {
  it('ls -la：固定列 + 名称含空格取行尾剩余部分；目录优先、按名称排序', () => {
    const entries = parseLsLa(LS_OUTPUT, '/sdcard/', 2026);
    expect(entries.map((e) => [e.name, e.isDir, e.size, e.mtime, e.path])).toEqual([
      ['My Folder', true, 4096, '2025-11-30T23:59:59', '/sdcard/My Folder'],
      ['app.apk', false, 999999, '2026-12-01T10:00:01', '/sdcard/app.apk'],
      ['link', false, 12, '2026-12-01T09:00:00', '/sdcard/link'],
      ['notes.txt', false, 1234, '2026-12-01T10:00:00', '/sdcard/notes.txt'],
    ]);
    // 旧版 toybox 日期格式（无年份 → 取当前年；含年份 → 用该年）
    const old = parseLsLa('-rw-rw---- 1 root sdcard 5 Jan 5 08:01 a.txt\ndrwxrwx--x 2 root sdcard 4096 Feb 29 2020 dir', '/', 2026);
    // 目录优先
    expect(old.map((e) => [e.name, e.mtime])).toEqual([
      ['dir', '2020-02-29T00:00:00'],
      ['a.txt', '2026-01-05T08:01:00'],
    ]);
  });

  it('错误分类 / 进度行 / 传输结尾行 / 超时估算', () => {
    expect(classifyLsError('ls: /x: No such file or directory')).toBe('not_found');
    expect(classifyLsError('ls: /d: Permission denied')).toBe('permission_denied');
    expect(classifyLsError('ls: /f: Not a directory')).toBe('not_dir');
    expect(classifyLsError('something else')).toBe('other');
    expect(parseProgressLine('[ 42%] /sdcard/a.apk')).toBe(42);
    expect(parseProgressLine('[100%] /sdcard/a.apk')).toBe(100);
    expect(parseProgressLine('1 file(s) pushed.')).toBeNull();
    expect(parseTransferSummary('1 file(s) pushed, 1234 bytes in 0.05 secs (speed: 24.68 MB/s)', 'push')).toEqual({ files: 1, bytes: 1234 });
    expect(parseTransferSummary('1 file(s) pushed. 1234 bytes in 0.050 secs.', 'push')).toEqual({ files: 1, bytes: 1234 });
    expect(parseTransferSummary('2 file(s) pulled. 99 bytes in 0.1s', 'pull')).toEqual({ files: 2, bytes: 99 });
    expect(parseTransferSummary('1 file(s) pushed. 5 bytes in 0s', 'pull')).toBeNull();
    expect(transferTimeoutMs(60_000, 1_000, 2.5 * 1024 * 1024)).toBe(63_000);
    expect(transferTimeoutMs(60_000, 1_000, 0)).toBe(60_000);
  });

  it('estimateLocalSize：文件与目录递归', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-size-'));
    writeFileSync(join(dir, 'a.bin'), Buffer.alloc(100));
    writeFileSync(join(dir, 'b.bin'), Buffer.alloc(50));
    expect(estimateLocalSize(join(dir, 'a.bin'))).toBe(100);
    expect(estimateLocalSize(dir)).toBe(150);
    expect(estimateLocalSize(join(dir, 'missing'))).toBe(0);
  });
});

describe('core.files.list（PRD 4.2.7）', () => {
  it('成功：默认 /sdcard，路径不带尾斜杠；不发事件', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell ls -la /sdcard/', () => ({ stdout: LS_OUTPUT }));
    const result = await rig.core.files.list({ serial: 'S1' });
    expect(result.path).toBe('/sdcard');
    expect(result.entries.map((e) => e.name)).toEqual(['My Folder', 'app.apk', 'link', 'notes.txt']);
    rig.fake.on('-s S1 shell ls -la /sdcard/Download/', () => ({ stdout: 'total 0\n' }));
    expect(await rig.core.files.list({ serial: 'S1', path: '/sdcard/Download/' })).toEqual({ path: '/sdcard/Download', entries: [] });
    expect(eventsOf(rig, 'file')).toHaveLength(0);
    await expectRejection(rig.core.files.list({ serial: 'S1', path: 'relative' }), 'SYS_ARG_INVALID');
  });

  it('路径不存在 / 需 root / 不是目录 → FIL_PATH_*', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell ls -la /nope/', () => ({ exitCode: 1, stderr: "ls: /nope: No such file or directory\n" }));
    await expectRejection(rig.core.files.list({ serial: 'S1', path: '/nope' }), 'FIL_PATH_NOT_FOUND');
    rig.fake.on('-s S1 shell ls -la /data/adb/', () => ({ exitCode: 1, stdout: 'ls: /data/adb: Permission denied\n' }));
    await expectRejection(rig.core.files.list({ serial: 'S1', path: '/data/adb' }), 'FIL_PATH_PERMISSION_DENIED');
    rig.fake.on('-s S1 shell ls -la /sdcard/a.txt/', () => ({ exitCode: 1, stderr: 'ls: /sdcard/a.txt: Not a directory\n' }));
    await expectRejection(rig.core.files.list({ serial: 'S1', path: '/sdcard/a.txt' }), 'FIL_PATH_NOT_DIR');
    rig.fake.on('-s S1 shell ls -la /x/', () => ({ exitCode: 2, stderr: 'weird' }));
    await expectRejection(rig.core.files.list({ serial: 'S1', path: '/x' }), 'SYS_INTERNAL_ERROR');
  });
});

describe('core.files.push / pull（PRD 4.2.8 / 4.2.9）', () => {
  function localFile(size = 2048): string {
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-push-'));
    const file = join(dir, 'payload.bin');
    writeFileSync(file, Buffer.alloc(size));
    return file;
  }

  it('push 成功：进度回调 → 终态 succeeded；bytes 取结尾行；事件 file(push)', async () => {
    const rig = makeRig();
    const local = localFile();
    rig.fake.on(`-s S1 push ${local} /sdcard/Download`, () => ({
      stdout: `[  0%] /sdcard/Download/payload.bin\n[ 50%] /sdcard/Download/payload.bin\n[100%] /sdcard/Download/payload.bin\n1 file(s) pushed, 2048 bytes in 0.050 secs.\n`,
    }));
    const progress: string[] = [];
    const t = await rig.core.files.push({ serial: 'S1', local, remoteDir: '/sdcard/Download/', onProgress: (x) => progress.push(x.status) });
    expect(t).toMatchObject({ id: expect.stringMatching(/^ft_/), serial: 'S1', direction: 'push', local, remote: '/sdcard/Download/payload.bin', bytes: 2048, status: 'succeeded', endedAt: expect.any(String), durationMs: 0, message: null });
    expect(progress[progress.length - 1]).toBe('succeeded');
    expect(progress).toContain('running');
    const evt = eventsOf(rig, 'file')[0]!;
    expect(evt.payload).toMatchObject({ transferId: t.id, direction: 'push', bytes: 2048, status: 'succeeded' });
    const call = rig.fake.calls.find((c) => c.args[2] === 'push')!;
    expect(call.opts?.timeoutMs).toBe(61_000);
  });

  it('push：本地不存在 → FIL_LOCAL_NOT_FOUND；远端失败 → FIL_PUSH_FAILED（details.transfer 终态 failed）', async () => {
    const rig = makeRig();
    await expectRejection(rig.core.files.push({ serial: 'S1', local: join(tmpdir(), 'missing.bin'), remoteDir: '/sdcard' }), 'FIL_LOCAL_NOT_FOUND');
    const local = localFile();
    rig.fake.on(`-s S1 push ${local} /sdcard/Nope`, () => ({ exitCode: 1, stderr: `adb: error: failed to copy '${local}': No such file or directory\n` }));
    const err = await expectRejection(rig.core.files.push({ serial: 'S1', local, remoteDir: '/sdcard/Nope' }), 'FIL_PUSH_FAILED');
    expect((err.details?.transfer as { status: string }).status).toBe('failed');
    expect(eventsOf(rig, 'file')[0]!.payload).toMatchObject({ status: 'failed', message: expect.stringContaining('No such file') });
    await expectRejection(rig.core.files.push({ serial: 'S1', local, remoteDir: 'relative' }), 'SYS_ARG_INVALID');
  });

  it('push 超时 → FIL_TRANSFER_TIMEOUT；取消 → FIL_TRANSFER_CANCELLED', async () => {
    const rig = makeRig({ timeouts: { transfer: 15, transferPerMb: 0 } });
    const local = localFile();
    rig.fake.on(`-s S1 push ${local} /sdcard`, () => ({ hang: true }));
    const timeoutErr = await expectRejection(rig.core.files.push({ serial: 'S1', local, remoteDir: '/sdcard' }), 'FIL_TRANSFER_TIMEOUT');
    expect(timeoutErr.details?.timeoutMs).toBe(15);
    const ac = new AbortController();
    const pending = rig.core.files.push({ serial: 'S1', local, remoteDir: '/sdcard', signal: ac.signal });
    ac.abort();
    const cancelErr = await expectRejection(pending, 'FIL_TRANSFER_CANCELLED');
    expect((cancelErr.details?.transfer as { message: string }).message).toContain('取消');
    expect(eventsOf(rig, 'file').map((e) => e.payload.message)).toMatchObject([expect.stringContaining('超时'), expect.stringContaining('取消')]);
  });

  it('pull 成功 / 本地目录不可写 / 远端不存在 / 权限不足', async () => {
    const rig = makeRig();
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-pull-'));
    rig.fake.on(`-s S1 pull /sdcard/DCIM/photo.jpg ${dir}`, () => ({ stdout: '[100%] /sdcard/DCIM/photo.jpg\n1 file(s) pulled. 4096 bytes in 0.010 secs.\n' }));
    const t = await rig.core.files.pull({ serial: 'S1', remote: '/sdcard/DCIM/photo.jpg', localDir: dir });
    expect(t).toMatchObject({ direction: 'pull', local: join(dir, 'photo.jpg'), remote: '/sdcard/DCIM/photo.jpg', bytes: 4096, status: 'succeeded' });
    await expectRejection(rig.core.files.pull({ serial: 'S1', remote: '/sdcard/x', localDir: join(dir, 'missing') }), 'FIL_LOCAL_UNWRITABLE');
    await expectRejection(rig.core.files.pull({ serial: 'S1', remote: '/sdcard/x', localDir: 'relative' }), 'FIL_LOCAL_UNWRITABLE');
    rig.fake.on(`-s S1 pull /sdcard/missing.jpg ${dir}`, () => ({ exitCode: 1, stderr: "adb: error: failed to stat remote object '/sdcard/missing.jpg': No such file or directory\n" }));
    await expectRejection(rig.core.files.pull({ serial: 'S1', remote: '/sdcard/missing.jpg', localDir: dir }), 'FIL_PATH_NOT_FOUND');
    rig.fake.on(`-s S1 pull /data/adb/keys ${dir}`, () => ({ exitCode: 1, stderr: "adb: error: failed to stat remote object '/data/adb/keys': Permission denied\n" }));
    await expectRejection(rig.core.files.pull({ serial: 'S1', remote: '/data/adb/keys', localDir: dir }), 'FIL_PATH_PERMISSION_DENIED');
    rig.fake.on(`-s S1 pull /sdcard/broken.jpg ${dir}`, () => ({ exitCode: 1, stderr: 'error: closed' }));
    await expectRejection(rig.core.files.pull({ serial: 'S1', remote: '/sdcard/broken.jpg', localDir: dir }), 'FIL_PULL_FAILED');
  });
});
