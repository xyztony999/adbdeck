<script setup lang="ts">
// 系统属性列表（PageSpec 4.2 区块 B）：带中文名的常见属性置顶（默认展开、可折叠），其余按 property_group 归组（默认折叠）。
// 中文名与分组由共享核心标注、随 ipc:devices.detail 原样到达（IPC-15），这里只负责置顶、分组折叠与关键字过滤。
// 展开状态是组件内状态，不持久化；关键字输入框与「全部展开 / 全部折叠」在设备详情页卡头，两个按钮经 expandAll / collapseAll 作用到这里。
// 切换设备（serial 变化）时回到默认状态：serial 只有设备详情页知道，由它以 :key="serial" 重建本组件完成；同一台设备重新读取不重建，展开状态保留。
import { computed, nextTick, ref, watch } from 'vue';
import { CaretDownOutlined, CaretRightOutlined } from '@ant-design/icons-vue';
import type { DeviceProperty, PropertyGroup } from '../../../shared/types';
import EmptyState from '@/components/EmptyState.vue';
import VirtualList from '@/components/VirtualList.vue';
import { propertyGroup } from '@/constants/dict';
import { t } from '@/locales/zh-CN';

const props = defineProps<{
  properties: DeviceProperty[];
  /** 关键字：同时匹配中文名、键名、值（包含匹配、不分大小写）；空白 = 不过滤 */
  keyword: string;
}>();

// 行高与滚动容器高度（PageSpec 4.2「虚拟滚动」：标题行与属性行同高）
const ROW_HEIGHT = 28;
const LIST_HEIGHT = '320px';

/** 常见属性区的标识；分组区的标识是 property_group 的 code */
const COMMON = 'common';
type SectionId = typeof COMMON | PropertyGroup;

/** 区 = 一条标题行 + 它下面的属性行 */
interface Section {
  id: SectionId;
  title: string;
  props: DeviceProperty[];
}

/** 拍平后交给虚拟列表的行 */
type Row = { kind: 'head'; key: string; section: Section; open: boolean } | { kind: 'prop'; key: string; prop: DeviceProperty };

const GROUP_CODES = new Set<string>(propertyGroup.map((g) => g.code));
/** 分组码不在字典里（核心与桌面端版本不同步时）归入「其他」：属性不因为认不出分组而从界面上消失 */
const groupOf = (p: DeviceProperty): PropertyGroup => (GROUP_CODES.has(p.group) ? p.group : 'other');

/** 分组区内按键名升序 */
const byKey = (a: DeviceProperty, b: DeviceProperty): number => a.key.localeCompare(b.key);

/** 全部的区（未过滤）：常见属性区按传入顺序（核心已按清单排好，界面不再排序），其后按字典顺序列出有属性的分组 */
const sections = computed<Section[]>(() => {
  const common: DeviceProperty[] = [];
  const grouped = new Map<PropertyGroup, DeviceProperty[]>();
  for (const p of props.properties) {
    if (p.label) common.push(p);
    else {
      const g = groupOf(p);
      const bucket = grouped.get(g);
      if (bucket) bucket.push(p);
      else grouped.set(g, [p]);
    }
  }
  const list: Section[] = [];
  if (common.length > 0) list.push({ id: COMMON, title: t.detail.commonProps, props: common });
  for (const g of propertyGroup) {
    const items = grouped.get(g.code);
    if (items?.length) list.push({ id: g.code, title: g.label, props: items.sort(byKey) });
  }
  return list;
});

/** 过滤词：去掉首尾空白并转小写；空串 = 不过滤 */
const needle = computed(() => props.keyword.trim().toLowerCase());
const filtering = computed(() => needle.value !== '');

const matches = (p: DeviceProperty): boolean =>
  (p.label ?? '').toLowerCase().includes(needle.value) || p.key.toLowerCase().includes(needle.value) || p.value.toLowerCase().includes(needle.value);

/** 过滤时只留匹配项，没有匹配项的区整个隐藏 */
const shownSections = computed<Section[]>(() => {
  if (!filtering.value) return sections.value;
  return sections.value
    .map((s) => ({ ...s, props: s.props.filter(matches) }))
    .filter((s) => s.props.length > 0);
});

/** 展开的区；默认只有常见属性区展开（UI-16）。组件实例重建（换设备）即回到这里，组件自身不盯 properties 的内容去猜是不是换了设备 */
const defaultOpen = (): Set<SectionId> => new Set<SectionId>([COMMON]);
const openIds = ref<Set<SectionId>>(defaultOpen());
/** 过滤中有匹配项的区一律展开，不受展开状态影响 */
const isOpen = (id: SectionId): boolean => filtering.value || openIds.value.has(id);

