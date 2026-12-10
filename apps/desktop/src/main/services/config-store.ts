// 配置存储：客户端设置（单例）/ 已配对设备两份 JSON 文件的读写（IPC 契约 4.5「仓储契约」）。
// 不变量 INV-10：写入原子（临时文件 + 重命名）；损坏文件先改名为 .corrupt-<时间戳> 再以默认值重建并附 warning CFG_STORE_CORRUPT。
// 同一文件的读-改-写串行执行（见 modify）：并发到达的写操作不会拿旧内容互相覆盖。
// P-03：只持久化用户配置（adb 路径、已配对设备的连接地址与别名），不持久化设备状态。
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { SettingsPatch } from '../../shared/channels';
import { LOCALES, WIRELESS_CONNECTION_MODES, isOneOf } from '../../shared/codes';
import type { IpcWarning } from '../../shared/result';
import type { ClientConfig, PairedDevice, WirelessConnectionMode } from '../../shared/types';
import { ServiceError, argInvalid, isErrnoCode } from '../errors';
import { type FsPort, nodeFs, readText } from './fs-port';

export const SETTINGS_FILE = 'settings.json';
/** v1.2 起取代 profiles.json / pairings.json（旧文件不再读取、不迁移，IPC-14） */
export const PAIRED_DEVICES_FILE = 'paired-devices.json';
export const MAX_PAIRED_DEVICES = 200;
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

/** 已配对设备的写入入参（ipc:pairedDevices.save 载荷）：alias / pairedAt 未传（undefined）时保留原值 */
export interface PairedDeviceInput {
  id?: string;
  alias?: string | null;
  host: string;
  port: number;
  connectionMode: WirelessConnectionMode;
  pairedAt?: string | null;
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
  /** 各文件进行中的写队列：同一文件的读-改-写依次执行，后到的基于前一次写完后的内容，不会互相覆盖 */
  private readonly writes = new Map<string, Promise<unknown>>();

  constructor(options: ConfigStoreOptions) {
    this.dir = options.dir;
    this.fs = options.fs ?? nodeFs;
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? ((prefix) => `${prefix}_${randomUUID()}`);
    this.log = options.log ?? (() => undefined);
  }

  /**
   * 串行执行同一文件的一次读-改-写。并发到达的写操作各自基于最新内容；
   * 前一次失败（或被拒绝）不阻塞后一次，后一次也不会拿前一次读到的旧内容去写。
   */
  private modify<T>(file: string, task: () => Promise<T>): Promise<T> {
    const previous = this.writes.get(file) ?? Promise.resolve();
    const result = previous.then(task, task);
    this.writes.set(
      file,
      result.catch(() => undefined),
    );
    return result;
  }

  // ---------- 客户端设置 ----------

  async getSettings(): Promise<Loaded<ClientConfig>> {
    return this.load(SETTINGS_FILE, { ...DEFAULT_SETTINGS }, normalizeSettings);
  }

  /**
   * patch 语义：只改给出的字段。adbPath 只允许经 ipc:env.setAdbPath 传入（allowAdbPath），ipc:settings.update 拒绝该字段。
   * 写入失败抛 CFG_WRITE_FAILED。
   */
  updateSettings(patch: SettingsPatch & { adbPath?: string | null }, options: { allowAdbPath?: boolean } = {}): Promise<ClientConfig> {
    return this.modify(SETTINGS_FILE, async () => {
      const current = (await this.getSettings()).data;
      const next = applySettingsPatch(current, patch, options.allowAdbPath === true);
      await this.save(SETTINGS_FILE, next);
      return next;
    });
  }

  // ---------- 已配对设备 ----------

  async listPairedDevices(): Promise<Loaded<PairedDevice[]>> {
    return this.load(PAIRED_DEVICES_FILE, [], normalizePairedDevices);
  }

  /**
   * 新建或编辑已配对设备（upsert，I-14）：有 id → 更新该条；无 id → 已有同 host:port 的记录则更新它，否则新建。
   * 记录只写 PairedDevice 的字段：配对端口、配对码、二维码密码永不落盘（INV-13 / P-11）；别名不要求唯一。
   * 未传 alias / pairedAt 时保留原值。
   */
  savePairedDevice(input: PairedDeviceInput): Promise<PairedDevice> {
    return this.modify(PAIRED_DEVICES_FILE, async () => {
      const alias = normalizeAlias(input.alias);
      if (!isValidHost(input.host) || !isValidPort(input.port) || !isOneOf(WIRELESS_CONNECTION_MODES, input.connectionMode)) {
        const field = !isValidHost(input.host) ? 'host' : !isValidPort(input.port) ? 'port' : 'connectionMode';
        throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', '主机或端口格式不正确', { field });
      }
      const { data: list } = await this.listPairedDevices();
      const editing = typeof input.id === 'string' && input.id.length > 0;
      let index = -1;
      if (editing) {
        index = list.findIndex((p) => p.id === input.id);
        if (index < 0) throw new ServiceError('CFG_PROFILE_NOT_FOUND', '已配对设备记录已不存在');
        // 编辑时把地址改成另一条记录的地址，会让两条记录指向同一处（INV-13：同一 host:port 至多一条）
        if (list.some((p, i) => i !== index && p.host === input.host && p.port === input.port)) {
          throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', '这个地址已被另一台已配对设备使用', { field: 'host', reason: 'address_in_use' });
        }
      } else {
        index = list.findIndex((p) => p.host === input.host && p.port === input.port);
        if (index < 0 && list.length >= MAX_PAIRED_DEVICES) {
          throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', `已配对设备数量已达上限（${MAX_PAIRED_DEVICES}）`, { field: 'host' });
        }
      }
      const previous = index >= 0 ? list[index] : null;
      const record: PairedDevice = {
        id: previous ? previous.id : this.newId('prd'),
        alias: alias === undefined ? (previous?.alias ?? null) : alias,
        host: input.host,
        port: input.port,
        connectionMode: input.connectionMode,
        pairedAt: input.pairedAt ?? previous?.pairedAt ?? null,
        lastConnectedAt: previous?.lastConnectedAt ?? null,
      };
      const next = previous ? list.map((p, i) => (i === index ? record : p)) : [...list, record];
      await this.save(PAIRED_DEVICES_FILE, next);
      return record;
    });
  }

