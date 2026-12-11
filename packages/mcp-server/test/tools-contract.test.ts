import { networkInterfaces } from 'node:os';
import * as nodeDgram from 'node:dgram';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_SUGGESTIONS, FakeDgram } from '@adbdeck/core';
import { MCP_SERVICE_NAME, TOOL_NAMES } from '../src';
import { errorOf, startHarness, textJson, waitFor, type Harness } from './helpers';
// DNS 报文夹具复用核心测试的那一份（手工拼线格式，独立于实现）
import { deviceResponse, pairingResponse } from '../../core/test/mdns-fixtures';

// MC-05 工具契约对齐：契约 §4.4.3 登记的 23 个工具逐条核对名称、输入字段、输出形态、错误形态。
// P-06 守卫：全部工具经 FakeRunner / FakeDgram / InMemoryTransport 隔离，不触碰真实 adb、真机、真实套接字。
vi.mock('node:dgram', () => ({
  createSocket: vi.fn(() => {
    throw new Error('P-06：测试中不得创建真实 UDP 套接字');
  }),
}));
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return {
    ...actual,
    networkInterfaces: vi.fn(() => {
      throw new Error('P-06：注入套接字工厂时不得枚举真实网卡');
    }),
  };
});

const CONTRACT_TOOLS = [
  'device_list_devices',
  'device_get_props',
  'device_pair_wireless',
  'device_connect_wireless',
  'device_discover_wireless',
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
  it('initialize 后 tools/list 恰好为契约的 23 个工具，名称逐字一致；annotations 标注 openWorldHint', async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name)).toEqual([...CONTRACT_TOOLS]);
    expect(TOOL_NAMES).toEqual([...CONTRACT_TOOLS]);
    expect(new Set(tools.map((t) => t.name)).size).toBe(23);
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
    // v1.5：属性注释不给工具加参数——输入仍然只有 serial
    expect(schemaOf('device_get_props')).toMatchObject({ required: ['serial'] });
    expect(Object.keys(schemaOf('device_get_props').properties ?? {})).toEqual(['serial']);
    expect(schemaOf('device_pair_wireless')).toMatchObject({ required: ['host', 'port', 'code'] });
    expect(schemaOf('device_pair_wireless').properties?.code).toMatchObject({ type: 'string' });
    expect(schemaOf('device_switch_tcpip')).toMatchObject({ required: ['serial'], properties: { port: { type: 'integer', default: 5555 } } });
    const disconnect = schemaOf('device_disconnect_wireless');
    expect(disconnect.required ?? []).toEqual([]);
    expect(Object.keys(disconnect.properties ?? {}).sort()).toEqual(['all', 'host', 'port']);
    // v1.2：三个参数全部可选，枚举与范围逐字取自契约 §4.4.3
    const discover = schemaOf('device_discover_wireless');
    expect(discover.required ?? []).toEqual([]);
    expect(Object.keys(discover.properties ?? {}).sort()).toEqual(['mode', 'services', 'timeoutMs']);
    expect(discover.properties?.services).toMatchObject({ type: 'array', items: { type: 'string', enum: ['pairing', 'connect'] } });
    expect(discover.properties?.timeoutMs).toMatchObject({ type: 'integer', minimum: 1, maximum: 120000 });
    expect(discover.properties?.mode).toMatchObject({ type: 'string', enum: ['window', 'first'] });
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
    // discover 不写 default：缺省值由核心统一给出（窗口 5000 / 两类服务 / window），避免 schema 与核心各持一份
    expect(discover.properties?.timeoutMs?.default).toBeUndefined();
    expect(discover.properties?.services?.default).toBeUndefined();
    expect(discover.properties?.mode?.default).toBeUndefined();
  });

  it('annotations 按契约逐工具标注', async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    const a = (name: string): Record<string, unknown> => tools.find((t) => t.name === name)!.annotations as Record<string, unknown>;
    expect(a('device_list_devices')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(a('device_get_props')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(a('device_pair_wireless')).toMatchObject({ destructiveHint: false, idempotentHint: false });
    expect(a('device_connect_wireless')).toMatchObject({ idempotentHint: true });
    expect(a('device_discover_wireless')).toMatchObject({ readOnlyHint: true, idempotentHint: true });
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

  it('device_get_props → DeviceDetail：summary 原样；properties 常见属性在前，每项 { key, value, label? }、不带 group（契约 v1.5）', async () => {
    const h = await harness();
    h.fake
      .on('-s S1 shell getprop', () => ({
        stdout: ['[init.svc.adbd]: [running]', '[ro.build.version.release]: [14]', '[ro.product.model]: [Pixel 8]', '[DEVICE_PROVISIONED]: [1]'].join('\n'),
      }))
      .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }));
    const r = await h.call('device_get_props', { serial: 'S1' });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toMatchObject({
      serial: 'S1',
      summary: { model: 'Pixel 8', brand: '', androidVersion: '14', sdkLevel: '', resolution: { width: 1080, height: 2400 } },
    });
    const props = r.structuredContent!.properties as Array<Record<string, unknown>>;
    // 核心的标注结果在 MCP 侧只保留中文名：常见属性带 label 并排在最前，清单外的没有 label 字段
    expect(props).toEqual([
      { key: 'ro.product.model', value: 'Pixel 8', label: '型号' },
      { key: 'ro.build.version.release', value: '14', label: 'Android 版本' },
      { key: 'init.svc.adbd', value: 'running' },
      { key: 'DEVICE_PROVISIONED', value: '1' },
    ]);
    // group 是省略的，不是留下值为 undefined 的字段；返回体只有 serial / summary / properties
    for (const p of props) expect(Object.keys(p), String(p.key)).toEqual(p.label === undefined ? ['key', 'value'] : ['key', 'value', 'label']);
    expect(Object.keys(r.structuredContent!)).toEqual(['serial', 'summary', 'properties']);
    expect(JSON.stringify(r.structuredContent)).not.toContain('"group"');
    expect(textJson(r)).toEqual(r.structuredContent);
    expect(r.content).toHaveLength(1);
    // 只读：不产生活动事件、不向同步通道推帧
    expect(h.events).toHaveLength(0);
    expect(h.hub.stats.attempted).toBe(0);
  });

  it('device_get_props：值里带换行的属性不被丢弃，换行经 text 块的 JSON 往返后原样保留（原始键值原样保留）', async () => {
    const h = await harness();
    h.fake
      .on('-s S1 shell getprop', () => ({
        // 真机上 persist.sys.boot.reason.history 的值跨三行（CRLF 与真机一致）
        stdout: [
          '[ro.product.model]: [Pixel 8]',
          '[persist.sys.boot.reason.history]: [reboot,userrequested,1792226294',
          'reboot,1792212890',
          'reboot,1792212859]',
        ].join('\r\n'),
      }))
      .on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\n' }));
    const r = await h.call('device_get_props', { serial: 'S1' });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent!.properties).toEqual([
      { key: 'ro.product.model', value: 'Pixel 8', label: '型号' },
      { key: 'persist.sys.boot.reason.history', value: 'reboot,userrequested,1792226294\nreboot,1792212890\nreboot,1792212859' },
    ]);
    expect(textJson(r)).toEqual(r.structuredContent);
  });

  it('device_get_props 的说明写明常见属性带中文名并排在最前、按有无 label 区分；只要个别属性时改用 shell_run_command 执行 getprop <key>（契约 §4.4.3）', async () => {
    const h = await harness();
    const description = (await h.client.listTools()).tools.find((t) => t.name === 'device_get_props')!.description;
    expect(description).toContain('中文名');
    expect(description).toContain('排在最前');
    expect(description).toContain('按有无 label 区分常见属性');
    expect(description).toContain('shell_run_command');
    expect(description).toContain('getprop <key>');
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

  it('配对工具的说明指向连接端口与 device_discover_wireless（契约 v1.2 用途）', async () => {
    const h = await harness();
    const { tools } = await h.client.listTools();
    const pair = tools.find((t) => t.name === 'device_pair_wireless')!.description;
    expect(pair).toContain('端口与配对端口不同');
    expect(pair).toContain('device_discover_wireless');
    expect(pair).toContain('仅桌面端提供');
  });

  it('screen_take_screenshot → content = [image(png, base64), text]；structuredContent 只含元数据；推送含 pngBase64', async () => {
    // 签名 + IHDR + 4 个填充字节 + IEND 结束块（核心会校验文件完整）
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 4, 0x38, 0, 0, 9, 0x60, 0, 0, 0, 0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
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
      .on('-s S1 shell ls -la /sdcard/', () => ({ stdout: 'total 1\n-rw-rw---- 1 root sdcard 1 2026-12-01 10:00 a.txt\n' }))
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
    proc.emitLine('01-02 10:00:00.000 E/Tag( 1): boom');
    proc.emitLine('01-02 10:00:00.001 E/Tag( 2): bang');
    const r = await p;
    expect(r.structuredContent).toMatchObject({ truncated: true, lines: [{ level: 'E', tag: 'Tag', message: 'boom' }, { message: 'bang' }] });
    expect((r.structuredContent!.session as { endReason: string }).endReason).toBe('stopped');
    expect(h.events).toHaveLength(0);
  });
});

