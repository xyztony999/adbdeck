// 环境与设置：ipc:env.detect / env.setAdbPath / settings.get / settings.update / app.info（IPC 契约 4.4.2「环境与设置」）
import type { SettingsPatch } from '../../shared/channels';
import { LOCALES, isOneOf } from '../../shared/codes';
import { fail, ok } from '../../shared/result';
import type { AdbEnv, AppAbout, ClientConfig } from '../../shared/types';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, nullableString, optNumber } from './validate';

const PATCH_KEYS = ['locale', 'lastSerial', 'hubPort', 'rememberLastDevice'] as const;

export function createEnvSettingsHandlers(deps: IpcDeps): HandlerEntry[] {
  const detect: HandlerFn<'ipc:env.detect'> = () => guard(async () => ok<AdbEnv>(await deps.core.current.env.detect()));

  const setAdbPath: HandlerFn<'ipc:env.setAdbPath'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const adbPath = nullableString(p, 'adbPath');
      if (adbPath !== null && !(await deps.isRegularFile(adbPath))) {
        return fail('SYS_ARG_INVALID', '文件不可用，未保存', { field: 'adbPath' });
      }
      // 先持久化（CFG_WRITE_FAILED）；再 O-7 重建核心（结束会话 → 重建 → 探测 → 广播 ipc:event.env）
      await deps.config.updateSettings({ adbPath }, { allowAdbPath: true });
      const env = await deps.rebuildCore(adbPath);
      return ok({ env });
    });

  const getSettings: HandlerFn<'ipc:settings.get'> = () =>
    guard(async () => {
      const loaded = await deps.config.getSettings();
      return ok<ClientConfig>(loaded.data, loaded.warning);
    });

  const updateSettings: HandlerFn<'ipc:settings.update'> = (payload) =>
    guard(async () => {
      const p = asRecord(asRecord(payload).patch);
      const patch: SettingsPatch = {};
      for (const key of Object.keys(p)) {
        if (!(PATCH_KEYS as readonly string[]).includes(key)) return fail('SYS_ARG_INVALID', `未知设置项：${key}`, { field: key });
      }
      if (p.locale !== undefined) {
        if (!isOneOf(LOCALES, p.locale)) return fail('SYS_ARG_INVALID', '不支持的界面语言', { field: 'locale' });
        patch.locale = p.locale;
      }
      if (p.lastSerial !== undefined) patch.lastSerial = nullableString(p, 'lastSerial');
      if (p.hubPort !== undefined) patch.hubPort = p.hubPort === null ? null : optNumber(p, 'hubPort', 1, 65535);
      if (p.rememberLastDevice !== undefined) {
        if (typeof p.rememberLastDevice !== 'boolean') return fail('SYS_ARG_INVALID', '须为布尔值', { field: 'rememberLastDevice' });
        patch.rememberLastDevice = p.rememberLastDevice;
      }
      return ok<ClientConfig>(await deps.config.updateSettings(patch));
    });

  const appInfo: HandlerFn<'ipc:app.info'> = () => guard(async () => ok<AppAbout>(deps.appInfo()));

  return [
    entry('ipc:env.detect', detect),
    entry('ipc:env.setAdbPath', setAdbPath),
    entry('ipc:settings.get', getSettings),
    entry('ipc:settings.update', updateSettings),
    entry('ipc:app.info', appInfo),
  ];
}
