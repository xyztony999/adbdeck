<script setup lang="ts">
// 日志过滤栏（PageSpec 4.7 区块 A）：最低级别 / 标签（tag 或 tag:level）/ 进程 / 关键字；变更由父组件防抖 300 ms 后下发
import type { LogcatFilters, LogLevel } from '../../../shared/types';
import { logLevel } from '@/constants/dict';
import { t } from '@/locales/zh-CN';

const props = defineProps<{ filters: LogcatFilters; disabled?: boolean }>();
const emit = defineEmits<{ change: [filters: LogcatFilters] }>();

const update = (patch: Partial<LogcatFilters>) => emit('change', { ...props.filters, ...patch });
const levelOptions = logLevel.map((l) => ({ value: l.code, label: `${l.code} · ${l.label}` }));

function onTags(value: unknown): void {
  update({ tags: Array.isArray(value) ? (value as string[]) : undefined });
}
</script>

<template>
  <div class="filter" data-testid="logcat-filter-bar">
    <a-select
      :value="filters.levelMin"
      :options="levelOptions"
      :placeholder="t.logs.levelMin"
      class="filter__level"
      :disabled="disabled"
      data-testid="filter-level"
      @change="(v: unknown) => update({ levelMin: v as LogLevel | undefined })"
    />
    <a-select
      :value="filters.tags ?? []"
      mode="tags"
      :token-separators="[',', ' ']"
      :placeholder="t.logs.tagsPlaceholder"
      class="filter__tags"
      :disabled="disabled"
      data-testid="filter-tags"
      @change="onTags"
    />
    <a-input-number
      :value="filters.pid"
      :min="1"
      :precision="0"
      :placeholder="t.logs.pid"
      :title="t.logs.pidHint"
      class="filter__pid"
      :disabled="disabled"
      data-testid="filter-pid"
      @change="(v: unknown) => update({ pid: typeof v === 'number' ? v : undefined })"
    />
    <a-input
      :value="filters.keyword"
      :placeholder="t.logs.keyword"
      allow-clear
      class="filter__keyword"
      :disabled="disabled"
      data-testid="filter-keyword"
      @change="(e: Event) => update({ keyword: (e.target as HTMLInputElement).value || undefined })"
    />
  </div>
</template>

<style scoped>
.filter {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
.filter__level {
  width: 120px;
}
.filter__tags {
  min-width: 220px;
  flex: 1;
}
.filter__pid {
  width: 120px;
}
.filter__keyword {
  width: 200px;
}
</style>
