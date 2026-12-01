import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyStartOutput,
  expandComponent,
  parseDumpsysPackage,
  parseInstallOutcome,
  parsePackageList,
  parseResolveActivity,
} from '../src';
import { eventsOf, expectRejection, makeRig } from './helpers';

const DUMPSYS = [
  'Activity Resolver Table:',
  '  Non-Data Actions:',
  'Packages:',
  '  Package [com.example.app] (abc123):',
  '    appId=10234',
  '    versionCode=42 minSdk=21 targetSdk=33',
  '    versionName=1.2.3',
  '    enabled=0',
  '    User 0: installed=true hidden=false stopped=true notLaunched=false',
].join('\n');

function rigWithApps() {
  const rig = makeRig();
  rig.fake
    .on('-s S1 shell pm list packages -3', () => ({ stdout: 'package:com.zed.app\npackage:com.example.app\npackage:com.alpha.app\n' }))
    .on('-s S1 shell pm list packages', () => ({ stdout: 'package:com.zed.app\npackage:com.example.app\npackage:com.alpha.app\npackage:com.android.systemui\n' }))
    .on('-s S1 shell pm list packages -s', () => ({ stdout: 'package:com.android.systemui\n' }))
    .on('-s S1 shell dumpsys package com.example.app', () => ({ stdout: DUMPSYS }))
    .on('-s S1 shell dumpsys package com.zed.app', () => ({ stdout: 'versionCode=7\nversionName=\n enabled=2\n' }))
    .on('-s S1 shell dumpsys package com.alpha.app', () => ({ stdout: 'nothing useful\n' }))
    .on('-s S1 shell dumpsys package com.android.systemui', () => ({ stdout: 'versionCode=1234\nversionName=14\nenabled=1\n' }));
  return rig;
}

describe('apps：解析器（PRD 5.2 映射）', () => {
  it('pm list packages / dumpsys package', () => {
    expect(parsePackageList('package:a.b.c\r\npackage:d.e\r\njunk\n')).toEqual(['a.b.c', 'd.e']);
    expect(parseDumpsysPackage(DUMPSYS)).toEqual({ versionName: '1.2.3', versionCode: 42, enabled: true });
    expect(parseDumpsysPackage('versionCode=7\nversionName=\n enabled=2\n')).toEqual({ versionName: null, versionCode: 7, enabled: false });
    expect(parseDumpsysPackage('')).toEqual({ versionName: null, versionCode: null, enabled: true });
  });

  it('install / uninstall 输出与 am start 分类', () => {
    expect(parseInstallOutcome('Performing Streamed Install\nSuccess\n')).toEqual({ ok: true });
    expect(parseInstallOutcome('Performing Push Install\n/sdcard/x.apk: 1 file pushed.\nFailure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.x signatures do not match previously installed version; ignoring!]\n')).toEqual({
      ok: false,
      reason: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.x signatures do not match previously installed version; ignoring!',
    });
    expect(parseInstallOutcome('Failure [not installed for 0]')).toEqual({ ok: false, reason: 'not installed for 0' });
    expect(parseInstallOutcome('??')).toEqual({ ok: false, reason: 'UNKNOWN' });
    expect(parseResolveActivity('priority=0 preferredOrder=0\n  com.example.app/.MainActivity\n')).toBe('com.example.app/.MainActivity');
    expect(parseResolveActivity('No activity found\n')).toBeNull();
    expect(parseResolveActivity('')).toBeNull();
    expect(expandComponent('com.x', '.Main')).toBe('com.x/.Main');
    expect(expandComponent('com.x', 'com.x/.Main')).toBe('com.x/.Main');
    expect(expandComponent('com.x', 'Other')).toBe('com.x/Other');
    expect(expandComponent('com.x', 'bad component')).toBeNull();
    expect(expandComponent('com.x', 'a;b')).toBeNull();
    expect(classifyStartOutput('Starting: Intent { cmp=com.x/.Main }\n', 0)).toEqual({ ok: true });
    expect(classifyStartOutput('Error: Activity class {com.x/.Nope} does not exist.\n', 0)).toEqual({ ok: false, code: 'APP_START_NOT_FOUND' });
    expect(classifyStartOutput('Error type 3\nError: Activity class {com.x/.Nope} does not exist.\n', 1)).toEqual({ ok: false, code: 'APP_START_NOT_FOUND' });
    expect(classifyStartOutput('java.lang.SecurityException: Permission Denial\n', 1)).toEqual({ ok: false, code: 'APP_START_FAILED' });
  });
});

