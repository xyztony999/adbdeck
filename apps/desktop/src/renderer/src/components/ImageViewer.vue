<script setup lang="ts">
// 大图查看器（PageSpec 4.8）：保存（screen.save）/ 删除（仅本地墙）
import { t } from '@/locales/zh-CN';
import type { ShotItem } from '@/stores/activity';
import { formatTime } from '@/utils/format';

defineProps<{ shot: ShotItem | null; saving?: boolean }>();
const emit = defineEmits<{ close: []; save: [shot: ShotItem]; remove: [shot: ShotItem] }>();
</script>

<template>
  <a-modal :open="shot !== null" :footer="null" :width="720" destroy-on-close @cancel="emit('close')">
    <div v-if="shot" class="viewer" data-testid="image-viewer">
      <img v-if="shot.url" :src="shot.url" alt="" class="viewer__img" />
      <div v-else class="viewer__img viewer__img--empty">{{ t.activity.noOutput }}</div>
      <div class="viewer__meta">
        <span>{{ shot.event.serial ?? t.common.none }}</span>
        <span class="mono secondary">{{ formatTime(shot.event.at) }}</span>
        <a-space class="viewer__actions">
          <a-button type="primary" :loading="saving" data-testid="viewer-save" @click="emit('save', shot)">{{ t.activity.saveImage }}</a-button>
          <a-button danger data-testid="viewer-remove" @click="emit('remove', shot)">{{ t.activity.removeImage }}</a-button>
          <a-button @click="emit('close')">{{ t.common.close }}</a-button>
        </a-space>
      </div>
    </div>
  </a-modal>
</template>

<style scoped>
.viewer__img {
  display: block;
  max-width: 100%;
  max-height: 70vh;
  margin: 0 auto;
  object-fit: contain;
  background: var(--adb-bg-deep);
}
.viewer__img--empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 240px;
  color: var(--adb-text-secondary);
}
.viewer__meta {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}
.viewer__actions {
  margin-left: auto;
}
</style>
