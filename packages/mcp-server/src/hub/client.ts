// 本地同步通道客户端（契约 §4.4.4 / ADR-012 / P-02）。
// 向桌面端（在线时）推送活动事件：读发现文件 → 连接（1 000 ms 超时）→ 发 hub.hello → 推帧；连接可复用。
// 任何失败（离线 / 无发现文件 / 连接失败 / 被拒 / 发送超时）一律静默降级：不重试、不缓存、只写一行 stderr 诊断；
// push 永不阻塞调用方、永不抛出——工具结果在任何情况下不受影响（MC-04）。

import * as fs from 'node:fs';
import WebSocket from 'ws';
import { HUB_CLOSE_CODES, hubDiscoveryFile, type ActivityEvent } from '@adbdeck/core';
import type { Logger } from '../log';
import { MCP_IMPLEMENTATION } from '../packageInfo';
import { eventFrame, helloFrame, HUB_FRAME_MAX_BYTES, parseDiscovery, serializeFrame, type HubDiscovery } from './frames';

export interface HubPushExtra {
  /** screenshot 事件附带：PNG 的 base64（整帧 ≤ 8 MB） */
  pngBase64?: string;
}

export interface HubStats {
  /** 尝试推送的帧数 */
  attempted: number;
  /** 成功交给 socket 的帧数 */
  pushed: number;
  /** 静默丢弃的帧数（每帧最多计 1 次） */
  dropped: number;
  /** 连接尝试次数 */
  connects: number;
  /** 最近一次丢弃的原因 */
  lastReason: string | null;
}

export interface HubClientOptions {
  log?: Logger;
  /** 发现文件路径来源（默认：核心平台抽象 hubDiscoveryFile()——平台差异留在核心，MW-03） */
  discoveryFile?: () => string;
  connectTimeoutMs?: number;
  sendTimeoutMs?: number;
  /** 时钟注入（测试）：返回 ISO 字符串 */
  now?: () => string;
  pid?: number;
  /** WebSocket 实现（测试注入） */
  WebSocketImpl?: typeof WebSocket;
}

type ConnectOutcome = { socket: WebSocket } | { reason: string };

const OPEN = 1;

export class HubClient {
  private readonly log: Logger | undefined;
  private readonly discoveryFile: () => string;
  private readonly connectTimeoutMs: number;
  private readonly sendTimeoutMs: number;
  private readonly now: () => string;
  private readonly WS: typeof WebSocket;
  private readonly pid: number;
  private socket: WebSocket | null = null;
  private connecting: Promise<ConnectOutcome> | null = null;
  private closed = false;
  readonly stats: HubStats = { attempted: 0, pushed: 0, dropped: 0, connects: 0, lastReason: null };

  constructor(options: HubClientOptions = {}) {
    this.log = options.log;
    this.discoveryFile = options.discoveryFile ?? (() => hubDiscoveryFile());
    this.connectTimeoutMs = options.connectTimeoutMs ?? 1_000;
    this.sendTimeoutMs = options.sendTimeoutMs ?? 200;
    this.now = options.now ?? (() => new Date().toISOString());
    this.WS = options.WebSocketImpl ?? WebSocket;
    this.pid = options.pid ?? process.pid;
  }

  /** 当前是否持有打开的连接 */
  isConnected(): boolean {
    return this.socket !== null && this.socket.readyState === OPEN;
  }

