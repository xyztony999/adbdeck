<script setup lang="ts">
// 截图墙（PageSpec 4.8 区块 B）：两来源截图的网格缩略图；角标 = 来源 + 时间；点击缩略图打开大图查看器
import { activitySource } from '@/constants/dict';
import { t } from '@/locales/zh-CN';
import type { ShotItem } from '@/stores/activity';
import { formatTime } from '@/utils/format';
import EmptyState from '@/components/EmptyState.vue';

defineProps<{ shots: ShotItem[] }>();
const emit = defineEmits<{ open: [shot: ShotItem] }>();
const sourceLabel = (code: string): string => activitySource.find((s) => s.code === code)?.label ?? code;
const sourceColor = (code: string): string => activitySource.find((s) => s.code === code)?.color ?? 'default';
</script>

<template>
  <div class="wall" data-testid="screenshot-wall">
    <EmptyState v-if="shots.length === 0" :title="t.activity.wallEmpty" />
    <button v-for="s in shots" :key="s.id" type="button" class="wall__item" data-testid="wall-item" @click="emit('open', s)">
      <img v-if="s.url" :src="s.url" alt="" class="wall__img" />
      <span v-else class="wall__img wall__img--empty">{{ t.console.empty }}</span>
      <span class="wall__meta">
        <a-tag :color="sourceColor(s.event.source)" class="wall__tag">{{ sourceLabel(s.event.source) }}</a-tag>
        <span class="mono secondary">{{ formatTime(s.event.at) }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.wall {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 12px;
}
.wall__item {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--adb-border);
  border-radius: var(--adb-radius-md);
  background: var(--adb-bg-container);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s;
}
.wall__item:hover {
  border-color: var(--adb-primary);
}
.wall__img {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  aspect-ratio: 9 / 16;
  object-fit: contain;
  background: var(--adb-bg-deep);
}
.wall__img--empty {
  color: var(--adb-text-secondary);
  font-size: var(--adb-fs-xs);
}
.wall__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-top: 1px solid var(--adb-border);
}
.wall__tag {
  flex: none;
}
</style>
