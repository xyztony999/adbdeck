<script setup lang="ts">
// 设置（PageSpec 4.10）：调试环境 / 通用 / 同步通道 / 关于 四张卡片；进入时并行读取 settings / env / hub / app.info
import { computed, onMounted, ref } from 'vue';
import { message, Modal } from 'ant-design-vue';
import { setAdbPath } from '@/api/settings';
import { openFiles } from '@/api/host';
import logoUrl from '@/assets/logo.svg';
import { adbSource, locale, platform } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useEnvStore } from '@/stores/env';
import DictTag from '@/components/DictTag.vue';

const env = useEnvStore();
const detecting = ref(false);
const savingAdb = ref(false);
const savingPatch = ref(false);
const hubPortDraft = ref<number | undefined>(undefined);

onMounted(async () => {
  const [cfg] = await Promise.all([env.refreshConfig(), env.redetect()]);
  if (!cfg.ok) void message.error(errorText(cfg.error));
  else if (cfg.warning) void message.warning(errorText({ code: cfg.warning.code, message: '' }));
  hubPortDraft.value = env.config?.hubPort ?? undefined;
});

const envData = computed(() => env.env);
const sourceLabel = computed(() => envData.value?.source ?? null);

async function redetect(): Promise<void> {
  detecting.value = true;
  try {
    await env.redetect();
  } finally {
    detecting.value = false;
  }
}

async function chooseAdb(): Promise<void> {
  const r = await openFiles({ filters: [{ name: t.settings.adbFileFilter, extensions: ['exe'] }] });
  if (!r.ok || r.data.canceled || r.data.paths.length === 0) return;
  const path = r.data.paths[0];
  Modal.confirm({
    title: t.settings.changeAdbConfirm,
    okText: t.common.ok,
    cancelText: t.common.cancel,
    onOk: async () => {
      await applyAdbPath(path);
    },
  });
}

async function resetAdb(): Promise<void> {
  Modal.confirm({
    title: t.settings.autoDetect,
    content: t.settings.changeAdbConfirm,
    okText: t.common.ok,
    cancelText: t.common.cancel,
    onOk: async () => {
      await applyAdbPath(null);
    },
  });
}

async function applyAdbPath(path: string | null): Promise<void> {
  savingAdb.value = true;
  try {
    const r = await setAdbPath(path);
    if (!r.ok) return void message.error(errorText(r.error));
    env.env = r.data.env;
    await env.refreshConfig();
    void message.success(t.settings.adbUpdated);
  } finally {
    savingAdb.value = false;
  }
}

async function patch(p: Parameters<typeof env.patch>[0], successText = t.settings.saved): Promise<void> {
  savingPatch.value = true;
  try {
    const r = await env.patch(p);
    if (!r.ok) void message.error(errorText(r.error));
    else void message.success(successText);
  } finally {
    savingPatch.value = false;
  }
}

async function saveHubPort(): Promise<void> {
  const v = hubPortDraft.value;
  if (v !== undefined && (!Number.isInteger(v) || v < 1 || v > 65535)) return void message.error(errorText({ code: 'SYS_ARG_INVALID', message: '端口须为 1–65535 的整数', details: { message: '端口须为 1–65535 的整数' } }));
  await patch({ hubPort: v ?? null }, t.settings.savedNextStart);
}

const hubStatusText = computed(() => (env.hub?.status === 'listening' ? t.settings.hubListening : t.settings.hubStopped));
</script>

