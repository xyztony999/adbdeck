// 环境与设置：env.detect / env.setAdbPath / settings.get / settings.update / app.info（IPC 契约 4.4.2「环境与设置」）。
// 迁移自 apps/desktop/src/main/ipc/env-settings.ts；IpcResult 信封由 hub-server 的响应帧承担
//（handler 返回 { data, warning? }，抛错归一为 error 信封——frame 层的 ok: true/false 即 IPC 的 ok 字段）。
'use strict';

const { isRegularFile: coreIsRegularFile } = require('@adbdeck/core');
const { LOCALES, isOneOf } = require('../config-store');
const { ServiceError } = require('../errors');
const { asRecord, nullableString, optNumber } = require('../validate');

const PATCH_KEYS = ['locale', 'lastSerial', 'hubPort', 'rememberLastDevice'];

/** 校验失败的返回：error 信封由 frame 层包装；对齐迁移源 fail('SYS_ARG_INVALID', …) */
const rejectInvalid = (message, field) => {
  throw new ServiceError('SYS_ARG_INVALID', message, { field });
};

function createEnvSettingsHandlers(deps) {
  const detect = async () => ({ data: await deps.core.current.env.detect() });

  const setAdbPath = async (payload) => {
    const p = asRecord(payload);
    const adbPath = nullableString(p, 'adbPath');
    if (adbPath !== null && !coreIsRegularFile(adbPath)) {
      // 迁移源：deps.isRegularFile（async stat）；核心平台抽象的同名同步实现等价（存在且是常规文件）
      rejectInvalid('文件不可用，未保存', 'adbPath');
    }
    // 先持久化（CFG_WRITE_FAILED）；再 O-7 重建核心（结束会话 → 重建 → 探测 → 广播 event.env）
    await deps.config.updateSettings({ adbPath }, { allowAdbPath: true });
    const env = await deps.rebuildCore(adbPath);
    return { data: { env } };
  };

  const getSettings = async () => {
    const loaded = await deps.config.getSettings();
    return { data: loaded.data, ...(loaded.warning ? { warning: loaded.warning } : {}) };
  };

  const updateSettings = async (payload) => {
    const p = asRecord(asRecord(payload).patch);
    const patch = {};
    for (const key of Object.keys(p)) {
      if (!PATCH_KEYS.includes(key)) rejectInvalid(`未知设置项：${key}`, key);
    }
    if (p.locale !== undefined) {
      if (!isOneOf(LOCALES, p.locale)) rejectInvalid('不支持的界面语言', 'locale');
      patch.locale = p.locale;
    }
    if (p.lastSerial !== undefined) patch.lastSerial = nullableString(p, 'lastSerial');
    if (p.hubPort !== undefined) patch.hubPort = p.hubPort === null ? null : optNumber(p, 'hubPort', 1, 65535);
    if (p.rememberLastDevice !== undefined) {
      if (typeof p.rememberLastDevice !== 'boolean') rejectInvalid('须为布尔值', 'rememberLastDevice');
      patch.rememberLastDevice = p.rememberLastDevice;
    }
    return { data: await deps.config.updateSettings(patch) };
  };

  const appInfo = async () => ({ data: deps.appInfo() });

  return {
    'env.detect': detect,
    'env.setAdbPath': setAdbPath,
    'settings.get': getSettings,
    'settings.update': updateSettings,
    'app.info': appInfo,
  };
}

module.exports = { createEnvSettingsHandlers };
