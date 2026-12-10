// 事件广播：core.devices.track 变化 → event.devices 广播帧（试点只带 kind / device / at；契约 §2.4）。
// 触发方式：测试进程在配置目录写 emit-devices.trigger，注入的 FakeRunner 随即向 track-devices 假长驻进程
// 注入一份快照（S1 保留 + 新增 S2）→ 核心发 added 事件 → sidecar 广播。全程环回 + fake，无真机（P-06）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startSidecar, cleanupAll, connectHubClient } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

test('设备变化 → event.devices 广播帧：信封 v=1、event 恰含 kind/device/at', async () => {
  const sidecar = await startSidecar();
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });

  // 客户端就绪后再触发设备变化，保证广播不会先于订阅
  writeFileSync(join(sidecar.configDir, 'emit-devices.trigger'), 'go', 'utf8');

  const frame = await client.waitForFrame((f) => f.type === 'event.devices' && f.event?.device?.serial === 'S2', 6000);
  assert.equal(frame.v, 1);
  assert.equal(frame.type, 'event.devices');
  assert.match(frame.sentAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(Object.keys(frame.event).sort(), ['at', 'device', 'kind'], '试点载荷只带 kind / device / at');
  assert.equal(frame.event.kind, 'added');
  assert.equal(frame.event.device.serial, 'S2');
  assert.equal(frame.event.device.state, 'device');
  assert.ok(!Number.isNaN(Date.parse(frame.event.at)));
});

test('快照里未变化的设备不重复广播（同轮只有新增设备的 added）', async () => {
  const sidecar = await startSidecar();
  const discovery = sidecar.readDiscovery();
  const client = await connectHubClient({ port: discovery.port, token: discovery.token });
  writeFileSync(join(sidecar.configDir, 'emit-devices.trigger'), 'go', 'utf8');

  await client.waitForFrame((f) => f.type === 'event.devices' && f.event?.device?.serial === 'S2', 6000);
  // 给可能的重播留一个窗口，然后确认 S1 的 added 只出现一次（track 快照 diff：S1 未变化不发事件）
  await new Promise((r) => setTimeout(r, 300));
  const s1Frames = client.frames.filter((f) => f.type === 'event.devices' && f.event?.device?.serial === 'S1');
  assert.ok(s1Frames.length <= 1, `S1 的 added 事件不应重复：${JSON.stringify(s1Frames.map((f) => f.event))}`);
});
