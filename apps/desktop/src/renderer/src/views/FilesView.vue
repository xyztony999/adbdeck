<script setup lang="ts">
// 文件（PageSpec 4.5）：路径栏 + 快捷目录 + 文件列表（目录优先、虚拟滚动）+ 传输队列；推送 / 拉取经原生对话框与确认框。
// 工作台页面：文件列表是一张撑满的无内距卡片，传输队列是右上角一张自然高度的卡。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import { FileOutlined, FolderOutlined } from '@ant-design/icons-vue';
import type { FileEntry } from '../../../shared/types';
import { listFiles, pullFile, pushFiles } from '@/api/files';
import { openDirectory, openFiles } from '@/api/host';
import DeviceGate from '@/components/DeviceGate.vue';
import EmptyState from '@/components/EmptyState.vue';
import TransferQueue from '@/components/TransferQueue.vue';
import VirtualList from '@/components/VirtualList.vue';
import { errorText, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useTransfersStore } from '@/stores/transfers';
import { formatBytes, formatTime } from '@/utils/format';

const devices = useDevicesStore();
const transfers = useTransfersStore();
const serial = computed(() => devices.current?.serial ?? null);
const device = computed(() => devices.current);
const ready = computed(() => devices.currentReady);

const QUICK_DIRS = ['/sdcard', '/sdcard/Download', '/sdcard/DCIM'];

const pathInput = ref('/sdcard');
const currentPath = ref('');
const entries = ref<FileEntry[]>([]);
const loading = ref(false);
const listError = ref<string | null>(null);
const selected = ref<Set<string>>(new Set());

const sorted = computed(() => [...entries.value].sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1)));
const atRoot = computed(() => currentPath.value === '/' || currentPath.value === '');

async function go(path: string): Promise<void> {
  if (!serial.value || !ready.value) return;
  loading.value = true;
  listError.value = null;
  selected.value = new Set();
  try {
    const r = await listFiles(serial.value, path || undefined);
    if (r.ok) {
      entries.value = r.data.entries;
      currentPath.value = r.data.path;
      pathInput.value = r.data.path;
    } else {
      entries.value = [];
      listError.value = errorText(r.error);
    }
  } finally {
    loading.value = false;
  }
}

function parentDir(): string {
  const parts = currentPath.value.split('/').filter(Boolean);
  parts.pop();
  return `/${parts.join('/')}`;
}

function onInputGo(): void {
  const p = pathInput.value.trim();
  if (p) void go(p);
}

watch(serial, () => {
  entries.value = [];
  void go('/sdcard');
});
onMounted(() => {
  transfers.subscribe();
  void go('/sdcard');
});
onBeforeUnmount(() => transfers.unsubscribe());

function toggle(path: string, checked: boolean): void {
  const next = new Set(selected.value);
  if (checked) next.add(path);
  else next.delete(path);
  selected.value = next;
}

// 推送：选择文件 / 目录 → 确认（目标目录预填当前路径，可改）
const pushOpen = ref(false);
const pushLocal = ref<string[]>([]);
const pushTarget = ref('');
const pushing = ref(false);

async function choosePush(kind: 'file' | 'dir'): Promise<void> {
  const r = kind === 'dir' ? await openDirectory() : await openFiles({ multiple: true });
  if (!r.ok || r.data.canceled || r.data.paths.length === 0) return;
  pushLocal.value = r.data.paths;
  pushTarget.value = currentPath.value;
  pushOpen.value = true;
}

async function doPush(): Promise<void> {
  if (!serial.value) return;
  pushing.value = true;
  try {
    const r = await pushFiles(serial.value, pushLocal.value, pushTarget.value.trim());
    if (r.ok) {
      transfers.upsert(r.data);
      void message.success(t.files.pushedN(r.data.length));
      pushOpen.value = false;
      void go(currentPath.value);
    } else {
      void message.error(errorText(r.error));
      pushOpen.value = false;
    }
  } finally {
    pushing.value = false;
  }
}

async function doPull(): Promise<void> {
  if (!serial.value || selected.value.size === 0) return;
  const r = await openDirectory();
  if (!r.ok || r.data.canceled || r.data.paths.length === 0) return;
  const localDir = r.data.paths[0];
  let okCount = 0;
  for (const p of selected.value) {
    const pr = await pullFile(serial.value, p, localDir);
    if (!pr.ok) {
      void message.error(errorText(pr.error));
      break;
    }
    transfers.upsert([pr.data]);
    okCount += 1;
  }
  if (okCount > 0) void message.success(t.files.pulledN(okCount));
  selected.value = new Set();
}
</script>

