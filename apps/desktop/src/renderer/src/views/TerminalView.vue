<script setup lang="ts">
// 终端（PageSpec 4.6）：输出区（虚拟滚动）+ 输入区（命令 / 超时 / 运行 / 取消）+ 历史面板（本设备、会话内 200 条、可折叠）
import { computed, nextTick, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import { cancelShell, runShell } from '@/api/shell';
import DeviceGate from '@/components/DeviceGate.vue';
import EmptyState from '@/components/EmptyState.vue';
import TerminalOutput from '@/components/TerminalOutput.vue';
import VirtualList from '@/components/VirtualList.vue';
import { commandStatus } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useTerminalStore, type StreamEntry } from '@/stores/terminal';
import { formatDuration, formatTime } from '@/utils/format';
import DictTag from '@/components/DictTag.vue';

const devices = useDevicesStore();
const terminal = useTerminalStore();
const serial = computed(() => devices.current?.serial ?? '');
const device = computed(() => devices.current);
const ready = computed(() => devices.currentReady);

const command = ref('');
const timeoutSec = ref<number | undefined>(30);
const showHistory = ref(true);
const historyNavIndex = ref(-1);
const inputRef = ref<{ focus: () => void } | null>(null);

terminal.ensureSubscribed();

const entries = computed<StreamEntry[]>(() => {
  const bucket = terminal.streams[serial.value] ?? {};
  return Object.values(bucket).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
});
const runningIds = computed(() => entries.value.filter((e) => e.status === 'running').map((e) => e.commandId));
const runningCount = computed(() => runningIds.value.length);
const history = computed(() => terminal.historyOf(serial.value));
const canRun = computed(() => ready.value && command.value.trim().length > 0 && runningCount.value < 4 && !devices.loading);

const MAX_COMMAND = 4096;

async function run(cmd: string): Promise<void> {
  const c = cmd.trim();
  if (!c) return;
  if (c.length > MAX_COMMAND) return void message.error(errorText({ code: 'CMD_ARG_TOO_LONG', message: '' }));
  if (runningCount.value >= 4) return void message.error(errorText({ code: 'CMD_QUEUE_FULL', message: '' }));
  if (timeoutSec.value === undefined || timeoutSec.value < 1 || timeoutSec.value > 600) {
    return void message.error(errorText({ code: 'CMD_ARG_TIMEOUT_RANGE', message: '' }));
  }
  command.value = '';
  historyNavIndex.value = -1;
  await nextTick();
  inputRef.value?.focus();
  const r = await runShell(serial.value, c, Math.round((timeoutSec.value ?? 30) * 1000));
  if (!r.ok) void message.error(errorText(r.error));
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const list = history.value;
    if (list.length === 0) return;
    e.preventDefault();
    const delta = e.key === 'ArrowUp' ? 1 : -1;
    const next = Math.min(list.length, Math.max(-1, historyNavIndex.value + delta));
    historyNavIndex.value = next;
    command.value = next === -1 ? '' : (list[next]?.command ?? '');
  }
}

async function cancelAll(): Promise<void> {
  for (const id of runningIds.value) {
    const r = await cancelShell(id);
    if (!r.ok) void message.error(errorText(r.error));
  }
}

function clearHistory(): void {
  terminal.clearHistory(serial.value);
}

onMounted(() => inputRef.value?.focus());
</script>

<template>
  <div class="page term-page" data-testid="terminal-view">
    <DeviceGate :device="device" />
    <header class="page-header">
      <h2 class="page-title">{{ t.terminal.title }}</h2>
      <div class="toolbar">
        <a-tag v-if="runningCount > 0" color="processing">{{ t.terminal.runningCount(runningCount) }}</a-tag>
        <a-button v-if="runningCount > 0" size="small" @click="cancelAll">{{ t.terminal.cancel }}</a-button>
      </div>
    </header>

    <div v-if="device" class="term-page__body">
      <section class="term-page__main">
        <div class="term-page__output">
          <TerminalOutput :entries="entries" />
        </div>
        <div class="term-page__input">
          <a-input ref="inputRef" v-model:value="command" :placeholder="t.terminal.placeholder" :maxlength="MAX_COMMAND" :disabled="!ready" class="cmd" data-testid="terminal-input" @press-enter="run(command)" @keydown="onKeydown" />
          <span class="secondary">{{ t.terminal.timeout }}</span>
          <a-input-number v-model:value="timeoutSec" :min="1" :max="600" :precision="0" :disabled="!ready" class="timeout" data-testid="terminal-timeout" />
          <a-button type="primary" :disabled="!canRun" data-testid="terminal-run" @click="run(command)">{{ t.terminal.run }}</a-button>
        </div>
      </section>

      <aside class="term-page__side" :class="{ 'term-page__side--collapsed': !showHistory }">
        <div class="term-page__side-head">
          <span>{{ t.terminal.history }}</span>
          <a-space size="small">
            <a-popconfirm :title="t.terminal.clearConfirm" :disabled="history.length === 0" @confirm="clearHistory"><a-button type="link" size="small" :disabled="history.length === 0" data-testid="terminal-clear">{{ t.terminal.clear }}</a-button></a-popconfirm>
            <a-button type="link" size="small" @click="showHistory = !showHistory">{{ showHistory ? t.terminal.hideHistory : t.terminal.showHistory }}</a-button>
          </a-space>
        </div>
        <div v-if="showHistory" class="term-page__history">
          <EmptyState v-if="history.length === 0" :title="t.terminal.empty" />
          <VirtualList v-else :items="history" :item-height="40" height="100%" :key-of="(r) => r.id" data-testid="terminal-history">
            <template #default="{ item }">
              <div class="hrow" :data-id="item.id">
                <div class="hrow__cmd mono ellipsis" :title="item.command" @click="command = item.command">{{ item.command.length > 80 ? `${item.command.slice(0, 80)}…` : item.command }}</div>
                <div class="hrow__meta">
                  <DictTag :dict="commandStatus" :code="item.status" />
                  <span class="mono secondary">{{ formatDuration(item.durationMs) }}</span>
                  <span class="mono secondary">{{ formatTime(item.startedAt) }}</span>
                  <a-button type="link" size="small" @click="run(item.command)">{{ t.terminal.rerun }}</a-button>
                </div>
              </div>
            </template>
          </VirtualList>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.term-page {
  display: flex;
  flex-direction: column;
}
.term-page__body {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 12px;
}
.term-page__main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.term-page__output {
  flex: 1;
  min-height: 0;
}
.term-page__input {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 10px;
}
.cmd {
  flex: 1;
}
.timeout {
  width: 90px;
}
.term-page__side {
  width: 360px;
  flex: 0 0 360px;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--adb-border);
  padding-left: 12px;
  min-height: 0;
}
.term-page__side--collapsed {
  width: auto;
}
.term-page__side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
}
.term-page__history {
  flex: 1;
  min-height: 0;
}
.hrow {
  height: 40px;
  border-bottom: 1px solid var(--adb-border);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
}
.hrow__cmd {
  cursor: pointer;
}
.hrow__cmd:hover {
  color: var(--adb-primary);
}
.hrow__meta {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
