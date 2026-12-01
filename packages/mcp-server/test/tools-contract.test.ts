import { afterEach, describe, expect, it } from 'vitest';
import { ERROR_SUGGESTIONS } from '@adbdeck/core';
import { MCP_SERVICE_NAME, TOOL_NAMES } from '../src';
import { errorOf, startHarness, textJson, type Harness } from './helpers';

// MC-05 工具契约对齐：契约 §4.4.3 登记的 22 个工具逐条核对名称、输入字段、输出形态、错误形态。
const CONTRACT_TOOLS = [
  'device_list_devices',
  'device_get_props',
  'device_pair_wireless',
  'device_connect_wireless',
  'device_switch_tcpip',
  'device_disconnect_wireless',
  'device_switch_usb',
  'screen_take_screenshot',
  'input_send_tap',
  'input_send_swipe',
  'input_send_text',
  'input_send_key',
  'app_list_installed',
  'app_install_apk',
  'app_uninstall_package',
  'app_start_package',
  'app_stop_package',
  'file_list_dir',
  'file_push_local',
  'file_pull_remote',
  'shell_run_command',
  'logcat_read_lines',
] as const;

const harnesses: Harness[] = [];
async function harness(options?: Parameters<typeof startHarness>[0]): Promise<Harness> {
  const h = await startHarness(options);
  harnesses.push(h);
  return h;
}
afterEach(async () => {
  await Promise.all(harnesses.splice(0).map((h) => h.close()));
});

