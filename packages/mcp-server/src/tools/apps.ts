// tool.app_* —— 应用列表 / 安装 / 卸载 / 启动 / 停止（契约 §4.4.3）。

import { defineTool, OPEN_WORLD, type AnyToolDefinition } from './define';
import {
  appInstallApkSchema,
  appListInstalledSchema,
  appStartPackageSchema,
  appStopPackageSchema,
  appUninstallPackageSchema,
} from './schemas';

export const APP_TOOLS: AnyToolDefinition[] = [
  defineTool({
    name: 'app_list_installed',
    title: '应用列表',
    description:
      '列出设备上的应用（默认只列第三方）：package、versionName、versionCode、system、enabled；取包名后用于装卸启停。partial=true 表示部分包的版本信息未解析完。',
    schema: appListInstalledSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true, idempotentHint: true },
    async run(args, env) {
      return (await env.core.apps.list({ serial: args.serial, scope: args.scope, keyword: args.keyword })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'app_install_apk',
    title: '安装应用',
    description: '把本机 APK 安装到设备（默认覆盖安装并保留数据）。',
    schema: appInstallApkSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true },
    async run(args, env) {
      return (await env.core.apps.install({ serial: args.serial, apk: args.apkPath, replace: args.replace })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'app_uninstall_package',
    title: '卸载应用',
    description: '卸载指定包名的应用（系统应用不可卸载）。',
    schema: appUninstallPackageSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true, idempotentHint: true },
    async run(args, env) {
      return (await env.core.apps.uninstall({ serial: args.serial, pkg: args.pkg })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'app_start_package',
    title: '启动应用',
    description: '启动应用（默认入口界面；无入口时指定 component，形如 pkg/activity 或 .Activity）。',
    schema: appStartPackageSchema,
    annotations: { ...OPEN_WORLD, idempotentHint: true },
    async run(args, env) {
      return (await env.core.apps.start({ serial: args.serial, pkg: args.pkg, component: args.component })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'app_stop_package',
    title: '停止应用',
    description: '强制停止应用（未运行时静默成功）。',
    schema: appStopPackageSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true, idempotentHint: true },
    async run(args, env) {
      return (await env.core.apps.stop({ serial: args.serial, pkg: args.pkg })) as unknown as Record<string, unknown>;
    },
  }),
];
