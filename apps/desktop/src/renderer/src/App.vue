<script setup lang="ts">
// 根组件：AntD 暗色主题 + 中文 locale（EW-01）；布局见 layouts/AppLayout.vue
import { theme } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import AppLayout from '@/layouts/AppLayout.vue';
import { useAppStore } from '@/stores/app';
import { t } from '@/locales/zh-CN';

const app = useAppStore();
const themeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#1677ff',
    colorBgBase: '#141414',
    colorBgContainer: '#1d1d1d',
    colorBgElevated: '#1f1f1f',
    colorBorder: '#303030',
    colorBorderSecondary: '#262626',
    colorText: '#e6e6e6',
    colorTextSecondary: '#a6a6a6',
    borderRadius: 4,
    fontSize: 13,
  },
};
</script>

<template>
  <a-config-provider :locale="zhCN" :theme="themeConfig">
    <AppLayout v-if="app.bridgeError === null" />
    <main v-else class="boot-error">
      <h1>{{ t.app.title }}</h1>
      <p>{{ t.app.bridgeUnavailable }}</p>
      <p class="secondary mono">{{ app.bridgeError }}</p>
    </main>
  </a-config-provider>
</template>

<style scoped>
.boot-error {
  padding: 32px;
}
.boot-error h1 {
  margin: 0 0 12px;
}
</style>