<template>
  <div class="workbench" data-testid="files-view">
    <DeviceGate :device="device" />
    <header class="page-header files__header">
      <h2 class="page-title">{{ t.files.title }}</h2>
      <div class="toolbar files__nav">
        <a-button :disabled="!ready || atRoot" @click="go(parentDir())">{{ t.files.up }}</a-button>
        <a-input v-model:value="pathInput" class="mono files__path" :disabled="!ready" data-testid="files-path" @press-enter="onInputGo" />
        <a-button :disabled="!ready" @click="onInputGo">{{ t.files.go }}</a-button>
        <a-radio-group :value="currentPath" :disabled="!ready" size="small" data-testid="files-quick" @change="(e: unknown) => go((e as { target: { value: string } }).target.value)">
          <a-radio-button v-for="d in QUICK_DIRS" :key="d" :value="d" class="mono">{{ d }}</a-radio-button>
        </a-radio-group>
      </div>
    </header>

    <div class="files__body">
      <section class="card card--flush files__main">
        <div class="files__tools toolbar toolbar--start">
          <a-button type="primary" :disabled="!ready" data-testid="files-push" @click="choosePush('file')">{{ t.files.pushFile }}</a-button>
          <a-button :disabled="!ready" @click="choosePush('dir')">{{ t.files.pushDir }}</a-button>
          <a-button :disabled="!ready || selected.size === 0" data-testid="files-pull" @click="doPull">{{ t.files.pull }}<span v-if="selected.size"> ({{ selected.size }})</span></a-button>
          <a-button :loading="loading" :disabled="!ready" @click="go(currentPath)">{{ t.common.refresh }}</a-button>
        </div>
        <EmptyState v-if="listError" :title="listError" />
        <EmptyState v-else-if="!loading && sorted.length === 0" :title="t.files.empty" />
        <template v-else>
          <div class="files__head">
            <span class="w-check" />
            <span>{{ t.files.name }}</span>
            <span>{{ t.files.size }}</span>
            <span>{{ t.files.mtime }}</span>
          </div>
          <div class="files__scroll">
            <VirtualList :items="sorted" :item-height="32" height="100%" :key-of="(e: FileEntry) => e.path" data-testid="files-list">
              <template #default="{ item }">
                <div class="files__row" :class="{ 'files__row--selected': selected.has(item.path) }" :data-path="item.path">
                  <span class="w-check"><a-checkbox :checked="selected.has(item.path)" @change="(e: { target: { checked: boolean } }) => toggle(item.path, e.target.checked)" /></span>
                  <a class="ellipsis name" @click="item.isDir ? go(item.path) : toggle(item.path, !selected.has(item.path))">
                    <FolderOutlined v-if="item.isDir" class="secondary" />
                    <FileOutlined v-else class="secondary" />
                    {{ item.name }}
                  </a>
                  <span class="mono">{{ item.isDir ? t.common.none : formatBytes(item.size) }}</span>
                  <span class="mono secondary">{{ item.mtime ? formatTime(item.mtime) : t.common.none }}</span>
                </div>
              </template>
            </VirtualList>
          </div>
        </template>
      </section>
      <TransferQueue class="files__queue" />
    </div>

    <a-modal :open="pushOpen" :title="t.files.pushTitle" :confirm-loading="pushing" :ok-text="t.files.push" :cancel-text="t.common.cancel" @ok="doPush" @cancel="pushOpen = false">
      <p class="prose modal-note">{{ t.files.pushConfirm(pushLocal.length, pushTarget) }}</p>
      <ul class="push-list">
        <li v-for="p in pushLocal" :key="p" class="mono ellipsis">{{ p }}</li>
      </ul>
      <a-form layout="vertical">
        <a-form-item :label="t.files.pushTarget" required>
          <a-input v-model:value="pushTarget" class="mono" />
        </a-form-item>
      </a-form>
    </a-modal>
  </div>
</template>

<style scoped>
/* 路径栏占满标题右侧；窄窗口下整体折行而不是把输入框挤碎 */
.files__nav {
  flex: 1;
  justify-content: flex-start;
}
.files__path {
  flex: 1;
  min-width: 220px;
  max-width: 560px;
}
.files__body {
  display: flex;
  flex: 1;
  gap: 14px;
  min-height: 0;
}
.files__main {
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.files__tools {
  flex: none;
  padding: 10px 12px 10px 16px;
  border-bottom: 1px solid var(--adb-border);
}
.files__head,
.files__row {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) 90px 130px;
  gap: 8px;
  align-items: center;
  padding: 0 12px 0 16px;
}
.files__head {
  flex: none;
  height: 34px;
  color: var(--adb-text-secondary);
  font-size: var(--adb-fs-xs);
  font-weight: 600;
}
.files__scroll {
  flex: 1;
  min-height: 0;
}
.files__row {
  height: 32px;
  border-top: 1px solid var(--adb-border);
}
.files__row:hover {
  background: var(--adb-bg-elevated);
}
.files__row--selected {
  background: var(--adb-primary-soft-bg);
}
.name {
  color: var(--adb-text);
}
.name:hover {
  color: var(--adb-primary);
}
.name .anticon {
  margin-right: 4px;
}
.files__queue {
  flex: 0 0 380px;
  align-self: flex-start;
}
/* 窄窗口（≤ 1100px）：列表与队列并排放不下（名称列会被挤没）→ 队列折到列表下方，限高滚动 */
@media (max-width: 1100px) {
  .files__body {
    flex-direction: column;
  }
  .files__queue {
    flex: none;
    /* 队列卡是尺寸容器（无固有宽度）：纵向排列时要显式拉满，不能沿用并排时的 flex-start */
    align-self: stretch;
    width: 100%;
    max-height: 216px;
    overflow-y: auto;
  }
}
.push-list {
  margin: 0 0 12px;
  padding-left: 18px;
  line-height: 1.8;
}
.modal-note {
  margin-bottom: 10px;
  font-size: var(--adb-fs-sm);
  color: var(--adb-text);
}
</style>
