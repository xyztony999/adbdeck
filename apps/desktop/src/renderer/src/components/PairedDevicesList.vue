<script setup lang="ts">
// 侧栏常驻的「已配对设备」区（PageSpec 1.2 / 4.1 区块 B；UI-12）：紧凑布局，与表格版 PairedDevicesCard 同 store 同 Action。
// 记录的是设备的连接地址；在线状态实时取设备列表（不存储）。点击行 = 连接；已在线 = 切换到该设备，不发 adb。
import { onMounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { MoreOutlined, PlusOutlined } from '@ant-design/icons-vue';
import type { PairedDeviceView } from '../../../shared/types';
import { addressOf } from '../../../shared/wireless';
import DictTag from '@/components/DictTag.vue';
import PairedDeviceEditDialog from '@/components/PairedDeviceEditDialog.vue';
import { connectionMode } from '@/constants/dict';
import { t } from '@/locales/zh-CN';
import { usePairedDevicesStore, type PairedNotice } from '@/stores/pairedDevices';
import { useWizardStore } from '@/stores/wizard';
import { relativeTime } from '@/utils/format';

const paired = usePairedDevicesStore();
const wizard = useWizardStore();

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

// 配置文件损坏后重建（CFG_STORE_CORRUPT）：加载后以 warning 告知。侧栏常驻，所以由这里负责——
// 表格版 PairedDevicesCard 与它共用同一个 store，不再重复提示。
watch(
  () => paired.warning,
  (warning) => {
    if (warning) void message.warning(warning);
  },
  { immediate: true },
);

onMounted(() => {
  if (!paired.loaded) void paired.load();
});
</script>

<template>
  <section class="paired" data-testid="paired-devices-list">
    <header class="paired__head">
      <span>{{ t.nav.pairedDevices }}</span>
      <a-button type="text" size="small" data-testid="sidebar-pair-new" @click="wizard.show()">
        <template #icon><PlusOutlined /></template>
        {{ t.nav.pairNew }}
      </a-button>
    </header>
    <div class="paired__body">
      <div v-if="paired.loading && paired.items.length === 0" class="paired__note secondary"><a-spin size="small" /></div>
      <!-- 读失败（文件不可读等）：给出原因与「重试」，不显示成「还没有已配对设备」 -->
      <div v-else-if="paired.items.length === 0 && paired.listError" class="paired__note paired__note--error" data-testid="paired-load-error">
        <div>{{ t.pairedDevices.loadFailed }}</div>
        <div class="paired__note-detail secondary">{{ paired.listError }}</div>
        <a-button type="link" size="small" data-testid="paired-retry" @click="paired.load()">{{ t.common.retry }}</a-button>
      </div>
      <div v-else-if="paired.items.length === 0" class="paired__note secondary" data-testid="paired-empty">{{ t.pairedDevices.empty }}</div>
      <div
        v-for="item in paired.items"
        :key="item.id"
        class="paired-row"
        :class="{
          'paired-row--online': item.online,
          'paired-row--busy': paired.isBusy(item),
          'paired-row--menu-open': menuId === item.id || confirming?.id === item.id,
        }"
        data-testid="paired-row"
        :data-id="item.id"
        @click="onConnect(item)"
      >
        <span class="paired-row__dot" :class="item.online ? 'paired-row__dot--on' : 'paired-row__dot--off'" />
        <div class="paired-row__main">
          <!-- 首行：别名 + 连接方式标签 + 行菜单；次行整行留给「地址 · 在线 · 上次连接」，地址不会被标签挤到截断 -->
          <div class="paired-row__top">
            <div class="paired-row__name ellipsis" :title="paired.displayName(item)">{{ paired.displayName(item) }}</div>
            <a-spin v-if="paired.isBusy(item)" size="small" class="paired-row__busy" />
            <DictTag v-else :dict="connectionMode" :code="item.connectionMode" class="paired-row__mode" />
            <a-popconfirm
              :open="confirming?.id === item.id"
              :title="t.pairedDevices.deleteConfirm(paired.displayName(item))"
              :ok-text="t.common.delete"
              ok-type="danger"
              :cancel-text="t.common.cancel"
              placement="rightTop"
              @confirm="onRemove(item)"
              @cancel="confirming = null"
              @open-change="(v: boolean) => { if (!v) confirming = null }"
            >
              <span class="paired-row__anchor" @click.stop>
                <a-dropdown :open="menuId === item.id" :trigger="['click']" placement="bottomRight" @open-change="(v: boolean) => onMenuOpenChange(item, v)">
                  <a-button type="text" size="small" class="paired-row__more" :disabled="paired.isBusy(item)" data-testid="paired-menu">
                    <template #icon><MoreOutlined /></template>
                  </a-button>
                  <template #overlay>
                    <a-menu @click="({ key }) => onMenuKey(key, item)">
                      <a-menu-item key="edit" data-testid="paired-menu-edit">{{ t.common.edit }}</a-menu-item>
                      <a-menu-item key="refresh" data-testid="paired-menu-refresh">{{ t.pairedDevices.refreshPort }}</a-menu-item>
                      <a-menu-item key="delete" danger data-testid="paired-menu-delete">{{ t.common.delete }}</a-menu-item>
                    </a-menu>
                  </template>
                </a-dropdown>
              </span>
            </a-popconfirm>
          </div>
          <div class="paired-row__meta ellipsis">
            <span class="mono">{{ addressOf(item.host, item.port) }}</span>
            <span class="paired-row__sep">·</span>
            <span>{{ item.online ? t.pairedDevices.online : t.pairedDevices.offline }}</span>
            <span class="paired-row__sep">·</span>
            <span>{{ relativeTime(item.lastConnectedAt) }}</span>
          </div>
        </div>
      </div>
    </div>
    <PairedDeviceEditDialog :open="editing !== null" :device="editing" @close="editing = null" />
  </section>
