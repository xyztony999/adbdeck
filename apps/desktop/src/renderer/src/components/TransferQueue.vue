<script setup lang="ts">
// 传输队列（PageSpec 4.5 区块 B）：方向 / 本地 ⇄ 设备 / 已传输 / 状态 / 用时；v1 无取消通道（UI-8）
// 版式：侧栏窄卡里的紧凑行（方向 + 文件名 + 字节 / 两端路径 / 进度 + 状态 + 用时）——
// 五列表格在 380px 的卡里放不下，长路径会把状态列整个挤出卡片；完整路径放 title。
// 卡宽 ≥ 560px（窄窗口下折到列表下方）时改为一条一行。
import { computed } from 'vue';
import { transferDirection, transferStatus } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useTransfersStore } from '@/stores/transfers';
import { formatBytes, formatDuration } from '@/utils/format';
import DictTag from '@/components/DictTag.vue';

const store = useTransfersStore();

/** 拆出目录与末段名；Windows 与设备端的路径分隔符都认 */
function splitPath(p: string): { dir: string; name: string } {
  const parts = p.split(/[\\/]/).filter(Boolean);
  const name = parts.pop() ?? p;
  return { dir: parts.length > 0 ? parts.join('/') : '/', name };
}

// 每条传输：文件名取「来源」一端（推送 = 本地文件，拉取 = 设备文件），目标一端是目录，只显示目录
const rows = computed(() =>
  store.transfers.map((x) => {
    const local = splitPath(x.local);
    const remote = splitPath(x.remote);
    return {
      ...x,
      name: x.direction === 'push' ? local.name : remote.name,
      source: x.direction === 'push' ? x.local : x.remote,
      paths: x.direction === 'push' ? `${local.dir} ⇄ ${x.remote}` : `${x.local} ⇄ ${remote.dir}`,
    };
  }),
);
</script>

<template>
  <section class="card card--flush queue" data-testid="transfer-queue">
    <div class="card__head">
      <h3 class="card__title">{{ t.files.queue }}</h3>
    </div>
    <p v-if="rows.length === 0" class="secondary queue__empty">{{ t.files.queueEmpty }}</p>
    <ul v-else class="queue__list">
      <li v-for="x in rows" :key="x.id" class="qrow" :data-status="x.status">
        <div class="qrow__top">
          <DictTag :dict="transferDirection" :code="x.direction" />
          <span class="ellipsis qrow__name" :title="x.source">{{ x.name }}</span>
          <span class="mono secondary">{{ formatBytes(x.bytes) }}</span>
        </div>
        <div class="mono secondary ellipsis qrow__paths" :title="`${x.local} ⇄ ${x.remote}`">{{ x.paths }}</div>
        <div class="qrow__meta">
          <span class="queue__bar" :class="`queue__bar--${x.status}`" />
          <DictTag :dict="transferStatus" :code="x.status" />
          <span class="mono secondary">{{ formatDuration(x.durationMs) }}</span>
        </div>
        <p v-if="x.status === 'failed' && x.message" class="err-msg qrow__msg">{{ errorText({ code: 'FIL_PULL_FAILED', message: x.message }) }}</p>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.queue__empty {
  margin: 0;
  padding: 4px 16px 14px;
}
.queue__list {
  margin: 0;
  padding: 0 16px 6px;
  list-style: none;
}
.qrow {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 0;
  border-top: 1px solid var(--adb-border);
}
.qrow__top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.qrow__name {
  flex: 1;
  min-width: 0;
  color: var(--adb-text);
}
.qrow__meta {
  display: flex;
  align-items: center;
  gap: 8px;
}
/* 进度条：v1 没有进度事件——完成 = 满格绿，失败 = 满格红，进行中 = 流动的蓝色段（不画满格冒充进度） */
.queue__bar {
  flex: 1;
  height: 3px;
  border-radius: 2px;
  background: var(--adb-bg-hover);
}
.queue__bar--succeeded {
  background: var(--adb-success);
}
.queue__bar--failed {
  background: var(--adb-error);
}
.queue__bar--running {
  background: linear-gradient(90deg, var(--adb-bg-hover) 0%, var(--adb-bg-hover) 42%, var(--adb-info) 50%, var(--adb-info) 58%, var(--adb-bg-hover) 66%, var(--adb-bg-hover) 100%);
  background-size: 200% 100%;
  animation: queue-flow 1.6s linear infinite;
}
@keyframes queue-flow {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: -100% 0;
  }
}
.qrow__msg {
  margin: 0;
}
/* 宽态（窄窗口下折到列表下方、整行宽）：一条传输排成一行，省出高度给文件列表 */
.queue {
  container-type: inline-size;
}
@container (min-width: 560px) {
  .qrow {
    display: grid;
    /* 按 1024 宽窗口下折行后的卡宽（约 706px）排预算：路径列至少 190px，否则会被文件名列挤没 */
    grid-template-columns: max-content minmax(120px, 150px) minmax(190px, 1fr) 70px 190px;
    gap: 4px 11px;
    align-items: center;
    padding: 7px 0;
  }
  .qrow__top {
    display: contents;
  }
  .qrow__top .ant-tag {
    grid-column: 1;
  }
  .qrow__name {
    grid-column: 2;
  }
  .qrow__top > .mono {
    grid-column: 4;
    justify-self: end;
  }
  .qrow__paths {
    grid-column: 3;
  }
  .qrow__meta {
    grid-column: 5;
  }
  .qrow__msg {
    grid-column: 3 / -1;
  }
}
</style>
