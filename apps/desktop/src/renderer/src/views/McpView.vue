<script setup lang="ts">
// MCP 接入（PageSpec 4.9）：固定三行（zcode / cursor / codex）注册状态 + 一键注册（确认框列出将写入的文件与条目）+ 导出片段
// 注册结果就地展示并可留存：备份路径要能事后找回，所以不用会消失、又会盖住工具栏的右上角通知。
// 版式：一句说明（prose）+ 结果横幅 + 一张撑满宽度的表卡。
import { computed, onMounted, ref } from 'vue';
import { message } from 'ant-design-vue';
import type { AiTool, McpExport, McpRegistration, McpRegisterResultItem } from '../../../shared/types';
import { exportMcpFragment, getMcpStatus, registerMcp } from '@/api/mcp';
import { copyToClipboard, saveTextFile } from '@/api/host';
import { aiTool, aiToolOrder, registrationStatus } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import DictTag from '@/components/DictTag.vue';

interface Outcome {
  type: 'success' | 'warning' | 'error';
  title: string;
  lines: string[];
}

const rows = ref<McpRegistration[]>([]);
const loading = ref(false);
const selected = ref<AiTool[]>([]);
const confirmOpen = ref(false);
const registering = ref(false);
const writing = ref<AiTool | null>(null);
const outcome = ref<Outcome | null>(null);

const ordered = computed(() => aiToolOrder.map((tool) => rows.value.find((r) => r.tool === tool)).filter((r): r is McpRegistration => r !== undefined));
const canRegister = computed(() => selected.value.length > 0 && !registering.value);
const selectedRows = computed(() => ordered.value.filter((r) => selected.value.includes(r.tool)));

// 5 列：勾选并入「工具」列；配置路径与条目上下两行放进同一列，拿走其余宽度。表格固定布局 + 最小宽度 800，窄窗口下横向滚动而不是把列挤碎
const columns = [
  { title: t.mcp.tool, key: 'tool', width: 120 },
  { title: t.mcp.status, key: 'status', width: 170 },
  { title: t.mcp.configFile, key: 'config' },
  { title: t.mcp.lastRegistered, key: 'last', width: 170 },
  { key: 'actions', width: 148 },
];

const toolLabel = (tool: AiTool): string => aiTool.find((a) => a.code === tool)?.label ?? tool;

async function load(): Promise<void> {
  loading.value = true;
  try {
    const r = await getMcpStatus();
    if (r.ok) {
      rows.value = r.data;
      selected.value = selected.value.filter((s) => r.data.some((x) => x.tool === s && x.status !== 'registered'));
    }
  } finally {
    loading.value = false;
  }
}
onMounted(load);

function toggle(tool: AiTool, checked: boolean): void {
  selected.value = checked ? [...selected.value.filter((x) => x !== tool), tool] : selected.value.filter((x) => x !== tool);
}

function openConfirm(): void {
  if (selected.value.length === 0) return void message.warning(t.mcp.selectAtLeastOne);
  confirmOpen.value = true;
}

async function doRegister(): Promise<void> {
  registering.value = true;
  const tools = [...selected.value];
  try {
    const r = await registerMcp(tools);
    if (!r.ok) {
      outcome.value = { type: 'error', title: t.mcp.confirmTitle, lines: [errorText(r.error)] };
      confirmOpen.value = false;
      return;
    }
    report(r.data);
    confirmOpen.value = false;
    selected.value = [];
    await load();
  } finally {
    registering.value = false;
    writing.value = null;
  }
}

/** 把注册结果写进页内结果条：成功的列出备份路径，未完成的逐条说明原因 */
function report(items: McpRegisterResultItem[]): void {
  const okItems = items.filter((i) => i.status === 'registered');
  const problems: string[] = [];
  for (const i of items) {
    if (i.status === 'missing') problems.push(t.mcp.missingAfterRegister(i.configPath));
    if (i.status === 'failed' && i.error) problems.push(`${toolLabel(i.tool)}：${errorText(i.error)}`);
  }
  const backups = okItems.filter((i) => i.backupPath).map((i) => t.mcp.backupAt(i.backupPath as string));
  if (problems.length === 0) {
    void message.success(t.mcp.registeredN(okItems.length), 3);
    outcome.value = { type: 'success', title: t.mcp.registeredN(okItems.length), lines: backups };
    return;
  }
  outcome.value = {
    type: okItems.length > 0 ? 'warning' : 'error',
    title: okItems.length > 0 ? t.mcp.partialN(okItems.length, problems.length) : t.mcp.allFailed,
    lines: [...problems, ...backups],
  };
}

