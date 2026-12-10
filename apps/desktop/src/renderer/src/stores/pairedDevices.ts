// Pinia：已配对设备（PageSpec 1.3 / 4.1 区块 B）。侧栏常驻区、整页与详情页共用；应用级，启动时加载。
// 配置存储是事实源：写操作后就地更新或重新拉取；online 以设备列表为准（ADR-003 / IPC-13），设备列表变化时本地重算。
// 「刷新端口」的行内转圈由 ipc:event.pairing 的 discovering 驱动（PageSpec 1.3），refreshPort 返回时清除。
import { ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { PairedDevice, PairedDeviceView, WirelessConnectionMode } from '../../../shared/types';
import { addressOf, compareByLastConnected, isOnlineAddress } from '../../../shared/wireless';
import { onPairingProgress } from '@/api/devices';
import { connectPairedDevice, deletePairedDevice, listPairedDevices, refreshPairedDevicePort, savePairedDevice } from '@/api/pairedDevices';
import { errorText, pairedConnectErrorText, switchedButNotSaved, t } from '@/locales/zh-CN';
import { useDevicesStore } from './devices';

/** 别名长度上限（IPC 契约 4.1.2） */
const ALIAS_MAX_LENGTH = 32;

/** 动作完成后给界面的提示（界面用 message 显示）；field = 出错的表单字段 */
export interface PairedNotice {
  level: 'success' | 'warning' | 'error';
  text: string;
  field?: string;
}

export const usePairedDevicesStore = defineStore('pairedDevices', () => {
  const devices = useDevicesStore();
  const items = ref<PairedDeviceView[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  /** 配置文件损坏后重建的提示（CFG_STORE_CORRUPT；文案取 locales），由界面以 warning 通知 */
  const warning = ref<string | null>(null);
  /** 读列表失败的原因（文案取 locales）。有值且列表为空时界面显示它并提供「重试」，而不是显示成「还没有已配对设备」 */
  const listError = ref<string | null>(null);
  /** 连接进行中的记录 id（行内进行中状态） */
  const connecting = ref<Set<string>>(new Set());
  /**
   * 刷新端口进行中的记录 id（行内转圈）：主进程在刷新端口的发现开始时广播 discovering（带记录当前的 host / port），
   * 对应的行由此置位；refreshPort 返回时清除（发现结束不广播终态，契约 4.4.2）。
   */
  const refreshing = ref<Set<string>>(new Set());
  /** 已发出 refreshPort、尚未返回的记录 id：只采纳这些记录的 discovering，调用返回后迟到的广播不会让转圈停不下来 */
  const refreshingCalls = new Set<string>();

  // online 以设备列表为准（规则同主进程）：ipc:event.devices 的镜像变化或整表刷新时就地重算，不存储
  watch(
    () => devices.devices,
    (list) => {
      const next = items.value.map((p) => ({ ...p, online: isOnlineAddress(p.host, p.port, list) }));
      if (next.some((p, i) => p.online !== items.value[i]?.online)) items.value = next;
    },
    { deep: true },
  );

  const offs: Array<() => void> = [];
  const ensureSubscribed = (): void => {
    if (offs.length > 0) return;
    offs.push(
      onPairingProgress((p) => {
        // 只认带 host / port 的 discovering：向导的服务发现不带设备，别的状态与「刷新端口」无关
        if (p.state !== 'discovering' || p.host === undefined || p.port === undefined) return;
        const row = items.value.find((x) => x.host === p.host && x.port === p.port);
        if (row && refreshingCalls.has(row.id)) refreshing.value.add(row.id);
      }),
    );
  };

  async function load(): Promise<void> {
    loading.value = true;
    listError.value = null;
    try {
      const r = await listPairedDevices();
      if (r.ok) {
        items.value = Array.isArray(r.data) ? r.data : [];
        // 提示文案走 locales（PageSpec 区块 B「加载」行），不直接显示主进程的 warning.message
        warning.value = r.warning ? errorText(r.warning) : null;
        loaded.value = true;
      } else {
        // 读失败（文件不可读等）：已有列表保留，记下原因，界面给出「重试」
        listError.value = errorText(r.error);
      }
    } catch (e) {
      // 桥不可用 / 调用本身异常
      listError.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  }

  /** online 按当前设备列表补齐（主进程返回的 PairedDevice 不带 online 时使用） */
  const withOnline = (device: PairedDevice): PairedDeviceView => ({ ...device, online: isOnlineAddress(device.host, device.port, devices.devices) });

  /** 以响应里的记录就地更新或插入，并保持「上次连接倒序」 */
  function upsert(view: PairedDeviceView): void {
    const i = items.value.findIndex((p) => p.id === view.id);
    const next = i >= 0 ? items.value.map((p, k) => (k === i ? view : p)) : [...items.value, view];
    items.value = next.sort(compareByLastConnected);
  }

  /** 显示名：别名 → 该地址在线设备的型号 → host:port（契约 4.1.2；PageSpec 区块 B「别名」列） */
  function displayName(item: PairedDeviceView): string {
    if (item.alias && item.alias.trim().length > 0) return item.alias;
    return devices.bySerial(addressOf(item.host, item.port))?.model || addressOf(item.host, item.port);
  }

  const isBusy = (item: PairedDeviceView): boolean => connecting.value.has(item.id) || refreshing.value.has(item.id);

  /** 记忆当前设备只写盘失败时的提示（已切换、未记住） */
  const selectNotice = async (serial: string): Promise<PairedNotice | null> => {
    const r = await devices.select(serial);
    if (r.ok) return null;
    return r.error.code === 'CFG_WRITE_FAILED' ? { level: 'warning', text: switchedButNotSaved } : { level: 'error', text: errorText(r.error) };
  };

  /**
   * 连接已配对设备（一键连接）：已在线 → 直接切换为当前设备，不发 adb（PageSpec 6.2）；
   * 否则 ipc:pairedDevices.connect，成功后设备出现在设备列表并设为当前设备。
   */
  async function connect(item: PairedDeviceView): Promise<PairedNotice | null> {
    const alias = displayName(item);
    if (item.online) return selectNotice(addressOf(item.host, item.port));
    connecting.value.add(item.id);
    try {
      const r = await connectPairedDevice(item.id);
      if (!r.ok) {
        // 记录已不存在（别处已删除）：刷新列表
        if (r.error.code === 'CFG_PROFILE_NOT_FOUND') await load();
        return { level: 'error', text: pairedConnectErrorText(r.error) };
      }
      upsert(r.data.device);
      const selected = await selectNotice(r.data.result.serial);
      if (selected) return selected;
      return { level: 'success', text: r.data.result.message ? t.wizard.connectedPending : t.pairedDevices.connected(alias) };
    } finally {
      connecting.value.delete(item.id);
    }
  }

  /** 刷新连接端口：经无线服务发现查该设备 IP 当前的连接服务并回写；发现不到 / 不可用不算失败 */
  async function refreshPort(item: PairedDeviceView): Promise<PairedNotice | null> {
    ensureSubscribed();
    refreshingCalls.add(item.id);
    try {
      const r = await refreshPairedDevicePort(item.id);
      if (!r.ok) {
        if (r.error.code === 'CFG_PROFILE_NOT_FOUND') await load();
        return { level: 'error', text: errorText(r.error) };
      }
      // 刷新后的地址若与另一条记录相同，主进程已把两条合并为一条（INV-13：同一 host:port 至多一条）：
      // 本地的那条一并移除，并在提示里说明——合并会去掉一条记录，不能悄悄发生
      const merged = items.value.find((p) => p.id !== item.id && p.host === r.data.device.host && p.port === r.data.device.port);
      if (merged) items.value = items.value.filter((p) => p.id !== merged.id);
      upsert(r.data.device);
      if (!r.data.updated) return { level: 'warning', text: t.pairedDevices.portNotFound };
      return merged
        ? { level: 'warning', text: t.pairedDevices.portUpdatedMerged(r.data.port, displayName(merged)) }
        : { level: 'success', text: t.pairedDevices.portUpdated(r.data.port) };
    } finally {
      refreshingCalls.delete(item.id);
      refreshing.value.delete(item.id);
    }
  }

  /** 删除记录：不级联设备、不取消设备侧配对（ADR-006） */
  async function remove(item: PairedDeviceView): Promise<PairedNotice | null> {
    const alias = displayName(item);
    const r = await deletePairedDevice(item.id);
    if (!r.ok) return { level: 'error', text: errorText(r.error) };
    items.value = items.value.filter((p) => p.id !== item.id);
    return { level: 'success', text: t.pairedDevices.deleted(alias) };
  }

  /** 编辑别名 / 地址（带 id → 更新该条）；连接方式不在编辑对话框里，沿用记录原值 */
  async function save(input: { id: string; connectionMode: WirelessConnectionMode; alias: string; host: string; port: number }): Promise<PairedNotice> {
    const r = await savePairedDevice({ id: input.id, connectionMode: input.connectionMode, alias: input.alias.trim(), host: input.host.trim(), port: input.port });
    if (!r.ok) {
      const field = r.error.details?.field;
      return { level: 'error', text: errorText(r.error), ...(typeof field === 'string' ? { field } : {}) };
    }
    upsert(withOnline(r.data));
    return { level: 'success', text: t.pairedDevices.saved };
  }

  /**
   * 配对 / 连接成功后的自动保存（UI-13；upsert：同一地址已有记录则更新它）。
   * 别名：用户在向导里填了就用用户的；没填时，新记录取设备的型号（PageSpec 4.1 连接步「alias 空时取设备型号」），
   * 型号此刻还不在设备列表里就不传、显示时再回退；已有记录不传别名，保持原样（用户可能特意清空过）。
   * 失败不影响连接结果：返回失败文案，由向导以 warning 告知。
   */
  async function saveAuto(input: { host: string; port: number; connectionMode: WirelessConnectionMode; alias?: string; pairedAt?: string | null }): Promise<string | null> {
    const existing = items.value.some((p) => p.host === input.host && p.port === input.port);
    const model = existing ? undefined : devices.bySerial(addressOf(input.host, input.port))?.model.trim();
    const alias = input.alias || (model ? Array.from(model).slice(0, ALIAS_MAX_LENGTH).join('') : undefined);
    const r = await savePairedDevice({
      host: input.host,
      port: input.port,
      connectionMode: input.connectionMode,
      ...(alias ? { alias } : {}),
      ...(input.pairedAt ? { pairedAt: input.pairedAt } : {}),
    });
    if (!r.ok) return errorText(r.error);
    upsert(withOnline(r.data));
    return null;
  }

  return {
    items,
    loading,
    loaded,
    warning,
    listError,
    connecting,
    refreshing,
    load,
    displayName,
    isBusy,
    connect,
    refreshPort,
    remove,
    save,
    saveAuto,
  };
});
