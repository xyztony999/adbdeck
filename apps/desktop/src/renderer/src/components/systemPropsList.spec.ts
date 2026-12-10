import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';
import SystemPropsList from '@/components/SystemPropsList.vue';
import { mountUi } from '@/test-utils';
import type { DeviceProperty, PropertyGroup } from '../../../shared/types';

// 夹具：属性已由共享核心标注好 label / group（IPC-15：桌面端只透传，这里不测标注规则，EC-05 不连设备）
const prop = (key: string, value: string, group: PropertyGroup, label?: string): DeviceProperty =>
  label === undefined ? { key, value, group } : { key, value, group, label };

// 模拟核心的输出：带中文名的常见属性在前（清单顺序），其余保持设备返回顺序——这里故意打乱，验证分组顺序与组内排序由界面完成
const phoneA: DeviceProperty[] = [
  prop('ro.product.model', 'M2102J2SC', 'product', '型号'),
  prop('ro.build.version.release', '13', 'build', 'Android 版本'),
  prop('ro.build.version.security_patch', '2023-04-01', 'build', '安全补丁级别'),
  prop('ro.boot.flash.locked', '1', 'boot', 'Bootloader 是否锁定（1 = 已锁）'),
  prop('gsm.version.baseband', 'MPSS.AT.4.1.c2-00047', 'network', '基带版本'),
  prop('persist.sys.timezone', 'Asia/Shanghai', 'config', '系统时区'),
  prop('ro.build.fingerprint', 'xiaomi/alioth/alioth:13/SKQ1.211006.001/V14.0.4.0', 'build'),
  prop('init.svc.vold', 'running', 'services'),
  prop('ro.hardware', 'qcom', 'hardware'),
  prop('ro.build.date', 'Sat Apr  1 21:12:19 CST 2023', 'build'),
  prop('ro.miui.ui.version.name', 'V13.0.8.0', 'vendor'),
  prop('init.svc.adbd', 'running', 'boot'),
  prop('init.svc.audioserver', 'running', 'services'),
  prop('dalvik.vm.heapsize', '256m', 'runtime'),
  // 分组区里的 config 属性（persist.sys.timezone 带中文名，在常见属性区）
  prop('persist.sys.language', 'zh-CN', 'config'),
  prop('DEVICE_PROVISIONED', '1', 'other'),
];
// 另一台设备：内容与 phoneA 不同
const phoneB: DeviceProperty[] = [
  prop('ro.product.model', 'Pixel 8', 'product', '型号'),
  prop('ro.build.version.release', '14', 'build', 'Android 版本'),
  prop('ro.build.fingerprint', 'google/shiba/shiba:14/UD1A.230803.041/10808469', 'build'),
];
/** phoneA 未过滤时自上而下的标题：分组顺序 = 字典顺序（运行时与兼容性排在厂商定制、系统配置与状态之前，与传入顺序不同） */
const PHONE_A_HEADS = ['常见属性 6', '系统版本与构建 2', '硬件平台 1', '启动与安全 1', '系统服务状态 2', '运行时与兼容性 1', '厂商定制 1', '系统配置与状态 1', '其他 1'];

// happy-dom 没有布局：clientHeight 恒为 0 时虚拟列表只渲染前 10 行（可视 0 + 上下各 5 行缓冲）。
// 默认给一个放得下全部夹具的视口；验证虚拟窗口的用例再改小。
let viewport = 28 * 500;
// happy-dom 把 clientHeight 定义在 HTMLElement.prototype 上：替换它，用完还原
const CLIENT_HEIGHT = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => viewport });
});

const mounted: VueWrapper[] = [];
afterEach(() => {
  for (const w of mounted) w.unmount();
  mounted.length = 0;
  if (CLIENT_HEIGHT) Object.defineProperty(HTMLElement.prototype, 'clientHeight', CLIENT_HEIGHT);
});

interface ListApi {
  expandAll: () => void;
  collapseAll: () => void;
}

// 两个挂载函数都等到 nextTick 再返回：虚拟列表在 onMounted 才量到视口高度，首帧只渲染 10 行缓冲
/** 经宿主挂载：与设备详情页同一用法——模板 ref 调组件暴露的 expandAll / collapseAll，:key 绑 serial（换设备 = 重建组件）；
 *  改 state 模拟换设备、重新读取与改关键字 */