async function registerOne(tool: AiTool): Promise<void> {
  writing.value = tool;
  try {
    const r = await registerMcp([tool]);
    if (r.ok) {
      report(r.data);
      await load();
    } else outcome.value = { type: 'error', title: toolLabel(tool), lines: [errorText(r.error)] };
  } finally {
    writing.value = null;
  }
}

// 导出片段
const exportOpen = ref(false);
const exportData = ref<McpExport | null>(null);
const exportWarning = ref<string | null>(null);
const exportLoading = ref(false);

async function openExport(tool: AiTool): Promise<void> {
  exportLoading.value = true;
  exportOpen.value = true;
  try {
    const r = await exportMcpFragment(tool);
    if (r.ok) {
      exportData.value = r.data;
      exportWarning.value = r.warning ? (r.warning.code === 'MCP_NODE_NOT_FOUND' ? t.mcp.nodePlaceholderHint : r.warning.message) : null;
    } else {
      exportData.value = null;
      exportWarning.value = errorText(r.error);
    }
  } finally {
    exportLoading.value = false;
  }
}

async function copyFragment(): Promise<void> {
  if (!exportData.value) return;
  const r = await copyToClipboard(exportData.value.fragment);
  if (r.ok) void message.success(t.common.copied);
  else void message.error(errorText(r.error));
}

async function saveFragment(): Promise<void> {
  if (!exportData.value) return;
  const ext = exportData.value.format === 'toml' ? 'toml' : 'json';
  const r = await saveTextFile(`adbdeck-mcp.${ext}`, exportData.value.fragment);
  if (!r.ok) void message.error(errorText(r.error));
  else if (!r.data.canceled) void message.success(t.console.savedTo(r.data.path));
}

const entryText = (command: string | null, args: string[] | null): string => (command ? `${command} ${(args ?? []).join(' ')}` : t.common.none);
const formatTimeShort = (iso: string | null): string => (iso ? iso.replace('T', ' ').slice(0, 19) : t.common.none);
</script>

