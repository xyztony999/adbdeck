// sidecar 端到端测试夹具（node --test；WC-04 / P-06）：
// - 每个用例 spawn 真 sidecar.js 子进程（node spawn），配置目录指向 mkdtemp 临时目录——绝不写真实用户目录；
// - 核心执行器经 --runner-module 注入仓内 @adbdeck/core 的 FakeRunner——绝不调用真实 adb、不连真机；
// - hub 通道经环回 WebSocket（ws，已在仓 node_modules）访问真实 sidecar hub 服务端。
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SIDECAR_DIR = resolve(HERE, '..');
export const SIDECAR_ENTRY = join(SIDECAR_DIR, 'sidecar.js');
/** 仓内构建产物（依赖已锁定，不 install）：FakeRunner 与 ws 都从仓根 node_modules 解析 */
export const CORE_DIST = join(REPO_ROOT(), 'node_modules', '@adbdeck', 'core', 'dist', 'index.js');
function REPO_ROOT() {
  // apps/winui/sidecar → winui → apps → 仓根
  return resolve(SIDECAR_DIR, '..', '..', '..');
}

/** 结构完整的 PNG（签名 + IHDR 宽高 + 填充 + IEND）——与 packages/core/test/helpers.ts pngBytes 同构 */
export function pngBytes(width, height, tail = 8) {
  const bytes = new Uint8Array(8 + 8 + 13 + 4 + tail + 12);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], bytes.length - 12);
  return bytes;
}

export function makeTempDir(label) {
  return mkdtempSync(join(tmpdir(), `adbdeck-winui-${label}-`));
}

export const DISCOVERY_FILE = 'hub-winui.json';

/**
 * 生成标准 FakeRunner 注入模块（CJS；require 仓内 core dist 的绝对路径，临时目录下无法按包名解析）。
 * 触发文件机制：configDir 下出现 emit-devices.trigger 时，向 track-devices 假长驻进程注入一份设备快照行，
 * 用于从测试进程（sidecar 之外）确定性地驱动 event.devices 广播。
 */
function runnerFixtureSource({ configDir, pngBase64 }) {
  return `'use strict';
// 测试夹具（由 test/helpers.mjs 生成）：注入 FakeRunner + FakeDgram，绝不调用真实 adb / 打开真实 UDP 套接字
//（P-06；与 packages/core/test/helpers.ts makeRig 的「真实 dgram 永不进入测试」纪律同源）
const { FakeRunner, FakeDgram } = require(${JSON.stringify(CORE_DIST)});
const fs = require('node:fs');
const runner = new FakeRunner();
runner.on('version', () => ({ stdout: 'Android Debug Bridge version 1.0.41\\nVersion 35.0.2\\nInstalled as /fake/adb\\n' }));
runner.setDevices([{ serial: 'S1', state: 'device', model: 'Pixel 8', product: 'shiba' }]);
runner.on('-s S1 shell getprop', () => ({
  stdout: '[ro.product.model]: [Pixel 8]\\n[ro.product.brand]: [google]\\n[ro.build.version.release]: [15]\\n[ro.build.version.sdk]: [35]\\n',
}));
runner.on('-s S1 shell wm size', () => ({ stdout: 'Physical size: 1080x2400\\n' }));
const png = Buffer.from(${JSON.stringify(pngBase64)}, 'base64');
runner.on('-s S1 exec-out screencap -p', () => ({ stdout: new Uint8Array(png) }));
// event.devices 触发：向 track-devices 假长驻进程注入快照（S1 保留 + 新增 S2 → core 发 added 事件）
const triggerPath = ${JSON.stringify(join(configDir, 'emit-devices.trigger'))};
const timer = setInterval(() => {
  try {
    if (!fs.existsSync(triggerPath)) return;
    clearInterval(timer);
    for (const p of runner.processes) {
      if (p.args.includes('track-devices')) {
        p.emitLine('List of devices attached');
        p.emitLine('S1 device product:shiba model:Pixel_8 device:usb:1 transport_id:1');
        p.emitLine('S2 device product:tangorpro model:Pixel_7a device:usb:2 transport_id:2');
      }
    }
  } catch {
    // 注入失败不影响进程
  }
}, 15);
timer.unref?.();
const dgram = new FakeDgram();
module.exports = { createRunner: () => runner, createDgram: () => dgram };
`;
}

