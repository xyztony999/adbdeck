<script setup lang="ts">
// 传输队列（PageSpec 4.5 区块 B）：方向 / 本地 ⇄ 设备 / 已传输 / 状态 / 用时；v1 无取消通道（UI-8）
import { transferDirection, transferStatus } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useTransfersStore } from '@/stores/transfers';
import { formatBytes, formatDuration } from '@/utils/format';
import DictTag from '@/components/DictTag.vue';

const store = useTransfersStore();
const columns = [
  { title: t.files.direction, key: 'direction', width: 80 },
  { title: t.files.pathPair, key: 'paths' },
  { title: t.files.bytes, key: 'bytes', width: 100 },
  { title: t.files.status, key: 'status', width: 90 },
  { title: t.files.duration, key: 'duration', width: 90 },
];
const directionLabel = (code: string): string => transferDirection.find((d) => d.code === code)?.label ?? code;
</script>

<template>
  <a-card :title="t.files.queue" size="small" data-testid="transfer-queue">
    <p v-if="store.transfers.length === 0" class="secondary empty">{{ t.files.queueEmpty }}</p>
    <a-table v-else :data-source="store.transfers" :columns="columns" :pagination="false" row-key="id" size="small">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'direction'">
          <a-tag :color="transferDirection.find((d) => d.code === record.direction)?.color">{{ directionLabel(record.direction) }}</a-tag>
        </template>
        <template v-else-if="column.key === 'paths'">
          <span class="mono ellipsis paths" :title="`${record.local} ⇄ ${record.remote}`">{{ record.local }} ⇄ {{ record.remote }}</span>
        </template>
        <template v-else-if="column.key === 'bytes'">
          <a-progress :percent="100" :show-info="false" size="small" :status="record.status === 'failed' ? 'exception' : record.status === 'running' ? 'active' : 'normal'" class="progress" />
          <span class="mono">{{ formatBytes(record.bytes) }}</span>
        </template>
        <template v-else-if="column.key === 'status'">
          <DictTag :dict="transferStatus" :code="record.status" />
          <div v-if="record.status === 'failed' && record.message" class="secondary msg">{{ errorText({ code: 'FIL_PULL_FAILED', message: record.message }) }}</div>
        </template>
        <template v-else-if="column.key === 'duration'">{{ formatDuration(record.durationMs) }}</template>
      </template>
    </a-table>
  </a-card>
</template>

<style scoped>
.empty {
  margin: 0;
}
.paths {
  display: inline-block;
  max-width: 360px;
  vertical-align: bottom;
}
.progress {
  margin: 0 0 2px;
  width: 80px;
}
.msg {
  font-size: 12px;
}
</style>