  /** 推送一条活动事件：即发即忘，永不抛出 */
  push(event: ActivityEvent, extra: HubPushExtra = {}): void {
    if (this.closed) return;
    this.stats.attempted += 1;
    let text: string;
    try {
      text = serializeFrame(eventFrame(event, this.now(), extra.pngBase64));
    } catch (err) {
      this.drop(`帧构造失败：${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (Buffer.byteLength(text, 'utf8') > HUB_FRAME_MAX_BYTES) {
      this.drop(`帧超过 8 MB（${event.type}），已丢弃`);
      return;
    }
    void this.deliver(text).then((reason) => {
      if (reason === null) this.stats.pushed += 1;
      else this.drop(reason);
    });
  }

  /** 关闭连接；之后的 push 直接忽略 */
  async close(): Promise<void> {
    this.closed = true;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      await new Promise<void>((resolve) => {
        try {
          socket.once('close', () => resolve());
          socket.close();
        } catch {
          resolve();
        }
      });
    }
  }

  /** 静默丢弃的唯一出口：计一次并只写一行 stderr 诊断 */
  private drop(reason: string): void {
    this.stats.dropped += 1;
    this.stats.lastReason = reason;
    this.log?.warn(`hub: ${reason}`);
  }

  private readDiscovery(): HubDiscovery | string {
    const file = this.discoveryFile();
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      return `桌面端离线（无发现文件 ${file}）`;
    }
    const discovery = parseDiscovery(raw);
    return discovery ?? `发现文件内容无效：${file}`;
  }

  /** 送达返回 null；丢弃返回原因 */
  private async deliver(text: string): Promise<string | null> {
    try {
      const outcome = await this.ensureConnected();
      if ('reason' in outcome) return outcome.reason;
      return await this.sendWithinDeadline(outcome.socket, text);
    } catch (err) {
      return `推送异常：${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private ensureConnected(): Promise<ConnectOutcome> {
    if (this.closed) return Promise.resolve({ reason: '客户端已关闭' });
    if (this.socket && this.socket.readyState === OPEN) return Promise.resolve({ socket: this.socket });
    if (this.connecting) return this.connecting;
    this.connecting = this.connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private connect(): Promise<ConnectOutcome> {
    const discovery = this.readDiscovery();
    if (typeof discovery === 'string') return Promise.resolve({ reason: discovery });
    this.stats.connects += 1;
    return new Promise<ConnectOutcome>((resolve) => {
      const url = `ws://127.0.0.1:${discovery.port}/hub?token=${encodeURIComponent(discovery.token)}`;
      let settled = false;
      let socket: WebSocket;
      const timer = setTimeout(() => finish({ reason: `连接超过 ${this.connectTimeoutMs} ms 未建立` }), this.connectTimeoutMs);
      timer.unref?.();
      const finish = (outcome: ConnectOutcome): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if ('reason' in outcome) {
          try {
            socket.terminate();
          } catch {
            // 已关闭
          }
        }
        resolve(outcome);
      };
      try {
        socket = new this.WS(url, { handshakeTimeout: this.connectTimeoutMs });
      } catch (err) {
        finish({ reason: `创建连接失败：${err instanceof Error ? err.message : String(err)}` });
        return;
      }
      socket.on('open', () => {
        if (settled) return;
        this.socket = socket;
        // 首帧 hub.hello；无响应也继续推送
        const hello = serializeFrame(helloFrame({ name: MCP_IMPLEMENTATION.name, version: MCP_IMPLEMENTATION.version, pid: this.pid }, this.now()));
        socket.send(hello, (err) => {
          if (err) this.log?.warn(`hub: 发送 hub.hello 失败：${err.message}`);
        });
        finish({ socket });
      });
      socket.on('message', () => {
        // hub.welcome 仅为信息，不需要处理
      });
      socket.on('error', (err) => {
        finish({ reason: `连接失败：${err.message}` });
      });
      socket.on('close', (code) => {
        if (this.socket === socket) this.socket = null;
        if (!settled) {
          finish({ reason: `连接被关闭（code=${code}）` });
          return;
        }
        // 已建立后的关闭：只记录，不计入丢弃（在途帧由其自身的发送结果表达）
        if (code === HUB_CLOSE_CODES.TOKEN_REJECTED) this.log?.warn(`hub: token 被拒（${code}），连接已关闭`);
        else if (code === HUB_CLOSE_CODES.HANDSHAKE_TIMEOUT) this.log?.warn(`hub: 握手超时（${code}），连接已关闭`);
        else if (code === HUB_CLOSE_CODES.FRAME_INVALID) this.log?.warn(`hub: 帧非法（${code}），连接已关闭`);
      });
    });
  }

  /** 发送并等待回调；超过 sendTimeoutMs 视为发送超时 → 丢弃并断开（下次调用重连） */
  private sendWithinDeadline(socket: WebSocket, text: string): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (reason: string | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(reason);
      };
      const timer = setTimeout(() => {
        if (this.socket === socket) this.socket = null;
        try {
          socket.terminate();
        } catch {
          // 已关闭
        }
        done(`发送超过 ${this.sendTimeoutMs} ms，已丢弃`);
      }, this.sendTimeoutMs);
      timer.unref?.();
      try {
        socket.send(text, (err) => {
          if (err) {
            done(`发送失败：${err.message}`);
            return;
          }
          done(null);
        });
      } catch (err) {
        done(`发送异常：${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }
}

export function createHubClient(options: HubClientOptions = {}): HubClient {
  return new HubClient(options);
}
