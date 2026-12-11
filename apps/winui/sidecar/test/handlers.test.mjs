// 全量通道转发测试（批次②③，D0 v1.1 / PRD §10）：每个通道的请求帧 → 响应帧 + 事件转发。
// 环回 ws + FakeRunner / FakeDgram 注入，绝不调真实 adb / 真实 UDP（P-06 / WC-04）。
// 载荷校验与错误信封沿用批次①口径；每通道的载荷 / 响应以 device-console-ipc v1.5 §4.4.2 为准。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { startSidecar, cleanupAll, connectHubClient, WIRELESS_HOST, WIRELESS_PORT } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

async function startWithClient(options = {}) {
  const sidecar = await startSidecar(options);
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });
  return { sidecar, discovery, client };
}

const readConfigJson = async (sidecar, name) => JSON.parse(await readFile(join(sidecar.configDir, name), 'utf8'));

// ---------- 环境与设置 ----------

test('env.detect：响应 AdbEnv（FakeRunner 的 version 输出 → ok / source=path）', async () => {
  const { client } = await startWithClient();
  const res = await client.request('env.detect');
  assert.equal(res.ok, true);
  assert.equal(res.data.ok, true);
  assert.match(res.data.version, /Android Debug Bridge version/);
  assert.equal(res.data.error, null);
});

test('settings.update：patch 语义写 settings.json，响应为归一后的 ClientConfig', async () => {
  const { sidecar, client } = await startWithClient();
  const res = await client.request('settings.update', { patch: { locale: 'en-US', rememberLastDevice: false, hubPort: 65535 } });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.locale, 'en-US');
  assert.equal(res.data.rememberLastDevice, false);
  assert.equal(res.data.hubPort, 65535);
  const onDisk = await readConfigJson(sidecar, 'settings.json');
  assert.equal(onDisk.locale, 'en-US');
  assert.equal(onDisk.adbPath, null, 'adbPath 不经 settings.update 修改');

  // 未知设置项 / 非法值 → SYS_ARG_INVALID
  const bad = await client.request('settings.update', { patch: { adbPath: 'C:\\x' } });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
  const badLocale = await client.request('settings.update', { patch: { locale: 'fr-FR' } });
  assert.equal(badLocale.ok, false);
  assert.equal(badLocale.error.details.field, 'locale');
});

test('env.setAdbPath：持久化 → O-7 重建核心 → 响应 env + 广播 event.env', async () => {
  const { sidecar, client } = await startWithClient();
  // 用临时目录内存在的常规文件（runner 夹具本身）作为 adbPath
  const adbPath = join(sidecar.configDir, '.runner-fixture.cjs');
  const res = await client.request('env.setAdbPath', { adbPath });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.env.ok, true);
  // 广播 event.env（重建后的探测结果）
  const frame = await client.waitForFrame((f) => f.type === 'event.env', 5000);
  assert.equal(frame.event.ok, true);
  // 重建后通道仍可用（devices.list 走新实例）
  const list = await client.request('devices.list');
  assert.equal(list.ok, true);
  // 写入 settings.json
  const onDisk = await readConfigJson(sidecar, 'settings.json');
  assert.equal(onDisk.adbPath, adbPath);

  // 路径不存在 → SYS_ARG_INVALID（不保存）
  const bad = await client.request('env.setAdbPath', { adbPath: 'C:\\definitely\\missing\\adb.exe' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
  assert.equal(bad.error.details.field, 'adbPath');
  const after = await readConfigJson(sidecar, 'settings.json');
  assert.equal(after.adbPath, adbPath, '失败路径不得改写已保存值');
});

test('app.info：version / coreVersion / nodeVersion / electron / platform（sidecar 无 Electron，electron 为空串）', async () => {
  const { client } = await startWithClient();
  const res = await client.request('app.info');
  assert.equal(res.ok, true);
  assert.equal(res.data.version, '0.1.0');
  assert.equal(res.data.coreVersion, '0.1.0');
  assert.equal(typeof res.data.nodeVersion, 'string');
  assert.equal(res.data.electron, '');
  assert.equal(res.data.platform, process.platform);
});

// ---------- 设备 ----------

test('devices.select：记住上次设备写 settings.lastSerial；null 清除', async () => {
  const { sidecar, client } = await startWithClient();
  const res = await client.request('devices.select', { serial: 'S1' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, { serial: 'S1' });
  const onDisk = await readConfigJson(sidecar, 'settings.json');
  assert.equal(onDisk.lastSerial, 'S1');

  const cleared = await client.request('devices.select', { serial: null });
  assert.deepEqual(cleared.data, { serial: null });
});

test('devices.connect：连接成功 → 响应 ConnectResult + event.pairing(connecting) + event.activity(connection)', async () => {
  const { client } = await startWithClient();
  const res = await client.request('devices.connect', { host: WIRELESS_HOST, port: WIRELESS_PORT });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.serial, `${WIRELESS_HOST}:${WIRELESS_PORT}`);
  assert.equal(res.data.state, 'device');
  const connecting = await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'connecting', 5000);
  assert.equal(connecting.event.host, WIRELESS_HOST);
  const activity = await client.waitForFrame((f) => f.type === 'event.activity' && f.event.type === 'connection', 5000);
  assert.equal(activity.event.payload.action, 'connect');
  assert.equal(activity.event.payload.ok, true);
});

