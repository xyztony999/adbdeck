<script setup lang="ts">
// 截图与触控（PageSpec 4.3）：本机截图（screen.capture 响应）与 MCP 来源截图（event.activity 驱动）共用一条更新链路；
// 画布点按 / 拖拽 → input.tap / swipe；F5 截图；自动刷新开关。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import type { ActivitySource, Screenshot } from '../../../shared/types';
import { captureScreen, saveScreenshot } from '@/api/screen';
import { inputKey, inputText, swipe, tap } from '@/api/input';
import DeviceGate from '@/components/DeviceGate.vue';
import InputPanel from '@/components/InputPanel.vue';
import ScreenshotCanvas from '@/components/ScreenshotCanvas.vue';
import { activitySource } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useActivityStore, type ShotItem } from '@/stores/activity';
import { useDevicesStore } from '@/stores/devices';
import { clampSwipeDuration, formatDuration, formatTime, suggestedShotName, toBlobUrl } from '@/utils/format';

const devices = useDevicesStore();
const activity = useActivityStore();

const serial = computed(() => devices.current?.serial ?? null);
const device = computed(() => devices.current);
const ready = computed(() => devices.currentReady);

interface CurrentShot {
  id: string;
  url: string;
  png: Uint8Array | null;
  width: number;
  height: number;
  tookMs: number;
  takenAt: string;
  source: ActivitySource;
  serial: string;
}

const shot = ref<CurrentShot | null>(null);
const capturing = ref(false);
const saving = ref(false);
const autoRefresh = ref(true);
const mark = ref<{ x: number; y: number } | null>(null);

function setFromLocal(s: Screenshot): void {
  shot.value = { id: s.id, url: toBlobUrl(s.png, shot.value?.url) ?? '', png: s.png, width: s.width, height: s.height, tookMs: s.tookMs, takenAt: s.takenAt, source: s.source, serial: s.serial };
}

function setFromShotItem(item: ShotItem): void {
  shot.value = { id: item.id, url: item.url ?? '', png: item.png, width: item.event.payload.width, height: item.event.payload.height, tookMs: item.event.payload.tookMs, takenAt: item.event.at, source: item.event.source, serial: item.event.serial ?? '' };
}

// MCP 来源截图接管：当前设备的最新截图变化且不是当前画面 → 切换；非当前设备只在侧栏打圆点（store 已处理）
watch(
  () => (serial.value ? activity.lastScreenshotBySerial[serial.value] : null),
  (item) => {
    if (!item || item.id === shot.value?.id || !item.url) return;
    setFromShotItem(item);
    if (serial.value) activity.clearDot(serial.value);
  },
);

async function capture(): Promise<void> {
  if (!serial.value || !ready.value || capturing.value) return;
  capturing.value = true;
  try {
    const r = await captureScreen(serial.value);
    if (!r.ok) {
      void message.error(errorText(r.error));
      return;
    }
    activity.attachLocalScreenshot(r.data);
    setFromLocal(r.data);
  } finally {
    capturing.value = false;
  }
}

async function save(): Promise<void> {
  if (!shot.value?.png) return;
  saving.value = true;
  try {
    const r = await saveScreenshot(shot.value.png, suggestedShotName(serial.value ?? 'device'));
    if (!r.ok) void message.error(errorText(r.error));
    else if (!r.data.canceled) void message.success(t.console.savedTo(r.data.path));
  } finally {
    saving.value = false;
  }
}

const showMark = (args: Record<string, string | number>) => {
  const x = Number(args.x);
  const y = Number(args.y);
  if (Number.isFinite(x) && Number.isFinite(y)) mark.value = { x, y };
};

async function afterInput(): Promise<void> {
  if (autoRefresh.value) await capture();
}

async function onTap(p: { x: number; y: number }): Promise<void> {
  if (!serial.value) return;
  const r = await tap(serial.value, p.x, p.y);
  if (!r.ok) return void message.error(errorText(r.error));
  showMark(r.data.args);
  await afterInput();
}

