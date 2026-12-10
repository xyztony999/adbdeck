<script setup lang="ts">
// 应用（PageSpec 4.4）：范围 / 关键字（300 ms 防抖，传 keyword 并在客户端再过滤）/ 安装 / 启动 / 停止 / 卸载；长列表虚拟滚动。
// 应用名列默认显示包名，点按经 ipc:apps.label 按需取显示名并缓存在 store 会话内存（v1.8 / D0 R-N1：不自动批量取）。
// 工作台页面：列表是一张撑满的无内距卡片，表头安静，行悬停提亮。
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { message, Modal } from 'ant-design-vue';
import type { AppPackageInfo, AppScope } from '../../../shared/types';
import { installApps, listApps, startApp, stopApp, uninstallApp } from '@/api/apps';
import { openFiles } from '@/api/host';
import DeviceGate from '@/components/DeviceGate.vue';
import EmptyState from '@/components/EmptyState.vue';
import VirtualList from '@/components/VirtualList.vue';
import { errorText, t } from '@/locales/zh-CN';
import { useAppsStore } from '@/stores/apps';
import { useDevicesStore } from '@/stores/devices';

const devices = useDevicesStore();
const apps = useAppsStore();
const serial = computed(() => devices.current?.serial ?? null);
const device = computed(() => devices.current);
const ready = computed(() => devices.currentReady);

const scope = ref<AppScope>('third_party');
const keyword = ref('');
const sentKeyword = ref('');
const items = ref<AppPackageInfo[]>([]);
const partial = ref(false);
const loading = ref(false);
const listError = ref<string | null>(null);
const busy = ref<string | null>(null);

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  return k ? items.value.filter((a) => a.package.toLowerCase().includes(k)) : items.value;
});

async function load(): Promise<void> {
  if (!serial.value || !ready.value) return;
  loading.value = true;
  listError.value = null;
  try {
    const r = await listApps({ serial: serial.value, scope: scope.value, ...(sentKeyword.value ? { keyword: sentKeyword.value } : {}) });
    if (r.ok) {
      items.value = r.data.items;
      partial.value = r.data.partial;
    } else {
      listError.value = errorText(r.error);
    }
  } finally {
    loading.value = false;
  }
}

let debounce: ReturnType<typeof setTimeout> | undefined;
watch(keyword, (v) => {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    sentKeyword.value = v;
    void load();
  }, 300);
});
watch(scope, () => void load());
watch(serial, () => {
  items.value = [];
  void load();
});
onMounted(() => void load());
onBeforeUnmount(() => clearTimeout(debounce));

// 安装：选择 APK → 确认（逐个显示「安装中 <文件>（已用时 N 秒）」）
const installOpen = ref(false);
const apkPaths = ref<string[]>([]);
const replace = ref(true);
const installing = ref(false);
const installCurrent = ref('');
const installElapsed = ref(0);
let elapsedTimer: ReturnType<typeof setInterval> | undefined;

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

async function chooseApks(): Promise<void> {
  const r = await openFiles({ multiple: true, filters: [{ name: 'Android 安装包', extensions: ['apk'] }] });
  if (!r.ok || r.data.canceled || r.data.paths.length === 0) return;
  apkPaths.value = r.data.paths;
  installOpen.value = true;
}

async function doInstall(): Promise<void> {
  if (!serial.value) return;
  installing.value = true;
  installElapsed.value = 0;
  elapsedTimer = setInterval(() => {
    installElapsed.value += 1;
  }, 1000);
  const results: { ok: boolean; path: string; message?: string }[] = [];
  try {
    // 逐个安装以便显示进度；第一个失败即停止（已完成的已广播活动事件）
    for (const path of apkPaths.value) {
      installCurrent.value = baseName(path);
      installElapsed.value = 0;
      try {
        const r = await installApps(serial.value, [path], replace.value);
        results.push({ ok: r.ok, path, message: r.ok ? undefined : errorText(r.error) });
        if (!r.ok) break;
      } catch (e) {
        results.push({ ok: false, path, message: String(e) });
        break;
      }
    }
    const okCount = results.filter((x) => x.ok).length;
    const failed = results.find((x) => !x.ok);
    if (failed) void message.error(failed.message ?? '');
    if (okCount > 0) void message.success(t.apps.installedN(okCount));
    installOpen.value = false;
    await load();
  } finally {
    clearInterval(elapsedTimer);
    installing.value = false;
  }
}

const rowBusy = ref<string | null>(null);