test('devices.connect 失败：广播 event.pairing(failed) 且错误信封带核心码', async () => {
  const { client } = await startWithClient();
  // FakeRunner 未脚本化该地址的 connect → 兜底 exitCode 0 + 空 stdout → classifyConnectOutput 按 failed/空输出处理：
  // 核心抛 DEV_CONNECT_*；sidecar 只透传，不断开
  const res = await client.request('devices.connect', { host: '10.255.255.1', port: 1 });
  assert.equal(res.ok, false);
  assert.match(res.error.code, /^DEV_CONNECT_/);
  const failed = await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'failed', 5000);
  assert.equal(failed.event.host, '10.255.255.1');
  assert.equal(typeof failed.event.error.code, 'string');
  // 通道不断开
  const again = await client.request('devices.list');
  assert.equal(again.ok, true);
});

test('devices.disconnect：all / host+port 两形态；载荷校验缺 host → SYS_ARG_INVALID', async () => {
  const { client } = await startWithClient();
  const bad = await client.request('devices.disconnect', {});
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
  const res = await client.request('devices.disconnect', { all: true });
  assert.equal(res.ok, true);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.target, 'all');
});

test('devices.tcpip / devices.usb：载荷校验随迁（缺 serial → SYS_ARG_INVALID；端口范围随迁）', async () => {
  // Happy path 需要 waitReappear（10 s）真实等待，端到端用例只验证转发边界与校验（核心 suite 覆盖状态机）
  const { client } = await startWithClient();
  const noSerial = await client.request('devices.tcpip', {});
  assert.equal(noSerial.ok, false);
  assert.equal(noSerial.error.code, 'SYS_ARG_INVALID');
  assert.equal(noSerial.error.details.field, 'serial');
  const badPort = await client.request('devices.tcpip', { serial: 'S1', port: 80 });
  assert.equal(badPort.ok, false);
  const usbNoSerial = await client.request('devices.usb', {});
  assert.equal(usbNoSerial.ok, false);
  assert.equal(usbNoSerial.error.details.field, 'serial');
});