const mountHost = async (properties: DeviceProperty[], keyword = '') => {
  const state = reactive({ serial: 'A', properties, keyword });
  const list = ref<ListApi | null>(null);
  const Host = defineComponent({
    setup: () => () => h(SystemPropsList, { key: state.serial, ref: list, properties: state.properties, keyword: state.keyword }),
  });
  const { wrapper } = mountUi(Host);
  mounted.push(wrapper);
  await nextTick();
  return { wrapper, state, list };
};

const mountList = async (properties: DeviceProperty[], keyword = ''): Promise<VueWrapper> => {
  const { wrapper } = mountUi(SystemPropsList, { props: { properties, keyword } });
  mounted.push(wrapper);
  await nextTick();
  return wrapper;
};

const attr = (el: DOMWrapper<Element>, name: string): string => el.attributes(name) ?? '';
/** 标题行（自上而下） */
const heads = (w: VueWrapper): DOMWrapper<Element>[] => w.findAll('[data-testid="prop-head"]');
/** 标题行 + 属性行（自上而下） */
const lines = (w: VueWrapper): DOMWrapper<Element>[] => w.findAll('[data-testid="prop-head"], [data-testid="prop-row"]');

const headTexts = (w: VueWrapper): string[] => heads(w).map((el) => el.text());
/** 自上而下的大纲：标题行记区标识，属性行记键名 */
const outline = (w: VueWrapper): string[] => lines(w).map((el) => attr(el, 'data-group') || attr(el, 'data-key'));
const expanded = (w: VueWrapper): Record<string, boolean> =>
  Object.fromEntries(heads(w).map((el) => [attr(el, 'data-group'), attr(el, 'aria-expanded') === 'true']));
const rowKeys = (w: VueWrapper): string[] => w.findAll('[data-testid="prop-row"]').map((el) => attr(el, 'data-key'));
/** 某个区自上而下的键名（该区标题行之后、下一条标题行之前） */
const sectionKeys = (w: VueWrapper, id: string): string[] => {
  const out: string[] = [];
  let inside = false;
  for (const el of lines(w)) {
    if (attr(el, 'data-testid') === 'prop-head') {
      if (inside) break;
      inside = attr(el, 'data-group') === id;
    } else if (inside) out.push(attr(el, 'data-key'));
  }
  return out;
};

