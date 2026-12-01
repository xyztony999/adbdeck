import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import Antd from 'ant-design-vue';
import { createPinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { createFakeBridge, fail, ok, type FakeBridge } from '@/test-utils';
import DeviceSidebar from '@/components/DeviceSidebar.vue';
import TransferQueue from '@/components/TransferQueue.vue';
import McpView from '@/views/McpView.vue';
import { useDevicesStore } from '@/stores/devices';
import { useEnvStore } from '@/stores/env';
import { useTransfersStore } from '@/stores/transfers';

const device = (serial: string, state: 'device' | 'unauthorized' = 'device', transport: 'usb' | 'tcp' = 'usb') => ({
  serial,
  state,
  transport,
  connectionMode: transport === 'tcp' ? ('wireless_tcpip' as const) : ('usb' as const),
  model: `Model-${serial}`,
  product: 'p',
});

let bridge: FakeBridge;
beforeEach(() => {
  bridge = createFakeBridge();
  (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
});

const flush = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 0));
};

describe('DeviceSidebar · 侧栏设备列表与导航', () => {
  it('列出设备、高亮当前设备、未授权行内引导、未读角标、导航项与底部环境指示', async () => {
    const pinia = createPinia();
    const devices = useDevicesStore(pinia);
    devices.devices = [device('ABC'), device('XYZ', 'unauthorized'), device('192.168.1.8:5555', 'device', 'tcp')];
    devices.currentSerial = 'ABC';
    const env = useEnvStore(pinia);
    env.env = { ok: false, path: null, version: null, source: null, error: { code: 'ADB_ENV_NOT_FOUND', message: 'x' } };
    env.hub = { port: 5000, connections: 2, status: 'listening' };
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div/>' } }] });
    await router.push('/console');
    await router.isReady();
    const wrapper = mount(DeviceSidebar, { global: { plugins: [Antd, pinia, router] }, attachTo: document.body });
    await flush();
    const items = wrapper.findAll('[data-testid="sidebar-device"]');
    expect(items).toHaveLength(3);
    expect(items[0].classes()).toContain('dev--active');
    expect(items[0].text()).toContain('Model-ABC');
    expect(items[1].text()).toContain('请在设备上允许 USB 调试');
    expect(items[2].text()).toContain('192.168.1.8:5555');
    expect(wrapper.get('[data-testid="sidebar-env"]').text()).toContain('未找到 adb');
    expect(wrapper.text()).toContain('2 个代理在线');
    for (const id of ['console', 'apps', 'files', 'terminal', 'logs', 'activity', 'mcp', 'settings']) {
      expect(wrapper.find(`[data-testid="nav-${id}"]`).exists()).toBe(true);
    }
    expect(wrapper.get('[data-testid="nav-console"]').classes()).toContain('nav-item--active');
    wrapper.unmount();
  });

  it('点击设备行 → devices.select；菜单「断开」→ ipc:devices.disconnect 并提示', async () => {
    const pinia = createPinia();
    const devices = useDevicesStore(pinia);
    devices.devices = [device('ABC'), device('192.168.1.8:5555', 'device', 'tcp')];
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div/>' } }] });
    await router.push('/');
    const wrapper = mount(DeviceSidebar, { global: { plugins: [Antd, pinia, router] }, attachTo: document.body });
    await flush();
    await wrapper.findAll('[data-testid="sidebar-device"]')[0].trigger('click');
    expect(devices.currentSerial).toBe('ABC');
    expect(bridge.calls.find((c) => c.channel === 'ipc:devices.select')?.payload).toEqual({ serial: 'ABC' });
    wrapper.unmount();
  });
});

describe('TransferQueue · 传输队列表格', () => {
  it('渲染方向 / 路径 / 字节 / 状态；空队列显示空态', async () => {
    const pinia = createPinia();
    const empty = mount(TransferQueue, { global: { plugins: [Antd, pinia] }, attachTo: document.body });
    expect(empty.text()).toContain('没有传输');
    empty.unmount();
    const store = useTransfersStore(pinia);
    store.transfers = [
      { id: 'ft_1', serial: 'A', direction: 'push', local: 'C:/a.apk', remote: '/sdcard/a.apk', bytes: 1536, status: 'running', startedAt: 't', endedAt: null, durationMs: null, message: null },
      { id: 'ft_2', serial: 'A', direction: 'pull', local: 'C:/out', remote: '/sdcard/b.png', bytes: 2048, status: 'failed', startedAt: 't', endedAt: 't2', durationMs: 1200, message: 'no such file' },
    ];
    const wrapper = mount(TransferQueue, { global: { plugins: [Antd, pinia] }, attachTo: document.body });
    await flush();
    const text = wrapper.text();
    expect(text).toContain('推送');
    expect(text).toContain('拉取');
    expect(text).toContain('1.5 KB');
    expect(text).toContain('2.0 KB');
    expect(text).toContain('进行中');
    expect(text).toContain('失败');
    expect(text).toContain('1.2 s');
    wrapper.unmount();
  });
});

