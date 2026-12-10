<script setup lang="ts">
// 当前设备条（PageSpec 1.2 / 6.2）：型号 · serial · 状态 · 操作；按设备状态决定按钮可见 / 禁用。
// 位置与观感沿用 engine 工作台的主导航条：舱底 + 下缘细线，40px。
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import { UsbOutlined, WifiOutlined } from '@ant-design/icons-vue';
import { disconnectDevice, switchUsb } from '@/api/devices';
import { copyToClipboard } from '@/api/host';
import DictTag from '@/components/DictTag.vue';
import { connectionMode, deviceState, deviceTransport } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useWizardStore } from '@/stores/wizard';
import { parseHostPort } from '@/utils/format';

const router = useRouter();
const devices = useDevicesStore();
const wizard = useWizardStore();

const device = computed(() => devices.current);
const displayName = computed(() => devices.displayName(device.value));
const isTcp = computed(() => device.value?.transport === 'tcp');
const canTcpip = computed(() => device.value?.transport === 'usb' && device.value.state === 'device');

async function copySerial(): Promise<void> {
  if (!device.value) return;
  const r = await copyToClipboard(device.value.serial);
  if (r.ok) void message.success(t.common.copiedSerial);
  else void message.error(errorText(r.error));
}

async function onDisconnect(): Promise<void> {
  if (!device.value) return;
  const hp = parseHostPort(device.value.serial);
  if (!hp) return;
  const r = await disconnectDevice(hp);
  if (r.ok) void message.success(t.devices.disconnected(`${hp.host}:${hp.port}`));
  else void message.error(errorText(r.error));
}

async function onUsb(): Promise<void> {
  if (!device.value) return;
  const r = await switchUsb(device.value.serial);
  if (r.ok) void message.success(t.devices.switchedUsb);
  else void message.error(errorText(r.error));
}

function openDetail(): void {
  if (device.value) void router.push(`/devices/${encodeURIComponent(device.value.serial)}`);
}
</script>

<template>
  <header class="bar" data-testid="current-device-bar">
    <template v-if="device">
      <DictTag :dict="deviceState" :code="device.state" />
      <span class="bar__name ellipsis">{{ displayName }}</span>
      <button type="button" class="bar__serial mono secondary ellipsis" :title="t.common.copy" data-testid="current-serial" @click="copySerial">{{ device.serial }}</button>
      <span class="bar__transport secondary">
        <component :is="device.transport === 'usb' ? UsbOutlined : WifiOutlined" />
        {{ deviceTransport.find((d) => d.code === device?.transport)?.label }}
      </span>
      <DictTag v-if="isTcp" :dict="connectionMode" :code="device.connectionMode" />
      <span class="bar__spacer" />
      <div class="toolbar">
        <a-button size="small" @click="openDetail">{{ t.devices.viewDetail }}</a-button>
        <a-button v-if="canTcpip" size="small" data-testid="bar-tcpip" @click="wizard.show({ method: 'tcpip', presetSerial: device.serial })">
          {{ t.detail.switchTcpip.replace('…', '') }}
        </a-button>
        <template v-if="isTcp">
          <a-button size="small" @click="onDisconnect">{{ t.devices.disconnect }}</a-button>
          <a-button size="small" @click="onUsb">{{ t.devices.switchUsb }}</a-button>
        </template>
      </div>
    </template>
    <template v-else>
      <span class="secondary">{{ t.devices.noCurrent }}</span>
    </template>
  </header>
</template>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: var(--adb-bar-height);
  flex: none;
  min-width: 0;
  padding: 0 20px;
  background: var(--adb-bg);
  border-bottom: 1px solid var(--adb-border);
}
.bar__name {
  font-weight: 600;
}
.bar__serial {
  max-width: 320px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  line-height: 1.5;
}
.bar__serial:hover {
  color: var(--adb-primary);
}
.bar__spacer {
  flex: 1;
}
.bar__transport {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
</style>
