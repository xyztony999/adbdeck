<script setup lang="ts">
// 活动流水（PageSpec 4.8）：Tab 流水 / 截图墙；仅由 event.activity 驱动；流水 Tab 客户端过滤（来源 / 类型 / 设备 / 时间范围）；
// 点击 command 行打开详情抽屉（本机取终端 store 的完整输出，MCP 取 payload 预览）；点击截图打开大图查看器。
import { computed, onMounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import type { ActivityBroadcast, ActivityType, CommandPayload, CommandStatus, ScreenshotPayload } from '../../../shared/types';
import { saveScreenshot } from '@/api/screen';
import { appAction, activityType, connectionAction, inputType, transferDirection, commandStatus, activitySource } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useActivityStore, type ShotItem } from '@/stores/activity';
import { useDevicesStore } from '@/stores/devices';
import { useTerminalStore } from '@/stores/terminal';
import { formatBytes, formatDuration, formatTime, suggestedShotName } from '@/utils/format';
import EmptyState from '@/components/EmptyState.vue';
import ImageViewer from '@/components/ImageViewer.vue';
import ScreenshotWall from '@/components/ScreenshotWall.vue';
import VirtualList from '@/components/VirtualList.vue';
import DictTag from '@/components/DictTag.vue';

const activity = useActivityStore();
const devices = useDevicesStore();
const terminal = useTerminalStore();

const tab = ref<'stream' | 'wall'>('stream');
const source = ref<'all' | 'client' | 'mcp'>('all');
const type = ref<ActivityType | 'all'>('all');
const deviceFilter = ref<string>('all');
const range = ref<[string, string] | undefined>(undefined);
const drawer = ref<ActivityBroadcast<'command'> | null>(null);
const viewer = ref<ShotItem | null>(null);
const saving = ref(false);

onMounted(() => activity.markRead());
watch(tab, () => {
  if (tab.value === 'stream') activity.markRead();
});
watch(
  () => activity.unread,
  () => {
    if (tab.value === 'stream') activity.markRead();
  },
);

const filtered = computed(() => {
  const [from, to] = range.value ?? [undefined, undefined];
  const fromMs = from ? new Date(from).getTime() : null;
  const toMs = to ? new Date(to).getTime() + 999 : null;
  return activity.events.filter((e) => {
    if (source.value !== 'all' && e.source !== source.value) return false;
    if (type.value !== 'all' && e.type !== type.value) return false;
    if (deviceFilter.value !== 'all' && e.serial !== deviceFilter.value) return false;
    if (fromMs !== null && new Date(e.at).getTime() < fromMs) return false;
    if (toMs !== null && new Date(e.at).getTime() > toMs) return false;
    return true;
  });
});

const deviceName = (serial: string | null): string => (serial ? devices.displayName(devices.bySerial(serial)) || serial : t.common.none);

function summaryOf(e: ActivityBroadcast): string {
  const p = e.payload as unknown as Record<string, unknown>;
  switch (e.type) {
    case 'command': {
      const cmd = String(p.command ?? '');
      const status = String(p.status ?? '');
      return `${cmd.length > 256 ? `${cmd.slice(0, 256)}…` : cmd} · ${status} · ${t.terminal.exit(typeof p.exitCode === 'number' ? p.exitCode : null)} · ${formatDuration(typeof p.durationMs === 'number' ? p.durationMs : null)}`;
    }
    case 'input': {
      const args = (p.args as Record<string, string | number> | undefined) ?? {};
      return `${inputType.find((i) => i.code === p.inputType)?.label ?? String(p.inputType)} ${Object.entries(args)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')}`;
    }
    case 'app':
      return `${appAction.find((a) => a.code === p.action)?.label ?? ''} ${String(p.package ?? '')} · ${p.ok ? t.common.succeeded : (p.message as string) || t.common.failed}`;
    case 'file':
      return `${transferDirection.find((d) => d.code === p.direction)?.label ?? ''} ${String(p.remote ?? '')} · ${formatBytes(typeof p.bytes === 'number' ? p.bytes : null)} · ${String(p.status ?? '')}`;
    case 'connection':
      return `${connectionAction.find((a) => a.code === p.action)?.label ?? ''} ${String(p.host ?? '')}:${String(p.port ?? '')} · ${p.ok ? t.common.succeeded : (p.message as string) || t.common.failed}`;
    default:
      return '';
  }
}

