<script setup lang="ts">
// 侧栏（PageSpec 1.2 / 4.1）：品牌 + 设备列表（紧凑）+ 添加无线 + 控制台 / 协同 / 其他导航 + 底部环境指示。
// 设备列表与整页 DevicesView 共用 useDevicesStore（adb 是事实源，只镜像广播）。
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { message } from 'ant-design-vue';
import {
  AlignLeftOutlined,
  AppstoreOutlined,
  CodeOutlined,
  HistoryOutlined,
  MobileOutlined,
  MoreOutlined,
  PictureOutlined,
  PlusOutlined,
  RobotOutlined,
  SettingOutlined,
  UsbOutlined,
  WifiOutlined,
} from '@ant-design/icons-vue';
import type { Device } from '../../../shared/types';
import { disconnectDevice, switchUsb } from '@/api/devices';
import logoUrl from '@/assets/logo.svg';
import AddWirelessDialog from '@/components/AddWirelessDialog.vue';
import DictTag from '@/components/DictTag.vue';
import { deviceState } from '@/constants/dict';
import { t } from '@/locales/zh-CN';
import { useActivityStore } from '@/stores/activity';
import { useDevicesStore } from '@/stores/devices';
import { useEnvStore } from '@/stores/env';
import { useWizardStore } from '@/stores/wizard';
import { parseHostPort } from '@/utils/format';
import { errorText, switchedButNotSaved } from '@/locales/zh-CN';

const route = useRoute();
const router = useRouter();
const devices = useDevicesStore();
const env = useEnvStore();
const activity = useActivityStore();
const wizard = useWizardStore();

const consoleItems = [
  { path: '/console', label: t.nav.screenshot, icon: PictureOutlined },
  { path: '/apps', label: t.nav.apps, icon: AppstoreOutlined },
  { path: '/files', label: t.nav.files, icon: MobileOutlined },
  { path: '/terminal', label: t.nav.terminal, icon: CodeOutlined },
  { path: '/logs', label: t.nav.logs, icon: AlignLeftOutlined },
];
const collabItems = [
  { path: '/activity', label: t.nav.activity, icon: HistoryOutlined },
  { path: '/mcp', label: t.nav.mcp, icon: RobotOutlined },
];
const otherItems = [{ path: '/settings', label: t.nav.settings, icon: SettingOutlined }];

const isActive = (path: string): boolean => (path === '/devices' ? route.path.startsWith('/devices') : route.path === path);
const unreadBadge = computed(() => (activity.unread > 0 ? (activity.unread > 99 ? 99 : activity.unread) : 0));

async function onSelect(d: Device): Promise<void> {
  if (d.serial === devices.currentSerial) return;
  const r = await devices.select(d.serial);
  if (!r.ok && r.error.code === 'CFG_WRITE_FAILED') void message.warning(switchedButNotSaved);
}

