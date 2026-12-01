<script setup lang="ts">
// 根组件：AntD 暗色主题 + 中文 locale（EW-01）；布局见 layouts/AppLayout.vue
import { theme } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import AppLayout from '@/layouts/AppLayout.vue';
import { useAppStore } from '@/stores/app';
import { t } from '@/locales/zh-CN';

const app = useAppStore();
// 令牌与 styles/theme.css 的变量同源（品牌色板见该文件）：主色 Android 绿；文字压在绿色按钮上用品牌深蓝保证对比；
// info 保留蓝色，让「信息」类提示与可操作的主色区分开
const themeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#3ddc84',
    colorInfo: '#4c8dff',
    colorLink: '#3ddc84', // 链接型按钮是操作，跟主色而不是 info 蓝
    colorSuccess: '#3ddc84',
    colorError: '#ff6b6b',
    colorWarning: '#f0b24a',
    colorBgBase: '#0b111c',
    colorBgContainer: '#0f1726',
    colorBgElevated: '#131d2e',
    colorBorder: '#1f2b40',
    colorBorderSecondary: '#1c2840',
    colorText: '#f4f6f8',
    colorTextSecondary: '#a9b4c4',
    colorTextLightSolid: '#0b111c',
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
