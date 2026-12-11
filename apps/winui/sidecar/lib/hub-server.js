// sidecar hub 服务端（api-client-winui v1.1 §2 / D-C2：自 apps/desktop/src/main/services/hub-server.ts 整体迁入，
// 过渡期与 Electron 的那份并存；Electron 侧一行未动）。
// 迁移时保持不变的安全与帧语义（device-console-mcp §4.4.4 / IPC 契约 3.4.5）：
//   - 只绑定 127.0.0.1，端口 --port 或 0（系统分配）；
//   - token 每次启动随机（32 字节 base64url），URL 查询参数校验、恒定时间比较，失败关闭 4001；
//   - 连接后 5 s 内须收到 hub.hello，否则关闭 4002；成功回 hub.welcome；
//   - 文本 JSON 帧 { v: 1, type, sentAt, … }；v ≠ 1 / 无法解析 / > 8 MB / 二进制帧 → 关闭 4003；
//   - 退出：关全部连接（1001）、关服务端、删发现文件。
// 与迁移源的差异（方向反转：客户端是 WinUI3，不是 MCP）：
//   - 发现文件名 hub-winui.json，内容按 api-client-winui §2.2 为 { port, token, pid, startedAt }
//     （无 Electron hub.json 的 protocol 字段——D-C3 隔离，客户端只认本文件）；
//   - hello 之后的帧是「请求帧」：经 router 转发核心能力并回「响应帧」（Electron 源里是 MCP 上行的
//     hub.event.* 帧 → ActivityBus.publish）；
//   - 新增 broadcastEvent：core.devices.track 变化 → event.devices 广播给全部就绪客户端；
//   - token 不再「只存在于主进程内存」——按 §2.2 写入发现文件供客户端读取（D-C3 的隔离手段）。
'use strict';

const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { join } = require('node:path');
const { mkdir, unlink, writeFile } = require('node:fs/promises');
const { WebSocketServer } = require('ws');
const {
  HUB_CLOSE_FRAME_INVALID,
  HUB_CLOSE_HANDSHAKE_TIMEOUT,
  HUB_CLOSE_TOKEN_REJECTED,
  HUB_FRAME_MAX_BYTES,
  HUB_HELLO_TIMEOUT_MS,
  HubFrameError,
  eventFrame,
  parseFrame,
  responseFrame,
  serializeFrame,
  welcomeFrame,
} = require('./frames');

const HUB_HOST = '127.0.0.1';
const DISCOVERY_FILE_NAME = 'hub-winui.json';
/** 服务端主动关闭（自身退出）的关闭码，同迁移源 stop() 的 1001 'server shutdown' */
const HUB_CLOSE_SHUTDOWN = 1001;

/** 恒定时间比较：先各自求摘要再比较，长度不同也不会提前返回（迁移自 hub-server.ts:43-48） */
const tokenMatches = (expected, actual) => {
  if (typeof actual !== 'string' || actual.length === 0) return false;
  const a = createHash('sha256').update(expected, 'utf8').digest();
  const b = createHash('sha256').update(actual, 'utf8').digest();
  return timingSafeEqual(a, b);
};

/** 从握手请求 URL 中取出 token 查询参数（迁移自 hub-server.ts:51-58） */
const tokenFromRequest = (req) => {
  try {
    const url = new URL(req.url ?? '/', `ws://${HUB_HOST}`);
    return url.searchParams.get('token');
  } catch {
    return null;
  }
};

/** 只接受回环来源（迁移自 hub-server.ts:61-62） */
const isLoopbackAddress = (address) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';

const generateHubToken = () => randomBytes(32).toString('base64url');

const rawToBuffer = (data) => {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  return data;
};

/**
 * 错误 → 响应帧的 error 信封：{ code, message, suggestion?, details? }。
 * CoreError 形状原样透传（D-C5：sidecar 不新增、不改写错误码）；suggestion（核心「代理自纠建议」）
 * 按 api-client-winui §3 的 SidecarException(code, message, suggestion) 一并携带。
 * 其余归 SYS_INTERNAL_ERROR（口径同 apps/desktop shared/result.ts toIpcError）。
 */
const toChannelError = (err) => {
  if (err && typeof err === 'object' && typeof err.code === 'string' && typeof err.message === 'string') {
    const error = { code: err.code, message: err.message };
    if (typeof err.suggestion === 'string' && err.suggestion.length > 0) error.suggestion = err.suggestion;
    if (err.details && typeof err.details === 'object') error.details = { ...err.details };
    return error;
  }
  if (err instanceof Error) return { code: 'SYS_INTERNAL_ERROR', message: err.message || err.name };
  return { code: 'SYS_INTERNAL_ERROR', message: typeof err === 'string' ? err : '未预期的错误' };
};

