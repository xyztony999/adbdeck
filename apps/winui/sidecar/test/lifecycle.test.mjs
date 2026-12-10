// ⑤ 优雅退出删发现文件（契约 §2.2「退出时删除」/ §2.3 生命周期表）。
// 触发用 --quit-after（测试专用参数）：与生产等价的优雅关闭路径（关服务端连接 → 删发现文件 → dispose 核心）。
// 注：Windows 的 kill 是硬终止，进程内清理钩子不会执行——生产上 sidecar 的清理靠看门狗（watchdog.test.mjs 的
// 真实父进程死亡路径）与客户端自身的发现文件删除（D-C4 双保险），POSIX 上另有 SIGINT/SIGTERM。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { startSidecar, cleanupAll } from './helpers.mjs';

test.afterEach(async () => {
  await cleanupAll();
});

test('--quit-after 到期：退出码 0、发现文件删除、stderr 记录关闭过程、stdout 恒为空', async () => {
  const sidecar = await startSidecar({ extraArgs: ['--quit-after', '400'] });

  assert.ok(sidecar.discoveryExists(), '退出前发现文件已写出');
  const code = await sidecar.waitExit(8000);
  assert.equal(code, 0, `优雅退出码须为 0，实际 ${code}`);
  assert.equal(existsSync(sidecar.discoveryPath()), false, '发现文件须已删除');

  const stderr = sidecar.stderrText();
  assert.ok(stderr.includes('[sidecar] 关闭'), 'stderr 须记录关闭原因');
  assert.ok(stderr.includes('[sidecar] 已退出'), 'stderr 须记录关闭完成');
  assert.equal(sidecar.stdoutText(), '', 'stdout 须恒为空');
});

test('启动横幅在优雅退出后仍可在 stderr 完整回放（含实际端口）', async () => {
  const sidecar = await startSidecar({ extraArgs: ['--quit-after', '400'] });
  const discovery = sidecar.readDiscovery();
  await sidecar.waitExit(8000);
  const stderr = sidecar.stderrText();
  assert.ok(stderr.includes(`listening port=${discovery.port}`), '横幅含实际端口');
  assert.ok(stderr.includes(`discovery=${sidecar.discoveryPath()}`), '横幅含发现文件路径');
});

test('stdin 管道监视（win32 无 PID 重挂下的父进程死亡信号）：管道 EOF → 优雅退出 + 删发现文件', async () => {
  const sidecar = await startSidecar({ pipeStdin: true });
  const stderr = sidecar.stderrText();
  assert.ok(stderr.includes('父进程管道监视已武装'), `stdin 为管道时须武装：${stderr.slice(-300)}`);

  sidecar.child.stdin.end();
  const code = await sidecar.waitExit(8000);
  assert.equal(code, 0, `管道 EOF 触发的优雅退出码须为 0，实际 ${code}`);
  assert.equal(existsSync(sidecar.discoveryPath()), false, '发现文件须已删除');
  const finalStderr = sidecar.stderrText();
  assert.ok(finalStderr.includes('stdin 管道关闭'), 'stderr 须记录管道触发原因');
  assert.equal(sidecar.stdoutText(), '', 'stdout 须恒为空');
});
