// ② 环回 ws 客户端发请求帧 → 收到响应帧（试点通道：devices.list / devices.detail / screen.capture / settings.get）
// ⑥ 未实现通道的请求 → 结构化「批次未实现」错误信封（不崩溃、不断开）。
// 全部经 FakeRunner 注入，绝不调真实 adb（P-06 / WC-04）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { startSidecar, cleanupAll, connectHubClient, pngBytes } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

async function startWithClient(options = {}) {
  const sidecar = await startSidecar(options);
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });
  return { sidecar, discovery, client };
}

test('握手：hub.welcome 信封（v=1，与迁移源 hub-server.ts 逐字段一致）', async () => {
  const { client } = await startWithClient();
  const welcome = client.frames.find((f) => f.type === 'hub.welcome');
  assert.deepEqual(welcome, { v: 1, type: 'hub.welcome', serverVersion: '0.1.0' });
});

test('devices.list：请求帧 → ok 响应帧，data 为 FakeRunner 脚本化的设备列表', async () => {
  const { client } = await startWithClient();
  const res = await client.request('devices.list');
  assert.equal(res.v, 1);
  assert.equal(res.type, 'devices.list');
  assert.match(res.sentAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(res.ok, true);
  assert.equal(Array.isArray(res.data), true);
  const s1 = res.data.find((d) => d.serial === 'S1');
  assert.ok(s1, `设备列表缺 S1：${JSON.stringify(res.data)}`);
  assert.equal(s1.state, 'device');
  assert.equal(s1.transport, 'usb');
  assert.equal(res.warning, undefined);
});

test('devices.detail：summary / properties 随核心透传（label / group 注释出自核心，sidecar 不改写）', async () => {
  const { client } = await startWithClient();
  const res = await client.request('devices.detail', { serial: 'S1' });
  assert.equal(res.ok, true);
  assert.equal(res.data.serial, 'S1');
  assert.equal(res.data.summary.brand, 'google');
  assert.equal(res.data.summary.androidVersion, '15');
  assert.deepEqual(res.data.summary.resolution, { width: 1080, height: 2400 });
  assert.ok(Array.isArray(res.data.properties) && res.data.properties.length > 0);
  for (const p of res.data.properties) {
    assert.equal(typeof p.group, 'string', '每条属性须带分组');
  }
  const release = res.data.properties.find((p) => p.key === 'ro.build.version.release');
  assert.ok(release, '属性缺 ro.build.version.release');
  assert.equal(release.value, '15');
});

test('devices.detail 缺 serial：结构化 SYS_ARG_INVALID（校验随迁 validate.ts），连接不断开', async () => {
  const { client } = await startWithClient();
  const res = await client.request('devices.detail', {});
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'SYS_ARG_INVALID');
  assert.equal(res.error.details.field, 'serial');
  // 契约 §3：SidecarException(code, message, suggestion)——核心错误的「代理自纠建议」随信封携带
  assert.equal(typeof res.error.suggestion, 'string');
  assert.ok(res.error.suggestion.length > 0);
  // 同一连接继续可用
  const again = await client.request('devices.list');
  assert.equal(again.ok, true);
});

