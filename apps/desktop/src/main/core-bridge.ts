// 桌面端唯一的核心入口（EC-03 / P-01：主进程能力调用只经 @adbdeck/core，不直接启动外部命令行）。
// 本文件是整个桌面端唯一 import '@adbdeck/core' 的位置：核心以 createCore(options) 工厂创建（D3 契约 core.instance.create 的落地形态），
// source 固定为 client（桌面端）。核心导出形态若再变，集成时只需改这里。
import { createRequire } from 'node:module';
import * as adbcore from '@adbdeck/core';
import type { AdbCore, CoreCreateOptions } from './adb-core';

export function createAdbCore(options: CoreCreateOptions): AdbCore {
  return adbcore.createCore(options);
}

/** @adbdeck/core 包版本（「关于」卡片显示）；读不到时返回 unknown */
export function coreVersion(): string {
  try {
    const pkg = createRequire(__filename)('@adbdeck/core/package.json') as { version?: string };
    return typeof pkg.version === 'string' ? pkg.version : 'unknown';
  } catch {
    return 'unknown';
  }
}
