<script setup lang="ts">
// 编辑已配对设备（PageSpec 4.1 区块 B）：别名（可空）/ IP 地址 / 连接端口三个字段 → Dialog；连接方式不在表单里，沿用记录原值
import { reactive, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import type { PairedDeviceView } from '../../../shared/types';
import { t } from '@/locales/zh-CN';
import { usePairedDevicesStore } from '@/stores/pairedDevices';

const props = defineProps<{
  open: boolean;
  device: PairedDeviceView | null;
}>();
const emit = defineEmits<{ close: [] }>();

const paired = usePairedDevicesStore();
const saving = ref(false);
const formError = ref<{ field?: string; text: string } | null>(null);
const form = reactive({ alias: '', host: '', port: undefined as number | undefined });

// 打开（或挂载时已打开）即带出记录；destroy-on-close 会重建表单，但 form 在这里，需显式回填
watch(
  () => props.open,
  (open) => {
    if (!open || !props.device) return;
    form.alias = props.device.alias ?? '';
    form.host = props.device.host;
    form.port = props.device.port;
    formError.value = null;
  },
  { immediate: true },
);

const fieldStatus = (field: string): 'error' | undefined => (formError.value?.field === field ? 'error' : undefined);

/** 校验三字段；通过返回 null，否则返回字段级错误 */
const validate = (): { field: string; text: string } | null => {
  const host = form.host.trim();
  const port = form.port;
  if (Array.from(form.alias.trim()).length > 32) return { field: 'alias', text: t.pairedDevices.aliasTooLong };
  if (!host) return { field: 'host', text: t.pairedDevices.hostRequired };
  if (port === undefined) return { field: 'port', text: t.pairedDevices.portRequired };
  if (port < 1 || port > 65535) return { field: 'port', text: t.pairedDevices.portRange };
  return null;
};

async function save(): Promise<void> {
  const device = props.device;
  if (!device) return;
  const problem = validate();
  if (problem) {
    formError.value = problem;
    return;
  }
  const host = form.host.trim();
  const port = form.port as number;
  saving.value = true;
  try {
    const notice = await paired.save({ id: device.id, connectionMode: device.connectionMode, alias: form.alias.trim(), host, port });
    if (notice.level === 'error') {
      formError.value = { field: notice.field, text: notice.text };
      return;
    }
    void message.success(notice.text);
    emit('close');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <a-modal
    :open="open"
    :title="t.pairedDevices.editTitle"
    :confirm-loading="saving"
    :ok-text="t.common.save"
    :cancel-text="t.common.cancel"
    :destroy-on-close="true"
    data-testid="paired-edit-dialog"
    @ok="save"
    @cancel="emit('close')"
  >
    <a-alert v-if="formError" type="error" show-icon :message="formError.text" class="form-error" data-testid="paired-edit-error" />
    <a-form layout="vertical">
      <a-form-item :label="t.pairedDevices.alias" :validate-status="fieldStatus('alias')">
        <a-input v-model:value="form.alias" :maxlength="32" :placeholder="t.pairedDevices.aliasPlaceholder" data-testid="paired-edit-alias" />
      </a-form-item>
      <a-form-item :label="t.wizard.host" required :validate-status="fieldStatus('host')">
        <a-input v-model:value="form.host" :placeholder="t.pairedDevices.hostPlaceholder" data-testid="paired-edit-host" />
      </a-form-item>
      <a-form-item :label="t.pairedDevices.portLabel" required :validate-status="fieldStatus('port')">
        <a-input-number v-model:value="form.port" :min="1" :max="65535" :precision="0" class="w-full" data-testid="paired-edit-port" />
      </a-form-item>
    </a-form>
    <p class="secondary note">{{ t.pairedDevices.editHint }}</p>
  </a-modal>
</template>

<style scoped>
.w-full {
  width: 100%;
}
.form-error {
  margin-bottom: 12px;
}
.note {
  margin: 0;
  font-size: 12px;
}
</style>
