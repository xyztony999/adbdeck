// 核心单测夹具：全部经 FakeRunner 隔离，永不调用真实 adb / 真机（P-06 / MC-03）。
import { setTimeout as delay } from 'node:timers/promises';
import {
  CoreError,
  createCore,
  createEventSink,
  FakeDgram,
  FakeRunner,
  type ActivityEvent,
  type ActivityTypeCode,
  type Core,
  type DgramSocketFactory,
  type ErrorCode,
  type Timeouts,
} from '../src';

export interface Rig {
  core: Core;
  fake: FakeRunner;
  /** 注入的 UDP 套接字工厂（默认 FakeDgram：测试永不打开真实套接字，P-06 / MC-03） */
  dgram: DgramSocketFactory;
  events: ActivityEvent[];
  logs: string[];
  /** 注入时钟的当前值（ms） */
  tick(): void;
  now(): number;
}

export interface RigOptions {
  /** 传 null 表示不脚本化 devices -l */
  devices?: Array<{ serial: string; state?: string; model?: string; product?: string }> | null;
  timeouts?: Partial<Timeouts>;
  source?: 'client' | 'mcp';
  /** UDP 套接字工厂；缺省为 FakeDgram（真实 dgram 永不进入测试） */
  dgram?: DgramSocketFactory;
}

export const FAST_TIMEOUts: Partial<Timeouts> = {
  trackSettle: 5,
  pollInterval: 2,
  waitOnline: 15,
  waitReappear: 15,
};

/** 创建核心实例：adb 路径固定为 /fake/adb（不触达文件系统探测），`adb version` 固定成功 */
export function makeRig(options: RigOptions = {}): Rig {
  const fake = new FakeRunner();
  fake.on('version', () => ({ stdout: 'Android Debug Bridge version 1.0.41\nVersion 35.0.2\nInstalled as /fake/adb\n' }));
  if (options.devices !== null) fake.setDevices(options.devices ?? [{ serial: 'S1', state: 'device', model: 'Pixel 8', product: 'shiba' }]);
  const events: ActivityEvent[] = [];
  const logs: string[] = [];
  let now = 1_700_000_000_000;
  const dgram = options.dgram ?? new FakeDgram();
  const core = createCore({
    runner: fake,
    dgram,
    source: options.source ?? 'client',
    adbPath: '/fake/adb',
    events: createEventSink((err, event) => {
      logs.push(`handler error (${event.type}): ${err instanceof Error ? err.message : String(err)}`);
    }),
    now: () => now,
    log: {
      error: (m) => logs.push(`error: ${m}`),
      warn: (m) => logs.push(`warn: ${m}`),
    },
    timeouts: { ...FAST_TIMEOUts, ...(options.timeouts ?? {}) },
  });
  core.events.on((e) => events.push(e));
  return {
    core,
    fake,
    dgram,
    events,
    logs,
    tick: () => {
      now += 1;
    },
    now: () => now,
  };
}

/** 等待一个宏任务周期 */
export async function tick(): Promise<void> {
  await delay(0);
}

/** 轮询直到条件成立或超时（默认 3 s：CI 高负载下 track settle 时序会比本地慢，1 s 偶发超限） */
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 3_000, stepMs = 2): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await predicate();
    if (ok) return;
    if (Date.now() > deadline) throw new Error('waitFor: 条件在给定时间内未成立');
    await delay(stepMs);
  }
}

/** 断言 Promise 以指定错误码 reject，并返回该错误 */
export async function expectRejection(promise: Promise<unknown>, code: ErrorCode): Promise<CoreError> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  if (!caught) throw new Error(`期望 reject ${code}，但已 resolve`);
  if (!(caught instanceof CoreError)) throw new Error(`期望 CoreError(${code})，实际为 ${String(caught)}`);
  if (caught.code !== code) throw new Error(`期望错误码 ${code}，实际为 ${caught.code}：${caught.message}`);
  return caught;
}

/** 构造结构完整的 PNG（签名 + IHDR 宽高 + tail 个填充字节 + IEND 结束块）；填充数据无效，但宽高可解析、文件完整 */
export function pngBytes(width: number, height: number, tail = 8): Uint8Array {
  const bytes = new Uint8Array(8 + 8 + 13 + 4 + tail + 12);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], bytes.length - 12);
  return bytes;
}

export type AnyActivityEvent = { [K in ActivityTypeCode]: ActivityEvent<K> }[ActivityTypeCode];

export function lastEvent<T extends ActivityEvent['type']>(rig: Rig, type: T): ActivityEvent<T> {
  const found = [...rig.events].reverse().find((e) => e.type === type);
  if (!found) throw new Error(`没有类型为 ${type} 的活动事件`);
  return found as ActivityEvent<T>;
}

export function eventsOf<T extends ActivityEvent['type']>(rig: Rig, type: T): Array<ActivityEvent<T>> {
  return rig.events.filter((e) => e.type === type) as Array<ActivityEvent<T>>;
}
