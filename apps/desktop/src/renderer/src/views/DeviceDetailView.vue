<script setup lang="ts">
// 设备详情与连接（PageSpec 4.2）：返回胶囊 + 设备头卡（身份 + 接入操作）+ 概要（两项一排）+ 系统属性（常见属性置顶 + 分组折叠 + 客户端过滤）+ 已配对设备；四块通栏，表格不被半宽栏挤碎。
// 版式沿用 engine 工作台的详情页（蓝本 DetailView：back-link + 头卡 + 分区卡）。
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import type { DeviceDetail } from '../../../shared/types';
import { disconnectDevice, getDeviceDetail, switchUsb } from '@/api/devices';
import { copyToClipboard } from '@/api/host';
import DictTag from '@/components/DictTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import PairedDevicesCard from '@/components/PairedDevicesCard.vue';
import SystemPropsList from '@/components/SystemPropsList.vue';
import { connectionMode, deviceState, deviceTransport } from '@/constants/dict';
import { errorText, switchedButNotSaved, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useWizardStore } from '@/stores/wizard';

const route = useRoute();
const router = useRouter();
const devices = useDevicesStore();
const wizard = useWizardStore();

const serial = computed(() => String(route.params.serial ?? ''));
const device = computed(() => devices.bySerial(serial.value));
const online = computed(() => device.value !== null);
const isCurrent = computed(() => serial.value === devices.currentSerial);
const isTcp = computed(() => device.value?.transport === 'tcp');
const canTcpip = computed(() => device.value?.transport === 'usb' && device.value.state === 'device');

const transportLabel = computed(() => deviceTransport.find((d) => d.code === device.value?.transport)?.label ?? t.common.none);
const modeLabel = computed(() => connectionMode.find((m) => m.code === device.value?.connectionMode)?.label ?? t.common.none);

const detail = ref<DeviceDetail | null>(null);
const loading = ref(false);
const detailError = ref<string | null>(null);
/** 系统属性卡的关键字：同时匹配中文名、键名、值，过滤在 SystemPropsList 内完成 */
const keyword = ref('');
const propsList = ref<InstanceType<typeof SystemPropsList> | null>(null);

/** 关键字非空 = 过滤中：有匹配项的分组一律展开，「全部展开 / 全部折叠」不起作用 */
const filtering = computed(() => keyword.value.trim() !== '');
const canToggleAll = computed(() => !!detail.value && detail.value.properties.length > 0 && !filtering.value);

function expandAll(): void {
  propsList.value?.expandAll();
}
function collapseAll(): void {
  propsList.value?.collapseAll();
}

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

onMounted(() => void load());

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

async function copySerial(): Promise<void> {
  const r = await copyToClipboard(serial.value);
  if (r.ok) void message.success(t.common.copiedSerial);
  else void message.error(errorText(r.error));
}
</script>

