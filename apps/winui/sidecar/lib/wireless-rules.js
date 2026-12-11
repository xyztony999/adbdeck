// 无线接入的纯规则（二维码材料、已配对设备的在线判定与排序）：
// 整文件迁移自 apps/desktop/src/shared/wireless.ts（主进程与渲染层共用一份的用意在 sidecar 同样成立：
// 与 Electron 并存期不共享代码，但规则文本逐行同源，避免两处各写一遍而漂移）。
'use strict';

/** 二维码名称长度上限 */
const QR_NAME_MAX_LENGTH = 32;
/** 主机名取不到，或安全化后不含任何字母 / 数字（为空，或纯中文主机名得到的一串 -）时的名称 */
const QR_NAME_FALLBACK = 'adbdeck';

/** 名称只保留字母 / 数字 / - / .，其余字符替换为 -（WIFI:T:ADB 的 S: 段不做转义，非 ASCII 会让手机解析失败）；结果可能为空 */
const sanitizeQrName = (raw) => raw.replace(/[^A-Za-z0-9.-]/g, '-').slice(0, QR_NAME_MAX_LENGTH);

/** 安全化后的名称不含任何字母 / 数字时取 adbdeck，否则原样 */
const qrNameOrDefault = (name) => (/[A-Za-z0-9]/.test(name) ? name : QR_NAME_FALLBACK);

/** 电脑主机名 → 二维码名称：ASCII 安全化、≤ 32 字符，不含字母或数字时取 adbdeck */
const safeQrName = (hostname) => qrNameOrDefault(sanitizeQrName(hostname));

/** 二维码内容；name 须已经过 sanitizeQrName，password 为 6 位数字 */
const buildQrUri = (name, password) => `WIFI:T:ADB;S:${name};P:${password};;`;

/** 连接地址（tcp 设备的 serial 形态） */
const addressOf = (host, port) => `${host}:${port}`;

/**
 * 已配对设备是否在线：host:port 等于某 state=device 的 tcp 设备的 serial 或解析地址（IPC-13）；实时计算、不存储。
 * adb 自己经 mDNS 连上的无线传输 serial 是服务名（adb-<sn>-<suffix>._adb-tls-connect._tcp），核心在 address 上给出 ip:port，
 * 这种设备要按 address 判在线，否则侧栏里「已配对设备」会一直显示离线。
 */
const isOnlineAddress = (host, port, devices) => {
  const serial = addressOf(host, port);
  return devices.some((d) => d.transport === 'tcp' && d.state === 'device' && (d.serial === serial || d.address === serial));
};

const timeOf = (iso) => (iso === null ? Number.NaN : Date.parse(iso));

/** 列表顺序：按 lastConnectedAt 倒序，null（或无法解析）在后 */
const compareByLastConnected = (a, b) => {
  const ta = timeOf(a.lastConnectedAt);
  const tb = timeOf(b.lastConnectedAt);
  if (Number.isNaN(ta)) return Number.isNaN(tb) ? 0 : 1;
  if (Number.isNaN(tb)) return -1;
  return tb - ta;
};

/** 记录 → 响应视图（online 按当前设备列表计算），并按 ipc:pairedDevices.list 的顺序排列 */
const toPairedViews = (list, devices) =>
  list.map((p) => ({ ...p, online: isOnlineAddress(p.host, p.port, devices) })).sort(compareByLastConnected);

module.exports = { QR_NAME_FALLBACK, sanitizeQrName, qrNameOrDefault, safeQrName, buildQrUri, addressOf, isOnlineAddress, compareByLastConnected, toPairedViews };