class SidecarHubServer {
  /**
   * @param {object} options
   * @param {number} [options.port] 0 = 每次随机（系统分配）
   * @param {string} options.dir 发现文件目录（用户配置目录；测试注入临时目录）
   * @param {{ handle(channel: string, payload: unknown): Promise<{data?: unknown, warning?: object, error?: object}> }} options.router 通道转发
   * @param {(message: string) => void} [options.log] stderr 日志
   * @param {string} [options.serverVersion] hub.welcome 的 serverVersion
   * @param {number} [options.pid] 写入发现文件的 pid（测试注入）
   * @param {string} [options.token] 测试注入；缺省 32 字节随机 base64url
   * @param {number} [options.helloTimeoutMs] 测试注入
   * @param {() => Date} [options.now] 测试注入
   * @param {(status: { port: number | null, connections: number, status: 'listening' | 'stopped' }) => void} [options.onStatus]
   *   连接数 / 状态变化回调（批次②③：→ 广播 event.hub；迁移自 Electron hub-server.ts 的 onStatus）
   */
  constructor(options) {
    this.options = options;
    this.requestedPort = options.port ?? 0;
    this.token = options.token ?? generateHubToken();
    this.discoveryPath = join(options.dir, DISCOVERY_FILE_NAME);
    this.log = options.log ?? (() => undefined);
    this.now = options.now ?? (() => new Date());
    this.router = options.router;
    this.server = null;
    /** ws → { ready: boolean, helloTimer: NodeJS.Timeout | null } */
    this.clients = new Map();
    this.listening = false;
    this.port = null;
    /** 本次启动发现文件是否写成功（写失败不阻断运行——与迁移源同口径——但横幅须如实反映） */
    this.discoveryWritten = false;
}

  get hubToken() {
    return this.token;
  }

  status() {
    let ready = 0;
    for (const info of this.clients.values()) if (info.ready) ready += 1;
    return { port: this.listening ? this.port : null, connections: ready, status: this.listening ? 'listening' : 'stopped' };
  }

  /** 绑定 → 写发现文件（api-client-winui §2.2：{ port, token, pid, startedAt }，退出删除） */
  async start() {
    if (this.server) return this.status();
    const server = new WebSocketServer({ host: HUB_HOST, port: this.requestedPort, maxPayload: HUB_FRAME_MAX_BYTES });
    this.server = server;
    this.clients = new Map();
    await new Promise((resolve, reject) => {
      const onError = (err) => reject(err);
      server.once('error', onError);
      server.once('listening', () => {
        server.off('error', onError);
        resolve();
      });
    });
    const addr = server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : this.requestedPort;
    this.listening = true;
    server.on('connection', (ws, req) => this.handleConnection(ws, req));

    const discovery = {
      port: this.port,
      token: this.token,
      pid: this.options.pid ?? process.pid,
      startedAt: this.now().toISOString(),
    };
    await this.writeDiscovery(discovery);
    this.emitStatus();
    return this.status();
  }

  /** 关全部连接（1001）→ 关服务端 → 删发现文件（迁移自 hub-server.ts stop()，顺序一致） */
  async stop() {
    const server = this.server;
    if (!server) return;
    this.server = null;
    this.listening = false;
    for (const [ws, info] of Array.from(this.clients)) {
      if (info.helloTimer) clearTimeout(info.helloTimer);
      try {
        ws.close(HUB_CLOSE_SHUTDOWN, 'server shutdown');
      } catch {
        // 已关闭
      }
    }
    this.clients.clear();
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
    try {
      await unlink(this.discoveryPath);
    } catch {
      // 发现文件不存在（未写过 / 已被删）
    }
    this.emitStatus();
  }

