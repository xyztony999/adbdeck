import { describe, expect, it } from 'vitest';
import {
  encodeMdnsQuery,
  MDNS_RECORD_TYPES,
  MDNS_TTL,
  parseMdnsMessage,
  type MdnsMessage,
  type MdnsName,
  type MdnsPtrRecord,
} from '../src';
import {
  addressResponse,
  buildMessage,
  CONNECT_NAME,
  DEVICE_IP,
  deviceResponse,
  DnsWriter,
  HOST_NAME,
  OTHER_IP,
  pairingResponse,
  PAIRING_NAME,
  pseudoRandomBytes,
  queryName,
  queryType,
  RECORD_TYPES,
  type DnsLabel,
  type FixtureRecord,
} from './mdns-fixtures';

// core.wireless.discover 的报文层（契约 §4.4.2 实现要点）：查 PTR，解析 PTR / SRV / TXT / A，支持名字压缩指针；
// 解析失败的报文丢弃不报错——任何截断 / 畸形输入都不得抛出。解析出的名字必可原样回编码（补查要用它发查询）。

const SERVICE = ['adb-1a2b-3c4d', ...CONNECT_NAME];
const ascii = (text: string): number[] => Array.from(Buffer.from(text, 'utf8'));
/** 22 个 0xFF：非法 UTF-8。宽松解码成 22 个 U+FFFD 后是 66 字节，超过单个标签的上限——这样的名字无法回编码 */
const ILL_FORMED: DnsLabel = Array.from({ length: 22 }, () => 0xff);

/** 12 字节报文头：QR=1，各区段计数可指定 */
function header(counts: [questions: number, answers: number, authorities: number, additionals: number]): number[] {
  return [0x00, 0x00, 0x84, 0x00, ...toU16(counts[0]), ...toU16(counts[1]), ...toU16(counts[2]), ...toU16(counts[3])];
}

function toU16(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff];
}

