import { afterEach, describe, expect, it, vi } from 'vitest';
import { message } from 'ant-design-vue';
import Antd from 'ant-design-vue';
import { createPinia, type Pinia } from 'pinia';
import { mount, type VueWrapper } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createFakeBridge, fail, mountUi, ok, type FakeBridge } from '@/test-utils';
import DeviceSidebar from '@/components/DeviceSidebar.vue';
import PairedDeviceEditDialog from '@/components/PairedDeviceEditDialog.vue';
import PairedDevicesCard from '@/components/PairedDevicesCard.vue';
import PairedDevicesList from '@/components/PairedDevicesList.vue';
import PairDeviceDialog from '@/components/PairDeviceDialog.vue';
import QrCode from '@/components/QrCode.vue';
import type { PairedDeviceView } from '../../../shared/types';
import type { IpcResult } from '../../../shared/result';
import { useDevicesStore } from '@/stores/devices';
import { usePairedDevicesStore } from '@/stores/pairedDevices';
import { useWizardStore } from '@/stores/wizard';

// 已配对设备区与配对向导的组件测试（desktop-ui / happy-dom；假桥，不连真实 IPC，EC-05）
const flush = async (times = 4): Promise<void> => {
  for (let i = 0; i < times; i += 1) await new Promise((r) => setTimeout(r, 0));
};

const view = (over: Partial<PairedDeviceView> = {}): PairedDeviceView => ({
  id: 'prd_1',
  alias: 'Pixel 8',
  host: '192.168.1.8',
  port: 5555,
  connectionMode: 'wireless_pairing',
  pairedAt: null,
  lastConnectedAt: null,
  online: false,
  ...over,
});

const connectOk = (v: PairedDeviceView) => ok({ result: { ok: true, serial: `${v.host}:${v.port}`, host: v.host, port: v.port, state: 'device' }, device: v });

/** 经假桥发出的某个通道的载荷 */
const payloads = (bridge: FakeBridge, channel: string): unknown[] => bridge.calls.filter((c) => c.channel === channel).map((c) => c.payload);

// AntD 的弹层（对话框 / 下拉菜单 / 确认气泡 / 提示）都挂在 document.body 上，happy-dom 不会在用例之间自动清理；
// 残留的弹层会被下一个用例的 document.body.querySelector 命中，所以每个用例结束后卸载全部组件并清空 body
const mounted: VueWrapper[] = [];
afterEach(async () => {
  await flush(2);
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  message.destroy();
  document.body.innerHTML = '';
});

const q = <T extends Element>(selector: string): T | null => document.body.querySelector<T>(selector);
const clickEl = async (el: Element | null | undefined): Promise<void> => {
  (el as HTMLElement | null | undefined)?.click();
  await flush();
};
/** 按钮里的两个汉字会被 AntD 自动插入空格（「配 对」），比较前去掉汉字之间的空白 */
const CJK = '\\u4e00-\\u9fff';
const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, 'g'), '');
/** 输入框元素：data-testid 可能落在原生 input 上，也可能落在外层容器上 */
const inputOf = (el: Element | null): HTMLInputElement | null => (el instanceof HTMLInputElement ? el : (el?.querySelector('input') ?? null));
/** 给 AntD 输入框赋值（原生 input 事件 → update:value） */
const typeInto = async (el: Element | null, value: string): Promise<void> => {
  const input = inputOf(el);
  if (!input) return;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
};

