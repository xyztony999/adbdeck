// APK 显示名解析链（契约 §4.4.2 core.apps.label 实现要点②，D-14 / ADR-019）：
// ZIP 中央目录 → AndroidManifest.xml（二进制 AXML）→ resources.arsc，纯 JS 解析、零运行时依赖（MC-02，不依赖 SDK build-tools）。
// 防御式解析：结构不合 / 越界 / 长度异常一律抛 ApkParseError（能力层归 APP_LABEL_PARSE_FAILED），不做部分成功的猜测。
// 内存边界：APK 本身受 300 MB 拉取上限约束（LIMITS.appLabelApkBytes），DEFLATED 条目的解压输出以同一上限封顶——
// 高压缩比条目（解压炸弹）超出即 ApkParseError，而不是把宿主进程打爆。

import { inflateRawSync } from 'node:zlib';
import { LIMITS } from './constants';

/** 解析失败：ZIP / AXML / ARSC 结构不合、越界或长度异常（契约 APP_LABEL_PARSE_FAILED 的触发面） */
export class ApkParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApkParseError';
  }
}

// ---------------------------------------------------------------------------
// chunk 头与字符串池（AXML 与 ARSC 共用同一 ResStringPool 格式）
// ---------------------------------------------------------------------------

const CHUNK_HEADER_SIZE = 8;
const RES_STRING_POOL_TYPE = 0x0001;
/** UTF-8 标记；未置位即 UTF-16（AXML 常见 UTF-16，aapt2 产出的 ARSC 常见 UTF-8） */
const STRING_POOL_UTF8_FLAG = 0x100;

function u16(data: Uint8Array, at: number): number {
  if (at + 2 > data.length) throw new ApkParseError(`读取 u16 越界（@${at}）`);
  return data[at] | (data[at + 1] << 8);
}

function u32(data: Uint8Array, at: number): number {
  if (at + 4 > data.length) throw new ApkParseError(`读取 u32 越界（@${at}）`);
  return (data[at] | (data[at + 1] << 8) | (data[at + 2] << 16) | (data[at + 3] << 24)) >>> 0;
}

/** 带符号 32 位读（AXML 属性的 ns / rawValue 以 -1 表示「无」） */
function i32(data: Uint8Array, at: number): number {
  if (at + 4 > data.length) throw new ApkParseError(`读取 i32 越界（@${at}）`);
  return (data[at] | (data[at + 1] << 8) | (data[at + 2] << 16) | (data[at + 3] << 24)) | 0;
}

/** 字符串池长度字段的变长编码（UTF-8 池）：首字节 ≥ 0x80 → 两字节（高 7 位 << 8 | 次字节） */
function decodePoolLength(data: Uint8Array, at: number, end: number): { value: number; size: number } {
  if (at + 1 > end) throw new ApkParseError('字符串长度越界');
  const first = data[at];
  if ((first & 0x80) !== 0) {
    if (at + 2 > end) throw new ApkParseError('字符串长度越界');
    return { value: ((first & 0x7f) << 8) | data[at + 1], size: 2 };
  }
  return { value: first, size: 1 };
}

/** UTF-16 池的长度字段是 u16：高位 0x8000 → 实际长度 =（低 15 位 << 16）| 下一个 u16 */
function decodeUtf16Length(data: Uint8Array, at: number, end: number): { value: number; size: number } {
  if (at + 2 > end) throw new ApkParseError('字符串长度越界');
  const first = u16(data, at);
  if ((first & 0x8000) !== 0) {
    if (at + 4 > end) throw new ApkParseError('字符串长度越界');
    return { value: ((first & 0x7fff) << 16) | u16(data, at + 2), size: 4 };
  }
  return { value: first, size: 2 };
}

