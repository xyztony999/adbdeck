import { describe, expect, it, vi } from 'vitest';
import { FakeDgram, type FakeDgramSocket, type MdnsName, type WirelessDiscoverOptions } from '../src';
import { makeRig, waitFor, type Rig } from './helpers';
import { buildMessage, CONNECT_NAME, DEVICE_IP, HOST_NAME, queryName, queryType } from './mdns-fixtures';

// 补查编码的逐名隔离（wireless.ts onMessage 的补查循环）。
// 解析器产出的名字必可原样回编码（mdns.test 已证），所以会话层走到「编码失败」只能是因为别处出了问题——
// 这里人为让某个名字的编码失败，验证它不会拖累同一批里其他名字的补查：只替换编码器，解析器 / 会话 / 汇总器都用真实实现。

const encoder = vi.hoisted(() => ({ failFirstLabel: null as string | null }));

vi.mock('../src/mdns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/mdns')>();
  return {
    ...actual,
    encodeMdnsQuery: (name: string | MdnsName, type: number): Uint8Array => {
      const first = (typeof name === 'string' ? name.split('.') : name)[0];
      if (encoder.failFirstLabel !== null && first === encoder.failFirstLabel) {
        throw new RangeError(`DNS 标签超过 63 字节：${first}`);
      }
      return actual.encodeMdnsQuery(name, type);
    },
  };
});
// P-06 守卫：不得创建真实套接字
vi.mock('node:dgram', () => ({
  createSocket: vi.fn(() => {
    throw new Error('P-06：测试中不得创建真实 UDP 套接字');
  }),
}));

const BAD: MdnsName = ['bad-实例', ...CONNECT_NAME];
const GOOD: MdnsName = ['good-1', ...CONNECT_NAME];
const GOOD_2: MdnsName = ['good-2', ...CONNECT_NAME];
const BAD_HOST: MdnsName = ['bad-host', 'local'];
const GOOD_HOST: MdnsName = ['good-host', 'local'];

async function started(rig: Rig, options: WirelessDiscoverOptions): Promise<{ promise: Promise<unknown>; socket: FakeDgramSocket }> {
  const dgram = rig.dgram as FakeDgram;
  const promise = rig.core.wireless.discover(options);
  await waitFor(() => dgram.sockets.some((s) => s.listening && s.sent.length > 0));
  return { promise, socket: dgram.last };
}

describe('补查编码逐名隔离：某个名字编码失败不拖累同批其他名字', () => {
  it('缺 SRV 的名字里有一个编码失败（排在最前）：其后的名字照常补查；失败的名字只记一行、不再重试，发现不受影响', async () => {
    encoder.failFirstLabel = BAD[0]!;
    const dgram = new FakeDgram();
    const rig = makeRig({ dgram });
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
    const packet = buildMessage({
      answers: [
        { kind: 'PTR', name: CONNECT_NAME, target: BAD },
        { kind: 'PTR', name: CONNECT_NAME, target: GOOD },
      ],
    });
    socket.receive(packet);
    // 失败的名字不产生查询；合法名字的 SRV 补查照常发出
    expect(socket.sent).toHaveLength(2);
    expect(queryName(socket.sent[1]!.msg)).toEqual(GOOD);
    expect(queryType(socket.sent[1]!.msg)).toBe(33);
    // 同一报文再来一次：失败的名字不再重试（结果确定），已补查的名字不重复发
    socket.receive(packet);
    expect(socket.sent).toHaveLength(2);
    const failures = rig.logs.filter((l) => l.includes('mdns 补查编码失败'));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('bad-实例');
    // 发现本身不受影响：合法条目照常完成
    socket.receive(
      buildMessage({
        answers: [{ kind: 'SRV', name: GOOD, port: 37001, target: HOST_NAME }],
        additionals: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }],
      }),
    );
    const result = await promise;
    expect(result).toEqual({
      services: [{ name: 'good-1', serviceType: 'connect', host: DEVICE_IP, port: 37001 }],
      unavailable: false,
      scannedMs: 0,
    });
    expect(rig.logs.filter((l) => l.includes('mdns 应答处理失败'))).toHaveLength(0);
    expect(dgram.open).toHaveLength(0);
  });

  it('缺 A 的主机名里有一个编码失败（排在中间）：前后两个主机名的 A 补查都发出', async () => {
    encoder.failFirstLabel = BAD_HOST[0]!;
    const dgram = new FakeDgram();
    const rig = makeRig({ dgram });
    const { promise, socket } = await started(rig, { services: ['connect'], timeoutMs: 80 });
    socket.receive(
      buildMessage({
        answers: [
          { kind: 'PTR', name: CONNECT_NAME, target: GOOD },
          { kind: 'PTR', name: CONNECT_NAME, target: GOOD_2 },
          { kind: 'PTR', name: CONNECT_NAME, target: BAD },
        ],
        additionals: [
          { kind: 'SRV', name: GOOD, port: 37001, target: GOOD_HOST },
          { kind: 'SRV', name: GOOD_2, port: 37002, target: BAD_HOST },
          { kind: 'SRV', name: BAD, port: 37003, target: HOST_NAME },
        ],
      }),
    );
    // 首轮 PTR 查询 + 两条 A 补查（good-host、Pixel-8）；bad-host 被跳过
    expect(socket.sent).toHaveLength(3);
    expect(socket.sent.slice(1).map((d) => queryName(d.msg))).toEqual([GOOD_HOST, HOST_NAME]);
    expect(socket.sent.slice(1).every((d) => queryType(d.msg) === 1)).toBe(true);
    const result = await promise;
    // 三条都完成（缺 A 的 host 取应答源地址）
    expect(result).toEqual({
      services: [
        { name: 'good-1', serviceType: 'connect', host: DEVICE_IP, port: 37001 },
        { name: 'good-2', serviceType: 'connect', host: DEVICE_IP, port: 37002 },
        { name: 'bad-实例', serviceType: 'connect', host: DEVICE_IP, port: 37003 },
      ],
      unavailable: false,
      scannedMs: 0,
    });
    expect(rig.logs.filter((l) => l.includes('mdns 补查编码失败'))).toHaveLength(1);
    expect(rig.logs.filter((l) => l.includes('mdns 应答处理失败'))).toHaveLength(0);
  });
});
