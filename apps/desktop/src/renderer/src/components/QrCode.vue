<script setup lang="ts">
// 二维码（PageSpec 4.1 二维码配对；ADR-015：渲染层用 qrcode-generator 把 uri 渲染成二维码）。
// 白底黑码是手机扫码所需，不随暗色主题走；尺寸 ≥ 200×200。内容含配对密码：只在向导内展示，不进活动流水。
import { computed } from 'vue';
import qrcode from 'qrcode-generator';
import { t } from '@/locales/zh-CN';

const props = withDefaults(defineProps<{ value: string; size?: number }>(), { size: 220 });

/** 静区（四周留白）的模块数 */
const QUIET = 4;

/** 深色模块拼成一条 path（每个模块 M<x> <y>h1v1h-1z）；value 是 ASCII（名称与密码已限定字符集），按字节模式编码 */
const modules = computed(() => {
  const qr = qrcode(0, 'M');
  qr.addData(props.value);
  qr.make();
  const count = qr.getModuleCount();
  let d = '';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { count, d };
});

const box = computed(() => modules.value.count + QUIET * 2);
</script>

<template>
  <svg
    class="qr"
    :width="size"
    :height="size"
    :viewBox="`-${QUIET} -${QUIET} ${box} ${box}`"
    shape-rendering="crispEdges"
    role="img"
    :aria-label="t.wizard.qrAlt"
    data-testid="qr-code"
  >
    <rect :x="-QUIET" :y="-QUIET" :width="box" :height="box" class="qr__paper" />
    <path :d="modules.d" class="qr__ink" />
  </svg>
</template>

<style scoped>
.qr {
  display: block;
  flex: none;
  border-radius: 4px;
}
.qr__paper {
  fill: var(--adb-qr-bg);
}
.qr__ink {
  fill: var(--adb-qr-fg);
}
</style>
