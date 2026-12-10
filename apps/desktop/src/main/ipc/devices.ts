// 设备：ipc:devices.* 与 ipc:pair.start（IPC 契约 4.4.2「设备」）。
// 副作用：连接 / 配对的进度广播 ipc:event.pairing；活动事件（connection）由核心 events 经总线自动到达渲染层。
import { fail, failWith, ok, toIpcError, type IpcError } from '../../shared/result';
import type { PairingProgress } from '../../shared/types';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needInt, needString, optBool, optInt } from './validate';

const PAIR_CODE_RE = /^\d{6}$/;

/** 广播配对 / 连接进度（载荷见契约 4.4.3；配对新设备向导与已配对设备区据 ipc:event.pairing 显示状态） */
export const publishPairing = (deps: IpcDeps, progress: PairingProgress): void => {
  deps.broadcast('ipc:event.pairing', progress);
};

const progressError = (error: IpcError): { code: string; message: string } => ({ code: error.code, message: error.message });

/** 连接类调用的统一包装：先广播 connecting，失败广播 failed 并归一为 IpcResult */
export const withConnectProgress = async <T>(deps: IpcDeps, host: string, port: number, run: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: IpcError }> => {
  publishPairing(deps, { state: 'connecting', host, port });
  try {
    return ok(await run());
  } catch (e) {
    const error = toIpcError(e);
    publishPairing(deps, { state: 'failed', host, port, error: progressError(error) });
    return failWith(error);
  }
};

export function createDevicesHandlers(deps: IpcDeps): HandlerEntry[] {
  const list: HandlerFn<'ipc:devices.list'> = () => guard(async () => ok(await deps.core.current.devices.list()));

  const detail: HandlerFn<'ipc:devices.detail'> = (payload) =>
    guard(async () => ok(await deps.core.current.devices.detail(needString(asRecord(payload), 'serial'))));

  const select: HandlerFn<'ipc:devices.select'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      let serial: string | null = null;
      if (p.serial !== null && p.serial !== undefined) serial = needString(p, 'serial');
      // 只把记忆值持久化到 settings.lastSerial（I-08）；rememberLastDevice=false 时不写
      const settings = (await deps.config.getSettings()).data;
      if (settings.rememberLastDevice) await deps.config.updateSettings({ lastSerial: serial });
      return ok({ serial });
    });

  const connect: HandlerFn<'ipc:devices.connect'> = (payload) => {
    const p = asRecord(payload);
    const host = needString(p, 'host');
    const port = needInt(p, 'port', 1, 65535);
    return withConnectProgress(deps, host, port, () => deps.core.current.devices.connect({ host, port }));
  };

  const disconnect: HandlerFn<'ipc:devices.disconnect'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      if (optBool(p, 'all') === true) return ok(await deps.core.current.devices.disconnect({ all: true }));
      const host = needString(p, 'host');
      const port = needInt(p, 'port', 1, 65535);
      return ok(await deps.core.current.devices.disconnect({ host, port }));
    });

  const tcpip: HandlerFn<'ipc:devices.tcpip'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      const port = optInt(p, 'port', 1024, 65535);
      return ok(await deps.core.current.devices.tcpip(port === undefined ? { serial } : { serial, port }));
    });

  const usb: HandlerFn<'ipc:devices.usb'> = (payload) => guard(async () => ok(await deps.core.current.devices.usb({ serial: needString(asRecord(payload), 'serial') })));

  const pairStart: HandlerFn<'ipc:pair.start'> = async (payload) => {
    const p = asRecord(payload);
    const host = needString(p, 'host');
    const port = needInt(p, 'port', 1, 65535);
    const code = needString(p, 'code');
    if (!PAIR_CODE_RE.test(code)) return fail('SYS_ARG_INVALID', '配对码须为 6 位数字', { field: 'code' });
    publishPairing(deps, { state: 'pairing', host, port });
    try {
      const result = await deps.core.current.pair.start({ host, port, code });
      publishPairing(deps, { state: 'paired', host, port });
      return ok(result);
    } catch (e) {
      const error = toIpcError(e);
      publishPairing(deps, { state: 'failed', host, port, error: progressError(error) });
      return failWith(error);
    }
  };

  return [
    entry('ipc:devices.list', list),
    entry('ipc:devices.detail', detail),
    entry('ipc:devices.select', select),
    entry('ipc:devices.connect', connect),
    entry('ipc:devices.disconnect', disconnect),
    entry('ipc:devices.tcpip', tcpip),
    entry('ipc:devices.usb', usb),
    entry('ipc:pair.start', pairStart),
  ];
}
