import { describe, expect, it } from 'vitest';
import { h } from 'vue';
import { mountUi } from '@/test-utils';
import InputPanel from '@/components/InputPanel.vue';
import TerminalOutput from '@/components/TerminalOutput.vue';
import VirtualList from '@/components/VirtualList.vue';
import type { StreamEntry } from '@/stores/terminal';

describe('InputPanel · 文本与按键', () => {
  it('含非 ASCII 时提示并禁用发送；ASCII 回车发送后清空', async () => {
    const { wrapper } = mountUi(InputPanel);
    const input = wrapper.get('[data-testid="input-text"]');
    await input.setValue('你好');
    expect(wrapper.text()).toContain('v1 只支持 ASCII');
    expect(wrapper.get('[data-testid="input-send"]').attributes('disabled')).toBeDefined();
    await input.setValue('hello world');
    expect(wrapper.get('[data-testid="input-send"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('[data-testid="input-send"]').trigger('click');
    expect(wrapper.emitted('submit-text')).toEqual([['hello world']]);
    expect((input.element as HTMLInputElement).value).toBe('');
  });

  it('常用键按钮与键码输入 emit submit-key；设备不可用时禁用', async () => {
    const { wrapper } = mountUi(InputPanel);
    await wrapper.get('[data-testid="key-HOME"]').trigger('click');
    expect(wrapper.emitted('submit-key')).toEqual([['HOME']]);
    const disabled = mountUi(InputPanel, { props: { disabled: true } }).wrapper;
    expect(disabled.get('[data-testid="key-BACK"]').attributes('disabled')).toBeDefined();
    expect(disabled.get('[data-testid="input-send"]').attributes('disabled')).toBeDefined();
  });
});

describe('TerminalOutput · 命令回显 / 输出 / 尾行', () => {
  it('渲染 $ 回显、stdout / stderr 行与终态尾行', () => {
    const entry: StreamEntry = {
      commandId: 'cmd_x',
      serial: 'ABC',
      command: 'ls -la',
      status: 'succeeded',
      startedAt: 't',
      stdout: 'a\nb',
      stderr: 'e',
      record: { id: 'cmd_core', serial: 'ABC', source: 'client', command: 'ls -la', argv: [], stdout: 'a\nb', stderr: 'e', exitCode: 0, startedAt: 't', durationMs: 320, status: 'succeeded', truncated: false },
    };
    const { wrapper } = mountUi(TerminalOutput, { props: { entries: [entry] } });
    const lines = wrapper.findAll('.term__line').map((l) => l.text());
    expect(lines[0]).toBe('$ ls -la');
    expect(lines).toContain('a');
    expect(lines).toContain('b');
    expect(lines).toContain('e');
    expect(lines[lines.length - 1]).toBe('退出码 0 · 320 ms · 成功');
    expect(wrapper.find('.term__line--stderr').text()).toBe('e');
  });

  it('运行中显示「运行中」；超时 / 取消 / 截断有对应尾行；无命令时显示空态', () => {
    const base = { commandId: 'c', serial: 'ABC', command: 'x', startedAt: 't', stdout: '', stderr: '' };
    const rec = (status: 'timeout' | 'cancelled', truncated: boolean) => ({ ...base, status, record: { id: 'r', serial: 'ABC', source: 'client' as const, command: 'x', argv: [], stdout: '', stderr: '', exitCode: null, startedAt: 't', durationMs: 30000, status, truncated } });
    const running = mountUi(TerminalOutput, { props: { entries: [{ ...base, status: 'running', record: null }] } }).wrapper;
    expect(running.text()).toContain('运行中');
    const timeout = mountUi(TerminalOutput, { props: { entries: [rec('timeout', true)] } }).wrapper;
    expect(timeout.text()).toContain('超过 30 秒未结束，已终止');
    expect(timeout.text()).toContain('输出超过 1 MB，已截断');
    const cancelled = mountUi(TerminalOutput, { props: { entries: [rec('cancelled', false)] } }).wrapper;
    expect(cancelled.text()).toContain('已取消');
    expect(mountUi(TerminalOutput, { props: { entries: [] } }).wrapper.text()).toContain('输入一条 shell 命令');
  });
});

describe('VirtualList · 虚拟滚动', () => {
  it('只渲染可视窗口 + 缓冲行；滚动后窗口移动并触发 scrollUp / reachBottom', async () => {
    const items = Array.from({ length: 1000 }, (_, i) => ({ id: i, name: `row-${i}` }));
    const { wrapper } = mountUi(VirtualList, {
      props: { items, itemHeight: 20, keyOf: (item: { id: number }) => item.id },
      slots: { default: ({ item }: { item: { name: string } }) => h('span', item.name) },
    });
    const list = wrapper.get('[data-testid="vlist"]');
    const el = list.element as HTMLElement;
    // happy-dom 没有布局：clientHeight 为 0 → 可视 0 + 上下各 5 行缓冲；scrollTop 用自定义属性模拟
    expect(wrapper.findAll('.vlist__row')).toHaveLength(10);
    expect(wrapper.findAll('.vlist__row')[0].text()).toBe('row-0');
    expect(wrapper.findAll('.vlist__row')[9].text()).toBe('row-9');
    expect((list.get('.vlist__total').element as HTMLElement).style.height).toBe('20000px');

    let top = 0;
    Object.defineProperty(el, 'scrollTop', { get: () => top, set: (v: number) => (top = v), configurable: true });
    top = 400;
    await list.trigger('scroll');
    const rows = wrapper.findAll('.vlist__row');
    expect(rows).toHaveLength(10);
    expect(rows[0].text()).toBe('row-15');
    expect(list.get('.vlist__window').attributes('style')).toContain('translateY(300px)');
    const slot = wrapper.findComponent({ name: 'VirtualList' });
    expect(slot.emitted('scrollUp')).toBeUndefined();

    top = 300;
    await list.trigger('scroll');
    expect(slot.emitted('scrollUp')).toHaveLength(1);

    // 到底（scrollHeight - scrollTop - clientHeight ≤ 阈值）触发 reachBottom
    top = 20000;
    await list.trigger('scroll');
    expect(slot.emitted('reachBottom')).toBeDefined();
  });

  it('不足一屏时不丢失条目', () => {
    const items = Array.from({ length: 3 }, (_, i) => ({ id: i }));
    const { wrapper } = mountUi(VirtualList, { props: { items, itemHeight: 20, keyOf: (item: { id: number }) => item.id } });
    expect(wrapper.findAll('.vlist__row')).toHaveLength(3);
  });
});
