// 路由（PageSpec 第 5 章）：hash 模式（Electron 文件协议下最简，UI-10）；一屏一视图。
// requiresDevice 守卫：当前设备存在 → 放行（state ≠ device 由页内横幅禁用操作）；不存在 → 重定向 /devices 并提示。
import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router';
import { message } from 'ant-design-vue';
import { t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'root',
    redirect: () => (useDevicesStore().current ? '/console' : '/devices'),
  },
  { path: '/devices', name: 'devices', component: () => import('@/views/DevicesView.vue') },
  { path: '/devices/:serial', name: 'device-detail', component: () => import('@/views/DeviceDetailView.vue') },
  { path: '/console', name: 'console', component: () => import('@/views/ConsoleView.vue'), meta: { requiresDevice: true } },
  { path: '/apps', name: 'apps', component: () => import('@/views/AppsView.vue'), meta: { requiresDevice: true } },
  { path: '/files', name: 'files', component: () => import('@/views/FilesView.vue'), meta: { requiresDevice: true } },
  { path: '/terminal', name: 'terminal', component: () => import('@/views/TerminalView.vue'), meta: { requiresDevice: true } },
  { path: '/logs', name: 'logs', component: () => import('@/views/LogsView.vue'), meta: { requiresDevice: true } },
  { path: '/activity', name: 'activity', component: () => import('@/views/ActivityView.vue') },
  { path: '/mcp', name: 'mcp', component: () => import('@/views/McpView.vue') },
  { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
  { path: '/:pathMatch(.*)*', name: 'not-found', redirect: '/devices' },
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

router.beforeEach((to) => {
  if (to.meta.requiresDevice && !useDevicesStore().current) {
    void message.warning(t.common.selectDeviceFirst);
    return { path: '/devices' };
  }
  return true;
});
