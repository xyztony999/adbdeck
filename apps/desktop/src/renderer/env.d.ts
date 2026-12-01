/// <reference types="vite/client" />
/// <reference types="ant-design-vue/typings/global" />
import type { AdbdeckBridge } from '../../preload';

declare global {
  interface Window {
    /** preload 暴露的唯一桥（EC-01：渲染层不得直写 ipcRenderer；组件经 src/renderer/src/api/ 访问，EW-05） */
    adbdeck: AdbdeckBridge;
  }
}

export {};
