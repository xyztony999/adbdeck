// 应用：apps.*（IPC 契约 4.4.2「应用」）。安装多选顺序执行，第一个失败即 reject（已完成的已广播活动事件，IPC-7）。
// 显示名 apps.label 只透传 core.apps.label（IPC-16：拉取 / 解析 / 缓存都不在 sidecar，解析失败回退包名由客户端处理）。
// 安装 / 卸载 / 启动 / 停止的活动事件（app）由核心 events 经装配自动广播——handler 不重复发。
// 迁移自 apps/desktop/src/main/ipc/apps.ts。
'use strict';

const { APP_SCOPE_CODES, argError } = require('@adbdeck/core');
const { asRecord, needBool, needString, needStringArray, optString } = require('../validate');

function createAppsHandlers(deps) {
  const label = async (payload) => {
    const p = asRecord(payload);
    return { data: await deps.core.current.apps.label({ serial: needString(p, 'serial'), pkg: needString(p, 'pkg') }) };
  };

  const list = async (payload) => {
    const p = asRecord(payload);
    const serial = needString(p, 'serial');
    const scope = optString(p, 'scope');
    if (scope !== undefined && !APP_SCOPE_CODES.includes(scope)) throw argError('scope', '范围只允许 third_party / all');
    const keyword = optString(p, 'keyword');
    // 没有缓存、没有 force：应用列表每次都向设备实读（P-03 adb 为事实源；旧的 force 参数核心侧从未实现，已移除）
    return { data: await deps.core.current.apps.list({ serial, ...(scope ? { scope } : {}), ...(keyword ? { keyword } : {}) }) };
  };

  const install = async (payload) => {
    const p = asRecord(payload);
    const serial = needString(p, 'serial');
    const apkPaths = needStringArray(p, 'apkPaths', { allowEmpty: false });
    const replace = p.replace === undefined ? undefined : needBool(p, 'replace');
    const results = [];
    for (const apk of apkPaths) {
      results.push(await deps.core.current.apps.install(replace === undefined ? { serial, apk } : { serial, apk, replace }));
    }
    return { data: results };
  };

  const uninstall = async (payload) => {
    const p = asRecord(payload);
    return { data: await deps.core.current.apps.uninstall({ serial: needString(p, 'serial'), pkg: needString(p, 'pkg') }) };
  };

  const start = async (payload) => {
    const p = asRecord(payload);
    const serial = needString(p, 'serial');
    const pkg = needString(p, 'pkg');
    const component = optString(p, 'component');
    return { data: await deps.core.current.apps.start(component === undefined ? { serial, pkg } : { serial, pkg, component }) };
  };

  const stop = async (payload) => {
    const p = asRecord(payload);
    return { data: await deps.core.current.apps.stop({ serial: needString(p, 'serial'), pkg: needString(p, 'pkg') }) };
  };

  return {
    'apps.label': label,
    'apps.list': list,
    'apps.install': install,
    'apps.uninstall': uninstall,
    'apps.start': start,
    'apps.stop': stop,
  };
}

module.exports = { createAppsHandlers };