test('input.tap / swipe / text / key：透传核心 InputEvent（type / id 前缀），缺字段校验随迁', async () => {
  const { client } = await startWithClient();
  const tap = await client.request('input.tap', { serial: 'S1', x: 10, y: 20 });
  assert.equal(tap.ok, true);
  assert.equal(tap.data.type, 'tap');
  const swipe = await client.request('input.swipe', { serial: 'S1', fromX: 1, fromY: 2, toX: 3, toY: 4, durationMs: 250 });
  assert.equal(swipe.ok, true);
  assert.equal(swipe.data.type, 'swipe');
  const text = await client.request('input.text', { serial: 'S1', text: 'hello' });
  assert.equal(text.ok, true);
  assert.equal(text.data.type, 'text');
  const key = await client.request('input.key', { serial: 'S1', key: 'HOME' });
  assert.equal(key.ok, true);
  assert.equal(key.data.type, 'keyevent');
  // 活动事件 input（不含明文）到达
  const activity = await client.waitForFrame((f) => f.type === 'event.activity' && f.event.type === 'input', 5000);
  assert.equal(activity.event.payload.inputType, 'tap');
  const bad = await client.request('input.tap', { serial: 'S1', x: 'x', y: 1 });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
});

// ---------- 配对与无线 ----------

test('pair.start：配对码 6 位 → paired；广播 event.pairing pairing → paired + 活动事件 connection(pair)', async () => {
  const { client } = await startWithClient();
  const res = await client.request('pair.start', { host: WIRELESS_HOST, port: 5555, code: '123456' });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.status, 'paired');
  await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'pairing', 5000);
  const paired = await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'paired', 5000);
  assert.equal(paired.event.host, WIRELESS_HOST);
  const activity = await client.waitForFrame((f) => f.type === 'event.activity' && f.event.payload.action === 'pair', 5000);
  assert.equal(activity.event.payload.ok, true);
});

test('pair.start 配对码不是 6 位数字：SYS_ARG_INVALID（迁移源同款），不发 pairing 进度', async () => {
  const { client } = await startWithClient();
  const res = await client.request('pair.start', { host: WIRELESS_HOST, port: 5555, code: '12ab56' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'SYS_ARG_INVALID');
  assert.equal(res.error.details.field, 'code');
  assert.equal(client.frames.some((f) => f.type === 'event.pairing'), false, '校验失败不得发进度广播');
});

test('pair.prepare：二维码材料（name ASCII 化 ≤32、password 6 位、uri = WIFI:T:ADB;…;;），不落盘不广播', async () => {
  const { sidecar, client } = await startWithClient();
  const res = await client.request('pair.prepare');
  assert.equal(res.ok, true);
  assert.match(res.data.password, /^\d{6}$/);
  assert.ok(res.data.name.length > 0 && res.data.name.length <= 32);
  assert.equal(res.data.uri, `WIFI:T:ADB;S:${res.data.name};P:${res.data.password};;`);
  // 材料只在响应里：不广播；configDir 不因 pair.prepare 新增文件（settings.json / discovery / fixture 之外）
  const known = new Set(['settings.json', 'hub-winui.json', '.runner-fixture.cjs', 'logs', 'sidecar-stderr.log']);
  const extra = await readdir(sidecar.configDir);
  assert.deepEqual(extra.filter((n) => !known.has(n)), []);
});

test('wireless.discover：长驻调用以窗口内发现的服务 resolve；开始时广播 event.pairing(discovering)', async () => {
  const { sidecar, client } = await startWithClient();
  const pending = client.request('wireless.discover', { id: 'd1', services: ['connect'], timeoutMs: 1500, mode: 'window' });
  await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'discovering', 5000);
  writeFileSync(join(sidecar.configDir, 'wireless-mdns.trigger'), 'go', 'utf8');
  const res = await pending;
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.unavailable, false);
  const service = res.data.services.find((s) => s.serviceType === 'connect');
  assert.ok(service, `应发现 connect 服务：${JSON.stringify(res.data.services)}`);
  assert.equal(service.host, '192.168.1.23');
  assert.equal(service.port, 37123);
});

