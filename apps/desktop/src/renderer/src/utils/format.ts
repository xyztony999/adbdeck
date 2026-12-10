// 显示格式（PageSpec 1.4）：时间 / 耗时 / 字节 / 相对时间；以及少量界面侧的派生计算。
import { t } from '@/locales/zh-CN';

const pad2 = (n: number): string => String(n).padStart(2, '0');

const toDate = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** 当天显示 HH:mm:ss，跨天显示 MM-DD HH:mm:ss；无效显示 — */
export const formatTime = (iso: string | null | undefined, now: Date = new Date()): string => {
  const d = toDate(iso);
  if (!d) return t.common.none;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const hms = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  return sameDay ? hms : `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hms}`;
};

/** 日志行时间：HH:mm:ss.mmm */
export const formatClock = (iso: string): string => {
  const d = toDate(iso);
  if (!d) return iso;
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};

/** 耗时：< 1000 显示 ms，否则 N.N s */
export const formatDuration = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return t.common.none;
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
};

/** 字节：1024 进制，保留 1 位小数 */
export const formatBytes = (n: number | null | undefined): string => {
  if (n === null || n === undefined || Number.isNaN(n)) return t.common.none;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(1)} ${units[i]}`;
};

/** 相对时间：N 秒 / 分钟 / 小时 / 天前 */
export const relativeTime = (iso: string | null | undefined, now: Date = new Date()): string => {
  const d = toDate(iso);
  if (!d) return t.pairedDevices.never;
  const diff = Math.max(0, now.getTime() - d.getTime());
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s} 秒前`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
};

/** tcp 设备的 serial（ip:port）拆出 host / port */
export const parseHostPort = (serial: string): { host: string; port: number } | null => {
  const m = serial.match(/^(.+):(\d+)$/);
  if (!m) return null;
  return { host: m[1], port: Number(m[2]) };
};

/** 截图建议文件名：adbdeck-<serial>-<yyyyMMddHHmmss>.png */
export const suggestedShotName = (serial: string, now: Date = new Date()): string => {
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  const safe = serial.replace(/[^A-Za-z0-9._-]/g, '_');
  return `adbdeck-${safe}-${stamp}.png`;
};

/** 字节 → Blob URL（释放旧的） */
export const toBlobUrl = (png: Uint8Array | undefined, previous?: string | null): string | null => {
  if (previous) URL.revokeObjectURL(previous);
  if (!png || png.length === 0) return null;
  return URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
};

/** 截图坐标换算（PageSpec 4.3）：以图片渲染尺寸与原始尺寸的等比关系换算，四舍五入；越界返回 null */
export const screenPoint = (
  offsetX: number,
  offsetY: number,
  renderedWidth: number,
  renderedHeight: number,
  width: number,
  height: number,
): { x: number; y: number } | null => {
  if (renderedWidth <= 0 || renderedHeight <= 0 || width <= 0 || height <= 0) return null;
  if (offsetX < 0 || offsetY < 0 || offsetX > renderedWidth || offsetY > renderedHeight) return null;
  const x = Math.round((offsetX * width) / renderedWidth);
  const y = Math.round((offsetY * height) / renderedHeight);
  if (x < 0 || x >= width || y < 0 || y >= height) return null;
  return { x, y };
};

/** 容器内等比缩放后的渲染尺寸：renderedWidth = min(容器宽, 容器高 × width / height) */
export const fittedSize = (containerWidth: number, containerHeight: number, width: number, height: number): { width: number; height: number } => {
  if (width <= 0 || height <= 0 || containerWidth <= 0 || containerHeight <= 0) return { width: 0, height: 0 };
  const scale = Math.min(containerWidth / width, containerHeight / height);
  return { width: Math.floor(width * scale), height: Math.floor(height * scale) };
};

/** 滑动时长夹到 50–5 000 ms */
export const clampSwipeDuration = (ms: number): number => Math.min(5000, Math.max(50, Math.round(ms)));

export const isAscii = (s: string): boolean => /^[\x20-\x7e]*$/.test(s);
