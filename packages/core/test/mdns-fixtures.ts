// mDNS 测试夹具：手工拼 DNS 报文（RFC 1035 线格式），独立于 src/mdns.ts 的实现，用作编码 / 解码的交叉验证。
// 不含任何 I/O。

/** DNS 标签：字符串（按 UTF-8 编码）或原始字节（拼非法 UTF-8 的名字用） */
export type DnsLabel = string | readonly number[];
export type DnsLabels = readonly DnsLabel[];

export type FixtureRecord =
  | { kind: 'PTR'; name: DnsLabels; target: DnsLabels }
  | { kind: 'SRV'; name: DnsLabels; port: number; target: DnsLabels }
  | { kind: 'A'; name: DnsLabels; address: string }
  | { kind: 'TXT'; name: DnsLabels; strings: string[] }
  | { kind: 'AAAA'; name: DnsLabels; address: string }
  /** 任意类型 + 原始 RDATA（拼畸形记录用） */
  | { kind: 'RAW'; name: DnsLabels; type: number; rdata: number[] };

export const RECORD_TYPES = { A: 1, PTR: 12, TXT: 16, SRV: 33, AAAA: 28 } as const;

export const CONNECT_NAME = ['_adb-tls-connect', '_tcp', 'local'];
export const PAIRING_NAME = ['_adb-tls-pairing', '_tcp', 'local'];
export const HOST_NAME = ['Pixel-8', 'local'];
export const DEVICE_IP = '192.168.1.23';
export const OTHER_IP = '192.168.49.20';

function ascii(text: string): number[] {
  return Array.from(Buffer.from(text, 'utf8'));
}

/** 标签在线格式上的字节 */
function labelBytes(label: DnsLabel): number[] {
  return typeof label === 'string' ? ascii(label) : [...label];
}

/** 压缩去重用的键：字符串标签与字节标签不混同 */
function labelKey(label: DnsLabel): string {
  return typeof label === 'string' ? `s${label}` : `b${label.map((byte) => byte.toString(16)).join('')}`;
}

/** 逐字节写报文；compress=true 时相同名字后缀以压缩指针指回首次出现的位置 */
export class DnsWriter {
  readonly bytes: number[] = [];
  private readonly offsets = new Map<string, number>();

  constructor(readonly compress = false) {}

  get offset(): number {
    return this.bytes.length;
  }

  u8(value: number): this {
    this.bytes.push(value & 0xff);
    return this;
  }

  u16(value: number): this {
    return this.u8(value >> 8).u8(value);
  }

  u32(value: number): this {
    return this.u16(value >>> 16).u16(value & 0xffff);
  }

  /** 写域名（compress=true 时相同后缀以指针指回首次出现的位置）；写入前的偏移用 offset 读取 */
  name(labels: DnsLabels): this {
    for (let i = 0; i < labels.length; i++) {
      const key = labels.slice(i).map(labelKey).join('.').toLowerCase();
      const at = this.offsets.get(key);
      if (this.compress && at !== undefined) {
        this.u16(0xc000 | at);
        return this;
      }
      if (this.compress) this.offsets.set(key, this.bytes.length);
      const raw = labelBytes(labels[i]!);
      this.bytes.push(raw.length, ...raw);
    }
    this.bytes.push(0);
    return this;
  }

  /** 写一条资源记录；RDATA 直接写进主流（与真实应答一致：RDATA 内的名字同样可用压缩指针） */
  record(record: FixtureRecord, ttl: number): this {
    this.name(record.name);
    const type =
      record.kind === 'RAW' ? record.type : RECORD_TYPES[record.kind as keyof typeof RECORD_TYPES];
    this.u16(type).u16(1).u32(ttl);
    const lengthAt = this.bytes.length;
    this.u16(0);
    const start = this.bytes.length;
    switch (record.kind) {
      case 'PTR':
        this.name(record.target);
        break;
      case 'SRV':
        // priority 0 / weight 0 / port / target
        this.u16(0).u16(0).u16(record.port).name(record.target);
        break;
      case 'A':
        for (const part of record.address.split('.')) this.u8(Number(part));
        break;
      case 'TXT':
        for (const text of record.strings) {
          const raw = ascii(text);
          this.u8(raw.length);
          this.bytes.push(...raw);
        }
        break;
      case 'AAAA':
        for (const group of record.address.split(':')) this.u16(parseInt(group, 16));
        break;
      case 'RAW':
        this.bytes.push(...record.rdata);
        break;
    }
    const rdLength = this.bytes.length - start;
    this.bytes[lengthAt] = rdLength >> 8;
    this.bytes[lengthAt + 1] = rdLength & 0xff;
    return this;
  }
}

