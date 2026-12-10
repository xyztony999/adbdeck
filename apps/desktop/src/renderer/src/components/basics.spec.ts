import { describe, expect, it } from 'vitest';
import { mountUi } from '@/test-utils';
import DictTag from '@/components/DictTag.vue';
import EmptyState from '@/components/EmptyState.vue';
import DeviceGate from '@/components/DeviceGate.vue';
import { connectionMode, deviceState, logLevel, pairingMethod, pairingStatus, propertyGroup } from '@/constants/dict';
import { screenPoint, fittedSize, clampSwipeDuration, formatBytes, formatDuration, formatTime, suggestedShotName, parseHostPort } from '@/utils/format';
import { errorText, pairedConnectErrorText, switchedButNotSaved } from '@/locales/zh-CN';
import { MDNS_SERVICE_TYPES, PAIRING_STATUSES } from '../../../shared/codes';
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
    // 截图无效：用核心的诊断消息，不拼 details.raw（原始输出可能是 PNG 的二进制）
    expect(
      errorText({
        code: 'SCR_CAPTURE_INVALID',
        message: '截图输出不完整（59831 字节，没有 PNG 结束块）',
        details: { raw: '\u0089PNG…' },
      }),
    ).toBe('截图数据无效：截图输出不完整（59831 字节，没有 PNG 结束块）。设备正忙或输出被截断时会出现，重试');
    // 切换当前设备场景的专属提示：通用写盘失败文案不再写死「已切换」（Gate 2 W-02）
    expect(switchedButNotSaved).toContain('已切换到该设备');
    expect(switchedButNotSaved).toContain('未能记住');
    expect(errorText({ code: 'WHATEVER_NEW', message: '原始信息' })).toBe('操作失败：原始信息（WHATEVER_NEW）');
  });

  it('v1.2：配对 / 已配对设备相关码按 PageSpec 文案；两个退役码按未知码回退', () => {
    expect(errorText({ code: 'DEV_PAIR_CODE_INVALID', message: 'x' })).toBe('配对码不对。核对手机上的六位数字后重试');
    expect(errorText({ code: 'DEV_CONNECT_UNPAIRED', message: 'x' })).toBe('这台设备还没配对，先完成配对再连接');
    expect(errorText({ code: 'DEV_TCPIP_REAPPEAR_TIMEOUT', message: 'x' })).toBe('设备没有以无线方式重新出现。确认手机 IP 后用「已知地址」');
    expect(errorText({ code: 'CFG_PROFILE_VALIDATE_FAILED', message: 'x' })).toBe('主机或端口格式不正确');
    expect(errorText({ code: 'CFG_PROFILE_VALIDATE_FAILED', message: 'x', details: { field: 'alias' } })).toBe('别名不能超过 32 个字符');
    expect(errorText({ code: 'CFG_PROFILE_VALIDATE_FAILED', message: 'x', details: { field: 'host', reason: 'address_in_use' } })).toBe('这个地址已被另一台已配对设备使用');
    expect(errorText({ code: 'CFG_PROFILE_NOT_FOUND', message: 'x' })).toBe('这台设备已从已配对设备中移除，列表已刷新');
    for (const code of ['CFG_PROFILE_ALIAS_DUPLICATE', 'CFG_PAIRING_NOT_FOUND']) {
      expect(errorText({ code, message: '原始' }), code).toBe(`操作失败：原始（${code}）`);
    }
    // 已配对设备「连接」失败：提醒地址可能变了
    expect(pairedConnectErrorText({ code: 'DEV_CONNECT_FAILED', message: 'x' })).toBe('连接失败。核对 IP 和端口是否变了：可「刷新端口」或「编辑」');
    expect(pairedConnectErrorText({ code: 'DEV_CONNECT_TIMEOUT', message: 'x' })).toBe('连接超时（15 秒）。确认手机 Wi-Fi 已开启');
    expect(pairedConnectErrorText({ code: 'CFG_PROFILE_NOT_FOUND', message: 'x' })).toBe('这台设备已从已配对设备中移除，列表已刷新');
  });
});

describe('字典 · v1.2 新增枚举', () => {
  it('pairing_status 含 waiting / discovering；pairing_method 两种；connection_mode 的无线方式', () => {
    const label = (dict: ReadonlyArray<{ code: string; label: string }>, code: string): string | undefined => dict.find((d) => d.code === code)?.label;
    expect(label(pairingStatus, 'waiting')).toBe('等待扫码');
    expect(label(pairingStatus, 'discovering')).toBe('发现端口中');
    expect(label(pairingStatus, 'failed')).toBe('失败');
    expect(pairingMethod.map((m) => m.code)).toEqual(['code', 'qr']);
    expect(label(connectionMode, 'wireless_pairing')).toBe('无线调试（配对）');
    expect(label(connectionMode, 'wireless_tcpip')).toBe('无线（TCP 端口）');
    // 枚举码表与契约 3.4.3 一致
    expect(PAIRING_STATUSES).toEqual(['idle', 'waiting', 'pairing', 'paired', 'discovering', 'connecting', 'failed']);
    expect(MDNS_SERVICE_TYPES).toEqual(['pairing', 'connect']);
  });
});

describe('字典 · v1.6 property_group（系统属性分组）', () => {
  it('共 13 项，code 与中文名的顺序照抄枚举池（即界面上的分组显示顺序）；只作折叠标题，不带颜色', () => {
    expect(propertyGroup.map((g) => g.code)).toEqual(['build', 'hardware', 'product', 'boot', 'storage', 'services', 'network', 'media', 'runtime', 'debug', 'vendor', 'config', 'other']);
    expect(propertyGroup.map((g) => g.label)).toEqual(['系统版本与构建', '硬件平台', '产品信息', '启动与安全', '存储与加密', '系统服务状态', '网络与通话', '多媒体与外设', '运行时与兼容性', '调试与日志', '厂商定制', '系统配置与状态', '其他']);
    expect(propertyGroup).toHaveLength(13);
    for (const g of propertyGroup) expect(Object.keys(g).sort(), g.code).toEqual(['code', 'label']);
  });
});