/** 获取显示名（PageSpec 4.4「获取显示名」）：进行中该行转圈；成功后名称列就地替换；失败按三种文案提示，列表不变 */
async function fetchLabel(a: AppPackageInfo): Promise<void> {
  if (!serial.value) return;
  const r = await apps.fetchLabel(a.package);
  if (!r.ok) void message.error(errorText(r.error));
}

async function doStart(a: AppPackageInfo): Promise<void> {
  if (!serial.value) return;
  rowBusy.value = a.package;
  try {
    const r = await startApp(serial.value, a.package);
    // 成功提示用显示名（PageSpec 4.4 v1.8）；核心成功时 message 恒为入口组件名，不直接展示
    if (r.ok) return void message.success(t.apps.started(apps.nameOf(a.package)));
    if (r.error.code === 'APP_START_NO_LAUNCHER') {
      promptComponent(a);
      return;
    }
    void message.error(errorText(r.error));
  } finally {
    rowBusy.value = null;
  }
}

const compOpen = ref(false);
const compTarget = ref<AppPackageInfo | null>(null);
const componentInput = ref('');
const compBusy = ref(false);

function promptComponent(a: AppPackageInfo): void {
  compTarget.value = a;
  componentInput.value = '';
  compOpen.value = true;
}

async function doStartWithComponent(): Promise<void> {
  if (!serial.value || !compTarget.value) return;
  const component = componentInput.value.trim();
  if (!component) return;
  compBusy.value = true;
  try {
    const r = await startApp(serial.value, compTarget.value.package, component);
    if (r.ok) {
      void message.success(t.apps.started(apps.nameOf(compTarget.value.package)));
      compOpen.value = false;
    } else void message.error(errorText(r.error));
  } finally {
    compBusy.value = false;
  }
}

async function doStop(a: AppPackageInfo): Promise<void> {
  if (!serial.value) return;
  rowBusy.value = a.package;
  try {
    const r = await stopApp(serial.value, a.package);
    if (r.ok) void message.success(t.apps.stopped);
    else void message.error(errorText(r.error));
  } finally {
    rowBusy.value = null;
  }
}

async function doUninstall(a: AppPackageInfo): Promise<void> {
  if (!serial.value) return;
  rowBusy.value = a.package;
  try {
    const r = await uninstallApp(serial.value, a.package);
    if (r.ok) {
      void message.success(t.apps.uninstalled);
      items.value = items.value.filter((x) => x.package !== a.package);
    } else void message.error(errorText(r.error));
  } finally {
    rowBusy.value = null;
  }
}
</script>

