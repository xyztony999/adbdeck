// 本地同步通道服务端（IPC 契约 3.4.5；EC-04 / P-09 / INV-11 / INV-12）：
// - 只绑定 127.0.0.1，端口为设置 hubPort 或 0（系统分配）；
// - token 每次启动随机生成（32 字节 base64url），经 URL 查询参数校验，恒定时间比较，失败关闭 4001；
// - 连接后 5 s 内须收到 hub.hello，否则关闭 4002；成功回 hub.welcome；
// - 帧为文本 JSON { v: 1, type, sentAt, … }；v ≠ 1 / 无法解析 / > 8 MB → 关闭 4003；
// - 启动写发现文件 hub.json（端口 / token / pid / 启动时间），退出删除；连接数变化经 onStatus 通知（ipc:event.hub）。
// 渲染层永远拿不到 token：status() 只返回 { port, connections, status }。
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type { ActivityBroadcast, HubDiscovery, HubStatus, HubWelcome } from '../../shared/types';
import { ActivityBus, HUB_FRAME_MAX_BYTES, HUB_PROTOCOL, HubFrameError, decodeHubFrame } from './activity-bus';
import { type FsPort, nodeFs } from './fs-port';

export const HUB_HOST = '127.0.0.1';
export const HUB_CLOSE_TOKEN_REJECTED = 4001;
export const HUB_CLOSE_HANDSHAKE_TIMEOUT = 4002;
export const HUB_CLOSE_FRAME_INVALID = 4003;
export const HUB_DISCOVERY_FILE = 'hub.json';
export const HUB_HELLO_TIMEOUT_MS = 5000;

export interface HubServerOptions {
  /** null = 每次随机（端口 0） */
  port: number | null;
  /** 发现文件目录（用户目录） */
  dir: string;
  bus: ActivityBus;
  onStatus?: (status: HubStatus) => void;
  /** 测试注入；缺省 32 字节随机 base64url */
  token?: string;
  pid?: number;
  serverVersion?: string;
  helloTimeoutMs?: number;
  fs?: FsPort;
  now?: () => Date;
  log?: (message: string) => void;
}

export const generateHubToken = (): string => randomBytes(32).toString('base64url');

/** 恒定时间比较：先各自求摘要再比较，长度不同也不会提前返回 */
export const tokenMatches = (expected: string, actual: unknown): boolean => {
  if (typeof actual !== 'string' || actual.length === 0) return false;
  const a = createHash('sha256').update(expected, 'utf8').digest();
  const b = createHash('sha256').update(actual, 'utf8').digest();
  return timingSafeEqual(a, b);
};

/** 从握手请求 URL 中取出 token 查询参数 */
export const tokenFromRequest = (req: IncomingMessage): string | null => {
  try {
    const url = new URL(req.url ?? '/', `ws://${HUB_HOST}`);
    return url.searchParams.get('token');
  } catch {
    return null;
  }
};

/** 只接受回环来源 */
export const isLoopbackAddress = (address: string | undefined): boolean =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';

interface ClientInfo {
  ready: boolean;
  rejected: boolean;
  helloTimer: NodeJS.Timeout | null;
}

const rawToBuffer = (data: RawData): Buffer => {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  return data as Buffer;
};

export class HubServer {
  private readonly options: HubServerOptions;
  private readonly token: string;
  private readonly discoveryPath: string;
  private readonly fs: FsPort;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;
  private server: WebSocketServer | null = null;
  private clients = new Map<WebSocket, ClientInfo>();
  private listening = false;
  private port: number | null = null;
  private requestedPort: number | null;

  constructor(options: HubServerOptions) {
    this.options = options;
    this.requestedPort = options.port;
    this.token = options.token ?? generateHubToken();
    this.discoveryPath = join(options.dir, HUB_DISCOVERY_FILE);
    this.fs = options.fs ?? nodeFs;
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? (() => undefined);
  }

  /** 启动前设置端口（null = 每次随机）；已启动后不可更改（下次启动生效） */
  setPort(port: number | null): void {
    if (this.listening) throw new Error('通道服务端已启动，端口在下次启动后生效');
    this.requestedPort = port;
  }

  /** 本次启动的 token；只在主进程与发现文件中出现，不经任何 IPC 返回 */
  get hubToken(): string {
    return this.token;
  }

  status(): HubStatus {
    return {
      port: this.listening ? this.port : null,
      connections: this.countReady(),
      status: this.listening ? 'listening' : 'stopped',
    };
  }

