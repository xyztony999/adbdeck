// mDNS 报文编解码（RFC 1035 §4 / RFC 6762）：查询编码与应答解析（支持名字压缩指针）。
// 纯函数、无 I/O：解析器对截断 / 畸形报文绝不抛出——能解析多少算多少，其余丢弃（契约 §4.4.2「解析失败的报文丢弃不报错」）。
// 只实现无线服务发现用到的子集：PTR / SRV / TXT / A 四种记录。
//
// 解析器产出的 PTR / SRV / A 记录里的名字必可原样回编码（补查要用名字发查询）：只含合法 UTF-8 的标签、
// 线格式不超过 255 字节（RFC 1035 §2.3.4，含各标签的长度前缀与根标签）。不满足的名字按「该记录无效」丢弃，
// 同一报文里其后的记录照常解析。

export const MDNS_RECORD_TYPES = { A: 1, PTR: 12, TXT: 16, SRV: 33 } as const;
export type MdnsRecordType = (typeof MDNS_RECORD_TYPES)[keyof typeof MDNS_RECORD_TYPES];

/** mDNS 报文的 IP TTL：RFC 6762 §11 规定组播报文以 TTL 255 发送（协议常量） */
export const MDNS_TTL = 255;

/** DNS 名字 = 不含根标签的各级标签，如 ['adb-xxxx', '_adb-tls-connect', '_tcp', 'local'] */
export type MdnsName = string[];

export interface MdnsPtrRecord {
  kind: 'PTR';
  /** 服务类型名（如 _adb-tls-connect._tcp.local） */
  name: MdnsName;
  /** 服务实例名（含服务类型后缀） */
  target: MdnsName;
  ttl: number;
}

export interface MdnsSrvRecord {
  kind: 'SRV';
  /** 服务实例名 */
  name: MdnsName;
  port: number;
  /** 主机名 */
  target: MdnsName;
  ttl: number;
}

export interface MdnsARecord {
  kind: 'A';
  name: MdnsName;
  /** IPv4 点分十进制 */
  address: string;
  ttl: number;
}

export interface MdnsTxtRecord {
  kind: 'TXT';
  name: MdnsName;
  /** 长度前缀字符串（key=value 形式由使用方拆分） */
  strings: string[];
  ttl: number;
}

/** 其他类型，或 RDATA 无法解析的记录，或名字不可回编码的记录（按 RDLENGTH 跳过，不影响其后的记录） */
export interface MdnsOtherRecord {
  kind: 'OTHER';
  name: MdnsName;
  type: number;
  ttl: number;
}

export type MdnsRecord = MdnsPtrRecord | MdnsSrvRecord | MdnsARecord | MdnsTxtRecord | MdnsOtherRecord;

export interface MdnsMessage {
  /** QR 位：true = 应答；false = 查询（含本机经组播回环收到的自身查询） */
  isResponse: boolean;
  /** TC 位：发送方声明报文被截断 */
  truncated: boolean;
  answers: MdnsRecord[];
  /** authority + additional 两个区段（浏览不区分） */
  additionals: MdnsRecord[];
  /** 报文未能按声明计数完整解析（截断 / 畸形）：其后的记录已丢弃 */
  partial: boolean;
}

// 防御上限：畸形报文不得让解析器耗时失控
const MAX_LABELS = 128;
/** 名字线格式长度上限（RFC 1035 §2.3.4）：含各标签的长度前缀与根标签 */
const MAX_NAME_BYTES = 255;
const MAX_POINTER_JUMPS = 64;

/**
 * 名字用严格解码：只做校验，非法 UTF-8 即判名字无效（RFC 6762 §16：DNS-SD 名字是 UTF-8）。
 * ignoreBOM：按标签逐个解码，TextDecoder 默认会吞掉开头的 BOM（EF BB BF）——不关掉它，以 U+FEFF 开头的标签回编码后就不是原来的名字。
 */
const utf8Strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** TXT 字符串是任意字节、只作信息展示：宽松解码（非法字节替换为 U+FFFD） */
const utf8Lenient = new TextDecoder('utf-8', { ignoreBOM: true });
const utf8Encoder = new TextEncoder();

function readU16(buf: Uint8Array, at: number): number {
  return (buf[at]! << 8) | buf[at + 1]!;
}

function readU32(buf: Uint8Array, at: number): number {
  return ((buf[at]! << 24) | (buf[at + 1]! << 16) | (buf[at + 2]! << 8) | buf[at + 3]!) >>> 0;
}

