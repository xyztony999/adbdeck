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
      <div class="viewer__stage">
        <img v-if="shot.url" :src="shot.url" alt="" class="viewer__img" />
        <span v-else class="viewer__empty secondary">{{ t.activity.noOutput }}</span>
      </div>
      <div class="viewer__meta">
        <span class="mono secondary ellipsis">{{ shot.event.serial ?? t.common.none }}</span>
        <span class="mono secondary">{{ formatTime(shot.event.at) }}</span>
        <div class="toolbar viewer__actions">
          <a-button type="primary" :loading="saving" data-testid="viewer-save" @click="emit('save', shot)">{{ t.activity.saveImage }}</a-button>
          <a-button danger data-testid="viewer-remove" @click="emit('remove', shot)">{{ t.activity.removeImage }}</a-button>
          <a-button @click="emit('close')">{{ t.common.close }}</a-button>
        </div>
      </div>
    </div>
  </a-modal>
</template>

<style scoped>
.viewer__stage {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
  border: 1px solid var(--adb-border);
  border-radius: var(--adb-radius-md);
  background: var(--adb-bg-deep);
}
.viewer__img {
  display: block;
  max-width: 100%;
  max-height: 70vh;
  object-fit: contain;
}
.viewer__empty {
  padding: 48px;
}
.viewer__meta {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}
.viewer__actions {
  flex: 1;
}
</style>
