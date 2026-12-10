// 应用：ipc:apps.*（IPC 契约 4.4.2「应用」）。安装多选顺序执行，第一个失败即 reject（已完成的已广播活动事件，IPC-7）。
// 显示名 ipc:apps.label 只透传 core.apps.label（IPC-16：拉取 / 解析 / 缓存都不在主进程，解析失败回退包名由渲染层处理）。
import { ok } from '../../shared/result';
import { APP_SCOPES, isOneOf } from '../../shared/codes';
import { argInvalid } from '../errors';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needBool, needString, needStringArray, optString } from './validate';

export function createAppsHandlers(deps: IpcDeps): HandlerEntry[] {
  const label: HandlerFn<'ipc:apps.label'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      return ok(await deps.core.current.apps.label({ serial: needString(p, 'serial'), pkg: needString(p, 'pkg') }));
    });

  const list: HandlerFn<'ipc:apps.list'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      const scope = optString(p, 'scope');
      if (scope !== undefined && !isOneOf(APP_SCOPES, scope)) throw argInvalid('scope', '范围只允许 third_party / all');
      const keyword = optString(p, 'keyword');
      // 没有缓存、没有 force：应用列表每次都向设备实读（P-03 adb 为事实源；旧的 force 参数核心侧从未实现，已移除）
      return ok(await deps.core.current.apps.list({ serial, ...(scope ? { scope } : {}), ...(keyword ? { keyword } : {}) }));
    });

  const install: HandlerFn<'ipc:apps.install'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      const apkPaths = needStringArray(p, 'apkPaths', { allowEmpty: false });
      const replace = p.replace === undefined ? undefined : needBool(p, 'replace');
      const results = [];
      for (const apk of apkPaths) {
        results.push(await deps.core.current.apps.install(replace === undefined ? { serial, apk } : { serial, apk, replace }));
      }
      return ok(results);
    });

  const uninstall: HandlerFn<'ipc:apps.uninstall'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      return ok(await deps.core.current.apps.uninstall({ serial: needString(p, 'serial'), pkg: needString(p, 'pkg') }));
    });

  const start: HandlerFn<'ipc:apps.start'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const serial = needString(p, 'serial');
      const pkg = needString(p, 'pkg');
      const component = optString(p, 'component');
      return ok(await deps.core.current.apps.start(component === undefined ? { serial, pkg } : { serial, pkg, component }));
    });

  const stop: HandlerFn<'ipc:apps.stop'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      return ok(await deps.core.current.apps.stop({ serial: needString(p, 'serial'), pkg: needString(p, 'pkg') }));
    });

  return [
    entry('ipc:apps.label', label),
    entry('ipc:apps.list', list),
    entry('ipc:apps.install', install),
    entry('ipc:apps.uninstall', uninstall),
    entry('ipc:apps.start', start),
    entry('ipc:apps.stop', stop),
  ];
}