test('screen.capture：png 字节以 pngBase64 进响应帧（通道事件的同款约定），字段随核心透传', async () => {
  const { client } = await startWithClient();
  const res = await client.request('screen.capture', { serial: 'S1' });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res).slice(0, 300)}`);
  assert.equal(res.data.serial, 'S1');
  assert.match(res.data.id, /^scr_/);
  assert.equal(res.data.source, 'client');
  assert.equal(res.data.width, 4);
  assert.equal(res.data.height, 3);
  assert.ok(Number.isInteger(res.data.bytes) && res.data.bytes > 0);
  assert.equal(typeof res.data.tookMs, 'number');
  assert.ok(!Number.isNaN(Date.parse(res.data.takenAt)));
  const expected = Buffer.from(pngBytes(4, 3)).toString('base64');
  // 字段名保持契约的 png（base64 字符串）——客户端镜像 Models/Screenshot.cs:41 的
  // [JsonPropertyName("png")] byte[] Png 由 System.Text.Json 原生解码
  assert.equal(res.data.png, expected);
  assert.equal('pngBase64' in res.data, false, '不得再携带改名前的 pngBase64 字段');
  assert.equal('png' in res.data, true);
});

test('settings.get：无 settings.json → 默认值；有 → 读回；损坏 → 默认值 + CFG_STORE_CORRUPT warning', async () => {
  // 无文件
  const a = await startWithClient();
  const resDefault = await a.client.request('settings.get');
  assert.equal(resDefault.ok, true);
  assert.deepEqual(resDefault.data, { adbPath: null, locale: 'zh-CN', lastSerial: null, hubPort: null, rememberLastDevice: true });
  assert.equal(resDefault.warning, undefined);

  // 已有文件（并存期与 Electron 共享读取）
  const dirB = undefined; // startSidecar 缺省建临时目录
  const b = await startWithClient({
    files: [['settings.json', JSON.stringify({ adbPath: 'C:\\fake\\adb.exe', locale: 'zh-CN', rememberLastDevice: false })]],
  });
  const resLoaded = await b.client.request('settings.get');
  assert.equal(resLoaded.ok, true);
  assert.equal(resLoaded.data.adbPath, 'C:\\fake\\adb.exe');
  assert.equal(resLoaded.data.rememberLastDevice, false);
  assert.equal(resLoaded.data.locale, 'zh-CN');
  void dirB;

  // 损坏文件：只读路径不备份不重建（并存期避免与 Electron 写竞争），回默认值 + warning
  const c = await startWithClient({ files: [['settings.json', '{ not json']] });
  const resCorrupt = await c.client.request('settings.get');
  assert.equal(resCorrupt.ok, true);
  assert.deepEqual(resCorrupt.data, { adbPath: null, locale: 'zh-CN', lastSerial: null, hubPort: null, rememberLastDevice: true });
  assert.equal(resCorrupt.warning.code, 'CFG_STORE_CORRUPT');
  assert.ok(resCorrupt.warning.message.includes('settings.json'));
});

test('⑥ 未实现→已实现的边界：批次①占位的 input.tap 现已全量转发；契约外通道仍是结构化错误，连接不断开', async () => {
  const { client } = await startWithClient();
  // input.tap（批次①曾返回「批次未实现」，批次②③起转发核心能力）：成功响应 InputEvent（type=tap）
  const resTap = await client.request('input.tap', { serial: 'S1', x: 5, y: 6 });
  assert.equal(resTap.ok, true, `响应：${JSON.stringify(resTap).slice(0, 300)}`);
  assert.equal(resTap.data.type, 'tap');
  assert.equal(resTap.data.serial, 'S1');
  assert.match(resTap.data.id, /^in_/);

  // 契约清单之外的通道：结构化错误信封（SYS_INTERNAL_ERROR + details.channel / reason），不崩溃不断开
  const resUnknown = await client.request('nope.channel');
  assert.equal(resUnknown.ok, false);
  assert.equal(resUnknown.error.code, 'SYS_INTERNAL_ERROR');
  assert.equal(resUnknown.error.details.channel, 'nope.channel');
  assert.equal(resUnknown.error.details.reason, 'unknown-channel');

  // 结构化信封之后连接照常工作
  const resList = await client.request('devices.list');
  assert.equal(resList.ok, true);
});

test('客户端本地承载通道（dialog.* / clipboard.write / screen.save）：过渡码收窄说明信封，连接不断开', async () => {
  const { client } = await startWithClient();
  for (const [channel, payload] of [
    ['dialog.openFile', { multiple: true }],
    ['dialog.openDirectory', {}],
    ['dialog.saveFile', { defaultName: 'x.txt', content: 'hi' }],
    ['clipboard.write', { text: '片段' }],
    ['screen.save', { png: 'aGVsbG8=', suggestedName: 'shot.png' }],
  ]) {
    const res = await client.request(channel, payload);
    assert.equal(res.ok, false, `${channel} 应回结构化说明`);
    // 契约 §2.4 / §5 的模块命名空间过渡码：批次②③后使用收窄到唯一不由 sidecar 承载的一族（复核点 3 口径）
    assert.equal(res.error.code, 'WINUI_CHANNEL_NOT_IMPLEMENTED');
    assert.equal(res.error.details.channel, channel);
    assert.equal(res.error.details.reason, 'host-local-channel');
    assert.match(res.error.message, /客户端本地/);
  }
  // 说明信封不影响连接
  const res = await client.request('devices.list');
  assert.equal(res.ok, true);
});

test('stdout 纪律：整轮通道会话期间 stdout 恒为空，日志只走 stderr（WC-05 同款）', async () => {
  const { sidecar, client } = await startWithClient();
  await client.request('devices.list');
  await client.request('settings.get');
  await client.request('nope.channel');
  assert.equal(sidecar.stdoutText(), '', 'stdout 须恒为空');
  assert.ok(sidecar.stderrText().includes('listening port='), 'stderr 须有启动横幅');
});
