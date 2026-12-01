<script setup lang="ts">
// MCP 接入（PageSpec 4.9）：固定三行（zcode / cursor / codex）注册状态 + 一键注册（确认框列出将写入的文件与条目）+ 导出片段
import { computed, onMounted, ref } from 'vue';
import { message, notification } from 'ant-design-vue';
import type { AiTool, McpExport, McpRegistration, McpRegisterResultItem } from '../../../shared/types';
import { exportMcpFragment, getMcpStatus, registerMcp } from '@/api/mcp';
import { copyToClipboard, saveTextFile } from '@/api/host';
import { aiTool, aiToolOrder, registrationStatus } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import DictTag from '@/components/DictTag.vue';

const rows = ref<McpRegistration[]>([]);
const loading = ref(false);
const selected = ref<AiTool[]>([]);
const confirmOpen = ref(false);
const registering = ref(false);
const writing = ref<AiTool | null>(null);

const ordered = computed(() => aiToolOrder.map((tool) => rows.value.find((r) => r.tool === tool)).filter((r): r is McpRegistration => r !== undefined));
const canRegister = computed(() => selected.value.length > 0 && !registering.value);
const selectedRows = computed(() => ordered.value.filter((r) => selected.value.includes(r.tool)));

const columns = [
  { key: 'pick', width: 40 },
  { title: t.mcp.tool, key: 'tool', width: 90 },
  { title: t.mcp.status, key: 'status', width: 160 },
  { title: t.mcp.configFile, key: 'config' },
  { title: t.mcp.entry, key: 'entry' },
  { title: t.mcp.lastRegistered, key: 'last', width: 200 },
  { key: 'actions', width: 170 },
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
      void notification.error({ message: t.mcp.confirmTitle, description: errorText(r.error) });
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

function report(items: McpRegisterResultItem[]): void {
  const okCount = items.filter((i) => i.status === 'registered').length;
  if (okCount > 0) {
    const backups = items.filter((i) => i.status === 'registered' && i.backupPath).map((i) => t.mcp.backupAt(i.backupPath as string));
    void message.success(t.mcp.registeredN(okCount), 3);
    if (backups.length > 0) void notification.info({ message: t.mcp.lastRegistered, description: backups.join('\n') });
  }
  for (const i of items) {
    if (i.status === 'missing') void message.warning(t.mcp.missingAfterRegister(i.configPath));
    if (i.status === 'failed' && i.error) void notification.error({ message: toolLabel(i.tool), description: errorText(i.error) });
  }
}

async function registerOne(tool: AiTool): Promise<void> {
  writing.value = tool;
  try {
    const r = await registerMcp([tool]);
    if (r.ok) {
      report(r.data);
      await load();
    } else void notification.error({ message: t.mcp.confirmTitle, description: errorText(r.error) });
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
    <a-alert type="info" show-icon :message="t.mcp.intro" class="intro" />

    <a-table :data-source="ordered" :columns="columns" :pagination="false" row-key="tool" size="middle" :loading="loading" data-testid="mcp-table">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'pick'">
          <a-checkbox :checked="selected.includes(record.tool)" :disabled="record.status === 'registered'" @change="(e: { target: { checked: boolean } }) => toggle(record.tool, e.target.checked)" />
        </template>
        <template v-else-if="column.key === 'tool'"><span class="tool">{{ toolLabel(record.tool) }}</span></template>
        <template v-else-if="column.key === 'status'">
          <DictTag :dict="registrationStatus" :code="record.status" />
          <div v-if="record.status === 'stale'" class="secondary small">{{ t.mcp.staleHint }}</div>
          <div v-if="record.status === 'failed' && record.error" class="err small">{{ errorText(record.error) }}</div>
        </template>
        <template v-else-if="column.key === 'config'">
          <span v-if="record.exists" class="mono ellipsis path" :title="record.configPath">{{ record.configPath }}</span>
          <span v-else class="secondary">{{ t.mcp.notDetected }}<span class="mono"> · {{ record.configPath }}</span></span>
        </template>
        <template v-else-if="column.key === 'entry'">
          <div class="mono ellipsis" :title="entryText(record.command, record.args)">{{ entryText(record.command, record.args) }}</div>
          <div v-if="record.status === 'stale'" class="mono secondary small" :title="entryText(record.expectedCommand, record.expectedArgs)">→ {{ entryText(record.expectedCommand, record.expectedArgs) }}</div>
        </template>
        <template v-else-if="column.key === 'last'">
          <div>{{ formatTimeShort(record.registeredAt) }}</div>
          <div v-if="record.backupPath" class="mono ellipsis path secondary" :title="record.backupPath">{{ record.backupPath }}</div>
        </template>
        <template v-else-if="column.key === 'actions'">
          <a-space>
            <a-button type="link" size="small" :loading="writing === record.tool" data-testid="mcp-register-one" @click="registerOne(record.tool)">{{ record.status === 'stale' ? t.mcp.update : t.mcp.registerOne }}</a-button>
            <a-button type="link" size="small" data-testid="mcp-export" @click="openExport(record.tool)">{{ t.mcp.exportFragment }}</a-button>
          </a-space>
        </template>
      </template>
    </a-table>

    <a-modal :open="confirmOpen" :title="t.mcp.confirmTitle" :confirm-loading="registering" :ok-text="t.mcp.registerSelected" :cancel-text="t.common.cancel" :mask-closable="!registering" :closable="!registering" @ok="doRegister" @cancel="confirmOpen = false">
      <p class="secondary">{{ t.mcp.confirmBody }}</p>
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
        <pre v-if="exportData" class="mono frag" data-testid="mcp-fragment">{{ exportData.fragment }}</pre>
        <div v-if="exportData" class="export-actions">
          <a-space>
            <span class="secondary">{{ t.mcp.entry }}:</span>
            <span class="mono ellipsis">{{ exportData.entry.command }} {{ exportData.entry.args.join(' ') }}</span>
          </a-space>
          <a-space>
            <a-button data-testid="mcp-copy" @click="copyFragment">{{ t.mcp.copy }}</a-button>
            <a-button type="primary" @click="saveFragment">{{ t.mcp.saveAs }}</a-button>
          </a-space>
        </div>
      </a-spin>
    </a-modal>
  </div>
</template>

<style scoped>
.intro {
  margin-bottom: 12px;
}
.tool {
  font-weight: 600;
  text-transform: capitalize;
}
.small {
  font-size: 12px;
}
.err {
  color: var(--adb-error);
}
.path {
  max-width: 320px;
  display: inline-block;
  vertical-align: bottom;
}
.confirm-list {
  padding-left: 18px;
}
.confirm-list li {
  margin-bottom: 8px;
}
.warn {
  margin-bottom: 12px;
}
.frag {
  background: var(--adb-bg-deep);
  padding: 12px;
  border: 1px solid var(--adb-border);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 320px;
  overflow: auto;
}
.export-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
}
</style>