  /** 已不存在时幂等成功（契约：ipc:pairedDevices.delete 已不存在时不报错）；删除不级联设备、不取消设备侧配对（ADR-006） */
  deletePairedDevice(id: string): Promise<void> {
    return this.modify(PAIRED_DEVICES_FILE, async () => {
      const { data: list } = await this.listPairedDevices();
      if (!list.some((p) => p.id === id)) return;
      await this.save(PAIRED_DEVICES_FILE, list.filter((p) => p.id !== id));
    });
  }

  /** 连接已配对设备成功后更新 lastConnectedAt（O-6） */
  touchPairedDeviceConnected(id: string): Promise<PairedDevice> {
    return this.modify(PAIRED_DEVICES_FILE, async () => {
      const { data: list } = await this.listPairedDevices();
      const index = list.findIndex((p) => p.id === id);
      if (index < 0) throw new ServiceError('CFG_PROFILE_NOT_FOUND', '已配对设备记录已不存在');
      const record: PairedDevice = { ...list[index], lastConnectedAt: this.now().toISOString() };
      await this.save(PAIRED_DEVICES_FILE, list.map((p, i) => (i === index ? record : p)));
      return record;
    });
  }

  /**
   * 刷新连接端口的回写（O-6a）。新地址若与另一条记录相同，说明两条记录本来就是同一台设备
   * （旧记录的端口过期后又被重新配对了一次）：合并为一条以维持「同一 host:port 至多一条」（INV-13）。
   * 保留被刷新的这条；它没有别名的，沿用另一条的；配对时间 / 上次连接时间取两者中较晚的——被并入那条上的信息不丢。
   */
  updatePairedDevicePort(id: string, port: number): Promise<PairedDevice> {
    return this.modify(PAIRED_DEVICES_FILE, async () => {
      const { data: list } = await this.listPairedDevices();
      const index = list.findIndex((p) => p.id === id);
      if (index < 0) throw new ServiceError('CFG_PROFILE_NOT_FOUND', '已配对设备记录已不存在');
      const record: PairedDevice = { ...list[index], port };
      const other = list.find((p, i) => i !== index && p.host === record.host && p.port === port) ?? null;
      if (other) {
        if (record.alias === null) record.alias = other.alias;
        record.pairedAt = latestTime(record.pairedAt, other.pairedAt);
        record.lastConnectedAt = latestTime(record.lastConnectedAt, other.lastConnectedAt);
      }
      const next = list.flatMap((p, i) => (i === index ? [record] : p.id === other?.id ? [] : [p]));
      if (other) this.log(`[config-store] 刷新端口后合并了同一地址的已配对设备：${record.host}:${port}（${other.id} 并入 ${record.id}）`);
      await this.save(PAIRED_DEVICES_FILE, next);
      return record;
    });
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

/**
 * 已配对设备清单：只认 PairedDevice 的字段（配对端口、配对码、二维码密码即使被手工写进文件也不会进入内存与响应），
 * 任一条结构不对即视为文件损坏，按 INV-10 备份后重建。
 */
function normalizePairedDevices(raw: unknown): PairedDevice[] | null {
  if (!Array.isArray(raw)) return null;
  const list: PairedDevice[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.length === 0) return null;
    if (typeof item.host !== 'string' || !isValidPort(item.port) || !isOneOf(WIRELESS_CONNECTION_MODES, item.connectionMode)) return null;
    list.push({
      id: item.id,
      alias: typeof item.alias === 'string' ? item.alias : null,
      host: item.host,
      port: item.port,
      connectionMode: item.connectionMode,
      pairedAt: typeof item.pairedAt === 'string' ? item.pairedAt : null,
      lastConnectedAt: typeof item.lastConnectedAt === 'string' ? item.lastConnectedAt : null,
    });
  }
  return list;
}

/** 别名（可空、不要求唯一）：未传 → undefined（保留原值）；字符串去首尾空白，空串存为 null；超过上限 → CFG_PROFILE_VALIDATE_FAILED */
const normalizeAlias = (alias: string | null | undefined): string | null | undefined => {
  if (alias === undefined || alias === null) return undefined;
  const trimmed = alias.trim();
  if (Array.from(trimmed).length > MAX_ALIAS_LENGTH) {
    throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', `别名不能超过 ${MAX_ALIAS_LENGTH} 个字符`, { field: 'alias' });
  }
  return trimmed.length > 0 ? trimmed : null;
};

const timeOf = (iso: string | null): number => (iso === null || Number.isNaN(Date.parse(iso)) ? Number.NaN : Date.parse(iso));

/** 两个时间（ISO）里较晚的一个；都空或都无法解析 → null */
const latestTime = (a: string | null, b: string | null): string | null => {
  const ta = timeOf(a);
  const tb = timeOf(b);
  if (Number.isNaN(ta)) return Number.isNaN(tb) ? null : b;
  return Number.isNaN(tb) || ta >= tb ? a : b;
};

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