const shotOf = (e: ActivityBroadcast<'screenshot'>): ShotItem | null => activity.shots.find((s) => s.id === e.payload.screenshotId) ?? null;
/** 模板用的宽松访问器：按 type 收窄 */
const shotOfAny = (e: ActivityBroadcast): ShotItem | null => (e.type === 'screenshot' ? shotOf(e as ActivityBroadcast<'screenshot'>) : null);
const shotUrl = (e: ActivityBroadcast): string | null => shotOfAny(e)?.url ?? null;
const shotSummary = (e: ActivityBroadcast): string => {
  const p = e.type === 'screenshot' ? (e.payload as ScreenshotPayload) : null;
  return p ? t.activity.shotSummary(p.width, p.height, p.tookMs) : '';
};
const commandStatusCode = (e: ActivityBroadcast): CommandStatus | null => (e.type === 'command' ? (e.payload as CommandPayload).status : null);
const typeColor = (code: string): string => activityType.find((a) => a.code === code)?.color ?? 'default';
const sourceColor = (code: string): string => activitySource.find((s) => s.code === code)?.color ?? 'default';
const sourceLabel = (code: string): string => activitySource.find((s) => s.code === code)?.label ?? code;
const typeLabel = (code: string): string => activityType.find((a) => a.code === code)?.label ?? code;

function openRow(e: ActivityBroadcast): void {
  if (e.type === 'command') drawer.value = e as ActivityBroadcast<'command'>;
  else if (e.type === 'screenshot') {
    const s = shotOfAny(e);
    if (s) viewer.value = s;
  }
}

const drawerOutput = computed(() => {
  const d = drawer.value;
  if (!d) return null;
  const p = d.payload;
  const local = d.serial ? terminal.streamOfRecord(d.serial, p.commandId) : null;
  if (local?.record) return { stdout: local.record.stdout, stderr: local.record.stderr, full: true };
  return { stdout: p.stdoutPreview ?? '', stderr: p.stderrPreview ?? '', full: false };
});

async function saveViewer(shot: ShotItem): Promise<void> {
  if (!shot.png) return;
  saving.value = true;
  try {
    const r = await saveScreenshot(shot.png, suggestedShotName(shot.event.serial ?? 'device', new Date(shot.event.at)));
    if (!r.ok) void message.error(errorText(r.error));
    else if (!r.data.canceled) void message.success(t.console.savedTo(r.data.path));
  } finally {
    saving.value = false;
  }
}

function removeViewer(shot: ShotItem): void {
  activity.removeShot(shot.id);
  viewer.value = null;
}

function clearStream(): void {
  activity.clearEvents();
}

const deviceOptions = computed(() => [{ value: 'all', label: t.activity.allDevices }, ...devices.devices.map((d) => ({ value: d.serial, label: devices.displayName(d) }))]);
</script>

