// 配置存储：客户端设置（单例）/ 连接档案 / 配对记录三份 JSON 文件的读写（IPC 契约 4.5「仓储契约」）。
// 不变量 INV-10：写入原子（临时文件 + 重命名）；损坏文件先改名为 .corrupt-<时间戳> 再以默认值重建并附 warning CFG_STORE_CORRUPT。
// P-03：只持久化用户配置（adb 路径、档案、配对记录、别名），不持久化设备状态。
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { SettingsPatch } from '../../shared/channels';
import { LOCALES, isOneOf } from '../../shared/codes';
import type { IpcWarning } from '../../shared/result';
import type { ClientConfig, ConnectionProfile, Pairing, WirelessConnectionMode } from '../../shared/types';
import { ServiceError, argInvalid, isErrnoCode } from '../errors';
import { type FsPort, nodeFs, readText } from './fs-port';

export const SETTINGS_FILE = 'settings.json';
export const PROFILES_FILE = 'profiles.json';
export const PAIRINGS_FILE = 'pairings.json';
export const MAX_PROFILES = 200;
export const MAX_PAIRINGS = 200;
export const MAX_ALIAS_LENGTH = 32;

export const DEFAULT_SETTINGS: ClientConfig = {
  adbPath: null,
  locale: 'zh-CN',
  lastSerial: null,
  hubPort: null,
  rememberLastDevice: true,
};

export interface ConfigStoreOptions {
  dir: string;
  fs?: FsPort;
  now?: () => Date;
  newId?: (prefix: string) => string;
  log?: (message: string) => void;
}

export interface Loaded<T> {
  data: T;
  warning?: IpcWarning;
}

const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/;

