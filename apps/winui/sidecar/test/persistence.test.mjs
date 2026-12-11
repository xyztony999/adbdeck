// 持久化迁移收尾测试（批次②③）：settings.json 写路径（含损坏备份重建的写路径口径）、
// paired-devices.json（P-11 只存连接地址 / INV-13 同地址至多一条 / IPC-13 online 实时计算）。
// 全部指向临时 configDir，绝不写真实用户目录（WC-04）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTempDir, startSidecar, cleanupAll, connectHubClient, WIRELESS_HOST, WIRELESS_PORT } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

async function startWithClient(options = {}) {
  const sidecar = await startSidecar(options);
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });
  return { sidecar, discovery, client };
}

const readJson = (sidecar, name) => JSON.parse(readFileSync(join(sidecar.configDir, name), 'utf8'));
const exists = (sidecar, name) => existsSync(join(sidecar.configDir, name));

test('损坏的 settings.json：纯读通道只回默认值 + warning（批次①并存期口径，不备份不重建）', async () => {
  const { sidecar, client } = await startWithClient({ files: [['settings.json', '{ not json']] });
  const res = await client.request('settings.get');
  assert.equal(res.ok, true);
  assert.equal(res.data.adbPath, null);
  assert.equal(res.warning.code, 'CFG_STORE_CORRUPT');
  // 文件原样保留（不改名、不重建）——并存期不与 Electron 的写路径互相搬动文件
  assert.equal(readFileSync(join(sidecar.configDir, 'settings.json'), 'utf8'), '{ not json');
  assert.deepEqual(readdirSync(sidecar.configDir).filter((n) => n.startsWith('settings.json.corrupt')), []);
  void sidecar;
});

test('损坏的 settings.json：写路径（settings.update）按 Electron config-store 同口径备份 .corrupt-<ts> 后重建', async () => {
  const { sidecar, client } = await startWithClient({ files: [['settings.json', 'garbage{{']] });
  const res = await client.request('settings.update', { patch: { locale: 'en-US' } });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  // 写入的是「重建后的默认值 + patch」
  const onDisk = readJson(sidecar, 'settings.json');
  assert.equal(onDisk.locale, 'en-US');
  assert.equal(onDisk.adbPath, null);
  // 损坏原件已改名备份
  const corrupts = readdirSync(sidecar.configDir).filter((n) => /^settings\.json\.corrupt-\d{14}$/.test(n));
  assert.equal(corrupts.length, 1, `须恰有一个损坏备份：${readdirSync(sidecar.configDir).join(', ')}`);
  assert.equal(readFileSync(join(sidecar.configDir, corrupts[0]), 'utf8'), 'garbage{{');
});

test('pairedDevices.save / list：upsert（同地址更新）、P-11 只存连接地址、IPC-13 online 实时计算', async () => {
  const { client } = await startWithClient();
  // 新建
  const saved = await client.request('pairedDevices.save', {
    host: WIRELESS_HOST,
    port: WIRELESS_PORT,
    connectionMode: 'wireless_tcpip',
    alias: '口袋设备',
  });
  assert.equal(saved.ok, true, `响应：${JSON.stringify(saved)}`);
  assert.match(saved.data.id, /^prd_/);
  assert.equal(saved.data.alias, '口袋设备');
  assert.equal(saved.data.pairedAt, null, 'wireless_tcpip 记录 pairedAt 为 null');
  assert.equal(saved.data.lastConnectedAt, null);

  // 同 host:port 再保存 → 更新同一条（upsert，I-14）
  const again = await client.request('pairedDevices.save', { host: WIRELESS_HOST, port: WIRELESS_PORT, connectionMode: 'wireless_tcpip' });
  assert.equal(again.ok, true);
  assert.equal(again.data.id, saved.data.id);
  // 未传 alias 时保留原值
  assert.equal(again.data.alias, '口袋设备');

  const list = await client.request('pairedDevices.list');
  assert.equal(list.ok, true);
  assert.equal(list.data.length, 1);
  assert.equal(list.data[0].online, false, '当前列表只有 S1（usb）→ 不在线');

  // 连接后 online 实时变为 true
  const conn = await client.request('devices.connect', { host: WIRELESS_HOST, port: WIRELESS_PORT });
  assert.equal(conn.ok, true);
  const list2 = await client.request('pairedDevices.list');
  assert.equal(list2.data[0].online, true, 'host:port 已是 state=device 的 tcp 设备 → online');
});

test('paired-devices.json 落盘形态：恰为 PairedDevice 的 7 字段（配对码 / 二维码密码 / 配对端口永不落盘，P-11 / INV-13）', async () => {
  const { sidecar, client } = await startWithClient();
  const saved = await client.request('pairedDevices.save', {
    host: WIRELESS_HOST,
    port: WIRELESS_PORT,
    connectionMode: 'wireless_pairing',
    pairedAt: '2026-12-10T10:00:00.000Z',
  });
  assert.equal(saved.ok, true);
  const onDisk = readJson(sidecar, 'paired-devices.json');
  assert.equal(Array.isArray(onDisk), true);
  assert.equal(onDisk.length, 1);
  assert.deepEqual(
    Object.keys(onDisk[0]).sort(),
    ['alias', 'connectionMode', 'host', 'id', 'lastConnectedAt', 'pairedAt', 'port'],
    'P-11：只存连接地址与别名等用户配置，无 pairingCode / qrPassword / pairingPort',
  );
});

