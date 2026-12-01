// IPC 访问统一层的唯一入口：渲染层只有这里触碰 window.adbdeck（EW-05 / EC-01）。
// 组件与 store 一律经 api/*.ts 调用，不直写桥。
import type { AdbdeckBridge } from '../../../preload';

export function getBridge(): AdbdeckBridge {
  const bridge = (globalThis as { adbdeck?: AdbdeckBridge }).adbdeck;
  if (!bridge || typeof bridge.invoke !== 'function') {
    throw new Error('桌面桥不可用：请在 adbdeck 客户端中打开本页面');
  }
  return bridge;
}

/** 测试或非 Electron 环境下注入假桥 */
export function installBridge(bridge: AdbdeckBridge): void {
  (globalThis as { adbdeck?: AdbdeckBridge }).adbdeck = bridge;
}
