// 活动事件汇（D3 §4.1.2 / D-07）与 id 生成。
// 活动事件不可变，只携带设备 serial 与操作记录 id（INV-02）；核心实例、MCP 通道客户端与桌面端总线共用此汇。

import { randomUUID } from 'node:crypto';
import { ID_PREFIX } from './constants';
import type { ActivitySourceCode, ActivityTypeCode } from './enums';
import type { ActivityEvent, ActivityPayloadMap } from './types';

/** 事件汇：on 返回取消函数；handler 内异常被捕获，不影响事件来源的能力返回（契约 core.events.on） */
export interface EventSink {
  on(handler: (event: ActivityEvent) => void): () => void;
  emit(event: ActivityEvent): void;
}

export function defaultStderrWriter(message: string): void {
  // 核心日志一律走 stderr（MC-06）；不使用 console.log / stdout
  process.stderr.write(`[adbdeck-core] ${message}\n`);
}

export function createEventSink(
  onError: (err: unknown, event: ActivityEvent) => void = (err, event) => {
    defaultStderrWriter(`activity handler error (type=${event.type}): ${describeError(err)}`);
  },
): EventSink {
  const handlers = new Set<(event: ActivityEvent) => void>();
  return {
    on(handler) {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    emit(event) {
      for (const handler of Array.from(handlers)) {
        try {
          handler(event);
        } catch (err) {
          try {
            onError(err, event);
          } catch {
            // 日志出口本身失败时彻底静默：事件投递不能反向影响能力返回
          }
        }
      }
    },
  };
}

/** 记录 id：`<前缀>_<uuid>`（契约 §3.1.3） */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export function newEventId(): string {
  return newId(ID_PREFIX.event);
}

/** 构造活动事件（按 type 取 payload 形态） */
export function createActivityEvent<T extends ActivityTypeCode>(
  type: T,
  source: ActivitySourceCode,
  at: string,
  serial: string | null,
  payload: ActivityPayloadMap[T],
): ActivityEvent<T> {
  return { id: newEventId(), type, serial, source, at, payload };
}

export function describeError(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}