const sidecars = [];
const clients = [];
const tempDirs = [];

/** 在 configDir 写入标准 FakeRunner 注入模块，返回其路径 */
export function writeRunnerFixture(configDir) {
  const fixturePath = join(configDir, '.runner-fixture.cjs');
  writeFileSync(fixturePath, runnerFixtureSource({ configDir, pngBase64: Buffer.from(pngBytes(4, 3)).toString('base64') }), 'utf8');
  return fixturePath;
}

/** 清理本进程全部测试资源（每个测试文件 afterEach 调用）：杀 sidecar、关 ws、删临时目录 */
export async function cleanupAll() {
  const jobs = [];
  for (const s of sidecars.splice(0)) {
    if (s.child.exitCode === null && !s.child.killed) {
      try {
        s.child.kill();
      } catch {
        // 已退出
      }
    }
    jobs.push(
      Promise.race([
        new Promise((res) => s.child.once('close', () => res())),
        new Promise((res) => setTimeout(res, 2000)),
      ]),
    );
  }
  for (const c of clients.splice(0)) {
    try {
      c.socket.close();
    } catch {
      // 已关闭
    }
  }
  await Promise.all(jobs);
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 上句柄未完全释放时忽略；目录在系统临时区内
    }
  }
}

/**
 * 启动 sidecar 子进程并等发现文件出现。
 * @param {object} [options]
 * @param {string} [options.configDir] 缺省新建临时目录
 * @param {Array<[string, string]>} [options.files] 启动前写入 configDir 的文件（如 settings.json）
 * @param {string[]} [options.extraArgs] 附加 CLI 参数（--quit-after 等）
 * @param {boolean} [options.pipeStdin] stdin 用管道（测 sidecar 的父进程管道监视：child.stdin.end() → 优雅退出）
 * @param {number} [options.discoveryTimeoutMs] 等发现文件的上限（缺省 8000）
 */
export async function startSidecar(options = {}) {
  const configDir = options.configDir ?? makeTempDir('sidecar');
  tempDirs.push(configDir);
  for (const [name, content] of options.files ?? []) {
    writeFileSync(join(configDir, name), content, 'utf8');
  }
  const fixturePath = writeRunnerFixture(configDir);

  const stdoutChunks = [];
  const stderrLines = [];
  const stderrPath = join(configDir, 'sidecar-stderr.log');
  const stderrFd = openSync(stderrPath, 'a');
  const child = spawn(
    process.execPath,
    [SIDECAR_ENTRY, '--config-dir', configDir, '--runner-module', fixturePath, ...(options.extraArgs ?? [])],
    { stdio: [options.pipeStdin ? 'pipe' : 'ignore', 'pipe', stderrFd], cwd: SIDECAR_DIR },
  );
  const handle = {
    child,
    pid: child.pid,
    configDir,
    stdoutText: () => Buffer.concat(stdoutChunks).toString('utf8'),
    stderrText: () => {
      try {
        return readFileSync(stderrPath, 'utf8');
      } catch {
        return '';
      }
    },
    discoveryPath: () => join(configDir, DISCOVERY_FILE),
    discoveryExists: () => existsSync(handle.discoveryPath()),
    readDiscovery: () => JSON.parse(readFileSync(handle.discoveryPath(), 'utf8')),
    /** 等进程退出；返回退出码（超时抛错） */
    async waitExit(timeoutMs = 8000) {
      return new Promise((resolveExit, reject) => {
        const timer = setTimeout(() => reject(new Error(`sidecar 未在 ${timeoutMs} ms 内退出`)), timeoutMs);
        child.once('close', (code) => {
          clearTimeout(timer);
          resolveExit(code);
        });
      });
    },
  };
  child.stdout.on('data', (c) => stdoutChunks.push(c));
  sidecars.push(handle);

  // 等到发现文件出现且内容完整可解析（只查存在性会在写入中途读到半个文件）
  await waitFor(
    () => {
      try {
        handle.readDiscovery();
        return true;
      } catch {
        return false;
      }
    },
    options.discoveryTimeoutMs ?? 8000,
    25,
  );
  // 再等启动横幅（sidecar 启动序列的最后一条日志）：保证断言 stderr 的用例不会读到半截日志
  //（此前这里有过真实竞态：横幅/管道武装行在发现文件之后异步落盘，立即断言偶发为空）
  await waitFor(() => handle.stderrText().includes('listening port='), 4000, 10);
  return handle;
}

