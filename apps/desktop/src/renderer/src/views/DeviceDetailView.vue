<script setup lang="ts">
// 设备详情与连接（PageSpec 4.2）：概要 + 系统属性（客户端过滤）+ 接入操作 + 连接档案 / 配对记录；状态列实时取设备 store
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import type { DeviceDetail } from '../../../shared/types';
import { disconnectDevice, getDeviceDetail, switchUsb } from '@/api/devices';
import DictTag from '@/components/DictTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import PairingsCard from '@/components/PairingsCard.vue';
import ProfilesCard from '@/components/ProfilesCard.vue';
import VirtualList from '@/components/VirtualList.vue';
import { connectionMode, deviceState, deviceTransport } from '@/constants/dict';
import { errorText, switchedButNotSaved, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useProfilesStore } from '@/stores/profiles';
import { useWizardStore } from '@/stores/wizard';

const route = useRoute();
const router = useRouter();
const devices = useDevicesStore();
const profiles = useProfilesStore();
const wizard = useWizardStore();

const serial = computed(() => String(route.params.serial ?? ''));
const device = computed(() => devices.bySerial(serial.value));
const online = computed(() => device.value !== null);

const detail = ref<DeviceDetail | null>(null);
const loading = ref(false);
const detailError = ref<string | null>(null);
const keyword = ref('');

const filteredProps = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  const list = detail.value?.properties ?? [];
  return k ? list.filter((p) => p.key.toLowerCase().includes(k) || p.value.toLowerCase().includes(k)) : list;
});

async function load(): Promise<void> {
  if (!serial.value) return;
  loading.value = true;
  detailError.value = null;
  try {
    const r = await getDeviceDetail(serial.value);
    if (r.ok) detail.value = r.data;
    else {
      detail.value = null;
      detailError.value = errorText(r.error);
    }
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await Promise.all([profiles.load(), load()]);
  if (profiles.warning) void message.warning(profiles.warning);
});

watch(serial, () => void load());

const summary = computed(() => detail.value?.summary ?? null);
const res = computed(() => (summary.value?.resolution ? `${summary.value.resolution.width} × ${summary.value.resolution.height}` : t.detail.notRead));

async function setAsCurrent(): Promise<void> {
  const r = await devices.select(serial.value);
  if (r.ok) void message.success(`${t.devices.setAsCurrent}`);
  else if (r.error.code === 'CFG_WRITE_FAILED') void message.warning(switchedButNotSaved);
  else void message.error(errorText(r.error));
}

async function disconnect(): Promise<void> {
  const m = serial.value.match(/^(.+):(\d+)$/);
  if (!m) return;
  const r = await disconnectDevice({ host: m[1], port: Number(m[2]) });
  if (r.ok) void message.success(t.devices.disconnected(`${m[1]}:${m[2]}`));
  else void message.error(errorText(r.error));
}

async function onSwitchUsb(): Promise<void> {
  const r = await switchUsb(serial.value);
  if (r.ok) void message.success(t.devices.switchedUsb);
  else void message.error(errorText(r.error));
}
</script>

<template>
  <div class="page" data-testid="device-detail-view">
    <EmptyState v-if="!online" :title="t.detail.notOnline" :action-text="t.detail.back" @action="router.push('/devices')" />
    <template v-else>
      <header class="page-header">
        <div>
          <h2 class="page-title">{{ devices.displayName(device) }}</h2>
          <span class="mono secondary">{{ serial }}</span>
        </div>
        <div class="toolbar">
          <a-button :loading="loading" @click="load">{{ t.detail.reread }}</a-button>
          <a-button type="primary" :disabled="device?.serial === devices.currentSerial" @click="setAsCurrent">{{ t.detail.setAsCurrent }}</a-button>
        </div>
      </header>

      <a-alert v-if="detailError" type="warning" show-icon :message="detailError" class="banner" />

      <div class="grid">
        <a-card :title="t.detail.summary" size="small" :loading="loading && !detail" data-testid="detail-summary">
          <a-descriptions :column="2" size="small" bordered>
            <a-descriptions-item :label="t.detail.state"><DictTag :dict="deviceState" :code="device?.state" /></a-descriptions-item>
            <a-descriptions-item :label="t.detail.transport">{{ deviceTransport.find((d) => d.code === device?.transport)?.label }}</a-descriptions-item>
            <a-descriptions-item :label="t.detail.connectionMode">{{ connectionMode.find((m) => m.code === device?.connectionMode)?.label }}</a-descriptions-item>
            <a-descriptions-item :label="t.detail.product">{{ device?.product || t.common.none }}</a-descriptions-item>
            <a-descriptions-item :label="t.detail.model">{{ summary?.model || devices.displayName(device) }}</a-descriptions-item>
            <a-descriptions-item :label="t.detail.brand">{{ summary?.brand || t.common.none }}</a-descriptions-item>
            <a-descriptions-item :label="t.detail.android">{{ summary?.androidVersion || t.common.none }}</a-descriptions-item>
            <a-descriptions-item :label="t.detail.sdk">{{ summary?.sdkLevel || t.common.none }}</a-descriptions-item>
            <a-descriptions-item :label="t.detail.resolution" :span="2">{{ res }}</a-descriptions-item>
          </a-descriptions>
        </a-card>

        <a-card :title="t.detail.actions" size="small" data-testid="detail-actions">
          <a-space wrap>
            <a-button
              v-if="device?.transport === 'usb' && device.state === 'device'"
              @click="wizard.show({ mode: 'wireless_tcpip', presetSerial: serial })"
            >{{ t.detail.switchTcpip }}</a-button>
            <a-button v-if="device?.transport === 'tcp'" danger @click="disconnect">{{ t.detail.disconnect }}</a-button>
            <a-button v-if="device?.transport === 'tcp'" @click="onSwitchUsb">{{ t.detail.switchUsb }}</a-button>
            <a-button @click="wizard.show()">{{ t.detail.addWireless }}</a-button>
          </a-space>
        </a-card>

        <a-card :title="t.detail.properties" size="small" class="span2" data-testid="detail-props">
          <template #extra>
            <a-input v-model:value="keyword" :placeholder="t.detail.filterProps" allow-clear style="width: 240px" data-testid="props-filter" />
          </template>
          <p v-if="detailError" class="secondary">{{ detailError }}</p>
          <p v-else-if="detail && filteredProps.length === 0" class="secondary">{{ t.detail.noProps }}</p>
          <VirtualList v-else :items="filteredProps" :item-height="28" height="360px">
            <template #default="{ item }">
              <div class="prop">
                <span class="mono prop__key ellipsis" :title="item.key">{{ item.key }}</span>
                <span class="mono prop__val ellipsis" :title="item.value">{{ item.value }}</span>
              </div>
            </template>
          </VirtualList>
        </a-card>
      </div>

      <ProfilesCard />
      <PairingsCard />
    </template>
  </div>
</template>

<style scoped>
.banner {
  margin-bottom: 12px;
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-bottom: 16px;
}
.span2 {
  grid-column: span 2;
}
.prop {
  display: grid;
  grid-template-columns: 40% 1fr;
  gap: 12px;
  height: 28px;
  line-height: 28px;
}
.prop__key {
  color: var(--adb-text-secondary);
}
</style>