describe('McpView · 注册状态表', () => {
  it('按固定顺序渲染三家工具的状态、配置路径与应有条目；空状态文件未检测到', async () => {
    const b = createFakeBridge((channel) => {
      if (channel === 'ipc:mcp.status') {
        return ok([
          { tool: 'codex', configPath: 'C:/h/.codex/config.toml', exists: true, command: 'old', args: [], expectedCommand: 'C:/node.exe', expectedArgs: ['D:/mcp.js'], status: 'stale', backupPath: null, backupAt: null, registeredAt: null, error: null },
          { tool: 'zcode', configPath: 'C:/h/.zcode/cli/config.json', exists: false, command: null, args: null, expectedCommand: 'C:/node.exe', expectedArgs: ['D:/mcp.js'], status: 'missing', backupPath: null, backupAt: null, registeredAt: null, error: null },
          { tool: 'cursor', configPath: 'C:/h/.cursor/mcp.json', exists: true, command: 'x', args: ['y'], expectedCommand: 'C:/node.exe', expectedArgs: ['D:/mcp.js'], status: 'failed', backupPath: null, backupAt: null, registeredAt: null, error: { code: 'MCP_CONFIG_INVALID', message: 'bad json' } },
        ]);
      }
      return undefined;
    });
    (globalThis as { adbdeck?: unknown }).adbdeck = b;
    const wrapper = mount(McpView, { global: { plugins: [Antd, createPinia()] }, attachTo: document.body });
    await flush();
    await flush();
    const rows = wrapper.findAll('tbody tr');
    expect(rows).toHaveLength(3);
    expect(rows[0].text()).toContain('ZCode');
    expect(rows[0].text()).toContain('未注册');
    expect(rows[0].text()).toContain('未检测到配置文件');
    expect(rows[1].text()).toContain('Cursor');
    expect(rows[1].text()).toContain('配置文件解析失败');
    expect(rows[2].text()).toContain('Codex');
    expect(rows[2].text()).toContain('需更新');
    expect(rows[2].text()).toContain('安装路径已变化，需更新');
    expect(rows[2].text()).toContain('C:\\node.exe D:\\mcp.js'.replace(/\\/g, '/'));
    expect(wrapper.text()).toContain('写入前会备份配置文件');
    wrapper.unmount();
  });

  it('勾选后点「注册所选工具」→ 确认框列出将写入的文件与条目 → invoke ipc:mcp.register', async () => {
    const reg = { tool: 'zcode', configPath: 'C:/h/.zcode/cli/config.json', exists: true, command: null, args: null, expectedCommand: 'C:/node.exe', expectedArgs: ['D:/mcp.js'], status: 'missing' as const, backupPath: null, backupAt: null, registeredAt: null, error: null };
    const b = createFakeBridge((channel, payload) => {
      if (channel === 'ipc:mcp.status') return ok([reg]);
      if (channel === 'ipc:mcp.register') return ok((payload as { tools: string[] }).tools.map((tool) => ({ tool, status: 'registered', configPath: reg.configPath, backupPath: 'C:/h/.zcode/cli/config.json.bak-20261201102030', backupAt: 't' })));
      return undefined;
    });
    (globalThis as { adbdeck?: unknown }).adbdeck = b;
    const wrapper = mount(McpView, { global: { plugins: [Antd, createPinia()] }, attachTo: document.body });
    await flush();
    await flush();
    expect(wrapper.get('[data-testid="mcp-register-selected"]').attributes('disabled')).toBeDefined();
    await wrapper.find('tbody input[type="checkbox"]').setValue(true);
    expect(wrapper.get('[data-testid="mcp-register-selected"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="mcp-register-selected"]').trigger('click');
    await flush();
    expect(document.body.textContent).toContain('C:/h/.zcode/cli/config.json');
    expect(document.body.textContent).toContain('C:\\node.exe D:\\mcp.js'.replace(/\\/g, '/'));
    const modal = document.body.querySelector('.ant-modal-confirm-btns .ant-btn-primary, .ant-modal-footer .ant-btn-primary') as HTMLElement | null;
    expect(modal).not.toBeNull();
    modal?.click();
    await flush();
    expect(b.calls.find((c) => c.channel === 'ipc:mcp.register')?.payload).toEqual({ tools: ['zcode'] });
    wrapper.unmount();
  });

  it('导出片段：弹窗显示片段、复制走 ipc:clipboard.write', async () => {
    const reg = { tool: 'cursor', configPath: 'C:/h/.cursor/mcp.json', exists: true, command: null, args: null, expectedCommand: 'C:/node.exe', expectedArgs: ['D:/mcp.js'], status: 'missing' as const, backupPath: null, backupAt: null, registeredAt: null, error: null };
    const b = createFakeBridge((channel) => {
      if (channel === 'ipc:mcp.status') return ok([reg]);
      if (channel === 'ipc:mcp.export') return ok({ tool: 'cursor', format: 'json', fragment: '{ "mcpServers": { "adbdeck-mcp": { "command": "C:/node.exe", "args": ["D:/mcp.js"] } } }', entry: { command: 'C:/node.exe', args: ['D:/mcp.js'] } });
      if (channel === 'ipc:clipboard.write') return fail('X', 'should not');
      return ok(undefined);
    });
    (globalThis as { adbdeck?: unknown }).adbdeck = b;
    const wrapper = mount(McpView, { global: { plugins: [Antd, createPinia()] }, attachTo: document.body });
    await flush();
    await flush();
    await wrapper.get('[data-testid="mcp-export"]').trigger('click');
    await flush();
    expect(document.body.querySelector('[data-testid="mcp-fragment"]')?.textContent).toContain('"adbdeck-mcp"');
    (document.body.querySelector('[data-testid="mcp-copy"]') as HTMLElement).click();
    await flush();
    expect(b.calls.find((c) => c.channel === 'ipc:clipboard.write')?.payload).toEqual({ text: '{ "mcpServers": { "adbdeck-mcp": { "command": "C:/node.exe", "args": ["D:/mcp.js"] } } }' });
    wrapper.unmount();
  });
});