async function onSwipe(from: { x: number; y: number }, to: { x: number; y: number }, durationMs: number): Promise<void> {
  if (!serial.value) return;
  const r = await swipe({ serial: serial.value, fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, durationMs: clampSwipeDuration(durationMs) });
  if (!r.ok) return void message.error(errorText(r.error));
  await afterInput();
}

async function onText(text: string): Promise<void> {
  if (!serial.value) return;
  const r = await inputText(serial.value, text);
  if (!r.ok) return void message.error(errorText(r.error));
  await afterInput();
}

async function onKey(key: string): Promise<void> {
  if (!serial.value) return;
  const r = await inputKey(serial.value, key);
  if (!r.ok) return void message.error(errorText(r.error));
  await afterInput();
}

const onKeydown = (e: KeyboardEvent): void => {
  if (e.key === 'F5') {
    e.preventDefault();
    void capture();
  }
};

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
  if (ready.value) {
    const existing = serial.value ? activity.lastScreenshotBySerial[serial.value] : null;
    if (existing?.url) setFromShotItem(existing);
    else void capture();
  }
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));

watch(serial, () => {
  shot.value = null;
  if (ready.value) void capture();
});

function onOutOfRange(): void {
  if (shot.value) void message.warning(t.console.outOfRange(shot.value.width, shot.value.height));
}

const sourceLabel = computed(() => activitySource.find((s) => s.code === shot.value?.source)?.label ?? '');
const sourceColor = computed(() => activitySource.find((s) => s.code === shot.value?.source)?.color ?? 'default');
</script>

<template>
  <div class="page console" data-testid="console-view">
    <DeviceGate :device="device" />
    <header class="page-header">
      <h2 class="page-title">{{ t.console.title }}</h2>
      <div class="toolbar">
        <a-button type="primary" :loading="capturing" :disabled="!ready" data-testid="console-capture" @click="capture">{{ shot ? t.console.refresh : t.console.capture }}</a-button>
        <a-button :loading="saving" :disabled="!shot?.png" @click="save">{{ t.console.save }}</a-button>
        <a-switch v-model:checked="autoRefresh" :disabled="!ready" data-testid="console-auto-refresh" />
        <span class="secondary">{{ t.console.autoRefresh }}</span>
      </div>
    </header>

    <div v-if="device" class="console__body">
      <section class="console__canvas">
        <div v-if="!shot" class="console__empty secondary">{{ t.console.empty }}</div>
        <ScreenshotCanvas
          v-else
          :url="shot.url"
          :width="shot.width"
          :height="shot.height"
          :capturing="capturing"
          :disabled="!ready"
          :mark="mark"
          data-testid="console-canvas"
          @tap="onTap"
          @swipe="onSwipe"
          @out-of-range="onOutOfRange"
        />
        <div v-if="shot" class="console__meta" data-testid="console-meta">
          <a-tag :color="sourceColor">{{ sourceLabel }}</a-tag>
          <span class="mono">{{ shot.width }} × {{ shot.height }}</span>
          <span class="mono">{{ formatDuration(shot.tookMs) }}</span>
          <span class="mono secondary">{{ formatTime(shot.takenAt) }}</span>
          <span v-if="shot.source === 'mcp'" class="mcp-hint">{{ t.console.mcpBanner }}</span>
        </div>
      </section>
      <aside class="console__side">
        <a-card size="small" :title="t.console.text">
          <InputPanel :disabled="!ready" @submit-text="onText" @submit-key="onKey" />
        </a-card>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.console {
  display: flex;
  flex-direction: column;
}
.console__body {
  flex: 1;
  display: flex;
  gap: 16px;
  min-height: 0;
}
.console__canvas {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 420px;
}
.console__empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--adb-bg-deep);
  border: 1px solid var(--adb-border);
  border-radius: 4px;
}
.console__meta {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-top: 8px;
  flex-wrap: wrap;
}
.mcp-hint {
  color: var(--adb-purple-soft);
}
.console__side {
  width: 360px;
  flex: 0 0 360px;
}
</style>
