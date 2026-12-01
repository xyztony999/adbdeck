// 「添加无线设备」向导的开关与预选（PageSpec 4.1 区块 B / 4.2 区块 C）：侧栏按钮、设备详情页都能打开并预选方式或设备。
import { ref } from 'vue';
import { defineStore } from 'pinia';

export type WizardMode = 'wireless_pairing' | 'wireless_tcpip' | 'direct';

export const useWizardStore = defineStore('wizard', () => {
  const open = ref(false);
  const mode = ref<WizardMode>('wireless_pairing');
  /** 从设备详情页打开时预选的 USB 设备（TCP 端口方式） */
  const presetSerial = ref<string | null>(null);

  function show(options: { mode?: WizardMode; presetSerial?: string | null } = {}): void {
    mode.value = options.mode ?? 'wireless_pairing';
    presetSerial.value = options.presetSerial ?? null;
    open.value = true;
  }

  function close(): void {
    open.value = false;
    presetSerial.value = null;
  }

  return { open, mode, presetSerial, show, close };
});