async function onMenu(key: string | number, d: Device): Promise<void> {
  const action = String(key);
  if (action === 'current') {
    await onSelect(d);
    return;
  }
  if (action === 'detail') {
    void router.push(`/devices/${encodeURIComponent(d.serial)}`);
    return;
  }
  if (action === 'disconnect') {
    const hp = parseHostPort(d.serial);
    if (!hp) return;
    const r = await disconnectDevice(hp);
    if (r.ok) void message.success(t.devices.disconnected(`${hp.host}:${hp.port}`));
    else void message.error(errorText(r.error));
    return;
  }
  if (action === 'usb') {
    const r = await switchUsb(d.serial);
    if (r.ok) void message.success(t.devices.switchedUsb);
    else void message.error(errorText(r.error));
  }
}
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar__brand">
      <img class="sidebar__logo" :src="logoUrl" alt="" width="26" height="26" />
      <span class="sidebar__name">{{ t.app.title }}</span>
    </div>

    <section class="sidebar__section">
      <header class="sidebar__head">
        <span>{{ t.nav.devices }}</span>
        <a-button type="text" size="small" data-testid="sidebar-add-wireless" @click="wizard.show()">
          <template #icon><PlusOutlined /></template>
          {{ t.nav.addWireless }}
        </a-button>
      </header>
      <div v-if="devices.listError" class="sidebar__error">{{ devices.listError }}</div>
      <div class="sidebar__devices">
        <div
          v-for="d in devices.devices"
          :key="d.serial"
          class="dev"
          :class="{ 'dev--active': d.serial === devices.currentSerial }"
          data-testid="sidebar-device"
          @click="onSelect(d)"
        >
          <DictTag :dict="deviceState" :code="d.state" />
          <div class="dev__main">
            <div class="dev__name ellipsis">{{ devices.displayName(d) }}</div>
            <div class="dev__serial mono ellipsis">{{ d.serial }}</div>
            <div v-if="d.state === 'unauthorized'" class="dev__hint">{{ t.devices.unauthorizedHint }}</div>
          </div>
          <span v-if="activity.mcpDots[d.serial]" class="dev__dot" :title="t.console.mcpDot" />
          <component :is="d.transport === 'usb' ? UsbOutlined : WifiOutlined" class="dev__transport" />
          <a-dropdown :trigger="['click']">
            <a-button type="text" size="small" class="dev__more" data-testid="sidebar-device-menu" @click.stop>
              <template #icon><MoreOutlined /></template>
            </a-button>
            <template #overlay>
              <a-menu @click="({ key }) => onMenu(key, d)">
                <a-menu-item key="current">{{ t.devices.setAsCurrent }}</a-menu-item>
                <a-menu-item key="detail">{{ t.devices.viewDetail }}</a-menu-item>
                <a-menu-item v-if="d.transport === 'tcp'" key="disconnect">{{ t.devices.disconnect }}</a-menu-item>
                <a-menu-item v-if="d.transport === 'tcp'" key="usb">{{ t.devices.switchUsb }}</a-menu-item>
              </a-menu>
            </template>
          </a-dropdown>
        </div>
        <div v-if="devices.loaded && devices.devices.length === 0" class="sidebar__empty secondary">{{ t.devices.empty }}</div>
      </div>
    </section>

    <nav class="sidebar__nav">
      <div class="sidebar__label">{{ t.nav.console }}</div>
      <router-link v-for="item in consoleItems" :key="item.path" :to="item.path" class="nav-item" :class="{ 'nav-item--active': isActive(item.path) }" :data-testid="`nav-${item.path.slice(1)}`">
        <component :is="item.icon" />
        <span>{{ item.label }}</span>
      </router-link>
      <div class="sidebar__label">{{ t.nav.collab }}</div>
      <router-link v-for="item in collabItems" :key="item.path" :to="item.path" class="nav-item" :class="{ 'nav-item--active': isActive(item.path) }" :data-testid="`nav-${item.path.slice(1)}`">
        <component :is="item.icon" />
        <span>{{ item.label }}</span>
        <a-badge v-if="item.path === '/activity' && unreadBadge > 0" :count="unreadBadge" :overflow-count="99" class="nav-item__badge" />
      </router-link>
      <div class="sidebar__label">{{ t.nav.others }}</div>
      <router-link v-for="item in otherItems" :key="item.path" :to="item.path" class="nav-item" :class="{ 'nav-item--active': isActive(item.path) }" :data-testid="`nav-${item.path.slice(1)}`">
        <component :is="item.icon" />
        <span>{{ item.label }}</span>
      </router-link>
    </nav>

    <footer class="sidebar__footer">
      <router-link to="/settings" class="footer-item" :class="{ 'footer-item--bad': !env.envOk }" data-testid="sidebar-env">
        <span class="footer-dot" :class="env.envOk ? 'footer-dot--ok' : 'footer-dot--bad'" />
        <span class="ellipsis">{{ env.envOk ? t.nav.envOk : t.nav.envMissing }}</span>
      </router-link>
      <div class="footer-item secondary">
        <span>{{ t.nav.agentsOnline(env.hub?.connections ?? 0) }}</span>
      </div>
      <div v-if="devices.tracking === 'untracked'" class="footer-item footer-item--bad">{{ t.devices.untracked }}</div>
    </footer>

    <AddWirelessDialog />
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--adb-sidebar-width);
  flex: 0 0 var(--adb-sidebar-width);
  display: flex;
  flex-direction: column;
  background: var(--adb-bg-elevated);
  border-right: 1px solid var(--adb-border);
  min-height: 0;
}
.sidebar__brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px 10px;
}
.sidebar__logo {
  display: block;
  flex: none;
  width: 26px;
  height: 26px;
}
.sidebar__name {
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.2px;
}
.sidebar__section {
  padding: 0 8px;
}
.sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  color: var(--adb-text-secondary);
  font-size: 12px;
}
.sidebar__error {
  padding: 6px 8px;
  color: var(--adb-error);
  font-size: 12px;
}
.sidebar__devices {
  max-height: 36vh;
  overflow-y: auto;
}
.sidebar__empty {
  padding: 8px;
  font-size: 12px;
}
.dev {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 4px;
  cursor: pointer;
}
.dev:hover {
  background: var(--adb-bg-hover);
}
.dev--active {
  background: var(--adb-primary-soft-bg);
}
.dev__main {
  flex: 1;
  min-width: 0;
}
.dev__name {
  font-weight: 500;
}
.dev__serial {
  color: var(--adb-text-secondary);
}
.dev__hint {
  color: var(--adb-warning);
  font-size: 12px;
}
.dev__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--adb-purple-soft);
  flex: 0 0 8px;
}
.dev__transport {
  color: var(--adb-text-secondary);
}
.dev__more {
  flex: 0 0 auto;
}
.sidebar__nav {
  flex: 1;
  padding: 8px;
  min-height: 0;
  overflow-y: auto;
}
.sidebar__label {
  padding: 8px 8px 4px;
  color: var(--adb-text-secondary);
  font-size: 12px;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border-radius: 4px;
  color: var(--adb-text);
  text-decoration: none;
}
.nav-item:hover {
  background: var(--adb-bg-hover);
  color: var(--adb-text);
}
.nav-item--active {
  background: var(--adb-primary-soft-bg);
  color: var(--adb-primary);
}
.nav-item__badge {
  margin-left: auto;
}
.sidebar__footer {
  border-top: 1px solid var(--adb-border);
  padding: 8px 16px;
  font-size: 12px;
}
.footer-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  color: var(--adb-text);
  text-decoration: none;
}
.footer-item--bad {
  color: var(--adb-warning);
}
.footer-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.footer-dot--ok {
  background: var(--adb-success);
}
.footer-dot--bad {
  background: var(--adb-warning);
}
</style>
