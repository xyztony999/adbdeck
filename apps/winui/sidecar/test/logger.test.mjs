// sidecar 日志（lib/logger.js）：stderr 写失败就地消化 + 日志文件轮转。
// 背景（2026-12-11 实测事故）：客户端退出后 stderr 管道断开，EPIPE 冒成未捕获异常，异常处理器记一条日志
// 又触发下一次写——毫秒级死循环把日志刷到 2.4 GB，事件循环被占满，看门狗永远轮不到执行。
// 测试形态：注入假 stdout / stderr 流（不碰真实进程 stdio），日志写临时目录（WC-04）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupName, createLogger } from '../lib/logger.js';

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const logFile = (dir) => join(dir, 'logs', 'winui-sidecar.log');
const backupFile = (dir) => join(dir, 'logs', backupName('winui-sidecar.log'));

/** 轮询直到条件成立或超时（文件流落盘是异步的；文件还没建出来时的读异常按未就绪处理） */
async function until(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let ok = false;
    try {
      ok = predicate();
    } catch {
      ok = false;
    }
    if (ok) return;
    if (Date.now() >= deadline) throw new Error('等待条件超时');
    await delay(10);
  }
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'adbdeck-logger-'));
  return fn(dir).finally(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 上句柄未完全释放时忽略；目录在系统临时区内
    }
  });
}

/** 断了的管道：首次写之后异步抛 EPIPE（Windows 上管道是异步写，错误走 error 事件） */
function brokenPipe() {
  const stream = new EventEmitter();
  const state = { writes: 0 };
  stream.write = () => {
    state.writes += 1;
    process.nextTick(() => stream.emit('error', Object.assign(new Error('EPIPE: broken pipe, write'), { code: 'EPIPE' })));
    return false;
  };
  return { stream, state };
}

test('logger：stderr 写失败（EPIPE）就地消化——停写 stderr、不外溢、文件留一条说明、onBroken 恰触发一次', () =>
  withTempDir(async (dir) => {
    const pipe = brokenPipe();
    const broken = [];
    const log = createLogger({ dir, stderr: pipe.stream, stdout: null, onBroken: (err) => broken.push(err.code) });

    log('第一条');
    log('同一拍里的第二条'); // EPIPE 是异步上报的：同一拍内的后续写仍会到达流
    await until(() => readFileSync(logFile(dir), 'utf8').includes('stderr 写入失败'));
    const writesAtBreak = pipe.state.writes;

    log('断管之后的第三条');
    await until(() => readFileSync(logFile(dir), 'utf8').includes('断管之后的第三条'));

    assert.ok(writesAtBreak >= 1 && writesAtBreak <= 2, `断管判定前至多同一拍的写到达流，实际 ${writesAtBreak}`);
    assert.equal(pipe.state.writes, writesAtBreak, '断管判定之后不再写 stderr（没有下一次 EPIPE 的机会）');
    assert.deepEqual(broken, ['EPIPE'], 'onBroken 恰触发一次（多次 error 事件只报一次）');
    const text = readFileSync(logFile(dir), 'utf8');
    assert.match(text, /第一条/);
    assert.match(text, /同一拍里的第二条/);
    assert.match(text, /断管之后的第三条/);
    assert.match(text, /stderr 写入失败（EPIPE）：父进程侧管道已断开/);
    assert.equal(text.split('未捕获异常').length - 1, 0);
  }));

test('logger：stdout 的 error 事件同样不外溢（没有监听器时会冒成未捕获异常）', () =>
  withTempDir(async (dir) => {
    const pipe = brokenPipe();
    const broken = [];
    const log = createLogger({ dir, stderr: null, stdout: pipe.stream, onBroken: (err) => broken.push(err.code) });
    pipe.stream.emit('error', Object.assign(new Error('EPIPE: broken pipe, write'), { code: 'EPIPE' }));
    log('之后的一条');
    await until(() => readFileSync(logFile(dir), 'utf8').includes('之后的一条'));
    assert.deepEqual(broken, ['EPIPE']);
    assert.match(readFileSync(logFile(dir), 'utf8'), /stdout 写入失败（EPIPE）/);
  }));

test('logger：onBroken 抛出也不回流到流（否则又是一次未捕获异常）', () =>
  withTempDir(async (dir) => {
    const pipe = brokenPipe();
    const log = createLogger({ dir, stderr: pipe.stream, stdout: null, onBroken: () => {
      throw new Error('回调自身的缺陷');
    } });
    log('一条');
    await until(() => readFileSync(logFile(dir), 'utf8').includes('stderr 写入失败'));
    // nextTick 里的 error 事件没有被重抛：进程还活着即证明（未捕获异常会让本用例直接失败）
    await delay(50);
  }));

test('logger：写满上限滚动为 .1（只留一份），当前文件回到上限以内', () =>
  withTempDir(async (dir) => {
    const maxBytes = 1000;
    const log = createLogger({ dir, stderr: null, stdout: null, maxBytes });
    const line = 'x'.repeat(90); // 含时间戳前缀约 120 字节
    for (let i = 0; i < 40; i++) log(line);
    await until(() => existsSync(backupFile(dir)));

    const current = statSync(logFile(dir)).size;
    const backup = statSync(backupFile(dir)).size;
    assert.ok(backup >= maxBytes && backup < maxBytes + 200, `备份应是写满的那一段，实际 ${backup}`);
    assert.ok(current < maxBytes + 200, `当前文件应回到上限以内，实际 ${current}`);
    assert.ok(current + backup < 3000, `总量有界（远小于写入量 ${40 * 120}），实际 ${current + backup}`);
  }));

test('logger：启动时已有日志超限——先滚动为 .1，再往新文件写', () =>
  withTempDir(async (dir) => {
    const old = '旧日志'.repeat(400);
    const log = createLogger({ dir, stderr: null, stdout: null, maxBytes: 1000 });
    log('先落一行，让目录与文件就位');
    await until(() => existsSync(logFile(dir)));
    await delay(50);
    writeFileSync(logFile(dir), old);

    const fresh = createLogger({ dir, stderr: null, stdout: null, maxBytes: 1000 });
    fresh('新会话');
    await until(() => existsSync(backupFile(dir)) && readFileSync(logFile(dir), 'utf8').includes('新会话'));
    assert.equal(readFileSync(backupFile(dir), 'utf8'), old, '超限的旧日志整体挪到备份');
    assert.doesNotMatch(readFileSync(logFile(dir), 'utf8'), /旧日志/);
  }));

test('logger：文件打不开时只剩 stderr（日志故障不阻塞宿主）', () =>
  withTempDir(async (dir) => {
    // logs 路径被一个同名普通文件占住，mkdir 失败
    writeFileSync(join(dir, 'logs'), 'not a directory');
    const seen = [];
    const sink = new EventEmitter();
    sink.write = (text) => (seen.push(text), true);
    const log = createLogger({ dir, stderr: sink, stdout: null });
    log('仍然到 stderr');
    assert.equal(seen.length, 1);
    assert.match(seen[0], /仍然到 stderr/);
  }));