test('wireless.discoverCancel：取消进行中的发现（立即以已发现的部分 resolve）；无匹配 id → cancelled=false', async () => {
  const { client } = await startWithClient();
  const pending = client.request('wireless.discover', { id: 'd2', services: ['connect'], timeoutMs: 15000, mode: 'window' });
  await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'discovering', 5000);
  const cancelRes = await client.request('wireless.discoverCancel', { id: 'd2' });
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.data.cancelled, true);
  const res = await pending;
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.services, [], '取消时未发现任何服务 → 空列表');
  const nope = await client.request('wireless.discoverCancel', { id: 'no-such' });
  assert.equal(nope.data.cancelled, false, '幂等：无匹配的进行中发现返回 false');
});

test('wireless.discover：services 空数组非法 → SYS_ARG_INVALID；二维码等待（services=[pairing]+mode=first）→ 广播 waiting/method=qr', async () => {
  const { client } = await startWithClient();
  const bad = await client.request('wireless.discover', { id: 'd3', services: [] });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');

  const pending = client.request('wireless.discover', { id: 'd4', services: ['pairing'], timeoutMs: 300, mode: 'first' });
  const waiting = await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'waiting', 5000);
  assert.equal(waiting.event.method, 'qr');
  const res = await pending;
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.services, [], '无 mDNS 注入 → 空结果（不报错，INV-14）');
});

// ---------- 应用 ----------

test('apps.list：透传 AppListResult（items / partial）；scope 非法 → SYS_ARG_INVALID', async () => {
  const { client } = await startWithClient();
  const res = await client.request('apps.list', { serial: 'S1' });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  const pkgs = res.data.items.map((a) => a.package);
  assert.ok(pkgs.includes('com.example.alpha'));
  assert.ok(pkgs.includes('com.example.beta'));
  assert.equal(typeof res.data.partial, 'boolean');
  const bad = await client.request('apps.list', { serial: 'S1', scope: 'system' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
});

test('apps.install：多 apk 顺序执行 → AppOpResult[]（与 apkPaths 顺序一致）+ 活动事件 app(install)', async () => {
  const { sidecar, client } = await startWithClient();
  const apkA = join(sidecar.configDir, 'a.apk');
  const apkB = join(sidecar.configDir, 'b.apk');
  writeFileSync(apkA, 'apk-a');
  writeFileSync(apkB, 'apk-b');
  const res = await client.request('apps.install', { serial: 'S1', apkPaths: [apkA, apkB], replace: true });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.length, 2);
  assert.deepEqual(res.data.map((r) => r.action), ['install', 'install']);
  assert.equal(res.data[0].ok, true);
  const activity = await client.waitForFrame((f) => f.type === 'event.activity' && f.event.type === 'app' && f.event.payload.action === 'install', 5000);
  assert.equal(activity.event.payload.ok, true);
});

test('apps.uninstall / start / stop：透传 AppOpResult；label 缺 pkg → SYS_ARG_INVALID', async () => {
  const { client } = await startWithClient();
  const un = await client.request('apps.uninstall', { serial: 'S1', pkg: 'com.example.beta' });
  assert.equal(un.ok, true);
  assert.equal(un.data.action, 'uninstall');
  const start = await client.request('apps.start', { serial: 'S1', pkg: 'com.example.alpha' });
  assert.equal(start.ok, true, `响应：${JSON.stringify(start)}`);
  assert.equal(start.data.action, 'start');
  const stop = await client.request('apps.stop', { serial: 'S1', pkg: 'com.example.alpha' });
  assert.equal(stop.ok, true);
  assert.equal(stop.data.action, 'stop');
  const badLabel = await client.request('apps.label', { serial: 'S1' });
  assert.equal(badLabel.ok, false);
  assert.equal(badLabel.error.code, 'SYS_ARG_INVALID');
});

// ---------- 文件 ----------

test('files.list：目录浏览透传 FileListResult（FakeRunner 空 ls 输出 → 空清单）；缺 serial → SYS_ARG_INVALID', async () => {
  const { client } = await startWithClient();
  const res = await client.request('files.list', { serial: 'S1', path: '/sdcard' });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.path, '/sdcard');
  assert.deepEqual(res.data.entries, []);
  const bad = await client.request('files.list', {});
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
});

