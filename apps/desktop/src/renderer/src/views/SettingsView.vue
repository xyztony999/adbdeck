<script setup lang="ts">
// 设置（PageSpec 4.10）：调试环境 / 通用 / 同步通道 / 关于 四张卡片；进入时并行读取 settings / env / hub / app.info。
// 版式沿用 engine 工作台的设置页（蓝本 SettingsView：分区卡 + 键值行 / 设置行）。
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

    <div class="settings__grid">
      <section class="card" data-testid="settings-env">
        <h3 class="card__title">{{ t.settings.env }}</h3>
        <div class="kv">
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.adbPath }}</span>
            <span class="kv__v mono ellipsis" :title="envData?.path || undefined">{{ envData?.path || t.settings.notFound }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.version }}</span>
            <span class="kv__v mono">{{ envData?.version || t.common.none }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.source }}</span>
            <span class="kv__v"><DictTag :dict="adbSource" :code="sourceLabel" /></span>
          </div>
          <div v-if="envData && !envData.ok" class="kv__row">
            <span class="kv__k">{{ t.settings.error }}</span>
            <span class="kv__v err-msg">{{ envData.error?.message }}</span>
          </div>
        </div>
        <div class="toolbar toolbar--start card__actions">
          <a-button :loading="detecting || savingAdb" @click="redetect">{{ t.settings.redetect }}</a-button>
          <a-button :loading="savingAdb" data-testid="settings-choose-adb" @click="chooseAdb">{{ t.settings.chooseAdb }}</a-button>
          <a-button :loading="savingAdb" :disabled="!env.config?.adbPath" @click="resetAdb">{{ t.settings.autoDetect }}</a-button>
        </div>
        <p class="hint card__note">{{ t.settings.detectOrderHint }}</p>
      </section>

      <section class="card" data-testid="settings-general">
        <h3 class="card__title">{{ t.settings.general }}</h3>
        <div class="setting">
          <span class="setting__label">{{ t.settings.language }}</span>
          <a-select :value="env.config?.locale ?? 'zh-CN'" disabled :options="locale.map((l) => ({ value: l.code, label: l.label }))" style="width: 180px" />
          <span class="setting__hint">{{ t.settings.languageNote }}</span>
        </div>
        <div class="setting">
          <span class="setting__label">{{ t.settings.rememberDevice }}</span>
          <a-switch :checked="env.config?.rememberLastDevice ?? true" :loading="savingPatch" data-testid="settings-remember" @change="(v: unknown) => patch({ rememberLastDevice: v === true })" />
        </div>
        <div class="setting">
          <span class="setting__label">{{ t.settings.hubPort }}</span>
          <div class="toolbar toolbar--start">
            <a-input-number v-model:value="hubPortDraft" :min="1" :max="65535" :precision="0" class="port" data-testid="settings-hub-port" />
            <a-button :loading="savingPatch" @click="saveHubPort">{{ t.common.save }}</a-button>
          </div>
          <span class="setting__hint">{{ t.settings.hubPortPlaceholder }}</span>
        </div>
      </section>

      <section class="card" data-testid="settings-hub">
        <h3 class="card__title">{{ t.settings.hub }}</h3>
        <div class="kv">
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.status }}</span>
            <span class="kv__v"><span class="hub-dot" :class="env.hub?.status === 'listening' ? 'hub-dot--on' : 'hub-dot--off'" />{{ hubStatusText }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.port }}</span>
            <span class="kv__v mono">{{ env.hub?.port ?? t.common.none }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.agents }}</span>
            <span class="kv__v mono">{{ env.hub?.connections ?? 0 }}</span>
          </div>
        </div>
        <p class="hint card__note">{{ t.settings.hubNote }}</p>
      </section>

      <section class="card" data-testid="settings-about">
        <div class="about__brand">
          <img class="about__logo" :src="logoUrl" alt="" width="40" height="40" />
          <div class="about__text">
            <div class="about__name">{{ t.app.title }}</div>
            <div class="secondary">{{ t.app.tagline }}</div>
          </div>
        </div>
        <div class="kv">
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.appVersion }}</span>
            <span class="kv__v mono">{{ env.appInfo?.version ?? t.common.none }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.coreVersion }}</span>
            <span class="kv__v mono">{{ env.appInfo?.coreVersion ?? t.common.none }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.nodeVersion }}</span>
            <span class="kv__v mono">{{ env.appInfo?.nodeVersion ?? t.common.none }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.electronVersion }}</span>
            <span class="kv__v mono">{{ env.appInfo?.electron ?? t.common.none }}</span>
          </div>
          <div class="kv__row">
            <span class="kv__k">{{ t.settings.platform }}</span>
            <span class="kv__v">{{ platform.find((p) => p.code === env.appInfo?.platform)?.label ?? env.appInfo?.platform ?? t.common.none }}</span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* 四张卡自适应两列；窄窗口折成一列 */
.settings__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(400px, 1fr));
  gap: 14px;
  align-items: start;
}
.card__actions {
  margin-top: 12px;
}
.card__note {
  margin-top: 10px;
}
.port {
  width: 140px;
}
.about__brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.about__logo {
  display: block;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 9px;
}
.about__name {
  font-size: var(--adb-fs-lg);
  font-weight: 600;
  line-height: 1.4;
}
.hub-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 8px;
  border-radius: 50%;
  vertical-align: 1px;
}
.hub-dot--on {
  background: var(--adb-success);
}
.hub-dot--off {
  background: var(--adb-text-tertiary);
}
</style>
