// Pinia：MCP 注册状态（PageSpec 1.3 / 4.9）。每次进入页面重新检测的快照；状态不持久化。
import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { McpRegistration } from '../../../shared/types';
import { getMcpStatus } from '@/api/mcp';

export const useMcpStore = defineStore('mcp', () => {
  const registrations = ref<McpRegistration[]>([]);
  const loading = ref(false);

  async function load(): Promise<void> {
    loading.value = true;
    try {
      const r = await getMcpStatus();
      if (r.ok) registrations.value = r.data;
    } finally {
      loading.value = false;
    }
  }

  return { registrations, loading, load };
});