describe('MC-05：工具清单与 schema 对齐契约（tools/list）', () => {
  it('initialize 后 tools/list 恰好为契约的 22 个工具，名称逐字一致；annotations 标注 openWorldHint', async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name)).toEqual([...CONTRACT_TOOLS]);
    expect(TOOL_NAMES).toEqual([...CONTRACT_TOOLS]);
    expect(new Set(tools.map((t) => t.name)).size).toBe(22);
    for (const tool of tools) {
      expect(tool.annotations?.openWorldHint, tool.name).toBe(true);
      expect(tool.description, tool.name).toMatch(/\S/);
      expect(tool.inputSchema.type, tool.name).toBe('object');
    }
  });

  it('输入 schema 由 zod 自动生成：必填 / 可选 / 默认值与契约一致', async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    const schemaOf = (name: string): { properties?: Record<string, { type?: string; default?: unknown; items?: unknown }>; required?: string[] } =>
      tools.find((t) => t.name === name)!.inputSchema as never;
    expect(schemaOf('device_list_devices').properties).toEqual({});
    expect(schemaOf('device_list_devices').required ?? []).toEqual([]);
    expect(schemaOf('device_get_props')).toMatchObject({ required: ['serial'] });
    expect(schemaOf('device_pair_wireless')).toMatchObject({ required: ['host', 'port', 'code'] });
    expect(schemaOf('device_pair_wireless').properties?.code).toMatchObject({ type: 'string' });
    expect(schemaOf('device_switch_tcpip')).toMatchObject({ required: ['serial'], properties: { port: { type: 'integer', default: 5555 } } });
    const disconnect = schemaOf('device_disconnect_wireless');
    expect(disconnect.required ?? []).toEqual([]);
    expect(Object.keys(disconnect.properties ?? {}).sort()).toEqual(['all', 'host', 'port']);
    expect(schemaOf('input_send_swipe')).toMatchObject({ required: ['serial', 'fromX', 'fromY', 'toX', 'toY'], properties: { durationMs: { default: 300 } } });
    expect(schemaOf('app_list_installed').properties?.scope).toMatchObject({ type: 'string', enum: ['third_party', 'all'], default: 'third_party' });
    expect(schemaOf('app_install_apk')).toMatchObject({ required: ['serial', 'apkPath'], properties: { replace: { type: 'boolean', default: true } } });
    expect(schemaOf('app_start_package')).toMatchObject({ required: ['serial', 'pkg'], properties: { component: { type: 'string' } } });
    expect(schemaOf('file_list_dir').properties?.path).toMatchObject({ type: 'string', default: '/sdcard' });
    expect(schemaOf('file_push_local')).toMatchObject({ required: ['serial', 'localPath', 'remoteDir'] });
    expect(schemaOf('file_pull_remote')).toMatchObject({ required: ['serial', 'remotePath', 'localDir'] });
    expect(schemaOf('shell_run_command')).toMatchObject({ required: ['serial', 'command'], properties: { timeoutMs: { default: 30_000 } } });
    const logcat = schemaOf('logcat_read_lines');
    expect(logcat.required).toEqual(['serial']);
    expect(Object.keys(logcat.properties ?? {}).sort()).toEqual(['durationMs', 'keyword', 'levelMin', 'maxLines', 'pid', 'serial', 'tags']);
    expect(logcat.properties?.levelMin).toMatchObject({ enum: ['V', 'D', 'I', 'W', 'E', 'F'] });
    expect(logcat.properties?.maxLines).toMatchObject({ default: 200 });
    expect(logcat.properties?.durationMs).toMatchObject({ default: 2000 });
  });

  it('annotations 按契约逐工具标注', async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    const a = (name: string): Record<string, unknown> => tools.find((t) => t.name === name)!.annotations as Record<string, unknown>;
    expect(a('device_list_devices')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(a('device_get_props')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(a('device_pair_wireless')).toMatchObject({ destructiveHint: false, idempotentHint: false });
    expect(a('device_connect_wireless')).toMatchObject({ idempotentHint: true });
    expect(a('device_switch_tcpip')).toMatchObject({ destructiveHint: true, idempotentHint: true });
    expect(a('device_disconnect_wireless')).toMatchObject({ destructiveHint: true, idempotentHint: true });
    expect(a('device_switch_usb')).toMatchObject({ destructiveHint: true, idempotentHint: true });
    expect(a('screen_take_screenshot')).toMatchObject({ readOnlyHint: true });
    for (const name of ['input_send_tap', 'input_send_swipe', 'input_send_text', 'input_send_key']) expect(a(name), name).toMatchObject({ idempotentHint: false });
    expect(a('app_list_installed')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(a('app_install_apk')).toMatchObject({ destructiveHint: true });
    expect(a('app_uninstall_package')).toMatchObject({ destructiveHint: true, idempotentHint: true });
    expect(a('app_start_package')).toMatchObject({ idempotentHint: true });
    expect(a('app_stop_package')).toMatchObject({ destructiveHint: true, idempotentHint: true });
    expect(a('file_list_dir')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(a('file_push_local')).toMatchObject({ destructiveHint: true });
    expect(a('file_pull_remote')).toMatchObject({ readOnlyHint: true });
    expect(a('shell_run_command')).toMatchObject({ destructiveHint: true });
    expect(a('logcat_read_lines')).toMatchObject({ readOnlyHint: true });
  });

  it('服务实现信息为 {slots.mcp_server_name}', async () => {
    const h = await harness();
    const version = h.client.getServerVersion();
    expect(version?.name).toBe(MCP_SERVICE_NAME);
    expect(version?.name).toBe('adbdeck-mcp');
  });
});

describe('工具成功路径：structuredContent + text(JSON)（契约 §4.4.3 通用约定）', () => {
  it('device_list_devices → { devices }', async () => {
    const h = await harness({ devices: [{ serial: 'B' }, { serial: 'A', state: 'offline' }, { serial: '1.2.3.4:5555' }] });
    const r = await h.call('device_list_devices');
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual({
      devices: [
        { serial: '1.2.3.4:5555', state: 'device', transport: 'tcp', connectionMode: 'wireless_tcpip', model: '', product: '' },
        { serial: 'A', state: 'offline', transport: 'usb', connectionMode: 'usb', model: '', product: '' },
        { serial: 'B', state: 'device', transport: 'usb', connectionMode: 'usb', model: '', product: '' },
      ],
    });
    expect(textJson(r)).toEqual(r.structuredContent);
  });

  it('device_get_props → DeviceDetail', async () => {
    const h = await harness();
    h.fake
      .on('-s S1 shell getprop', () => ({ stdout: '[ro.product.model]: [Pixel 8]\n[ro.build.version.release]: [14]\n' }))
      .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }));
    const r = await h.call('device_get_props', { serial: 'S1' });
    expect(r.structuredContent).toMatchObject({ serial: 'S1', summary: { model: 'Pixel 8', androidVersion: '14', resolution: { width: 1080, height: 2400 } } });
  });

  it('device_pair_wireless → PairResult，推送 hub.event.connection(pair)；配对码不进任何事件', async () => {
    const h = await harness();
    h.fake.on('pair 192.168.1.23:37123', () => ({ stdout: 'Successfully paired to 192.168.1.23:37123\n' }));
    const r = await h.call('device_pair_wireless', { host: '192.168.1.23', port: 37123, code: '123456' });
    expect(r.structuredContent).toEqual({ status: 'paired', host: '192.168.1.23', port: 37123 });
    expect(h.events.map((e) => e.type)).toEqual(['connection']);
    expect(JSON.stringify(h.events)).not.toContain('123456');
    expect(h.hub.stats.attempted).toBe(1);
  });

  it('device_connect_wireless / device_disconnect_wireless / device_switch_tcpip / device_switch_usb', async () => {
    const h = await harness({ devices: [{ serial: 'S1' }, { serial: '10.0.0.2:5555' }] });
    h.fake
      .on('connect 10.0.0.2:5555', () => ({ stdout: 'connected to 10.0.0.2:5555\n' }))
      .on('disconnect 10.0.0.2:5555', () => ({ stdout: 'disconnected 10.0.0.2:5555\n' }))
      .on('-s S1 tcpip 5555', () => ({ stdout: 'restarting in TCP mode port: 5555\n' }))
      .on('-s S1 usb', () => ({ stdout: 'restarting in USB mode\n' }));
    expect((await h.call('device_connect_wireless', { host: '10.0.0.2', port: 5555 })).structuredContent).toEqual({
      ok: true,
      serial: '10.0.0.2:5555',
      host: '10.0.0.2',
      port: 5555,
      state: 'device',
    });
    expect((await h.call('device_disconnect_wireless', { host: '10.0.0.2', port: 5555 })).structuredContent).toEqual({ ok: true, target: '10.0.0.2:5555' });
    expect((await h.call('device_disconnect_wireless', { all: true })).structuredContent).toEqual({ ok: true, target: 'all' });
    const tcpip = await h.call('device_switch_tcpip', { serial: 'S1' });
    expect(tcpip.structuredContent).toEqual({ ok: true, serial: 'S1', port: 5555, transport: 'tcp' });
    expect(h.fake.argsOf('-s S1 tcpip 5555')).toHaveLength(1); // 默认端口 5555
    expect((await h.call('device_switch_usb', { serial: 'S1' })).structuredContent).toEqual({ ok: true, serial: 'S1' });
    const actions = h.events.map((e) => (e.payload as { action: string }).action);
    expect(actions).toEqual(['connect', 'disconnect', 'disconnect', 'tcpip', 'usb']);
  });

  it('screen_take_screenshot → content = [image(png, base64), text]；structuredContent 只含元数据；推送含 pngBase64', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0x38, 0, 0, 9, 0x60, 0, 0, 0, 0]);
    const h = await harness();
    h.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: png }));
    const r = await h.call('screen_take_screenshot', { serial: 'S1' });
    expect(r.content).toHaveLength(2);
    expect(r.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png', data: Buffer.from(png).toString('base64') });
    expect(r.structuredContent).toMatchObject({ serial: 'S1', width: 1080, height: 2400, mimeType: 'image/png', screenshotId: expect.stringMatching(/^scr_/), tookMs: expect.any(Number) });
    expect('png' in (r.structuredContent ?? {})).toBe(false);
    expect(textJson(r)).toEqual(r.structuredContent);
    expect(h.hub.stats.attempted).toBe(1);
  });

  it('input_send_tap / swipe / text / key → InputEvent，推送 hub.event.input（text 不含明文）', async () => {
    const h = await harness();
    h.fake
      .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }))
      .on('-s S1 shell input tap 100 200', () => ({ stdout: '' }))
      .on('-s S1 shell input swipe 1 2 3 4 300', () => ({ stdout: '' }))
      .on('-s S1 shell input text hello%sworld', () => ({ stdout: '' }))
      .on('-s S1 shell input keyevent HOME', () => ({ stdout: '' }));
    expect((await h.call('input_send_tap', { serial: 'S1', x: 100, y: 200 })).structuredContent).toMatchObject({ type: 'tap', args: { x: 100, y: 200 }, source: 'mcp' });
    expect((await h.call('input_send_swipe', { serial: 'S1', fromX: 1, fromY: 2, toX: 3, toY: 4 })).structuredContent).toMatchObject({ type: 'swipe', args: { durationMs: 300 } });
    const text = await h.call('input_send_text', { serial: 'S1', text: 'hello world' });
    expect(text.structuredContent).toMatchObject({ type: 'text', args: { length: 11 } });
    expect(JSON.stringify(h.events)).not.toContain('hello');
    expect((await h.call('input_send_key', { serial: 'S1', key: 'HOME' })).structuredContent).toMatchObject({ type: 'keyevent', args: { key: 'HOME' } });
    expect(h.events.map((e) => e.type)).toEqual(['input', 'input', 'input', 'input']);
    expect(h.hub.stats.attempted).toBe(4);
  });

  it('app_* → AppListResult / AppOpResult，推送 hub.event.app（列表不推送）', async () => {
    const h = await harness();
    h.fake
      .on('-s S1 shell pm list packages -3', () => ({ stdout: 'package:com.example.app\n' }))
      .on('-s S1 shell pm list packages -s', () => ({ stdout: '' }))
      .on('-s S1 shell dumpsys package com.example.app', () => ({ stdout: 'versionCode=42\nversionName=1.2.3\n' }))
      .on('-s S1 shell am start -n com.example.app/.Main', () => ({ stdout: 'Starting: Intent\n' }))
      .on('-s S1 shell am force-stop com.example.app', () => ({ stdout: '' }))
      .on('-s S1 uninstall com.example.app', () => ({ stdout: 'Success\n' }));
    const list = await h.call('app_list_installed', { serial: 'S1' });
    expect(list.structuredContent).toEqual({ items: [{ package: 'com.example.app', name: 'com.example.app', versionName: '1.2.3', versionCode: 42, system: false, enabled: true }], partial: false });
    expect(h.events).toHaveLength(0);
    const start = await h.call('app_start_package', { serial: 'S1', pkg: 'com.example.app', component: '.Main' });
    expect(start.structuredContent).toMatchObject({ ok: true, action: 'start', package: 'com.example.app', message: 'com.example.app/.Main' });
    expect((await h.call('app_stop_package', { serial: 'S1', pkg: 'com.example.app' })).structuredContent).toMatchObject({ ok: true, action: 'stop' });
    expect((await h.call('app_uninstall_package', { serial: 'S1', pkg: 'com.example.app' })).structuredContent).toMatchObject({ ok: true, action: 'uninstall' });
    expect(h.events.map((e) => (e.payload as { action: string }).action)).toEqual(['start', 'stop', 'uninstall']);
  });

  it('app_install_apk：本地 APK 缺失 → APP_INSTALL_LOCAL_NOT_FOUND', async () => {
    const h = await harness();
    const r = await h.call('app_install_apk', { serial: 'S1', apkPath: 'C:/definitely/missing/app.apk' });
    expect(r.isError).toBe(true);
    expect(errorOf(r).code).toBe('APP_INSTALL_LOCAL_NOT_FOUND');
  });

  it('file_list_dir / file_pull_remote / file_push_local → FileTransfer / FileListResult，推送 hub.event.file', async () => {
    const h = await harness();
    const dir = await (await import('node:fs/promises')).mkdtemp((await import('node:path')).join((await import('node:os')).tmpdir(), 'adbdeck-mcp-files-'));
    const { writeFileSync } = await import('node:fs');
    const local = `${dir}/payload.bin`;
    writeFileSync(local, Buffer.alloc(10));
    h.fake
      .on('-s S1 shell ls -la /sdcard', () => ({ stdout: 'total 1\n-rw-rw---- 1 root sdcard 1 2026-12-01 10:00 a.txt\n' }))
      .on(`-s S1 push ${local} /sdcard`, () => ({ stdout: '1 file(s) pushed, 10 bytes in 0.001 secs.\n' }))
      .on(`-s S1 pull /sdcard/a.txt ${dir}`, () => ({ stdout: '1 file(s) pulled. 1 bytes in 0.001 secs.\n' }));
    expect((await h.call('file_list_dir', { serial: 'S1' })).structuredContent).toMatchObject({ path: '/sdcard', entries: [{ name: 'a.txt', size: 1, isDir: false }] });
    expect(h.events).toHaveLength(0);
    const push = await h.call('file_push_local', { serial: 'S1', localPath: local, remoteDir: '/sdcard' });
    expect(push.structuredContent).toMatchObject({ direction: 'push', status: 'succeeded', bytes: 10 });
    const pull = await h.call('file_pull_remote', { serial: 'S1', remotePath: '/sdcard/a.txt', localDir: dir });
    expect(pull.structuredContent).toMatchObject({ direction: 'pull', status: 'succeeded', bytes: 1 });
    expect(h.events.map((e) => (e.payload as { direction: string }).direction)).toEqual(['push', 'pull']);
  });

  it('shell_run_command → CommandRecord，推送 hub.event.command；默认 timeoutMs 30000', async () => {
    const h = await harness();
    h.fake.on('-s S1 shell -T echo hi', () => ({ stdout: 'hi\n' }));
    const r = await h.call('shell_run_command', { serial: 'S1', command: 'echo hi' });
    expect(r.structuredContent).toMatchObject({ command: 'echo hi', stdout: 'hi\n', exitCode: 0, status: 'succeeded', source: 'mcp', argv: ['/fake/adb', '-s', 'S1', 'shell', '-T', 'echo hi'] });
    expect(h.fake.calls.find((c) => c.args[4] === 'echo hi')!.opts?.timeoutMs).toBe(30_000);
    const evt = h.events[0]!;
    expect(evt.type).toBe('command');
    expect((evt.payload as { stdoutPreview: string }).stdoutPreview).toBe('hi\n');
  });

  it('shell_run_command：status=timeout / failed 也以成功返回，由 status 表达', async () => {
    const h = await harness();
    h.fake.on('-s S1 shell -T false', () => ({ exitCode: 1, stderr: '' }));
    const r = await h.call('shell_run_command', { serial: 'S1', command: 'false' });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toMatchObject({ status: 'failed', exitCode: 1 });
  });

  it('logcat_read_lines → LogcatReadResult，不推送事件', async () => {
    const h = await harness();
    const p = h.call('logcat_read_lines', { serial: 'S1', maxLines: 2, levelMin: 'E' });
    while (!h.fake.processes.length) await new Promise((r) => setTimeout(r, 2));
    const proc = h.fake.processes[0]!;
    expect(proc.args).toEqual(['-s', 'S1', 'logcat', '-v', 'time', '-t', '2', '*:E']);
    proc.emitLine('01-02 10:00:00.000 1 E Tag: boom');
    proc.emitLine('01-02 10:00:00.001 2 E Tag: bang');
    const r = await p;
    expect(r.structuredContent).toMatchObject({ truncated: true, lines: [{ level: 'E', tag: 'Tag', message: 'boom' }, { message: 'bang' }] });
    expect((r.structuredContent!.session as { endReason: string }).endReason).toBe('stopped');
    expect(h.events).toHaveLength(0);
  });
});

