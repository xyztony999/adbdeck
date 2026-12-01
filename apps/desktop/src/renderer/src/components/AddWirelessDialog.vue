<script setup lang="ts">
// 添加无线设备向导（PageSpec 4.1 区块 B / UI-2）：Dialog + Radio 切换三种方式；进度由 ipc:event.pairing 驱动（Steps 显示 pairing_status）。
// 配对码方式两步（配对 → 连接）；TCP 端口方式两步（切换端口 → 连接）；已知地址一步连接。字段 ≤ 4，Dialog 足够。
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { message } from 'ant-design-vue';
import type { PairingStatus, WirelessConnectionMode } from '../../../shared/types';
import { connectDevice, onPairingProgress, startPairing, switchTcpip } from '@/api/devices';
import { pairingStatus } from '@/constants/dict';
import { errorText, t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useProfilesStore } from '@/stores/profiles';
import { useWizardStore, type WizardMode } from '@/stores/wizard';

const wizard = useWizardStore();
const devices = useDevicesStore();
const profiles = useProfilesStore();

const mode = ref<WizardMode>('wireless_pairing');
const step = ref(0);
const pairState = ref<PairingStatus>('idle');
const busy = ref(false);
const error = ref<{ code: string; text: string } | null>(null);

const form = reactive({
  host: '',
  port: undefined as number | undefined,
  code: '',
  connectHost: '',
  connectPort: undefined as number | undefined,
  alias: '',
  usbSerial: undefined as string | undefined,
  tcpipPort: 5555,
  savePairing: true,
  saveProfile: false,
  profileMode: 'wireless_pairing' as WirelessConnectionMode,
});

const stepTitles = computed(() =>
  mode.value === 'wireless_pairing' ? [t.wizard.stepPair, t.wizard.stepConnect] : mode.value === 'wireless_tcpip' ? [t.wizard.switchPort, t.wizard.stepConnect] : [t.wizard.stepConnect],
);

const stepStatus = (i: number): 'wait' | 'process' | 'finish' | 'error' => {
  if (i < step.value) return 'finish';
  if (i > step.value) return 'wait';
  if (error.value) return 'error';
  return busy.value || pairState.value === 'pairing' || pairState.value === 'connecting' ? 'process' : 'wait';
};

function reset(): void {
  mode.value = wizard.mode;
  step.value = 0;
  pairState.value = 'idle';
  busy.value = false;
  error.value = null;
  form.host = '';
  form.port = undefined;
  form.code = '';
  form.connectHost = '';
  form.connectPort = undefined;
  form.alias = '';
  form.usbSerial = wizard.presetSerial ?? devices.usbReadyDevices[0]?.serial ?? undefined;
  form.tcpipPort = 5555;
  form.savePairing = true;
  form.saveProfile = false;
  form.profileMode = mode.value === 'wireless_tcpip' ? 'wireless_tcpip' : 'wireless_pairing';
}

watch(
  () => wizard.open,
  (open) => {
    if (open) reset();
  },
);

watch(mode, () => {
  step.value = 0;
  pairState.value = 'idle';
  error.value = null;
  form.profileMode = mode.value === 'wireless_tcpip' ? 'wireless_tcpip' : 'wireless_pairing';
});

const unsub = onPairingProgress((p) => {
  pairState.value = p.state;
});
onBeforeUnmount(unsub);

const failWith = (code: string, text: string) => {
  error.value = { code, text };
};

const showError = (e: { code: string; message: string; details?: Record<string, unknown> }) => {
  failWith(e.code, errorText(e));
  if (e.code === 'SYS_ARG_INVALID' && typeof e.details?.field === 'string') {
    // 字段级提示由表单校验先行；这里是主进程的兜底
    failWith(e.code, `${e.details.field}：${errorText(e)}`);
  }
};

