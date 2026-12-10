// Pinia：应用显示名的会话缓存（D0 applabel / IPC 契约 IPC-16 / D0 R-N2）。
// 键 = 包名、值 = { name }；只在渲染层内存、不持久化（P-03）；换当前设备清空、刷新列表不清；解析失败不写缓存（界面回退包名）。
// 不自动批量获取（D0 R-N1）：只在应用页点按行内入口时逐个取。
import { ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { AppLabel } from '../../../shared/types';
import type { IpcResult } from '@/api/client';
import { labelApp } from '@/api/apps';
import { useDevicesStore } from './devices';

export const useAppsStore = defineStore('apps', () => {
  const devices = useDevicesStore();
  /** 显示名会话缓存：键 = 包名 */
  const labels = ref<Record<string, { name: string }>>({});
  /** 显示名解析进行中的请求键（serial:pkg；该行名称列转圈，行与行互不阻塞） */
  const pending = ref<Set<string>>(new Set());
  /** 进行中的请求（同设备同包并发只发一次 ipc；键含 serial——换设备后在途的旧结果不回应新设备的点按） */
  const inflight = new Map<string, Promise<IpcResult<AppLabel>>>();

  // 换当前设备时清空缓存（D0 R-N2）；设备被移除（currentSerial 变 null）同样清空
  watch(
    () => devices.currentSerial,
    () => {
      labels.value = {};
    },
  );

  /** 请求键：设备 + 包名（去重与行内转圈都按设备区分） */
  const requestKey = (serial: string | null | undefined, pkg: string): string => `${serial ?? ''}:${pkg}`;

  /**
   * 取显示名：缓存命中直接返回、不发 ipc；进行中去重；失败不写缓存。
   * 返回 invoke 的信封；失败由调用方按 error.code 出文案（locales 的 errorText）。
   */
  async function fetchLabel(pkg: string): Promise<IpcResult<AppLabel>> {
    const serial = devices.current?.serial;
    const cached = labels.value[pkg];
    if (cached) return { ok: true, data: { package: pkg, name: cached.name } };
    const key = requestKey(serial, pkg);
    const existing = inflight.get(key);
    if (existing) return existing;
    if (!serial) return { ok: false, error: { code: 'DEV_SERIAL_NOT_FOUND', message: '设备已不在线' } };
    const request = (async (): Promise<IpcResult<AppLabel>> => {
      pending.value.add(key);
      try {
        const r = await labelApp(serial, pkg);
        // 成功且仍在这台设备上才写缓存：换设备清空后，旧设备迟到的结果不能落进新设备的缓存
        if (r.ok && devices.current?.serial === serial) labels.value = { ...labels.value, [pkg]: { name: r.data.name } };
        return r;
      } finally {
        inflight.delete(key);
        pending.value.delete(key);
      }
    })();
    inflight.set(key, request);
    return request;
  }

  /** 名称列显示：缓存有显示名用显示名，否则包名（回退，IPC-16） */
  const nameOf = (pkg: string): string => labels.value[pkg]?.name ?? pkg;
  /** 该行名称列转圈：只对当前设备的在途请求生效 */
  const isLoading = (pkg: string): boolean => pending.value.has(requestKey(devices.current?.serial, pkg));

  return { labels, pending, fetchLabel, nameOf, isLoading };
});