interface NameRead {
  labels: MdnsName;
  /** 名字之后紧接的位置；名字含指针时 = 指针之后的位置 */
  next: number;
  /**
   * 名字可原样回编码：各标签都是合法 UTF-8，且线格式不超过 255 字节。
   * false 的名字结构上是完整的（知道在哪里结束，可以跳过），只是内容无效。
   */
  wellFormed: boolean;
}

/**
 * 读取一个域名（RFC 1035 §4.1.4）。`limit` 约束首段标签（RDATA 内不得越过 RDLENGTH）；
 * 跟随压缩指针后以整个报文为界——指针只能指向更早的位置，天然无环。
 * 返回 null = 截断或结构畸形（不知道名字在哪里结束）。
 */
function readName(buf: Uint8Array, start: number, limit: number): NameRead | null {
  const labels: string[] = [];
  let cursor = start;
  let bound = limit;
  let next = -1;
  let bytes = 0;
  let jumps = 0;
  let wellFormed = true;
  for (;;) {
    if (cursor >= bound) return null;
    const length = buf[cursor]!;
    if (length === 0) return { labels, next: next >= 0 ? next : cursor + 1, wellFormed };
    switch (length & 0xc0) {
      case 0x00: {
        const from = cursor + 1;
        const to = from + length;
        if (to > bound) return null;
        bytes += length + 1;
        if (labels.length >= MAX_LABELS) return null;
        if (bytes + 1 > MAX_NAME_BYTES) wellFormed = false;
        const raw = buf.subarray(from, to);
        try {
          labels.push(utf8Strict.decode(raw));
        } catch {
          // 非法 UTF-8：宽松解码只为让诊断可读；该名字不会进入 PTR / SRV / A 记录
          wellFormed = false;
          labels.push(utf8Lenient.decode(raw));
        }
        cursor = to;
        break;
      }
      case 0xc0: {
        if (cursor + 1 >= bound) return null;
        const target = ((length & 0x3f) << 8) | buf[cursor + 1]!;
        // 只能指向「prior occurrence」：向前指（含指向自身）= 畸形
        if (target >= cursor) return null;
        if (++jumps > MAX_POINTER_JUMPS) return null;
        if (next < 0) next = cursor + 2;
        cursor = target;
        bound = buf.length;
        break;
      }
      default:
        // 0x40 / 0x80：EDNS0 扩展标签，mDNS 不使用
        return null;
    }
  }
}

interface RecordRead {
  record: MdnsRecord;
  next: number;
}

/** 读取一条资源记录；名字或定长头不完整 → null。RDATA 解析失败时按 OTHER 保留，以便继续读其后的记录 */
function readRecord(buf: Uint8Array, start: number): RecordRead | null {
  const name = readName(buf, start, buf.length);
  if (!name) return null;
  let cursor = name.next;
  if (cursor + 10 > buf.length) return null;
  const type = readU16(buf, cursor);
  const ttl = readU32(buf, cursor + 4);
  const rdLength = readU16(buf, cursor + 8);
  cursor += 10;
  if (cursor + rdLength > buf.length) return null;
  const rdata = cursor;
  const end = rdata + rdLength;
  const base = { name: name.labels, ttl };
  // 名字不可回编码的记录没有用处（补查要用名字发查询）：按 OTHER 保留，以便继续读其后的记录
  if (!name.wellFormed) return { record: { kind: 'OTHER', ...base, type }, next: end };
  let record: MdnsRecord;
  switch (type) {
    case MDNS_RECORD_TYPES.PTR: {
      const target = readName(buf, rdata, end);
      record = target?.wellFormed
        ? { kind: 'PTR', ...base, target: target.labels }
        : { kind: 'OTHER', ...base, type };
      break;
    }
    case MDNS_RECORD_TYPES.SRV: {
      const parsed = rdLength >= 8 ? readName(buf, rdata + 6, end) : null;
      record = parsed?.wellFormed
        ? { kind: 'SRV', ...base, port: readU16(buf, rdata + 4), target: parsed.labels }
        : { kind: 'OTHER', ...base, type };
      break;
    }
    case MDNS_RECORD_TYPES.A: {
      record =
        rdLength === 4
          ? { kind: 'A', ...base, address: `${buf[rdata]}.${buf[rdata + 1]}.${buf[rdata + 2]}.${buf[rdata + 3]}` }
          : { kind: 'OTHER', ...base, type };
      break;
    }
    case MDNS_RECORD_TYPES.TXT: {
      const strings: string[] = [];
      let at = rdata;
      let wellFormed = true;
      while (at < end) {
        const length = buf[at]!;
        at += 1;
        if (at + length > end) {
          wellFormed = false;
          break;
        }
        strings.push(utf8Lenient.decode(buf.subarray(at, at + length)));
        at += length;
      }
      record = wellFormed ? { kind: 'TXT', ...base, strings } : { kind: 'OTHER', ...base, type };
      break;
    }
    default:
      record = { kind: 'OTHER', ...base, type };
  }
  return { record, next: end };
}

