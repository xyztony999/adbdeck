// 无线服务发现与二维码材料：ipc:pair.prepare / ipc:wireless.discover / ipc:wireless.discoverCancel（IPC 契约 4.4.2「设备」；I-15 / I-16）。
// 发现是长驻 invoke（最长 120 s）：进行中的调用按 id 登记取消控制器，discoverCancel({ id }) 触发 AbortSignal，
// 核心立即以已发现的部分 resolve。发现的任何环境问题都不使调用失败（INV-14 / D-12）。
import { randomInt } from 'node:crypto';
import { MDNS_SERVICE_TYPES, isMdnsServiceType } from '../../shared/codes';
import { ok } from '../../shared/result';
import type { DiscoverMode, MdnsServiceType, QrPairMaterial } from '../../shared/types';
import { buildQrUri, safeQrName } from '../../shared/wireless';
import { argInvalid } from '../errors';
import { publishPairing } from './devices';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needString, optInt } from './validate';

/** 发现窗口：默认 5 000 ms，范围 1–120 000 ms（IPC 契约 3.4.3） */
const DISCOVER_DEFAULT_TIMEOUT_MS = 5000;
const DISCOVER_MAX_TIMEOUT_MS = 120_000;
/** 刷新连接端口固定用 5 s 窗口（O-6a） */
export const REFRESH_PORT_TIMEOUT_MS = 5000;

const parseServices = (raw: unknown): MdnsServiceType[] => {
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every(isMdnsServiceType)) {
    throw argInvalid('services', 'services 须为 pairing / connect 组成的非空数组');
  }
  return [...raw];
};

const parseMode = (raw: unknown): DiscoverMode => {
  if (raw !== 'window' && raw !== 'first') throw argInvalid('mode', 'mode 须为 window 或 first');
  return raw;
};

/** 二维码配对的等待：只找配对服务、首个到达即返回（O-6b） */
const isQrWait = (services: MdnsServiceType[], mode: DiscoverMode): boolean => mode === 'first' && services.length === 1 && services[0] === 'pairing';

export function createWirelessHandlers(deps: IpcDeps): HandlerEntry[] {
  const prepare: HandlerFn<'ipc:pair.prepare'> = () =>
    guard(async () => {
      const name = safeQrName(deps.hostname());
      const password = String(randomInt(0, 1_000_000)).padStart(6, '0');
      // 材料只在本次响应里返回：不落盘、不记日志、不广播（I-16 / P-11）
      const material: QrPairMaterial = { name, password, uri: buildQrUri(name, password) };
      return ok(material);
    });

  const discover: HandlerFn<'ipc:wireless.discover'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const id = needString(p, 'id');
      const services = p.services === undefined || p.services === null ? [...MDNS_SERVICE_TYPES] : parseServices(p.services);
      const timeoutMs = optInt(p, 'timeoutMs', 1, DISCOVER_MAX_TIMEOUT_MS) ?? DISCOVER_DEFAULT_TIMEOUT_MS;
      const mode = p.mode === undefined || p.mode === null ? 'window' : parseMode(p.mode);
      const controller = deps.discoveries.start(id);
      try {
        // 开始时广播一次进度（契约 4.4.2）：二维码等待扫码 → waiting / qr；其余 → discovering。
        // 结束不广播终态，由调用方（向导 store）推进步骤。
        publishPairing(deps, isQrWait(services, mode) ? { state: 'waiting', method: 'qr' } : { state: 'discovering' });
        // 环境不可用不报错：核心返回 unavailable: true（INV-14 / D-12）
        return ok(await deps.core.current.wireless.discover({ services, timeoutMs, mode, signal: controller.signal }));
      } finally {
        deps.discoveries.finish(id, controller);
      }
    });

  const discoverCancel: HandlerFn<'ipc:wireless.discoverCancel'> = (payload) =>
    guard(async () => ok({ cancelled: deps.discoveries.cancel(needString(asRecord(payload), 'id')) }));

  return [entry('ipc:pair.prepare', prepare), entry('ipc:wireless.discover', discover), entry('ipc:wireless.discoverCancel', discoverCancel)];
}