describe('mDNS 查询编码', () => {
  it('PTR 查询：ID 0、单问题、QTYPE=PTR、QCLASS = IN（组播提问，不置 QU）', () => {
    const query = encodeMdnsQuery('_adb-tls-connect._tcp.local', MDNS_RECORD_TYPES.PTR);
    expect(Array.from(query)).toEqual([
      0x00, 0x00, // ID
      0x00, 0x00, // flags：查询（QR=0）
      0x00, 0x01, // QDCOUNT
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // AN / NS / AR
      ...ascii('\x10_adb-tls-connect'), ...ascii('\x04_tcp'), ...ascii('\x05local'), 0x00,
      0x00, 0x0c, // QTYPE = PTR
      0x00, 0x01, // QCLASS = IN
    ]);
  });

  it('qu = true 时置 QU 位（QCLASS = IN | QU，请求单播应答），其余字节不变', () => {
    const plain = encodeMdnsQuery('_adb-tls-connect._tcp.local', MDNS_RECORD_TYPES.PTR);
    const qu = encodeMdnsQuery('_adb-tls-connect._tcp.local', MDNS_RECORD_TYPES.PTR, true);
    expect(Array.from(qu.subarray(-2))).toEqual([0x80, 0x01]);
    expect(Array.from(qu.subarray(0, -2))).toEqual(Array.from(plain.subarray(0, -2)));
  });

  it('点分字符串（可带结尾点）与标签数组编码一致；A / SRV 查询只差 QTYPE', () => {
    const fromLabels = encodeMdnsQuery(['Pixel-8', 'local'], MDNS_RECORD_TYPES.A);
    expect(Array.from(encodeMdnsQuery('Pixel-8.local.', MDNS_RECORD_TYPES.A))).toEqual(Array.from(fromLabels));
    expect(Array.from(fromLabels.subarray(-4))).toEqual([0x00, 0x01, 0x00, 0x01]);
    expect(Array.from(encodeMdnsQuery('Pixel-8.local', MDNS_RECORD_TYPES.SRV).subarray(-4))).toEqual([0x00, 0x21, 0x00, 0x01]);
  });

  it('单个标签超过 63 字节、名字线格式超过 255 字节 → RangeError（调用方兜底，不产生非法报文）', () => {
    expect(() => encodeMdnsQuery('a'.repeat(64), MDNS_RECORD_TYPES.A)).toThrowError(RangeError);
    expect(() => encodeMdnsQuery(['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(63), 'e'.repeat(63)], MDNS_RECORD_TYPES.A)).toThrowError(
      RangeError,
    );
    // 恰 255 字节（含各标签长度前缀与根标签）是合法上限
    expect(() => encodeMdnsQuery(['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)], MDNS_RECORD_TYPES.A)).not.toThrow();
  });

  it('MDNS_TTL = 255：RFC 6762 §11 规定组播报文以 TTL 255 发送（协议常量，不属于契约 §3.4.3 的组播端点）', () => {
    expect(MDNS_TTL).toBe(255);
  });
});

describe('parseMdnsMessage：应答解析（RFC 1035 线格式）', () => {
  it('PTR / SRV / TXT / A：未压缩与名字压缩两种编码解析结果一致', () => {
    const plain = deviceResponse({ compress: false, ttl: 4500 });
    const packed = deviceResponse({ compress: true, ttl: 4500 });
    // 夹具确实用了压缩：报文更短且含指针
    expect(packed.length).toBeLessThan(plain.length);
    expect(Array.from(packed).filter((byte) => (byte & 0xc0) === 0xc0).length).toBeGreaterThan(0);
    for (const packet of [plain, packed]) {
      const message = parseMdnsMessage(packet);
      expect(message).toMatchObject({ isResponse: true, truncated: false, partial: false });
      expect(message.answers).toEqual([{ kind: 'PTR', name: CONNECT_NAME, target: SERVICE, ttl: 4500 }]);
      expect(message.additionals).toEqual([
        { kind: 'SRV', name: SERVICE, port: 37_123, target: HOST_NAME, ttl: 4500 },
        { kind: 'TXT', name: SERVICE, strings: [], ttl: 4500 },
        { kind: 'A', name: HOST_NAME, address: DEVICE_IP, ttl: 4500 },
      ]);
    }
  });

  it('legacy 应答回显的 question 被跳过；非 ASCII 实例名按 UTF-8 解码', () => {
    const packet = buildMessage({
      compress: true,
      questions: [CONNECT_NAME],
      answers: [{ kind: 'PTR', name: CONNECT_NAME, target: ['安卓-01', ...CONNECT_NAME] }],
      additionals: [
        { kind: 'SRV', name: ['安卓-01', ...CONNECT_NAME], port: 37_777, target: HOST_NAME },
        { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
      ],
    });
    const message = parseMdnsMessage(packet);
    expect(message.partial).toBe(false);
    expect(message.answers).toEqual([{ kind: 'PTR', name: CONNECT_NAME, target: ['安卓-01', ...CONNECT_NAME], ttl: 120 }]);
    expect(message.additionals).toEqual([
      { kind: 'SRV', name: ['安卓-01', ...CONNECT_NAME], port: 37_777, target: HOST_NAME, ttl: 120 },
      { kind: 'A', name: HOST_NAME, address: DEVICE_IP, ttl: 120 },
    ]);
  });

  it('压缩指针链（指针 → 指针 → … → 标签，1 到 5 级）与指向其他记录名字内部的指针都能解析', () => {
    const w = new DnsWriter(true);
    w.bytes.push(...header([0, 6, 0, 0]));
    // R1：实例名全文（TXT）——使 `_adb-tls-connect` 标签的偏移被登记
    w.record({ kind: 'TXT', name: SERVICE, strings: [] }, 120);
    const connectLabelOffset = 12 + 1 + 'adb-1a2b-3c4d'.length;
    // 每轮写一条 PTR：owner 与 RDATA 都指向「上一级指针」的位置。第 n 轮的名字 = n 级指针链 + 标签
    let previous = connectLabelOffset;
    for (let jumps = 1; jumps <= 5; jumps++) {
      const pointerAt = w.offset;
      w.u16(0xc000 | previous);
      w.u16(RECORD_TYPES.PTR).u16(1).u32(120).u16(2).u16(0xc000 | previous);
      previous = pointerAt;
    }
    const message = parseMdnsMessage(Uint8Array.from(w.bytes));
    expect(message.partial).toBe(false);
    expect(message.answers).toEqual([
      { kind: 'TXT', name: SERVICE, strings: [], ttl: 120 },
      // 第 1 轮：指针 → 标签
      { kind: 'PTR', name: CONNECT_NAME, target: CONNECT_NAME, ttl: 120 },
      // 第 2–5 轮：指针 → 指针 →（…）→ 标签
      { kind: 'PTR', name: CONNECT_NAME, target: CONNECT_NAME, ttl: 120 },
      { kind: 'PTR', name: CONNECT_NAME, target: CONNECT_NAME, ttl: 120 },
      { kind: 'PTR', name: CONNECT_NAME, target: CONNECT_NAME, ttl: 120 },
      { kind: 'PTR', name: CONNECT_NAME, target: CONNECT_NAME, ttl: 120 },
    ]);
  });

  it('查询（QR=0，如本机经组播回环收到的自身查询）不是应答；TC 位如实报告', () => {
    expect(parseMdnsMessage(buildMessage({ response: false, answers: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }] })).isResponse).toBe(false);
    expect(parseMdnsMessage(deviceResponse({ truncated: true })).truncated).toBe(true);
    expect(parseMdnsMessage(deviceResponse()).truncated).toBe(false);
  });

  it('非 UTF-8 安全的输入与过短报文：返回空且 partial，不抛出', () => {
    for (const input of [new Uint8Array(0), new Uint8Array(11), null, undefined, 'abc', {}, 42]) {
      const message = parseMdnsMessage(input as never);
      expect(message).toEqual({ isResponse: false, truncated: false, answers: [], additionals: [], partial: true });
    }
  });
});

describe('parseMdnsMessage：截断 / 畸形报文丢弃不报错（契约 §4.4.2）', () => {
  it('截断到任意长度都不抛出：能解析的保留，其余丢弃并标记 partial', () => {
    const packet = deviceResponse();
    for (let length = 0; length <= packet.length; length++) {
      const message = parseMdnsMessage(packet.subarray(0, length));
      expect(message.isResponse, `length=${length}`).toBe(length >= 12);
      expect(message.partial, `length=${length}`).toBe(length < packet.length);
      // 已完整到达的答案仍然可用：PTR 应答占报文的前 67 字节（头 12 + 名字 29 + 定长 10 + RDATA 16 = 实例标签 + 指针）
      expect(message.answers.length, `length=${length}`).toBe(length >= 67 ? 1 : 0);
    }
    const complete = parseMdnsMessage(packet);
    expect(complete.answers).toHaveLength(1);
    expect(complete.additionals).toHaveLength(3);
  });

  it('随机垃圾、伪造头（QR=1 + 满计数 + 大量指针字节）都不抛出', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const garbage = pseudoRandomBytes(12 + (seed % 220), seed);
      expect(() => parseMdnsMessage(garbage), `seed=${seed}`).not.toThrow();
      garbage[2] = 0x80 | garbage[2]!;
      expect(() => parseMdnsMessage(garbage), `seed=${seed} (QR)`).not.toThrow();
    }
    const hostile = pseudoRandomBytes(400, 7);
    for (let i = 12; i < hostile.length; i++) hostile[i] = i % 3 === 0 ? 0xc0 : i % 7;
    hostile.set(header([0xffff, 0xffff, 0xffff, 0xffff]), 0);
    expect(() => parseMdnsMessage(hostile)).not.toThrow();
    // 畸形指针的典型形态：指向自身 / 向前指 / 越界 / 指针缺一字节 / 成环
    for (const body of [
      [0xc0, 0x0c],
      [0xc0, 0x20, 0x00, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0],
      [0xc0, 0xff, 0x00, 0x0c],
      [0xc0],
      [3, 0x61, 0x62, 0xc0, 0x0c],
    ]) {
      const packet = Uint8Array.from([...header([0, 1, 0, 0]), ...body]);
      const message = parseMdnsMessage(packet);
      expect(message.partial).toBe(true);
      expect(message.answers).toEqual([]);
    }
  });

  it('记录 RDATA 畸形只丢该条记录（降级为 OTHER），其后记录照常解析', () => {
    const packet = buildMessage({
      answers: [
        { kind: 'RAW', name: HOST_NAME, type: RECORD_TYPES.A, rdata: [192, 168, 1, 2, 99] },
        { kind: 'RAW', name: HOST_NAME, type: RECORD_TYPES.SRV, rdata: [0, 0, 1] },
        { kind: 'RAW', name: HOST_NAME, type: RECORD_TYPES.TXT, rdata: [5, 1, 2] },
        { kind: 'RAW', name: HOST_NAME, type: RECORD_TYPES.PTR, rdata: [0xc0] },
        { kind: 'AAAA', name: HOST_NAME, address: 'fe80:0:0:0:1a2b:3c4d:5e6f:7080' },
        { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
      ],
    });
    const message = parseMdnsMessage(packet);
    expect(message.partial).toBe(false);
    expect(message.answers.map((record) => record.kind)).toEqual(['OTHER', 'OTHER', 'OTHER', 'OTHER', 'OTHER', 'A']);
    expect(message.answers[0]).toMatchObject({ type: RECORD_TYPES.A, name: HOST_NAME });
    expect(message.answers[4]).toMatchObject({ type: RECORD_TYPES.AAAA });
    expect(message.answers[5]).toEqual({ kind: 'A', name: HOST_NAME, address: DEVICE_IP, ttl: 120 });
  });

  it('名字含非法 UTF-8（实例名 / owner / SRV 目标主机名）：只丢该条记录，其后的记录照常解析；未压缩与压缩（经指针引用）一致', () => {
    const bad = [ILL_FORMED, ...CONNECT_NAME];
    const records = {
      answers: [
        { kind: 'PTR', name: CONNECT_NAME, target: bad },
        { kind: 'PTR', name: CONNECT_NAME, target: SERVICE },
      ] as FixtureRecord[],
      additionals: [
        { kind: 'SRV', name: bad, port: 37_123, target: HOST_NAME },
        { kind: 'SRV', name: SERVICE, port: 37_123, target: HOST_NAME },
        { kind: 'SRV', name: SERVICE, port: 37_555, target: [ILL_FORMED, 'local'] },
        { kind: 'A', name: [ILL_FORMED, 'local'], address: DEVICE_IP },
        // TXT 字符串是任意字节、只作信息展示：非法 UTF-8 宽松解码，记录保留
        { kind: 'RAW', name: SERVICE, type: RECORD_TYPES.TXT, rdata: [2, 0xff, 0xfe] },
        { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
      ] as FixtureRecord[],
    };
    for (const compress of [false, true]) {
      const message = parseMdnsMessage(buildMessage({ ...records, compress }));
      expect(message.partial, `compress=${compress}`).toBe(false);
      expect(message.answers.map((record) => record.kind), `compress=${compress}`).toEqual(['OTHER', 'PTR']);
      expect(message.answers[0], `compress=${compress}`).toMatchObject({ kind: 'OTHER', type: RECORD_TYPES.PTR });
      expect(message.answers[1], `compress=${compress}`).toEqual({ kind: 'PTR', name: CONNECT_NAME, target: SERVICE, ttl: 120 });
      expect(message.additionals.map((record) => record.kind), `compress=${compress}`).toEqual([
        'OTHER',
        'SRV',
        'OTHER',
        'OTHER',
        'TXT',
        'A',
      ]);
      expect(message.additionals[1], `compress=${compress}`).toEqual({ kind: 'SRV', name: SERVICE, port: 37_123, target: HOST_NAME, ttl: 120 });
      expect(message.additionals[2], `compress=${compress}`).toMatchObject({ kind: 'OTHER', type: RECORD_TYPES.SRV });
      expect(message.additionals[4], `compress=${compress}`).toEqual({ kind: 'TXT', name: SERVICE, strings: ['\uFFFD\uFFFD'], ttl: 120 });
      expect(message.additionals[5], `compress=${compress}`).toEqual({ kind: 'A', name: HOST_NAME, address: DEVICE_IP, ttl: 120 });
    }
  });

  it('名字线格式恰 255 字节（RFC 1035 §2.3.4，含长度前缀与根标签）的记录保留且可回编码；多 1 字节即降级为 OTHER', () => {
    const atLimit = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)];
    const overLimit = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'e'.repeat(62)];
    // 夹具自检：两者的线格式分别是 255 / 256 字节
    const wireLength = (labels: string[]): number => labels.reduce((sum, label) => sum + 1 + label.length, 1);
    expect(wireLength(atLimit)).toBe(255);
    expect(wireLength(overLimit)).toBe(256);
    expect(() => encodeMdnsQuery(atLimit, MDNS_RECORD_TYPES.A)).not.toThrow();
    expect(() => encodeMdnsQuery(overLimit, MDNS_RECORD_TYPES.A)).toThrowError(RangeError);

    const message = parseMdnsMessage(
      buildMessage({
        answers: [
          { kind: 'PTR', name: CONNECT_NAME, target: atLimit },
          { kind: 'PTR', name: CONNECT_NAME, target: overLimit },
          { kind: 'SRV', name: overLimit, port: 1, target: HOST_NAME },
          { kind: 'SRV', name: SERVICE, port: 1, target: overLimit },
          { kind: 'A', name: overLimit, address: DEVICE_IP },
          { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
        ],
      }),
    );
    expect(message.partial).toBe(false);
    expect(message.answers.map((record) => record.kind)).toEqual(['PTR', 'OTHER', 'OTHER', 'OTHER', 'OTHER', 'A']);
    expect(message.answers[0]).toEqual({ kind: 'PTR', name: CONNECT_NAME, target: atLimit, ttl: 120 });
    expect(message.answers[1]).toMatchObject({ kind: 'OTHER', type: RECORD_TYPES.PTR });
    // 解析器与编码器的口径一致：留下来的名字，编码器一定接得住
    const target = (message.answers[0] as MdnsPtrRecord).target;
    expect(queryName(encodeMdnsQuery(target, MDNS_RECORD_TYPES.SRV))).toEqual(atLimit);
  });

  it('名字用到位 6–7 非 11 的长度字节（EDNS0 扩展标签）→ 丢弃其后内容，不抛出', () => {
    for (const bad of [0x40, 0x80]) {
      const packet = Uint8Array.from([0, 0, 0x84, 0, 0, 1, 0, 0, 0, 0, 0, 0, bad, 0x01, 0x61, 0, 0, 1, 0, 1]);
      const message = parseMdnsMessage(packet);
      expect(message.partial).toBe(true);
      expect(message.answers).toEqual([]);
    }
  });

  it('区段计数撒谎：question 过多则定位不到答案；additional 过多则保留已到达的记录并标记 partial', () => {
    const lying = parseMdnsMessage(buildMessage({ questions: [CONNECT_NAME], questionCount: 5, answers: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }] }));
    expect(lying).toMatchObject({ partial: true, answers: [], additionals: [] });
    const short = parseMdnsMessage(buildMessage({ additionalCount: 99, answers: [{ kind: 'A', name: HOST_NAME, address: OTHER_IP }], additionals: pairingResponseParts() }));
    expect(short.partial).toBe(true);
    expect(short.answers).toEqual([{ kind: 'A', name: HOST_NAME, address: OTHER_IP, ttl: 120 }]);
    expect(short.additionals.map((record) => record.kind)).toEqual(['SRV', 'TXT', 'A']);
  });

  it('authority 区段按计数读过才能定位 additional；其中的记录一并返回', () => {
    const packet = buildMessage({
      answers: [{ kind: 'PTR', name: PAIRING_NAME, target: ['adb-1a2b-aaaa', ...PAIRING_NAME] }],
      authorities: [{ kind: 'RAW', name: HOST_NAME, type: 47, rdata: [1, 2, 3] }],
      additionals: [{ kind: 'A', name: HOST_NAME, address: DEVICE_IP }],
    });
    const message = parseMdnsMessage(packet);
    expect(message.partial).toBe(false);
    expect(message.additionals).toEqual([
      { kind: 'OTHER', name: HOST_NAME, type: 47, ttl: 120 },
      { kind: 'A', name: HOST_NAME, address: DEVICE_IP, ttl: 120 },
    ]);
  });
});