interface SectionRead {
  records: MdnsRecord[];
  next: number;
  complete: boolean;
}

/** 按计数读取一个区段；中途遇到截断 / 畸形记录即停（流式格式无法重新对齐） */
function readSection(buf: Uint8Array, start: number, count: number): SectionRead {
  const records: MdnsRecord[] = [];
  let cursor = start;
  for (let i = 0; i < count; i++) {
    const read = readRecord(buf, cursor);
    if (!read) return { records, next: cursor, complete: false };
    records.push(read.record);
    cursor = read.next;
  }
  return { records, next: cursor, complete: true };
}

function emptyMessage(partial: boolean): MdnsMessage {
  return { isResponse: false, truncated: false, answers: [], additionals: [], partial };
}

/** 解析一条 mDNS 报文：绝不抛出；question 区段只跳过，answer / authority / additional 的记录全部返回 */
export function parseMdnsMessage(buf: Uint8Array): MdnsMessage {
  if (!(buf instanceof Uint8Array) || buf.length < 12) return emptyMessage(true);
  const flags = buf[2]!;
  const message: MdnsMessage = {
    isResponse: (flags & 0x80) !== 0,
    truncated: (flags & 0x02) !== 0,
    answers: [],
    additionals: [],
    partial: false,
  };
  let cursor = 12;
  let complete = true;
  for (let i = 0; i < readU16(buf, 4); i++) {
    const question = readName(buf, cursor, buf.length);
    if (!question || question.next + 4 > buf.length) {
      complete = false;
      break;
    }
    cursor = question.next + 4;
  }
  if (complete) {
    const answers = readSection(buf, cursor, readU16(buf, 6));
    message.answers = answers.records;
    cursor = answers.next;
    complete = answers.complete;
  }
  if (complete) {
    // authority 区段对浏览无用，但须按计数读过才能定位 additional
    const authority = readSection(buf, cursor, readU16(buf, 8));
    cursor = authority.next;
    complete = authority.complete;
    if (complete) {
      const additional = readSection(buf, cursor, readU16(buf, 10));
      message.additionals = [...authority.records, ...additional.records];
      complete = additional.complete;
    }
  }
  message.partial = !complete;
  return message;
}

/**
 * 编码一条 mDNS 查询：ID 0、单问题。QCLASS 默认为 IN——组播提问，应答经组播送达，所有组成员都收得到；
 * `qu` 为 true 时置 QU 位请求单播应答：绑定随机端口的旧式查询者靠它让应答送到自己独占的端口。
 * 名字取点分字符串或标签数组。解析器产出的名字必能原样回编码；只有调用方自拟的名字可能不合法——
 * 单个标签超过 63 字节、或名字线格式（含长度前缀与根标签）超过 255 字节时抛 RangeError，与解析器的口径一致。
 */
export function encodeMdnsQuery(name: string | MdnsName, type: MdnsRecordType | number, qu = false): Uint8Array {
  const labels = typeof name === 'string' ? name.split('.') : name;
  const body: number[] = [];
  for (const label of labels) {
    // 容忍结尾的点（`_adb-tls-connect._tcp.local.`）与空标签
    if (label.length === 0) continue;
    const bytes = utf8Encoder.encode(label);
    if (bytes.length > 63) throw new RangeError(`DNS 标签超过 63 字节：${label}`);
    body.push(bytes.length, ...bytes);
  }
  if (body.length + 1 > MAX_NAME_BYTES) throw new RangeError(`DNS 名字超过 ${MAX_NAME_BYTES} 字节（含长度前缀与根标签）`);
  body.push(0x00, (type >> 8) & 0xff, type & 0xff, qu ? 0x80 : 0x00, 0x01);
  return Uint8Array.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, ...body]);
}