<template>
  <div class="page act" data-testid="activity-view">
    <header class="page-header">
      <h2 class="page-title">{{ t.activity.title }}</h2>
      <a-radio-group v-model:value="tab" type="button" data-testid="activity-tabs">
        <a-radio-button value="stream">{{ t.activity.stream }}</a-radio-button>
        <a-radio-button value="wall">{{ t.activity.wall }}</a-radio-button>
      </a-radio-group>
    </header>

    <template v-if="tab === 'stream'">
      <div class="toolbar act__filters">
        <span class="secondary">{{ t.activity.source }}</span>
        <a-select v-model:value="source" class="w" data-testid="activity-source">
          <a-select-option value="all">{{ t.activity.allSources }}</a-select-option>
          <a-select-option value="client">{{ sourceLabel('client') }}</a-select-option>
          <a-select-option value="mcp">{{ sourceLabel('mcp') }}</a-select-option>
        </a-select>
        <span class="secondary">{{ t.activity.type }}</span>
        <a-select v-model:value="type" class="w">
          <a-select-option value="all">{{ t.activity.allTypes }}</a-select-option>
          <a-select-option v-for="a in activityType" :key="a.code" :value="a.code">{{ a.label }}</a-select-option>
        </a-select>
        <span class="secondary">{{ t.activity.device }}</span>
        <a-select v-model:value="deviceFilter" class="w" :options="deviceOptions" />
        <a-range-picker v-model:value="range" show-time value-format="YYYY-MM-DD HH:mm:ss" :placeholder="[t.activity.timeRange, t.activity.timeRange]" />
        <a-button :disabled="activity.events.length === 0" data-testid="activity-clear" @click="clearStream">{{ t.activity.clear }}</a-button>
      </div>

      <EmptyState v-if="activity.events.length === 0" :title="t.activity.empty" />
      <EmptyState v-else-if="filtered.length === 0" :title="t.logs.emptyFiltered" />
      <div v-else class="act__list">
        <VirtualList :items="filtered" :item-height="36" height="100%" :key-of="(e) => e.id" data-testid="activity-list">
          <template #default="{ item }">
            <div class="arow" :data-type="item.type" @click="openRow(item)">
              <span class="mono secondary arow__time">{{ formatTime(item.at) }}</span>
              <a-tag :color="typeColor(item.type)" class="tag">{{ typeLabel(item.type) }}</a-tag>
              <a-tag :color="sourceColor(item.source)" class="tag">{{ sourceLabel(item.source) }}</a-tag>
              <span class="ellipsis arow__dev">{{ deviceName(item.serial) }}</span>
              <template v-if="item.type === 'screenshot'">
                <img v-if="shotUrl(item)" :src="shotUrl(item) ?? ''" alt="" class="arow__thumb" />
                <span class="ellipsis">{{ shotSummary(item) }}</span>
              </template>
              <span v-else class="ellipsis arow__summary" :title="summaryOf(item)">{{ summaryOf(item) }}</span>
              <DictTag v-if="item.type === 'command'" :dict="commandStatus" :code="commandStatusCode(item)" class="arow__status" />
            </div>
          </template>
        </VirtualList>
      </div>
    </template>

    <ScreenshotWall v-else :shots="activity.shots" @open="viewer = $event" />

    <a-drawer :open="drawer !== null" :title="t.activity.commandDetail" width="640" @close="drawer = null">
      <template v-if="drawer">
        <p class="mono">{{ drawer.payload.command }}</p>
        <p class="secondary">
          {{ deviceName(drawer.serial) }} · {{ sourceLabel(drawer.source) }} · {{ formatTime(drawer.at) }} · {{ t.terminal.exit(drawer.payload.exitCode) }} · {{ formatDuration(drawer.payload.durationMs) }}
        </p>
        <p v-if="drawerOutput && !drawerOutput.full" class="secondary">{{ t.activity.previewOnly }}</p>
        <h4 class="mono-head">{{ t.activity.stdout }}</h4>
        <pre class="mono out">{{ drawerOutput?.stdout || t.activity.noOutput }}</pre>
        <h4 class="mono-head">{{ t.activity.stderr }}</h4>
        <pre class="mono out err">{{ drawerOutput?.stderr || t.activity.noOutput }}</pre>
      </template>
    </a-drawer>

    <ImageViewer :shot="viewer" :saving="saving" @close="viewer = null" @save="saveViewer" @remove="removeViewer" />
  </div>
</template>

<style scoped>
.act {
  display: flex;
  flex-direction: column;
}
.act__filters {
  margin-bottom: 10px;
}
.w {
  width: 140px;
}
.act__list {
  flex: 1;
  min-height: 0;
}
.arow {
  display: grid;
  grid-template-columns: 100px 70px 90px 120px 44px 1fr 80px;
  gap: 8px;
  align-items: center;
  height: 36px;
  padding: 0 8px;
  border-bottom: 1px solid var(--adb-border);
  cursor: pointer;
}
.arow:hover {
  background: var(--adb-bg-hover);
}
.arow__thumb {
  height: 28px;
  object-fit: contain;
}
.tag {
  margin: 0;
  line-height: 20px;
}
.out {
  white-space: pre-wrap;
  word-break: break-all;
  background: var(--adb-bg-deep);
  padding: 8px;
  max-height: 260px;
  overflow: auto;
  border: 1px solid var(--adb-border);
}
.out.err {
  color: var(--adb-error);
}
.mono-head {
  margin: 12px 0 4px;
}
</style>