function decodeString(data: Uint8Array, start: number, end: number, utf8: boolean): string {
  if (utf8) {
    // UTF-8 池：u16 长度（字符数）+ u8 长度（字节数）+ 字节
    const l16 = decodePoolLength(data, start, end);
    const l8 = decodePoolLength(data, start + l16.size, end);
    const bytesStart = start + l16.size + l8.size;
    if (bytesStart + l8.value > end) throw new ApkParseError('UTF-8 字符串越界');
    return Buffer.from(data.buffer, data.byteOffset + bytesStart, l8.value).toString('utf8');
  }
  // UTF-16LE 池：长度（字符数）+ 每字符 2 字节
  const len = decodeUtf16Length(data, start, end);
  const bytesStart = start + len.size;
  if (bytesStart + len.value * 2 > end) throw new ApkParseError('UTF-16 字符串越界');
  return Buffer.from(data.buffer, data.byteOffset + bytesStart, len.value * 2).toString('utf16le');
}

/** 解析一个 RES_STRING_POOL_TYPE chunk（[chunkStart, chunkEnd)），返回全部字符串 */
export function parseStringPool(data: Uint8Array, chunkStart: number, chunkEnd: number): string[] {
  if (chunkStart + 28 > chunkEnd) throw new ApkParseError('字符串池头部越界');
  const stringCount = u32(data, chunkStart + 8);
  const flags = u32(data, chunkStart + 16);
  const stringsStart = u32(data, chunkStart + 20);
  const offsetsStart = chunkStart + 28;
  const poolBase = chunkStart + stringsStart;
  if (offsetsStart + stringCount * 4 > chunkEnd || poolBase > chunkEnd) throw new ApkParseError('字符串池规模不合');
  const utf8 = (flags & STRING_POOL_UTF8_FLAG) !== 0;
  const strings: string[] = [];
  for (let i = 0; i < stringCount; i++) {
    const off = u32(data, offsetsStart + i * 4);
    const at = poolBase + off;
    if (at > chunkEnd) throw new ApkParseError('字符串偏移越界');
    strings.push(decodeString(data, at, chunkEnd, utf8));
  }
  return strings;
}

// ---------------------------------------------------------------------------
// ZIP 中央目录
// ---------------------------------------------------------------------------

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CDB_SIGNATURE = 0x02014b50;
const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const ZIP_EOCD_MIN_SIZE = 22;
const ZIP_MAX_COMMENT = 0xffff;
const ZIP_CDB_HEADER_SIZE = 46;
const ZIP_LOCAL_HEADER_SIZE = 30;
const ZIP_STORED = 0;
const ZIP_DEFLATED = 8;

export interface ZipArchive {
  has(name: string): boolean;
  /** 按名取条目的完整字节：STORED 原样返回，DEFLATED 用 inflateRawSync 解压 */
  read(name: string): Uint8Array;
}