function toggle(id: SectionId): void {
  if (filtering.value) return;
  const next = new Set(openIds.value);
  if (!next.delete(id)) next.add(id);
  openIds.value = next;
}
/** 全部展开 / 全部折叠（含常见属性区）；过滤中不可用 */
function expandAll(): void {
  if (filtering.value) return;
  openIds.value = new Set(sections.value.map((s) => s.id));
}
function collapseAll(): void {
  if (filtering.value) return;
  openIds.value = new Set();
}
defineExpose({ expandAll, collapseAll });

const rows = computed<Row[]>(() => {
  const out: Row[] = [];
  for (const s of shownSections.value) {
    const open = isOpen(s.id);
    out.push({ kind: 'head', key: `head:${s.id}`, section: s, open });
    if (open) s.props.forEach((prop, i) => out.push({ kind: 'prop', key: `prop:${s.id}:${i}`, prop }));
  }
  return out;
});
const rowKey = (row: Row): string => row.key;

const list = ref<{ scrollToTop: () => void } | null>(null);
const scrollToTop = async (): Promise<void> => {
  await nextTick();
  list.value?.scrollToTop();
};
// 过滤结果通常比原列表短，停在原滚动位置会落到结果的中段：关键字变化后回到顶部
watch(needle, () => void scrollToTop());
</script>

<template>
  <div class="sprops" :style="{ height: LIST_HEIGHT }">
    <EmptyState v-if="props.properties.length === 0" class="sprops__empty" :title="t.detail.noProps" data-testid="props-empty" />
    <EmptyState v-else-if="rows.length === 0" class="sprops__empty" :title="t.detail.noMatchedProps" data-testid="props-empty" />
    <VirtualList v-else ref="list" :items="rows" :item-height="ROW_HEIGHT" height="100%" :key-of="rowKey" data-testid="props-list">
      <template #default="{ item }">
        <!-- 标题行：箭头 + 文字 + 条数；过滤中一律展开，标题不可点 -->
        <button v-if="item.kind === 'head'" type="button" class="sprops-head" :disabled="filtering" :aria-expanded="item.open" :data-group="item.section.id" data-testid="prop-head" @click="toggle(item.section.id)">
          <CaretDownOutlined v-if="item.open" class="sprops-head__arrow" />
          <CaretRightOutlined v-else class="sprops-head__arrow" />
          <span>{{ item.section.title }} <span class="sprops-head__count">{{ item.section.props.length }}</span></span>
        </button>
        <!-- 属性行：中文名是主文字，键名紧跟其后（次要色），值等宽、可选中复制；没有中文名的行键名即主文字 -->
        <div v-else class="sprops-row" :class="{ 'sprops-row--labeled': !!item.prop.label }" :data-key="item.prop.key" data-testid="prop-row">
          <span class="sprops-row__name" :title="item.prop.label ? `${item.prop.label} ${item.prop.key}` : item.prop.key">
            <span v-if="item.prop.label" class="sprops-row__label ellipsis">{{ item.prop.label }}</span>
            <span class="sprops-row__key mono ellipsis">{{ item.prop.key }}</span>
          </span>
          <span class="sprops-row__val mono ellipsis" :title="item.prop.value">{{ item.prop.value }}</span>
        </div>
      </template>
    </VirtualList>
  </div>
</template>

<style scoped>
/* 标题行：与属性行同高（28px，含下缘细线）；悬停提亮，过滤中不可点 */
.sprops-head {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 28px;
  padding: 0 12px;
  border: none;
  border-bottom: 1px solid var(--adb-bg-container);
  background: transparent;
  color: var(--adb-text);
  font: inherit;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.sprops-head:not(:disabled):hover {
  background: var(--adb-bg-container);
}
.sprops-head:disabled {
  cursor: default;
}
.sprops-head__arrow {
  flex: none;
  font-size: var(--adb-fs-xs);
  color: var(--adb-text-tertiary);
}
.sprops-head__count {
  margin-left: 6px;
  font-size: var(--adb-fs-xs);
  font-weight: 400;
  color: var(--adb-text-tertiary);
}

/* 属性行：名称列（中文名 + 键名）定宽，值列（可能是指纹这样的长串）拿走其余宽度；
   键与值都是普通文本、可选中复制，放不下的尾部省略、悬停看全文（title） */
.sprops-row {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(240px, min(48%, 600px)) minmax(0, 1fr);
  gap: 12px;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border-bottom: 1px solid var(--adb-bg-container);
}
.sprops-row:hover {
  background: var(--adb-bg-container);
}
.sprops-row__name {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
  white-space: nowrap;
}
.sprops-row__label {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--adb-text);
}
/* 名称列放不下时先收缩键名（收缩权重远大于中文名），键名缩没之后才截中文名 */
.sprops-row__key {
  flex: 0 999 auto;
  min-width: 0;
  color: var(--adb-text);
}
.sprops-row--labeled .sprops-row__key {
  color: var(--adb-text-secondary);
}
.sprops-row__val {
  min-width: 0;
  color: var(--adb-text);
}

/* 空态撑满滚动容器的高度，文案居中 */
.sprops__empty {
  height: 100%;
}
</style>
