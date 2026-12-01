<script setup lang="ts">
// 连接档案卡（PageSpec 4.1 区块 C；设备列表整页与详情页共用）：别名 / 地址 / 连接方式 / 上次连接 + 连接 / 编辑 / 删除 + 新建
import { computed, reactive, ref } from 'vue';
import { message } from 'ant-design-vue';
import type { ConnectionProfile, WirelessConnectionMode } from '../../../shared/types';
import { errorText, t } from '@/locales/zh-CN';
import { connectionMode } from '@/constants/dict';
import EmptyState from '@/components/EmptyState.vue';
import { useProfilesStore } from '@/stores/profiles';
import { relativeTime } from '@/utils/format';

const profiles = useProfilesStore();
const columns = [
  { title: t.profiles.alias, dataIndex: 'alias', key: 'alias' },
  { title: t.profiles.address, key: 'address' },
  { title: t.detail.connectionMode, key: 'mode' },
  { title: t.profiles.lastConnected, key: 'last' },
  { title: '', key: 'actions', width: 200 },
];

const editing = ref(false);
const editId = ref<string | undefined>(undefined);
const saving = ref(false);
const connectingId = ref<string | null>(null);
const formError = ref<string | null>(null);
const form = reactive({ alias: '', host: '', port: undefined as number | undefined, connectionMode: 'wireless_pairing' as WirelessConnectionMode });

const modeLabel = (code: string): string => connectionMode.find((m) => m.code === code)?.label ?? code;

function openNew(): void {
  editId.value = undefined;
  form.alias = '';
  form.host = '';
  form.port = undefined;
  form.connectionMode = 'wireless_pairing';
  formError.value = null;
  editing.value = true;
}

function openEdit(p: ConnectionProfile): void {
  editId.value = p.id;
  form.alias = p.alias;
  form.host = p.host;
  form.port = p.port;
  form.connectionMode = p.connectionMode;
  formError.value = null;
  editing.value = true;
}

async function save(): Promise<void> {
  formError.value = null;
  if (!form.alias.trim() || form.alias.trim().length > 32) {
    formError.value = t.profiles.aliasRequired;
    return;
  }
  if (!form.host.trim() || form.port === undefined) {
    formError.value = errorText({ code: 'CFG_PROFILE_VALIDATE_FAILED', message: '' });
    return;
  }
  saving.value = true;
  try {
    const r = await profiles.save(editId.value ? { id: editId.value, alias: form.alias.trim(), host: form.host.trim(), port: form.port, connectionMode: form.connectionMode } : { alias: form.alias.trim(), host: form.host.trim(), port: form.port, connectionMode: form.connectionMode });
    if (!r.ok) {
      formError.value = errorText(r.error);
      return;
    }
    void message.success(t.profiles.saved);
    editing.value = false;
  } finally {
    saving.value = false;
  }
}

async function connect(p: ConnectionProfile): Promise<void> {
  connectingId.value = p.id;
  try {
    const r = await profiles.connect(p.id);
    if (!r.ok) void message.error(errorText(r.error));
    else void message.success(r.data.result.message ? t.wizard.connectedPending : t.wizard.connected);
  } finally {
    connectingId.value = null;
  }
}

async function remove(p: ConnectionProfile): Promise<void> {
  const r = await profiles.remove(p.id);
  if (r.ok) void message.success(t.profiles.deleted);
  else void message.error(errorText(r.error));
}

const modalTitle = computed(() => (editId.value ? t.profiles.editProfile : t.profiles.newProfile));
</script>

<template>
  <a-card :title="t.profiles.title" size="small" class="card" data-testid="profiles-card">
    <template #extra>
      <a-button size="small" data-testid="profile-new" @click="openNew">{{ t.profiles.newProfile }}</a-button>
    </template>
    <EmptyState v-if="profiles.profiles.length === 0" :title="t.profiles.empty" />
    <a-table v-else :data-source="profiles.profiles" :columns="columns" :pagination="false" row-key="id" size="small" :loading="profiles.loading">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'address'">
          <span class="mono">{{ record.host }}:{{ record.port }}</span>
        </template>
        <template v-else-if="column.key === 'mode'">{{ modeLabel(record.connectionMode) }}</template>
        <template v-else-if="column.key === 'last'">{{ relativeTime(record.lastConnectedAt) }}</template>
        <template v-else-if="column.key === 'actions'">
          <a-space>
            <a-button type="link" size="small" :loading="connectingId === record.id" data-testid="profile-connect" @click="connect(record as ConnectionProfile)">{{ t.common.connect }}</a-button>
            <a-button type="link" size="small" @click="openEdit(record as ConnectionProfile)">{{ t.common.edit }}</a-button>
            <a-popconfirm :title="t.profiles.deleteConfirm(record.alias)" @confirm="remove(record as ConnectionProfile)">
              <a-button type="link" size="small" danger>{{ t.common.delete }}</a-button>
            </a-popconfirm>
          </a-space>
        </template>
      </template>
    </a-table>

    <a-modal v-model:open="editing" :title="modalTitle" :confirm-loading="saving" @ok="save" :destroy-on-close="true">
      <a-alert v-if="formError" type="error" show-icon :message="formError" class="form-error" />
      <a-form layout="vertical">
        <a-form-item :label="t.profiles.alias" required>
          <a-input v-model:value="form.alias" :maxlength="32" :placeholder="t.profiles.aliasPlaceholder" data-testid="profile-alias" />
        </a-form-item>
        <a-form-item :label="t.wizard.host" required>
          <a-input v-model:value="form.host" :placeholder="t.profiles.hostPlaceholder" data-testid="profile-host" />
        </a-form-item>
        <a-form-item :label="t.wizard.port" required>
          <a-input-number v-model:value="form.port" :min="1" :max="65535" :precision="0" class="w-full" />
        </a-form-item>
        <a-form-item :label="t.detail.connectionMode" required>
          <a-select v-model:value="form.connectionMode" data-testid="profile-mode">
            <a-select-option value="wireless_pairing">{{ t.wizard.modePairing }}</a-select-option>
            <a-select-option value="wireless_tcpip">{{ t.wizard.modeTcpip }}</a-select-option>
          </a-select>
        </a-form-item>
      </a-form>
    </a-modal>
  </a-card>
</template>

<style scoped>
.card {
  margin-bottom: 16px;
}
.w-full {
  width: 100%;
}
.form-error {
  margin-bottom: 12px;
}
</style>
