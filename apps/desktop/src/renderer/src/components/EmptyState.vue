<script setup lang="ts">
// 具体的空状态（PageSpec 1.4：每页有具体的空状态文案与一个下一步按钮）；观感见 styles/theme.css 的 .empty-state
defineProps<{
  title: string;
  hint?: string;
  actionText?: string;
}>();
const emit = defineEmits<{ action: [] }>();
</script>

<template>
  <div class="empty-state" data-testid="empty-state">
    <p class="empty-state__title">{{ title }}</p>
    <p v-if="hint" class="secondary empty-state__hint">{{ hint }}</p>
    <a-button v-if="actionText" type="primary" data-testid="empty-action" @click="emit('action')">{{ actionText }}</a-button>
  </div>
</template>