describe('device_discover_wireless（契约 §4.4.3，v1.2 新增）：只读的无线服务发现', () => {
  const CONNECT_SERVICE = { name: 'adb-1a2b-3c4d', serviceType: 'connect', host: '192.168.1.23', port: 37_123 };

  /** 发起工具调用并等到假套接字就绪（已发出 PTR 查询） */
  async function discoverCall(h: Harness, args: Record<string, unknown>, timeoutMs = 2_000) {
    const dgram = h.dgram as FakeDgram;
    const pending = h.call('device_discover_wireless', { timeoutMs, ...args });
    await waitFor(() => dgram.sockets.some((s) => s.listening && s.sent.length > 0));
    return { pending, socket: dgram.last };
  }

  it('发现连接服务 → structuredContent = DiscoverResult，text 为其 JSON', async () => {
    const h = await harness();
    const { pending, socket } = await discoverCall(h, { services: ['connect'] });
    socket.receive(deviceResponse());
    const r = await pending;
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual({ services: [CONNECT_SERVICE], unavailable: false, scannedMs: expect.any(Number) });
    expect(textJson(r)).toEqual(r.structuredContent);
    expect(r.content).toHaveLength(1);
  });

  it('默认参数：两类服务都查询（两条 PTR 查询发往 224.0.0.251:5353）', async () => {
    const h = await harness();
    const { pending, socket } = await discoverCall(h, {});
    expect(socket.binds).toEqual([{ port: 5353, address: '0.0.0.0' }]);
    expect(socket.sent.map((d) => [d.address, d.port])).toEqual([
      ['224.0.0.251', 5353],
      ['224.0.0.251', 5353],
    ]);
    socket.receive(deviceResponse());
    socket.receive(pairingResponse());
    const r = await pending;
    expect((r.structuredContent!.services as Array<{ serviceType: string }>).map((s) => s.serviceType)).toEqual(['connect', 'pairing']);
  });

  it('只读：不产生活动事件、不向同步通道推帧、不调用 adb', async () => {
    const h = await harness();
    const { pending, socket } = await discoverCall(h, {});
    socket.receive(deviceResponse());
    await pending;
    expect(h.events).toHaveLength(0);
    expect(h.hub.stats.attempted).toBe(0);
    expect(h.fake.calls).toHaveLength(0);
  });

  it('mode=first：首个服务到达即返回，不等窗口', async () => {
    const h = await harness();
    const { pending, socket } = await discoverCall(h, { services: ['pairing'], mode: 'first', timeoutMs: 60_000 });
    socket.receive(pairingResponse());
    const r = await pending;
    expect(r.structuredContent).toMatchObject({ services: [{ name: 'adb-1a2b-aaaa', serviceType: 'pairing', host: '192.168.1.23', port: 39001 }], unavailable: false });
  });

  it('窗口内无应答 → 空结果且 unavailable=false（发现不到不算失败，契约 D-12）', async () => {
    const h = await harness();
    const r = await h.call('device_discover_wireless', { timeoutMs: 30 });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual({ services: [], unavailable: false, scannedMs: expect.any(Number) });
    expect(r.content).toHaveLength(1);
  });

  it('无法监听局域网发现服务（套接字创建失败）→ 不报错：{ services: [], unavailable: true }，text 追加手动输入提示', async () => {
    const dgram = new FakeDgram();
    dgram.createError = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const h = await harness({ dgram });
    const r = await h.call('device_discover_wireless');
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toEqual({ services: [], unavailable: true, scannedMs: expect.any(Number) });
    expect(r.content).toHaveLength(2);
    expect(textJson(r)).toEqual(r.structuredContent);
    expect(r.content[1]).toEqual({ type: 'text', text: '无法监听局域网发现服务，请让开发者手动输入地址' });
    expect(h.hub.stats.attempted).toBe(0);
    expect(h.events).toHaveLength(0);
  });

  it('services 为空数组能通过 schema，由核心判为 SYS_ARG_INVALID（details.field=services）', async () => {
    const h = await harness();
    const r = await h.call('device_discover_wireless', { services: [] });
    expect(r.isError).toBe(true);
    expect(errorOf(r)).toMatchObject({ code: 'SYS_ARG_INVALID', suggestion: ERROR_SUGGESTIONS.SYS_ARG_INVALID });
    expect(errorOf(r).details?.field).toBe('services');
    expect((h.dgram as FakeDgram).sockets).toHaveLength(0);
  });

  it('调用方取消（notifications/cancelled）→ 发现立即结束、套接字关闭', async () => {
    const h = await harness();
    const dgram = h.dgram as FakeDgram;
    const ac = new AbortController();
    const pending = h.client.callTool(
      { name: 'device_discover_wireless', arguments: { timeoutMs: 120_000 } },
      undefined,
      { signal: ac.signal, timeout: 5_000 },
    );
    // 断言失败提前退出时也不留未处理的拒绝
    pending.catch(() => undefined);
    await waitFor(() => dgram.sockets.some((s) => s.listening));
    expect(dgram.open).toHaveLength(1);
    ac.abort();
    await expect(pending).rejects.toBeDefined();
    await waitFor(() => dgram.open.length === 0);
  });

  it('P-06：经工具发现时不触碰 node:dgram，也不枚举真实网卡', async () => {
    vi.mocked(nodeDgram.createSocket).mockClear();
    vi.mocked(networkInterfaces).mockClear();
    const h = await harness();
    const { pending, socket } = await discoverCall(h, { timeoutMs: 60 });
    socket.receive(deviceResponse());
    await pending;
    expect(nodeDgram.createSocket).not.toHaveBeenCalled();
    expect(networkInterfaces).not.toHaveBeenCalled();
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
      ['device_discover_wireless', { timeoutMs: 0 }, 'timeoutMs'],
      ['device_discover_wireless', { timeoutMs: 120001 }, 'timeoutMs'],
      ['device_discover_wireless', { services: ['nope'] }, 'services'],
      ['device_discover_wireless', { mode: 'fast' }, 'mode'],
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

  it('嵌套校验错误：details.field 为顶层输入字段，精确路径在 details.issues[].path', async () => {
    const h = await harness();
    const r = await h.call('device_discover_wireless', { services: ['connect', 'nope'] });
    expect(r.isError).toBe(true);
    const err = errorOf(r);
    expect(err.code).toBe('SYS_ARG_INVALID');
    expect(err.details?.field).toBe('services');
    expect(err.details?.issues).toEqual([{ path: 'services.1', message: expect.any(String) }]);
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
