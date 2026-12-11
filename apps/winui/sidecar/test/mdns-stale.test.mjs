// mDNS 记录过期后的同机双传输（2026-12-11 真机复现）：adb 服务自己经 TLS 连上手机（序列号是一长串服务名），
// 与客户端按地址连的那条并存；手机息屏后 `adb mdns services` 查不到它的地址。核心向设备本身补上地址后同机并入——
// 这里用真实 sidecar 进程 + 脚本化 FakeRunner（P-06：不调用真实 adb、不连真机）断言通道与广播两个口径都只剩一条。
// 夹具采集自同一台小米 M2102J2SC（Android 13）：`ip -o addr` 的原样输出，service.adb.tls.port 为空（厂商不写）。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ADDRESS_PROBE_COMMAND } from '@adbdeck/core';
import { cleanupAll, connectHubClient, startSidecar } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

const MDNS = 'adb-0123abcd-ggPBG4._adb-tls-connect._tcp';
const ADDRESS = '192.168.10.22:37051';
const PROBE_OUTPUT = [
  '__ADBDECK_ADDR__',
  '1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever preferred_lft forever',
  '21: wlan0    inet 192.168.10.22/24 brd 192.168.10.255 scope global wlan0\\       valid_lft forever preferred_lft forever',
  '__ADBDECK_PORT__',
  '',
  '',
].join('\n');

/** 夹具追加源码：mDNS 记录已过期（mdns services 为空）；withTwin=false 时 adb 里只有自动连接那一条 */
function staleMdnsSetup({ withTwin = true } = {}) {
  const lines = ['List of devices attached', `${MDNS} device product:thyme model:M2102J2SC device:thyme transport_id:15`];
  if (withTwin) lines.push(`${ADDRESS} device product:thyme model:M2102J2SC device:thyme transport_id:16`);
  return `
const staleLines = ${JSON.stringify(lines)};
runner.on('devices -l', () => ({ stdout: staleLines.join('\\n') + '\\n' }));
runner.on('mdns services', () => ({ stdout: 'List of discovered mdns services\\n' }));
runner.on(${JSON.stringify(`-s ${MDNS} shell ${ADDRESS_PROBE_COMMAND}`)}, () => {
  fs.appendFileSync(__dirname + '/probe-calls.log', 'x');
  return { stdout: ${JSON.stringify(PROBE_OUTPUT)} };
});
runner.on('disconnect ' + ${JSON.stringify(MDNS)}, () => ({ stdout: 'disconnected ' + ${JSON.stringify(MDNS)} + '\\n' }));
runner.on('disconnect 192.168.10.22:38251', () => ({ stdout: "error: no such device '192.168.10.22:38251'\\n", exitCode: 1 }));
// 跟踪触发：一帧完整列表（两条都在）+ 结束标记
const staleTrigger = __dirname + '/mdns-stale.trigger';
setInterval(() => {
  if (!fs.existsSync(staleTrigger)) return;
  fs.unlinkSync(staleTrigger);
  for (const p of runner.processes) {
    if (!p.args.includes('track-devices')) continue;
    p.emitLine('List of devices attached');
    p.emitLine(${JSON.stringify(`${ADDRESS}\tdevice`)});
    p.emitLine(${JSON.stringify(`${MDNS}\tdevice`)});
    p.emitLine('0000');
  }
}, 15).unref?.();
`;
}

const probeCalls = (sidecar) => {
  try {
    return readFileSync(join(sidecar.configDir, 'probe-calls.log'), 'utf8').length;
  } catch {
    return 0;
  }
};

test('devices.list / event.devices：mDNS 记录已过期的同机自动连接传输并入按地址连接的那条，通道与广播里都不出现服务名设备', async () => {
  const sidecar = await startSidecar({ runnerSetup: staleMdnsSetup() });
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });

  const res = await client.request('devices.list');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(
    res.data.map((d) => d.serial),
    [ADDRESS],
  );
  // 再查一次：地址已记住，不再向设备问
  await client.request('devices.list');
  assert.equal(probeCalls(sidecar), 1);

  // 跟踪进程就绪（tracking）后再触发：一帧列表里两条都在 → 只有按地址连接的那条发 added，服务名那条自始至终不出现
  await client.waitForFrame((f) => f.type === 'event.devices' && f.event?.kind === 'tracking', 6000);
  writeFileSync(join(sidecar.configDir, 'mdns-stale.trigger'), '');
  const added = await client.waitForFrame((f) => f.type === 'event.devices' && f.event?.kind === 'added' && f.event.device?.serial === ADDRESS, 5000);
  assert.equal(added.event.device.model, 'M2102J2SC');
  await new Promise((r) => setTimeout(r, 300));
  const deviceEvents = client.frames.filter((f) => f.type === 'event.devices');
  assert.equal(
    deviceEvents.some((f) => f.event.device?.serial === MDNS),
    false,
    `服务名那条不该出现：${JSON.stringify(deviceEvents)}`,
  );
});

test('devices.list / devices.disconnect：只有自动连接这一条且 mDNS 记录已过期时地址取自设备（只有主机）；按地址断开会一并按服务名断开', async () => {
  const sidecar = await startSidecar({ runnerSetup: staleMdnsSetup({ withTwin: false }) });
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });

  const res = await client.request('devices.list');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(
    res.data.map((d) => [d.serial, d.address]),
    [[MDNS, '192.168.10.22']],
  );

  // adb 只认 host:port：自动连接那条按服务名断掉，再按地址断得到「no such device」按幂等成功
  const off = await client.request('devices.disconnect', { host: '192.168.10.22', port: 38251 });
  assert.equal(off.ok, true, JSON.stringify(off));
  assert.equal(off.data.ok, true);
  assert.equal(off.data.target, '192.168.10.22:38251');
});
