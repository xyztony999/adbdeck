import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { adbExecutableName, parseAdbVersion } from '../src';
import { makeRig } from './helpers';

describe('core.env.detect（PRD 4.1.1）', () => {
  it('手动覆盖：只探测 adbPath，成功 → source=manual、version 为版本行', async () => {
    const rig = makeRig();
    const env = await rig.core.env.detect();
    expect(env).toEqual({
      ok: true,
      path: '/fake/adb',
      version: 'Android Debug Bridge version 1.0.41',
      source: 'manual',
      error: null,
    });
    expect(rig.fake.calls[0]!.args).toEqual(['version']);
  });

  it('自动探测：候选均不存在 → ok=false + ADB_ENV_NOT_FOUND（不 reject）', async () => {
    const rig = makeRig();
    const env = await rig.core.env.detect({ adbPath: '', env: { PATH: '' } });
    expect(env).toMatchObject({ ok: false, path: null, version: null, source: null });
    expect(env.error?.code).toBe('ADB_ENV_NOT_FOUND');
    // 传 undefined 不覆盖实例的 adbPath → 仍用实例覆盖；显式空串才回到自动探测
    expect((await rig.core.env.detect({ adbPath: undefined, env: { PATH: '' } })).source).toBe('manual');
  });

  it('自动探测按 PATH 顺序取首个成功者，来源标为 path', async () => {
    const rig = makeRig();
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-env-'));
    const exe = adbExecutableName();
    writeFileSync(join(dir, exe), '');
    rig.fake.on('version', (_args, _opts, cmd) => (cmd === join(dir, exe) ? { stdout: 'Android Debug Bridge version 1.0.41\n' } : { exitCode: 1 }));
    const env = await rig.core.env.detect({ adbPath: '', env: { PATH: dir } });
    expect(env.ok).toBe(true);
    expect(env.source).toBe('path');
    expect(env.path).toBe(join(dir, exe));
  });

  it('候选存在但不可执行 / 版本无法解析 → ADB_ENV_UNUSABLE', async () => {
    const rig = makeRig();
    rig.fake.on('version', () => ({ exitCode: 0, stdout: 'something else\n' }));
    const env = await rig.core.env.detect();
    expect(env.ok).toBe(false);
    expect(env.source).toBe('manual');
    expect(env.error?.code).toBe('ADB_ENV_UNUSABLE');
    rig.fake.on('version', () => ({ exitCode: 126, stderr: 'Permission denied' }));
    expect((await rig.core.env.detect()).error?.code).toBe('ADB_ENV_UNUSABLE');
  });

  it('adb version 超过 5 s → ADB_ENV_TIMEOUT', async () => {
    const rig = makeRig();
    rig.fake.on('version', () => ({ hang: true }));
    const env = await rig.core.env.detect({ timeoutMs: 20 });
    expect(env.ok).toBe(false);
    expect(env.error?.code).toBe('ADB_ENV_TIMEOUT');
  });

  it('env 候选（ANDROID_HOME/platform-tools）存在即参与探测；目录不存在则不探测', async () => {
    const rig = makeRig();
    const home = mkdtempSync(join(tmpdir(), 'adbdeck-sdk-'));
    mkdirSync(join(home, 'platform-tools'));
    writeFileSync(join(home, 'platform-tools', adbExecutableName()), '');
    const env = await rig.core.env.detect({ adbPath: '', env: { ANDROID_HOME: home, PATH: '' } });
    expect(env.source).toBe('env');
    expect(env.path).toBe(join(home, 'platform-tools', adbExecutableName()));
    expect(env.ok).toBe(true); // fake 对任意路径的 version 都返回成功
    // 该候选不可用时：回退报告该候选 + ADB_ENV_UNUSABLE
    rig.fake.on('version', (_args, _opts, cmd) => (cmd === '/fake/adb' ? { stdout: 'Android Debug Bridge version 1.0.41\n' } : { exitCode: 1 }));
    const broken = await rig.core.env.detect({ adbPath: '', env: { ANDROID_HOME: home, PATH: '' } });
    expect(broken).toMatchObject({ ok: false, source: 'env', path: join(home, 'platform-tools', adbExecutableName()) });
    expect(broken.error?.code).toBe('ADB_ENV_UNUSABLE');
    const none = await rig.core.env.detect({ adbPath: '', env: { ANDROID_HOME: join(home, 'nope'), PATH: '' } });
    expect(none.error?.code).toBe('ADB_ENV_NOT_FOUND');
  });

  it('parseAdbVersion：取 "Android Debug Bridge version" 行', () => {
    expect(parseAdbVersion('Android Debug Bridge version 1.0.41\nVersion 35.0.2\n')).toBe('Android Debug Bridge version 1.0.41');
    expect(parseAdbVersion('Version 35.0.2\n')).toBeNull();
  });
});