describe('core.apps.list（PRD 4.2.4）', () => {
  it('第三方应用：并发 4 解析版本信息；name 取包名；按包名排序；不发事件', async () => {
    const rig = rigWithApps();
    const result = await rig.core.apps.list({ serial: 'S1' });
    expect(result.partial).toBe(true); // com.alpha.app 无版本字段
    expect(result.items.map((i) => i.package)).toEqual(['com.alpha.app', 'com.example.app', 'com.zed.app']);
    expect(result.items[1]).toEqual({ package: 'com.example.app', name: 'com.example.app', versionName: '1.2.3', versionCode: 42, enabled: true, system: false });
    expect(result.items[2]).toEqual({ package: 'com.zed.app', name: 'com.zed.app', versionName: null, versionCode: 7, enabled: false, system: false });
    expect(result.items[0]).toMatchObject({ versionCode: null, versionName: null, system: false });
    expect(rig.fake.argsOf('-s S1 shell pm list packages -3')).toHaveLength(1);
    expect(rig.fake.argsOf('-s S1 shell pm list packages -s')).toHaveLength(1);
    expect(eventsOf(rig, 'app')).toHaveLength(0);
  });

  it('scope=all 含系统应用；keyword 过滤包名子串', async () => {
    const rig = rigWithApps();
    const all = await rig.core.apps.list({ serial: 'S1', scope: 'all', keyword: 'system' });
    expect(all.items.map((i) => i.package)).toEqual(['com.android.systemui']);
    expect(all.items[0]).toMatchObject({ system: true, versionName: '14', enabled: true });
    expect(all.partial).toBe(false);
    expect(rig.fake.argsOf('-s S1 shell pm list packages')).toHaveLength(1);
    await expectRejection(rig.core.apps.list({ serial: 'S1', scope: 'bogus' as never }), 'SYS_ARG_INVALID');
  });

  it('pm list packages 超过 20 s（一条都未解析）→ APP_LIST_TIMEOUT；非零退出 → SYS_INTERNAL_ERROR', async () => {
    const rig = makeRig({ timeouts: { appList: 15 } });
    rig.fake.on('-s S1 shell pm list packages -3', () => ({ hang: true }));
    await expectRejection(rig.core.apps.list({ serial: 'S1' }), 'APP_LIST_TIMEOUT');
    const rig2 = makeRig();
    rig2.fake.on('-s S1 shell pm list packages -3', () => ({ exitCode: 1, stderr: 'error: device offline' }));
    await expectRejection(rig2.core.apps.list({ serial: 'S1' }), 'SYS_INTERNAL_ERROR');
  });
});

describe('core.apps.install / uninstall（PRD 4.2.5）', () => {
  function apkFile(): string {
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-apk-'));
    const file = join(dir, 'app-release.apk');
    writeFileSync(file, 'PK\u0003\u0004');
    return file;
  }

  it('install 成功：默认 -r；事件 app(install, ok=true)', async () => {
    const rig = makeRig();
    const apk = apkFile();
    rig.fake.on(`-s S1 install -r ${apk}`, () => ({ stdout: 'Performing Streamed Install\nSuccess\n' }));
    const result = await rig.core.apps.install({ serial: 'S1', apk });
    expect(result).toMatchObject({ ok: true, action: 'install', package: 'app-release.apk', durationMs: 0 });
    expect(eventsOf(rig, 'app')[0]!.payload).toMatchObject({ action: 'install', package: 'app-release.apk', ok: true, serial: 'S1' });
    rig.fake.on(`-s S1 install ${apk}`, () => ({ stdout: 'Success\n' }));
    await rig.core.apps.install({ serial: 'S1', apk, replace: false });
    expect(rig.fake.argsOf(`-s S1 install ${apk}`)).toHaveLength(1);
  });

  it('本地 APK 不存在 / 非 .apk / 相对路径 → APP_INSTALL_LOCAL_NOT_FOUND', async () => {
    const rig = makeRig();
    const apk = apkFile();
    await expectRejection(rig.core.apps.install({ serial: 'S1', apk: join(tmpdir(), 'missing.apk') }), 'APP_INSTALL_LOCAL_NOT_FOUND');
    await expectRejection(rig.core.apps.install({ serial: 'S1', apk: apk.replace(/\.apk$/, '.zip') }), 'APP_INSTALL_LOCAL_NOT_FOUND');
    await expectRejection(rig.core.apps.install({ serial: 'S1', apk: 'relative.apk' }), 'APP_INSTALL_LOCAL_NOT_FOUND');
    expect(rig.fake.calls.some((c) => c.args[0] === 'install')).toBe(false);
  });

  it('安装失败 → APP_INSTALL_FAILED（details.reason 为 INSTALL_FAILED_*），事件 ok=false', async () => {
    const rig = makeRig();
    const apk = apkFile();
    rig.fake.on(`-s S1 install -r ${apk}`, () => ({
      stdout: 'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.x signatures do not match previously installed version; ignoring!]\n',
    }));
    const err = await expectRejection(rig.core.apps.install({ serial: 'S1', apk }), 'APP_INSTALL_FAILED');
    expect(err.details?.reason).toContain('INSTALL_FAILED_UPDATE_INCOMPATIBLE');
    expect(eventsOf(rig, 'app')[0]!.payload.ok).toBe(false);
  });

  it('安装超过 120 s → APP_INSTALL_TIMEOUT', async () => {
    const rig = makeRig({ timeouts: { install: 15 } });
    const apk = apkFile();
    rig.fake.on(`-s S1 install -r ${apk}`, () => ({ hang: true }));
    await expectRejection(rig.core.apps.install({ serial: 'S1', apk }), 'APP_INSTALL_TIMEOUT');
  });

  it('uninstall 成功 / 失败', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 uninstall com.example.app', () => ({ stdout: 'Success\n' }));
    expect(await rig.core.apps.uninstall({ serial: 'S1', pkg: 'com.example.app' })).toMatchObject({ ok: true, action: 'uninstall', package: 'com.example.app' });
    rig.fake.on('-s S1 uninstall com.example.app', () => ({ stdout: 'Failure [DELETE_FAILED_INTERNAL_ERROR]\n' }));
    const err = await expectRejection(rig.core.apps.uninstall({ serial: 'S1', pkg: 'com.example.app' }), 'APP_UNINSTALL_FAILED');
    expect(err.details?.reason).toBe('DELETE_FAILED_INTERNAL_ERROR');
    expect(eventsOf(rig, 'app').map((e) => e.payload)).toMatchObject([{ action: 'uninstall', ok: true }, { action: 'uninstall', ok: false }]);
  });
});

