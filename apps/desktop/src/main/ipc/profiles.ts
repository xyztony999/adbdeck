// 配对记录与连接档案（桌面端聚合根，IPC 契约 4.1.2 / 4.1.3；仓储 = 配置存储）。
// 从档案连接（O-6）：读档案 → core.devices.connect → 成功更新 lastConnectedAt；失败 CFG 侧不更新、错误码透传。
import { ok } from '../../shared/result';
import { WIRELESS_CONNECTION_MODES, isOneOf } from '../../shared/codes';
import type { ConnectionProfile, Pairing } from '../../shared/types';
import { ServiceError, argInvalid } from '../errors';
import { withConnectProgress } from './devices';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needInt, needString, optString } from './validate';

export function createProfilesHandlers(deps: IpcDeps): HandlerEntry[] {
  const listPairings: HandlerFn<'ipc:pairings.list'> = () =>
    guard(async () => {
      const loaded = await deps.config.listPairings();
      return ok<Pairing[]>(loaded.data, loaded.warning);
    });

  const savePairing: HandlerFn<'ipc:pairings.save'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const host = needString(p, 'host');
      const port = needInt(p, 'port', 1, 65535);
      const alias = optString(p, 'alias');
      return ok(await deps.config.savePairing(alias === undefined ? { host, port } : { host, port, alias }));
    });

  const deletePairing: HandlerFn<'ipc:pairings.delete'> = (payload) =>
    guard(async () => {
      await deps.config.deletePairing(needString(asRecord(payload), 'id'));
      return ok(undefined);
    });

  const listProfiles: HandlerFn<'ipc:profiles.list'> = () =>
    guard(async () => {
      const loaded = await deps.config.listProfiles();
      return ok<ConnectionProfile[]>(loaded.data, loaded.warning);
    });

  const saveProfile: HandlerFn<'ipc:profiles.save'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const id = optString(p, 'id');
      const alias = needString(p, 'alias');
      const host = needString(p, 'host');
      const port = needInt(p, 'port', 1, 65535);
      const mode = needString(p, 'connectionMode');
      if (!isOneOf(WIRELESS_CONNECTION_MODES, mode)) throw argInvalid('connectionMode', '连接方式只允许 wireless_pairing / wireless_tcpip');
      return ok(await deps.config.saveProfile(id === undefined ? { alias, host, port, connectionMode: mode } : { id, alias, host, port, connectionMode: mode }));
    });

  const deleteProfile: HandlerFn<'ipc:profiles.delete'> = (payload) =>
    guard(async () => {
      await deps.config.deleteProfile(needString(asRecord(payload), 'id'));
      return ok(undefined);
    });

  const connectProfile: HandlerFn<'ipc:profiles.connect'> = (payload) =>
    guard(async () => {
      const id = needString(asRecord(payload), 'id');
      const { data: profiles } = await deps.config.listProfiles();
      const profile = profiles.find((x) => x.id === id);
      if (!profile) throw new ServiceError('CFG_PROFILE_NOT_FOUND', '档案已不存在');
      const result = await withConnectProgress(deps, profile.host, profile.port, () => deps.core.current.devices.connect({ host: profile.host, port: profile.port }));
      if (!result.ok) throw new ServiceError(result.error.code, result.error.message, result.error.details);
      const updated = await deps.config.touchProfileConnected(id);
      return ok({ result: result.data, profile: updated });
    });

  return [
    entry('ipc:pairings.list', listPairings),
    entry('ipc:pairings.save', savePairing),
    entry('ipc:pairings.delete', deletePairing),
    entry('ipc:profiles.list', listProfiles),
    entry('ipc:profiles.save', saveProfile),
    entry('ipc:profiles.delete', deleteProfile),
    entry('ipc:profiles.connect', connectProfile),
  ];
}
