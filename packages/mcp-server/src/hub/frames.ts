// 本地同步通道帧（契约 §4.4.4）：JSON 文本帧，信封 `{ v: 1, type, sentAt, … }`。
// 方向：MCP 服务 → 桌面端（仅此方向）。

import type { ActivityEvent, ActivityTypeCode } from '@adbdeck/core';

/** 通道帧协议号 */
export const HUB_PROTOCOL_VERSION = 1 as const;

/** 通道帧上限（契约 3.4.3） */
export const HUB_FRAME_MAX_BYTES = 8 * 1024 * 1024;

/** 发现文件 hub.json 的内容（桌面端启动时写入） */
export interface HubDiscovery {
  protocol: number;
  port: number;
  token: string;
  pid?: number;
  startedAt?: string;
}

export interface HubHelloFrame {
  v: 1;
  type: 'hub.hello';
  sentAt: string;
  name: string;
  version: string;
  pid: number;
}

export type HubEventBody<T extends ActivityTypeCode = ActivityTypeCode> = Omit<ActivityEvent<T>, 'payload'> & { payload: Record<string, unknown> };

export interface HubEventFrame<T extends ActivityTypeCode = ActivityTypeCode> {
  v: 1;
  type: `hub.event.${T}`;
  sentAt: string;
  event: HubEventBody<T>;
}

export type HubFrame = HubHelloFrame | HubEventFrame;

/** 解析发现文件内容；协议号 / 端口 / token 非法返回 null */
export function parseDiscovery(text: string): HubDiscovery | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (d.protocol !== HUB_PROTOCOL_VERSION) return null;
  if (typeof d.port !== 'number' || !Number.isInteger(d.port) || d.port < 1 || d.port > 65_535) return null;
  if (typeof d.token !== 'string' || d.token.length === 0) return null;
  return {
    protocol: HUB_PROTOCOL_VERSION,
    port: d.port,
    token: d.token,
    pid: typeof d.pid === 'number' ? d.pid : undefined,
    startedAt: typeof d.startedAt === 'string' ? d.startedAt : undefined,
  };
}

export function helloFrame(params: { name: string; version: string; pid: number }, sentAt: string): HubHelloFrame {
  return { v: HUB_PROTOCOL_VERSION, type: 'hub.hello', sentAt, name: params.name, version: params.version, pid: params.pid };
}

/** 事件帧：screenshot 类型的 payload 另含 pngBase64（供截图墙显示） */
export function eventFrame(event: ActivityEvent, sentAt: string, pngBase64?: string): HubEventFrame {
  const base = event.payload as unknown as Record<string, unknown>;
  const payload = event.type === 'screenshot' && pngBase64 !== undefined ? { ...base, pngBase64 } : base;
  const body: HubEventBody = { ...event, payload } as unknown as HubEventBody;
  return { v: HUB_PROTOCOL_VERSION, type: `hub.event.${event.type}`, sentAt, event: body };
}

export function serializeFrame(frame: HubFrame): string {
  return JSON.stringify(frame);
}