test('files.push：本地文件推送 → FileTransfer 终态 + event.transfer 广播（多选顺序）', async () => {
  const { sidecar, client } = await startWithClient();
  const src = join(sidecar.configDir, 'push-src.txt');
  writeFileSync(src, 'hello push');
  const res = await client.request('files.push', { serial: 'S1', localPaths: [src], remoteDir: '/sdcard' });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.length, 1);
  assert.equal(res.data[0].status, 'succeeded');
  assert.equal(res.data[0].direction, 'push');
  assert.match(res.data[0].id, /^ft_/);
  const frame = await client.waitForFrame((f) => f.type === 'event.transfer' && f.event.status === 'succeeded', 5000);
  assert.equal(frame.event.local, src);
  const bad = await client.request('files.push', { serial: 'S1', localPaths: [], remoteDir: '/sdcard' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
});

test('files.pull：远端拉取 → FileTransfer 终态 + event.transfer 广播', async () => {
  const { sidecar, client } = await startWithClient();
  const outDir = join(sidecar.configDir, 'pull-out');
  mkdirSync(outDir, { recursive: true });
  const res = await client.request('files.pull', { serial: 'S1', remotePath: '/sdcard/remote.bin', localDir: outDir });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.status, 'succeeded');
  assert.equal(res.data.direction, 'pull');
  const frame = await client.waitForFrame((f) => f.type === 'event.transfer' && f.event.status === 'succeeded' && f.event.direction === 'pull', 5000);
  assert.equal(frame.event.remote, '/sdcard/remote.bin');
});

// ---------- 命令 ----------

test('shell.run：长驻命令 → 响应终态 CommandRecord + event.command(start/chunk/state) + 活动事件 command', async () => {
  const { client } = await startWithClient();
  const res = await client.request('shell.run', { serial: 'S1', command: 'echo hello' });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.match(res.data.id, /^cmd_/);
  assert.equal(res.data.status, 'succeeded');
  assert.match(res.data.stdout, /hello/);

  const start = client.frames.find((f) => f.type === 'event.command' && f.event.kind === 'start');
  assert.ok(start, '须广播 kind=start（命令回显）');
  assert.equal(start.event.serial, 'S1');
  assert.equal(start.event.record.id, res.data.id, 'start 回显的 commandId 与终态一致');
  const state = await client.waitForFrame((f) => f.type === 'event.command' && f.event.kind === 'state', 5000);
  assert.equal(state.event.record.status, 'succeeded');
  const activity = await client.waitForFrame((f) => f.type === 'event.activity' && f.event.type === 'command', 5000);
  assert.equal(activity.event.payload.commandId, res.data.id);
});