const validHost = (v: string): boolean => /^(?:(?:\d{1,3}\.){3}\d{1,3}|[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)$/.test(v);

async function doPair(): Promise<void> {
  error.value = null;
  if (!form.host.trim()) return failWith('FORM', t.wizard.hostRequired);
  if (!validHost(form.host.trim())) return failWith('FORM', t.wizard.hostInvalid);
  if (form.port === undefined) return failWith('FORM', t.wizard.portRequired);
  if (form.port < 1 || form.port > 65535) return failWith('FORM', t.wizard.portRange);
  if (!/^\d{6}$/.test(form.code.trim())) return failWith('FORM', t.wizard.codeInvalid);
  busy.value = true;
  pairState.value = 'pairing';
  try {
    const r = await startPairing(form.host.trim(), form.port, form.code.trim());
    if (!r.ok) return showError(r.error);
    pairState.value = 'paired';
    if (form.savePairing) {
      const saved = await profiles.savePairingRecord(form.alias.trim() ? { host: form.host.trim(), port: form.port, alias: form.alias.trim() } : { host: form.host.trim(), port: form.port });
      if (!saved.ok) void message.warning(errorText(saved.error));
    }
    form.connectHost = form.host.trim();
    form.code = '';
    step.value = 1;
  } finally {
    busy.value = false;
  }
}

async function doTcpip(): Promise<void> {
  error.value = null;
  if (!form.usbSerial) return failWith('FORM', t.wizard.needUsbDevice);
  if (form.tcpipPort < 1024 || form.tcpipPort > 65535) return failWith('FORM', t.wizard.portRangeHigh);
  busy.value = true;
  try {
    const r = await switchTcpip(form.usbSerial, form.tcpipPort);
    if (!r.ok) return showError(r.error);
    form.connectPort = form.tcpipPort;
    step.value = 1;
  } finally {
    busy.value = false;
  }
}

async function doConnect(): Promise<void> {
  error.value = null;
  const host = form.connectHost.trim();
  if (!host) return failWith('FORM', t.wizard.hostRequired);
  if (!validHost(host)) return failWith('FORM', t.wizard.hostInvalid);
  if (form.connectPort === undefined || form.connectPort < 1 || form.connectPort > 65535) return failWith('FORM', t.wizard.portRange);
  busy.value = true;
  pairState.value = 'connecting';
  try {
    const r = await connectDevice(host, form.connectPort);
    if (!r.ok) return showError(r.error);
    if (form.saveProfile) {
      const alias = form.alias.trim() || `${host}:${form.connectPort}`;
      const saved = await profiles.save({ alias, host, port: form.connectPort, connectionMode: form.profileMode });
      if (!saved.ok) void message.warning(errorText(saved.error));
    }
    void message.success(r.data.message ? t.wizard.connectedPending : t.wizard.connected);
    wizard.close();
  } finally {
    busy.value = false;
  }
}

const primary = (): Promise<void> => {
  if (step.value === 0) return mode.value === 'wireless_pairing' ? doPair() : mode.value === 'wireless_tcpip' ? doTcpip() : doConnect();
  return doConnect();
};

const primaryText = computed(() => {
  if (busy.value) return mode.value === 'wireless_pairing' && step.value === 0 ? t.wizard.pairing : mode.value === 'wireless_tcpip' && step.value === 0 ? t.wizard.switching : t.wizard.connecting;
  if (step.value === 0) return mode.value === 'wireless_pairing' ? t.wizard.pairNow : mode.value === 'wireless_tcpip' ? t.wizard.switchPort : t.wizard.connectNow;
  return t.wizard.connectNow;
});

const usbOptions = computed(() => devices.usbReadyDevices.map((d) => ({ value: d.serial, label: `${devices.displayName(d)} (${d.serial})` })));
</script>

<template>
  <a-modal :open="wizard.open" :title="t.wizard.title" :footer="null" :width="560" destroy-on-close @cancel="wizard.close()">
    <div class="wizard" data-testid="add-wireless-dialog">
      <a-radio-group v-model:value="mode" class="wizard__modes" :disabled="busy" data-testid="wizard-mode">
        <a-radio-button value="wireless_pairing">{{ t.wizard.modePairing }}</a-radio-button>
        <a-radio-button value="wireless_tcpip">{{ t.wizard.modeTcpip }}</a-radio-button>
        <a-radio-button value="direct">{{ t.wizard.modeDirect }}</a-radio-button>
      </a-radio-group>

      <a-steps :current="step" size="small" class="wizard__steps">
        <a-step v-for="(title, i) in stepTitles" :key="title" :title="title" :status="stepStatus(i)" />
      </a-steps>
      <p v-if="mode === 'wireless_tcpip' && step === 0" class="secondary">{{ t.wizard.deviceWillReappear }}</p>
      <p v-if="mode === 'wireless_tcpip' && step === 0 && busy" class="secondary">{{ t.wizard.waitReappear }}</p>

      <a-alert v-if="error" type="error" show-icon :message="error.text" class="wizard__error" data-testid="wizard-error" />

      <!-- 第一步 -->
      <template v-if="step === 0">
        <template v-if="mode === 'wireless_pairing'">
          <a-form layout="vertical">
            <a-form-item :label="t.wizard.host" required>
              <a-input v-model:value="form.host" :placeholder="t.wizard.hostPlaceholder" data-testid="wizard-host" />
            </a-form-item>
            <a-form-item :label="t.wizard.port" required>
              <a-input-number v-model:value="form.port" :min="1" :max="65535" :precision="0" class="w-full" data-testid="wizard-port" />
            </a-form-item>
            <a-form-item :label="t.wizard.code" required>
              <a-input-password v-model:value="form.code" :maxlength="6" :placeholder="t.wizard.codePlaceholder" data-testid="wizard-code" />
            </a-form-item>
            <a-form-item :label="t.wizard.alias">
              <a-input v-model:value="form.alias" :maxlength="32" />
            </a-form-item>
            <a-checkbox v-model:checked="form.savePairing">{{ t.wizard.savePairing }}</a-checkbox>
          </a-form>
        </template>
        <template v-else-if="mode === 'wireless_tcpip'">
          <a-form layout="vertical">
            <a-form-item :label="t.wizard.tcpipDevice" required>
              <a-select v-model:value="form.usbSerial" :options="usbOptions" data-testid="wizard-usb" />
            </a-form-item>
            <a-form-item :label="t.wizard.tcpipPort" required>
              <a-input-number v-model:value="form.tcpipPort" :min="1024" :max="65535" :precision="0" class="w-full" />
            </a-form-item>
          </a-form>
          <p v-if="usbOptions.length === 0" class="warn">{{ t.wizard.noUsbDevice }}</p>
        </template>
      </template>

      <!-- 连接步（配对方式第二步 / TCP 端口第二步 / 已知地址） -->
      <a-form v-if="step === 1 || mode === 'direct'" layout="vertical">
        <a-form-item :label="t.wizard.host" required>
          <a-input v-model:value="form.connectHost" :placeholder="t.wizard.hostPlaceholder" :disabled="busy" data-testid="wizard-connect-host" />
        </a-form-item>
        <a-form-item :label="mode === 'wireless_pairing' ? t.wizard.connectPort : t.wizard.port" required>
          <a-input-number v-model:value="form.connectPort" :min="1" :max="65535" :precision="0" class="w-full" :placeholder="mode === 'wireless_pairing' ? t.wizard.connectPortPlaceholder : undefined" data-testid="wizard-connect-port" />
        </a-form-item>
        <a-form-item :label="t.wizard.alias">
          <a-input v-model:value="form.alias" :maxlength="32" :disabled="busy" />
        </a-form-item>
        <a-checkbox v-model:checked="form.saveProfile" :disabled="busy">{{ t.wizard.saveProfile }}</a-checkbox>
        <a-select v-if="form.saveProfile && mode === 'direct'" v-model:value="form.profileMode" class="wizard__mode-select" :disabled="busy">
          <a-select-option value="wireless_pairing">{{ t.wizard.modePairing }}</a-select-option>
          <a-select-option value="wireless_tcpip">{{ t.wizard.modeTcpip }}</a-select-option>
        </a-select>
      </a-form>

      <div class="wizard__footer">
        <span class="secondary">{{ t.wizard.progress }}: {{ pairingStatus.find((p) => p.code === pairState)?.label }}</span>
        <a-space>
          <a-button :disabled="busy" @click="wizard.close()">{{ t.common.cancel }}</a-button>
          <a-button v-if="step === 1" :disabled="busy" @click="step = 0">{{ t.common.back }}</a-button>
          <a-button type="primary" :loading="busy" data-testid="wizard-primary" @click="primary">{{ primaryText }}</a-button>
        </a-space>
      </div>
    </div>
  </a-modal>
</template>

<style scoped>
.wizard {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.w-full {
  width: 100%;
}
.wizard__error {
  margin: 0;
}
.wizard__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.wizard__mode-select {
  width: 100%;
  margin-top: 8px;
}
.warn {
  color: var(--adb-warning);
  margin: 0;
}
</style>
