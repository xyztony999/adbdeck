// Pinia：设备列表与当前设备（PageSpec 1.3）。设备状态只镜像广播（ipc:event.devices），当前设备是界面态；
// 记忆值经 ipc:devices.select 持久化到 settings.lastSerial（I-08）。
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { Device, DeviceChangeEvent } from '../../../shared/types';
import { listDevices, onDevicesChanged, selectDevice } from '@/api/devices';
import type { IpcResult } from '@/api/client';
import { useEnvStore } from './env';

export const useDevicesStore = defineStore('devices', () => {
  const devices = ref<Device[]>([]);
  const currentSerial = ref<string | null>(null);
  const tracking = ref<'tracking' | 'untracked' | 'unknown'>('unknown');
  const loaded = ref(false);
  const loading = ref(false);
  const listError = ref<string | null>(null);

  const current = computed<Device | null>(() => devices.value.find((d) => d.serial === currentSerial.value) ?? null);
  /** 当前设备可用（state=device） */
  const currentReady = computed(() => current.value?.state === 'device');
  const tcpDevices = computed(() => devices.value.filter((d) => d.transport === 'tcp'));
  const usbReadyDevices = computed(() => devices.value.filter((d) => d.transport === 'usb' && d.state === 'device'));

  const bySerial = (serial: string): Device | null => devices.value.find((d) => d.serial === serial) ?? null;
  /** 显示名：型号为空时取 serial */
  const displayName = (d: Device | null | undefined): string => (d ? d.model || d.serial : '');

  function upsert(device: Device): void {
    const i = devices.value.findIndex((d) => d.serial === device.serial);
    if (i >= 0) devices.value.splice(i, 1, device);
    else {
      devices.value.push(device);
      devices.value.sort((a, b) => a.serial.localeCompare(b.serial));
    }
  }

  function applyChange(e: DeviceChangeEvent): void {
    if (e.kind === 'tracking' || e.kind === 'untracked') {
      tracking.value = e.kind;
      return;
    }
    if (e.kind === 'removed') {
      const target = e.device?.serial;
      devices.value = devices.value.filter((d) => d.serial !== target);
      if (target && target === currentSerial.value) {
        // 设备从列表移除：清空当前设备并清除记忆值
        currentSerial.value = null;
        void selectDevice(null);
      }
      return;
    }
    if (e.device) upsert(e.device);
  }

  function restoreSelection(): void {
    if (currentSerial.value) return;
    const remembered = useEnvStore().config?.lastSerial;
    if (remembered && bySerial(remembered)) currentSerial.value = remembered;
  }

  async function refresh(): Promise<IpcResult<Device[]>> {
    loading.value = true;
    try {
      const r = await listDevices();
      if (r.ok) {
        devices.value = [...r.data].sort((a, b) => a.serial.localeCompare(b.serial));
        loaded.value = true;
        listError.value = null;
        restoreSelection();
      } else {
        listError.value = r.error.message;
      }
      return r;
    } finally {
      loading.value = false;
    }
  }

  async function init(): Promise<void> {
    offs.push(onDevicesChanged(applyChange));
    await refresh();
  }

  /** 设为当前设备并记忆；CFG_WRITE_FAILED 时已切换但未记住，由调用方提示 */
  async function select(serial: string | null): Promise<IpcResult<{ serial: string | null }>> {
    currentSerial.value = serial;
    return selectDevice(serial);
  }

  const offs: Array<() => void> = [];

  return {
    devices,
    currentSerial,
    tracking,
    loaded,
    loading,
    listError,
    current,
    currentReady,
    tcpDevices,
    usbReadyDevices,
    bySerial,
    displayName,
    init,
    refresh,
    select,
  };
});
