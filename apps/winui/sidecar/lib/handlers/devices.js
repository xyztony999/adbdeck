// 设备：devices.* 与 pair.start（IPC 契约 4.4.2「设备」）。
// 迁移自 apps/desktop/src/main/ipc/devices.ts。
// 副作用：连接 / 配对的进度广播 event.pairing；活动事件（connection）由核心 events 经装配自动到达客户端。
'use strict';

const { ServiceError } = require('../errors');
const { asRecord, needInt, needString, optBool, optInt } = require('../validate');

const PAIR_CODE_RE = /^\d{6}$/;

/** 广播配对 / 连接进度（载荷见契约 4.4.3；配对新设备向导与已配对设备区据 event.pairing 显示状态） */
const publishPairing = (deps, progress) => {
  deps.broadcast('event.pairing', progress);
};

const progressError = (error) => ({ code: error.code, message: error.message });

/** 连接类调用的统一包装：先广播 connecting，失败广播 failed（错误信封继续向上抛给 frame 层） */
const withConnectProgress = async (deps, host, port, run) => {
  publishPairing(deps, { state: 'connecting', host, port });
  try {
    return await run();
  } catch (e) {
    const error = toChannelError(e);
    publishPairing(deps, { state: 'failed', host, port, error: progressError(error) });
    throw e;
  }
};

/** 任意抛出值 → { code, message, details? }（口径同 hub-server 的 toChannelError） */
const toChannelError = (err) => {
  if (err && typeof err === 'object' && typeof err.code === 'string' && typeof err.message === 'string') {
    return { code: err.code, message: err.message, ...(err.details && typeof err.details === 'object' ? { details: err.details } : {}) };
  }
  return { code: 'SYS_INTERNAL_ERROR', message: err instanceof Error ? err.message || err.name : String(err) };
};

function createDevicesHandlers(deps) {
  const list = async () => ({ data: await deps.core.current.devices.list() });

  const detail = async (payload) => ({ data: await deps.core.current.devices.detail(needString(asRecord(payload), 'serial')) });

  const select = async (payload) => {
    const p = asRecord(payload);
    let serial = null;
    if (p.serial !== null && p.serial !== undefined) serial = needString(p, 'serial');
    // 只把记忆值持久化到 settings.lastSerial（I-08）；rememberLastDevice=false 时不写
    const settings = (await deps.config.getSettings()).data;
    if (settings.rememberLastDevice) await deps.config.updateSettings({ lastSerial: serial });
    return { data: { serial } };
  };

  const connect = async (payload) => {
    const p = asRecord(payload);
    const host = needString(p, 'host');
    const port = needInt(p, 'port', 1, 65535);
    return { data: await withConnectProgress(deps, host, port, () => deps.core.current.devices.connect({ host, port })) };
  };

  const disconnect = async (payload) => {
    const p = asRecord(payload);
    if (optBool(p, 'all') === true) return { data: await deps.core.current.devices.disconnect({ all: true }) };
    const host = needString(p, 'host');
    const port = needInt(p, 'port', 1, 65535);
    return { data: await deps.core.current.devices.disconnect({ host, port }) };
  };

  const tcpip = async (payload) => {
    const p = asRecord(payload);
    const serial = needString(p, 'serial');
    const port = optInt(p, 'port', 1024, 65535);
    return { data: await deps.core.current.devices.tcpip(port === undefined ? { serial } : { serial, port }) };
  };

  const usb = async (payload) => ({ data: await deps.core.current.devices.usb({ serial: needString(asRecord(payload), 'serial') }) });

  const pairStart = async (payload) => {
    const p = asRecord(payload);
    const host = needString(p, 'host');
    const port = needInt(p, 'port', 1, 65535);
    const code = needString(p, 'code');
    if (!PAIR_CODE_RE.test(code)) throw new ServiceError('SYS_ARG_INVALID', '配对码须为 6 位数字', { field: 'code' });
    publishPairing(deps, { state: 'pairing', host, port });
    try {
      const result = await deps.core.current.pair.start({ host, port, code });
      publishPairing(deps, { state: 'paired', host, port });
      return { data: result };
    } catch (e) {
      const error = toChannelError(e);
      publishPairing(deps, { state: 'failed', host, port, error: progressError(error) });
      throw e;
    }
  };

  return {
    'devices.list': list,
    'devices.detail': detail,
    'devices.select': select,
    'devices.connect': connect,
    'devices.disconnect': disconnect,
    'devices.tcpip': tcpip,
    'devices.usb': usb,
    'pair.start': pairStart,
  };
}

module.exports = { createDevicesHandlers, publishPairing, withConnectProgress };
