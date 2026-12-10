<script setup lang="ts">
// 标题栏（蓝本「真客户端化」D-C1）：品牌砖 + 字标，整条是窗口拖拽区；系统窗口控制钮叠在右端（main/index.ts 的 titleBarOverlay）。
// 窗口标题随当前设备联动：任务栏 / Alt+Tab 直接显示正在操作的设备（蓝本 syncTitle）。
import { watch } from 'vue';
import logoUrl from '@/assets/logo.svg';
import { t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';

const devices = useDevicesStore();

watch(
  () => devices.current,
  (d) => {
    document.title = d ? `${devices.displayName(d)} — ${t.app.title}` : t.app.title;
  },
  { immediate: true },
);
</script>

<template>
  <header class="titlebar" data-testid="app-title-bar">
    <img class="titlebar__logo" :src="logoUrl" alt="" width="20" height="20" draggable="false" />
    <!-- 字标两色取自品牌横版组合（brand/brand.mjs lockupSvg）：adb 白 + deck 绿 -->
    <span class="titlebar__name">adb<span class="titlebar__name-accent">deck</span></span>
  </header>
</template>

<style scoped>
.titlebar {
  display: flex;
  align-items: center;
  gap: 9px;
  height: var(--adb-titlebar-height);
  flex: none;
  padding: 0 12px;
  background: var(--adb-bg-elevated);
  border-bottom: 1px solid var(--adb-border);
  -webkit-app-region: drag;
  user-select: none;
}
.titlebar__logo {
  display: block;
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 5px;
}
.titlebar__name {
  font-size: var(--adb-fs-sm);
  font-weight: 600;
  letter-spacing: 0.2px;
  color: var(--adb-text);
  white-space: nowrap;
}
.titlebar__name-accent {
  color: var(--adb-primary);
}
</style>