describe('QrCode · 二维码', () => {
  it('把内容渲染成白底黑码的 SVG（≥ 200×200，四周留静区，含定位图案）；内容变化图案随之变化', () => {
    const { wrapper } = mountUi(QrCode, { props: { value: 'WIFI:T:ADB;S:adbdeck;P:123456;;' } });
    mounted.push(wrapper);
    const svg = wrapper.get('svg[data-testid="qr-code"]');
    expect(Number(svg.attributes('width'))).toBeGreaterThanOrEqual(200);
    expect(Number(svg.attributes('height'))).toBeGreaterThanOrEqual(200);
    // 这个内容在纠错级 M 下是 29×29 个模块，四周各留 4 个模块的静区
    expect(svg.attributes('viewBox')).toBe('-4 -4 37 37');
    const d = svg.get('path').attributes('d') ?? '';
    // 左上定位图案：外框 7×7 全黑、内圈留白、中心 3×3 全黑
    const dark = (col: number, row: number): boolean => d.includes(`M${col} ${row}h1v1h-1z`);
    for (let i = 0; i < 7; i += 1) {
      expect(dark(i, 0) && dark(i, 6) && dark(0, i) && dark(6, i)).toBe(true);
    }
    for (let i = 1; i < 6; i += 1) {
      expect(dark(i, 1) && dark(i, 5) && dark(1, i) && dark(5, i)).toBe(false);
    }
    for (const [col, row] of [[2, 2], [3, 2], [4, 2], [2, 4], [4, 4]]) expect(dark(col, row)).toBe(true);
    expect(wrapper.find('.qr__paper').exists()).toBe(true);
    const other = mountUi(QrCode, { props: { value: 'WIFI:T:ADB;S:other-name;P:654321;;' } }).wrapper;
    mounted.push(other);
    expect(other.get('path').attributes('d')).not.toBe(d);
  });
});

