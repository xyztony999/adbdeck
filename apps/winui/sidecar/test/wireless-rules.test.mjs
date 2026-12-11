// 已配对设备在线判定（wireless-rules）：serial 或解析地址（mDNS 自动连接的传输）命中即在线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { addressOf, isOnlineAddress, toPairedViews, compareByLastConnected } = require('../lib/wireless-rules.js');

const online = (serial, address) => ({ serial, ...(address ? { address } : {}), transport: 'tcp', state: 'device' });

test('wireless-rules：host:port 等于某在线 tcp 设备的 serial 即在线', () => {
  assert.equal(addressOf('192.168.1.8', 5555), '192.168.1.8:5555');
  assert.equal(isOnlineAddress('192.168.1.8', 5555, [online('192.168.1.8:5555')]), true);
  assert.equal(isOnlineAddress('192.168.1.8', 5556, [online('192.168.1.8:5555')]), false);
});

test('wireless-rules：mDNS 自动连接的传输按解析地址判在线（serial 是服务名）', () => {
  const mdns = online('adb-0123abcd-ggPBG4._adb-tls-connect._tcp', '192.168.10.22:38251');
  assert.equal(isOnlineAddress('192.168.10.22', 38251, [mdns]), true);
  // 只按 serial 匹配不到（服务名不是 ip:port）——这正是回归点
  assert.notEqual(mdns.serial, addressOf('192.168.10.22', 38251));
});

test('wireless-rules：非 device 态 / 非 tcp 传输不算在线', () => {
  assert.equal(isOnlineAddress('192.168.1.8', 5555, [{ serial: '192.168.1.8:5555', transport: 'tcp', state: 'offline' }]), false);
  assert.equal(isOnlineAddress('192.168.1.8', 5555, [{ serial: '192.168.1.8:5555', transport: 'usb', state: 'device' }]), false);
});

test('wireless-rules：toPairedViews 标注 online 并按上次连接倒序', () => {
  const list = [
    { id: 'prd_a', host: '192.168.1.8', port: 5555, lastConnectedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'prd_b', host: '192.168.10.22', port: 38251, lastConnectedAt: '2026-12-10T00:00:00.000Z' },
  ];
  const views = toPairedViews(list, [online('192.168.10.22:38251')]);
  assert.deepEqual(views.map((v) => v.id), ['prd_b', 'prd_a']);
  assert.deepEqual(views.map((v) => v.online), [true, false]);
  // 比较器返回时间差：较旧的排后面
  assert.ok(compareByLastConnected(list[0], list[1]) > 0);
  assert.ok(compareByLastConnected(list[1], list[0]) < 0);
});