function latin1(data: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 512) {
    const slice = data.subarray(start + i, Math.min(start + i + 512, start + length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

/**
 * 解析 ZIP 中央目录：从文件尾向后定位 EOCD（注释 ≤ 65535 字节），逐项取压缩方法 / 大小 / 本地头偏移。
 * 尾部垃圾可能恰好带一个伪造的 EOCD 签名：候选逐个向后回退尝试，「中央目录正好结束在该 EOCD 处」的候选
 * 优先采信（位置自洽）；只有结构合法但位置对不上的候选时才回退采信，全部失败才抛错。
 */
export function readZipArchive(data: Uint8Array): ZipArchive {
  if (data.length < ZIP_EOCD_MIN_SIZE) throw new ApkParseError('输入太短，不可能是 ZIP');
  const scanStart = Math.max(0, data.length - ZIP_EOCD_MIN_SIZE - ZIP_MAX_COMMENT);
  let fallback: ZipArchive | null = null;
  let firstError: ApkParseError | null = null;
  for (let eocd = data.length - ZIP_EOCD_MIN_SIZE; eocd >= scanStart; eocd--) {
    if (u32(data, eocd) !== ZIP_EOCD_SIGNATURE) continue;
    let candidate: { archive: ZipArchive; cdEnd: number };
    try {
      candidate = parseCentralDirectory(data, eocd);
    } catch (err) {
      if (!(err instanceof ApkParseError)) throw err;
      firstError ??= err;
      continue;
    }
    if (candidate.cdEnd === eocd) return candidate.archive;
    fallback ??= candidate.archive;
  }
  if (fallback) return fallback;
  throw firstError ?? new ApkParseError('找不到 ZIP 结束记录（EOCD）');
}

/** EOCD 在 eocd 处时解析中央目录：返回按名访问器与目录结束位置（EOCD 候选的位置自洽性校验用） */
function parseCentralDirectory(data: Uint8Array, eocd: number): { archive: ZipArchive; cdEnd: number } {
  const entryCount = u16(data, eocd + 10);
  const cdSize = u32(data, eocd + 12);
  const cdOffset = u32(data, eocd + 16);
  const cdEnd = cdOffset + cdSize;
  if (cdEnd > data.length || eocd < cdOffset) throw new ApkParseError('中央目录越界');

  interface Entry {
    method: number;
    csize: number;
    localOffset: number;
  }
  const byName = new Map<string, Entry>();
  let p = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (p + ZIP_CDB_HEADER_SIZE > cdEnd || u32(data, p) !== ZIP_CDB_SIGNATURE) throw new ApkParseError('中央目录项签名不符');
    const method = u16(data, p + 10);
    const csize = u32(data, p + 20);
    const nameLen = u16(data, p + 28);
    const extraLen = u16(data, p + 30);
    const commentLen = u16(data, p + 32);
    const localOffset = u32(data, p + 42);
    if (p + ZIP_CDB_HEADER_SIZE + nameLen + extraLen + commentLen > cdEnd) throw new ApkParseError('中央目录项越界');
    byName.set(latin1(data, p + ZIP_CDB_HEADER_SIZE, nameLen), { method, csize, localOffset });
    p += ZIP_CDB_HEADER_SIZE + nameLen + extraLen + commentLen;
  }

  return {
    cdEnd,
    archive: {
      has: (name) => byName.has(name),
      read(name) {
        const entry = byName.get(name);
        if (!entry) throw new ApkParseError(`ZIP 中没有条目 ${name}`);
        // 本地文件头的名称 / 额外字段长度与中央目录可能不同（data descriptor），须重读
        if (entry.localOffset + ZIP_LOCAL_HEADER_SIZE > data.length || u32(data, entry.localOffset) !== ZIP_LOCAL_SIGNATURE) {
          throw new ApkParseError('本地文件头签名不符');
        }
        const localNameLen = u16(data, entry.localOffset + 26);
        const localExtraLen = u16(data, entry.localOffset + 28);
        const start = entry.localOffset + ZIP_LOCAL_HEADER_SIZE + localNameLen + localExtraLen;
        if (start + entry.csize > data.length) throw new ApkParseError('条目数据越界');
        const raw = data.subarray(start, start + entry.csize);
        if (entry.method === ZIP_STORED) return raw;
        if (entry.method === ZIP_DEFLATED) {
          try {
            // 解压输出与 APK 同受 300 MB 上限：高压缩比条目（解压炸弹）在此中止，超限与流损坏同为 ApkParseError
            return inflateRawSync(raw, { maxOutputLength: LIMITS.appLabelApkBytes });
          } catch {
            throw new ApkParseError(`条目 ${name} 解压失败（流损坏或解压输出超过上限）`);
          }
        }
        throw new ApkParseError(`条目 ${name} 使用不支持的压缩方法 ${entry.method}`);
      },
    },
  };
}

// ---------------------------------------------------------------------------
// AndroidManifest.xml（二进制 AXML）
// ---------------------------------------------------------------------------

const RES_XML_TYPE = 0x0003;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
/** android:label 的资源 id（契约 §4.4.2 core.apps.label 实现要点②） */
const ANDROID_LABEL_RESOURCE_ID = 0x01010001;
const ANDROID_NAMESPACE = 'http://schemas.android.com/apk/res/android';
/** Res_value 的 dataType：字符串字面量 / 资源引用 */
const VALUE_STRING = 0x03;
const VALUE_REFERENCE = 0x01;
/** START_ELEMENT 的属性结构：固定 20 字节（ns4 + name4 + rawValue4 + typedValue8） */
const ATTRIBUTE_SIZE = 20;
/** ResTable_type 的 offset16 偏移表里 0xFFFF = 无该条目（NO_ENTRY 哨兵，AOSP ResourceTypes） */
const NO_ENTRY_OFFSET16 = 0xffff;

export type ManifestLabel =
  | { kind: 'literal'; value: string }
  | { kind: 'reference'; resId: number }
  | null;

/**
 * 解析二进制 AXML 的 AndroidManifest.xml，取 <application> 的 android:label：
 * 值是字符串 → literal；值是资源引用 → reference（交由 resources.arsc 解析）；没有 label 属性 → null。
 * 识别优先按资源映射块（0x01010001）；映射缺失时回退「android 命名空间 + 属性名 label」的精确匹配。
 */
export function parseManifestLabel(axml: Uint8Array): ManifestLabel {
  if (axml.length < CHUNK_HEADER_SIZE || u16(axml, 0) !== RES_XML_TYPE) throw new ApkParseError('AXML 文件头不符');
  const totalSize = u32(axml, 4);
  if (totalSize < CHUNK_HEADER_SIZE || totalSize > axml.length) throw new ApkParseError('AXML 总长度不合');
  const end = totalSize;
  let strings: string[] = [];
  let resMap: number[] = [];
  let label: ManifestLabel = null;
  let p = CHUNK_HEADER_SIZE;
  while (p + CHUNK_HEADER_SIZE <= end) {
    const type = u16(axml, p);
    const headerSize = u16(axml, p + 2);
    const size = u32(axml, p + 4);
    if (size < headerSize || p + size > end) throw new ApkParseError('AXML chunk 越界');
    if (type === RES_STRING_POOL_TYPE) {
      strings = parseStringPool(axml, p, p + size);
    } else if (type === RES_XML_RESOURCE_MAP_TYPE) {
      if ((size - CHUNK_HEADER_SIZE) % 4 !== 0) throw new ApkParseError('资源映射块长度不合');
      for (let at = p + CHUNK_HEADER_SIZE; at + 4 <= p + size; at += 4) resMap.push(u32(axml, at));
    } else if (type === RES_XML_START_ELEMENT_TYPE) {
      // headerSize 只覆盖节点头（16）；属性区固定从 chunk 内偏移 36 起（节点头 16 + ns/name/计数字段）
      if (headerSize < 16) throw new ApkParseError('START_ELEMENT 头部不合');
      const nameIndex = u32(axml, p + 20);
      // ResXMLTree_attrExt：attributeStart（属性区相对节点头的偏移）@p+24、attributeSize（单个属性的步长）@p+26；
      // aapt2 产物两者皆 20。步长必须校验——取错就把相邻字节当 dataType / data 解出错误字符串（违反「不猜值」）
      const attributeStart = u16(axml, p + 24);
      const attributeSize = u16(axml, p + 26);
      const attributeCount = u16(axml, p + 28);
      if (attributeSize < ATTRIBUTE_SIZE) throw new ApkParseError('AXML 属性结构不合');
      const attributeBase = p + 16 + attributeStart;
      if (strings[nameIndex] === 'application' && label === null) {
        for (let a = 0; a < attributeCount; a++) {
          const at = attributeBase + a * attributeSize;
          if (at + ATTRIBUTE_SIZE > p + size) throw new ApkParseError('AXML 属性越界');
          const attrNameIndex = u32(axml, at + 4);
          const resId = attrNameIndex < resMap.length ? resMap[attrNameIndex] : null;
          // 资源映射缺失时的回退识别：android 命名空间 + 属性名 label
          const nsIndex = i32(axml, at);
          const isLabel =
            resId === ANDROID_LABEL_RESOURCE_ID ||
            (resId === null && strings[attrNameIndex] === 'label' && (nsIndex < 0 || strings[nsIndex] === ANDROID_NAMESPACE));
          if (!isLabel) continue;
          const dataType = axml[at + 15];
          const dataValue = u32(axml, at + 16);
          if (dataType === VALUE_STRING) {
            const value = strings[dataValue];
            if (value === undefined) throw new ApkParseError('label 字面量索引越界');
            if (value.length > 0) label = { kind: 'literal', value };
          } else if (dataType === VALUE_REFERENCE) {
            label = { kind: 'reference', resId: dataValue };
          }
          // 其余 dataType（attribute / dimension / …）不猜值
          if (label !== null) break;
        }
      }
    }
    p += size;
  }
  return label;
}

// ---------------------------------------------------------------------------
// resources.arsc
// ---------------------------------------------------------------------------

const RES_TABLE_TYPE = 0x0002;
const RES_TABLE_PACKAGE_TYPE = 0x0200;
const RES_TABLE_TYPE_TYPE = 0x0201;
const RES_TABLE_PACKAGE_HEADER_SIZE = 288;
const RES_TABLE_TYPE_MIN_HEADER_SIZE = 20;
/** ResTable_type 的 flags：稀疏 / 16 位偏移（见 frameworks/base ResTable_type） */
const TYPE_FLAG_SPARSE = 0x01;
const TYPE_FLAG_OFFSET16 = 0x02;
const NO_ENTRY = 0xffffffff;
/** ResTable_entry 的 flags：复杂值（映射 / 属性等）不是字符串 */
const ENTRY_FLAG_COMPLEX = 0x0001;
const ENTRY_SIZE = 8;
const VALUE_SIZE = 8;

interface ArscCandidates {
  /** 空 config（默认配置）下的字符串 */
  default: string | null;
  /** 任意配置下遇到的第一个字符串 */
  any: string | null;
}

/** 单个 RES_TABLE_TYPE_TYPE chunk：取目标条目在当前配置下的字符串（不跟随引用、不猜值） */
function readTypeChunkEntry(data: Uint8Array, chunkStart: number, chunkEnd: number, entryIndex: number, globalStrings: string[]): string | null {
  if (chunkStart + RES_TABLE_TYPE_MIN_HEADER_SIZE > chunkEnd) throw new ApkParseError('type chunk 头部越界');
  const headerSize = u16(data, chunkStart + 2);
  const flags = data[chunkStart + 9];
  const entryCount = u32(data, chunkStart + 12);
  const entriesStart = u32(data, chunkStart + 16);
  if (headerSize < RES_TABLE_TYPE_MIN_HEADER_SIZE) throw new ApkParseError('type chunk 头部不合');
  const entriesBase = chunkStart + entriesStart;
  const offsetsStart = chunkStart + headerSize;
  if (entriesBase > chunkEnd) throw new ApkParseError('type chunk 条目区越界');
  let offset = -1;
  if ((flags & TYPE_FLAG_SPARSE) !== 0) {
    // 稀疏表：每项 (uint16 条目 idx, uint16 偏移÷4)，无 NO_ENTRY
    if (offsetsStart + entryCount * 4 > chunkEnd) throw new ApkParseError('稀疏偏移表越界');
    for (let i = 0; i < entryCount; i++) {
      if (u16(data, offsetsStart + i * 4) === entryIndex) {
        offset = u16(data, offsetsStart + i * 4 + 2) * 4;
        break;
      }
    }
  } else {
    if (entryIndex >= entryCount) return null;
    if ((flags & TYPE_FLAG_OFFSET16) !== 0) {
      if (offsetsStart + entryIndex * 2 + 2 > chunkEnd) throw new ApkParseError('偏移表越界');
      const raw = u16(data, offsetsStart + entryIndex * 2);
      // offset16 表用 0xFFFF 表示该条目在此 config 下缺失（NO_ENTRY 哨兵），不是真实偏移——
      // 误当偏移会「条目越界」并中断全部 config 的遍历，违反「无默认取任意配置」的跨 chunk 语义
      if (raw === NO_ENTRY_OFFSET16) return null;
      offset = raw * 4;
    } else {
      if (offsetsStart + entryIndex * 4 + 4 > chunkEnd) throw new ApkParseError('偏移表越界');
      offset = u32(data, offsetsStart + entryIndex * 4);
    }
    if (offset === NO_ENTRY) return null;
  }
  if (offset < 0) return null;
  const entry = entriesBase + offset;
  // 常规条目 8 字节 + Res_value 8 字节
  if (entry + ENTRY_SIZE + VALUE_SIZE > chunkEnd) throw new ApkParseError('条目越界');
  if ((u16(data, entry + 2) & ENTRY_FLAG_COMPLEX) !== 0) return null;
  const dataType = data[entry + ENTRY_SIZE + 3];
  if (dataType !== VALUE_STRING) return null;
  const stringIndex = u32(data, entry + ENTRY_SIZE + 4);
  const value = globalStrings[stringIndex];
  if (value === undefined) throw new ApkParseError('ARSC 字符串索引越界');
  return value.length > 0 ? value : null;
}

/** config 块（size 字段之后）全零 = 默认配置（无语言 / 密度等限定符） */
function isDefaultConfig(data: Uint8Array, chunkStart: number, chunkEnd: number): boolean {
  const configSize = u32(data, chunkStart + 20);
  const configStart = chunkStart + 20;
  if (configSize < 4 || configStart + configSize > chunkEnd) throw new ApkParseError('config 块越界');
  for (let at = configStart + 4; at < configStart + configSize; at++) {
    if (data[at] !== 0) return false;
  }
  return true;
}

/** 单个包块（package id 已匹配）：在全部 type chunk 中收集默认与任意配置的候选字符串 */
function resolveInPackage(data: Uint8Array, pkgStart: number, pkgEnd: number, typeId: number, entryIndex: number, globalStrings: string[]): ArscCandidates {
  const headerSize = u16(data, pkgStart + 2);
  if (headerSize < RES_TABLE_PACKAGE_HEADER_SIZE || headerSize > pkgEnd - pkgStart) throw new ApkParseError('包块头部不合');
  let defaultString: string | null = null;
  let anyString: string | null = null;
  let p = pkgStart + headerSize;
  while (p + CHUNK_HEADER_SIZE <= pkgEnd) {
    const type = u16(data, p);
    const size = u32(data, p + 4);
    if (size < CHUNK_HEADER_SIZE || p + size > pkgEnd) throw new ApkParseError('包内 chunk 越界');
    if (type === RES_TABLE_TYPE_TYPE && data[p + 8] === typeId) {
      const value = readTypeChunkEntry(data, p, p + size, entryIndex, globalStrings);
      if (value !== null) {
        if (anyString === null) anyString = value;
        if (defaultString === null && isDefaultConfig(data, p, p + size)) defaultString = value;
      }
    }
    p += size;
  }
  return { default: defaultString, any: anyString };
}

/**
 * 从 resources.arsc 按资源 id 解析字符串：默认配置（空 config）优先，没有默认取任意有值的配置。
 * id 无对应包 / 类型 / 条目，或条目不是字符串 → null（能力层归 APP_LABEL_PARSE_FAILED，不猜值）。
 */
export function resolveResourceString(arsc: Uint8Array, resId: number): string | null {
  if (arsc.length < 12 || u16(arsc, 0) !== RES_TABLE_TYPE) throw new ApkParseError('ARSC 表头不符');
  const totalSize = u32(arsc, 4);
  const headerSize = u16(arsc, 2);
  if (totalSize < 12 || totalSize > arsc.length) throw new ApkParseError('ARSC 总长度不合');
  if (headerSize < 12 || headerSize > totalSize) throw new ApkParseError('ARSC 表头长度不合');
  const packageId = (resId >>> 24) & 0xff;
  const typeId = (resId >>> 16) & 0xff;
  const entryIndex = resId & 0xffff;
  let globalStrings: string[] = [];
  let result: ArscCandidates = { default: null, any: null };
  let p = headerSize;
  while (p + CHUNK_HEADER_SIZE <= totalSize) {
    const type = u16(arsc, p);
    const size = u32(arsc, p + 4);
    if (size < CHUNK_HEADER_SIZE || p + size > totalSize) throw new ApkParseError('ARSC chunk 越界');
    if (type === RES_STRING_POOL_TYPE && globalStrings.length === 0) {
      globalStrings = parseStringPool(arsc, p, p + size);
    } else if (type === RES_TABLE_PACKAGE_TYPE && u32(arsc, p + 8) === packageId) {
      const found = resolveInPackage(arsc, p, p + size, typeId, entryIndex, globalStrings);
      if (result.default === null) result.default = found.default;
      if (result.any === null) result.any = found.any;
    }
    p += size;
  }
  return result.default ?? result.any;
}

// ---------------------------------------------------------------------------
// 尾块与区间读（取数方式：exec-out 的 tail|head 只取 EOCD / 中央目录尾块与两个条目，不拉整包）
// ---------------------------------------------------------------------------

/** 中央目录里的一个条目（方法 / 压缩大小 / 本地头偏移都是文件绝对值） */
export interface ZipTailEntry {
  name: string;
  method: number;
  csize: number;
  localOffset: number;
}

export interface ZipTailInfo {
  /** 由 EOCD 推得的文件总长（cdOffset + cdSize + 22 + 注释） */
  fileLength: number;
  /** 中央目录起点（文件绝对） */
  cdOffset: number;
  cdSize: number;
  /** 中央目录完整落在尾块内时解析出的条目；尾块不够大时为空数组（调用方按 cdSize 加大尾块重读） */
  entries: ZipTailEntry[];
}

/**
 * APK 尾块（文件末尾若干字节）→ EOCD + 中央目录条目。
 * 基址由 EOCD 自洽反推（fileLength = cdOffset + cdSize + 22 + 注释，baseOffset = fileLength - tail.length）：
 * tail -c N 恰好是文件末尾 N 字节时基址 ≥ 0；中央目录没被尾块装下（cdOffset < baseOffset）→ entries 为空数组。
 * 装下了但结构不合 → ApkParseError。EOCD 扫描与 readZipArchive 同一套候选回退（尾部垃圾 / 伪 EOCD）。
 */
export function readZipCentralDirectoryFromTail(tail: Uint8Array): ZipTailInfo {
  if (tail.length < ZIP_EOCD_MIN_SIZE) throw new ApkParseError('尾块太短，放不下 EOCD');
  const scanStart = Math.max(0, tail.length - ZIP_EOCD_MIN_SIZE - ZIP_MAX_COMMENT);
  let info: ZipTailInfo | null = null;
  for (let eocd = tail.length - ZIP_EOCD_MIN_SIZE; eocd >= scanStart; eocd--) {
    if (u32(tail, eocd) !== ZIP_EOCD_SIGNATURE) continue;
    const count = u16(tail, eocd + 10);
    const cdSize = u32(tail, eocd + 12);
    const cdOffset = u32(tail, eocd + 16);
    const commentLen = u16(tail, eocd + 20);
    const fileLength = cdOffset + cdSize + ZIP_EOCD_MIN_SIZE + commentLen;
    const baseOffset = Math.max(0, fileLength - tail.length);
    const cdStart = cdOffset - baseOffset;
    const cdEnd = cdStart + cdSize;
    if (cdOffset < baseOffset || cdEnd > eocd) {
      // 中央目录没被尾块装下（或 EOCD 候选与位置不自洽）：只回报尺寸，条目留空
      if (cdOffset < baseOffset) return { fileLength, cdOffset, cdSize, entries: [] };
      continue;
    }
    try {
      const entries: ZipTailEntry[] = [];
      let p = cdStart;
      for (let i = 0; i < count; i++) {
        if (p + ZIP_CDB_HEADER_SIZE > cdEnd || u32(tail, p) !== ZIP_CDB_SIGNATURE) throw new ApkParseError('中央目录项签名不符');
        const method = u16(tail, p + 10);
        const csize = u32(tail, p + 20);
        const nameLen = u16(tail, p + 28);
        const extraLen = u16(tail, p + 30);
        const commentLen = u16(tail, p + 32);
        const localOffset = u32(tail, p + 42);
        if (p + ZIP_CDB_HEADER_SIZE + nameLen + extraLen + commentLen > cdEnd) throw new ApkParseError('中央目录项越界');
        entries.push({ name: latin1(tail, p + ZIP_CDB_HEADER_SIZE, nameLen), method, csize, localOffset });
        p += ZIP_CDB_HEADER_SIZE + nameLen + extraLen + commentLen;
      }
      return { fileLength, cdOffset, cdSize, entries };
    } catch (err) {
      if (!(err instanceof ApkParseError)) throw err;
      // 该候选的中央目录结构不合：继续回退到下一个 EOCD 候选
    }
  }
  throw new ApkParseError('找不到 ZIP 结束记录（EOCD）');
}

/** 本地文件头（起始 30 字节）→ 数据区起点（30 + 名称长 + 额外字段长；本地头与中央目录的这两项可能不同，须重读） */
export function zipEntryDataStart(localHeader: Uint8Array): number {
  if (localHeader.length < ZIP_LOCAL_HEADER_SIZE || u32(localHeader, 0) !== ZIP_LOCAL_SIGNATURE) {
    throw new ApkParseError('本地文件头签名不符');
  }
  return ZIP_LOCAL_HEADER_SIZE + u16(localHeader, 26) + u16(localHeader, 28);
}

/** 条目数据字节 → 内容：STORED 原样，DEFLATED 解压（输出上限同整包路径，解压炸弹在此中止） */
export function zipEntryContent(entry: Pick<ZipTailEntry, 'name' | 'method' | 'csize'>, data: Uint8Array): Uint8Array {
  if (data.length < entry.csize) throw new ApkParseError(`条目 ${entry.name} 数据不完整（${data.length} < ${entry.csize}）`);
  const raw = data.subarray(0, entry.csize);
  if (entry.method === ZIP_STORED) return raw;
  if (entry.method === ZIP_DEFLATED) {
    try {
      return inflateRawSync(raw, { maxOutputLength: LIMITS.appLabelApkBytes });
    } catch {
      throw new ApkParseError(`条目 ${entry.name} 解压失败（流损坏或解压输出超过上限）`);
    }
  }
  throw new ApkParseError(`条目 ${entry.name} 使用不支持的压缩方法 ${entry.method}`);
}

/**
 * 区间读得到的部件 → 显示名（解析顺序与 readApkDisplayName 一致：字面量 → arsc 默认配置 → 任意配置）。
 * label 是资源引用而 arsc 未提供 → null（能力层归 APP_LABEL_PARSE_FAILED，不猜值）。
 */
export function resolveApkLabelFromParts(manifest: Uint8Array, arsc: Uint8Array | null): string | null {
  const label = parseManifestLabel(manifest);
  if (label === null) return null;
  if (label.kind === 'literal') return label.value;
  if (!arsc) return null;
  return resolveResourceString(arsc, label.resId);
}

// ---------------------------------------------------------------------------
// 整文件便捷入口（能力层走上面的区间读；这里保留整包字节的一站式解析，供测试与调用方直接用）
// ---------------------------------------------------------------------------

export const APK_MANIFEST_ENTRY = 'AndroidManifest.xml';
export const APK_RESOURCES_ENTRY = 'resources.arsc';

/**
 * APK 字节 → 显示名（契约实现要点② / D0 R-N3 的解析顺序）：
 * manifest label 字面量 → resources.arsc 默认配置 → 任意配置。
 * 结构不合（ZIP / AXML / ARSC 任何一层）→ 抛 ApkParseError；
 * 结构完好但解析不出显示名（无 label 属性、引用解析不到字符串）→ 返回 null。
 */
export function readApkDisplayName(apk: Uint8Array): string | null {
  const zip = readZipArchive(apk);
  if (!zip.has(APK_MANIFEST_ENTRY)) throw new ApkParseError('APK 缺少 AndroidManifest.xml');
  const label = parseManifestLabel(zip.read(APK_MANIFEST_ENTRY));
  if (label === null) return null;
  if (label.kind === 'literal') return label.value;
  if (!zip.has(APK_RESOURCES_ENTRY)) return null;
  return resolveResourceString(zip.read(APK_RESOURCES_ENTRY), label.resId);
}
