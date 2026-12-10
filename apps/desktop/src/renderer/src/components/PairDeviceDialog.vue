<script setup lang="ts">
// 「配对新设备」向导（PageSpec 4.1 区块 C / UI-2）：Dialog + Radio 切换四种方式；配对码 / 二维码两步、TCP 端口两步、已知地址一步。
// 流程编排在 stores/wizard（I-17），这里只负责表单与进度展示：Steps 显示 pairing_status，进度由 ipc:event.pairing 驱动。
import { computed, watch } from 'vue';
import { message } from 'ant-design-vue';
import type { WirelessConnectionMode } from '../../../shared/types';
import QrCode from '@/components/QrCode.vue';
import DictTag from '@/components/DictTag.vue';
import { connectionMode, labelOf, pairingMethod, pairingStatus } from '@/constants/dict';
import { t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';
import { useWizardStore, type WizardMethod } from '@/stores/wizard';

const wizard = useWizardStore();
const devices = useDevicesStore();

/** 配对码 / 二维码两种方式是 pairing_method 枚举，label 取字典（PageSpec 第 3 章）；TCP 端口 / 已知地址不属于该枚举，文案在 locales */
const methods: Array<{ value: WizardMethod; label: string }> = [
  { value: 'code', label: labelOf(pairingMethod, 'code') },
  { value: 'qr', label: labelOf(pairingMethod, 'qr') },
  { value: 'tcpip', label: t.wizard.methodTcpip },
  { value: 'direct', label: t.wizard.methodDirect },
];

/** 进度行的方式标签：只标 pairing_method 的两种方式 */
const isPairingMethod = (m: WizardMethod): m is 'code' | 'qr' => m === 'code' || m === 'qr';

/** 已知地址的连接方式选项（connection_mode 的两种无线方式） */
const modeOptions = connectionMode.filter((m) => m.code !== 'usb').map((m) => ({ value: m.code, label: m.label }));

const usbOptions = computed(() => devices.usbReadyDevices.map((d) => ({ value: d.serial, label: `${devices.displayName(d)} (${d.serial})` })));

const isMethod = (v: unknown): v is WizardMethod => v === 'code' || v === 'qr' || v === 'tcpip' || v === 'direct';

const onMethodChange = (e: { target: { value?: unknown } }): void => {
  if (isMethod(e.target.value)) void wizard.setMethod(e.target.value);
};

const onDirectModeChange = (value: unknown): void => {
  if (value === 'wireless_pairing' || value === 'wireless_tcpip') wizard.setDirectMode(value as WirelessConnectionMode);
};

const stepStatus = (i: number): 'wait' | 'process' | 'finish' | 'error' => {
  if (i < wizard.step) return 'finish';
  if (i > wizard.step) return 'wait';
  if (wizard.error) return 'error';
  return wizard.busy || wizard.waiting ? 'process' : 'wait';
};

/** 进度文案：pairing_status 的 label；TCP 端口切换没有对应的状态码，直接显示「切换中…」 */
const progressText = computed(() => {
  if (wizard.method === 'tcpip' && wizard.step === 0) return wizard.busy ? t.wizard.switching : pairingStatus[0].label;
  return pairingStatus.find((p) => p.code === wizard.state)?.label ?? pairingStatus[0].label;
});

const primaryText = computed(() => {
  if (wizard.method === 'qr' && wizard.step === 0) {
    if (wizard.waiting) return t.wizard.cancelWait;
    if (wizard.busy) return wizard.qrUri ? t.wizard.pairing : t.common.loading;
    return t.wizard.restartWait;
  }
  if (wizard.step === 0) {
    if (wizard.method === 'code') return wizard.busy ? t.wizard.pairing : t.wizard.pairNow;
    if (wizard.method === 'tcpip') return wizard.busy ? t.wizard.switching : t.wizard.stepSwitch;
    return wizard.busy ? t.wizard.connecting : t.wizard.connectNow;
  }
  if (wizard.busy) return wizard.state === 'discovering' ? t.wizard.discovering : t.wizard.connecting;
  return t.wizard.connectNow;
});

/** 字段级提示：出错字段标红并在字段下方给出原因 */
const fieldProps = (field: string): { 'validate-status'?: 'error'; help?: string } =>
  wizard.error?.field === field ? { 'validate-status': 'error', help: wizard.error.text } : {};

// 配对 / 连接不可取消：向导可能在流程结束前已关闭，结果提示由常驻的本组件弹出
watch(
  () => wizard.noticeSeq,
  () => {
    const notice = wizard.notice;
    if (notice) void message[notice.level](notice.text);
  },
);

const showBack = computed(() => wizard.step === 1 && wizard.method !== 'qr' && !wizard.busy);
/** 连接步表单：各方式的第 ② 步，以及已知地址的唯一步 */
const showConnectForm = computed(() => wizard.step === 1 || wizard.method === 'direct');
</script>

<template>
  <a-modal :open="wizard.open" :title="t.wizard.title" :footer="null" :width="620" :mask-closable="!wizard.busy" destroy-on-close @cancel="wizard.close()">
    <div class="wizard" data-testid="pair-device-dialog">
      <a-radio-group :value="wizard.method" class="wizard__methods" :disabled="wizard.busy" data-testid="wizard-mode" @change="onMethodChange">
        <a-radio-button v-for="m in methods" :key="m.value" :value="m.value">{{ m.label }}</a-radio-button>
      </a-radio-group>

      <a-steps :current="wizard.step" size="small" class="wizard__steps" data-testid="wizard-steps">
        <a-step v-for="(title, i) in wizard.stepTitles" :key="title" :title="title" :status="stepStatus(i)" />
      </a-steps>

      <a-alert v-if="wizard.error && !wizard.error.field" type="error" show-icon :message="wizard.error.text" class="wizard__alert" data-testid="wizard-error" />
      <a-alert v-if="wizard.hint" type="warning" show-icon :message="wizard.hint" class="wizard__alert" data-testid="wizard-hint">
        <template v-if="wizard.unavailable && wizard.method === 'qr' && wizard.step === 0" #action>
          <a-button size="small" data-testid="wizard-use-code" @click="wizard.setMethod('code')">{{ t.wizard.useCode }}</a-button>
        </template>
      </a-alert>

      <!-- 第一步 -->
      <template v-if="wizard.step === 0">
        <a-form v-if="wizard.method === 'code'" layout="vertical">
          <a-form-item :label="t.wizard.host" required v-bind="fieldProps('host')">
            <a-input v-model:value="wizard.pairHost" :placeholder="t.wizard.hostPlaceholder" :disabled="wizard.busy" data-testid="wizard-host" />
          </a-form-item>
          <a-form-item :label="t.wizard.pairPort" required v-bind="fieldProps('port')">
            <a-input-number v-model:value="wizard.pairPort" :min="1" :max="65535" :precision="0" class="w-full" :disabled="wizard.busy" data-testid="wizard-pair-port" />
          </a-form-item>
          <a-form-item :label="t.wizard.code" required v-bind="fieldProps('code')">
            <a-input-password v-model:value="wizard.pairCode" :maxlength="6" :placeholder="t.wizard.codePlaceholder" :disabled="wizard.busy" data-testid="wizard-code" />
          </a-form-item>
          <p class="secondary note">{{ t.wizard.codeHint }}</p>
        </a-form>

        <div v-else-if="wizard.method === 'qr'" class="qr" data-testid="wizard-qr-step">
          <QrCode v-if="wizard.qrUri" :value="wizard.qrUri" :size="220" />
          <div v-else class="qr__placeholder"><a-spin /></div>
          <div class="qr__side">
            <p class="qr__hint">{{ t.wizard.qrHint }}</p>
            <a-form layout="vertical">
              <a-form-item :label="t.wizard.qrName">
                <a-input
                  :value="wizard.qrName"
                  :maxlength="32"
                  :placeholder="t.wizard.qrNamePlaceholder"
                  :disabled="wizard.busy"
                  data-testid="wizard-qr-name"
                  @update:value="(v: string) => wizard.setQrName(v)"
                />
              </a-form-item>
            </a-form>
            <p v-if="wizard.waiting" class="secondary qr__countdown" data-testid="wizard-countdown">{{ t.wizard.waitScan(wizard.remaining) }}</p>
          </div>
        </div>

        <a-form v-else-if="wizard.method === 'tcpip'" layout="vertical">
          <a-form-item :label="t.wizard.tcpipDevice" required v-bind="fieldProps('usb')">
            <a-select v-model:value="wizard.usbSerial" :options="usbOptions" :disabled="wizard.busy" data-testid="wizard-usb" />
          </a-form-item>
          <a-form-item :label="t.wizard.tcpipPort" required v-bind="fieldProps('port')">
            <a-input-number v-model:value="wizard.tcpipPort" :min="1024" :max="65535" :precision="0" class="w-full" :disabled="wizard.busy" data-testid="wizard-tcpip-port" />
          </a-form-item>
          <p class="secondary note">{{ t.wizard.deviceWillReappear }}</p>
          <p v-if="wizard.busy" class="secondary note" data-testid="wizard-tcpip-progress">{{ t.wizard.waitReappear }}</p>
          <p v-if="usbOptions.length === 0" class="warn note">{{ t.wizard.noUsbDevice }}</p>
        </a-form>
      </template>

      <!-- 连接步：配对码 / 二维码 / TCP 端口的第 ② 步，已知地址的唯一步 -->
      <a-form v-if="showConnectForm" layout="vertical" data-testid="wizard-connect-form">
        <a-form-item :label="t.wizard.host" required v-bind="fieldProps('host')">
          <a-input v-model:value="wizard.connectHost" :placeholder="t.wizard.hostPlaceholder" :disabled="wizard.busy" data-testid="wizard-connect-host" />
        </a-form-item>
        <a-form-item :label="t.wizard.connectPort" required v-bind="fieldProps('port')">
          <a-input-number
            v-model:value="wizard.connectPort"
            :min="1"
            :max="65535"
            :precision="0"
            class="w-full"
            :placeholder="t.wizard.connectPortPlaceholder"
            :disabled="wizard.busy"
            data-testid="wizard-connect-port"
          />
        </a-form-item>
        <p v-if="wizard.portFound" class="found note" data-testid="wizard-port-found">{{ t.wizard.connectPortFound }}</p>
        <a-form-item v-if="wizard.method === 'code' || wizard.method === 'qr'" :label="t.wizard.alias">
          <a-input v-model:value="wizard.alias" :maxlength="32" :disabled="wizard.busy" data-testid="wizard-alias" />
        </a-form-item>
        <a-form-item v-if="wizard.method === 'direct'" :label="t.wizard.connectionMode">
          <a-select :value="wizard.directMode" :options="modeOptions" :disabled="wizard.busy" data-testid="wizard-direct-mode" @change="onDirectModeChange" />
          <p class="secondary note" data-testid="wizard-direct-mode-hint">{{ t.wizard.directModeHint[wizard.directMode] }}</p>
        </a-form-item>
      </a-form>

      <div class="wizard__footer">
        <span class="secondary wizard__progress">
          <DictTag v-if="isPairingMethod(wizard.method)" :dict="pairingMethod" :code="wizard.method" class="wizard__method" />
          <span>{{ t.wizard.progress }}: {{ progressText }}</span>
        </span>
        <a-space>
          <a-button data-testid="wizard-close" @click="wizard.close()">{{ t.common.cancel }}</a-button>
          <a-button v-if="showBack" data-testid="wizard-back" @click="wizard.back()">{{ t.common.back }}</a-button>
          <a-button type="primary" :loading="wizard.busy" data-testid="wizard-primary" @click="wizard.primary">{{ primaryText }}</a-button>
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
.wizard__alert {
  margin: 0;
}
.wizard__progress {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.wizard__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.note {
  margin: 0;
  font-size: 12px;
}
.warn {
  color: var(--adb-warning);
}
.found {
  color: var(--adb-success);
}
.qr {
  display: flex;
  gap: 20px;
  align-items: flex-start;
}
.qr__placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 220px;
  height: 220px;
  flex: none;
  background: var(--adb-bg-container);
  border: 1px solid var(--adb-border);
  border-radius: 4px;
}
.qr__side {
  flex: 1;
  min-width: 0;
}
.qr__hint {
  margin: 0 0 12px;
}
.qr__countdown {
  margin: 0;
  font-size: 12px;
}
</style>
