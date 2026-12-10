<script setup lang="ts">
// 已配对设备卡（PageSpec 4.1 区块 B 的表格版；设备列表整页与详情页共用）：别名 / 地址 / 连接方式 / 在线 / 上次连接 + 连接 / 行菜单。
// 与侧栏紧凑版 PairedDevicesList 同 store 同 Action：点击「连接」= 连接；已在线 = 切换到该设备，不发 adb。
import { onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import { MoreOutlined, PlusOutlined } from '@ant-design/icons-vue';
import type { PairedDeviceView } from '../../../shared/types';
import { addressOf } from '../../../shared/wireless';
import DictTag from '@/components/DictTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import PairedDeviceEditDialog from '@/components/PairedDeviceEditDialog.vue';
import { connectionMode } from '@/constants/dict';
import { t } from '@/locales/zh-CN';
import { usePairedDevicesStore, type PairedNotice } from '@/stores/pairedDevices';
import { useWizardStore } from '@/stores/wizard';
import { relativeTime } from '@/utils/format';

const paired = usePairedDevicesStore();
const wizard = useWizardStore();

const columns = [
  { title: t.pairedDevices.alias, key: 'alias' },
  { title: t.pairedDevices.address, key: 'address' },
  { title: t.wizard.connectionMode, key: 'mode' },
  { title: t.pairedDevices.online, key: 'online', width: 90 },
  { title: t.pairedDevices.lastConnected, key: 'last' },
  { title: '', key: 'actions', width: 150 },
];

const editing = ref<PairedDeviceView | null>(null);
/** 行菜单（编辑 / 刷新端口 / 删除）打开中的记录 */
const menuId = ref<string | null>(null);
/** 等待轻确认删除的记录：确认气泡挂在「⋯」上，菜单项「删除」只负责打开它 */
const confirming = ref<PairedDeviceView | null>(null);

const show = (notice: PairedNotice | null): void => {
  if (notice) void message[notice.level](notice.text);
};

async function onConnect(item: PairedDeviceView): Promise<void> {
  if (paired.isBusy(item)) return;
  show(await paired.connect(item));
}

async function onRefresh(item: PairedDeviceView): Promise<void> {
  show(await paired.refreshPort(item));
}

async function onRemove(item: PairedDeviceView): Promise<void> {
  confirming.value = null;
  show(await paired.remove(item));
}

function onMenuOpenChange(item: PairedDeviceView, open: boolean): void {
  if (open) menuId.value = item.id;
  else if (menuId.value === item.id) menuId.value = null;
}

function onMenuKey(key: string | number, item: PairedDeviceView): void {
  menuId.value = null;
  if (key === 'edit') editing.value = item;
  else if (key === 'refresh') void onRefresh(item);
  else if (key === 'delete') confirming.value = item;
}

// 配置文件损坏后重建的提示（CFG_STORE_CORRUPT）由侧栏常驻的 PairedDevicesList 显示：本卡与它同时挂载，避免同一提示弹两次
// （PageSpec 4.1 区块 B「加载」行）。

onMounted(() => {
  if (!paired.loaded) void paired.load();
});
</script>

<template>
  <section class="card card--flush paired-card" data-testid="paired-devices-card">
    <div class="card__head">
      <h3 class="card__title">{{ t.pairedDevices.title }}</h3>
    </div>
    <!-- 读失败（文件不可读等）：给出原因与「重试」，不显示成空态 -->
    <div v-if="paired.items.length === 0 && !paired.loading && paired.listError" class="load-error" data-testid="paired-load-error">
      <div>{{ t.pairedDevices.loadFailed }}</div>
      <div class="secondary load-error__detail">{{ paired.listError }}</div>
      <a-button type="link" size="small" data-testid="paired-retry" @click="paired.load()">{{ t.common.retry }}</a-button>
    </div>
    <EmptyState v-else-if="!paired.loading && paired.items.length === 0" :title="t.pairedDevices.empty" :action-text="t.nav.pairNew" @action="wizard.show()" />
    <a-table v-else :data-source="paired.items" :columns="columns" :pagination="false" row-key="id" size="small" :loading="paired.loading" data-testid="paired-table">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'alias'">
          <span class="name" :class="{ 'name--online': record.online }">{{ paired.displayName(record as PairedDeviceView) }}</span>
        </template>
        <template v-else-if="column.key === 'address'">
          <span class="mono">{{ addressOf(record.host, record.port) }}</span>
        </template>
        <template v-else-if="column.key === 'mode'">
          <DictTag :dict="connectionMode" :code="record.connectionMode" />
        </template>
        <template v-else-if="column.key === 'online'">
          <span class="online">
            <span class="online__dot" :class="record.online ? 'online__dot--on' : 'online__dot--off'" />
            {{ record.online ? t.pairedDevices.online : t.pairedDevices.offline }}
          </span>
        </template>
        <template v-else-if="column.key === 'last'">{{ relativeTime(record.lastConnectedAt) }}</template>
        <template v-else-if="column.key === 'actions'">
          <a-space @click.stop>
            <a-button
              type="link"
              size="small"
              :loading="paired.connecting.has(record.id)"
              :disabled="paired.isBusy(record as PairedDeviceView) && !paired.connecting.has(record.id)"
              data-testid="paired-connect"
              @click="onConnect(record as PairedDeviceView)"
            >{{ record.online ? t.pairedDevices.switchTo : t.common.connect }}</a-button>
            <a-spin v-if="paired.refreshing.has(record.id)" size="small" />
            <a-popconfirm
              :open="confirming?.id === record.id"
              :title="t.pairedDevices.deleteConfirm(paired.displayName(record as PairedDeviceView))"
              :ok-text="t.common.delete"
              ok-type="danger"
              :cancel-text="t.common.cancel"
              placement="leftTop"
              @confirm="onRemove(record as PairedDeviceView)"
              @cancel="confirming = null"
              @open-change="(v: boolean) => { if (!v) confirming = null }"
            >
              <span class="anchor">
                <a-dropdown :open="menuId === record.id" :trigger="['click']" placement="bottomRight" @open-change="(v: boolean) => onMenuOpenChange(record as PairedDeviceView, v)">
                  <a-button type="text" size="small" class="more" :disabled="paired.isBusy(record as PairedDeviceView)" data-testid="paired-menu">
                    <template #icon><MoreOutlined /></template>
                  </a-button>
                  <template #overlay>
                    <a-menu @click="({ key }) => onMenuKey(key, record as PairedDeviceView)">
                      <a-menu-item key="edit" data-testid="paired-menu-edit">{{ t.common.edit }}</a-menu-item>
                      <a-menu-item key="refresh" data-testid="paired-menu-refresh">{{ t.pairedDevices.refreshPort }}</a-menu-item>
                      <a-menu-item key="delete" danger data-testid="paired-menu-delete">{{ t.common.delete }}</a-menu-item>
                    </a-menu>
                  </template>
                </a-dropdown>
              </span>
            </a-popconfirm>
          </a-space>
        </template>
      </template>
    </a-table>
    <PairedDeviceEditDialog :open="editing !== null" :device="editing" @close="editing = null" />
  </section>
</template>

<style scoped>
.load-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 28px 24px;
  text-align: center;
  color: var(--adb-error);
}
.load-error__detail {
  word-break: break-all;
  color: var(--adb-text-secondary);
}
.name--online {
  font-weight: 600;
}
.online {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.online__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.online__dot--on {
  background: var(--adb-success);
}
.online__dot--off {
  background: var(--adb-text-tertiary);
}
.anchor {
  display: inline-flex;
}
.more {
  flex: 0 0 auto;
}
</style>
