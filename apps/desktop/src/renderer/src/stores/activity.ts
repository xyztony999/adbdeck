// Pinia：活动流水与截图墙（PageSpec 1.3 / 4.3 / 4.8；EC-06：界面侧事实源 = 主进程事件总线）。
// 仅订阅 ipc:event.activity 自行累积（环形 2 000 条事件 / 200 张截图 / 100 MB），不设查询通道（I-10）。
import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { ActivityBroadcast, Screenshot } from '../../../shared/types';
import { onActivity } from '@/api/host';
import { toBlobUrl } from '@/utils/format';

export const EVENT_RING = 2000;
export const SHOT_RING = 200;
export const SHOT_BYTES_CAP = 100 * 1024 * 1024;

export interface ShotItem {
  /** screenshotId（两来源共用） */
  id: string;
  event: ActivityBroadcast<'screenshot'>;
  png: Uint8Array | null;
  url: string | null;
}

export const useActivityStore = defineStore('activity', () => {
  /** 新的在前 */
  const events = ref<ActivityBroadcast[]>([]);
  const shots = ref<ShotItem[]>([]);
  const unread = ref(0);
  /** 每台设备最近一张截图（控制台接管 MCP 来源截图；本机截图共用同一链路） */
  const lastScreenshotBySerial = ref<Record<string, ShotItem | null>>({});
  /** 非当前设备收到 MCP 截图时在侧栏打圆点 */
  const mcpDots = ref<Record<string, boolean>>({});
  /** 本机截图的字节：invoke 结果先到或事件先到都能接上 */
  const pendingPng = ref<Record<string, Uint8Array>>({});

  let seen: string[] = [];
  let shotBytes = 0;
  let offs: Array<() => void> = [];

  const rememberId = (id: string): boolean => {
    if (seen.includes(id)) return false;
    seen.push(id);
    if (seen.length > EVENT_RING * 2) seen = seen.slice(EVENT_RING);
    return true;
  };

  function revoke(shot: ShotItem): void {
    if (shot.url) URL.revokeObjectURL(shot.url);
    if (shot.png) shotBytes -= shot.png.byteLength;
  }

  function attachPng(id: string, png: Uint8Array): void {
    const shot = shots.value.find((s) => s.id === id);
    if (shot && !shot.png) {
      shot.png = png;
      shot.url = toBlobUrl(png);
      shotBytes += png.byteLength;
      // 已接到墙上，才释放暂存
      delete pendingPng.value[id];
    }
    const serial = shot?.event.serial;
    if (serial && lastScreenshotBySerial.value[serial]?.id === id) lastScreenshotBySerial.value[serial] = shot ?? null;
  }

  function pushShot(e: ActivityBroadcast<'screenshot'>): void {
    const id = e.payload.screenshotId;
    if (shots.value.some((s) => s.id === id)) return;
    const png = e.png ?? pendingPng.value[id] ?? null;
    const shot: ShotItem = { id, event: e, png, url: toBlobUrl(png) };
    if (png) {
      shotBytes += png.byteLength;
      delete pendingPng.value[id];
    }
    shots.value.unshift(shot);
    while (shots.value.length > SHOT_RING || shotBytes > SHOT_BYTES_CAP) {
      const last = shots.value.pop();
      if (!last) break;
      revoke(last);
    }
    if (e.serial) lastScreenshotBySerial.value = { ...lastScreenshotBySerial.value, [e.serial]: shot };
  }

  function handle(e: ActivityBroadcast): void {
    if (!rememberId(e.id)) return;
    events.value.unshift(e);
    if (events.value.length > EVENT_RING) events.value.length = EVENT_RING;
    unread.value = Math.min(unread.value + 1, 9999);
    if (e.type === 'screenshot') {
      pushShot(e as ActivityBroadcast<'screenshot'>);
      if (e.source === 'mcp' && e.serial) mcpDots.value = { ...mcpDots.value, [e.serial]: true };
    }
  }

  function init(): void {
    if (offs.length > 0) return;
    offs.push(onActivity(handle));
  }

  /** 本机截图（screen.capture 响应）到达：两来源共用一条更新链路 */
  function attachLocalScreenshot(s: Screenshot): void {
    pendingPng.value = { ...pendingPng.value, [s.id]: s.png };
    attachPng(s.id, s.png);
  }

  function markRead(): void {
    unread.value = 0;
  }

  function clearDot(serial: string): void {
    const next = { ...mcpDots.value };
    delete next[serial];
    mcpDots.value = next;
  }

  /** 清空流水列表（本地）；截图墙不受影响 */
  function clearEvents(): void {
    events.value = [];
  }

  function removeShot(id: string): void {
    const idx = shots.value.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const [shot] = shots.value.splice(idx, 1);
    if (shot) revoke(shot);
  }

  function saveShotPng(id: string): Uint8Array | null {
    return shots.value.find((s) => s.id === id)?.png ?? null;
  }

  return {
    events,
    shots,
    unread,
    lastScreenshotBySerial,
    mcpDots,
    init,
    attachLocalScreenshot,
    markRead,
    clearDot,
    clearEvents,
    removeShot,
    saveShotPng,
  };
});