export const isValidHost = (host: unknown): host is string => typeof host === 'string' && host.length <= 253 && HOST_RE.test(host);
export const isValidPort = (port: unknown): port is number => typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** 备份 / 损坏副本文件名的时间戳：本地时间 yyyyMMddHHmmss */
export const localTimestamp = (d: Date): string => {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export class ConfigStore {
  private readonly dir: string;
  private readonly fs: FsPort;
  private readonly now: () => Date;
  private readonly newId: (prefix: string) => string;
  private readonly log: (message: string) => void;

  constructor(options: ConfigStoreOptions) {
    this.dir = options.dir;
    this.fs = options.fs ?? nodeFs;
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? ((prefix) => `${prefix}_${randomUUID()}`);
    this.log = options.log ?? (() => undefined);
  }

  // ---------- 客户端设置 ----------

  async getSettings(): Promise<Loaded<ClientConfig>> {
    return this.load(SETTINGS_FILE, { ...DEFAULT_SETTINGS }, normalizeSettings);
  }

  /**
   * patch 语义：只改给出的字段。adbPath 只允许经 ipc:env.setAdbPath 传入（allowAdbPath），ipc:settings.update 拒绝该字段。
   * 写入失败抛 CFG_WRITE_FAILED。
   */
  async updateSettings(patch: SettingsPatch & { adbPath?: string | null }, options: { allowAdbPath?: boolean } = {}): Promise<ClientConfig> {
    const current = (await this.getSettings()).data;
    const next = applySettingsPatch(current, patch, options.allowAdbPath === true);
    await this.save(SETTINGS_FILE, next);
    return next;
  }

  // ---------- 连接档案 ----------

  async listProfiles(): Promise<Loaded<ConnectionProfile[]>> {
    return this.load(PROFILES_FILE, [], isArray);
  }

  async saveProfile(input: { id?: string; alias: string; host: string; port: number; connectionMode: WirelessConnectionMode }): Promise<ConnectionProfile> {
    const { data: list } = await this.listProfiles();
    const alias = typeof input.alias === 'string' ? input.alias.trim() : '';
    if (!alias || Array.from(alias).length > MAX_ALIAS_LENGTH) {
      throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', `别名须为 1–${MAX_ALIAS_LENGTH} 个字符`, { field: 'alias' });
    }
    if (!isValidHost(input.host) || !isValidPort(input.port) || !isOneOf(['wireless_pairing', 'wireless_tcpip'], input.connectionMode)) {
      throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', '主机或端口格式不正确', { field: !isValidHost(input.host) ? 'host' : 'port' });
    }
    const editing = typeof input.id === 'string' && input.id.length > 0;
    const index = editing ? list.findIndex((p) => p.id === input.id) : -1;
    if (editing && index < 0) throw new ServiceError('CFG_PROFILE_NOT_FOUND', '档案已不存在');
    if (list.some((p, i) => i !== index && p.alias === alias)) {
      throw new ServiceError('CFG_PROFILE_ALIAS_DUPLICATE', '别名已存在', { field: 'alias' });
    }
    if (!editing && list.length >= MAX_PROFILES) {
      throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', `档案数量已达上限（${MAX_PROFILES}）`, { field: 'alias' });
    }
    const profile: ConnectionProfile = {
      id: editing ? (list[index].id as string) : this.newId('prf'),
      alias,
      host: input.host,
      port: input.port,
      connectionMode: input.connectionMode,
      lastConnectedAt: editing ? list[index].lastConnectedAt : null,
    };
    const next = editing ? list.map((p, i) => (i === index ? profile : p)) : [...list, profile];
    await this.save(PROFILES_FILE, next);
    return profile;
  }

  async deleteProfile(id: string): Promise<void> {
    const { data: list } = await this.listProfiles();
    const next = list.filter((p) => p.id !== id);
    if (next.length === list.length) throw new ServiceError('CFG_PROFILE_NOT_FOUND', '档案已不存在');
    await this.save(PROFILES_FILE, next);
  }

  async touchProfileConnected(id: string): Promise<ConnectionProfile> {
    const { data: list } = await this.listProfiles();
    const index = list.findIndex((p) => p.id === id);
    if (index < 0) throw new ServiceError('CFG_PROFILE_NOT_FOUND', '档案已不存在');
    const profile: ConnectionProfile = { ...list[index], lastConnectedAt: this.now().toISOString() };
    await this.save(PROFILES_FILE, list.map((p, i) => (i === index ? profile : p)));
    return profile;
  }

  // ---------- 配对记录 ----------

  async listPairings(): Promise<Loaded<Pairing[]>> {
    return this.load(PAIRINGS_FILE, [], isArray);
  }

  async savePairing(input: { host: string; port: number; alias?: string | null }): Promise<Pairing> {
    if (!isValidHost(input.host) || !isValidPort(input.port)) {
      throw argInvalid(!isValidHost(input.host) ? 'host' : 'port', '主机或端口格式不正确');
    }
    let alias: string | null = null;
    if (typeof input.alias === 'string' && input.alias.trim().length > 0) {
      alias = input.alias.trim();
      if (Array.from(alias).length > MAX_ALIAS_LENGTH) throw argInvalid('alias', `别名不能超过 ${MAX_ALIAS_LENGTH} 个字符`);
    }
    const { data: list } = await this.listPairings();
    if (list.length >= MAX_PAIRINGS) throw argInvalid('host', `配对记录已达上限（${MAX_PAIRINGS}）`);
    // 同一地址只保留一条记录，重复保存视为更新时间与别名
    const existing = list.findIndex((p) => p.host === input.host && p.port === input.port);
    const pairing: Pairing = {
      id: existing >= 0 ? list[existing].id : this.newId('pai'),
      host: input.host,
      port: input.port,
      alias,
      pairedAt: this.now().toISOString(),
    };
    const next = existing >= 0 ? list.map((p, i) => (i === existing ? pairing : p)) : [...list, pairing];
    await this.save(PAIRINGS_FILE, next);
    return pairing;
  }

  /** 已不存在时幂等成功（契约：CFG_PAIRING_NOT_FOUND 不因重复删除而报错） */
  async deletePairing(id: string): Promise<void> {
    const { data: list } = await this.listPairings();
    const next = list.filter((p) => p.id !== id);
    if (next.length === list.length) return;
    await this.save(PAIRINGS_FILE, next);
  }

  // ---------- 内部 ----------

  private async load<T>(file: string, defaults: T, normalize: (raw: unknown) => unknown): Promise<Loaded<T>> {
    const path = join(this.dir, file);
    let text: string;
    try {
      text = await readText(this.fs, path);
    } catch (e) {
      if (isErrnoCode(e, 'ENOENT')) return { data: defaults };
      throw new ServiceError('SYS_INTERNAL_ERROR', `读取配置失败：${file}（${errMsg(e)}）`);
    }
    try {
      const value = normalize(JSON.parse(text));
      if (value === null) throw new Error('结构不合法');
      return { data: value as T };
    } catch (e) {
      const corrupt = `${path}.corrupt-${localTimestamp(this.now())}`;
      try {
        await this.fs.rename(path, corrupt);
      } catch (re) {
        this.log(`[config-store] 改名损坏配置失败：${corrupt}（${errMsg(re)}）`);
      }
      try {
        await this.save(file, defaults);
      } catch (we) {
        this.log(`[config-store] 重建默认配置失败：${file}（${errMsg(we)}）`);
      }
      this.log(`[config-store] 配置文件损坏，已备份到 ${corrupt} 并重置：${errMsg(e)}`);
      return { data: defaults, warning: { code: 'CFG_STORE_CORRUPT', message: `配置文件 ${file} 损坏，已备份并重置为默认值` } };
    }
  }

  private async save(file: string, value: unknown): Promise<void> {
    const path = join(this.dir, file);
    const tmp = `${path}.tmp-${randomUUID().slice(0, 8)}`;
    const text = `${JSON.stringify(value, null, 2)}\n`;
    try {
      await this.fs.mkdir(this.dir);
      await this.fs.writeFile(tmp, text);
      await this.fs.rename(tmp, path);
    } catch (e) {
      try {
        await this.fs.unlink(tmp);
      } catch {
        // 临时文件本就不存在
      }
      throw new ServiceError('CFG_WRITE_FAILED', `写入配置失败：${file}（${errMsg(e)}）`);
    }
  }
}

const isArray = (raw: unknown): unknown[] | null => (Array.isArray(raw) ? raw : null);

function normalizeSettings(raw: unknown): ClientConfig | null {
  if (!isRecord(raw)) return null;
  const merged: ClientConfig = { ...DEFAULT_SETTINGS };
  if (typeof raw.adbPath === 'string') merged.adbPath = raw.adbPath;
  if (raw.adbPath === null) merged.adbPath = null;
  if (isOneOf(LOCALES, raw.locale)) merged.locale = raw.locale;
  if (typeof raw.lastSerial === 'string') merged.lastSerial = raw.lastSerial;
  if (raw.lastSerial === null) merged.lastSerial = null;
  if (isValidPort(raw.hubPort)) merged.hubPort = raw.hubPort;
  if (raw.hubPort === null) merged.hubPort = null;
  if (typeof raw.rememberLastDevice === 'boolean') merged.rememberLastDevice = raw.rememberLastDevice;
  return merged;
}

function applySettingsPatch(current: ClientConfig, patch: object, allowAdbPath: boolean): ClientConfig {
  const next: ClientConfig = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'locale':
        if (!isOneOf(LOCALES, value)) throw argInvalid('locale', '不支持的界面语言');
        next.locale = value;
        break;
      case 'lastSerial':
        if (value !== null && typeof value !== 'string') throw argInvalid('lastSerial', '设备序列号须为字符串或空');
        next.lastSerial = value as string | null;
        break;
      case 'hubPort':
        if (value !== null && !isValidPort(value)) throw argInvalid('hubPort', '端口须为 1–65535 的整数或空');
        next.hubPort = value as number | null;
        break;
      case 'rememberLastDevice':
        if (typeof value !== 'boolean') throw argInvalid('rememberLastDevice', '须为布尔值');
        next.rememberLastDevice = value;
        break;
      case 'adbPath':
        if (!allowAdbPath) throw argInvalid('adbPath', 'adb 路径只能经「选择 adb 路径」修改');
        if (value !== null && typeof value !== 'string') throw argInvalid('adbPath', 'adb 路径须为字符串或空');
        next.adbPath = value as string | null;
        break;
      default:
        throw argInvalid(key, `未知设置项：${key}`);
    }
  }
  return next;
}
