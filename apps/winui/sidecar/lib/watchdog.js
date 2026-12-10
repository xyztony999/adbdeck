// 父进程存活看门狗（api-client-winui §2.3 / D-C4：客户端崩溃后的孤儿自防，双保险之一）。
// 契约口径「每 5 s 检测 process.ppid 变为 1 即退出」是 POSIX 语义；Windows（本客户端唯一目标平台，R-C4）
// 没有 PID 1 重挂：父进程死后子进程的 InheritedFromUniqueProcessId 永不变化，process.ppid 不会变成 1。
// 因此判定实现为两个条件任一成立即视为孤儿（POSIX 上与契约口径完全一致；Windows 上由条件②兜底）：
//   ① process.ppid ≠ 启动时记录的初始 ppid（POSIX：重挂到 1 / 收割进程）；
//   ② 初始 ppid 已不存在（process.kill(pid, 0) 报 ESRCH；EPERM 视为仍存活——进程存在但属其他用户）。
'use strict';

/** 探测进程是否存活；EPERM = 存在但不可发信号 → 视为存活 */
const isProcessAlive = (pid, kill = process.kill) => {
  try {
    kill(pid, 0);
    return true;
  } catch (e) {
    return e && e.code === 'EPERM';
  }
};

/** 纯判定函数（可单测）：initialPpid 启动时记录的父 pid；currentPpid 当前 process.ppid */
const isOrphaned = ({ initialPpid, currentPpid, alive = isProcessAlive }) => currentPpid !== initialPpid || !alive(initialPpid);

/**
 * 启动周期检测。onOrphaned 只触发一次（触发后自停）。
 * @param {object} options
 * @param {number} [options.intervalMs] 检测周期，契约默认 5 000 ms
 * @param {number} [options.initialPpid] 缺省取启动时 process.ppid（测试可注入）
 * @param {() => number} [options.getCurrentPpid] 测试注入
 * @param {(pid: number) => boolean} [options.alive] 测试注入
 * @param {() => void} options.onOrphaned 判定为孤儿后的退出回调
 * @param {(message: string) => void} [options.log] stderr 日志
 */
const startWatchdog = (options) => {
  const intervalMs = options.intervalMs ?? 5000;
  const initialPpid = options.initialPpid ?? process.ppid;
  const getCurrentPpid = options.getCurrentPpid ?? (() => process.ppid);
  const alive = options.alive ?? isProcessAlive;
  const timer = setInterval(() => {
    let orphaned = false;
    try {
      orphaned = isOrphaned({ initialPpid, currentPpid: getCurrentPpid(), alive });
    } catch (e) {
      options.log?.(`[watchdog] 检测失败（本轮跳过）：${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (orphaned) {
      stop();
      options.log?.(`[watchdog] 父进程已消失（初始 ppid=${initialPpid}，当前 ppid=${getCurrentPpid()}），sidecar 自行退出`);
      options.onOrphaned();
    }
  }, intervalMs);
  timer.unref?.();
  const stop = () => clearInterval(timer);
  return { stop };
};

/**
 * stdin 是否为管道句柄（供 watchParentPipe 决定是否武装；参数注入便于单测）。
 * 判定口径（win32 与 posix 实测差异）：
 *   - posix：管道即 FIFO（isFIFO() true）；TTY 是字符设备；重定向文件是常规文件——均不武装；
 *   - win32：匿名管道的 fstat 无任何 S_IF* 标志（is*() 全 false，实测 mode=4096）→ 以「四类都不是」判为管道；
 *     NUL 设备 / 控制台是字符设备（实测 isCharacterDevice true）、重定向文件是常规文件——均不武装。
 */
const stdinLooksLikePipe = (stat) => {
  if (!stat || typeof stat.isFIFO !== 'function') return false;
  if (stat.isFIFO()) return true;
  const known = stat.isCharacterDevice() || stat.isFile() || stat.isDirectory() || stat.isSocket();
  return !known;
};

/**
 * 父进程侧 stdin 管道监视：只在 stdin 是管道句柄时武装。父进程退出（或主动关闭 stdin）时
 * 子进程读到 EOF——这是不依赖 pid 的进程级父进程死亡信号，弥补 kill(pid,0) 在 Windows 上
 * 「父 pid 被复用 → ESRCH 不会发生 → 看门狗漏判」的缺口（条件②的盲区）。
 * 不武装的场合（TTY、stdio 'ignore' 的 NUL 设备、重定向文件、.NET 未重定向 stdin 的继承句柄）静默跳过，
 * 回退到上方的 ESRCH 看门狗——武装与否对调用方透明。
 * @param {object} options
 * @param {() => void} options.onClosed EOF 后的回调（幂等：只触发一次）
 * @param {(message: string) => void} [options.log] stderr 日志
 * @returns {{ armed: boolean, stop(): void }}
 */
const watchParentPipe = (options) => {
  const onClosed = options.onClosed;
  let armed = false;
  try {
    armed = stdinLooksLikePipe(require('node:fs').fstatSync(0));
  } catch {
    armed = false;
  }
  if (!armed) return { armed: false, stop: () => undefined };

  const stdin = process.stdin;
  let stopped = false;
  const drain = () => undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stdin.off('data', drain);
    stdin.off('end', closed);
    stdin.off('close', closed);
  };
  const closed = () => {
    if (stopped) return;
    stopped = true;
    stop();
    options.log?.('[watchdog] 父进程侧 stdin 管道已关闭（EOF），视为父进程消亡');
    onClosed();
  };
  stdin.resume();
  stdin.on('data', drain);
  stdin.on('end', closed);
  stdin.on('close', closed);
  return { armed: true, stop };
};

module.exports = { isProcessAlive, isOrphaned, startWatchdog, watchParentPipe, stdinLooksLikePipe };
