import { describe, expect, it } from 'vitest';
import { mountUi } from '@/test-utils';
import DictTag from '@/components/DictTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import DeviceGate from '@/components/DeviceGate.vue';
import { deviceState, logLevel } from '@/constants/dict';
import { screenPoint, fittedSize, clampSwipeDuration, formatBytes, formatDuration, formatTime, suggestedShotName, parseHostPort } from '@/utils/format';
import { errorText, switchedButNotSaved } from '@/locales/zh-CN';
import type { Device } from '../../../shared/types';

const device = (state: Device['state']): Device => ({ serial: 'ABC', state, transport: 'usb', connectionMode: 'usb', model: 'Pixel', product: 'akita' });

describe('DictTag · 字典标签', () => {
  it('按枚举 code 取 label 与预设色；未知 code 回退为 —', () => {
    const { wrapper } = mountUi(DictTag, { props: { dict: deviceState, code: 'unauthorized' } });
    expect(wrapper.text()).toBe('未授权');
    expect(wrapper.find('.ant-tag-warning').exists()).toBe(true);

    const off = mountUi(DictTag, { props: { dict: deviceState, code: 'offline' } }).wrapper;
    expect(off.text()).toBe('离线');

    const unknown = mountUi(DictTag, { props: { dict: logLevel, code: undefined } }).wrapper;
    expect(unknown.text()).toBe('—');
  });

  it('Fatal 级别加粗', () => {
    const { wrapper } = mountUi(DictTag, { props: { dict: logLevel, code: 'F' } });
    expect(wrapper.find('.dict-tag--bold').exists()).toBe(true);
  });
});

describe('EmptyState · 空状态', () => {
  it('显示具体文案与一个下一步按钮，点击触发 action', async () => {
    const { wrapper } = mountUi(EmptyState, { props: { title: '没有发现设备。', hint: '用 USB 线连接手机', actionText: '添加无线设备' } });
    expect(wrapper.get('[data-testid="empty-state"]').text()).toContain('没有发现设备。');
    expect(wrapper.text()).toContain('用 USB 线连接手机');
    await wrapper.get('[data-testid="empty-action"]').trigger('click');
    expect(wrapper.emitted('action')).toHaveLength(1);
  });

  it('没有 actionText 时不渲染按钮', () => {
    const { wrapper } = mountUi(EmptyState, { props: { title: '目录为空' } });
    expect(wrapper.find('[data-testid="empty-action"]').exists()).toBe(false);
  });
});

describe('DeviceGate · 设备门控横幅', () => {
  it('state ≠ device 时显示对应引导；state=device 或无设备时不显示', () => {
    expect(mountUi(DeviceGate, { props: { device: device('unauthorized') } }).wrapper.get('[data-testid="device-gate"]').text()).toContain('请在设备上允许 USB 调试');
    expect(mountUi(DeviceGate, { props: { device: device('offline') } }).wrapper.get('[data-testid="device-gate"]').text()).toContain('设备离线');
    expect(mountUi(DeviceGate, { props: { device: device('recovery') } }).wrapper.text()).toContain('recovery');
    expect(mountUi(DeviceGate, { props: { device: device('device') } }).wrapper.find('[data-testid="device-gate"]').exists()).toBe(false);
    expect(mountUi(DeviceGate, { props: { device: null } }).wrapper.find('[data-testid="device-gate"]').exists()).toBe(false);
  });
});

describe('坐标换算与显示格式（PageSpec 1.4 / 4.3）', () => {
  it('等比换算并四舍五入；越界返回 null', () => {
    expect(fittedSize(400, 800, 1080, 2400)).toEqual({ width: 360, height: 800 });
    expect(screenPoint(180, 400, 360, 800, 1080, 2400)).toEqual({ x: 540, y: 1200 });
    expect(screenPoint(0, 0, 360, 800, 1080, 2400)).toEqual({ x: 0, y: 0 });
    expect(screenPoint(359.6, 799.6, 360, 800, 1080, 2400)).toEqual({ x: 1079, y: 2399 });
    expect(screenPoint(360, 10, 360, 800, 1080, 2400)).toBeNull();
    expect(screenPoint(10, 10, 0, 0, 1080, 2400)).toBeNull();
  });

  it('滑动时长夹到 50–5 000 ms', () => {
    expect(clampSwipeDuration(10)).toBe(50);
    expect(clampSwipeDuration(300)).toBe(300);
    expect(clampSwipeDuration(9999)).toBe(5000);
  });

  it('字节 1024 进制保留 1 位小数；耗时 < 1000 显示 ms 否则 N.N s', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1.4 * 1024 * 1024)).toBe('1.4 MB');
    expect(formatDuration(320)).toBe('320 ms');
    expect(formatDuration(1500)).toBe('1.5 s');
    expect(formatDuration(null)).toBe('—');
  });

  it('时间：当天 HH:mm:ss，跨天 MM-DD HH:mm:ss', () => {
    const now = new Date(2026, 11, 1, 20, 0, 0);
    expect(formatTime(new Date(2026, 11, 1, 9, 30, 15).toISOString(), now)).toBe('09:30:15');
    expect(formatTime(new Date(2026, 10, 28, 9, 30, 15).toISOString(), now)).toBe('11-28 09:30:15');
    expect(formatTime(undefined, now)).toBe('—');
  });

  it('tcp serial 拆 host/port；截图建议文件名', () => {
    expect(parseHostPort('192.168.1.8:5555')).toEqual({ host: '192.168.1.8', port: 5555 });
    expect(parseHostPort('ABC123')).toBeNull();
    expect(suggestedShotName('192.168.1.8:5555', new Date(2026, 11, 1, 10, 20, 30))).toBe('adbdeck-192.168.1.8_5555-20261201102030.png');
  });
});

describe('错误码 → 文案（PageSpec 6.3）', () => {
  it('已知码用表中文案；details.message / reason 取代原文；未知码显示原文 + code', () => {
    expect(errorText({ code: 'ADB_ENV_NOT_FOUND', message: 'x' })).toContain('未找到 adb');
    expect(errorText({ code: 'DEV_DISCONNECT_FAILED', message: 'boom' })).toBe('断开失败：boom');
    expect(errorText({ code: 'APP_INSTALL_FAILED', message: 'x', details: { reason: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' } })).toBe('签名与已安装版本不一致，先卸载旧版');
    expect(errorText({ code: 'APP_INSTALL_FAILED', message: 'x', details: { reason: 'INSTALL_FAILED_INSUFFICIENT_STORAGE' } })).toBe('设备存储不足');
    expect(errorText({ code: 'SYS_ARG_INVALID', message: 'x', details: { field: 'port', message: '端口须为 1–65535' } })).toBe('端口须为 1–65535');
    expect(errorText({ code: 'CFG_WRITE_FAILED', message: 'x' })).toBe('未能写入配置文件：请检查文件是否被占用、目录是否可写，然后重试');
    // 切换当前设备场景的专属提示：通用写盘失败文案不再写死「已切换」（Gate 2 W-02）
    expect(switchedButNotSaved).toContain('已切换到该设备');
    expect(switchedButNotSaved).toContain('未能记住');
    expect(errorText({ code: 'WHATEVER_NEW', message: '原始信息' })).toBe('操作失败：原始信息（WHATEVER_NEW）');
  });
});