/** 环回 hub 测试客户端：连接 → 发 hub.hello → 收 hub.welcome → 请求帧按 id 配对响应帧 */
export async function connectHubClient({ port, token, name = 'adbdeck-winui-test', version = '0.0.0', pid = 4321, helloTimeoutMs = 8000 } = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/hub?token=${encodeURIComponent(token)}`);
  const frames = [];
  const waiters = [];
  let nextId = 1;

  const closed = new Promise((resolveClose) => {
    socket.on('close', (code) => resolveClose(code));
  });
  socket.on('message', (data) => {
    let frame;
    try {
      frame = JSON.parse(data.toString());
    } catch {
      return;
    }
    frames.push(frame);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].predicate(frame)) {
        clearTimeout(waiters[i].timer);
        waiters[i].resolve(frame);
        waiters.splice(i, 1);
      }
    }
  });

  const client = {
    socket,
    frames,
    closed,
    send: (obj) => socket.send(JSON.stringify(obj)),
    /** 发请求帧并等同 id 响应帧（超时抛错，含已收帧数便于诊断） */
    request(channel, payload, { timeoutMs = 5000 } = {}) {
      const id = `req-${nextId++}`;
      const frame = { v: 1, type: channel, sentAt: new Date().toISOString(), id };
      if (payload !== undefined) frame.payload = payload;
      return new Promise((resolveWait, reject) => {
        const timer = setTimeout(() => reject(new Error(`响应超时（${channel} id=${id}，已收 ${frames.length} 帧）`)), timeoutMs);
        waiters.push({ predicate: (f) => f.type === channel && f.id === id, resolve: resolveWait, timer });
        socket.send(JSON.stringify(frame));
      });
    },
    waitForFrame: (predicate, timeoutMs = 5000) =>
      new Promise((resolveWait, reject) => {
        const found = frames.find(predicate);
        if (found) {
          resolveWait(found);
          return;
        }
        const timer = setTimeout(() => reject(new Error(`等待帧超时（已收 ${frames.length} 帧）`)), timeoutMs);
        waiters.push({ predicate, resolve: resolveWait, timer });
      }),
    close: () =>
      new Promise((resolveClose) => {
        if (socket.readyState === WebSocket.CLOSED) resolveClose();
        else socket.once('close', () => resolveClose());
        socket.close();
      }),
  };
  clients.push(client);

  socket.on('open', () => {
    socket.send(
      JSON.stringify({ v: 1, type: 'hub.hello', sentAt: new Date().toISOString(), name, version, pid }),
    );
  });
  // 等握手完成（hub.welcome）——失败（4001 等）在等待的 close 中体现
  await Promise.race([
    client.waitForFrame((f) => f.type === 'hub.welcome', helloTimeoutMs),
    closed.then((code) => Promise.reject(new Error(`连接被关闭（code=${code}）`))),
  ]);
  return client;
}

/** 轮询直到条件成立或超时 */
export async function waitFor(predicate, timeoutMs = 4000, stepMs = 10) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let ok = false;
    try {
      ok = await predicate();
    } catch {
      ok = false;
    }
    if (ok) return;
    if (Date.now() > deadline) throw new Error('waitFor: 条件在给定时间内未成立');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