<template>
  <div class="page" data-testid="mcp-view">
    <header class="page-header">
      <h2 class="page-title">{{ t.mcp.title }}</h2>
      <div class="toolbar">
        <a-button :loading="loading" @click="load">{{ t.mcp.redetect }}</a-button>
        <a-button type="primary" :disabled="!canRegister" data-testid="mcp-register-selected" @click="openConfirm">{{ t.mcp.registerSelected }}</a-button>
      </div>
    </header>
    <p class="prose">{{ t.mcp.intro }}</p>
    <a-alert v-if="outcome" :type="outcome.type" show-icon closable :message="outcome.title" data-testid="mcp-outcome" @close="outcome = null">
      <template #description>
        <div v-for="line in outcome.lines" :key="line" class="mono outcome__line">{{ line }}</div>
      </template>
    </a-alert>

    <section class="card card--flush mcp-card">
      <!-- 窄窗口下整表横向滚动，而不是把列挤碎；固定布局下列宽由表格决定而不是内容，长路径才能可靠地省略 -->
      <div class="mcp-table-wrap">
        <a-table :data-source="ordered" :columns="columns" :pagination="false" row-key="tool" size="middle" :loading="loading" table-layout="fixed" class="mcp-table" data-testid="mcp-table">
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'tool'">
              <div class="tool-cell">
                <a-checkbox :checked="selected.includes(record.tool)" :disabled="record.status === 'registered'" @change="(e: { target: { checked: boolean } }) => toggle(record.tool, e.target.checked)" />
                <span class="tool">{{ toolLabel(record.tool) }}</span>
              </div>
            </template>
            <template v-else-if="column.key === 'status'">
              <DictTag :dict="registrationStatus" :code="record.status" />
              <div v-if="record.status === 'stale'" class="secondary small">{{ t.mcp.staleHint }}</div>
              <div v-if="record.status === 'failed' && record.error" class="err-msg">{{ errorText(record.error) }}</div>
            </template>
            <template v-else-if="column.key === 'config'">
              <div v-if="record.exists" class="mono line" :title="record.configPath">{{ record.configPath }}</div>
              <div v-else class="line secondary">
                <span>{{ t.mcp.notDetected }}</span>
                <span class="mono" :title="record.configPath"> · {{ record.configPath }}</span>
              </div>
              <div v-if="record.command" class="mono line secondary" :title="entryText(record.command, record.args)">
                <span class="line-label">{{ t.mcp.entry }}</span>{{ entryText(record.command, record.args) }}
              </div>
              <div v-if="record.status === 'stale' || !record.command" class="mono line" :class="{ expected: record.status === 'stale' }" :title="entryText(record.expectedCommand, record.expectedArgs)">
                <span class="line-label">{{ t.mcp.expected }}</span>{{ entryText(record.expectedCommand, record.expectedArgs) }}
              </div>
            </template>
            <template v-else-if="column.key === 'last'">
              <div>{{ formatTimeShort(record.registeredAt) }}</div>
              <div v-if="record.backupPath" class="mono line secondary" :title="record.backupPath">{{ record.backupPath }}</div>
            </template>
            <template v-else-if="column.key === 'actions'">
              <div class="row-actions">
                <a-button type="link" size="small" class="is-accent" :loading="writing === record.tool" data-testid="mcp-register-one" @click="registerOne(record.tool)">{{ record.status === 'stale' ? t.mcp.update : t.mcp.registerOne }}</a-button>
                <a-button type="link" size="small" data-testid="mcp-export" @click="openExport(record.tool)">{{ t.mcp.exportFragment }}</a-button>
              </div>
            </template>
          </template>
        </a-table>
      </div>
    </section>

    <a-modal :open="confirmOpen" :title="t.mcp.confirmTitle" :confirm-loading="registering" :ok-text="t.mcp.registerSelected" :cancel-text="t.common.cancel" :mask-closable="!registering" :closable="!registering" @ok="doRegister" @cancel="confirmOpen = false">
      <p class="prose modal-note">{{ t.mcp.confirmBody }}</p>
      <ul class="confirm-list">
        <li v-for="r in selectedRows" :key="r.tool">
          <div class="mono">{{ r.configPath }}</div>
          <div class="mono secondary">{{ t.mcp.entry }}: {{ entryText(r.expectedCommand, r.expectedArgs) }}</div>
        </li>
      </ul>
    </a-modal>

    <a-modal :open="exportOpen" :title="t.mcp.exportTitle" :footer="null" :width="640" @cancel="exportOpen = false">
      <a-spin :spinning="exportLoading">
        <a-alert v-if="exportWarning" type="warning" show-icon :message="exportWarning" class="warn" />
        <pre v-if="exportData" class="mono well frag" data-testid="mcp-fragment">{{ exportData.fragment }}</pre>
        <div v-if="exportData" class="export-actions">
          <div class="toolbar toolbar--start export-entry">
            <span class="secondary">{{ t.mcp.entry }}</span>
            <span class="mono ellipsis">{{ exportData.entry.command }} {{ exportData.entry.args.join(' ') }}</span>
          </div>
          <div class="toolbar">
            <a-button data-testid="mcp-copy" @click="copyFragment">{{ t.mcp.copy }}</a-button>
            <a-button type="primary" @click="saveFragment">{{ t.mcp.saveAs }}</a-button>
          </div>
        </div>
      </a-spin>
    </a-modal>
  </div>
</template>

<style scoped>
.outcome__line {
  word-break: break-all;
  line-height: 1.7;
}
.mcp-table-wrap {
  overflow-x: auto;
}
.mcp-table :deep(table) {
  min-width: 800px;
}
.mcp-card :deep(.ant-table-tbody > tr > td),
.mcp-card :deep(.ant-table-thead > tr > th) {
  padding-left: 16px;
  padding-right: 16px;
}
.tool-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}
.tool {
  font-weight: 600;
}
.small {
  font-size: var(--adb-fs-xs);
}
.line {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.7;
}
.line-label {
  font-family: var(--adb-sans);
  font-size: var(--adb-fs-xs);
  color: var(--adb-text-secondary);
  margin-right: 8px;
}
.expected {
  color: var(--adb-primary);
}
.confirm-list {
  margin: 0;
  padding-left: 18px;
  line-height: 1.7;
}
.confirm-list li {
  margin-bottom: 8px;
  word-break: break-all;
}
.modal-note {
  margin-bottom: 10px;
  font-size: var(--adb-fs-sm);
  color: var(--adb-text);
}
.warn {
  margin-bottom: 12px;
}
.frag {
  margin: 0;
  padding: 12px;
  max-height: 320px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.6;
}
.export-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
}
.export-entry {
  flex: 1;
  min-width: 0;
}
</style>
