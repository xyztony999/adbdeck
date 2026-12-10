import { beforeEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { mountUi, mockResizeObserver } from '@/test-utils';
import ScreenshotCanvas from '@/components/ScreenshotCanvas.vue';

// 画布坐标换算：容器 400×800 → 1080×2400 等比渲染为 360×800
const mouse = (type: string, offsetX: number, offsetY: number): MouseEvent => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(ev, 'offsetX', { value: offsetX });
  Object.defineProperty(ev, 'offsetY', { value: offsetY });
  return ev;
};

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('ScreenshotCanvas · 点按 / 滑动 / 越界', () => {
  beforeEach(() => {
    mockResizeObserver(400, 800);
  });

  it('单击换算为屏幕坐标并 emit tap；标记点按位置', async () => {
    const { wrapper } = mountUi(ScreenshotCanvas, { props: { url: 'data:image/png;base64,AAAA', width: 1080, height: 2400, mark: null } });
    await flush();
    await flush();
    const img = wrapper.get('[data-testid="canvas-img"]');
    img.element.dispatchEvent(mouse('mousedown', 180, 400));
    img.element.dispatchEvent(mouse('mouseup', 180, 400));
    expect(wrapper.emitted('tap')).toEqual([[{ x: 540, y: 1200 }]]);
    expect(wrapper.emitted('swipe')).toBeUndefined();
    // 外部 mark 变化 → 画布上出现标记
    await wrapper.setProps({ mark: { x: 540, y: 1200 } });
    expect(wrapper.find('.canvas__mark').exists()).toBe(true);
  });

  it('拖拽（位移 > 3 px）emit swipe，时长夹到 50–5 000；轨迹线显示', async () => {
    const { wrapper } = mountUi(ScreenshotCanvas, { props: { url: 'data:image/png;base64,AAAA', width: 1080, height: 2400 } });
    await flush();
    const img = wrapper.get('[data-testid="canvas-img"]');
    img.element.dispatchEvent(mouse('mousedown', 100, 100));
    img.element.dispatchEvent(mouse('mousemove', 150, 200));
    await nextTick();
    expect(wrapper.find('.canvas__trail').exists()).toBe(true);
    img.element.dispatchEvent(mouse('mouseup', 200, 300));
    const swipe = wrapper.emitted('swipe');
    expect(swipe).toHaveLength(1);
    expect(swipe?.[0][0]).toEqual({ x: 300, y: 300 });
    expect(swipe?.[0][1]).toEqual({ x: 600, y: 900 });
    const duration = swipe?.[0][2] as number;
    expect(duration).toBeGreaterThanOrEqual(50);
    expect(duration).toBeLessThanOrEqual(5000);
    expect(wrapper.emitted('tap')).toBeUndefined();
    await nextTick();
    expect(wrapper.find('.canvas__trail').exists()).toBe(false);
  });

  it('位移 ≤ 3 px 视为点按而非滑动', async () => {
    const { wrapper } = mountUi(ScreenshotCanvas, { props: { url: 'data:image/png;base64,AAAA', width: 1080, height: 2400 } });
    await flush();
    const img = wrapper.get('[data-testid="canvas-img"]');
    img.element.dispatchEvent(mouse('mousedown', 100, 100));
    img.element.dispatchEvent(mouse('mouseup', 102, 101));
    expect(wrapper.emitted('tap')).toHaveLength(1);
    expect(wrapper.emitted('swipe')).toBeUndefined();
  });

  it('坐标超出屏幕范围：不发请求，emit outOfRange', async () => {
    const { wrapper } = mountUi(ScreenshotCanvas, { props: { url: 'data:image/png;base64,AAAA', width: 1080, height: 2400 } });
    await flush();
    const img = wrapper.get('[data-testid="canvas-img"]');
    img.element.dispatchEvent(mouse('mousedown', 10, 10));
    img.element.dispatchEvent(mouse('mouseup', 400, 10));
    expect(wrapper.emitted('outOfRange')).toHaveLength(1);
    expect(wrapper.emitted('tap')).toBeUndefined();
  });

  it('禁用（设备不可用 / 截图中 / 无画面）时不响应输入；截图时显示覆盖层', async () => {
    const { wrapper } = mountUi(ScreenshotCanvas, { props: { url: 'data:image/png;base64,AAAA', width: 1080, height: 2400, disabled: true, capturing: true } });
    await flush();
    const img = wrapper.get('[data-testid="canvas-img"]');
    img.element.dispatchEvent(mouse('mousedown', 10, 10));
    img.element.dispatchEvent(mouse('mouseup', 10, 10));
    expect(wrapper.emitted('tap')).toBeUndefined();
    expect(wrapper.text()).toContain('正在截图…');
    const empty = mountUi(ScreenshotCanvas, { props: { url: null, width: 100, height: 200 } }).wrapper;
    expect(empty.find('[data-testid="canvas-img"]').exists()).toBe(false);
  });

  it('图片尺寸钉在等比缩放后的渲染尺寸（否则按原图分辨率铺开，被容器裁掉右侧和下方）', async () => {
    const { wrapper } = mountUi(ScreenshotCanvas, { props: { url: 'data:image/png;base64,AAAA', width: 1080, height: 2400 } });
    await flush();
    await flush();
    // 容器 400×800：1080×2400 等比渲染为 360×800
    const style = wrapper.get('[data-testid="canvas-img"]').attributes('style') ?? '';
    expect(style).toContain('width: 360px');
    expect(style).toContain('height: 800px');
  });
});
