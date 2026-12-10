<script setup lang="ts">
// 输入面板（PageSpec 4.3 区块 B）：文本（ASCII）、常用键按钮、更多按键下拉、键码输入；发送后由父组件按需刷新截图
import { computed, ref } from 'vue';
import { androidKeycode, commonKeys } from '@/constants/dict';
import { isAscii } from '@/utils/format';
import { t } from '@/locales/zh-CN';

const props = defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ 'submit-text': [text: string]; 'submit-key': [key: string] }>();

const text = ref('');
const keyCode = ref<number | undefined>(undefined);

const textInvalid = computed(() => text.value.length > 0 && !isAscii(text.value));
const textTooLong = computed(() => text.value.length > 1024);
const canSendText = computed(() => text.value.length > 0 && !textInvalid.value && !textTooLong.value && !props.disabled);

const codeOptions = androidKeycode.filter((k) => !commonKeys.includes(k.code)).map((k) => ({ value: k.code, label: `${k.label} (${k.code})` }));

function send(): void {
  if (!canSendText.value) return;
  emit('submit-text', text.value);
  text.value = '';
}

function pressKey(key: string): void {
  emit('submit-key', key);
}

function pressCode(): void {
  if (keyCode.value === undefined || keyCode.value < 0 || keyCode.value > 300) return;
  emit('submit-key', String(keyCode.value));
}
</script>

<template>
  <div class="panel" data-testid="input-panel">
    <div class="panel__row">
      <a-input
        v-model:value="text"
        :placeholder="t.console.textPlaceholder"
        :maxlength="1024"
        :disabled="disabled"
        :status="textInvalid || textTooLong ? 'error' : undefined"
        data-testid="input-text"
        @press-enter="send"
      />
      <a-button type="primary" :disabled="!canSendText" data-testid="input-send" @click="send">{{ t.console.send }}</a-button>
    </div>
    <p v-if="textInvalid || textTooLong" class="panel__hint">{{ t.console.asciiOnly }}</p>

    <div class="panel__label secondary">{{ t.console.keys }}</div>
    <div class="panel__row panel__row--keys">
      <a-button v-for="k in commonKeys" :key="k" size="small" :disabled="disabled" :data-testid="`key-${k}`" @click="pressKey(k)">{{ androidKeycode.find((a) => a.code === k)?.label }}</a-button>
    </div>
    <div class="panel__row">
      <a-select :value="undefined" :options="codeOptions" :placeholder="t.console.moreKeys" size="small" class="panel__select" :disabled="disabled" data-testid="more-keys" @change="(v: unknown) => pressKey(String(v))" />
      <a-input-number v-model:value="keyCode" :min="0" :max="300" :precision="0" size="small" :placeholder="t.console.keyCode" :disabled="disabled" data-testid="key-code" @press-enter="pressCode" />
      <a-button size="small" :disabled="disabled || keyCode === undefined" data-testid="key-code-send" @click="pressCode">{{ t.console.send }}</a-button>
    </div>
  </div>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.panel__row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
/* 六个常用键固定 3 × 2 等宽网格：不再因换行落单一个 */
.panel__row--keys {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.panel__row--keys :deep(.ant-btn) {
  width: 100%;
  padding-inline: 0;
}
.panel__row :deep(.ant-input) {
  flex: 1;
  min-width: 180px;
}
.panel__hint {
  margin: 0;
  color: var(--adb-warning);
  font-size: var(--adb-fs-xs);
}
.panel__label {
  font-size: var(--adb-fs-xs);
}
.panel__select {
  flex: 1;
  min-width: 120px;
}
</style>
