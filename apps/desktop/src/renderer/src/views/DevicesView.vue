<script setup lang="ts">
// 设备列表整页（PageSpec 4.1）：环境异常横幅 + 汇总带 + 设备卡（整卡点击 = 设为当前设备）+ 已配对设备卡；未选设备时为落地页。
// 卡片形态沿用 engine 工作台的项目列表（蓝本 ListView：汇总带 + 卡片网格，操作在卡内）。
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import type { Device } from '../../../shared/types';
import { disconnectDevice, switchUsb } from '@/api/devices';
import { copyToClipboard } from '@/api/host';
import DictTag from '@/components/DictTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import PairedDevicesCard from '@/components/PairedDevicesCard.vue';
import { connectionMode, deviceState, deviceTransport } from '@/constants/dict';
import { errorText, switchedButNotSaved, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useEnvStore } from '@/stores/env';
import { useWizardStore } from '@/stores/wizard';

const router = useRouter();
const devices = useDevicesStore();
const env = useEnvStore();
const wizard = useWizardStore();

const hasTcp = computed(() => devices.tcpDevices.length > 0);
const onlineCount = computed(() => devices.devices.filter((d) => d.state === 'device').length);
const adbVersion = computed(() => env.env?.version ?? '');
const showEnvBanner = computed(() => env.env !== null && !env.envOk);
const envBannerText = computed(() => env.env?.error?.message ?? t.devices.envBanner);

const transportLabel = (d: Device): string => deviceTransport.find((x) => x.code === d.transport)?.label ?? d.transport;
const modeLabel = (d: Device): string => connectionMode.find((x) => x.code === d.connectionMode)?.label ?? d.connectionMode;
const isCurrent = (d: Device): boolean => d.serial === devices.currentSerial;
const detailPath = (d: Device): string => `/devices/${encodeURIComponent(d.serial)}`;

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

async function backToUsb(d: Device): Promise<void> {
  const r = await switchUsb(d.serial);
  if (r.ok) void message.success(t.devices.switchedUsb);
  else void message.error(errorText(r.error));
}

async function copy(text: string): Promise<void> {
  const r = await copyToClipboard(text);
  if (r.ok) void message.success(t.common.copiedSerial);
  else void message.error(errorText(r.error));
}
</script>

<template>
  <div class="page" data-testid="devices-view">
    <header class="page-header">
      <h2 class="page-title">{{ t.devices.title }}</h2>
      <div class="toolbar">
        <a-button type="primary" data-testid="devices-pair-new" @click="wizard.show()">{{ t.devices.pairNew }}</a-button>
      </div>
    </header>

    <a-alert v-if="showEnvBanner" type="warning" show-icon data-testid="env-banner">
      <template #message>
        <span>{{ envBannerText }}</span>
        <a-button type="link" size="small" @click="router.push('/settings')">{{ t.devices.openSettings }}</a-button>
      </template>
    </a-alert>

    <EmptyState v-if="devices.loaded && devices.devices.length === 0" :title="t.devices.empty" :action-text="t.devices.pairNew" @action="wizard.show()" />
    <template v-else>
      <div class="summary-band" data-testid="devices-summary">
        <span>{{ t.devices.count(devices.devices.length) }}</span>
        <span>{{ t.devices.onlineCount(onlineCount) }}</span>
        <span v-if="adbVersion" class="mono">{{ t.devices.adbVersion(adbVersion) }}</span>
        <span class="summary-band__spacer" />
        <a-button size="small" :loading="devices.loading" data-testid="devices-refresh" @click="refresh">{{ t.common.refresh }}</a-button>
        <span class="row-actions"><a-button v-if="hasTcp" type="link" size="small" danger @click="disconnectAll">{{ t.devices.disconnectAll }}</a-button></span>
      </div>

      <div class="device-grid">
        <article
          v-for="d in devices.devices"
          :key="d.serial"
          class="device-card"
          :class="{ 'device-card--current': isCurrent(d) }"
          :data-serial="d.serial"
          data-testid="device-card"
          @click="selectRow(d)"
        >
          <div class="device-card__head">
            <h3 class="device-card__name ellipsis" :title="devices.displayName(d)">{{ devices.displayName(d) }}</h3>
            <DictTag :dict="deviceState" :code="d.state" />
          </div>
          <button type="button" class="device-card__serial mono secondary ellipsis" :title="t.common.copy" @click.stop="copy(d.serial)">{{ d.serial }}</button>
          <div class="chips">
            <span class="chip">{{ transportLabel(d) }}</span>
            <span v-if="d.connectionMode !== 'usb'" class="chip">{{ modeLabel(d) }}</span>
            <span v-if="d.product" class="chip" :title="t.devices.product">{{ d.product }}</span>
            <span v-if="isCurrent(d)" class="chip chip--accent">{{ t.devices.current }}</span>
          </div>
          <div class="row-actions device-card__actions" @click.stop>
            <a-button type="link" size="small" :disabled="isCurrent(d)" @click="selectRow(d)">{{ t.devices.setAsCurrent }}</a-button>
            <a-button type="link" size="small" @click="router.push(detailPath(d))">{{ t.devices.viewDetail }}</a-button>
            <a-button v-if="d.transport === 'tcp'" type="link" size="small" @click="disconnectOne(d)">{{ t.devices.disconnect }}</a-button>
            <a-button v-if="d.transport === 'tcp'" type="link" size="small" @click="backToUsb(d)">{{ t.devices.switchUsb }}</a-button>
          </div>
        </article>
      </div>
    </template>

    <PairedDevicesCard />
  </div>
</template>

<style scoped>
.device-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 14px;
}
/* 整卡可点（= 设为当前设备）；当前设备用强调描边，悬停只提亮描边 */
.device-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 14px 16px 8px;
  border: 1px solid var(--adb-border);
  border-radius: var(--adb-radius-lg);
  background: var(--adb-bg-container);
  cursor: pointer;
  transition: border-color 0.15s;
}
.device-card:hover {
  border-color: var(--adb-scrollbar-hover);
}
.device-card--current,
.device-card--current:hover {
  border-color: var(--adb-primary);
}
.device-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}
.device-card__name {
  margin: 0;
  min-width: 0;
  font-size: var(--adb-fs-lg);
  font-weight: 600;
  line-height: 1.4;
}
.device-card__serial {
  align-self: flex-start;
  max-width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  line-height: 1.5;
}
.device-card__serial:hover {
  color: var(--adb-primary);
}
/* 卡内操作是次要入口（行内操作词表：次要色，悬停才转强调色——整卡点击已是「设为当前设备」）；卡片里左对齐、可换行 */
.device-card__actions {
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 2px;
  margin: 2px -6px -4px;
  white-space: normal;
}
</style>
