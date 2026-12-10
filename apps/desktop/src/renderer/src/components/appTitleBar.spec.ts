import { describe, expect, it } from 'vitest';
import { createPinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import AppTitleBar from '@/components/AppTitleBar.vue';
import { t } from '@/locales/zh-CN';
import { useDevicesStore } from '@/stores/devices';

const device = (serial: string) => ({
  serial,
  state: 'device' as const,
  transport: 'usb' as const,
  connectionMode: 'usb' as const,
  model: `Model-${serial}`,
  product: 'p',
});

describe('AppTitleBar · 标题栏', () => {
  it('渲染字标 adbdeck（deck 为强调色）与品牌图标', () => {
    const wrapper = mount(AppTitleBar, { global: { plugins: [createPinia()] } });
    const bar = wrapper.get('[data-testid="app-title-bar"]');
    expect(bar.text()).toBe('adbdeck');
    expect(bar.get('.titlebar__name-accent').text()).toBe('deck');
    expect(bar.get('img.titlebar__logo').attributes('width')).toBe('20');
    wrapper.unmount();
  });

  it('窗口标题跟随当前设备：无设备 = 应用名；选中设备 = 「设备名 — 应用名」；设备移除后回落', async () => {
    const pinia = createPinia();
    const devices = useDevicesStore(pinia);
    const wrapper = mount(AppTitleBar, { global: { plugins: [pinia] } });
    expect(document.title).toBe(t.app.title);

    devices.devices = [device('ABC')];
    devices.currentSerial = 'ABC';
    await flushPromises();
    expect(document.title).toBe(`Model-ABC — ${t.app.title}`);

    // 当前设备被拔掉：列表里找不到，标题回落到应用名
    devices.devices = [];
    await flushPromises();
    expect(document.title).toBe(t.app.title);
    wrapper.unmount();
  });
});
