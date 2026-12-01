// 组件测试辅助（desktop-ui / happy-dom）：统一挂载 AntD + Pinia，并安装假桥（不连真实 IPC，EC-05）
import { mount, type GlobalMountOptions } from '@vue/test-utils';
import type { Component } from 'vue';
import Antd from 'ant-design-vue';
import { createPinia, type Pinia } from 'pinia';
import type { EventChannel, IpcEventMap, RequestChannel } from '../../shared/channels';
import type { IpcResult } from '../../shared/result';
import type { AdbdeckBridge } from '../../preload';

export type FakeResponder = (channel: RequestChannel, payload: unknown) => IpcResult<unknown> | Promise<IpcResult<unknown>> | undefined;

/** 假桥：invoke 走 responder；on 登记 handler，可用 emit 广播 */
export interface FakeBridge extends AdbdeckBridge {
  invoke: AdbdeckBridge['invoke'];
  on: AdbdeckBridge['on'];
  emit<C extends EventChannel>(channel: C, payload: IpcEventMap[C]): void;
  calls: Array<{ channel: string; payload: unknown }>;
}

export const createFakeBridge = (responder: FakeResponder = () => undefined): FakeBridge => {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const calls: Array<{ channel: string; payload: unknown }> = [];
  const bridge: FakeBridge = {
    invoke: (async (channel: RequestChannel, payload?: unknown) => {
      calls.push({ channel, payload });
      const r = await responder(channel, payload);
      return r ?? { ok: true, data: undefined };
    }) as FakeBridge['invoke'],
    on: ((channel: EventChannel, handler: (payload: unknown) => void) => {
      if (!handlers.has(channel)) handlers.set(channel, new Set());
      handlers.get(channel)?.add(handler);
      return () => {
        handlers.get(channel)?.delete(handler);
      };
    }) as FakeBridge['on'],
    emit(channel, payload) {
      for (const h of Array.from(handlers.get(channel) ?? [])) h(payload);
    },
    calls,
  };
  return bridge;
};

export interface MountOptions {
  pinia?: Pinia;
  props?: Record<string, unknown>;
  global?: GlobalMountOptions;
  slots?: Record<string, unknown>;
  responder?: FakeResponder;
}

export const ok = <T>(data: T): IpcResult<T> => ({ ok: true, data });
export const fail = (code: string, message: string, details?: Record<string, unknown>): IpcResult<never> => ({ ok: false, error: { code, message, ...(details ? { details } : {}) } });

export const mountUi = (component: Component, options: MountOptions = {}) => {
  const bridge = createFakeBridge(options.responder);
  (globalThis as { adbdeck?: AdbdeckBridge }).adbdeck = bridge;
  const pinia = options.pinia ?? createPinia();
  const wrapper = mount(component, {
    props: options.props,
    slots: options.slots as never,
    global: {
      plugins: [Antd, pinia],
      ...(options.global ?? {}),
    },
    attachTo: document.body,
  });
  return { wrapper, bridge, pinia };
};

/** happy-dom 没有 ResizeObserver：按给定尺寸回调 contentRect */
export const mockResizeObserver = (width: number, height: number) => {
  const observers: ResizeObserverCallback[] = [];
  const Mock = class {
    constructor(cb: ResizeObserverCallback) {
      observers.push(cb);
      queueMicrotask(() => cb([{ contentRect: { width, height } } as ResizeObserverEntry], this as unknown as ResizeObserver));
    }
    observe() {
      // noop
    }
    disconnect() {
      // noop
    }
  };
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = Mock;
  return { observers };
};
