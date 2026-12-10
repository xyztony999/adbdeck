// 无线接入的纯规则（主进程与渲染层共用一份，避免两处各写一遍而漂移）：
// 二维码材料（IPC 契约 3.4.3 / I-16）与已配对设备的在线判定、排序（IPC 契约 4.1.2 / IPC-13）。
import type { Device, PairedDevice, PairedDeviceView } from './types';

/** 二维码名称长度上限 */
const QR_NAME_MAX_LENGTH = 32;
/** 主机名取不到，或安全化后不含任何字母 / 数字（为空，或纯中文主机名得到的一串 -）时的名称 */
export const QR_NAME_FALLBACK = 'adbdeck';

/** 名称只保留字母 / 数字 / - / .，其余字符替换为 -（WIFI:T:ADB 的 S: 段不做转义，非 ASCII 会让手机解析失败）；结果可能为空 */
export const sanitizeQrName = (raw: string): string => raw.replace(/[^A-Za-z0-9.-]/g, '-').slice(0, QR_NAME_MAX_LENGTH);

/** 安全化后的名称不含任何字母 / 数字时取 adbdeck，否则原样 */
export const qrNameOrDefault = (name: string): string => (/[A-Za-z0-9]/.test(name) ? name : QR_NAME_FALLBACK);

/** 电脑主机名 → 二维码名称：ASCII 安全化、≤ 32 字符，不含字母或数字时取 adbdeck */
export const safeQrName = (hostname: string): string => qrNameOrDefault(sanitizeQrName(hostname));

/** 二维码内容；name 须已经过 sanitizeQrName，password 为 6 位数字 */
export const buildQrUri = (name: string, password: string): string => `WIFI:T:ADB;S:${name};P:${password};;`;

/** 连接地址（tcp 设备的 serial 形态） */
export const addressOf = (host: string, port: number): string => `${host}:${port}`;

type OnlineDevice = Pick<Device, 'serial' | 'state' | 'transport'>;

/** 已配对设备是否在线：host:port 等于某 state=device 的 tcp 设备的 serial（IPC-13）；实时计算、不存储 */
export const isOnlineAddress = (host: string, port: number, devices: readonly OnlineDevice[]): boolean => {
  const serial = addressOf(host, port);
  return devices.some((d) => d.serial === serial && d.transport === 'tcp' && d.state === 'device');
};

const timeOf = (iso: string | null): number => (iso === null ? Number.NaN : Date.parse(iso));

/** 列表顺序：按 lastConnectedAt 倒序，null（或无法解析）在后 */
export const compareByLastConnected = (a: PairedDevice, b: PairedDevice): number => {
  const ta = timeOf(a.lastConnectedAt);
  const tb = timeOf(b.lastConnectedAt);
  if (Number.isNaN(ta)) return Number.isNaN(tb) ? 0 : 1;
  if (Number.isNaN(tb)) return -1;
  return tb - ta;
};

/** 记录 → 响应视图（online 按当前设备列表计算），并按 ipc:pairedDevices.list 的顺序排列 */
export const toPairedViews = (list: readonly PairedDevice[], devices: readonly OnlineDevice[]): PairedDeviceView[] =>
  list.map((p) => ({ ...p, online: isOnlineAddress(p.host, p.port, devices) })).sort(compareByLastConnected);