test('shell.cancel：运行中命令经 AbortSignal 取消 → status=cancelled；空命令 → CMD_ARG_EMPTY', async () => {
  const { client } = await startWithClient();
  const pending = client.request('shell.run', { serial: 'S1', command: 'sleep long', timeoutMs: 10000 });
  const start = await client.waitForFrame((f) => f.type === 'event.command' && f.event.kind === 'start', 5000);
  const cancel = await client.request('shell.cancel', { commandId: start.event.commandId });
  assert.equal(cancel.ok, true);
  assert.equal(cancel.data, true);
  const record = await pending;
  assert.equal(record.ok, true);
  assert.equal(record.data.status, 'cancelled');
  const empty = await client.request('shell.run', { serial: 'S1', command: '   ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.error.code, 'CMD_ARG_EMPTY');
});

// ---------- 日志 ----------

test('logcat.start：长驻会话 → 日志行批量广播 event.logcat；stop → ended（endReason=stopped）', async () => {
  const { sidecar, client } = await startWithClient();
  const start = await client.request('logcat.start', { serial: 'S1' });
  assert.equal(start.ok, true, `响应：${JSON.stringify(start)}`);
  assert.match(start.data.id, /^log_/);
  assert.equal(start.data.endReason, null);

  writeFileSync(join(sidecar.configDir, 'logcat-lines.trigger'), 'go', 'utf8');
  const lines = await client.waitForFrame((f) => f.type === 'event.logcat' && Array.isArray(f.event.lines) && f.event.lines.length > 0, 6000);
  assert.equal(lines.event.sessionId, start.data.id);
  assert.equal(lines.event.lines[0].tag, 'Alpha');
  assert.equal(lines.event.lines[0].level, 'D');
  assert.equal(lines.event.dropped, 0);

  const stopped = await client.request('logcat.stop', { sessionId: start.data.id });
  assert.equal(stopped.ok, true);
  assert.equal(stopped.data.endReason, 'stopped');
  const ended = await client.waitForFrame((f) => f.type === 'event.logcat' && f.event.ended, 5000);
  assert.equal(ended.event.ended.endReason, 'stopped');
});

test('logcat.updateFilters：重建参数重启进程，会话 id 不变；未知 sessionId → SYS_ARG_INVALID', async () => {
  const { sidecar, client } = await startWithClient();
  const start = await client.request('logcat.start', { serial: 'S1' });
  const upd = await client.request('logcat.updateFilters', { sessionId: start.data.id, filters: { levelMin: 'W', keyword: 'Beta' } });
  assert.equal(upd.ok, true, `响应：${JSON.stringify(upd)}`);
  assert.equal(upd.data.id, start.data.id, '会话 id 不变');
  assert.deepEqual(upd.data.filters, { levelMin: 'W', keyword: 'Beta' });
  const bad = await client.request('logcat.updateFilters', { sessionId: 'log_missing', filters: {} });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'SYS_ARG_INVALID');
  // 过滤后仍能收到行（重启后的假进程可再次注入）
  writeFileSync(join(sidecar.configDir, 'logcat-lines.trigger'), 'go', 'utf8');
  const lines = await client.waitForFrame((f) => f.type === 'event.logcat' && f.event.lines?.some((l) => l.level === 'W'), 6000);
  assert.equal(lines.event.lines[0].tag, 'Beta');
});

test('logcat.stop 未知 id：幂等成功（stopped 的最小会话）', async () => {
  const { client } = await startWithClient();
  const res = await client.request('logcat.stop', { sessionId: 'log_unknown' });
  assert.equal(res.ok, true);
  assert.equal(res.data.id, 'log_unknown');
  assert.equal(res.data.endReason, 'stopped');
});

// ---------- 通道与工具 ----------

test('hub.status：{ port, connections, status }（不含 token，INV-12）；连接就绪 → 广播 event.hub', async () => {
  const { sidecar, discovery, client } = await startWithClient();
  const res = await client.request('hub.status');
  assert.equal(res.ok, true);
  assert.equal(res.data.port, discovery.port);
  assert.ok(res.data.connections >= 1);
  assert.equal(res.data.status, 'listening');
  assert.equal('token' in res.data, false, 'status 不含 token');
  // 自身 hello 就绪触发 emitStatus → event.hub 广播（含本连接）
  const hub = await client.waitForFrame((f) => f.type === 'event.hub', 5000);
  assert.equal(hub.event.status, 'listening');
  assert.equal(hub.event.port, discovery.port);
  void sidecar;
});

test('event.activity：截图活动事件（pngBase64 不入广播载荷——字节只走 invoke 响应）', async () => {
  const { client } = await startWithClient();
  await client.request('screen.capture', { serial: 'S1' });
  const frame = await client.waitForFrame((f) => f.type === 'event.activity' && f.event.type === 'screenshot', 5000);
  assert.equal(frame.event.source, 'client');
  assert.match(frame.event.payload.screenshotId, /^scr_/);
  assert.equal('pngBase64' in frame.event.payload, false, '广播载荷不携带字节');
  assert.equal('png' in frame.event.payload, false);
});
