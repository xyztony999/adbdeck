import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

// 三个测试项目：server（packages/*）、desktop（Electron 主进程/preload 逻辑）、desktop-ui（渲染层组件）
// desktop-ui 需要 Vue SFC 编译（@vitejs/plugin-vue 已随 apps/desktop 锁定安装）与 @ 别名，才能挂载 .vue 组件
const rendererAlias = { '@': resolve(__dirname, 'apps/desktop/src/renderer/src') };

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'server',
          include: ['packages/*/test/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'desktop',
          include: ['apps/desktop/test/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        plugins: [vue()],
        resolve: {
          alias: rendererAlias,
        },
        test: {
          name: 'desktop-ui',
          include: ['apps/desktop/src/renderer/**/*.spec.ts'],
          environment: 'happy-dom',
        },
      },
    ],
  },
});