describe('SystemPropsList · 常见属性置顶 + 分组折叠（PageSpec 4.2 区块 B）', () => {
  it('常见属性区置顶、默认展开，标题「常见属性 N」；其余按字典顺序归组、默认折叠，标题「分组中文名 N」；没有属性的分组不显示', async () => {
    const wrapper = await mountList(phoneA);
    expect(headTexts(wrapper)).toEqual(PHONE_A_HEADS);
    // 常见属性 6 条在传入顺序上原样置顶；分组只出标题；product / storage / network / media / debug 没有分组属性 → 不出标题
    expect(outline(wrapper)).toEqual([
      'common',
      'ro.product.model',
      'ro.build.version.release',
      'ro.build.version.security_patch',
      'ro.boot.flash.locked',
      'gsm.version.baseband',
      'persist.sys.timezone',
      'build',
      'hardware',
      'boot',
      'services',
      'runtime',
      'vendor',
      'config',
      'other',
    ]);
    expect(expanded(wrapper)).toEqual({ common: true, build: false, hardware: false, boot: false, services: false, runtime: false, vendor: false, config: false, other: false });
  });

  it('属性行：有中文名时中文名是主文字、键名紧跟其后（次要色），值等宽；没有中文名的行键名即主文字', async () => {
    const wrapper = await mountList(phoneA);
    const labeled = wrapper.get('[data-key="ro.product.model"]');
    expect(labeled.classes()).toContain('sprops-row--labeled');
    expect(labeled.get('.sprops-row__label').text()).toBe('型号');
    expect(labeled.get('.sprops-row__key').text()).toBe('ro.product.model');
    expect(labeled.get('.sprops-row__key').classes()).toContain('mono');
    expect(labeled.get('.sprops-row__val').text()).toBe('M2102J2SC');
    expect(labeled.get('.sprops-row__val').classes()).toContain('mono');
    // 截断时悬停看全文：名称列的 title 是「中文名 键名」，值列的 title 是完整值
    expect(labeled.get('.sprops-row__name').attributes('title')).toBe('型号 ro.product.model');
    expect(labeled.get('.sprops-row__val').attributes('title')).toBe('M2102J2SC');

    await wrapper.get('[data-group="hardware"]').trigger('click');
    const plain = wrapper.get('[data-key="ro.hardware"]');
    expect(plain.classes()).not.toContain('sprops-row--labeled');
    expect(plain.find('.sprops-row__label').exists()).toBe(false);
    expect(plain.get('.sprops-row__key').text()).toBe('ro.hardware');
    expect(plain.get('.sprops-row__name').attributes('title')).toBe('ro.hardware');
  });

  it('点击标题行切换展开 / 折叠（常见属性区同样可折叠）', async () => {
    const wrapper = await mountList(phoneA);
    expect(wrapper.find('[data-key="ro.build.date"]').exists()).toBe(false);
    await wrapper.get('[data-group="build"]').trigger('click');
    expect(wrapper.get('[data-group="build"]').attributes('aria-expanded')).toBe('true');
    expect(wrapper.find('[data-key="ro.build.date"]').exists()).toBe(true);
    await wrapper.get('[data-group="build"]').trigger('click');
    expect(wrapper.get('[data-group="build"]').attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-key="ro.build.date"]').exists()).toBe(false);

    // 常见属性区默认展开，点一下收起，再点恢复
    await wrapper.get('[data-group="common"]').trigger('click');
    expect(wrapper.get('[data-group="common"]').attributes('aria-expanded')).toBe('false');
    expect(rowKeys(wrapper)).toHaveLength(0);
    await wrapper.get('[data-group="common"]').trigger('click');
    expect(rowKeys(wrapper)).toHaveLength(6);
  });

  it('全部展开 / 全部折叠作用于所有区（含常见属性区）', async () => {
    const { wrapper, list } = await mountHost(phoneA);
    list.value?.expandAll();
    await nextTick();
    expect(Object.values(expanded(wrapper)).every(Boolean)).toBe(true);
    expect(rowKeys(wrapper)).toHaveLength(phoneA.length);

    list.value?.collapseAll();
    await nextTick();
    expect(Object.values(expanded(wrapper)).every(Boolean)).toBe(false);
    expect(rowKeys(wrapper)).toHaveLength(0);
  });

  it('常见属性区保持传入顺序（界面不再排序）；分组区内按键名升序；每条属性只出现一次', async () => {
    const { wrapper, list } = await mountHost(phoneA);
    list.value?.expandAll();
    await nextTick();
    const keys = rowKeys(wrapper);
    expect(keys).toHaveLength(phoneA.length);
    expect(new Set(keys).size).toBe(phoneA.length);
    const lines = outline(wrapper);
    // 常见属性区 = 夹具前 6 条的顺序
    expect(lines.slice(1, 7)).toEqual(phoneA.slice(0, 6).map((p) => p.key));
    // 分组区内按键名升序：夹具里指纹早于构建时间、vold 早于 audioserver 传入
    expect(sectionKeys(wrapper, 'build')).toEqual(['ro.build.date', 'ro.build.fingerprint']);
    expect(sectionKeys(wrapper, 'services')).toEqual(['init.svc.audioserver', 'init.svc.vold']);
    // 有中文名的 ro.build.version.release / security_patch 只在常见属性区，不进「系统版本与构建」
    expect(keys.filter((k) => k.startsWith('ro.build.'))).toHaveLength(4);
  });

  it('关键字过滤：匹配中文名 / 键名 / 值（包含匹配、不分大小写）；有匹配项的区一律展开，没有匹配项的区隐藏', async () => {
    const { wrapper, state } = await mountHost(phoneA);

    // 中文名
    state.keyword = '补丁';
    await nextTick();
    expect(headTexts(wrapper)).toEqual(['常见属性 1']);
    expect(rowKeys(wrapper)).toEqual(['ro.build.version.security_patch']);

    // 键名（落在折叠着的分组里 → 自动展开）
    state.keyword = 'audioserver';
    await nextTick();
    expect(headTexts(wrapper)).toEqual(['系统服务状态 1']);
    expect(expanded(wrapper)).toEqual({ services: true });
    expect(rowKeys(wrapper)).toEqual(['init.svc.audioserver']);

    // 值
    state.keyword = 'V13.0';
    await nextTick();
    expect(headTexts(wrapper)).toEqual(['厂商定制 1']);
    expect(rowKeys(wrapper)).toEqual(['ro.miui.ui.version.name']);

    // 不分大小写
    state.keyword = 'v13.0';
    await nextTick();
    expect(rowKeys(wrapper)).toEqual(['ro.miui.ui.version.name']);
    state.keyword = 'DEVICE_provisioned';
    await nextTick();
    expect(headTexts(wrapper)).toEqual(['其他 1']);

    // 一个词同时命中常见属性区与分组：两处都只留匹配项
    state.keyword = ' build ';
    await nextTick();
    expect(headTexts(wrapper)).toEqual(['常见属性 2', '系统版本与构建 2']);
    expect(outline(wrapper)).toEqual(['common', 'ro.build.version.release', 'ro.build.version.security_patch', 'build', 'ro.build.date', 'ro.build.fingerprint']);
  });

  it('过滤中标题不可点、「全部展开 / 全部折叠」不起作用；清空关键字后恢复之前的展开 / 折叠状态', async () => {
    const { wrapper, state, list } = await mountHost(phoneA);
    await wrapper.get('[data-group="services"]').trigger('click');

    state.keyword = 'build';
    await nextTick();
    const head = wrapper.get('[data-group="build"]');
    expect(head.attributes('disabled')).toBeDefined();
    await head.trigger('click');
    expect(wrapper.find('[data-key="ro.build.date"]').exists()).toBe(true);
    list.value?.collapseAll();
    await nextTick();
    expect(wrapper.find('[data-key="ro.build.date"]').exists()).toBe(true);

    // 空白关键字 = 清空
    state.keyword = '   ';
    await nextTick();
    expect(headTexts(wrapper)).toEqual(PHONE_A_HEADS);
    expect(wrapper.get('[data-group="build"]').attributes('disabled')).toBeUndefined();
    // 过滤前展开过「系统服务状态」→ 仍展开；「系统版本与构建」过滤前是折叠的 → 仍折叠
    expect(expanded(wrapper)).toEqual({ common: true, build: false, hardware: false, boot: false, services: true, runtime: false, vendor: false, config: false, other: false });
  });

  it('空态：属性集合为空 →「未读取到属性」；有属性但关键字无匹配 →「没有匹配的系统属性」', async () => {
    const empty = await mountList([]);
    expect(empty.get('[data-testid="props-empty"]').text()).toBe('未读取到属性');
    expect(empty.find('[data-testid="props-list"]').exists()).toBe(false);
    // 没有常见属性时不显示常见属性区
    const noCommon = await mountList([prop('ro.build.date', 'd', 'build'), prop('x.y', 'z', 'other')]);
    expect(headTexts(noCommon)).toEqual(['系统版本与构建 1', '其他 1']);

    const { wrapper, state } = await mountHost(phoneA, '没有这个词zz');
    expect(wrapper.get('[data-testid="props-empty"]').text()).toBe('没有匹配的系统属性');
    expect(wrapper.find('[data-testid="props-list"]').exists()).toBe(false);
    state.keyword = '补丁';
    await nextTick();
    expect(wrapper.find('[data-testid="props-empty"]').exists()).toBe(false);
    expect(outline(wrapper)).toEqual(['common', 'ro.build.version.security_patch']);
  });

  it('展开状态只跟组件实例走：同一台设备重新读取（新数组，内容变没变都一样）不改动展开状态', async () => {
    const { wrapper, state, list } = await mountHost(phoneA);
    list.value?.expandAll();
    await nextTick();
    expect(Object.values(expanded(wrapper)).every(Boolean)).toBe(true);

    // 重新读取：新数组、逐条相同 → 展开状态不变
    state.properties = [...phoneA];
    await nextTick();
    expect(Object.values(expanded(wrapper)).every(Boolean)).toBe(true);

    // 重新读取后内容变了（改了一个值、多了一条）：仍然全部展开。换没换设备由宿主的 key（serial）决定，组件不拿内容去猜
    state.properties = [...phoneA.map((p, i) => (i === 0 ? { ...p, value: 'changed' } : p)), prop('ro.build.extra', 'x', 'build')];
    await nextTick();
    expect(Object.values(expanded(wrapper)).every(Boolean)).toBe(true);
    expect(rowKeys(wrapper)).toHaveLength(phoneA.length + 1);
    expect(wrapper.get('[data-key="ro.product.model"]').get('.sprops-row__val').text()).toBe('changed');

    list.value?.collapseAll();
    await nextTick();
    state.properties = phoneA.filter((p) => p.group !== 'runtime');
    await nextTick();
    expect(Object.values(expanded(wrapper)).every(Boolean)).toBe(false);
  });

  it('换设备 = 宿主换 key（serial）重建组件 → 回到默认状态；两台设备的属性逐条相同也照样重置', async () => {
    const { wrapper, state, list } = await mountHost(phoneA);
    list.value?.expandAll();
    await nextTick();
    expect(Object.values(expanded(wrapper)).every(Boolean)).toBe(true);

    // 同一台手机的有线 / 无线两个条目、两台同配置模拟器：serial 不同、属性逐条相同
    state.serial = 'B';
    state.properties = [...phoneA];
    await nextTick();
    expect(headTexts(wrapper)).toEqual(PHONE_A_HEADS);
    expect(expanded(wrapper)).toEqual({ common: true, build: false, hardware: false, boot: false, services: false, runtime: false, vendor: false, config: false, other: false });

    // 换到属性不同的设备同样回到默认；重建后模板 ref 指向新实例
    list.value?.collapseAll();
    await nextTick();
    state.serial = 'C';
    state.properties = phoneB;
    await nextTick();
    expect(expanded(wrapper)).toEqual({ common: true, build: false });
    expect(rowKeys(wrapper)).toEqual(['ro.product.model', 'ro.build.version.release']);
    list.value?.collapseAll();
    await nextTick();
    expect(rowKeys(wrapper)).toHaveLength(0);
  });

  it('分组码不在字典里（核心与桌面端版本不同步）→ 归入「其他」，属性不丢', async () => {
    const odd = { key: 'ro.telemetry.sample', value: '1', group: 'telemetry' } as unknown as DeviceProperty;
    const wrapper = await mountList([odd, prop('DEVICE_PROVISIONED', '1', 'other')]);
    expect(headTexts(wrapper)).toEqual(['其他 2']);
  });

  it('标题行 + 属性行拍平后交给 VirtualList：行高 28px、滚动容器 320px；视口放不下时只渲染窗口内的行', async () => {
    viewport = 320;
    const many: DeviceProperty[] = [...Array.from({ length: 600 }, (_, i) => prop(`ro.build.row${String(i).padStart(3, '0')}`, String(i), 'build')), prop('ro.product.model', 'M', 'product', '型号')];
    const wrapper = await mountList(many);
    expect((wrapper.get('.sprops').element as HTMLElement).style.height).toBe('320px');
    // 默认：常见属性区（标题 + 1 行属性）+ 折叠的「系统版本与构建」（标题）= 3 行
    expect((wrapper.get('.vlist__total').element as HTMLElement).style.height).toBe(`${3 * 28}px`);
    await wrapper.get('[data-group="build"]').trigger('click');
    // 2 行标题 + 601 行属性；标题行与属性行同高
    expect((wrapper.get('.vlist__total').element as HTMLElement).style.height).toBe(`${603 * 28}px`);
    const rows = wrapper.findAll('.vlist__row');
    expect(rows).toHaveLength(Math.ceil(320 / 28) + 10);
    for (const r of rows) expect((r.element as HTMLElement).style.height).toBe('28px');
  });
});
