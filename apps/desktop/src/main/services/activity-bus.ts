// 活动事件总线（界面侧事实源，EC-06）：核心实例的活动事件 + 通道服务端收到的 hub 帧 → 订阅者（主进程广播 ipc:event.activity）。
// 不做节流（IPC 契约 3.1.3：活动事件为低频）；MCP 来源的截图把 pngBase64 解码为 png: Uint8Array 附加（IPC-8）。
// 职责边界：CoreManager / HubServer 只向总线发布；总线 → 渲染层的广播由装配函数 connectActivityBroadcast 完成（入口 index.ts 调用）。
import type { ActivityBroadcast, ActivityEvent, ActivityType } from '../../shared/types';
import { ACTIVITY_SOURCES, ACTIVITY_TYPES, isOneOf } from '../../shared/codes';
import type { Broadcast } from '../ipc/types';

export const HUB_PROTOCOL = 1;
/** 通道帧上限（D3 3.4.3） */
export const HUB_FRAME_MAX_BYTES = 8 * 1024 * 1024;

export type ActivityHandler = (event: ActivityBroadcast) => void;

export class HubFrameError extends Error {
  readonly code: 'HUB_FRAME_INVALID';
  constructor(message: string) {
    super(message);
    this.name = 'HubFrameError';
    this.code = 'HUB_FRAME_INVALID';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 校验活动事件结构（来自通道帧时为不可信输入）；不合法返回 null */
export const parseActivityEvent = (raw: unknown): ActivityEvent | null => {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || typeof raw.at !== 'string') return null;
  if (!isOneOf(ACTIVITY_TYPES, raw.type)) return null;
  if (!isOneOf(ACTIVITY_SOURCES, raw.source)) return null;
  if (raw.serial !== null && typeof raw.serial !== 'string') return null;
  if (!isRecord(raw.payload)) return null;
  return {
    id: raw.id,
    type: raw.type as ActivityType,
    serial: raw.serial as string | null,
    source: raw.source,
    at: raw.at,
    payload: raw.payload as unknown as ActivityEvent['payload'],
  };
};

export const decodeBase64 = (b64: string): Uint8Array => {
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
};

/**
 * 解析通道帧文本：{ v: 1, type: 'hub.event.<type>', sentAt, event: ActivityEvent, pngBase64? }。
 * v ≠ 1 / 无法解析 / type 非法 → 抛 HubFrameError（服务端以 4003 关闭）。
 */
export const decodeHubFrame = (text: string): ActivityBroadcast => {
  if (Buffer.byteLength(text, 'utf8') > HUB_FRAME_MAX_BYTES) throw new HubFrameError('帧超过 8 MB');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HubFrameError('帧不是合法 JSON');
  }
  if (!isRecord(raw)) throw new HubFrameError('帧不是对象');
  if (raw.v !== HUB_PROTOCOL) throw new HubFrameError(`协议版本不支持：${String(raw.v)}`);
  if (typeof raw.type !== 'string' || !raw.type.startsWith('hub.event.')) throw new HubFrameError(`帧类型非法：${String(raw.type)}`);
  if (!isOneOf(ACTIVITY_TYPES, raw.type.slice('hub.event.'.length))) throw new HubFrameError(`事件类型非法：${raw.type}`);
  if (typeof raw.sentAt !== 'string') throw new HubFrameError('缺少 sentAt');
  const event = parseActivityEvent(raw.event);
  if (!event) throw new HubFrameError('event 结构不合法');
  if (event.type !== raw.type.slice('hub.event.'.length)) throw new HubFrameError('event.type 与帧类型不一致');

  // 只把契约字段转发给渲染层；pngBase64 解码后从 payload 中移除，避免大字符串重复投递
  const payload: Record<string, unknown> = { ...event.payload };
  let png: Uint8Array | undefined;
  if (event.type === 'screenshot' && typeof payload.pngBase64 === 'string') {
    png = decodeBase64(payload.pngBase64);
    delete payload.pngBase64;
  }
  const broadcast: ActivityBroadcast = { ...event, payload: payload as unknown as ActivityEvent['payload'] };
  if (png) broadcast.png = png;
  return broadcast;
};

export class ActivityBus {
  private readonly handlers = new Set<ActivityHandler>();

  subscribe(handler: ActivityHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /** 发布一条活动事件（本机核心事件或解码后的通道帧）；handler 内异常被捕获，不影响事件来源 */
  publish(event: ActivityBroadcast): void {
    for (const handler of Array.from(this.handlers)) {
      try {
        handler(event);
      } catch {
        // 订阅者异常不影响其他订阅者
      }
    }
  }

  publishLocal(event: ActivityEvent): void {
    this.publish(event as ActivityBroadcast);
  }

  /** 通道帧入口：返回解析结果，由服务端决定是否以 4003 关闭 */
  publishHubFrame(text: string): { ok: true; event: ActivityBroadcast } | { ok: false; reason: string } {
    try {
      const event = decodeHubFrame(text);
      this.publish(event);
      return { ok: true, event };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
}

/**
 * 装配（EC-06 链路第二段）：活动事件总线 → 主进程广播 ipc:event.activity → 渲染层 store。
 * EC-06 链路：核心事件 / hub 帧 → 总线 → ipc:event.activity → 渲染层 store。
 * 须在 HubServer / CoreManager 创建之前调用（二者只向总线发布），保证启动起的事件不丢；返回退订函数，应用退出时调用。
 */
export const connectActivityBroadcast = (bus: ActivityBus, broadcast: Broadcast): (() => void) =>
  bus.subscribe((event) => broadcast('ipc:event.activity', event));
