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
    <div v-for="s in shots" :key="s.id" class="wall__item" data-testid="wall-item" @click="emit('open', s)">
      <img v-if="s.url" :src="s.url" alt="" class="wall__img" />
      <div v-else class="wall__img wall__img--empty">{{ t.console.empty }}</div>
      <div class="wall__meta">
        <a-tag :color="sourceColor(s.event.source)" class="wall__tag">{{ sourceLabel(s.event.source) }}</a-tag>
        <span class="mono secondary">{{ formatTime(s.event.at) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wall {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
}
.wall__item {
  border: 1px solid var(--adb-border);
  border-radius: 4px;
  overflow: hidden;
  cursor: pointer;
  background: var(--adb-bg-deep);
}
.wall__item:hover {
  border-color: var(--adb-primary);
}
.wall__img {
  display: block;
  width: 100%;
  aspect-ratio: 9 / 16;
  object-fit: contain;
  background: var(--adb-bg-deep);
}
.wall__img--empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--adb-text-secondary);
}
.wall__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 6px;
}
.wall__tag {
  margin: 0;
}
</style>