test('pairedDevices.save 取值校验：非法 host / port / connectionMode → CFG_PROFILE_VALIDATE_FAILED（details.field）', async () => {
  const { client } = await startWithClient();
  const badHost = await client.request('pairedDevices.save', { host: '不合法 host', port: 5556, connectionMode: 'wireless_tcpip' });
  assert.equal(badHost.ok, false);
  assert.equal(badHost.error.code, 'CFG_PROFILE_VALIDATE_FAILED');
  assert.equal(badHost.error.details.field, 'host');
  const badPort = await client.request('pairedDevices.save', { host: '192.168.1.10', port: 0, connectionMode: 'wireless_tcpip' });
  assert.equal(badPort.error.details.field, 'port');
  const badMode = await client.request('pairedDevices.save', { host: '192.168.1.10', port: 5556, connectionMode: 'usb' });
  assert.equal(badMode.error.details.field, 'connectionMode');
  // 类型错误（port 不是整数）→ SYS_ARG_INVALID（与取值错误分码，契约 v1.3）
  const badType = await client.request('pairedDevices.save', { host: '192.168.1.10', port: '5556', connectionMode: 'wireless_tcpip' });
  assert.equal(badType.ok, false);
  assert.equal(badType.error.code, 'SYS_ARG_INVALID');
});

test('pairedDevices.save：编辑成另一条记录的地址 → CFG_PROFILE_VALIDATE_FAILED(reason=address_in_use)；编辑不存在的 id → CFG_PROFILE_NOT_FOUND', async () => {
  const { client } = await startWithClient();
  const a = await client.request('pairedDevices.save', { host: '192.168.1.10', port: 5556, connectionMode: 'wireless_tcpip' });
  const b = await client.request('pairedDevices.save', { host: '192.168.1.20', port: 7777, connectionMode: 'wireless_tcpip' });
  const dup = await client.request('pairedDevices.save', { id: b.data.id, host: '192.168.1.10', port: 5556, connectionMode: 'wireless_tcpip' });
  assert.equal(dup.ok, false);
  assert.equal(dup.error.code, 'CFG_PROFILE_VALIDATE_FAILED');
  assert.equal(dup.error.details.reason, 'address_in_use');
  const ghost = await client.request('pairedDevices.save', { id: 'prd_missing', host: '192.168.1.30', port: 8888, connectionMode: 'wireless_tcpip' });
  assert.equal(ghost.ok, false);
  assert.equal(ghost.error.code, 'CFG_PROFILE_NOT_FOUND');
  void a;
});

test('pairedDevices.delete：删除幂等成功（已不存在不报错），文件随之更新', async () => {
  const { sidecar, client } = await startWithClient();
  const saved = await client.request('pairedDevices.save', { host: '192.168.1.10', port: 5556, connectionMode: 'wireless_tcpip' });
  const del = await client.request('pairedDevices.delete', { id: saved.data.id });
  assert.equal(del.ok, true);
  assert.deepEqual(readJson(sidecar, 'paired-devices.json'), []);
  const again = await client.request('pairedDevices.delete', { id: saved.data.id });
  assert.equal(again.ok, true, '已不存在时幂等成功');
});

test('pairedDevices.connect：已在线 → 直接返回 state=device（不发 adb connect）；离线 → 连接 + 更新 lastConnectedAt', async () => {
  const { sidecar, client } = await startWithClient();
  const saved = await client.request('pairedDevices.save', { host: WIRELESS_HOST, port: WIRELESS_PORT, connectionMode: 'wireless_tcpip' });
  // 先手动连接（模拟已在别处连接）
  const manual = await client.request('devices.connect', { host: WIRELESS_HOST, port: WIRELESS_PORT });
  assert.equal(manual.ok, true);
  // 已在线：pairedDevices.connect 不再发 adb（FakeRunner 的 connect handler 只会再次置位，无法区分——
  // 以响应形态断言：state=device 且设备视图 online=true）
  const res = await client.request('pairedDevices.connect', { id: saved.data.id });
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.result.state, 'device');
  assert.equal(res.data.device.online, true);

  // 断开后重连路径：断开 → pairedDevices.connect（走 core.devices.connect）→ lastConnectedAt 被更新
  await client.request('devices.disconnect', { host: WIRELESS_HOST, port: WIRELESS_PORT });
  const res2 = await client.request('pairedDevices.connect', { id: saved.data.id });
  assert.equal(res2.ok, true);
  assert.equal(res2.data.result.state, 'device');
  const list = await client.request('pairedDevices.list');
  const view = list.data.find((p) => p.id === saved.data.id);
  assert.ok(view.lastConnectedAt, '连接成功后更新 lastConnectedAt');
  assert.ok(!Number.isNaN(Date.parse(view.lastConnectedAt)));
});

