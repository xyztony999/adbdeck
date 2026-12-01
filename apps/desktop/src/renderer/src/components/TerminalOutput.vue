<script setup lang="ts">
// 终端输出区（PageSpec 4.6 区块 A）：命令回显 / 输出行（stdout 默认色、stderr 错误色）/ 尾行（状态、退出码、耗时、截断）；等宽字体，虚拟滚动
import { computed, nextTick, ref, watch } from 'vue';
import { commandStatus } from '@/constants/dict';
import { labelOf } from '@/constants/dict';
import { t } from '@/locales/zh-CN';
import type { StreamEntry } from '@/stores/terminal';
import { formatDuration } from '@/utils/format';
import VirtualList from '@/components/VirtualList.vue';

const props = defineProps<{ entries: StreamEntry[] }>();

type Line = { key: string; kind: 'echo' | 'stdout' | 'stderr' | 'tail'; text: string };

const MAX_LINES_PER_STREAM = 2000;

function tailOf(e: StreamEntry): string {
  const r = e.record;
  if (!r) return e.status === 'running' ? t.terminal.running : '';
  const parts: string[] = [];
  if (r.status === 'timeout') parts.push(t.terminal.timeoutNote(Math.round((r.durationMs / 1000) * 10) / 10));
  else if (r.status === 'cancelled') parts.push(t.terminal.cancelled);
  else parts.push(t.terminal.exit(r.exitCode));
  parts.push(formatDuration(r.durationMs));
  parts.push(labelOf(commandStatus, r.status));
  if (r.truncated) parts.push(t.terminal.truncated);
  return parts.join(' · ');
}

function linesOf(e: StreamEntry): Line[] {
  const out: Line[] = [{ key: `${e.commandId}:echo`, kind: 'echo', text: `$ ${e.command}` }];
  const push = (kind: 'stdout' | 'stderr', text: string) => {
    const arr = text.split('\n');
    const n = Math.min(arr.length, MAX_LINES_PER_STREAM);
    for (let i = arr.length - n; i < arr.length; i += 1) out.push({ key: `${e.commandId}:${kind}:${i}`, kind, text: arr[i] });
  };
  push('stdout', e.stdout);
  push('stderr', e.stderr);
  const tail = tailOf(e);
  if (tail) out.push({ key: `${e.commandId}:tail`, kind: 'tail', text: tail });
  return out;
}

const lines = computed<Line[]>(() => props.entries.flatMap(linesOf));
const ROW = 20;
const vlist = ref<{ scrollToBottom: () => void; scrollToTop: () => void } | null>(null);

watch(
  () => lines.value.length,
  async () => {
    await nextTick();
    vlist.value?.scrollToBottom();
  },
);
</script>

<template>
  <div class="term" data-testid="terminal-output">
    <p v-if="entries.length === 0" class="secondary empty">{{ t.terminal.empty }}</p>
    <VirtualList v-else ref="vlist" :items="lines" :item-height="ROW" height="100%" :key-of="(l: Line, i: number) => `${i}:${l.key}`">
      <template #default="{ item }">
        <div class="term__line mono" :class="`term__line--${item.kind}`" :data-kind="item.kind">{{ item.text }}</div>
      </template>
    </VirtualList>
  </div>
</template>

<style scoped>
.term {
  height: 100%;
  min-height: 0;
  background: var(--adb-bg-deep);
  border: 1px solid var(--adb-border);
  border-radius: 4px;
  padding: 8px 0;
}
.empty {
  padding: 8px 12px;
  margin: 0;
}
.term__line {
  padding: 0 12px;
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 20px;
}
.term__line--echo {
  color: var(--adb-primary);
  font-weight: 600;
  margin-top: 4px;
}
.term__line--stderr {
  color: var(--adb-error);
}
.term__line--tail {
  color: var(--adb-text-secondary);
  border-bottom: 1px dashed var(--adb-border);
  margin-bottom: 4px;
}
</style>
