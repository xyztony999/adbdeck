<script setup lang="ts">
// 侧栏（PageSpec 1.2 / 4.1）：设备列表（紧凑）+ 已配对设备（常驻）+ 控制台 / 协同 / 其他导航 + 底部环境指示。
// 设备列表与整页 DevicesView 共用 useDevicesStore（adb 是事实源，只镜像广播）。
// 视觉沿用 engine 工作台的静语系（ADR-017）：无框；在线设备只打状态点，需要处理的状态才出标签；
// 当前设备 = 弱底 + 左缘强调条；品牌标识已上移到标题栏。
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
  RobotOutlined,
  SettingOutlined,
  UsbOutlined,
  WifiOutlined,
} from '@ant-design/icons-vue';
import type { Device } from '../../../shared/types';
import { disconnectDevice, switchUsb } from '@/api/devices';
import PairDeviceDialog from '@/components/PairDeviceDialog.vue';
import PairedDevicesList from '@/components/PairedDevicesList.vue';
import { deviceState, labelOf } from '@/constants/dict';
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
    <section class="sidebar__section">
      <header class="sidebar__head"><span>{{ t.nav.devices }}</span></header>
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
          <!-- 状态点（不占行宽）：在线绿、未授权琥珀、连接中 / Recovery 蓝、离线灰；文字靠 title 与第二行提示 -->
          <span class="dev__presence" :class="`dev__presence--${d.state}`" :title="labelOf(deviceState, d.state)" />
          <div class="dev__main">
            <div class="dev__name ellipsis" :title="devices.displayName(d)">{{ devices.displayName(d) }}</div>
            <!-- 未授权时第二行直接给处理提示（比序列号更急） -->
            <div v-if="d.state === 'unauthorized'" class="dev__hint">{{ t.devices.unauthorizedHint }}</div>
            <div v-else class="dev__serial mono ellipsis">{{ d.serial }}</div>
          </div>
          <span v-if="activity.mcpDots[d.serial]" class="dev__mcp" :title="t.console.mcpDot" />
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

    <PairedDevicesList />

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
      <div class="footer-item">
        <span class="ellipsis">{{ t.nav.agentsOnline(env.hub?.connections ?? 0) }}</span>
      </div>
      <div v-if="devices.tracking === 'untracked'" class="footer-item footer-item--bad">{{ t.devices.untracked }}</div>
    </footer>

    <PairDeviceDialog />
  </aside>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex: 0 0 var(--adb-sidebar-width);
  flex-direction: column;
  width: var(--adb-sidebar-width);
  min-height: 0;
  background: var(--adb-bg);
  border-right: 1px solid var(--adb-border);
}
.sidebar__section {
  flex: none;
  padding: 0 8px;
}
.sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  padding: 0 8px;
  color: var(--adb-text-secondary);
  font-size: var(--adb-fs-xs);
}
.sidebar__error {
  padding: 4px 8px 8px;
  color: var(--adb-error);
  font-size: var(--adb-fs-xs);
}
.sidebar__devices {
  max-height: 34vh;
  overflow-y: auto;
}
.sidebar__empty {
  padding: 2px 8px 10px;
  font-size: var(--adb-fs-xs);
  line-height: 1.6;
}
.dev {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 5px 4px 5px 14px;
  border-radius: var(--adb-radius);
  cursor: pointer;
  transition: background 0.15s;
}
.dev:hover {
  background: var(--adb-bg-elevated);
}
.dev--active {
  background: var(--adb-primary-soft-bg);
}
/* 当前设备：左缘强调条（蓝本激活 tab 的指示条） */
.dev--active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 9px;
  bottom: 9px;
  width: 2px;
  border-radius: 2px;
  background: var(--adb-primary);
}
.dev__presence {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--adb-text-tertiary);
}
.dev__presence--device {
  background: var(--adb-success);
}
.dev__presence--unauthorized {
  background: var(--adb-warning);
}
.dev__presence--connecting,
.dev__presence--recovery {
  background: var(--adb-info);
}
.dev__main {
  flex: 1;
  min-width: 0;
}
.dev__name {
  line-height: 1.45;
}
.dev--active .dev__name {
  font-weight: 600;
}
.dev__serial {
  line-height: 1.4;
  color: var(--adb-text-secondary);
}
.dev__hint {
  color: var(--adb-warning);
  font-size: var(--adb-fs-xs);
  line-height: 1.4;
}
/* 代理截图圆点：MCP 紫（品牌 violet） */
.dev__mcp {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--adb-purple-soft);
}
.dev__transport {
  flex: none;
  color: var(--adb-text-tertiary);
  font-size: 12px;
}
/* 行菜单：悬停 / 当前 / 键盘聚焦时出现 */
.dev__more {
  flex: none;
  color: var(--adb-text-secondary);
  opacity: 0;
  transition: opacity 0.15s;
}
.dev:hover .dev__more,
.dev--active .dev__more,
.dev__more:focus-visible {
  opacity: 1;
}
.sidebar__nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 4px;
}
.sidebar__label {
  padding: 7px 8px 2px;
  color: var(--adb-text-secondary);
  font-size: var(--adb-fs-xs);
}
/* 导航项 30px：默认窗口（800 高）下三组导航 + 底部状态一屏放得完，不出滚动条 */
.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--adb-radius);
  color: var(--adb-text-secondary);
}
.nav-item .anticon {
  color: var(--adb-text-tertiary);
  font-size: 14px;
}
.nav-item:hover {
  background: var(--adb-bg-elevated);
  color: var(--adb-text);
}
.nav-item:hover .anticon {
  color: var(--adb-text-secondary);
}
.nav-item--active {
  background: var(--adb-bg-elevated);
  color: var(--adb-text);
  font-weight: 600;
}
.nav-item--active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 2px;
  border-radius: 2px;
  background: var(--adb-primary);
}
.nav-item--active .anticon {
  color: var(--adb-text);
}
.nav-item__badge {
  margin-left: auto;
}
.sidebar__footer {
  flex: none;
  padding: 8px 16px 10px;
  border-top: 1px solid var(--adb-border);
  font-size: var(--adb-fs-xs);
}
.footer-item {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 22px;
  color: var(--adb-text-secondary);
}
.footer-item:hover {
  color: var(--adb-text);
}
.footer-item--bad,
.footer-item--bad:hover {
  color: var(--adb-warning);
}
.footer-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.footer-dot--ok {
  background: var(--adb-success);
}
.footer-dot--bad {
  background: var(--adb-warning);
}
</style>
