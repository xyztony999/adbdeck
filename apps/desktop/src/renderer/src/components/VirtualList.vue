<script setup lang="ts" generic="T">
// 轻量虚拟列表（固定行高）：应用 / 文件 / 日志 / 活动流水 / 终端输出的长列表（PageSpec 1.4「长列表使用虚拟滚动」）。
// 零依赖：只渲染可视区域 + 上下各 5 行缓冲。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    items: T[];
    itemHeight: number;
    height?: string;
    keyOf?: (item: T, index: number) => string | number;
    // 滚动到底部时触发（自动滚动）
    atBottomThreshold?: number;
  }>(),
  { height: '100%', keyOf: undefined, atBottomThreshold: 24 },
);

const emit = defineEmits<{ reachBottom: []; scrollUp: [] }>();

const container = ref<HTMLElement | null>(null);
const viewportHeight = ref(0);
const scrollTop = ref(0);
const OVERSCAN = 5;

const total = computed(() => props.items.length);
const start = computed(() => Math.max(0, Math.floor(scrollTop.value / props.itemHeight) - OVERSCAN));
const visibleCount = computed(() => (props.itemHeight > 0 ? Math.ceil(viewportHeight.value / props.itemHeight) + OVERSCAN * 2 : 0));
const slice = computed(() => {
  const end = Math.min(total.value, start.value + visibleCount.value);
  return props.items.slice(start.value, end).map((item, i) => ({ item, index: start.value + i }));
});
const totalHeight = computed(() => `${total.value * props.itemHeight}px`);
const offsetY = computed(() => `${start.value * props.itemHeight}px`);

const keyOfDefault = (item: T, index: number): string | number => (props.keyOf ? props.keyOf(item, index) : index);

const onScroll = (): void => {
  const el = container.value;
  if (!el) return;
  const prev = scrollTop.value;
  scrollTop.value = el.scrollTop;
  // 用户向上滚动（自动滚动据此关闭）；滚到底部恢复
  if (el.scrollTop < prev - 1) emit('scrollUp');
  if (el.scrollHeight - el.scrollTop - el.clientHeight <= props.atBottomThreshold) emit('reachBottom');
};

const measure = (): void => {
  if (container.value) viewportHeight.value = container.value.clientHeight;
};

let observer: ResizeObserver | null = null;
onMounted(() => {
  measure();
  if (container.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => measure());
    observer.observe(container.value);
  }
});
onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

const scrollToBottom = (): void => {
  const el = container.value;
  if (el) el.scrollTop = el.scrollHeight;
};
const scrollToTop = (): void => {
  const el = container.value;
  if (el) el.scrollTop = 0;
};
defineExpose({ scrollToBottom, scrollToTop, measure });
</script>

<template>
  <div ref="container" class="vlist" :style="{ height }" data-testid="vlist" @scroll.passive="onScroll">
    <div class="vlist__total" :style="{ height: totalHeight }">
      <div class="vlist__window" :style="{ transform: `translateY(${offsetY})` }">
        <div v-for="row in slice" :key="keyOfDefault(row.item, row.index)" class="vlist__row" :style="{ height: `${itemHeight}px` }">
          <slot :item="row.item" :index="row.index" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vlist {
  overflow-y: auto;
  position: relative;
  /* 行全部绝对定位 → 列表没有固有宽度：显式 100%，放进横向 flex 容器也不会被压成 0 宽 */
  width: 100%;
}
.vlist__total {
  position: relative;
  width: 100%;
}
.vlist__window {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  will-change: transform;
}
.vlist__row {
  box-sizing: border-box;
}
</style>
