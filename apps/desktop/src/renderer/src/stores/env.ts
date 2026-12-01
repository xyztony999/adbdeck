// Pinia：环境 / 通道 / 应用信息 / 客户端设置（PageSpec 1.3；应用级，启动订阅不卸载）。
// 只存界面态与广播镜像；adb 是事实源（ADR-003），store 不推断「上次在线」。
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { AppAbout, AdbEnv, ClientConfig, HubStatus } from '../../../shared/types';
import { getHubStatus, onHubStatus } from '@/api/host';
import { detectEnv, getAppInfo, getSettings, onEnvChanged, updateSettings } from '@/api/settings';
import type { IpcResult } from '@/api/client';
import type { SettingsPatch } from '../../../shared/channels';

export const useEnvStore = defineStore('env', () => {
  const env = ref<AdbEnv | null>(null);
  const hub = ref<HubStatus | null>(null);
  const appInfo = ref<AppAbout | null>(null);
  const config = ref<ClientConfig | null>(null);

  const envOk = computed(() => env.value?.ok === true);
  const envErrorText = computed(() => (env.value && !env.value.ok ? env.value.error?.message ?? '' : ''));

  const offs: Array<() => void> = [];

  async function init(): Promise<void> {
    if (offs.length === 0) {
      offs.push(onEnvChanged((e) => (env.value = e)));
      offs.push(onHubStatus((s: HubStatus) => (hub.value = s)));
    }
    const [e, h, a, c] = await Promise.all([detectEnv(), getHubStatus(), getAppInfo(), getSettings()]);
    if (e.ok) env.value = e.data;
    if (h.ok) hub.value = h.data;
    if (a.ok) appInfo.value = a.data;
    if (c.ok) config.value = c.data;
  }

  async function refreshConfig(): Promise<IpcResult<ClientConfig>> {
    const r = await getSettings();
    if (r.ok) config.value = r.data;
    return r;
  }

  async function patch(patch: SettingsPatch): Promise<IpcResult<ClientConfig>> {
    const r = await updateSettings(patch);
    if (r.ok) config.value = r.data;
    return r;
  }

  async function redetect(): Promise<AdbEnv | null> {
    const r = await detectEnv();
    if (r.ok) env.value = r.data;
    return r.ok ? r.data : null;
  }

  return { env, hub, appInfo, config, envOk, envErrorText, init, refreshConfig, patch, redetect };
});
