// 客户端设置只读加载（api-client-winui §2.4 承载迁移表：config-store 同一 configDir 约定，文件格式与路径不变）。
// 批次①只迁移 settings.get 需要的读路径；写路径（settings.update / env.setAdbPath / 已配对设备）随批次②迁移。
// 与 Electron config-store.ts 的差异（并存期安全）：损坏文件**不**改名备份、不重建默认文件——
// 只返回默认值 + CFG_STORE_CORRUPT warning，避免与 Electron 写路径在同一文件上竞争；备份/重建随写路径一起迁移。
// 默认值与归一规则逐字段随迁自 apps/desktop/src/main/services/config-store.ts（DEFAULT_SETTINGS / normalizeSettings）。
'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const SETTINGS_FILE = 'settings.json';

/** LOCALES 取值随迁自 apps/desktop/src/shared/codes.ts:74（核心 enums 未登记 locale 枚举池） */
const LOCALES = ['zh-CN', 'en-US'];

const DEFAULT_SETTINGS = {
  adbPath: null,
  locale: 'zh-CN',
  lastSerial: null,
  hubPort: null,
  rememberLastDevice: true,
};

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isValidPort = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535;
const isLocale = (v) => typeof v === 'string' && LOCALES.includes(v);

/** 归一规则与 config-store.ts normalizeSettings 一致：只认合法字段，非法一律回默认 */
const normalizeSettings = (raw) => {
  if (!isRecord(raw)) return null;
  const merged = { ...DEFAULT_SETTINGS };
  if (typeof raw.adbPath === 'string') merged.adbPath = raw.adbPath;
  if (raw.adbPath === null) merged.adbPath = null;
  if (isLocale(raw.locale)) merged.locale = raw.locale;
  if (typeof raw.lastSerial === 'string') merged.lastSerial = raw.lastSerial;
  if (raw.lastSerial === null) merged.lastSerial = null;
  if (isValidPort(raw.hubPort)) merged.hubPort = raw.hubPort;
  if (raw.hubPort === null) merged.hubPort = null;
  if (typeof raw.rememberLastDevice === 'boolean') merged.rememberLastDevice = raw.rememberLastDevice;
  return merged;
};

/**
 * 读 <dir>/settings.json → { data: ClientConfig, warning? }。
 * 文件不存在 → 默认值；损坏 → 默认值 + warning CFG_STORE_CORRUPT（IPC-1 口径）；任何读取 IO 异常 → 默认值（不阻塞 sidecar 启动）。
 */
const loadSettings = (dir) => {
  let text;
  try {
    text = readFileSync(join(dir, SETTINGS_FILE), 'utf8');
  } catch {
    return { data: { ...DEFAULT_SETTINGS } };
  }
  try {
    const value = normalizeSettings(JSON.parse(text));
    if (value === null) throw new Error('结构不合法');
    return { data: value };
  } catch {
    return {
      data: { ...DEFAULT_SETTINGS },
      warning: { code: 'CFG_STORE_CORRUPT', message: `配置文件 ${SETTINGS_FILE} 损坏，已回退默认值` },
    };
  }
};

module.exports = { SETTINGS_FILE, DEFAULT_SETTINGS, LOCALES, loadSettings };
