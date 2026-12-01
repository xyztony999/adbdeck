// tool.screen_take_screenshot —— 双投递（P-05 / ADR-005）：
// (a) image 内容返回调用方；(b) 桌面端在线时经通道推送 hub.event.screenshot（含 pngBase64）显示在活动流水与截图墙。

import type { ActivityEvent, Screenshot } from '@adbdeck/core';
import { defineTool, OPEN_WORLD, type AnyToolDefinition } from './define';
import { screenTakeScreenshotSchema } from './schemas';

interface ScreenshotResult {
  screenshot: Screenshot;
  event: ActivityEvent<'screenshot'>;
}

/** 在能力调用期间收集本实例的活动事件，调用结束后立即取消订阅 */
export async function collectEvents<T>(env: { core: { events: { on(handler: (e: ActivityEvent) => void): () => void } } }, fn: () => Promise<T>): Promise<{ result: T; events: ActivityEvent[] }> {
  const events: ActivityEvent[] = [];
  const off = env.core.events.on((e) => events.push(e));
  try {
    const result = await fn();
    return { result, events };
  } finally {
    off();
  }
}

export const SCREEN_TOOLS: AnyToolDefinition[] = [
  defineTool({
    name: 'screen_take_screenshot',
    title: '截图',
    description: '抓取设备当前屏幕并直接返回图片（image/png）；需要「看」界面、确认点击结果或取坐标时调用。',
    schema: screenTakeScreenshotSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true },
    async run(args, env): Promise<ScreenshotResult> {
      const { result, events } = await collectEvents(env, () => env.core.screen.capture(args.serial));
      // 并发调用时只取属于本次截图的事件
      const event = events.find(
        (e) => e.type === 'screenshot' && (e as ActivityEvent<'screenshot'>).payload.screenshotId === result.id,
      ) as ActivityEvent<'screenshot'> | undefined;
      if (!event) throw new Error('screenshot activity event missing');
      // 截图字节经通道帧的可选字段附带（INV-02 / API-5）；客户端离线时静默丢弃
      env.hub.push(event, { pngBase64: Buffer.from(result.png).toString('base64') });
      return { screenshot: result, event };
    },
    // structuredContent 只含元数据，不含字节（D-06）
    toStructured(r) {
      return {
        screenshotId: r.screenshot.id,
        serial: r.screenshot.serial,
        width: r.screenshot.width,
        height: r.screenshot.height,
        tookMs: r.screenshot.tookMs,
        mimeType: 'image/png',
      };
    },
    image(r) {
      return { data: Buffer.from(r.screenshot.png).toString('base64'), mimeType: 'image/png' };
    },
  }),
];
