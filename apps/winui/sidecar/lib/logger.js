// sidecar 日志：stderr + <configDir>/logs/winui-sidecar.log 双写，每行一条（api-client-winui §2.1）。
// 两条硬约束（2026-12-11 实测事故）：
//   1. stderr 写失败必须就地消化。父进程（客户端）退出后 stderr 管道断开，之后每次写都抛 EPIPE；
//      若让它冒成未捕获异常，异常处理器再记一条日志又触发下一次写——毫秒级死循环刷盘（日志涨到 2.4 GB），
//      且事件循环被写错误占满，看门狗永远轮不到执行，sidecar 变成占着发现文件的僵尸。
//   2. 日志文件必须有上限：任何刷日志的缺陷都不能把磁盘写满。
'use strict';

const { mkdirSync, createWriteStream, renameSync, statSync } = require('node:fs');
const { join } = require('node:path');

/** 单文件上限（缺省）：超过即滚动为 .1，只留一份备份 */
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
/** 滚动期间（关旧句柄 → 开新文件之间）的日志先留在内存，新文件就位后补写；超出即丢弃 */
const MAX_PENDING_LINES = 1000;

/** 备份文件名：a.log → a.1.log；无扩展名的按原名追加 */
const backupName = (fileName) => fileName.replace(/(\.log)?$/, '.1.log');

/**
 * @param {object} options
 * @param {string} options.dir 配置目录（日志写在 <dir>/logs/）
 * @param {string} [options.fileName] 日志文件名（缺省 winui-sidecar.log）
 * @param {number} [options.maxBytes] 单文件上限（缺省 5 MB）；启动时已有日志超限先滚动
 * @param {(err: Error) => void} [options.onBroken] stderr 写失败时的回调（管道断开 = 父进程已退出的确定性信号）
 * @param {NodeJS.WriteStream} [options.stderr] 注入（测试；缺省 process.stderr）
 * @param {NodeJS.WriteStream} [options.stdout] 注入（测试；缺省 process.stdout）
 * @returns {(message: string) => void}
 */
function createLogger(options = {}) {
  const { dir, fileName = 'winui-sidecar.log', maxBytes = DEFAULT_MAX_BYTES, onBroken = () => undefined } = options;
  const stderr = options.stderr === undefined ? process.stderr : options.stderr;
  const stdout = options.stdout === undefined ? process.stdout : options.stdout;
  const logsDir = join(dir, 'logs');
  const logPath = join(logsDir, fileName);
  const line = (message) => `${new Date().toISOString()} ${message}\n`;

  let file = null;
  let bytes = 0;
  let stderrBroken = false;
  let rotating = false;
  let pending = [];

  /** 把当前文件滚为备份（覆盖上一份）；滚不动（被占用等）记一笔，由 open 把计数折让一个上限 */
  let archiveFailed = false;
  const archive = () => {
    try {
      renameSync(logPath, join(logsDir, backupName(fileName)));
      archiveFailed = false;
      return true;
    } catch {
      archiveFailed = true;
      return false;
    }
  };

  /** 打开（或重开）日志文件；打不开则 file 为空，只剩 stderr（日志故障不阻塞宿主） */
  const open = () => {
    try {
      mkdirSync(logsDir, { recursive: true });
    } catch {
      file = null;
      return;
    }
    let size = 0;
    try {
      size = statSync(logPath).size;
    } catch {
      // 文件还没建出来：按 0 计
    }
    // 滚动失败时文件仍在且已超限：计数折让一个上限，写满下一轮再试，不会每写一行就重开一次
    bytes = archiveFailed ? size - maxBytes : size;
    try {
      const stream = createWriteStream(logPath, { flags: 'a' });
      stream.on('error', () => {
        if (file === stream) file = null;
      });
      file = stream;
    } catch {
      file = null;
    }
  };

  /** 滚动期间攒下的日志补写进新文件；补写途中又写满就再滚一轮（余下的留在 pending，等重开后继续） */
  const flushPending = () => {
    while (pending.length > 0) {
      if (!file) return;
      if (bytes >= maxBytes) {
        rotate();
        return;
      }
      writeFile(pending.shift());
    }
  };

  const writeFile = (text) => {
    try {
      file?.write(text);
      bytes += Buffer.byteLength(text);
    } catch {
      // 文件写入失败只丢日志
    }
  };

  const buffer = (text) => {
    pending.push(text);
    if (pending.length > MAX_PENDING_LINES) pending.shift();
  };

  /** 写满上限：关掉当前句柄（已写入的先落盘）→ 滚为备份 → 开新文件 → 补写滚动期间的日志 */
  const rotate = () => {
    const old = file;
    file = null;
    rotating = true;
    if (!old) {
      open();
      rotating = false;
      flushPending();
      return;
    }
    try {
      old.once('close', () => {
        archive();
        open();
        rotating = false;
        flushPending();
      });
      old.end();
    } catch {
      open();
      rotating = false;
      flushPending();
    }
  };

  // 启动时已有日志超限：先滚动，不把上一轮的刷屏带进本次运行
  let startupSize = 0;
  try {
    startupSize = statSync(logPath).size;
  } catch {
    startupSize = 0;
  }
  if (startupSize >= maxBytes) archive();
  open();

  // stdout / stderr 的 error 事件就地消化：没有监听器时它会冒成未捕获异常（见文件头第 1 条）
  for (const [stream, name] of [
    [stderr, 'stderr'],
    [stdout, 'stdout'],
  ]) {
    if (!stream || typeof stream.on !== 'function') continue;
    stream.on('error', (err) => {
      if (stderrBroken) return;
      stderrBroken = true;
      const code = err && err.code ? err.code : 'error';
      try {
        file?.write(line(`[sidecar] ${name} 写入失败（${code}）：父进程侧管道已断开，此后只写日志文件`));
      } catch {
        // 文件写入失败只丢日志
      }
      try {
        onBroken(err);
      } catch {
        // 回调异常不回流到流
      }
    });
  }

  const log = (message) => {
    const text = line(message);
    if (!stderrBroken) {
      try {
        stderr?.write(text);
      } catch {
        stderrBroken = true;
      }
    }
    if (rotating) {
      buffer(text);
      return;
    }
    if (!file) return;
    if (bytes >= maxBytes) {
      rotate();
      buffer(text);
      return;
    }
    writeFile(text);
  };

  /** 退出前调用：把文件流里还没落盘的日志写完（process.exit 不等 write stream），至多等 2 s。 */
  log.close = async () => {
    // 正在滚动：等新文件就位再关，否则滚动期间攒下的日志会丢
    const deadline = Date.now() + 1000;
    while (rotating && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const stream = file;
    file = null;
    if (!stream) return;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1000);
      stream.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        stream.end();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  };
  return log;
}

module.exports = { createLogger, DEFAULT_MAX_BYTES, backupName };