describe('core.apps.start / stop（PRD 4.2.6）', () => {
  it('start：无 component 时解析 launcher 再 am start -n；message 为 component', async () => {
    const rig = makeRig();
    rig.fake
      .on('-s S1 shell cmd package resolve-activity --brief com.example.app', () => ({ stdout: 'priority=0 preferredOrder=0 match=0x108000\n  com.example.app/.MainActivity\n' }))
      .on('-s S1 shell am start -n com.example.app/.MainActivity', () => ({ stdout: 'Starting: Intent { cmp=com.example.app/.MainActivity }\n' }));
    const result = await rig.core.apps.start({ serial: 'S1', pkg: 'com.example.app' });
    expect(result).toMatchObject({ ok: true, action: 'start', package: 'com.example.app', message: 'com.example.app/.MainActivity' });
    expect(eventsOf(rig, 'app')[0]!.payload).toMatchObject({ action: 'start', ok: true, message: 'com.example.app/.MainActivity' });
  });

  it('start：指定 component（.Act 自动补全包名）', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell am start -n com.example.app/.Settings', () => ({ stdout: 'Starting: Intent { cmp=com.example.app/.Settings }\n' }));
    const result = await rig.core.apps.start({ serial: 'S1', pkg: 'com.example.app', component: '.Settings' });
    expect(result.message).toBe('com.example.app/.Settings');
    expect(rig.fake.calls.some((c) => c.args.includes('resolve-activity'))).toBe(false);
    await expectRejection(rig.core.apps.start({ serial: 'S1', pkg: 'com.example.app', component: 'bad component' }), 'SYS_ARG_INVALID');
  });

  it('start：无入口界面 → APP_START_NO_LAUNCHER；组件不存在 → APP_START_NOT_FOUND；异常 → APP_START_FAILED', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell cmd package resolve-activity --brief com.example.app', () => ({ stdout: 'No activity found\n' }));
    await expectRejection(rig.core.apps.start({ serial: 'S1', pkg: 'com.example.app' }), 'APP_START_NO_LAUNCHER');
    rig.fake.on('-s S1 shell am start -n com.example.app/.Nope', () => ({ stdout: 'Error: Activity class {com.example.app/.Nope} does not exist.\n' }));
    await expectRejection(rig.core.apps.start({ serial: 'S1', pkg: 'com.example.app', component: '.Nope' }), 'APP_START_NOT_FOUND');
    rig.fake.on('-s S1 shell am start -n com.example.app/.Sec', () => ({ exitCode: 1, stderr: 'java.lang.SecurityException: Permission Denial: starting Intent' }));
    const err = await expectRejection(rig.core.apps.start({ serial: 'S1', pkg: 'com.example.app', component: '.Sec' }), 'APP_START_FAILED');
    expect(err.details?.raw).toContain('SecurityException');
    expect(eventsOf(rig, 'app').every((e) => e.payload.ok === false)).toBe(true);
  });

  it('stop：am force-stop；包不存在 adb 静默成功（幂等）；非零退出 → SYS_INTERNAL_ERROR', async () => {
    const rig = makeRig();
    rig.fake.on('-s S1 shell am force-stop com.example.app', () => ({ stdout: '' }));
    expect(await rig.core.apps.stop({ serial: 'S1', pkg: 'com.example.app' })).toMatchObject({ ok: true, action: 'stop', package: 'com.example.app' });
    expect(eventsOf(rig, 'app')[0]!.payload).toMatchObject({ action: 'stop', ok: true });
    rig.fake.on('-s S1 shell am force-stop com.example.app', () => ({ exitCode: 1, stderr: 'error: device offline' }));
    await expectRejection(rig.core.apps.stop({ serial: 'S1', pkg: 'com.example.app' }), 'SYS_INTERNAL_ERROR');
  });
});
