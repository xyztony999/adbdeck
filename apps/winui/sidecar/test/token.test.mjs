// ③ token 错误 → 连接被 4001 断开（WC-03：token 校验失败断开；迁移自 hub-server.ts 的拒绝语义）。
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startSidecar, cleanupAll } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

test('错误 token：握手后立即被 4001 关闭，收不到任何帧', async () => {
  const sidecar = await startSidecar();
  const discovery = sidecar.readDiscovery();

  const closed = new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${discovery.port}/hub?token=${encodeURIComponent('wrong-token')}`);
    let sawMessage = false;
    socket.on('message', () => {
      sawMessage = true;
    });
    socket.on('close', (code) => resolve({ code, sawMessage }));
  });

  const result = await Promise.race([
    closed,
    new Promise((_, reject) => setTimeout(() => reject(new Error('连接未被 4001 关闭（5 s 超时）')), 5000)),
  ]);
  assert.equal(result.code, 4001, `关闭码须为 4001（token rejected），实际 ${result.code}`);
  assert.equal(result.sawMessage, false, '被拒连接不应收到任何帧');
});