export interface FixtureOptions {
  /** QR 位：true = 应答（默认） */
  response?: boolean;
  /** TC 位 */
  truncated?: boolean;
  /** question 区段的名字（legacy 应答回显问题） */
  questions?: DnsLabels[];
  /** 覆盖 QDCOUNT（拼「计数撒谎」的报文） */
  questionCount?: number;
  answers?: FixtureRecord[];
  authorities?: FixtureRecord[];
  additionals?: FixtureRecord[];
  /** 覆盖 additional 区段的声明计数（缺省 = additionals.length） */
  additionalCount?: number;
  compress?: boolean;
  ttl?: number;
}

/** 拼一条 DNS 报文 */
export function buildMessage(options: FixtureOptions = {}): Uint8Array {
  const w = new DnsWriter(options.compress ?? false);
  const flags = (options.response === false ? 0x0000 : 0x8400) | (options.truncated ? 0x0200 : 0);
  const questions = options.questions ?? [];
  const answers = options.answers ?? [];
  const authorities = options.authorities ?? [];
  const additionals = options.additionals ?? [];
  w.u16(0).u16(flags);
  w.u16(options.questionCount ?? questions.length).u16(answers.length).u16(authorities.length);
  w.u16(options.additionalCount ?? additionals.length);
  for (const name of questions) w.name(name).u16(RECORD_TYPES.PTR).u16(1);
  const ttl = options.ttl ?? 120;
  for (const record of answers) w.record(record, ttl);
  for (const record of authorities) w.record(record, ttl);
  for (const record of additionals) w.record(record, ttl);
  return Uint8Array.from(w.bytes);
}

export type MessageOptions = Omit<FixtureOptions, 'response' | 'questions'>;

/** 设备的典型应答：legacy 回显的问题 + PTR 应答 + additional（SRV / TXT / A），默认带名字压缩 */
export function deviceResponse(options: MessageOptions & { instance?: string; port?: number; compress?: boolean } = {}): Uint8Array {
  const instance = options.instance ?? 'adb-1a2b-3c4d';
  const service = [instance, ...CONNECT_NAME];
  const additionals: FixtureRecord[] = options.additionals ?? [
    { kind: 'SRV', name: service, port: options.port ?? 37_123, target: HOST_NAME },
    { kind: 'TXT', name: service, strings: [] },
    { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
  ];
  return buildMessage({
    compress: options.compress ?? true,
    truncated: options.truncated,
    ttl: options.ttl,
    answers: options.answers ?? [{ kind: 'PTR', name: CONNECT_NAME, target: service }],
    authorities: options.authorities,
    additionals,
  });
}

/** 配对服务（扫码后手机广播）的应答 */
export function pairingResponse(instance = 'adb-1a2b-aaaa', port = 39_001): Uint8Array {
  const service = [instance, ...PAIRING_NAME];
  return buildMessage({
    compress: true,
    answers: [{ kind: 'PTR', name: PAIRING_NAME, target: service }],
    additionals: [
      { kind: 'SRV', name: service, port, target: HOST_NAME },
      { kind: 'TXT', name: service, strings: [] },
      { kind: 'A', name: HOST_NAME, address: DEVICE_IP },
    ],
  });
}

/** 仅 A 记录的应答（补查的应答） */
export function addressResponse(address = DEVICE_IP, name = HOST_NAME): Uint8Array {
  return buildMessage({ answers: [{ kind: 'A', name, address }] });
}

/** 从查询报文里取出 QNAME 的标签（测试侧独立解码，不压缩） */
export function queryName(datagram: Uint8Array): string[] {
  const labels: string[] = [];
  let at = 12;
  for (;;) {
    const length = datagram[at]!;
    if (length === 0) return labels;
    expectPlainLabel(length);
    at += 1;
    labels.push(Buffer.from(datagram.subarray(at, at + length)).toString('utf8'));
    at += length;
  }
}

/** 查询报文的 QTYPE */
export function queryType(datagram: Uint8Array): number {
  let at = 12;
  while (datagram[at] !== 0) at += 1 + datagram[at]!;
  return ((datagram[at + 1]! << 8) | datagram[at + 2]!) as number;
}

function expectPlainLabel(length: number): void {
  if ((length & 0xc0) !== 0) throw new Error(`测试夹具只接受未压缩的查询：len=0x${length.toString(16)}`);
}

/** 确定性伪随机字节（LCG）：畸形报文模糊测试，结果可复现 */
export function pseudoRandomBytes(count: number, seed = 0x2f6e2b1): Uint8Array {
  const out = new Uint8Array(count);
  let state = seed >>> 0;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    out[i] = state >>> 24;
  }
  return out;
}
