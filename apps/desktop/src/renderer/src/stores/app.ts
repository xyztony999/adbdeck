// 应用级界面态：桥可用性（非 Electron 环境给出可读提示）
import { ref } from 'vue';
import { defineStore } from 'pinia';

export const useAppStore = defineStore('app', () => {
  const ready = ref(false);
  const bridgeError = ref<string | null>(null);
  return { ready, bridgeError };
});