<template>
  <div class="page" data-testid="device-detail-view">
    <EmptyState v-if="!online" :title="t.detail.notOnline" :action-text="t.detail.back" @action="router.push('/devices')" />
    <template v-else>
      <div class="detail-top">
        <button type="button" class="back-link" @click="router.push('/devices')">{{ t.detail.back }}</button>
        <div class="toolbar">
          <a-button :loading="loading" @click="load">{{ t.detail.reread }}</a-button>
          <a-button type="primary" :disabled="isCurrent" @click="setAsCurrent">{{ t.detail.setAsCurrent }}</a-button>
        </div>
      </div>

      <a-alert v-if="detailError" type="warning" show-icon :message="detailError" />

      <section class="card device-head">
        <div class="device-head__row">
          <div class="device-head__id">
            <h2 class="device-head__name ellipsis" :title="devices.displayName(device)">{{ devices.displayName(device) }}</h2>
            <button type="button" class="device-head__serial mono secondary ellipsis" :title="t.common.copy" @click="copySerial">{{ serial }}</button>
          </div>
          <!-- 接入操作是这页的主操作：放进头卡，与设备身份同一行；提示紧跟在按钮下方，说明的是「切换到 TCP 端口」 -->
          <div class="device-head__side">
            <div class="toolbar device-head__actions" data-testid="detail-actions">
              <a-button v-if="canTcpip" type="primary" @click="wizard.show({ method: 'tcpip', presetSerial: serial })">{{ t.detail.switchTcpip }}</a-button>
              <a-button @click="wizard.show()">{{ t.detail.pairNew }}</a-button>
              <a-button v-if="isTcp" danger @click="disconnect">{{ t.detail.disconnect }}</a-button>
              <a-button v-if="isTcp" @click="onSwitchUsb">{{ t.detail.switchUsb }}</a-button>
            </div>
            <p v-if="canTcpip" class="hint detail-hint">{{ t.wizard.deviceWillReappear }}</p>
          </div>
        </div>
        <div class="chips">
          <DictTag :dict="deviceState" :code="device?.state" />
          <span class="chip">{{ transportLabel }}</span>
          <span v-if="device?.connectionMode !== 'usb'" class="chip">{{ modeLabel }}</span>
          <span v-if="device?.product" class="chip" :title="t.detail.product">{{ device.product }}</span>
          <span v-if="isCurrent" class="chip chip--accent">{{ t.devices.current }}</span>
        </div>
      </section>

      <section class="card" data-testid="detail-summary">
        <h3 class="card__title">{{ t.detail.summary }}</h3>
        <!-- 概要两项一排、三排看完；窄窗口折成一列 -->
        <div class="detail-summary">
          <div class="kv" style="--kv-label-width: 112px">
            <div class="kv__row"><span class="kv__k">{{ t.detail.model }}</span><span class="kv__v">{{ summary?.model || devices.displayName(device) }}</span></div>
            <div class="kv__row"><span class="kv__k">{{ t.detail.android }}</span><span class="kv__v">{{ summary?.androidVersion || t.common.none }}</span></div>
            <div class="kv__row"><span class="kv__k">{{ t.detail.resolution }}</span><span class="kv__v mono">{{ res }}</span></div>
          </div>
          <div class="kv" style="--kv-label-width: 112px">
            <div class="kv__row"><span class="kv__k">{{ t.detail.brand }}</span><span class="kv__v">{{ summary?.brand || t.common.none }}</span></div>
            <div class="kv__row"><span class="kv__k">{{ t.detail.sdk }}</span><span class="kv__v mono">{{ summary?.sdkLevel || t.common.none }}</span></div>
            <div class="kv__row"><span class="kv__k">{{ t.detail.product }}</span><span class="kv__v mono ellipsis">{{ device?.product || t.common.none }}</span></div>
          </div>
        </div>
      </section>

      <section class="card" data-testid="detail-props">
        <div class="card__head">
          <h3 class="card__title">{{ t.detail.properties }}</h3>
          <div class="toolbar">
            <a-input v-model:value="keyword" :placeholder="t.detail.filterProps" allow-clear style="width: 240px" data-testid="props-filter" />
            <a-button type="link" size="small" :disabled="!canToggleAll" data-testid="props-expand-all" @click="expandAll">{{ t.detail.expandAll }}</a-button>
            <a-button type="link" size="small" :disabled="!canToggleAll" data-testid="props-collapse-all" @click="collapseAll">{{ t.detail.collapseAll }}</a-button>
          </div>
        </div>
        <!-- 读失败给出原因（不显示成空态）；读取中在井面里提示；其余交给列表——属性为空、关键字无匹配两种空态都在组件内。
             :key="serial"：切换设备（serial 变化）时重建组件，展开状态与滚动位置回到默认（PageSpec 4.2）；同一台设备「重新读取」不重建，展开状态保留 -->
        <p v-if="detailError" class="secondary detail-note">{{ detailError }}</p>
        <div v-else class="well prop-well">
          <p v-if="!detail" class="secondary prop-well__note">{{ t.detail.loading }}</p>
          <SystemPropsList v-else :key="serial" ref="propsList" :properties="detail.properties" :keyword="keyword" />
        </div>
      </section>

      <PairedDevicesCard />
    </template>
  </div>
</template>

<style scoped>
.device-head__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  margin-bottom: 10px;
}
.device-head__id {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 14px;
  min-width: 0;
}
.device-head__name {
  margin: 0;
  min-width: 0;
  font-size: var(--adb-fs-xl);
  font-weight: 600;
  line-height: 1.4;
}
.device-head__serial {
  max-width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  line-height: 1.5;
}
.device-head__serial:hover {
  color: var(--adb-primary);
}
.device-head__side {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}
/* 按钮钮高 30、标题行高 24：上提 3px 与标题行光学对齐 */
.device-head__actions {
  flex: none;
  margin-top: -3px;
}
.detail-hint {
  margin: 0;
  text-align: right;
}
.detail-note {
  margin: 0;
}
/* 属性列表的井面：高度跟着内容走（列表 320px + 上下各 4px 留白 + 上下各 1px 边框），不写死——
   全局 box-sizing: border-box（ant-design-vue/dist/reset.css）下，原先写死的 322px 内容区只有 312px，列表底部 4px 被裁、下留白被吃掉。
   min-height 只为「读取中」（只有一行提示）时与读到数据后等高；过滤后行数变少也不塌陷 */
.prop-well {
  box-sizing: border-box;
  min-height: 330px;
  padding: 4px 0;
  overflow: hidden;
}
.prop-well__note {
  margin: 0;
  padding: 8px 12px;
}
.detail-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
@media (max-width: 760px) {
  .detail-summary {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
