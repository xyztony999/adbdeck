<script setup lang="ts">
// 根组件：AntD 暗色主题 + 中文 locale（EW-01）；布局见 layouts/AppLayout.vue。
// 令牌与 styles/theme.css 的变量同源（品牌色板见该文件）：主色 Android 绿；文字压在绿色按钮上用品牌深蓝保证对比；
// info 保留蓝色，让「信息」类提示与可操作的主色区分开。
// 形状与字号沿用 engine 工作台的阶梯（ADR-017）：控件 6px / 卡片与弹层 10px 圆角，控件高 30px，正文 13px。
import { theme } from 'ant-design-vue';
import type { ThemeConfig } from 'ant-design-vue/es/config-provider/context';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import AppLayout from '@/layouts/AppLayout.vue';
import { useAppStore } from '@/stores/app';
import { t } from '@/locales/zh-CN';

const app = useAppStore();
const themeConfig: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#3ddc84',
    colorInfo: '#4c8dff',
    colorLink: '#3ddc84', // 链接型按钮是操作，跟主色而不是 info 蓝
    colorSuccess: '#3ddc84',
    colorError: '#ff6b6b',
    colorWarning: '#f0b24a',
    colorBgBase: '#0b111c',
    colorBgLayout: '#0b111c',
    colorBgContainer: '#0f1726',
    colorBgElevated: '#131d2e',
    colorBgMask: 'rgba(3, 6, 12, 0.68)',
    colorBorder: '#1f2b40',
    colorBorderSecondary: '#1f2b40',
    colorText: '#f4f6f8',
    colorTextSecondary: '#a9b4c4',
    colorTextTertiary: '#7b889e',
    colorTextLightSolid: '#0b111c',
    borderRadius: 6,
    borderRadiusLG: 10,
    borderRadiusSM: 4,
    fontSize: 13,
    fontSizeLG: 14,
    fontSizeXL: 17,
    fontFamily: "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
    controlHeight: 30,
    controlHeightSM: 24,
    controlHeightLG: 38,
    lineHeight: 1.6,
    wireframe: false,
  },
};
</script>

<template>
  <a-config-provider :locale="zhCN" :theme="themeConfig">
    <div class="adb-ui">
      <AppLayout v-if="app.bridgeError === null" />
      <main v-else class="boot-error">
        <h1>{{ t.app.title }}</h1>
        <p>{{ t.app.bridgeUnavailable }}</p>
        <p class="secondary mono">{{ app.bridgeError }}</p>
      </main>
    </div>
  </a-config-provider>
</template>

<style scoped>
.boot-error {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 32px;
  text-align: center;
}
.boot-error h1 {
  margin: 0;
  font-size: var(--adb-fs-xl);
}
.boot-error p {
  margin: 0;
}
</style>
