<script setup lang="ts">
// 设备门控横幅（PageSpec 1.4）：需设备的页面在当前设备 state ≠ device 时显示并禁用操作
import { computed } from 'vue';
import { WarningOutlined } from '@ant-design/icons-vue';
import type { Device } from '../../../shared/types';
import { t } from '@/locales/zh-CN';

const props = defineProps<{ device: Device | null }>();

const text = computed(() => {
  switch (props.device?.state) {
    case 'unauthorized':
      return t.gate.unauthorized;
    case 'offline':
      return t.gate.offline;
    case 'recovery':
      return t.gate.recovery;
    case 'connecting':
      return t.gate.connecting;
    default:
      return '';
  }
});
const blocked = computed(() => props.device !== null && props.device.state !== 'device');
</script>

<template>
  <div v-if="blocked" class="gate" data-testid="device-gate">
    <WarningOutlined />
    <span>{{ text }}</span>
  </div>
</template>

<style scoped>
.gate {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 12px;
  border: 1px solid var(--adb-warning);
  border-radius: 4px;
  background: rgba(216, 150, 20, 0.12);
  color: var(--adb-warning);
}
</style>