<template>
  <div class="page settings" data-testid="settings-view">
    <header class="page-header">
      <h2 class="page-title">{{ t.settings.title }}</h2>
    </header>

    <div class="grid">
      <a-card :title="t.settings.env" size="small" data-testid="settings-env">
        <a-descriptions :column="1" size="small">
          <a-descriptions-item :label="t.settings.adbPath">
            <span class="mono">{{ envData?.path || t.settings.notFound }}</span>
          </a-descriptions-item>
          <a-descriptions-item :label="t.settings.version">{{ envData?.version || t.common.none }}</a-descriptions-item>
          <a-descriptions-item :label="t.settings.source"><DictTag :dict="adbSource" :code="sourceLabel" /></a-descriptions-item>
          <a-descriptions-item v-if="envData && !envData.ok" :label="t.settings.error">
            <span class="err">{{ envData.error?.message }}</span>
          </a-descriptions-item>
        </a-descriptions>
        <a-space class="actions">
          <a-button :loading="detecting || savingAdb" @click="redetect">{{ t.settings.redetect }}</a-button>
          <a-button :loading="savingAdb" data-testid="settings-choose-adb" @click="chooseAdb">{{ t.settings.chooseAdb }}</a-button>
          <a-button :loading="savingAdb" :disabled="!env.config?.adbPath" @click="resetAdb">{{ t.settings.autoDetect }}</a-button>
        </a-space>
        <p class="hint secondary">{{ t.settings.detectOrderHint }}</p>
      </a-card>

      <a-card :title="t.settings.general" size="small" data-testid="settings-general">
        <a-form layout="vertical">
          <a-form-item :label="t.settings.language" extra="v1 预设简体中文，切换在后续版本提供">
            <a-select :value="env.config?.locale ?? 'zh-CN'" disabled :options="locale.map((l) => ({ value: l.code, label: l.label }))" />
          </a-form-item>
          <a-form-item :label="t.settings.rememberDevice">
            <a-switch :checked="env.config?.rememberLastDevice ?? true" :loading="savingPatch" data-testid="settings-remember" @change="(v: unknown) => patch({ rememberLastDevice: v === true })" />
          </a-form-item>
          <a-form-item :label="t.settings.hubPort" :extra="t.settings.hubPortPlaceholder">
            <a-input-number v-model:value="hubPortDraft" :min="1" :max="65535" :precision="0" class="port" data-testid="settings-hub-port" />
            <a-button :loading="savingPatch" class="port-save" @click="saveHubPort">{{ t.common.save }}</a-button>
          </a-form-item>
        </a-form>
      </a-card>

      <a-card :title="t.settings.hub" size="small" data-testid="settings-hub">
        <a-descriptions :column="1" size="small">
          <a-descriptions-item :label="t.settings.status">{{ hubStatusText }}</a-descriptions-item>
          <a-descriptions-item :label="t.settings.port"><span class="mono">{{ env.hub?.port ?? t.common.none }}</span></a-descriptions-item>
          <a-descriptions-item :label="t.settings.agents">{{ env.hub?.connections ?? 0 }}</a-descriptions-item>
        </a-descriptions>
        <p class="secondary note">{{ t.settings.hubNote }}</p>
      </a-card>

      <a-card :title="t.settings.about" size="small" data-testid="settings-about">
        <div class="about__brand">
          <img class="about__logo" :src="logoUrl" alt="" width="48" height="48" />
          <div>
            <div class="about__name">{{ t.app.title }}</div>
            <div class="secondary">{{ t.app.tagline }}</div>
          </div>
        </div>
        <a-descriptions :column="1" size="small">
          <a-descriptions-item :label="t.settings.appVersion">{{ env.appInfo?.version ?? t.common.none }}</a-descriptions-item>
          <a-descriptions-item :label="t.settings.coreVersion">{{ env.appInfo?.coreVersion ?? t.common.none }}</a-descriptions-item>
          <a-descriptions-item :label="t.settings.nodeVersion">{{ env.appInfo?.nodeVersion ?? t.common.none }}</a-descriptions-item>
          <a-descriptions-item :label="t.settings.electronVersion">{{ env.appInfo?.electron ?? t.common.none }}</a-descriptions-item>
          <a-descriptions-item :label="t.settings.platform">{{ platform.find((p) => p.code === env.appInfo?.platform)?.label ?? env.appInfo?.platform ?? t.common.none }}</a-descriptions-item>
        </a-descriptions>
      </a-card>
    </div>
  </div>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.actions {
  margin-top: 12px;
}
.hint {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.7;
}
.about__brand {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 16px;
}
.about__logo {
  display: block;
  flex: none;
  width: 48px;
  height: 48px;
}
.about__name {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.4;
}
.err {
  color: var(--adb-error);
}
.port {
  width: 160px;
  margin-right: 8px;
}
.note {
  margin: 12px 0 0;
}
</style>
