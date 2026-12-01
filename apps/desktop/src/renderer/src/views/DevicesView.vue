<script setup lang="ts">
// 设备列表整页（PageSpec 4.1）：环境异常横幅 + 设备表格 + 连接档案 / 配对记录两张卡；未选设备时为落地页
import { computed, onMounted } from 'vue';
import { message } from 'ant-design-vue';
import type { Device } from '../../../shared/types';
import { disconnectDevice } from '@/api/devices';
import DictTag from '@/components/DictTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import PairingsCard from '@/components/PairingsCard.vue';
import ProfilesCard from '@/components/ProfilesCard.vue';
import { connectionMode, deviceState, deviceTransport } from '@/constants/dict';
import { errorText, switchedButNotSaved, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useEnvStore } from '@/stores/env';
import { useProfilesStore } from '@/stores/profiles';
import { useWizardStore } from '@/stores/wizard';
import { useRouter } from 'vue-router';

const router = useRouter();
const devices = useDevicesStore();
const env = useEnvStore();
const profiles = useProfilesStore();
const wizard = useWizardStore();

const columns = [
  { title: t.devices.state, key: 'state', width: 90 },
  { title: t.devices.model, key: 'model' },
  { title: t.devices.serial, key: 'serial' },
  { title: t.devices.transport, key: 'transport', width: 100 },
  { title: t.devices.connectionMode, key: 'mode', width: 150 },
  { title: t.devices.product, dataIndex: 'product', key: 'product' },
  { title: '', key: 'actions', width: 160 },
];

const hasTcp = computed(() => devices.tcpDevices.length > 0);
const showEnvBanner = computed(() => env.env !== null && !env.envOk);
const envBannerText = computed(() => env.env?.error?.message ?? t.devices.envBanner);

async function refresh(): Promise<void> {
  const r = await devices.refresh();
  if (!r.ok) void message.error(errorText(r.error));
}

async function selectRow(d: Device): Promise<void> {
  const r = await devices.select(d.serial);
  if (!r.ok && r.error.code === 'CFG_WRITE_FAILED') void message.warning(switchedButNotSaved);
}

async function disconnectAll(): Promise<void> {
  const r = await disconnectDevice({ all: true });
  if (r.ok) void message.success(t.devices.disconnectedN(devices.tcpDevices.length));
  else void message.error(errorText(r.error));
  void refresh();
}

async function disconnectOne(d: Device): Promise<void> {
  const m = d.serial.match(/^(.+):(\d+)$/);
  if (!m) return;
  const r = await disconnectDevice({ host: m[1], port: Number(m[2]) });
  if (r.ok) void message.success(t.devices.disconnected(`${m[1]}:${m[2]}`));
  else void message.error(errorText(r.error));
}

onMounted(async () => {
  await profiles.load();
  if (profiles.warning) void message.warning(profiles.warning);
});

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    void message.success(t.common.copiedSerial);
  } catch {
    void message.error(text);
  }
}
</script>

<template>
  <div class="page" data-testid="devices-view">
    <header class="page-header">
      <h2 class="page-title">{{ t.devices.title }}</h2>
      <div class="toolbar">
        <a-button :loading="devices.loading" data-testid="devices-refresh" @click="refresh">{{ t.common.refresh }}</a-button>
        <a-button type="primary" @click="wizard.show()">{{ t.devices.addWireless }}</a-button>
        <a-button v-if="hasTcp" danger @click="disconnectAll">{{ t.devices.disconnectAll }}</a-button>
      </div>
    </header>

    <a-alert v-if="showEnvBanner" type="warning" show-icon class="banner" data-testid="env-banner">
      <template #message>
        <span>{{ envBannerText }}</span>
        <a-button type="link" size="small" @click="router.push('/settings')">{{ t.devices.openSettings }}</a-button>
      </template>
    </a-alert>

    <EmptyState v-if="devices.loaded && devices.devices.length === 0" :title="t.devices.empty" :action-text="t.devices.addWireless" @action="wizard.show()" />
    <a-table
      v-else
      :data-source="devices.devices"
      :columns="columns"
      :pagination="false"
      row-key="serial"
      size="middle"
      :loading="devices.loading"
      :custom-row="(r: { serial: string }) => ({ onClick: () => selectRow(r as Device), class: 'row-clickable' })"
    >
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'state'">
          <DictTag :dict="deviceState" :code="record.state" />
        </template>
        <template v-else-if="column.key === 'model'">{{ devices.displayName(record as Device) }}</template>
        <template v-else-if="column.key === 'serial'">
          <span class="mono copyable" :title="t.common.copy" @click.stop="copy(record.serial)">{{ record.serial }}</span>
        </template>
        <template v-else-if="column.key === 'transport'">{{ deviceTransport.find((d) => d.code === record.transport)?.label }}</template>
        <template v-else-if="column.key === 'mode'">{{ connectionMode.find((m) => m.code === record.connectionMode)?.label }}</template>
        <template v-else-if="column.key === 'actions'">
          <a-space @click.stop>
            <a-button type="link" size="small" :disabled="record.serial === devices.currentSerial" @click="selectRow(record as Device)">{{ t.devices.setAsCurrent }}</a-button>
            <a-button type="link" size="small" @click="router.push(`/devices/${encodeURIComponent(record.serial)}`)">{{ t.devices.viewDetail }}</a-button>
            <a-button v-if="record.transport === 'tcp'" type="link" size="small" @click="disconnectOne(record as Device)">{{ t.devices.disconnect }}</a-button>
          </a-space>
        </template>
      </template>
    </a-table>

    <a-divider />
    <ProfilesCard />
    <PairingsCard />

  </div>
</template>

<style scoped>
.banner {
  margin-bottom: 12px;
}
</style>
