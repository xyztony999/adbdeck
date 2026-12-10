<script setup lang="ts">
// 日志（PageSpec 4.7）：进入页面且 state=device 时自动开始；离开 / 切换设备 / 设备离开 device 时自动停止；
// 过滤栏变更防抖 300 ms 后 updateFilters；虚拟列表渲染缓冲尾部；自动滚动。
// 工作台页面：日志行铺满一张井面（熄屏衬底），不出现整页滚动条。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import type { LogcatFilters } from '../../../shared/types';
import DeviceGate from '@/components/DeviceGate.vue';
import LogcatFilterBar from '@/components/LogcatFilterBar.vue';
import VirtualList from '@/components/VirtualList.vue';
import { logLevel } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useLogcatStore } from '@/stores/logcat';
import { formatClock } from '@/utils/format';

const devices = useDevicesStore();
const logs = useLogcatStore();
const serial = computed(() => devices.current?.serial ?? null);
const device = computed(() => devices.current);
const ready = computed(() => devices.currentReady);

const running = computed(() => logs.session !== null && (logs.session.endedAt === null || logs.session.endedAt === undefined));
const ROW = 22;
const vlist = ref<{ scrollToBottom: () => void; scrollToTop: () => void } | null>(null);
const autoScroll = ref(true);

// 自动滚动：有新行且开关开时滚到底部；用户向上滚动自动关闭，滚到底部恢复
watch(
  () => logs.lines.length,
  async () => {
    await nextTick();
    if (autoScroll.value) vlist.value?.scrollToBottom();
  },
);

const statusText = computed(() => {
  if (!logs.session) return '';
  if (running.value) return t.logs.statusRunning(logs.received, logs.dropped);
  const reason = logs.session.endReason;
  if (reason === 'device_lost') return t.logs.deviceLost;
  return t.logs.ended;
});

async function start(): Promise<void> {
  if (!serial.value || !ready.value) return;
  const r = await logs.start(serial.value);
  if (!r.ok) void message.error(errorText(r.error));
}

async function stop(): Promise<void> {
  await logs.stop();
}

onMounted(() => {
  logs.subscribe();
  void start();
});
onBeforeUnmount(() => {
  void stop();
  logs.unsubscribe();
});

watch(
  () => [serial.value, devices.current?.state] as const,
  ([s, state], old) => {
    if (!old) return;
    if (logs.session && s !== old[0]) void stop();
    if (s && state === 'device' && s !== old[0]) void start();
    if (state && state !== 'device' && logs.session && running.value) void stop();
  },
);

let debounce: ReturnType<typeof setTimeout> | undefined;
function onFilterChange(f: LogcatFilters): void {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    void logs.applyFilters(f).then((r) => {
      if (r && !r.ok) void message.error(errorText(r.error));
    });
  }, 300);
}

function onClear(): void {
  logs.clearScreen();
}

const levelColor = (code: string): string => logLevel.find((l) => l.code === code)?.color ?? 'default';
</script>

<template>
  <div class="workbench" data-testid="logs-view">
    <DeviceGate :device="device" />
    <header class="page-header">
      <div class="page-heading">
        <h2 class="page-title">{{ t.logs.title }}</h2>
        <!-- 会话状态跟在标题旁：一行实时计数，不单独占一行 -->
        <div class="logs__status secondary" data-testid="logs-status">
          <span>{{ statusText }}</span>
          <span v-if="logs.session" class="mono ellipsis">{{ logs.session.serial }} · {{ logs.session.id }}</span>
        </div>
      </div>
      <div class="toolbar">
        <a-button @click="onClear">{{ t.logs.clear }}</a-button>
        <label class="switch-field">
          <a-switch v-model:checked="autoScroll" data-testid="logs-auto-scroll" />
          <span>{{ t.logs.autoScroll }}</span>
        </label>
        <a-button v-if="!running" type="primary" :loading="logs.starting" :disabled="!ready" data-testid="logs-start" @click="start">{{ t.logs.start }}</a-button>
        <a-button v-else danger :disabled="!ready" data-testid="logs-stop" @click="stop">{{ t.logs.stop }}</a-button>
      </div>
    </header>

    <!-- 过滤栏独占一行：日志的筛选是主操作，不该和页面按钮挤在一起折行 -->
    <div class="toolbar toolbar--start logs__bar">
      <LogcatFilterBar :filters="logs.filters" :disabled="!ready" @change="onFilterChange" />
    </div>

    <div class="well logs__body">
      <p v-if="logs.lines.length === 0" class="secondary logs__empty">{{ logs.received === 0 ? t.logs.waiting : t.logs.emptyFiltered }}</p>
      <VirtualList
        v-else
        ref="vlist"
        :items="logs.lines"
        :item-height="ROW"
        height="100%"
        :key-of="(l, i) => i"
        data-testid="logs-list"
        @reach-bottom="autoScroll = true"
        @scroll-up="autoScroll = false"
      >
        <template #default="{ item }">
          <div class="lrow mono">
            <span class="lrow__time">{{ formatClock(item.time) }}</span>
            <span class="lrow__pid">{{ item.pid }}</span>
            <a-tag :color="levelColor(item.level)" class="lrow__level" :class="{ 'lrow__level--bold': item.level === 'F' }">{{ item.level }}</a-tag>
            <span class="lrow__tag ellipsis" :title="item.tag">{{ item.tag }}</span>
            <span class="lrow__msg" :title="item.message">{{ item.message }}</span>
          </div>
        </template>
      </VirtualList>
    </div>
  </div>
</template>

<style scoped>
.logs__status {
  display: flex;
  gap: 12px;
  min-width: 0;
  font-size: var(--adb-fs-xs);
  white-space: nowrap;
}
.logs__bar {
  flex: none;
}
/* 标签选择框吃掉过滤栏的剩余宽度（可容纳多个标签） */
.logs__bar :deep(.filter) {
  flex: 1;
}
.logs__body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.logs__empty {
  margin: 0;
  padding: 12px 14px;
}
.lrow {
  display: grid;
  grid-template-columns: 104px 64px 34px 200px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  height: 22px;
  padding: 0 12px;
  border-bottom: 1px solid var(--adb-bg-container);
}
.lrow:hover {
  background: var(--adb-bg-container);
}
.lrow__level {
  justify-self: start;
  min-width: 26px;
  text-align: center;
  line-height: 18px;
}
.lrow__level--bold {
  font-weight: 700;
}
/* 固定行高（22px）：消息一行一条，超长尾部省略号、悬停看全文（折行会压到下一行） */
.lrow__msg {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: pre;
}
</style>
