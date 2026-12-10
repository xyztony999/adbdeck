// 已配对设备（桌面端聚合根，IPC 契约 4.1.2；仓储 = 配置存储）：ipc:pairedDevices.list / save / delete / refreshPort / connect。
// O-6 连接已配对设备：读记录 → 已是在线 tcp 设备则直接返回（不发 adb）→ 否则 core.devices.connect → 成功更新 lastConnectedAt。
// O-6a 刷新端口：core.wireless.discover 取同 host 的连接服务 → 回写 port；发现不到 / 不可用不报错（INV-14）。
import { WIRELESS_CONNECTION_MODES, isOneOf } from '../../shared/codes';
import { ok } from '../../shared/result';
import type { ConnectResult, Device, PairedDevice, PairedDeviceView } from '../../shared/types';
import { isOnlineAddress, toPairedViews } from '../../shared/wireless';
import { ServiceError } from '../errors';
import { publishPairing, withConnectProgress } from './devices';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needInteger, needString, needText, optString } from './validate';
import { REFRESH_PORT_TIMEOUT_MS } from './wireless';

/**
 * 当前设备列表；adb 不可用（读不到列表）时按空列表处理。
 * 已配对设备是侧栏常驻区，adb 缺失时也要能列出；online 只是按当前列表派生的值，读不到就按离线显示。
 */
const currentDevices = async (deps: IpcDeps): Promise<Device[]> => {
  try {
    return await deps.core.current.devices.list();
  } catch {
    return [];
  }
};

const notFound = (): ServiceError => new ServiceError('CFG_PROFILE_NOT_FOUND', '已配对设备记录已不存在');

const findRecord = async (deps: IpcDeps, id: string): Promise<PairedDevice> => {
  const { data: list } = await deps.config.listPairedDevices();
  const record = list.find((p) => p.id === id);
  if (!record) throw notFound();
  return record;
};

export function createPairedDevicesHandlers(deps: IpcDeps): HandlerEntry[] {
  const list: HandlerFn<'ipc:pairedDevices.list'> = () =>
    guard(async () => {
      const loaded = await deps.config.listPairedDevices();
      // online 按当前设备列表实时计算（IPC-13）；本通道不失败：文件损坏 → warning + 空列表
      return ok<PairedDeviceView[]>(toPairedViews(loaded.data, await currentDevices(deps)), loaded.warning);
    });

  const save: HandlerFn<'ipc:pairedDevices.save'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const id = optString(p, 'id');
      const alias = optString(p, 'alias');
      const pairedAt = optString(p, 'pairedAt');
      const connectionMode = needString(p, 'connectionMode');
      if (!isOneOf(WIRELESS_CONNECTION_MODES, connectionMode)) {
        throw new ServiceError('CFG_PROFILE_VALIDATE_FAILED', '连接方式只允许 wireless_pairing / wireless_tcpip', { field: 'connectionMode' });
      }
      // 类型不对（缺字段、不是字符串 / 整数）→ SYS_ARG_INVALID；取值是否合法（host / port / connectionMode）由配置存储判定
      // → CFG_PROFILE_VALIDATE_FAILED（契约 4.4.2：三者同属「取值非法」）
      const saved = await deps.config.savePairedDevice({
        ...(id !== undefined ? { id } : {}),
        ...(alias !== undefined ? { alias } : {}),
        host: needText(p, 'host'),
        port: needInteger(p, 'port'),
        connectionMode,
        ...(pairedAt !== undefined ? { pairedAt } : {}),
      });
      return ok(saved);
    });

  const remove: HandlerFn<'ipc:pairedDevices.delete'> = (payload) =>
    guard(async () => {
      // 已不存在时幂等成功；删除不级联设备、不取消设备侧配对（ADR-006）
      await deps.config.deletePairedDevice(needString(asRecord(payload), 'id'));
      return ok(undefined);
    });

  const refreshPort: HandlerFn<'ipc:pairedDevices.refreshPort'> = (payload) =>
    guard(async () => {
      const id = needString(asRecord(payload), 'id');
      const record = await findRecord(deps, id);
      publishPairing(deps, { state: 'discovering', host: record.host, port: record.port });
      // 环境不可用 / 发现不到都不算失败（INV-14 / D-12）：核心以 unavailable: true 或空列表表达；意外抛出同样按不可用处理
      const found = await deps.core.current.wireless.discover({ services: ['connect'], timeoutMs: REFRESH_PORT_TIMEOUT_MS }).catch((e: unknown) => {
        deps.log?.(`[paired-devices] 刷新端口时发现失败，按不可用处理：${e instanceof Error ? e.message : String(e)}`);
        return { services: [], unavailable: true, scannedMs: 0 };
      });
      // 取 host 与记录相同的首个连接服务
      const service = found.services.find((s) => s.serviceType === 'connect' && s.host === record.host);
      const device = service && service.port !== record.port ? await deps.config.updatePairedDevicePort(id, service.port) : record;
      const view = toPairedViews([device], await currentDevices(deps))[0];
      return ok({ updated: service !== undefined, port: device.port, device: view, unavailable: found.unavailable });
    });

  const connect: HandlerFn<'ipc:pairedDevices.connect'> = (payload) =>
    guard(async () => {
      const id = needString(asRecord(payload), 'id');
      const record = await findRecord(deps, id);
      // 已是在线的 tcp 设备：直接返回，不发 adb 命令（O-6 / T8）
      const before = await currentDevices(deps);
      if (isOnlineAddress(record.host, record.port, before)) {
        const result: ConnectResult = { ok: true, serial: `${record.host}:${record.port}`, host: record.host, port: record.port, state: 'device' };
        return ok({ result, device: toPairedViews([record], before)[0] });
      }
      const connected = await withConnectProgress(deps, record.host, record.port, () =>
        deps.core.current.devices.connect({ host: record.host, port: record.port }),
      );
      if (!connected.ok) throw new ServiceError(connected.error.code, connected.error.message, connected.error.details);
      // 连接已成功；更新 lastConnectedAt 失败只影响「上次连接」时间，不让这次连接表现为失败
      const device = await deps.config.touchPairedDeviceConnected(id).catch((e: unknown) => {
        deps.log?.(`[paired-devices] 已连接，但未能更新上次连接时间：${e instanceof Error ? e.message : String(e)}`);
        return record;
      });
      return ok({ result: connected.data, device: toPairedViews([device], await currentDevices(deps))[0] });
    });

  return [
    entry('ipc:pairedDevices.list', list),
    entry('ipc:pairedDevices.save', save),
    entry('ipc:pairedDevices.delete', remove),
    entry('ipc:pairedDevices.refreshPort', refreshPort),
    entry('ipc:pairedDevices.connect', connect),
  ];
}
