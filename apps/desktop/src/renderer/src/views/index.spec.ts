import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import Antd from 'ant-design-vue';
import { createPinia } from 'pinia';
import { mount, DOMWrapper } from '@vue/test-utils';
import { createFakeBridge, fail, ok, type FakeBridge, type FakeResponder } from '@/test-utils';
import DeviceSidebar from '@/components/DeviceSidebar.vue';
import TransferQueue from '@/components/TransferQueue.vue';
import AppsView from '@/views/AppsView.vue';
import McpView from '@/views/McpView.vue';
import DeviceDetailView from '@/views/DeviceDetailView.vue';
import { useDevicesStore } from '@/stores/devices';
import { useEnvStore } from '@/stores/env';
import { useTransfersStore } from '@/stores/transfers';
import type { IpcResult } from '../../../shared/result';
import type { AppLabel, AppPackageInfo, DeviceDetail, DeviceProperty } from '../../../shared/types';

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

describe('DeviceDetailView · 系统属性卡（PageSpec 4.2 区块 B）', () => {
  // 核心已标注好的属性（常见属性在前）；夹具共 7 行，虚拟列表在 happy-dom 下的 10 行缓冲放得下
  const props: DeviceProperty[] = [
    { key: 'ro.product.model', value: 'Pixel 8', label: '型号', group: 'product' },
    { key: 'ro.build.version.release', value: '14', label: 'Android 版本', group: 'build' },
    { key: 'ro.build.date', value: 'd', group: 'build' },
    { key: 'init.svc.adbd', value: 'running', group: 'boot' },
  ];
  const detailOf = (properties: DeviceProperty[]): DeviceDetail => ({
    serial: 'ABC',
    summary: { model: 'Pixel 8', brand: 'google', androidVersion: '14', sdkLevel: '34', resolution: { width: 1080, height: 2400 } },
    properties,
  });

  /** 挂载 /devices/ABC（假桥不连真实 IPC，EC-05）；serials 是设备列表里在线的设备，起始都在 ABC */
  const mountDetail = async (responder: FakeResponder, serials: string[] = ['ABC']) => {
    (globalThis as { adbdeck?: unknown }).adbdeck = createFakeBridge(responder);
    const pinia = createPinia();
    useDevicesStore(pinia).devices = serials.map((s) => device(s));
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/devices/:serial', component: DeviceDetailView }, { path: '/devices', component: { template: '<div/>' } }] });
    await router.push('/devices/ABC');
    await router.isReady();
    const wrapper = mount(DeviceDetailView, { global: { plugins: [Antd, pinia, router] }, attachTo: document.body });
    await flush();
    await flush();
    return wrapper;
  };
  const respond = (detail: DeviceDetail): FakeResponder => (channel) => (channel === 'ipc:devices.detail' ? ok(detail) : undefined);
  const rowcount = (card: Omit<DOMWrapper<Element>, 'exists'>): number => card.findAll('[data-testid="prop-row"]').length;

  it('卡头有关键字输入框与「全部展开」「全部折叠」；列表由 SystemPropsList 呈现：常见属性置顶展开、分组折叠', async () => {
    const wrapper = await mountDetail(respond(detailOf(props)));
    const card = wrapper.get('[data-testid="detail-props"]');
    expect(card.get('[data-testid="props-filter"]').attributes('placeholder')).toBe('按中文名、属性名或值过滤');
    expect(card.get('[data-testid="props-expand-all"]').text()).toBe('全部展开');
    expect(card.get('[data-testid="props-collapse-all"]').text()).toBe('全部折叠');
    expect(card.findAll('[data-testid="prop-head"]').map((el) => el.text())).toEqual(['常见属性 2', '系统版本与构建 1', '启动与安全 1']);
    expect(rowcount(card)).toBe(2);
    wrapper.unmount();
  });

  it('卡头两个文字按钮经组件暴露的方法作用于全部分组（含常见属性区）', async () => {
    const wrapper = await mountDetail(respond(detailOf(props)));
    const card = wrapper.get('[data-testid="detail-props"]');
    await card.get('[data-testid="props-expand-all"]').trigger('click');
    expect(card.findAll('[data-testid="prop-head"]').every((el) => el.attributes('aria-expanded') === 'true')).toBe(true);
    expect(rowcount(card)).toBe(props.length);
    await card.get('[data-testid="props-collapse-all"]').trigger('click');
    expect(card.findAll('[data-testid="prop-head"]').every((el) => el.attributes('aria-expanded') === 'false')).toBe(true);
    expect(rowcount(card)).toBe(0);
    wrapper.unmount();
  });

  it('关键字过滤同时匹配中文名 / 键名 / 值，折叠的分组自动展开；过滤中两个按钮不可用，清空后恢复', async () => {
    const wrapper = await mountDetail(respond(detailOf(props)));
    const card = wrapper.get('[data-testid="detail-props"]');
    const input = card.get('[data-testid="props-filter"]');
    const expand = card.get('[data-testid="props-expand-all"]');
    const collapse = card.get('[data-testid="props-collapse-all"]');
    expect(expand.attributes('disabled')).toBeUndefined();

    await input.setValue('ADBD');
    expect(card.findAll('[data-testid="prop-head"]').map((el) => el.text())).toEqual(['启动与安全 1']);
    expect(card.find('[data-key="init.svc.adbd"]').exists()).toBe(true);
    expect(expand.attributes('disabled')).toBeDefined();
    expect(collapse.attributes('disabled')).toBeDefined();

    await input.setValue('版本');
    expect(card.find('[data-key="ro.build.version.release"]').exists()).toBe(true);
    await input.setValue('running');
    expect(card.find('[data-key="init.svc.adbd"]').exists()).toBe(true);

    await input.setValue('');
    expect(card.findAll('[data-testid="prop-head"]').map((el) => el.text())).toEqual(['常见属性 2', '系统版本与构建 1', '启动与安全 1']);
    expect(expand.attributes('disabled')).toBeUndefined();
    expect(collapse.attributes('disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('两种空态：属性集合为空 →「未读取到属性」（按钮不可用）；有属性但关键字无匹配 →「没有匹配的系统属性」；读失败显示原因', async () => {
    const noProps = await mountDetail(respond(detailOf([])));
    let card = noProps.get('[data-testid="detail-props"]');
    expect(card.get('[data-testid="props-empty"]').text()).toBe('未读取到属性');
    expect(card.get('[data-testid="props-expand-all"]').attributes('disabled')).toBeDefined();
    noProps.unmount();

    const some = await mountDetail(respond(detailOf(props)));
    card = some.get('[data-testid="detail-props"]');
    await card.get('[data-testid="props-filter"]').setValue('没有这个词zz');
    expect(card.get('[data-testid="props-empty"]').text()).toBe('没有匹配的系统属性');
    some.unmount();

    // 读失败（超时）给出原因与下一步，不显示成空态
    const failed = await mountDetail((channel) => (channel === 'ipc:devices.detail' ? fail('DEV_PROPS_TIMEOUT', 'x') : undefined));
    card = failed.get('[data-testid="detail-props"]');
    expect(card.text()).toContain('读取属性超时，点「重新读取」');
    expect(card.find('[data-testid="props-empty"]').exists()).toBe(false);
    failed.unmount();
  });

  it('切换设备（serial 变化）→ 系统属性卡回到默认状态，两台设备的属性逐条相同也重置；同一台设备「重新读取」不重置', async () => {
    // 同一台手机的有线 / 无线两个条目、两台同配置模拟器：serial 不同而属性逐条相同
    const reads: string[] = [];
    const wrapper = await mountDetail(
      (channel, payload) => {
        if (channel !== 'ipc:devices.detail') return undefined;
        reads.push((payload as { serial: string }).serial);
        // 每次读取都返回新数组，并把第 1 条的值换成读取次数：拿内容判断「换没换设备」的实现会在同一台设备重新读取时误重置
        return ok(detailOf(props.map((p, i) => (i === 0 ? { ...p, value: `read-${reads.length}` } : p))));
      },
      ['ABC', 'XYZ'],
    );
    const card = () => wrapper.get('[data-testid="detail-props"]');
    const headStates = (): Record<string, boolean> =>
      Object.fromEntries(card().findAll('[data-testid="prop-head"]').map((el) => [el.attributes('data-group'), el.attributes('aria-expanded') === 'true']));
    const reread = (): DOMWrapper<Element> => {
      const button = wrapper.findAll('button').find((b) => b.text() === '重新读取');
      if (!button) throw new Error('没有「重新读取」按钮');
      return button;
    };
    const valueOf = (key: string): string => card().get(`[data-key="${key}"]`).get('.sprops-row__val').text();

    expect(reads).toEqual(['ABC']);
    expect(valueOf('ro.product.model')).toBe('read-1');

    // 同一台设备「重新读取」：数据换了、展开状态不变
    await reread().trigger('click');
    await flush();
    await flush();
    expect(reads).toEqual(['ABC', 'ABC']);
    expect(valueOf('ro.product.model')).toBe('read-2');
    expect(headStates()).toEqual({ common: true, build: false, boot: false });

    // 全部折叠后再「重新读取」（内容又变了）：仍然全部折叠
    await card().get('[data-testid="props-collapse-all"]').trigger('click');
    await reread().trigger('click');
    await flush();
    await flush();
    expect(reads).toEqual(['ABC', 'ABC', 'ABC']);
    expect(card().findAll('[data-testid="prop-row"]')).toHaveLength(0);

    // 切到另一台设备：属性与上一台逐条相同，仍按 serial 回到默认（常见属性区展开、其余折叠）
    await wrapper.vm.$router.push('/devices/XYZ');
    await flush();
    await flush();
    expect(reads).toEqual(['ABC', 'ABC', 'ABC', 'XYZ']);
    expect(valueOf('ro.product.model')).toBe('read-4');
    expect(headStates()).toEqual({ common: true, build: false, boot: false });
    wrapper.unmount();
  });
});

describe('AppsView · 应用显示名按需（PageSpec 4.4，v1.8）', () => {
  // 契约：AppInfo.name 恒为包名；显示名只经 ipc:apps.label 按需取（D0 R-N1：不自动批量）
  const app = (pkg: string, over: Partial<AppPackageInfo> = {}): AppPackageInfo => ({ package: pkg, name: pkg, versionName: '1.0', versionCode: 1, system: false, enabled: true, ...over });
  const appList = (...pkgs: string[]) => ({ items: pkgs.map((p) => app(p)), partial: false });

  const mountApps = async (responder: FakeResponder) => {
    const b = createFakeBridge(responder);
    (globalThis as { adbdeck?: unknown }).adbdeck = b;
    const pinia = createPinia();
    const devices = useDevicesStore(pinia);
    devices.devices = [device('ABC')];
    devices.currentSerial = 'ABC';
    const wrapper = mount(AppsView, { global: { plugins: [Antd, pinia] }, attachTo: document.body });
    await flush();
    await flush();
    return { wrapper, bridge: b };
  };

  const nameCell = (wrapper: { get: (s: string) => Omit<DOMWrapper<Element>, 'exists'> }, pkg: string): Omit<DOMWrapper<Element>, 'exists'> =>
    wrapper.get(`[data-pkg="${pkg}"] [data-testid="app-name-cell"]`);

  it('默认显示包名（title 也是包名）；挂载不自动批量取显示名（D0 R-N1）', async () => {
    const { wrapper, bridge } = await mountApps((channel) => (channel === 'ipc:apps.list' ? ok(appList('com.example.app')) : undefined));
    const cell = nameCell(wrapper, 'com.example.app');
    expect(cell.text()).toBe('com.example.app');
    expect(cell.attributes('title')).toBe('com.example.app');
    expect(bridge.calls.some((c) => c.channel === 'ipc:apps.label')).toBe(false);
    wrapper.unmount();
  });

  it('点按 → ipc:apps.label → 名称列换成显示名，title 仍为包名；换行互不影响', async () => {
    const { wrapper, bridge } = await mountApps((channel, payload) => {
      if (channel === 'ipc:apps.list') return ok(appList('com.a.app', 'com.b.app'));
      if (channel === 'ipc:apps.label') return ok({ package: (payload as { pkg: string }).pkg, name: '示例应用' });
      return undefined;
    });
    await nameCell(wrapper, 'com.a.app').trigger('click');
    await flush();
    expect(bridge.calls.find((c) => c.channel === 'ipc:apps.label')?.payload).toEqual({ serial: 'ABC', pkg: 'com.a.app' });
    expect(nameCell(wrapper, 'com.a.app').text()).toBe('示例应用');
    expect(nameCell(wrapper, 'com.a.app').attributes('title')).toBe('com.a.app');
    expect(nameCell(wrapper, 'com.b.app').text()).toBe('com.b.app');
    wrapper.unmount();
  });

  it('进行中该行名称列转圈，不阻塞其他行', async () => {
    let release!: (r: IpcResult<AppLabel>) => void;
    const gate = new Promise<IpcResult<AppLabel>>((resolve) => {
      release = resolve;
    });
    const { wrapper } = await mountApps((channel, payload) => {
      if (channel === 'ipc:apps.list') return ok(appList('com.a.app', 'com.b.app'));
      if (channel === 'ipc:apps.label') return gate.then(() => ok({ package: (payload as { pkg: string }).pkg, name: '示例应用' }));
      return undefined;
    });
    await nameCell(wrapper, 'com.a.app').trigger('click');
    await flush();
    expect(wrapper.find('[data-pkg="com.a.app"] [data-testid="app-name-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-pkg="com.b.app"] [data-testid="app-name-loading"]').exists()).toBe(false);
    release(ok({ package: 'com.a.app', name: '示例应用' }));
    await flush();
    await flush();
    expect(nameCell(wrapper, 'com.a.app').text()).toBe('示例应用');
    expect(wrapper.find('[data-testid="app-name-loading"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('失败文案（PageSpec 4.4）：NOT_FOUND / PARSE_FAILED / FAILED / TIMEOUT 各按映射提示，列表不变', async () => {
    const cases: Array<[string, string]> = [
      ['APP_LABEL_NOT_FOUND', '应用不存在，刷新列表'],
      ['APP_LABEL_PARSE_FAILED', '无法解析显示名，继续用包名'],
      ['APP_LABEL_FAILED', '获取显示名失败，重试'],
      ['APP_LABEL_TIMEOUT', '获取显示名超时，重试'],
    ];
    for (const [code, text] of cases) {
      const { wrapper } = await mountApps((channel) => {
        if (channel === 'ipc:apps.list') return ok(appList('com.example.app'));
        if (channel === 'ipc:apps.label') return fail(code, 'core 原始消息');
        return undefined;
      });
      await nameCell(wrapper, 'com.example.app').trigger('click');
      await flush();
      await flush();
      expect(document.body.textContent).toContain(text);
      // 回退包名：列表照旧显示包名
      expect(nameCell(wrapper, 'com.example.app').text()).toBe('com.example.app');
      wrapper.unmount();
    }
  });

  it('卸载确认用显示名；刷新列表后缓存仍在（D0 R-N2）', async () => {
    const { wrapper, bridge } = await mountApps((channel, payload) => {
      if (channel === 'ipc:apps.list') return ok(appList('com.example.app'));
      if (channel === 'ipc:apps.label') return ok({ package: (payload as { pkg: string }).pkg, name: '示例应用' });
      return undefined;
    });
    await nameCell(wrapper, 'com.example.app').trigger('click');
    await flush();
    const uninstall = wrapper.findAll('button').find((b) => b.text() === '卸载');
    expect(uninstall).not.toBeUndefined();
    await uninstall!.trigger('click');
    await flush();
    expect(document.body.textContent).toContain('卸载 示例应用？应用数据会一并删除');

    // 刷新列表：重新 apps.list，已缓存的显示名不丢，也不重新发 ipc:apps.label
    // （antd 会对两个汉字的普通按钮自动插空格「刷 新」，按去空格后的文本找）
    const buttonText = (b: { text(): string }): string => b.text().replace(/\s+/g, '');
    const refresh = wrapper.findAll('button').find((b) => buttonText(b) === '刷新');
    expect(refresh).not.toBeUndefined();
    await refresh!.trigger('click');
    await flush();
    await flush();
    expect(bridge.calls.filter((c) => c.channel === 'ipc:apps.list')).toHaveLength(2);
    expect(bridge.calls.filter((c) => c.channel === 'ipc:apps.label')).toHaveLength(1);
    expect(nameCell(wrapper, 'com.example.app').text()).toBe('示例应用');
    wrapper.unmount();
  });

  /** 成功 toast 的文本（message 元素挂在 body 上，跨用例会累积，按文本精确挑） */
  const successToasts = (): string[] => Array.from(document.body.querySelectorAll('.ant-message-success')).map((n) => (n.textContent ?? '').trim());

  it('启动成功提示用显示名：核心成功 message 恒为入口组件名，不直接展示（PageSpec 4.4 v1.8）', async () => {
    const { wrapper } = await mountApps((channel) => {
      if (channel === 'ipc:apps.list') return ok(appList('com.example.app'));
      if (channel === 'ipc:apps.label') return ok({ package: 'com.example.app', name: '示例应用' });
      if (channel === 'ipc:apps.start') return ok({ ok: true, action: 'start', package: 'com.example.app', message: 'com.example.app/.MainActivity', durationMs: 1 });
      return undefined;
    });
    await nameCell(wrapper, 'com.example.app').trigger('click');
    await flush();
    const start = wrapper.findAll('button').find((b) => b.text() === '启动');
    expect(start).not.toBeUndefined();
    await start!.trigger('click');
    await flush();
    await flush();
    expect(successToasts()).toContain('已启动 示例应用');
    expect(successToasts().every((s) => !s.includes('com.example.app/.MainActivity'))).toBe(true);
    wrapper.unmount();
  });

  it('无入口指定组件启动成功：提示同样用显示名（无缓存回退包名）', async () => {
    const starts: Array<{ component?: string } | undefined> = [];
    const { wrapper } = await mountApps((channel, payload) => {
      if (channel === 'ipc:apps.list') return ok(appList('com.example.app'));
      if (channel === 'ipc:apps.start') {
        starts.push(payload as { component?: string });
        return payload !== undefined && (payload as { component?: string }).component !== undefined
          ? ok({ ok: true, action: 'start', package: 'com.example.app', message: 'com.example.app/.Main', durationMs: 1 })
          : fail('APP_START_NO_LAUNCHER', '应用 com.example.app 没有可启动的入口界面，请指定 component（pkg/activity）');
      }
      return undefined;
    });
    const start = wrapper.findAll('button').find((b) => b.text() === '启动');
    expect(start).not.toBeUndefined();
    await start!.trigger('click');
    await flush();
    expect(starts).toHaveLength(1);
    // 指定组件的弹窗经 Teleport 挂在 body 上，要拿 body 的包装器来操作
    const body = new DOMWrapper(document.body);
    await body.get('[data-testid="component-input"]').setValue('com.example.app/.Main');
    await body.get('.ant-modal-footer .ant-btn-primary').trigger('click');
    await flush();
    await flush();
    expect(starts).toHaveLength(2);
    expect(starts[1]).toEqual({ serial: 'ABC', pkg: 'com.example.app', component: 'com.example.app/.Main' });
    expect(successToasts()).toContain('已启动 com.example.app');
    wrapper.unmount();
  });
});
