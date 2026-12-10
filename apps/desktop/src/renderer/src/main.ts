// 渲染层入口：Pinia + Vue Router（hash）+ AntD；启动时初始化应用级 store（环境 / 设备 / 已配对设备 / 活动 / 终端），再挂载。
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import Antd from 'ant-design-vue';
import 'ant-design-vue/dist/reset.css';
import '@/styles/theme.css';
import App from './App.vue';
import { router } from '@/router';
import { useAppStore } from '@/stores/app';
import { useActivityStore } from '@/stores/activity';
import { useDevicesStore } from '@/stores/devices';
import { useEnvStore } from '@/stores/env';
import { usePairedDevicesStore } from '@/stores/pairedDevices';
import { useTerminalStore } from '@/stores/terminal';

const app = createApp(App);
const pinia = createPinia();
app.use(pinia);
app.use(router);
app.use(Antd);

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('初始化超时')), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });

async function bootstrap(): Promise<void> {
  const appStore = useAppStore(pinia);
  try {
    // 先读设置（记忆设备），再拉设备列表恢复当前设备；环境 / 通道 / 应用信息并行
    await withTimeout(useEnvStore(pinia).init(), 8000);
    await withTimeout(useDevicesStore(pinia).init(), 8000);
    // 已配对设备是侧栏常驻区：设备列表就绪后加载；读不到不阻断启动（侧栏显示失败原因与「重试」，侧栏挂载时若仍未加载成功会再读一次）
    await withTimeout(usePairedDevicesStore(pinia).load(), 8000).catch(() => undefined);
    useActivityStore(pinia).init();
    useTerminalStore(pinia).ensureSubscribed();
    appStore.ready = true;
  } catch (e) {
    appStore.bridgeError = e instanceof Error ? e.message : String(e);
  }
  app.mount('#app');
}

void bootstrap();