  async start(): Promise<HubStatus> {
    if (this.server) return this.status();
    // 只绑定回环地址（EC-04）；maxPayload 超限由 ws 以错误码通知，归为帧非法（4003）
    const server = new WebSocketServer({
      host: HUB_HOST,
      port: this.requestedPort ?? 0,
      maxPayload: HUB_FRAME_MAX_BYTES,
    });
    this.server = server;
    this.clients = new Map();

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      server.once('error', onError);
      server.once('listening', () => {
        server.off('error', onError);
        resolve();
      });
    });

    const addr = server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : this.requestedPort ?? 0;
    this.listening = true;
    server.on('connection', (ws, req) => this.handleConnection(ws, req));

    const discovery: HubDiscovery = {
      protocol: HUB_PROTOCOL,
      port: this.port,
      token: this.token,
      pid: this.options.pid ?? 0,
      startedAt: this.now().toISOString(),
    };
    await this.writeDiscovery(discovery);
    this.emitStatus();
    return this.status();
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    this.listening = false;
    for (const [ws, info] of Array.from(this.clients)) {
      if (info.helloTimer) clearTimeout(info.helloTimer);
      try {
        ws.close(1001, 'server shutdown');
      } catch {
        // 已关闭
      }
    }
    this.clients.clear();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    try {
      await this.fs.unlink(this.discoveryPath);
    } catch {
      // 发现文件不存在
    }
    this.emitStatus();
  }

  // ---------- 内部 ----------

  private countReady(): number {
    let n = 0;
    for (const info of this.clients.values()) if (info.ready) n += 1;
    return n;
  }

  private emitStatus(): void {
    try {
      this.options.onStatus?.(this.status());
    } catch {
      // 状态回调异常不影响服务
    }
  }

  private async writeDiscovery(discovery: HubDiscovery): Promise<void> {
    try {
      await this.fs.mkdir(this.options.dir);
      // 仅用户可读（posix 生效；Windows 由用户目录 ACL 保证）
      await this.fs.writeFile(this.discoveryPath, `${JSON.stringify(discovery, null, 2)}\n`, { mode: 0o600 });
    } catch (e) {
      this.log(`[hub] 写入发现文件失败：${this.discoveryPath}（${e instanceof Error ? e.message : String(e)}）`);
    }
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const info: ClientInfo = { ready: false, rejected: false, helloTimer: null };
    this.clients.set(ws, info);

    ws.on('close', () => {
      if (info.helloTimer) clearTimeout(info.helloTimer);
      const wasReady = info.ready;
      this.clients.delete(ws);
      if (wasReady) this.emitStatus();
    });

    ws.on('error', (err: Error & { code?: string }) => {
      // maxPayload 超限（WS_ERR_UNSUPPORTED_MESSAGE_LENGTH）归为帧非法
      this.log(`[hub] 连接错误：${err.code ?? ''} ${err.message}`);
      ws.close(HUB_CLOSE_FRAME_INVALID, 'frame invalid');
    });

    // 来源校验：回环地址 + token；失败一律断开（EC-04）
    if (!isLoopbackAddress(req.socket.remoteAddress) || !tokenMatches(this.token, tokenFromRequest(req))) {
      this.log('[hub] 拒绝连接：来源或 token 校验失败');
      info.rejected = true;
      ws.close(HUB_CLOSE_TOKEN_REJECTED, 'token rejected');
      return;
    }

    info.helloTimer = setTimeout(() => {
      if (!info.ready) {
        this.log('[hub] 握手超时：5 s 内未收到 hub.hello');
        ws.close(HUB_CLOSE_HANDSHAKE_TIMEOUT, 'hello timeout');
      }
    }, this.options.helloTimeoutMs ?? HUB_HELLO_TIMEOUT_MS);

    ws.on('message', (data: RawData, isBinary: boolean) => {
      try {
        this.handleMessage(ws, info, rawToBuffer(data), isBinary);
      } catch (e) {
        this.log(`[hub] 处理帧失败：${e instanceof Error ? e.message : String(e)}`);
        ws.close(HUB_CLOSE_FRAME_INVALID, 'frame invalid');
      }
    });
  }

  private handleMessage(ws: WebSocket, info: ClientInfo, data: Buffer, isBinary: boolean): void {
    if (info.rejected) return;
    if (isBinary) throw new HubFrameError('不接受二进制帧');
    const text = data.toString('utf8');
    if (!info.ready) {
      this.handleHello(ws, info, text);
      return;
    }
    const event = decodeHubFrame(text);
    this.options.bus.publish(event);
  }

  private handleHello(ws: WebSocket, info: ClientInfo, text: string): void {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new HubFrameError('握手帧不是合法 JSON');
    }
    const hello = raw as { v?: unknown; type?: unknown; name?: unknown; version?: unknown; pid?: unknown };
    if (!hello || typeof hello !== 'object' || hello.v !== HUB_PROTOCOL || hello.type !== 'hub.hello') {
      throw new HubFrameError('首帧须为 hub.hello');
    }
    info.ready = true;
    if (info.helloTimer) {
      clearTimeout(info.helloTimer);
      info.helloTimer = null;
    }
    const welcome: HubWelcome = { v: HUB_PROTOCOL, type: 'hub.welcome', serverVersion: this.options.serverVersion ?? '0.0.0' };
    ws.send(JSON.stringify(welcome));
    this.emitStatus();
  }
}

/** 订阅 hub 帧的活动事件类型别名，供上层 wiring 使用 */
export type HubEvent = ActivityBroadcast;