  /** 广播帧给全部完成握手的客户端（8 广播通道全量启用）；发送失败只记日志，不断开其他客户端 */
  broadcastEvent(channel, event) {
    const text = serializeFrame(eventFrame(channel, event, this.now().toISOString()));
    for (const [ws, info] of Array.from(this.clients)) {
      if (!info.ready) continue;
      try {
        ws.send(text);
      } catch (e) {
        this.log(`[hub] 广播 ${channel} 失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // ---------- 内部 ----------

  /** 写发现文件：仅用户可读（posix 生效；Windows 由用户目录 ACL 保证）——迁移自 hub-server.ts writeDiscovery */
  async writeDiscovery(discovery) {
    try {
      await mkdir(this.options.dir, { recursive: true });
      await writeFile(this.discoveryPath, `${JSON.stringify(discovery, null, 2)}\n`, { mode: 0o600 });
      this.discoveryWritten = true;
    } catch (e) {
      // 与迁移源同口径：写失败不阻断运行；discoveryWritten 保持 false，由调用方在横幅中如实呈现
      this.discoveryWritten = false;
      this.log(`[hub] 写入发现文件失败：${this.discoveryPath}（${e instanceof Error ? e.message : String(e)}）——客户端将无法经发现文件建立通道`);
    }
  }

  /** 连接准入：回环 + token，失败一律 4001 断开（迁移自 hub-server.ts handleConnection 的准入段） */
  handleConnection(ws, req) {
    const info = { ready: false, helloTimer: null };
    this.clients.set(ws, info);

    ws.on('close', () => {
      if (info.helloTimer) clearTimeout(info.helloTimer);
      const wasReady = info.ready;
      this.clients.delete(ws);
      // 就绪客户端的离开改变「在线代理数」——迁移源同款（hub-server.ts handleConnection close 分支）
      if (wasReady) this.emitStatus();
    });
    ws.on('error', (err) => {
      // maxPayload 超限（WS_ERR_UNSUPPORTED_MESSAGE_LENGTH）归为帧非法
      this.log(`[hub] 连接错误：${err.code ?? ''} ${err.message}`);
      try {
        ws.close(HUB_CLOSE_FRAME_INVALID, 'frame invalid');
      } catch {
        // 已关闭
      }
    });

    if (!isLoopbackAddress(req.socket.remoteAddress) || !tokenMatches(this.token, tokenFromRequest(req))) {
      this.log('[hub] 拒绝连接：来源或 token 校验失败');
      try {
        ws.close(HUB_CLOSE_TOKEN_REJECTED, 'token rejected');
      } catch {
        // 已关闭
      }
      return;
    }

    // 5 s 内须收到 hub.hello，否则 4002（迁移自 hub-server.ts 握手超时段）
    info.helloTimer = setTimeout(() => {
      if (!info.ready) {
        this.log('[hub] 握手超时：5 s 内未收到 hub.hello');
        try {
          ws.close(HUB_CLOSE_HANDSHAKE_TIMEOUT, 'hello timeout');
        } catch {
          // 已关闭
        }
      }
    }, this.options.helloTimeoutMs ?? HUB_HELLO_TIMEOUT_MS);

    ws.on('message', (data, isBinary) => {
      try {
        this.handleMessage(ws, info, rawToBuffer(data), isBinary);
      } catch (e) {
        if (e instanceof HubFrameError) {
          this.log(`[hub] 帧非法：${e.message}`);
          try {
            ws.close(HUB_CLOSE_FRAME_INVALID, 'frame invalid');
          } catch {
            // 已关闭
          }
          return;
        }
        this.log(`[hub] 处理帧失败：${e instanceof Error ? e.message : String(e)}`);
        try {
          ws.close(HUB_CLOSE_FRAME_INVALID, 'frame invalid');
        } catch {
          // 已关闭
        }
      }
    });
  }

  /** hello 前校验握手帧；hello 后为请求帧 → router 转发 → 响应帧 */
  handleMessage(ws, info, data, isBinary) {
    if (isBinary) throw new HubFrameError('不接受二进制帧');
    const text = data.toString('utf8');
    if (!info.ready) {
      this.handleHello(ws, info, text);
      return;
    }
    const frame = parseFrame(text);
    const channel = frame.type;
    const id = typeof frame.id === 'string' || typeof frame.id === 'number' ? frame.id : null;
    const sentAt = this.now().toISOString();
    // 每个请求独立转发；失败归一为错误信封（结构化，不崩溃、不断开）
    Promise.resolve()
      .then(() => this.router.handle(channel, frame.payload))
      .then(
        (result) => this.send(ws, responseFrame(channel, id, result ?? { data: null }, sentAt)),
        (err) => this.send(ws, responseFrame(channel, id, { error: toChannelError(err) }, sentAt)),
      );
  }

  /** 首帧须为 hub.hello（迁移自 hub-server.ts handleHello：只校验 v 与 type，成功回 hub.welcome） */
  handleHello(ws, info, text) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new HubFrameError('握手帧不是合法 JSON');
    }
    if (!raw || typeof raw !== 'object' || raw.v !== 1 || raw.type !== 'hub.hello') {
      throw new HubFrameError('首帧须为 hub.hello');
    }
    info.ready = true;
    if (info.helloTimer) {
      clearTimeout(info.helloTimer);
      info.helloTimer = null;
    }
    this.send(ws, welcomeFrame(this.options.serverVersion ?? '0.0.0'));
    this.emitStatus();
  }

  /** 状态回调（event.hub 广播的来源）：回调异常不影响服务（迁移源 emitStatus 同款） */
  emitStatus() {
    try {
      this.options.onStatus?.(this.status());
    } catch {
      // 忽略
    }
  }

  /** 发送前守卫 8 MB 上限：响应帧超限时回结构化错误信封（既有码 SYS_INTERNAL_ERROR），不发送超限帧 */
  send(ws, frame) {
    let text = serializeFrame(frame);
    if (Buffer.byteLength(text, 'utf8') > HUB_FRAME_MAX_BYTES) {
      this.log(`[hub] 响应帧超过 8 MB，回结构化错误信封：${frame.type}（id=${String(frame.id)}）`);
      text = serializeFrame(responseFrame(frame.type, frame.id, { error: { code: 'SYS_INTERNAL_ERROR', message: `响应帧超过 8 MB 上限：${frame.type}`, details: { reason: 'response-frame-oversize', channel: frame.type } } }, this.now().toISOString()));
    }
    try {
      ws.send(text);
    } catch (e) {
      this.log(`[hub] 发送响应失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

module.exports = {
  HUB_HOST,
  DISCOVERY_FILE_NAME,
  HUB_CLOSE_SHUTDOWN,
  generateHubToken,
  tokenMatches,
  tokenFromRequest,
  isLoopbackAddress,
  toChannelError,
  SidecarHubServer,
};
