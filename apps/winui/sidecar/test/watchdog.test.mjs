// ④ 父进程看门狗（D-C4：父进程消失 → sidecar 自杀）。
// 判定语义：POSIX 口径「process.ppid 变为 1 即退出」+ Windows 兜底「初始 ppid 已不存在（ESRCH）即退出」
// （Windows 无 PID 1 重挂——本客户端唯一目标平台 R-C4；两分支都覆盖，见 lib/watchdog.js 头注）。
// 测试形态：判定纯函数分支 + startWatchdog 真实计时器的注入式集成（getCurrentPpid / alive 可注入）。
// 「真实父进程死亡」的端到端在本沙箱环境不可执行：环境对进程树施加 kill-on-close job 对象，
// 父进程退出瞬间其全部后代被强杀（已探针验证：孙进程在父退出后立即 ESRCH，detached: true 亦然），
// sidecar 走不到看门狗分支；真实环境（WinUI 客户端拉起）无此限制，且 D-C4 为双保险
// （客户端正常退出时自行 kill + 删发现文件）。见批次结果 deviations。
import test from 'node:test';
import assert from 'node:assert/strict';
import { isOrphaned, isProcessAlive, startWatchdog, stdinLooksLikePipe } from '../lib/watchdog.js';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** 构造 fstat 形状的假 stat（实测口径见 lib/watchdog.js stdinLooksLikePipe 注释） */
const fakeStat = ({ fifo = false, chr = false, file = false, dir = false, sock = false }) => ({
  isFIFO: () => fifo,
  isCharacterDevice: () => chr,
  isFile: () => file,
  isDirectory: () => dir,
  isSocket: () => sock,
});

test('stdinLooksLikePipe：posix 管道（FIFO）武装；win32 匿名管道（无 S_IF* 标志，实测 mode 4096）武装', () => {
  assert.equal(stdinLooksLikePipe(fakeStat({ fifo: true })), true, 'posix 管道');
  assert.equal(stdinLooksLikePipe(fakeStat({})), true, 'win32 匿名管道：四类都不是');
});

test('stdinLooksLikePipe：TTY / NUL（字符设备）、重定向文件、目录、socket 不武装', () => {
  assert.equal(stdinLooksLikePipe(fakeStat({ chr: true })), false, 'NUL 设备 / 控制台');
  assert.equal(stdinLooksLikePipe(fakeStat({ file: true })), false, '重定向文件');
  assert.equal(stdinLooksLikePipe(fakeStat({ dir: true })), false, '目录');
  assert.equal(stdinLooksLikePipe(fakeStat({ sock: true })), false, 'socket 不按管道处理');
  assert.equal(stdinLooksLikePipe(null), false, 'fstat 失败（无效句柄）不武装');
  assert.equal(stdinLooksLikePipe({}), false, '非 fstat 形状不武装');
});

test('isOrphaned：ppid 变化即孤儿（POSIX 口径）', () => {
  const alive = () => true;
  assert.equal(isOrphaned({ initialPpid: 100, currentPpid: 100, alive }), false);
  assert.equal(isOrphaned({ initialPpid: 100, currentPpid: 1, alive }), true, 'ppid 变为 1 → 孤儿');
  assert.equal(isOrphaned({ initialPpid: 100, currentPpid: 4242, alive }), true, 'ppid 变为任意值 → 孤儿');
});

test('isOrphaned：ppid 未变但父进程已不存在（ESRCH）→ 孤儿；EPERM → 视为仍存活', () => {
  assert.equal(isOrphaned({ initialPpid: 100, currentPpid: 100, alive: () => false }), true);
  assert.equal(isOrphaned({ initialPpid: 100, currentPpid: 100, alive: () => true }), false);
  assert.equal(isProcessAlive(process.pid), true, '自身存活');
});

test('startWatchdog：POSIX 分支——注入 ppid 变为 1 后，onOrphaned 恰触发一次且计时器自停', async () => {
  let currentPpid = 4242;
  let fired = 0;
  const wd = startWatchdog({
    intervalMs: 20,
    initialPpid: 4242,
    getCurrentPpid: () => currentPpid,
    alive: () => true,
    onOrphaned: () => {
      fired += 1;
    },
  });
  await delay(80);
  assert.equal(fired, 0, '父进程在世期间不触发');
  currentPpid = 1; // 模拟父进程死亡后的重挂
  const deadline = Date.now() + 1500;
  while (fired === 0 && Date.now() < deadline) await delay(10);
  assert.equal(fired, 1, `看门狗应触发一次，实际 ${fired}`);
  await delay(80);
  assert.equal(fired, 1, '触发后计时器自停，不再触发');
  wd.stop();
});

test('startWatchdog：Windows 分支——ppid 不变但父进程消失（ESRCH），同样触发', async () => {
  let parentExists = true;
  let fired = 0;
  const wd = startWatchdog({
    intervalMs: 20,
    initialPpid: 4242,
    getCurrentPpid: () => 4242,
    alive: () => parentExists,
    onOrphaned: () => {
      fired += 1;
    },
  });
  await delay(80);
  assert.equal(fired, 0);
  parentExists = false; // 模拟 kill(initialPpid, 0) 报 ESRCH
  const deadline = Date.now() + 1500;
  while (fired === 0 && Date.now() < deadline) await delay(10);
  assert.equal(fired, 1);
  wd.stop();
});

test('startWatchdog：真实进程上下文——测试进程在世期间不误触发（默认取 process.ppid）', async () => {
  let fired = 0;
  const wd = startWatchdog({ intervalMs: 25, onOrphaned: () => (fired += 1) });
  await delay(100);
  assert.equal(fired, 0, '父进程（测试运行器）在世期间看门狗保持沉默');
  wd.stop();
});