</template>

<style scoped>
.paired {
  padding: 4px 8px 8px;
}
.paired__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  padding: 0 8px;
  color: var(--adb-text-secondary);
  font-size: 12px;
}
.paired__body {
  max-height: 30vh;
  overflow-y: auto;
}
.paired__note {
  padding: 2px 10px 8px;
  font-size: 12px;
  line-height: 1.6;
}
.paired__note--error {
  color: var(--adb-error);
}
.paired__note-detail {
  word-break: break-all;
}
.paired-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 5px 2px 5px 14px;
  border-radius: var(--adb-radius);
  cursor: pointer;
  transition: background 0.15s;
}
.paired-row:hover {
  background: var(--adb-bg-elevated);
}
.paired-row--busy {
  cursor: default;
}
.paired-row__dot {
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.paired-row__dot--on {
  background: var(--adb-success);
}
.paired-row__dot--off {
  background: var(--adb-text-tertiary);
}
.paired-row__main {
  flex: 1;
  min-width: 0;
}
.paired-row__top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.paired-row__name {
  flex: 1;
  min-width: 0;
  font-weight: 400;
}
.paired-row--online .paired-row__name {
  font-weight: 600;
}
.paired-row__meta {
  color: var(--adb-text-secondary);
  font-size: 12px;
}
/* 间隔点收窄：次行要放下「地址 · 在线 · 上次连接」，280px 侧栏里每个间隔点省 4px */
.paired-row__sep {
  margin: 0 2px;
}
.paired-row__mode {
  flex: none;
  padding-inline: 6px;
}
.paired-row__busy {
  flex: none;
}
.paired-row__anchor {
  display: inline-flex;
  flex: none;
}
/* 行菜单：悬停 / 菜单或确认气泡打开 / 键盘聚焦时出现（与上方设备列表一致） */
.paired-row__more {
  flex: 0 0 auto;
  color: var(--adb-text-secondary);
  opacity: 0;
  transition: opacity 0.15s;
}
.paired-row:hover .paired-row__more,
.paired-row--menu-open .paired-row__more,
.paired-row__more:focus-visible {
  opacity: 1;
}
</style>