describe('编码 ↔ 解码往返', () => {
  it('查询报文可被夹具与解析器读回：QNAME、QTYPE 与原始字节一致', () => {
    const cases: Array<[string | MdnsName, number]> = [
      ['_adb-tls-pairing._tcp.local', MDNS_RECORD_TYPES.PTR],
      ['_adb-tls-connect._tcp.local', MDNS_RECORD_TYPES.PTR],
      [['Pixel-8', 'local'], MDNS_RECORD_TYPES.A],
      [SERVICE, MDNS_RECORD_TYPES.SRV],
    ];
    for (const [name, type] of cases) {
      const query = encodeMdnsQuery(name, type);
      expect(queryName(query)).toEqual(typeof name === 'string' ? name.split('.') : name);
      expect(queryType(query)).toBe(type);
      expect(parseMdnsMessage(query)).toMatchObject({ isResponse: false, partial: false, answers: [] });
    }
    const w = new DnsWriter();
    w.bytes.push(0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0);
    w.name(SERVICE).u16(MDNS_RECORD_TYPES.SRV).u16(1);
    expect(Array.from(w.bytes)).toEqual(Array.from(encodeMdnsQuery(SERVICE, MDNS_RECORD_TYPES.SRV).subarray(0, -2)).concat([0, 1]));
  });

  it('夹具应答与地址应答可被解析', () => {
    expect(parseMdnsMessage(addressResponse()).answers).toEqual([{ kind: 'A', name: HOST_NAME, address: DEVICE_IP, ttl: 120 }]);
    expect(parseMdnsMessage(pairingResponse()).answers).toEqual([
      { kind: 'PTR', name: PAIRING_NAME, target: ['adb-1a2b-aaaa', ...PAIRING_NAME], ttl: 120 },
    ]);
  });
});

