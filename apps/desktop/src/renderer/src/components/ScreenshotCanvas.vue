<script setup lang="ts">
// 截图画布（PageSpec 4.3 区块 A）：等比缩放显示截图；单击点按、拖拽滑动；坐标按渲染尺寸与原始尺寸等比换算（四舍五入，越界不发请求）。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { fittedSize, screenPoint } from '@/utils/format';
import { t } from '@/locales/zh-CN';

const props = withDefaults(
  defineProps<{
    url: string | null;
    width: number;
    height: number;
    capturing?: boolean;
    disabled?: boolean;
    /** 最近一次点按（屏幕坐标），画布上标记 1 秒 */
    mark?: { x: number; y: number } | null;
  }>(),
  { capturing: false, disabled: false, mark: null },
);

const emit = defineEmits<{
  tap: [point: { x: number; y: number }];
  swipe: [from: { x: number; y: number }, to: { x: number; y: number }, durationMs: number];
  outOfRange: [];
}>();

const container = ref<HTMLElement | null>(null);
const box = ref({ w: 0, h: 0 });
const hover = ref<{ x: number; y: number } | null>(null);
const drag = ref<{ sx: number; sy: number; cx: number; cy: number; at: number } | null>(null);
const markShown = ref<{ x: number; y: number } | null>(null);

const rendered = computed(() => fittedSize(box.value.w, box.value.h, props.width, props.height));
const disabled = computed(() => props.disabled || props.capturing || !props.url);
const canAct = computed(() => !disabled.value);

let observer: ResizeObserver | null = null;
onMounted(() => {
  measure();
  if (container.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && (entry.contentRect.width > 0 || entry.contentRect.height > 0)) box.value = { w: entry.contentRect.width, h: entry.contentRect.height };
      else measure();
    });
    observer.observe(container.value);
  }
});
onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  clearTimeout(markTimer);
});

function measure(): void {
  const el = container.value;
  if (!el) return;
  const w = el.clientWidth;
  const h = el.clientHeight;
  if (w > 0 || h > 0) box.value = { w, h };
}

const toScreen = (offsetX: number, offsetY: number) => screenPoint(offsetX, offsetY, rendered.value.width, rendered.value.height, props.width, props.height);

const onMove = (e: MouseEvent): void => {
  if (!canAct.value) return;
  const p = toScreen(e.offsetX, e.offsetY);
  if (drag.value) drag.value = { ...drag.value, cx: e.offsetX, cy: e.offsetY };
  hover.value = p;
};

const onDown = (e: MouseEvent): void => {
  if (!canAct.value || e.button !== 0) return;
  drag.value = { sx: e.offsetX, sy: e.offsetY, cx: e.offsetX, cy: e.offsetY, at: Date.now() };
};

const onUp = (e: MouseEvent): void => {
  if (!drag.value) return;
  const d = drag.value;
  drag.value = null;
  const dist = Math.hypot(e.offsetX - d.sx, e.offsetY - d.sy);
  if (dist <= 3) {
    const p = toScreen(e.offsetX, e.offsetY);
    if (!p) {
      emit('outOfRange');
      return;
    }
    emit('tap', p);
    return;
  }
  const from = toScreen(d.sx, d.sy);
  const to = toScreen(e.offsetX, e.offsetY);
  if (!from || !to) {
    emit('outOfRange');
    return;
  }
  emit('swipe', from, to, Math.min(5000, Math.max(50, Date.now() - d.at)));
};

const onLeave = (): void => {
  hover.value = null;
  drag.value = null;
};

let markTimer: ReturnType<typeof setTimeout> | undefined;
const showMark = (m: { x: number; y: number }): void => {
  markShown.value = m;
  clearTimeout(markTimer);
  markTimer = setTimeout(() => {
    markShown.value = null;
  }, 1000);
};

watch(
  () => props.mark,
  (m) => {
    if (m) showMark(m);
  },
);

const markStyle = computed(() => {
  const m = markShown.value;
  if (!m || rendered.value.width === 0) return {};
  const left = (m.x / props.width) * rendered.value.width;
  const top = (m.y / props.height) * rendered.value.height;
  return { left: `${left}px`, top: `${top}px` };
});

const trailStyle = computed(() => {
  const d = drag.value;
  if (!d) return '';
  return `M ${d.sx} ${d.sy} L ${d.cx} ${d.cy}`;
});
</script>

<template>
  <div ref="container" class="canvas" data-testid="screenshot-canvas">
    <div v-if="url" class="canvas__img-wrap" :style="{ width: `${rendered.width}px`, height: `${rendered.height}px` }">
      <!-- 图片尺寸显式钉在等比缩放后的渲染尺寸：外层容器只负责定位，不约束子元素 -->
      <img
        :src="url"
        alt=""
        draggable="false"
        class="canvas__img"
        :class="{ 'canvas__img--disabled': !canAct }"
        :style="{ width: `${rendered.width}px`, height: `${rendered.height}px` }"
        data-testid="canvas-img"
        @mousedown="onDown"
        @mousemove="onMove"
        @mouseup="onUp"
        @mouseleave="onLeave"
      />
      <svg v-if="drag" class="canvas__trail" :width="rendered.width" :height="rendered.height">
        <path :d="trailStyle" stroke-width="2" fill="none" :style="{ stroke: 'var(--adb-primary)' }" />
      </svg>
      <span v-if="markStyle.left" class="canvas__mark" :style="markStyle" />
      <span v-if="hover && !drag" class="canvas__hover mono" :style="{ left: `${(hover.x / width) * rendered.width + 8}px`, top: `${(hover.y / height) * rendered.height + 8}px` }">
        {{ hover.x }}, {{ hover.y }}
      </span>
      <div v-if="capturing" class="canvas__overlay">{{ t.console.capturing }}</div>
    </div>
  </div>
</template>

<style scoped>
.canvas {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 240px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--adb-bg-deep);
  border: 1px solid var(--adb-border);
  border-radius: var(--adb-radius-md);
  overflow: hidden;
}
.canvas__img-wrap {
  position: relative;
}
.canvas__img {
  display: block;
  user-select: none;
  cursor: crosshair;
}
.canvas__img--disabled {
  cursor: not-allowed;
  opacity: 0.75;
}
.canvas__trail,
.canvas__mark {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
/* 最近点按：空心环标出落点（同 Android「显示点按操作反馈」） */
.canvas__mark {
  inset: auto;
  width: 16px;
  height: 16px;
  margin: -8px 0 0 -8px;
  border-radius: 50%;
  border: 2px solid var(--adb-primary);
  background: var(--adb-primary-soft-bg);
}
.canvas__hover {
  position: absolute;
  padding: 0 6px;
  border: 1px solid var(--adb-border);
  border-radius: var(--adb-radius-pill);
  background: rgba(5, 7, 12, 0.86);
  pointer-events: none;
}
.canvas__overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(5, 7, 12, 0.6);
  font-size: var(--adb-fs-md);
}
</style>
