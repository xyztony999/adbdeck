<script setup lang="ts">
// 配对记录卡（PageSpec 4.1 区块 D）：只存地址与时间；删除记录不取消设备侧配对
import { message } from 'ant-design-vue';
import type { Pairing } from '../../../shared/types';
import { errorText, t } from '@/locales/zh-CN';
import EmptyState from '@/components/EmptyState.vue';
import { useProfilesStore } from '@/stores/profiles';
import { formatTime } from '@/utils/format';

const store = useProfilesStore();
const columns = [
  { title: t.pairings.address, key: 'address' },
  { title: t.pairings.alias, dataIndex: 'alias', key: 'alias' },
  { title: t.pairings.pairedAt, key: 'pairedAt' },
  { title: '', key: 'actions', width: 100 },
];

async function remove(p: Pairing): Promise<void> {
  const r = await store.removePairing(p.id);
  if (r.ok) void message.success(t.pairings.deleted);
  else void message.error(errorText(r.error));
}
</script>

<template>
  <a-card :title="t.pairings.title" size="small" class="card" data-testid="pairings-card">
    <EmptyState v-if="store.pairings.length === 0" :title="t.pairings.empty" />
    <a-table v-else :data-source="store.pairings" :columns="columns" :pagination="false" row-key="id" size="small" :loading="store.loading">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'address'">
          <span class="mono">{{ record.host }}:{{ record.port }}</span>
        </template>
        <template v-else-if="column.key === 'alias'">{{ record.alias ?? t.common.none }}</template>
        <template v-else-if="column.key === 'pairedAt'">{{ formatTime(record.pairedAt) }}</template>
        <template v-else-if="column.key === 'actions'">
          <a-popconfirm :title="t.pairings.deleteConfirm" @confirm="remove(record as Pairing)">
            <a-button type="link" size="small" danger data-testid="pairing-delete">{{ t.common.delete }}</a-button>
          </a-popconfirm>
        </template>
      </template>
    </a-table>
    <p class="secondary note">{{ t.pairings.note }}</p>
  </a-card>
</template>

<style scoped>
.card {
  margin-bottom: 16px;
}
.note {
  margin: 12px 0 0;
  font-size: 12px;
}
</style>