describe('MC-07：错误归一（isError + 稳定错误码 + 代理可读建议）', () => {
  it('核心错误 → { error: { code, message, suggestion, details? } }，suggestion 取自契约建议列', async () => {
    const h = await harness({ devices: [{ serial: 'S1', state: 'unauthorized' }] });
    const r = await h.call('input_send_tap', { serial: 'S1', x: 1, y: 1 });
    expect(r.isError).toBe(true);
    expect(r.content).toHaveLength(1);
    const err = errorOf(r);
    expect(err.code).toBe('DEV_STATE_UNAUTHORIZED');
    expect(err.message).toContain('未授权');
    expect(err.suggestion).toBe(ERROR_SUGGESTIONS.DEV_STATE_UNAUTHORIZED);
    const notFound = await h.call('screen_take_screenshot', { serial: 'NOPE' });
    expect(errorOf(notFound).code).toBe('DEV_SERIAL_NOT_FOUND');
    expect(errorOf(notFound).suggestion).toBe(ERROR_SUGGESTIONS.DEV_SERIAL_NOT_FOUND);
  });

  it('adb 不可用 → 所有工具返回 ADB_ENV_NOT_FOUND + 建议', async () => {
    const h = await harness();
    h.fake.on('version', () => ({ spawnError: 'ENOENT' }));
    const r = await h.call('device_list_devices');
    expect(r.isError).toBe(true);
    expect(errorOf(r)).toMatchObject({ code: 'ADB_ENV_NOT_FOUND', suggestion: ERROR_SUGGESTIONS.ADB_ENV_NOT_FOUND });
  });

  it('设备列表超时 → DEV_LIST_TIMEOUT；应用列表超时 → APP_LIST_TIMEOUT', async () => {
    const h = await harness({ devices: null, timeouts: { devicesList: 15, appList: 15 } });
    h.fake.on('devices -l', () => ({ hang: true }));
    expect(errorOf(await h.call('device_list_devices')).code).toBe('DEV_LIST_TIMEOUT');
    h.fake.setDevices([{ serial: 'S1' }]);
    h.fake.on('-s S1 shell pm list packages -3', () => ({ hang: true }));
    h.fake.on('-s S1 shell pm list packages -s', () => ({ stdout: '' }));
    expect(errorOf(await h.call('app_list_installed', { serial: 'S1' })).code).toBe('APP_LIST_TIMEOUT');
  });

  it('details 附带排查信息：SCR_CAPTURE_INVALID.details.raw、INP_ARG_OUT_OF_RANGE.details.width/height', async () => {
    const h = await harness();
    h.fake.on('-s S1 exec-out screencap -p', () => ({ stdout: new TextEncoder().encode('error: not a png') }));
    const invalid = errorOf(await h.call('screen_take_screenshot', { serial: 'S1' }));
    expect(invalid.code).toBe('SCR_CAPTURE_INVALID');
    expect(invalid.details?.raw).toContain('not a png');
    h.fake.on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }));
    const range = errorOf(await h.call('input_send_tap', { serial: 'S1', x: 5000, y: 0 }));
    expect(range.code).toBe('INP_ARG_OUT_OF_RANGE');
    expect(range.details).toMatchObject({ width: 1080, height: 2400 });
  });

  it('参数校验失败 → SYS_ARG_INVALID 且 details.field 指出字段（SDK 内置校验已被接管）', async () => {
    const h = await harness();
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ['device_get_props', {}, 'serial'],
      ['device_get_props', { serial: '' }, 'serial'],
      ['device_pair_wireless', { host: '1.2.3.4', port: 5555, code: '12345' }, 'code'],
      ['device_pair_wireless', { host: '1.2.3.4', port: 70000, code: '123456' }, 'port'],
      ['device_switch_tcpip', { serial: 'S1', port: 80 }, 'port'],
      ['device_disconnect_wireless', {}, 'all'],
      ['device_disconnect_wireless', { host: '1.2.3.4' }, 'all'],
      ['input_send_tap', { serial: 'S1', x: -1, y: 0 }, 'x'],
      ['input_send_tap', { serial: 'S1', x: 1.5, y: 0 }, 'x'],
      ['input_send_swipe', { serial: 'S1', fromX: 0, fromY: 0, toX: 0, toY: 0, durationMs: 10 }, 'durationMs'],
      ['input_send_text', { serial: 'S1', text: '' }, 'text'],
      ['input_send_text', { serial: 'S1', text: 'x'.repeat(1025) }, 'text'],
      ['app_list_installed', { serial: 'S1', scope: 'system' }, 'scope'],
      ['shell_run_command', { serial: 'S1', command: '' }, 'command'],
      ['shell_run_command', { serial: 'S1', command: 'x'.repeat(4097) }, 'command'],
      ['shell_run_command', { serial: 'S1', command: 'ls', timeoutMs: 500 }, 'timeoutMs'],
      ['logcat_read_lines', { serial: 'S1', maxLines: 1001 }, 'maxLines'],
      ['logcat_read_lines', { serial: 'S1', durationMs: 5001 }, 'durationMs'],
      ['logcat_read_lines', { serial: 'S1', levelMin: 'X' }, 'levelMin'],
      ['logcat_read_lines', { serial: 'S1', pid: 0 }, 'pid'],
    ];
    for (const [name, args, field] of cases) {
      const r = await h.call(name, args);
      expect(r.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
      const err = errorOf(r);
      expect(err.code, name).toBe('SYS_ARG_INVALID');
      expect(err.details?.field, `${name} → ${JSON.stringify(args)}`).toBe(field);
      expect(err.suggestion).toBe(ERROR_SUGGESTIONS.SYS_ARG_INVALID);
      expect(Array.isArray(err.details?.issues)).toBe(true);
    }
    // 校验失败不触发任何 adb 调用（version 探测也不应发生）
    expect(h.fake.calls).toHaveLength(0);
  });

  it('核心内的业务参数错误沿用专用码（非 ASCII 文本 / 未知按键）', async () => {
    const h = await harness();
    h.fake.on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }));
    expect(errorOf(await h.call('input_send_text', { serial: 'S1', text: '你好' })).code).toBe('INP_TEXT_ASCII_ONLY');
    expect(errorOf(await h.call('input_send_key', { serial: 'S1', key: 'NOPE' })).code).toBe('INP_KEY_UNKNOWN');
  });

  it('未知工具 → JSON-RPC InvalidParams（与 SDK 一致）', async () => {
    const h = await harness();
    await expect(h.client.callTool({ name: 'no_such_tool', arguments: {} })).rejects.toMatchObject({ code: -32602 });
  });

  it('工具内部未预期异常（执行器抛出非 RunnerError）→ SYS_INTERNAL_ERROR + cause，不向调用方抛未捕获异常', async () => {
    const h = await harness();
    h.fake.on('devices -l', () => {
      throw new TypeError('boom');
    });
    const r = await h.call('device_list_devices');
    expect(r.isError).toBe(true);
    const err = errorOf(r);
    expect(err.code).toBe('SYS_INTERNAL_ERROR');
    expect(err.details?.cause).toBe('TypeError: boom');
    expect(err.suggestion).toBe(ERROR_SUGGESTIONS.SYS_INTERNAL_ERROR);
  });

  it('MC-04：桌面端离线（无发现文件）时工具照常返回，推送只记一行诊断', async () => {
    const h = await harness();
    h.fake.on('-s S1 shell -T echo hi', () => ({ stdout: 'hi\n' }));
    const r = await h.call('shell_run_command', { serial: 'S1', command: 'echo hi' });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toMatchObject({ status: 'succeeded' });
    expect(h.hub.stats.dropped).toBe(1);
    expect(h.logs.lines.filter((l) => l.includes('hub:')).length).toBeGreaterThanOrEqual(1);
  });
});

describe('工具→核心：取消信号透传', () => {
  it('调用方取消 shell_run_command（notifications/cancelled）→ 核心记录 status=cancelled', async () => {
    const h = await harness();
    h.fake.on('-s S1 shell -T sleep 10', () => ({ hang: true }));
    const ac = new AbortController();
    const pending = h.client.callTool({ name: 'shell_run_command', arguments: { serial: 'S1', command: 'sleep 10' } }, undefined, { signal: ac.signal, timeout: 5_000 });
    while (!h.fake.argsOf('-s S1 shell -T sleep 10')) await new Promise((r) => setTimeout(r, 2));
    ac.abort();
    await expect(pending).rejects.toBeDefined();
    await new Promise((r) => setTimeout(r, 20));
    expect(h.events.map((e) => (e.payload as { status: string }).status)).toEqual(['cancelled']);
    expect(h.hub.stats.attempted).toBe(1);
  });
});
