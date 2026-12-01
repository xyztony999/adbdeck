// Pinia：连接档案与配对记录（PageSpec 1.3）。设备列表 / 详情页挂载时加载；写操作后重新拉取（配置存储是事实源）。
import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { ConnectionProfile, Pairing, WirelessConnectionMode } from '../../../shared/types';
import type { IpcResult } from '@/api/client';
import { connectProfile, deletePairing, deleteProfile, listPairings, listProfiles, savePairing, saveProfile } from '@/api/profiles';

export const useProfilesStore = defineStore('profiles', () => {
  const profiles = ref<ConnectionProfile[]>([]);
  const pairings = ref<Pairing[]>([]);
  const loading = ref(false);
  /** 配置文件损坏后重建的提示（CFG_STORE_CORRUPT），由页面以 warning 通知 */
  const warning = ref<string | null>(null);

  async function load(): Promise<void> {
    loading.value = true;
    try {
      const [p, q] = await Promise.all([listProfiles(), listPairings()]);
      if (p.ok) profiles.value = p.data;
      if (q.ok) pairings.value = q.data;
      const w = p.ok ? p.warning : q.ok ? q.warning : undefined;
      if (w) warning.value = w.message;
    } finally {
      loading.value = false;
    }
  }

  async function save(item: { id?: string; alias: string; host: string; port: number; connectionMode: WirelessConnectionMode }): Promise<IpcResult<ConnectionProfile>> {
    const r = await saveProfile(item);
    if (r.ok) await load();
    return r;
  }

  async function remove(id: string): Promise<IpcResult<void>> {
    const r = await deleteProfile(id);
    if (r.ok) profiles.value = profiles.value.filter((p) => p.id !== id);
    return r;
  }

  async function connect(id: string): Promise<ReturnType<typeof connectProfile>> {
    const r = await connectProfile(id);
    if (r.ok) await load();
    return r;
  }

  async function savePairingRecord(item: { host: string; port: number; alias?: string }): Promise<IpcResult<Pairing>> {
    const r = await savePairing(item);
    if (r.ok) await load();
    return r;
  }

  async function removePairing(id: string): Promise<IpcResult<void>> {
    const r = await deletePairing(id);
    if (r.ok) pairings.value = pairings.value.filter((p) => p.id !== id);
    return r;
  }

  return { profiles, pairings, loading, warning, load, save, remove, connect, savePairingRecord, removePairing };
});
