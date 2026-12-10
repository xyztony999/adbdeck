// ① sidecar 启动写发现文件且内容正确（api-client-winui §2.2 / WC-03：只写用户配置目录——测试指向临时目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { startSidecar, cleanupAll } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

test('启动写 hub-winui.json：内容恰为 { port, token, pid, startedAt }，横幅含实际端口，stdout 恒为空', async () => {
  const sidecar = await startSidecar();

  const discovery = sidecar.readDiscovery();
  // 契约 §2.2 的字段集恰好是这四个（与 Electron hub.json 的 protocol 字段隔离，D-C3）
  assert.deepEqual(Object.keys(discovery).sort(), ['pid', 'port', 'startedAt', 'token']);
  assert.equal(typeof discovery.port, 'number');
  assert.ok(Number.isInteger(discovery.port) && discovery.port >= 1 && discovery.port <= 65535, `端口非法：${discovery.port}`);
  assert.equal(typeof discovery.token, 'string');
  assert.ok(discovery.token.length > 0, 'token 不得为空');
  assert.equal(discovery.pid, sidecar.pid, '发现文件 pid 须为 sidecar 进程');
  assert.ok(!Number.isNaN(Date.parse(discovery.startedAt)), `startedAt 须为 ISO：${discovery.startedAt}`);

  // 启动横幅（stderr）含实际端口；stdout 纪律：通道之外 stdout 恒为空
  const stderr = sidecar.stderrText();
  assert.ok(stderr.includes(`listening port=${discovery.port}`), `横幅未含实际端口：${stderr}`);
  assert.equal(sidecar.stdoutText(), '', 'stdout 必须恒为空');
});
