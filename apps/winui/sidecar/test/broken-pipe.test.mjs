// stderr 管道断开后的自防（D-C4 孤儿自防的第三重信号；lib/logger.js 文件头第 1 条）。
// 场景：客户端进程退出 / 被 kill → sidecar 的 stderr 管道读端关闭 → 之后每次写 stderr 都 EPIPE。
// 修复前：EPIPE 冒成未捕获异常，异常处理器记日志又触发写——死循环刷盘（实测日志 2.4 GB）、事件循环被占满、
// 看门狗与 stdin 管道监视都轮不到执行，sidecar 成了占着发现文件的僵尸（新客户端复用它，请求全部超时）。
// 测试形态：真 sidecar 子进程，stderr 走管道；测试侧关掉读端，再用一条日志触发。
// 「真实父进程死亡」在本沙箱不可执行（见 watchdog.test.mjs 头注的 kill-on-close 限制），故以断管道等价模拟。
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { cleanupAll, startSidecar } from './helpers.mjs';

afterEach(cleanupAll);

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

test('stderr 管道断开：下一条日志触发自防退出，不进入 EPIPE 死循环', async () => {
  const s = await startSidecar({ pipeStderr: true });
  const logPath = join(s.configDir, 'logs', 'winui-sidecar.log');
  const sizeBefore = statSync(logPath).size;

  s.child.stderr.destroy();
  await delay(100);

  // 制造一条日志：token 不对的连接会被拒绝并记一行（[hub] 拒绝连接）
  const { port } = s.readDiscovery();
  await new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/hub?token=wrong`);
    socket.on('error', () => {});
    socket.on('close', () => resolve());
    setTimeout(resolve, 2000);
  });

  const code = await s.waitExit(8000);
  assert.equal(code, 0, '走的是正常关闭流程');
  const text = readFileSync(logPath, 'utf8');
  assert.match(text, /stderr 写入失败（EPIPE）/, '记下断管原因');
  assert.match(text, /关闭：stderr 管道断开/, '断管触发了关闭流程');
  assert.match(text, /\[sidecar\] 已退出/, '清理流程走完');
  assert.equal(text.split('未捕获异常').length - 1, 0, 'EPIPE 没有冒成未捕获异常');
  assert.ok(statSync(logPath).size - sizeBefore < 64 * 1024, '日志只多了几行，没有暴涨');
  assert.equal(s.discoveryExists(), false, '退出时删除发现文件');
});