test('pairedDevices.connect 不存在的 id → CFG_PROFILE_NOT_FOUND', async () => {
  const { client } = await startWithClient();
  const res = await client.request('pairedDevices.connect', { id: 'prd_missing' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'CFG_PROFILE_NOT_FOUND');
});

test('pairedDevices.refreshPort：发现到同 host 的连接服务 → updated=true 回写新端口；发现不到 → updated=false 不报错', async () => {
  const { sidecar, client } = await startWithClient();
  // 记录的端口故意写错（过期端口），刷新应回写 FakeDgram 应答里的 37123
  const saved = await client.request('pairedDevices.save', { host: '192.168.1.23', port: 1, connectionMode: 'wireless_tcpip' });
  // refreshPort 固定 5 s 发现窗口（O-6a）：窗口结束才返回，请求超时须大于 5 s
  const pending = client.request('pairedDevices.refreshPort', { id: saved.data.id }, { timeoutMs: 9000 });
  await client.waitForFrame((f) => f.type === 'event.pairing' && f.event.state === 'discovering', 5000);
  writeFileSync(join(sidecar.configDir, 'wireless-mdns.trigger'), 'go', 'utf8');
  const res = await pending;
  assert.equal(res.ok, true, `响应：${JSON.stringify(res)}`);
  assert.equal(res.data.updated, true);
  assert.equal(res.data.port, 37123);
  assert.equal(res.data.device.port, 37123);
  assert.equal(res.data.unavailable, false);
  const onDisk = readJson(sidecar, 'paired-devices.json');
  assert.equal(onDisk[0].port, 37123, '原子写回 port');
});

test('pairedDevices.refreshPort：发现不到（不注入 mDNS）→ updated=false、port 原值、不报错', async () => {
  const { client } = await startWithClient();
  const saved = await client.request('pairedDevices.save', { host: '192.168.1.99', port: 5556, connectionMode: 'wireless_tcpip' });
  const res = await client.request('pairedDevices.refreshPort', { id: saved.data.id }, { timeoutMs: 9000 });
  assert.equal(res.ok, true);
  assert.equal(res.data.updated, false);
  assert.equal(res.data.port, 5556);
});

test('pairedDevices.list 文件损坏：warning + 空列表（INV-10：备份 + 重建——sidecar 新承载，Electron 同口径）', async () => {
  const { sidecar, client } = await startWithClient({ files: [['paired-devices.json', '[{"id":']] });
  const res = await client.request('pairedDevices.list');
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, []);
  assert.equal(res.warning.code, 'CFG_STORE_CORRUPT');
  const corrupts = readdirSync(sidecar.configDir).filter((n) => /^paired-devices\.json\.corrupt-\d{14}$/.test(n));
  assert.equal(corrupts.length, 1, '损坏文件已改名备份');
  assert.deepEqual(readJson(sidecar, 'paired-devices.json'), [], '重建为空清单');
});

test('settings.json 读失败（目录冒充文件 → 非 ENOENT）：启动降级为自动探测不退出（Electron index.ts 同口径），通道宿主存活', async () => {
  // settings.json 用目录冒充：readFile 抛非 ENOENT（EISDIR/EACCES，平台而异）→ getSettings 抛 SYS_INTERNAL_ERROR
  const configDir = makeTempDir('settings-dir');
  mkdirSync(join(configDir, 'settings.json'), { recursive: true });
  const sidecar = await startSidecar({ configDir });
  // startSidecar 已等发现文件 + 启动横幅：走到这里即宿主未因读失败退出（修复前 exit(1)）
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });
  // 不依赖核心的通道可用（hub.status 不经核心）
  const hub = await client.request('hub.status');
  assert.equal(hub.ok, true);
  assert.equal(hub.data.status, 'listening');
  // settings.get 通道本身按错误信封返回（与 Electron 的 deps.config.getSettings() 抛错路径一致）
  const res = await client.request('settings.get');
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'SYS_INTERNAL_ERROR');
  // stderr 记录了降级原因，stdout 恒为空
  assert.ok(sidecar.stderrText().includes('读取设置失败，以自动探测继续'));
  assert.equal(sidecar.stdoutText(), '');
});

test('devices.select 在 rememberLastDevice=false 时不写 lastSerial（迁移源 devices.ts 同款）', async () => {
  const { sidecar, client } = await startWithClient();
  await client.request('settings.update', { patch: { rememberLastDevice: false } });
  const res = await client.request('devices.select', { serial: 'S1' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, { serial: 'S1' });
  const onDisk = readJson(sidecar, 'settings.json');
  assert.equal(onDisk.lastSerial, null, 'rememberLastDevice=false 时不持久化');
});