describe('解析出的名字必可原样回编码（补查要用它发查询）', () => {
  /** 应答里会用来发补查查询的名字：PTR / SRV 的 owner 与目标，A / TXT 的 owner */
  function namesOf(message: MdnsMessage): MdnsName[] {
    const names: MdnsName[] = [];
    for (const record of [...message.answers, ...message.additionals]) {
      if (record.kind === 'PTR' || record.kind === 'SRV') names.push(record.name, record.target);
      else if (record.kind === 'A' || record.kind === 'TXT') names.push(record.name);
    }
    return names;
  }

  it('合法应答（压缩 / 未压缩 / 非 ASCII 实例名）里的名字都能被 encodeMdnsQuery 原样编码', () => {
    const packets = [
      deviceResponse({ compress: true }),
      deviceResponse({ compress: false }),
      pairingResponse(),
      addressResponse(),
      buildMessage({
        compress: true,
        questions: [CONNECT_NAME],
        answers: [{ kind: 'PTR', name: CONNECT_NAME, target: ['安卓-01', ...CONNECT_NAME] }],
      }),
    ];
    let checked = 0;
    for (const packet of packets) {
      for (const name of namesOf(parseMdnsMessage(packet))) {
        for (const type of [MDNS_RECORD_TYPES.PTR, MDNS_RECORD_TYPES.SRV, MDNS_RECORD_TYPES.A]) {
          expect(() => encodeMdnsQuery(name, type), JSON.stringify(name)).not.toThrow();
          expect(queryName(encodeMdnsQuery(name, type))).toEqual(name);
        }
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('以 BOM（U+FEFF）开头的标签原样保留：解码不吞 BOM，回编码得到同一名字', () => {
    const bomInstance = '\uFEFFadb-1a2b';
    const message = parseMdnsMessage(
      buildMessage({
        compress: true,
        answers: [{ kind: 'PTR', name: CONNECT_NAME, target: [bomInstance, ...CONNECT_NAME] }],
        additionals: [
          { kind: 'SRV', name: [bomInstance, ...CONNECT_NAME], port: 37_123, target: [bomInstance, 'local'] },
          // TXT 字符串同样不吞 BOM
          { kind: 'RAW', name: HOST_NAME, type: RECORD_TYPES.TXT, rdata: [3, 0xef, 0xbb, 0xbf, 3, 0x61, 0x62, 0x63] },
        ],
      }),
    );
    const ptr = message.answers[0];
    expect(ptr).toMatchObject({ kind: 'PTR', target: [bomInstance, ...CONNECT_NAME] });
    expect(message.additionals[0]).toEqual({ kind: 'SRV', name: [bomInstance, ...CONNECT_NAME], port: 37_123, target: [bomInstance, 'local'], ttl: 120 });
    expect(message.additionals[1]).toEqual({ kind: 'TXT', name: HOST_NAME, strings: ['\uFEFF', 'abc'], ttl: 120 });
    const query = encodeMdnsQuery((ptr as MdnsPtrRecord).target, MDNS_RECORD_TYPES.SRV);
    // 线格式：头 12 字节之后是实例标签——长度 11（BOM 3 + adb-1a2b 8），其后 11 个字节与夹具写出的一致
    expect(query[12]).toBe(11);
    expect(queryName(query)).toEqual([bomInstance, ...CONNECT_NAME]);
    expect(Buffer.from(query.subarray(13, 24)).toString('hex')).toBe(Buffer.from(bomInstance, 'utf8').toString('hex'));
  });

  it('合法应答的逐字节单点变异、成段 0xFF 变异 + 随机垃圾：凡是没有降级为 OTHER 的记录，其名字都可回编码', () => {
    let checked = 0;
    let longRunChecked = 0;
    const check = (name: MdnsName, context: string): void => {
      checked += 1;
      expect(() => encodeMdnsQuery(name, MDNS_RECORD_TYPES.SRV), `${context} ${JSON.stringify(name)}`).not.toThrow();
      expect(queryName(encodeMdnsQuery(name, MDNS_RECORD_TYPES.SRV)), context).toEqual(name);
    };
    const LONG_INSTANCE = `adb-${'x'.repeat(40)}`;
    const bases = [
      deviceResponse({ compress: true }),
      deviceResponse({ compress: false }),
      pairingResponse(),
      deviceResponse({ instance: LONG_INSTANCE, compress: true }),
    ];
    // 单字节变异穷举每个位置：落进标签里的变异制造出截断的多字节序列 / 孤立的续字节等非法 UTF-8 名字
    for (const base of bases) {
      for (let at = 0; at < base.length; at++) {
        for (const value of [0x00, 0xff, (at * 37 + 0x5a) & 0xff]) {
          const mutant = Uint8Array.from(base);
          mutant[at] = value;
          for (const name of namesOf(parseMdnsMessage(mutant))) check(name, `at=${at} value=${value}`);
        }
      }
    }
    // 成段变异：连续 22 字节改成 0xFF——整段落进长实例名时，宽松解码会得到 22 个 U+FFFD（66 字节 > 63），无法回编码
    const long = bases[3]!;
    for (let at = 12; at + 22 <= long.length; at++) {
      const mutant = Uint8Array.from(long);
      mutant.fill(0xff, at, at + 22);
      for (const name of namesOf(parseMdnsMessage(mutant))) {
        longRunChecked += 1;
        check(name, `run at=${at}`);
      }
    }
    for (let seed = 1; seed <= 400; seed++) {
      for (const name of namesOf(parseMdnsMessage(pseudoRandomBytes(60 + (seed % 200), seed + 10_000)))) {
        check(name, `seed=${seed}`);
      }
    }
    // 变异没有把记录全部打烂：确实检查到了相当数量的名字，上面的断言不是空转
    expect(checked).toBeGreaterThan(500);
    expect(longRunChecked).toBeGreaterThan(20);
  });
});

function pairingResponseParts(): FixtureRecord[] {
  const service = ['adb-1a2b-aaaa', ...PAIRING_NAME];
  return [
    { kind: 'SRV', name: service, port: 39_001, target: HOST_NAME },
    { kind: 'TXT', name: service, strings: [] },
    { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
  ];
}
