// 已配对设备（桌面端聚合根，IPC 契约 4.1.2；仓储 = 配置存储）：pairedDevices.list / save / delete / refreshPort / connect。
// 迁移自 apps/desktop/src/main/ipc/paired-devices.ts。
// O-6 连接已配对设备：读记录 → 已是在线 tcp 设备则直接返回（不发 adb）→ 否则 core.devices.connect → 成功更新 lastConnectedAt。
// O-6a 刷新端口：core.wireless.discover 取同 host 的连接服务 → 回写 port；发现不到 / 不可用不报错（INV-14）。
'use strict';

const { isOneOf, WIRELESS_CONNECTION_MODES } = require('../config-store');
const { ServiceError } = require('../errors');
const { isOnlineAddress, toPairedViews } = require('../wireless-rules');
const { withConnectProgress, publishPairing } = require('./devices');
const { asRecord, needInteger, needString, needText, optString } = require('../validate');
const { REFRESH_PORT_TIMEOUT_MS } = require('./wireless');

/**
 * 当前设备列表；adb 不可用（读不到列表）时按空列表处理。
 * 已配对设备是侧栏常驻区，adb 缺失时也要能列出；online 只是按当前列表派生的值，读不到就按离线显示。
 */
const currentDevices = async (deps) => {
  try {
    return await deps.core.current.devices.list();
  } catch {
    return [];
  }
};

const notFound = () => new ServiceError('CFG_PROFILE_NOT_FOUND', '已配对设备记录已不存在');

const findRecord = async (deps, id) => {
  const { data: list } = await deps.config.listPairedDevices();
  const record = list.find((p) => p.id === id);
  if (!record) throw notFound();
  return record;
};

function createPairedDevicesHandlers(deps) {
  const list = async () => {
    const loaded = await deps.config.listPairedDevices();
    // online 按当前设备列表实时计算（IPC-13）；本通道不失败：文件损坏 → warning + 空列表
    return { data: toPairedViews(loaded.data, await currentDevices(deps)), ...(loaded.warning ? { warning: loaded.warning } : {}) };
  };

  const save = async (payload) => {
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
    return { data: saved };
  };

  const remove = async (payload) => {
    // 已不存在时幂等成功；删除不级联设备、不取消设备侧配对（ADR-006）
    await deps.config.deletePairedDevice(needString(asRecord(payload), 'id'));
    return { data: null };
  };

  const refreshPort = async (payload) => {
    const id = needString(asRecord(payload), 'id');
    const record = await findRecord(deps, id);
    publishPairing(deps, { state: 'discovering', host: record.host, port: record.port });
    // 环境不可用 / 发现不到都不算失败（INV-14 / D-12）：核心以 unavailable: true 或空列表表达；意外抛出同样按不可用处理
    const found = await deps.core.current.wireless.discover({ services: ['connect'], timeoutMs: REFRESH_PORT_TIMEOUT_MS }).catch((e) => {
      deps.log?.(`[paired-devices] 刷新端口时发现失败，按不可用处理：${e instanceof Error ? e.message : String(e)}`);
      return { services: [], unavailable: true, scannedMs: 0 };
    });
    // 取 host 与记录相同的首个连接服务
    const service = found.services.find((s) => s.serviceType === 'connect' && s.host === record.host);
    const device = service && service.port !== record.port ? await deps.config.updatePairedDevicePort(id, service.port) : record;
    const view = toPairedViews([device], await currentDevices(deps))[0];
    return { data: { updated: service !== undefined, port: device.port, device: view, unavailable: found.unavailable } };
  };

  const connect = async (payload) => {
    const id = needString(asRecord(payload), 'id');
    const record = await findRecord(deps, id);
    // 已是在线的 tcp 设备：直接返回，不发 adb 命令（O-6 / T8）
    const before = await currentDevices(deps);
    if (isOnlineAddress(record.host, record.port, before)) {
      const result = { ok: true, serial: `${record.host}:${record.port}`, host: record.host, port: record.port, state: 'device' };
      return { data: { result, device: toPairedViews([record], before)[0] } };
    }
    // 失败已在 withConnectProgress 内广播 failed 并抛出（迁移源的 IpcResult 分支在抛错语义下不再需要）
    const result = await withConnectProgress(deps, record.host, record.port, () =>
      deps.core.current.devices.connect({ host: record.host, port: record.port }),
    );
    // 连接已成功；更新 lastConnectedAt 失败只影响「上次连接」时间，不让这次连接表现为失败
    const device = await deps.config.touchPairedDeviceConnected(id).catch((e) => {
      deps.log?.(`[paired-devices] 已连接，但未能更新上次连接时间：${e instanceof Error ? e.message : String(e)}`);
      return record;
    });
    return { data: { result, device: toPairedViews([device], await currentDevices(deps))[0] } };
  };

  return {
    'pairedDevices.list': list,
    'pairedDevices.save': save,
    'pairedDevices.delete': remove,
    'pairedDevices.refreshPort': refreshPort,
    'pairedDevices.connect': connect,
  };
}

module.exports = { createPairedDevicesHandlers };
