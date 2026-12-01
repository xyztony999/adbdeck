<script setup lang="ts">
// 状态标签：由字典（枚举池）取 label 与 AntD 预设色（PageSpec 第 3 章颜色映射）
import { computed } from 'vue';
import { colorOf, labelOf, type ColorDictItem } from '@/constants/dict';
import { t } from '@/locales/zh-CN';

const props = defineProps<{
  dict: ColorDictItem[];
  code: string | null | undefined;
  fallback?: string;
}>();

const label = computed(() => labelOf(props.dict, props.code, props.fallback ?? t.common.none));
const color = computed(() => colorOf(props.dict, props.code));
const bold = computed(() => props.dict.find((d) => d.code === props.code)?.bold === true);
</script>

<template>
  <a-tag :color="color" class="dict-tag" :class="{ 'dict-tag--bold': bold }">{{ label }}</a-tag>
</template>

<style scoped>
.dict-tag {
  margin-inline-end: 0;
  line-height: 20px;
}
.dict-tag--bold {
  font-weight: 700;
}
</style>