describe('PairedDevicesList · 侧栏常驻的已配对设备区', () => {
  const mountList = (bridge: FakeBridge): { wrapper: VueWrapper; pinia: Pinia } => {
    (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
    const pinia = createPinia();
    const wrapper = mount(PairedDevicesList, { global: { plugins: [Antd, pinia] }, attachTo: document.body });
    mounted.push(wrapper);
    return { wrapper, pinia };
  };

  it('列出别名 / 地址 / 在线 / 上次连接 / 连接方式；别名留空时回退在线设备的型号', async () => {
    const bridge = createFakeBridge((channel) =>
      channel === 'ipc:pairedDevices.list'
        ? ok([view({ id: 'prd_1', online: true, lastConnectedAt: new Date(Date.now() - 3.5 * 60_000).toISOString() }), view({ id: 'prd_2', alias: null, host: '192.168.1.9', port: 37123 })])
        : undefined,
    );
    const { wrapper, pinia } = mountList(bridge);
    useDevicesStore(pinia).devices = [{ serial: '192.168.1.9:37123', state: 'device', transport: 'tcp', connectionMode: 'wireless_pairing', model: 'Pixel 9', product: 'x' }];
    await flush();
    expect(payloads(bridge, 'ipc:pairedDevices.list')).toHaveLength(1);
    const rows = wrapper.findAll('[data-testid="paired-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0].text()).toContain('Pixel 8');
    expect(rows[0].text()).toContain('192.168.1.8:5555');
    expect(rows[0].text()).toContain('在线');
    expect(rows[0].text()).toContain('3 分钟前');
    expect(rows[0].text()).toContain('无线调试（配对）');
    expect(rows[0].classes()).toContain('paired-row--online');
    expect(rows[1].text()).toContain('Pixel 9');
    expect(rows[1].text()).toContain('192.168.1.9:37123');
    expect(rows[1].text()).toContain('离线');
    expect(rows[1].text()).toContain('从未');
    expect(rows[1].classes()).not.toContain('paired-row--online');
  });

  it('空态文案；「配对新设备」按钮打开向导', async () => {
    const { wrapper, pinia } = mountList(createFakeBridge((channel) => (channel === 'ipc:pairedDevices.list' ? ok([]) : undefined)));
    await flush();
    expect(wrapper.get('[data-testid="paired-empty"]').text()).toBe('还没有已配对设备。用「配对新设备」完成一次配对，之后会自动出现在这里。');
    expect(wrapper.findAll('[data-testid="paired-row"]')).toHaveLength(0);
    await wrapper.get('[data-testid="sidebar-pair-new"]').trigger('click');
    expect(useWizardStore(pinia).open).toBe(true);
    expect(useWizardStore(pinia).method).toBe('code');
  });

  it('点击离线行 → pairedDevices.connect 并设为当前设备；点击在线行 → 只切换当前设备，不发 adb', async () => {
    const bridge = createFakeBridge((channel, payload) => {
      if (channel === 'ipc:pairedDevices.list') return ok([view({ id: 'prd_1', online: false }), view({ id: 'prd_2', alias: 'Pixel 9', host: '192.168.1.9', online: true })]);
      if (channel === 'ipc:pairedDevices.connect') return connectOk(view({ id: (payload as { id: string }).id, online: true, lastConnectedAt: new Date().toISOString() }));
      return undefined;
    });
    const { wrapper, pinia } = mountList(bridge);
    await flush();
    await wrapper.findAll('[data-testid="paired-row"]')[0].trigger('click');
    await flush();
    expect(payloads(bridge, 'ipc:pairedDevices.connect')).toEqual([{ id: 'prd_1' }]);
    expect(payloads(bridge, 'ipc:devices.select')).toEqual([{ serial: '192.168.1.8:5555' }]);
    expect(useDevicesStore(pinia).currentSerial).toBe('192.168.1.8:5555');
    expect(document.body.textContent).toContain('已连接 Pixel 8');
    expect(wrapper.findAll('[data-testid="paired-row"]')[0].classes()).toContain('paired-row--online');
    await wrapper.findAll('[data-testid="paired-row"]')[1].trigger('click');
    await flush();
    expect(payloads(bridge, 'ipc:pairedDevices.connect')).toEqual([{ id: 'prd_1' }]);
    expect(payloads(bridge, 'ipc:devices.select')).toEqual([{ serial: '192.168.1.8:5555' }, { serial: '192.168.1.9:5555' }]);
    expect(useDevicesStore(pinia).currentSerial).toBe('192.168.1.9:5555');
  });

  it('行菜单「刷新端口」→ pairedDevices.refreshPort，端口就地更新；发现不到给提示', async () => {
    let updated = true;
    const bridge = createFakeBridge((channel) => {
      if (channel === 'ipc:pairedDevices.list') return ok([view()]);
      if (channel !== 'ipc:pairedDevices.refreshPort') return undefined;
      return ok({ updated, port: updated ? 37123 : 5555, device: view({ port: updated ? 37123 : 5555 }), unavailable: false });
    });
    const { wrapper } = mountList(bridge);
    await flush();
    await wrapper.get('[data-testid="paired-menu"]').trigger('click');
    await flush();
    await clickEl(q('[data-testid="paired-menu-refresh"]'));
    expect(payloads(bridge, 'ipc:pairedDevices.refreshPort')).toEqual([{ id: 'prd_1' }]);
    expect(wrapper.get('[data-testid="paired-row"]').text()).toContain('192.168.1.8:37123');
    expect(document.body.textContent).toContain('已更新端口：37123');
    updated = false;
    await wrapper.get('[data-testid="paired-menu"]').trigger('click');
    await flush();
    await clickEl(q('[data-testid="paired-menu-refresh"]'));
    expect(payloads(bridge, 'ipc:pairedDevices.refreshPort')).toHaveLength(2);
    expect(document.body.textContent).toContain('没有发现这台设备。请确认手机已开启无线调试，或手动修改端口');
  });

  it('行菜单「编辑」→ 对话框带出记录；改地址后以 id 保存（连接方式沿用原值，不传配对时间）', async () => {
    const bridge = createFakeBridge((channel, payload) => {
      if (channel === 'ipc:pairedDevices.list') return ok([view()]);
      if (channel === 'ipc:pairedDevices.save') return ok(view({ host: (payload as { host: string }).host }));
      return undefined;
    });
    const { wrapper } = mountList(bridge);
    await flush();
    await wrapper.get('[data-testid="paired-menu"]').trigger('click');
    await flush();
    await clickEl(q('[data-testid="paired-menu-edit"]'));
    expect(text(q('.ant-modal-title'))).toBe('编辑已配对设备');
    expect(q<HTMLInputElement>('[data-testid="paired-edit-alias"]')?.value).toBe('Pixel 8');
    expect(q<HTMLInputElement>('[data-testid="paired-edit-host"]')?.value).toBe('192.168.1.8');
    expect(inputOf(q('[data-testid="paired-edit-port"]'))?.value).toBe('5555');
    await typeInto(q('[data-testid="paired-edit-host"]'), '192.168.1.20');
    await clickEl(q('.ant-modal-footer .ant-btn-primary'));
    expect(payloads(bridge, 'ipc:pairedDevices.save')).toEqual([{ id: 'prd_1', connectionMode: 'wireless_pairing', alias: 'Pixel 8', host: '192.168.1.20', port: 5555 }]);
    expect(document.body.textContent).toContain('已保存');
    expect(wrapper.get('[data-testid="paired-row"]').text()).toContain('192.168.1.20:5555');
  });

  it('行菜单「删除」→ 轻确认（删除 <别名>？手机上的配对关系不会被取消）→ 确认后才删除', async () => {
    const bridge = createFakeBridge((channel) => (channel === 'ipc:pairedDevices.list' ? ok([view()]) : undefined));
    const { wrapper } = mountList(bridge);
    await flush();
    await wrapper.get('[data-testid="paired-menu"]').trigger('click');
    await flush();
    await clickEl(q('[data-testid="paired-menu-delete"]'));
    expect(document.body.textContent).toContain('删除 Pixel 8？手机上的配对关系不会被取消');
    expect(payloads(bridge, 'ipc:pairedDevices.delete')).toHaveLength(0);
    await clickEl(q('.ant-popconfirm-buttons .ant-btn-dangerous'));
    expect(payloads(bridge, 'ipc:pairedDevices.delete')).toEqual([{ id: 'prd_1' }]);
    expect(wrapper.find('[data-testid="paired-row"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="paired-empty"]').text()).toContain('还没有已配对设备');
    expect(document.body.textContent).toContain('已删除 Pixel 8');
  });

  it('配置文件损坏后重建（CFG_STORE_CORRUPT）→ 空列表 + 以 warning 告知（文案走 locales）', async () => {
    // 主进程的 warning.message 带文件名；界面显示 PageSpec 文案
    const bridge = createFakeBridge(() => ({ ok: true, data: [], warning: { code: 'CFG_STORE_CORRUPT', message: '配置文件 paired-devices.json 损坏，已备份并重置为默认值' } }));
    mountList(bridge);
    await flush();
    expect(document.body.querySelector('.ant-message-warning')?.textContent).toContain('配置文件损坏，已备份并重置为默认值');
  });

  it('读列表失败（文件不可读等）：显示失败原因与「重试」，不显示成「还没有已配对设备」；重试成功后恢复列表', async () => {
    let failing = true;
    const bridge = createFakeBridge((channel) => (channel === 'ipc:pairedDevices.list' ? (failing ? fail('SYS_INTERNAL_ERROR', '读取配置失败：paired-devices.json（EACCES）') : ok([view()])) : undefined));
    const { wrapper } = mountList(bridge);
    await flush();
    expect(wrapper.find('[data-testid="paired-empty"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="paired-load-error"]').text()).toContain('操作失败：读取配置失败：paired-devices.json（EACCES）（SYS_INTERNAL_ERROR）');
    expect(text(wrapper.get('[data-testid="paired-retry"]').element)).toBe('重试');
    failing = false;
    await wrapper.get('[data-testid="paired-retry"]').trigger('click');
    await flush();
    expect(payloads(bridge, 'ipc:pairedDevices.list')).toHaveLength(2);
    expect(wrapper.find('[data-testid="paired-load-error"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="paired-row"]')).toHaveLength(1);
  });
});

describe('PairedDevicesCard · 表格版（整页与详情页）', () => {
  const mountCard = (bridge: FakeBridge): { wrapper: VueWrapper; pinia: Pinia } => {
    (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
    const pinia = createPinia();
    const wrapper = mount(PairedDevicesCard, { global: { plugins: [Antd, pinia] }, attachTo: document.body });
    mounted.push(wrapper);
    return { wrapper, pinia };
  };

  it('五列齐全；「连接」在已在线时改为「切换到该设备」；连接成功后该行变为在线', async () => {
    const bridge = createFakeBridge((channel) => {
      if (channel === 'ipc:pairedDevices.list') return ok([view({ online: true }), view({ id: 'prd_2', alias: '客厅手机', host: '192.168.1.9', connectionMode: 'wireless_tcpip' })]);
      if (channel === 'ipc:pairedDevices.connect') return connectOk(view({ id: 'prd_2', alias: '客厅手机', host: '192.168.1.9', connectionMode: 'wireless_tcpip', online: true }));
      return undefined;
    });
    const { wrapper, pinia } = mountCard(bridge);
    await flush();
    const rows = wrapper.findAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(wrapper.findAll('thead th').map((th) => th.text()).filter((x) => x.length > 0)).toEqual(['别名', '地址', '连接方式', '在线', '上次连接']);
    expect(rows[0].text()).toContain('Pixel 8');
    expect(rows[0].text()).toContain('192.168.1.8:5555');
    expect(rows[0].text()).toContain('无线调试（配对）');
    expect(rows[0].text()).toContain('在线');
    expect(rows[0].get('[data-testid="paired-connect"]').text()).toBe('切换到该设备');
    expect(rows[1].text()).toContain('无线（TCP 端口）');
    expect(rows[1].get('[data-testid="paired-connect"]').text()).toBe('连接');
    await rows[1].get('[data-testid="paired-connect"]').trigger('click');
    await flush();
    expect(payloads(bridge, 'ipc:pairedDevices.connect')).toEqual([{ id: 'prd_2' }]);
    expect(payloads(bridge, 'ipc:devices.select')).toEqual([{ serial: '192.168.1.9:5555' }]);
    expect(useDevicesStore(pinia).currentSerial).toBe('192.168.1.9:5555');
    expect(rows[1].get('[data-testid="paired-connect"]').text()).toBe('切换到该设备');
    expect(document.body.textContent).toContain('已连接 客厅手机');
  });

  it('空态带「配对新设备」按钮；点击打开向导', async () => {
    const bridge = createFakeBridge((channel) => (channel === 'ipc:pairedDevices.list' ? ok([]) : undefined));
    const { wrapper, pinia } = mountCard(bridge);
    await flush();
    expect(wrapper.get('[data-testid="paired-devices-card"]').text()).toContain('已配对设备');
    expect(wrapper.get('[data-testid="empty-state"]').text()).toContain('还没有已配对设备');
    expect(wrapper.find('[data-testid="paired-table"]').exists()).toBe(false);
    await wrapper.get('[data-testid="empty-action"]').trigger('click');
    expect(useWizardStore(pinia).open).toBe(true);
  });

  it('读列表失败：显示失败原因与「重试」而不是空态；重试成功后显示表格', async () => {
    let failing = true;
    const bridge = createFakeBridge((channel) => (channel === 'ipc:pairedDevices.list' ? (failing ? fail('SYS_INTERNAL_ERROR', '读取配置失败：paired-devices.json（EACCES）') : ok([view()])) : undefined));
    const { wrapper } = mountCard(bridge);
    await flush();
    expect(wrapper.find('[data-testid="empty-state"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="paired-load-error"]').text()).toContain('操作失败：读取配置失败：paired-devices.json（EACCES）（SYS_INTERNAL_ERROR）');
    failing = false;
    await wrapper.get('[data-testid="paired-retry"]').trigger('click');
    await flush();
    expect(wrapper.find('[data-testid="paired-load-error"]').exists()).toBe(false);
    expect(wrapper.findAll('tbody tr')).toHaveLength(1);
  });
});

describe('PairedDeviceEditDialog · 编辑已配对设备', () => {
  const mountDialog = (bridge: FakeBridge): VueWrapper => {
    (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
    const wrapper = mount(PairedDeviceEditDialog, { props: { open: false, device: null }, global: { plugins: [Antd, createPinia()] }, attachTo: document.body });
    mounted.push(wrapper);
    return wrapper;
  };

  it('打开时带出 别名 / IP 地址 / 连接端口；清空地址 → 字段级提示且不发请求；改正后以 id + 记录原连接方式保存', async () => {
    const bridge = createFakeBridge((channel, payload) => (channel === 'ipc:pairedDevices.save' ? ok(view({ alias: '客厅手机', host: (payload as { host: string }).host })) : undefined));
    const wrapper = mountDialog(bridge);
    await wrapper.setProps({ open: true, device: view({ alias: '客厅手机' }) });
    await flush();
    expect(text(q('.ant-modal-title'))).toBe('编辑已配对设备');
    expect(q<HTMLInputElement>('[data-testid="paired-edit-alias"]')?.value).toBe('客厅手机');
    expect(q<HTMLInputElement>('[data-testid="paired-edit-host"]')?.value).toBe('192.168.1.8');
    expect(inputOf(q('[data-testid="paired-edit-port"]'))?.value).toBe('5555');
    await typeInto(q('[data-testid="paired-edit-host"]'), '');
    await clickEl(q('.ant-modal-footer .ant-btn-primary'));
    expect(q('[data-testid="paired-edit-error"]')?.textContent).toContain('请输入 IP 地址');
    expect(q('[data-testid="paired-edit-host"]')?.closest('.ant-form-item')?.className).toContain('ant-form-item-has-error');
    expect(payloads(bridge, 'ipc:pairedDevices.save')).toHaveLength(0);
    await typeInto(q('[data-testid="paired-edit-host"]'), '192.168.1.9');
    await clickEl(q('.ant-modal-footer .ant-btn-primary'));
    expect(payloads(bridge, 'ipc:pairedDevices.save')).toEqual([{ id: 'prd_1', connectionMode: 'wireless_pairing', alias: '客厅手机', host: '192.168.1.9', port: 5555 }]);
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(document.body.textContent).toContain('已保存');
  });

  it('地址被另一台已配对设备占用 → 错误提示挂在地址字段下，对话框保持打开', async () => {
    const bridge = createFakeBridge((channel) => (channel === 'ipc:pairedDevices.save' ? fail('CFG_PROFILE_VALIDATE_FAILED', 'invalid', { field: 'host', reason: 'address_in_use' }) : undefined));
    const wrapper = mountDialog(bridge);
    await wrapper.setProps({ open: true, device: view({ alias: '客厅手机' }) });
    await flush();
    await clickEl(q('.ant-modal-footer .ant-btn-primary'));
    expect(payloads(bridge, 'ipc:pairedDevices.save')).toHaveLength(1);
    expect(q('[data-testid="paired-edit-error"]')?.textContent).toContain('这个地址已被另一台已配对设备使用');
    expect(q('[data-testid="paired-edit-host"]')?.closest('.ant-form-item')?.className).toContain('ant-form-item-has-error');
    expect(wrapper.emitted('close')).toBeUndefined();
  });
});

describe('PairDeviceDialog · 配对新设备向导', () => {
  const mountDialog = (bridge: FakeBridge): { wrapper: VueWrapper; pinia: Pinia } => {
    (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
    const pinia = createPinia();
    const wrapper = mount(PairDeviceDialog, { global: { plugins: [Antd, pinia] }, attachTo: document.body });
    mounted.push(wrapper);
    return { wrapper, pinia };
  };

  it('四种方式；配对码方式两步（配对 → 连接），第 ① 步的三个字段与说明；未填就点「配对」给字段级提示', async () => {
    const bridge = createFakeBridge(() => undefined);
    const { pinia } = mountDialog(bridge);
    useWizardStore(pinia).show();
    await flush();
    expect(q('[data-testid="pair-device-dialog"]')).not.toBeNull();
    expect(text(q('.ant-modal-title'))).toBe('配对新设备');
    expect(Array.from(document.body.querySelectorAll('[data-testid="wizard-mode"] .ant-radio-button-wrapper')).map((el) => text(el))).toEqual(['配对码', '二维码', 'TCP 端口', '已知地址']);
    expect(Array.from(document.body.querySelectorAll('[data-testid="wizard-steps"] .ant-steps-item-title')).map((el) => text(el))).toEqual(['配对', '连接']);
    for (const id of ['wizard-host', 'wizard-pair-port', 'wizard-code']) expect(q(`[data-testid="${id}"]`), id).not.toBeNull();
    expect(q('[data-testid="wizard-connect-form"]')).toBeNull();
    expect(q('[data-testid="wizard-back"]')).toBeNull();
    expect(q('[data-testid="pair-device-dialog"]')?.textContent).toContain('在手机 无线调试 → 使用配对码配对设备 里查看');
    expect(text(q('[data-testid="wizard-primary"]'))).toBe('配对');
    // 进度行：pairing_method 字典标签（code → default）+ pairing_status 文案
    expect(text(q('.wizard__progress .dict-tag'))).toBe('配对码');
    expect(q('.wizard__progress .dict-tag')?.className).not.toContain('ant-tag-cyan');
    expect(text(q('.wizard__progress'))).toBe('配对码进度: 未开始');
    await clickEl(q('[data-testid="wizard-primary"]'));
    expect(q('[data-testid="pair-device-dialog"]')?.textContent).toContain('请输入 IP 地址');
    expect(q('[data-testid="wizard-host"]')?.closest('.ant-form-item')?.className).toContain('ant-form-item-has-error');
    expect(payloads(bridge, 'ipc:pair.start')).toHaveLength(0);
  });

  it('已知地址：连接方式下方说明当前选项的含义，切换选项后跟着变', async () => {
    const bridge = createFakeBridge(() => undefined);
    const { pinia } = mountDialog(bridge);
    const wizard = useWizardStore(pinia);
    void wizard.show();
    await flush();
    await wizard.setMethod('direct');
    await flush();
    const hint = (): string => text(q('[data-testid="wizard-direct-mode-hint"]'));
    // 端口留空时不按 5555 推断 → 默认「无线调试（配对）」
    expect(hint()).toContain('手机「无线调试」主页面上显示的 IP 和端口');
    wizard.setDirectMode('wireless_tcpip');
    await flush();
    expect(hint()).toContain('不用配对，端口固定');
  });

  it('配对码方式：点「配对」→ ipc:pair.start → 进入第 ② 步并自动发现连接端口；未发现 → 提示手填 → 连接成功后自动保存并关闭', async () => {
    const bridge = createFakeBridge((channel) => {
      if (channel === 'ipc:pair.start') return ok({ status: 'paired', host: '192.168.1.8', port: 37123 });
      if (channel === 'ipc:wireless.discover') return ok({ services: [], unavailable: false, scannedMs: 100 });
      if (channel === 'ipc:devices.connect') return ok({ ok: true, serial: '192.168.1.8:34567', host: '192.168.1.8', port: 34567, state: 'device' });
      if (channel === 'ipc:pairedDevices.save') return ok({ id: 'prd_new', alias: 'Pixel 9', host: '192.168.1.8', port: 34567, connectionMode: 'wireless_pairing', pairedAt: new Date().toISOString(), lastConnectedAt: null });
      return undefined;
    });
    const { pinia } = mountDialog(bridge);
    const wizard = useWizardStore(pinia);
    wizard.show();
    await flush();
    await typeInto(q('[data-testid="wizard-host"]'), '192.168.1.8');
    await typeInto(q('[data-testid="wizard-pair-port"]'), '37123');
    await typeInto(q('[data-testid="wizard-code"]'), '123456');
    await clickEl(q('[data-testid="wizard-primary"]'));
    await vi.waitFor(() => expect(wizard.step).toBe(1));
    await flush();
    expect(payloads(bridge, 'ipc:pair.start')).toEqual([{ host: '192.168.1.8', port: 37123, code: '123456' }]);
    expect(payloads(bridge, 'ipc:wireless.discover')).toHaveLength(1);
    expect(payloads(bridge, 'ipc:wireless.discover')[0]).toMatchObject({ services: ['connect'], timeoutMs: 5000 });
    expect(text(q('[data-testid="wizard-hint"]'))).toBe('没有自动找到连接端口，请输入手机无线调试主页面的端口');
    expect(q<HTMLInputElement>('[data-testid="wizard-connect-host"]')?.value).toBe('192.168.1.8');
    expect(q('[data-testid="wizard-back"]')).not.toBeNull();
    expect(text(q('[data-testid="wizard-primary"]'))).toBe('连接');
    // 自动发现结束但没取到端口：流程停在「已配对」，等用户手填
    expect(text(q('.wizard__progress'))).toBe('配对码进度: 已配对');
    await typeInto(q('[data-testid="wizard-connect-port"]'), '34567');
    await typeInto(q('[data-testid="wizard-alias"]'), 'Pixel 9');
    await clickEl(q('[data-testid="wizard-primary"]'));
    await vi.waitFor(() => expect(wizard.open).toBe(false));
    expect(payloads(bridge, 'ipc:devices.connect')).toEqual([{ host: '192.168.1.8', port: 34567 }]);
    expect(payloads(bridge, 'ipc:pairedDevices.save')[0]).toMatchObject({ host: '192.168.1.8', port: 34567, connectionMode: 'wireless_pairing', alias: 'Pixel 9' });
    expect(usePairedDevicesStore(pinia).items).toHaveLength(1);
    expect(document.body.textContent).toContain('已连接，设备出现在列表中');
  });

  it('二维码方式：展示二维码、名称可改且即时安全化、倒计时与「取消等待」；密码不出现在界面文字里', async () => {
    let release: ((v: IpcResult<unknown>) => void) | undefined;
    const bridge = createFakeBridge((channel) => {
      if (channel === 'ipc:pair.prepare') return ok({ name: 'DESKTOP-TEST', password: '246810', uri: 'WIFI:T:ADB;S:DESKTOP-TEST;P:246810;;' });
      if (channel === 'ipc:wireless.discover') return new Promise((resolve) => (release = resolve));
      return undefined;
    });
    const { pinia } = mountDialog(bridge);
    const wizard = useWizardStore(pinia);
    wizard.show({ method: 'qr' });
    await vi.waitFor(() => expect(q('svg[data-testid="qr-code"]')).not.toBeNull());
    await flush();
    expect(payloads(bridge, 'ipc:pair.prepare')).toHaveLength(1);
    expect(q<HTMLInputElement>('[data-testid="wizard-qr-name"]')?.value).toBe('DESKTOP-TEST');
    expect(text(q('[data-testid="wizard-countdown"]')).replace(/\s+/g, '')).toMatch(/^等待手机扫码…剩余(1[01]\d|120)秒$/);
    expect(q('[data-testid="pair-device-dialog"]')?.textContent).toContain('在手机上打开 无线调试 → 使用二维码配对设备，扫描这个二维码');
    expect(text(q('[data-testid="wizard-primary"]'))).toBe('取消等待');
    // 进度行：二维码方式的标签取字典色（qr → cyan）；状态文案由 ipc:event.pairing 驱动（等待扫码）
    expect(text(q('.wizard__progress .dict-tag'))).toBe('二维码');
    expect(q('.wizard__progress .dict-tag')?.className).toContain('ant-tag-cyan');
    expect(text(q('.wizard__progress'))).toBe('二维码进度: 未开始');
    bridge.emit('ipc:event.pairing', { state: 'waiting', method: 'qr' });
    await flush();
    expect(text(q('.wizard__progress'))).toBe('二维码进度: 等待扫码');
    // 名称输入即被安全化，二维码随之更新（只允许 ASCII 字母数字 . -，其余替换为 -）
    await typeInto(q('[data-testid="wizard-qr-name"]'), '我的 PC!');
    expect(wizard.qrName).toBe('---PC-');
    expect(wizard.qrUri).toBe('WIFI:T:ADB;S:---PC-;P:246810;;');
    // 密码只存在于二维码图案里，不出现在任何界面文字中（P-11）
    expect(q('[data-testid="pair-device-dialog"]')?.textContent).not.toContain('246810');
    // 「取消等待」→ ipc:wireless.discoverCancel，停止等待，主按钮回到「重新等待」
    await clickEl(q('[data-testid="wizard-primary"]'));
    expect(payloads(bridge, 'ipc:wireless.discoverCancel')).toHaveLength(1);
    expect(wizard.waiting).toBe(false);
    expect(text(q('[data-testid="wizard-primary"]'))).toBe('重新等待');
    release?.(ok({ services: [], unavailable: false, scannedMs: 100 }));
  });
});

describe('DeviceSidebar · 已配对设备区的位置', () => {
  it('位于设备列表与导航之间，随侧栏常驻（空态也显示）', async () => {
    const bridge = createFakeBridge((channel) => (channel === 'ipc:pairedDevices.list' ? ok([]) : undefined));
    (globalThis as { adbdeck?: unknown }).adbdeck = bridge;
    const pinia = createPinia();
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div/>' } }] });
    await router.push('/console');
    await router.isReady();
    const wrapper = mount(DeviceSidebar, { global: { plugins: [Antd, pinia, router] }, attachTo: document.body });
    mounted.push(wrapper);
    await flush();
    const blocks = Array.from(wrapper.get('aside.sidebar').element.children).map((el) => el.className.split(' ')[0]);
    expect(blocks.indexOf('paired')).toBe(blocks.indexOf('sidebar__section') + 1);
    expect(blocks.indexOf('sidebar__nav')).toBe(blocks.indexOf('paired') + 1);
    expect(text(wrapper.get('[data-testid="paired-devices-list"] .paired__head').element)).toContain('已配对设备');
    expect(wrapper.get('[data-testid="paired-empty"]').text()).toContain('还没有已配对设备');
    await wrapper.get('[data-testid="sidebar-pair-new"]').trigger('click');
    expect(useWizardStore(pinia).open).toBe(true);
  });
});