<template>
  <div class="workbench" data-testid="apps-view">
    <DeviceGate :device="device" />
    <header class="page-header">
      <h2 class="page-title">{{ t.apps.title }}</h2>
      <div class="toolbar">
        <a-radio-group v-model:value="scope" :disabled="!ready" size="small" data-testid="apps-scope">
          <a-radio-button value="third_party">{{ t.apps.scopeThird }}</a-radio-button>
          <a-radio-button value="all">{{ t.apps.scopeAll }}</a-radio-button>
        </a-radio-group>
        <a-input v-model:value="keyword" :placeholder="t.apps.search" allow-clear style="width: 240px" :disabled="!ready" data-testid="apps-keyword" />
        <a-button :loading="loading" :disabled="!ready" @click="load()">{{ t.apps.refresh }}</a-button>
        <a-button type="primary" :disabled="!ready" data-testid="apps-install" @click="chooseApks">{{ t.apps.install }}</a-button>
      </div>
    </header>

    <a-alert v-if="listError" type="error" show-icon :message="listError" />
    <a-alert v-if="partial" type="warning" show-icon data-testid="apps-partial">
      <template #message>
        <span>{{ t.apps.partial }}</span>
        <a-button type="link" size="small" @click="load()">{{ t.apps.refresh }}</a-button>
      </template>
    </a-alert>

    <EmptyState v-if="!loading && filtered.length === 0" :title="items.length === 0 ? t.apps.empty : t.apps.emptyFiltered" />
    <section v-else class="card card--flush apps__list">
      <div class="apps__head">
        <span>{{ t.apps.name }}</span>
        <span>{{ t.apps.package }}</span>
        <span>{{ t.apps.version }}</span>
        <span>{{ t.apps.system }}</span>
        <span>{{ t.apps.enabled }}</span>
        <span />
      </div>
      <div class="apps__scroll">
        <VirtualList :items="filtered" :item-height="36" height="100%" :key-of="(a: AppPackageInfo) => a.package" data-testid="apps-list">
          <template #default="{ item }">
            <div class="apps__row" :data-pkg="item.package">
              <!-- 应用名（文本态按钮）：默认包名，点按取显示名并替换；title 恒为包名（PageSpec 4.4 区块 A） -->
              <button
                type="button"
                class="ellipsis apps__name"
                data-testid="app-name-cell"
                :title="item.package"
                :disabled="!ready"
                @click="fetchLabel(item)"
              >
                <a-spin v-if="apps.isLoading(item.package)" size="small" data-testid="app-name-loading" />
                <span v-else>{{ apps.nameOf(item.package) }}</span>
              </button>
              <span class="mono ellipsis" :title="item.package">{{ item.package }}</span>
              <span class="ellipsis">{{ item.versionName || t.common.none }}<span v-if="item.versionCode !== null" class="secondary"> ({{ item.versionCode }})</span></span>
              <span><a-tag v-if="item.system">{{ t.apps.systemTag }}</a-tag></span>
              <!-- 「已启用」是绝大多数应用的常态：安静的次要色文字，只有被停用的才出琥珀标签 -->
              <span class="apps__state">
                <a-tag v-if="!item.enabled" color="warning">{{ t.apps.disabled }}</a-tag>
                <span v-else class="secondary">{{ t.apps.enabled }}</span>
              </span>
              <span class="row-actions">
                <a-button type="link" size="small" class="is-accent" :loading="rowBusy === item.package" :disabled="!ready" @click="doStart(item)">{{ t.apps.start }}</a-button>
                <a-button type="link" size="small" :disabled="!ready" @click="doStop(item)">{{ t.apps.stop }}</a-button>
                <a-popconfirm v-if="!item.system" :title="t.apps.uninstallConfirm(apps.nameOf(item.package))" :ok-text="t.common.ok" :cancel-text="t.common.cancel" @confirm="doUninstall(item)">
                  <a-button type="link" size="small" danger :disabled="!ready">{{ t.apps.uninstall }}</a-button>
                </a-popconfirm>
              </span>
            </div>
          </template>
        </VirtualList>
      </div>
    </section>

    <a-modal :open="compOpen" :title="t.apps.noLauncherTitle" :confirm-loading="compBusy" :ok-text="t.apps.start" :cancel-text="t.common.cancel" @ok="doStartWithComponent" @cancel="compOpen = false">
      <p class="prose modal-note">{{ t.apps.noLauncher }}</p>
      <a-input v-model:value="componentInput" class="mono" placeholder="com.example.app/.MainActivity" data-testid="component-input" />
    </a-modal>

    <a-modal :open="installOpen" :title="t.apps.installTitle" :confirm-loading="installing" :ok-text="t.apps.install" :cancel-text="t.common.cancel" :closable="!installing" :mask-closable="!installing" @ok="doInstall" @cancel="installOpen = false">
      <ul class="apk-list">
        <li v-for="p in apkPaths" :key="p" class="mono ellipsis">
          {{ baseName(p) }}
          <span v-if="installing && installCurrent === baseName(p)" class="secondary"> {{ t.apps.installing(baseName(p), installElapsed) }}</span>
        </li>
      </ul>
      <a-checkbox v-model:checked="replace" :disabled="installing" class="replace">{{ t.apps.replace }}</a-checkbox>
    </a-modal>
  </div>
</template>

<style scoped>
.apps__list {
  flex: 1;
  min-height: 0;
}
.apps__head,
.apps__row {
  display: grid;
  grid-template-columns: minmax(120px, 1.3fr) minmax(160px, 2fr) minmax(96px, 1fr) 60px 76px 176px;
  gap: 10px;
  align-items: center;
  padding: 0 12px 0 16px;
}
.apps__head {
  flex: none;
  height: 36px;
  border-bottom: 1px solid var(--adb-border);
  color: var(--adb-text-secondary);
  font-size: var(--adb-fs-xs);
  font-weight: 600;
}
.apps__scroll {
  flex: 1;
  min-height: 0;
}
.apps__row {
  height: 36px;
  border-bottom: 1px solid var(--adb-border);
}
.apps__row:hover {
  background: var(--adb-bg-elevated);
}
/* 应用名列是文本态按钮（PageSpec 4.4）：默认包名同正文色，悬停转强调色示意可点 */
.apps__name {
  appearance: none;
  margin: 0;
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  text-align: left;
  color: var(--adb-text);
  cursor: pointer;
}
.apps__name:not(:disabled):hover {
  color: var(--adb-primary);
}
.apps__name:disabled {
  cursor: default;
}
.apps__row .ant-tag {
  margin: 0;
}
.apk-list {
  margin: 0 0 12px;
  padding-left: 18px;
  line-height: 1.8;
}
.replace {
  margin-top: 4px;
}
.modal-note {
  margin-bottom: 10px;
  font-size: var(--adb-fs-sm);
  color: var(--adb-text);
}
</style>
