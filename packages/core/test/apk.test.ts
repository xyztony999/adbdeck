// 应用显示名（core.apps.label，契约 §4.4.2 #15a / D-14 / D0 R-N1~R-N6）：
// 解析链测试直接吃入库夹具（aapt2 真实产物）的字节；能力测试经 FakeRunner 脚本化 pm path 与 pull，
// pull 的 fake 在本地真的落一份夹具副本让核心读取（参照 files 测试既有写法）——全部不连真机、不碰真实 adb（P-06 / MC-03）。
import { existsSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  ApkParseError,
  ERROR_SUGGESTIONS,
  LIMITS,
  parseManifestLabel,
  readApkDisplayName,
  readZipArchive,
  readZipCentralDirectoryFromTail,
  resolveApkLabelFromParts,
  resolveResourceString,
  zipEntryContent,
  zipEntryDataStart,
} from '../src';
import { expectRejection, makeRig, type Rig } from './helpers';

const FIXTURE_REF = readFileSync(join(__dirname, 'fixtures', 'fixture.apk'));
const FIXTURE_LITERAL = readFileSync(join(__dirname, 'fixtures', 'fixture-literal.apk'));

/** 组装最小 ZIP（本地头 + 中央目录 + EOCD），供解压炸弹等用例手工构造条目 */
function zipOf(entries: Array<{ name: string; data: Buffer; deflated?: boolean }>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const stored = entry.deflated ? deflateRawSync(entry.data) : entry.data;
    const nameBytes = Buffer.from(entry.name, 'latin1');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(entry.deflated ? 8 : 0, 8);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, stored);
    const cdEntry = Buffer.alloc(46);
    cdEntry.writeUInt32LE(0x02014b50, 0);
    cdEntry.writeUInt16LE(entry.deflated ? 8 : 0, 10);
    cdEntry.writeUInt32LE(stored.length, 20);
    cdEntry.writeUInt16LE(nameBytes.length, 28);
    cdEntry.writeUInt32LE(offset, 42);
    central.push(cdEntry, nameBytes);
    offset += 30 + nameBytes.length + stored.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, eocd]);
}

/** 手造最小 AXML（正确的 chunk 头 + UTF-8 字符串池；夹具本身是 UTF-16 池，补齐另一种编码的覆盖）。
 * attributeStart / attributeSize 可注入，验证解析器读的是正确的两个字段（aapt2 产物两者皆 20） */
function handBuiltAxml(attributeStart = 20, attributeSize = 20): Uint8Array {
  const strings = ['label', 'application', 'http://schemas.android.com/apk/res/android', '手造显示名'];
  const encoded = strings.map((s) => {
    const bytes = Buffer.from(s, 'utf8');
    // 长度变长编码：长度 < 0x80 → 单字节（u16 字符数、u8 字节数），与 aapt2 产物一致；末尾 0 结束符
    return Buffer.concat([Buffer.from([s.length, bytes.length]), bytes, Buffer.from([0])]);
  });
  const stringsStart = 28 + 4 * strings.length;
  const stringsBytes = Buffer.concat(encoded);
  const poolSize = stringsStart + stringsBytes.length;
  const pool = Buffer.alloc(poolSize);
  pool.writeUInt16LE(0x0001, 0);
  pool.writeUInt16LE(28, 2);
  pool.writeUInt32LE(poolSize, 4);
  pool.writeUInt32LE(strings.length, 8);
  pool.writeUInt32LE(0, 12); // styleCount
  pool.writeUInt32LE(0x100, 16); // UTF-8 flag
  pool.writeUInt32LE(stringsStart, 20);
  pool.writeUInt32LE(0, 24); // stylesStart
  encoded.forEach((e, i) => pool.writeUInt32LE(encoded.slice(0, i).reduce((sum, x) => sum + x.length, 0), 28 + i * 4));
  stringsBytes.copy(pool, stringsStart);

  // START_ELEMENT：<application android:label="手造显示名">（字面量；无资源映射块 → 走 android ns + 名字 label 的回退识别）
  const attrAt = 16 + attributeStart;
  const elem = Buffer.alloc(attrAt + attributeSize);
  elem.writeUInt16LE(0x0102, 0);
  elem.writeUInt16LE(16, 2);
  elem.writeUInt32LE(elem.length, 4);
  elem.writeUInt32LE(1, 8); // lineNumber
  elem.writeUInt32LE(0xffffffff, 12); // comment = -1
  elem.writeInt32LE(-1, 16); // ns
  elem.writeUInt32LE(1, 20); // name = 'application'
  elem.writeUInt16LE(attributeStart, 24); // attributeStart
  elem.writeUInt16LE(attributeSize, 26); // attributeSize
  elem.writeUInt16LE(1, 28); // attributeCount
  // 属性记录 20 字节；attributeSize < 20 时 chunk 里就是被截断的记录（解析器应在步长校验处抛错）
  const attr = Buffer.alloc(20);
  attr.writeInt32LE(2, 0); // attr.ns = android 命名空间
  attr.writeUInt32LE(0, 4); // attr.name = 'label'
  attr.writeInt32LE(3, 8); // rawValue = 字符串 3
  attr.writeUInt16LE(8, 12); // typedValue.size
  attr[14] = 0; // res0
  attr[15] = 0x03; // dataType = STRING
  attr.writeUInt32LE(3, 16); // data = 字符串 3
  attr.copy(elem, attrAt, 0, Math.min(attributeSize, attr.length));

  const total = 8 + poolSize + elem.length;
  const head = Buffer.alloc(8);
  head.writeUInt16LE(0x0003, 0);
  head.writeUInt16LE(8, 2);
  head.writeUInt32LE(total, 4);
  return Buffer.concat([head, pool, elem]);
}

// ---------------------------------------------------------------------------
// 手造 ARSC（验证 offset16 缺失哨兵等结构行为）：表头 + 全局字符串池（UTF-16）+ 包块 + 若干 type chunk
// ---------------------------------------------------------------------------

/** type chunk（0x0201）：config 全零（默认配置）；offset16=true 时偏移表为 u16（哨兵 0xFFFF） */
function typeChunk(opts: { flags: number; offset16: boolean; offsets: number[]; entry: Buffer | null }): Buffer {
  const configSize = 28;
  const headerSize = 20 + configSize;
  const offsetsBytes = opts.offset16 ? 2 : 4;
  const entriesStart = headerSize + opts.offsets.length * offsetsBytes;
  const entry = opts.entry ?? Buffer.alloc(0);
  const size = entriesStart + entry.length;
  const buf = Buffer.alloc(size);
  buf.writeUInt16LE(0x0201, 0);
  buf.writeUInt16LE(headerSize, 2);
  buf.writeUInt32LE(size, 4);
  buf[8] = 1; // type id = 1（string）
  buf[9] = opts.flags;
  buf.writeUInt32LE(opts.offsets.length, 12); // entryCount
  buf.writeUInt32LE(entriesStart, 16);
  buf.writeUInt32LE(configSize, 20); // config.size，其余全零 = 默认配置
  opts.offsets.forEach((off, i) => {
    if (opts.offset16) buf.writeUInt16LE(off, headerSize + i * 2);
    else buf.writeUInt32LE(off, headerSize + i * 4);
  });
  if (entry.length > 0) entry.copy(buf, entriesStart);
  return buf;
}

/** 常规字符串条目：entry 头 8 字节 + Res_value 8 字节（dataType STRING） */
function stringEntry(strIndex: number): Buffer {
  const e = Buffer.alloc(16);
  e.writeUInt16LE(8, 0);
  e.writeUInt16LE(0, 2); // 非 COMPLEX
  e.writeUInt32LE(0, 4); // key
  e.writeUInt16LE(8, 8);
  e[11] = 0x03; // dataType = STRING
  e.writeUInt32LE(strIndex, 12);
  return e;
}

function syntheticArsc(chunks: Buffer[]): Buffer {
  // 全局字符串池（UTF-16）：1 条 'MyLabel'
  const poolSize = 28 + 4 + 2 + 14 + 2; // 头 + offsets[1] + len + 7 字符 ×2 + 结束符
  const pool = Buffer.alloc(poolSize);
  pool.writeUInt16LE(0x0001, 0);
  pool.writeUInt16LE(28, 2);
  pool.writeUInt32LE(poolSize, 4);
  pool.writeUInt32LE(1, 8); // stringCount
  pool.writeUInt32LE(32, 20); // stringsStart
  pool.writeUInt32LE(0, 28); // offset[0]
  pool.writeUInt16LE(7, 32); // 长度 7
  pool.write('MyLabel', 34, 14, 'utf16le');
  // 包块：288 字节头 + type chunk 子块（物理嵌在包块内，与真实 ARSC 布局一致）
  const pkg = Buffer.alloc(288 + chunks.reduce((sum, c) => sum + c.length, 0));
  pkg.writeUInt16LE(0x0200, 0);
  pkg.writeUInt16LE(288, 2);
  pkg.writeUInt32LE(pkg.length, 4);
  pkg.writeUInt32LE(0x7f, 8); // package id
  let childOffset = 288;
  for (const chunk of chunks) {
    chunk.copy(pkg, childOffset);
    childOffset += chunk.length;
  }
  const table = Buffer.alloc(12);
  table.writeUInt16LE(0x0002, 0);
  table.writeUInt16LE(12, 2);
  table.writeUInt32LE(12 + poolSize + pkg.length, 4);
  table.writeUInt32LE(1, 8); // packageCount
  return Buffer.concat([table, pool, pkg]);
}

describe('apk 解析链（契约 core.apps.label 实现要点②；夹具为 aapt2 真实产物，D0 R-N6）', () => {
  it('ZIP 中央目录：从文件尾定位 EOCD；DEFLATED 与 STORED 条目都能按名读取', () => {
    const zip = readZipArchive(FIXTURE_REF);
    expect(zip.has('AndroidManifest.xml')).toBe(true);
    expect(zip.has('resources.arsc')).toBe(true);
    const manifest = zip.read('AndroidManifest.xml'); // 夹具里是 DEFLATED → 解压
    expect(manifest[0] | (manifest[1] << 8)).toBe(0x0003); // RES_XML_TYPE
    const arsc = zip.read('resources.arsc'); // 夹具里是 STORED → 原样
    expect(arsc[0] | (arsc[1] << 8)).toBe(0x0002); // RES_TABLE_TYPE
    expect(() => zip.read('classes.dex')).toThrow(ApkParseError);
  });

  it('fixture.apk：label 是 @string/app_name 引用 → 解析出默认配置 "ADBDeck Fixture"（默认优先，不是中文）', () => {
    expect(readApkDisplayName(FIXTURE_REF)).toBe('ADBDeck Fixture');
  });

  it('fixture-literal.apk：manifest 字面量 → "字面量显示名 Fixture"', () => {
    expect(readApkDisplayName(FIXTURE_LITERAL)).toBe('字面量显示名 Fixture');
  });

  it('AXML：字符串池 UTF-16（夹具）与 UTF-8（手造）都支持；资源映射缺失时按 android:label 名字回退识别', () => {
    // 夹具（aapt2 产物）的池是 UTF-16（flags 无 UTF8 位）：label 属性经资源映射 0x01010001 识别
    const refZip = readZipArchive(FIXTURE_REF);
    expect(parseManifestLabel(refZip.read('AndroidManifest.xml'))).toEqual({ kind: 'reference', resId: 0x7f010000 });
    const literalZip = readZipArchive(FIXTURE_LITERAL);
    expect(parseManifestLabel(literalZip.read('AndroidManifest.xml'))).toEqual({ kind: 'literal', value: '字面量显示名 Fixture' });
    // 手造 UTF-8 池 + 无资源映射 → 回退识别仍是精确匹配，不是猜值
    expect(parseManifestLabel(handBuiltAxml())).toEqual({ kind: 'literal', value: '手造显示名' });
  });

  it('ARSC：默认配置（空 config）优先，无默认取任意配置；无关资源 id → null', () => {
    const arsc = readZipArchive(FIXTURE_REF).read('resources.arsc');
    // 0x7f010000 = app_name：默认配置 "ADBDeck Fixture"、zh-CN 配置 "ADBDeck 夹具（中文）"
    expect(resolveResourceString(arsc, 0x7f010000)).toBe('ADBDeck Fixture');
    // plain 只有默认配置
    expect(resolveResourceString(arsc, 0x7f010001)).toBe('资源里的普通字符串');
    // 类型 / 包不存在 → 结构完好但取不到值 → null（不猜）
    expect(resolveResourceString(arsc, 0x7f020000)).toBeNull();
    expect(resolveResourceString(arsc, 0x01010001)).toBeNull();
  });

  it('损坏输入 → ApkParseError（三种做法：截断 ZIP / 字节级扰动 / 手造伪 chunk）', () => {
    // ① 截断的 ZIP：EOCD 已随尾部一起丢失
    expect(() => readApkDisplayName(FIXTURE_REF.subarray(0, 800))).toThrow(ApkParseError);
    // ② 字节级扰动：EOCD 条目数 2 → 3，中央目录项越过目录末尾
    const perturbedZip = Buffer.from(FIXTURE_REF);
    let eocd = -1;
    for (let at = perturbedZip.length - 22; at >= 0; at--) {
      if (perturbedZip.readUInt32LE(at) === 0x06054b50) {
        eocd = at;
        break;
      }
    }
    perturbedZip.writeUInt16LE(3, eocd + 10);
    expect(() => readZipArchive(perturbedZip)).toThrow(ApkParseError);
    // ② 字节级扰动：AXML 文件类型 0x0003 → 0x0004
    const manifest = Buffer.from(readZipArchive(FIXTURE_REF).read('AndroidManifest.xml'));
    manifest.writeUInt16LE(0x0004, 0);
    expect(() => parseManifestLabel(manifest)).toThrow(ApkParseError);
    // ② 字节级扰动：ARSC 全局字符串池 stringCount 3 → 99（长度异常）
    const perturbedArsc = Buffer.from(readZipArchive(FIXTURE_REF).read('resources.arsc'));
    perturbedArsc.writeUInt32LE(99, 20); // 字符串池 chunk @12 的 stringCount @20
    expect(() => resolveResourceString(perturbedArsc, 0x7f010000)).toThrow(ApkParseError);
    // ③ 手造伪 AXML：文件头合法、子 chunk 声明的 size 越过总长
    const pseudoAxml = Buffer.alloc(16);
    pseudoAxml.writeUInt16LE(0x0003, 0);
    pseudoAxml.writeUInt16LE(8, 2);
    pseudoAxml.writeUInt32LE(16, 4);
    pseudoAxml.writeUInt16LE(0x0001, 8);
    pseudoAxml.writeUInt16LE(28, 10);
    pseudoAxml.writeUInt32LE(0x1000, 12);
    expect(() => parseManifestLabel(pseudoAxml)).toThrow(ApkParseError);
    // ③ 手造伪 AXML：池头合法但 stringsStart 越过 chunk
    const pseudoPool = Buffer.alloc(8 + 36);
    pseudoPool.writeUInt16LE(0x0003, 0);
    pseudoPool.writeUInt16LE(8, 2);
    pseudoPool.writeUInt32LE(44, 4);
    pseudoPool.writeUInt16LE(0x0001, 8);
    pseudoPool.writeUInt16LE(28, 10);
    pseudoPool.writeUInt32LE(36, 12);
    pseudoPool.writeUInt32LE(1, 16); // 1 个字符串
    pseudoPool.writeUInt32LE(9999, 28); // stringsStart 越界
    expect(() => parseManifestLabel(pseudoPool)).toThrow(ApkParseError);
    // ③ 手造伪 ARSC：表头合法、包块 size 越界
    const pseudoArsc = Buffer.alloc(24);
    pseudoArsc.writeUInt16LE(0x0002, 0);
    pseudoArsc.writeUInt16LE(12, 2);
    pseudoArsc.writeUInt32LE(24, 4);
    pseudoArsc.writeUInt32LE(1, 8); // packageCount
    pseudoArsc.writeUInt16LE(0x0200, 12);
    pseudoArsc.writeUInt16LE(288, 14);
    pseudoArsc.writeUInt32LE(0x2000, 16);
    pseudoArsc.writeUInt32LE(0x7f, 20); // package id = 0x7f（目标包）
    expect(() => resolveResourceString(pseudoArsc, 0x7f010000)).toThrow(ApkParseError);
  });

  it('错误码建议文案与契约 §3.4.2 逐字一致', () => {
    expect(ERROR_SUGGESTIONS.APP_LABEL_NOT_FOUND).toBe('用 app_list_installed 确认包名');
    expect(ERROR_SUGGESTIONS.APP_LABEL_FAILED).toBe('设备或网络忙时会出现，重试');
    expect(ERROR_SUGGESTIONS.APP_LABEL_PARSE_FAILED).toBe('该应用可能没有常规 label，界面回退包名展示');
    expect(ERROR_SUGGESTIONS.APP_LABEL_TIMEOUT).toBe('设备或网络忙时会出现，重试');
  });

  it('DEFLATE 解压炸弹：输出超过 300 MB 上限 → ApkParseError，而不是把进程打爆（解压输出与 APK 同上限）', () => {
    // 300 MB + 1 字节的零流压缩后仅约 300 KB：inflateRawSync 的 maxOutputLength 在内存分配完成前中止
    const bomb = zipOf([{ name: 'AndroidManifest.xml', data: Buffer.alloc(LIMITS.appLabelApkBytes + 1), deflated: true }]);
    expect(() => readApkDisplayName(bomb)).toThrow(ApkParseError);
    expect(() => readZipArchive(bomb).read('AndroidManifest.xml')).toThrow(/解压输出超过上限/);
  });

  it('offset16 type chunk 的缺失哨兵 0xFFFF 按 NO_ENTRY 处理，不中断其他 config 的遍历', () => {
    // 先遍历的 config 用 offset16 表且条目缺失（哨兵 0xFFFF）；默认配置在后面的常规 chunk 里有值
    const offset16Missing = typeChunk({ flags: 0x02, offset16: true, offsets: [0xffff], entry: null });
    expect(resolveResourceString(syntheticArsc([offset16Missing]), 0x7f010000)).toBeNull(); // 只有哨兵 → 无值
    const defaultValue = typeChunk({ flags: 0x00, offset16: false, offsets: [0], entry: stringEntry(0) });
    expect(resolveResourceString(syntheticArsc([offset16Missing, defaultValue]), 0x7f010000)).toBe('MyLabel'); // 跨 chunk 取到默认配置
  });

  it('AXML 属性区按 attributeStart 定位、attributeSize 作为步长校验（两字段分开读）', () => {
    // attributeStart = 40（属性区挪到 p+56）仍按该偏移解析出字面量
    expect(parseManifestLabel(handBuiltAxml(40, 20))).toEqual({ kind: 'literal', value: '手造显示名' });
    // attributeSize < 20 是结构不合 → 抛错，不按错误步长错位读（不猜值）
    expect(() => parseManifestLabel(handBuiltAxml(20, 8))).toThrow(ApkParseError);
  });

  it('EOCD 扫描：尾部垃圾带伪 EOCD 时回退到位置自洽的真实 EOCD；普通 ZIP 注释不受影响', () => {
    expect(readApkDisplayName(Buffer.concat([FIXTURE_REF, Buffer.alloc(500, 0x41)]))).toBe('ADBDeck Fixture');
    // 尾部伪 EOCD（签名合法但声明的空目录与自身位置对不上）：优先采信「中央目录正好结束在 EOCD 处」的真实记录
    const trailing = Buffer.alloc(500);
    trailing.writeUInt32LE(0x06054b50, 480);
    expect(readApkDisplayName(Buffer.concat([FIXTURE_REF, trailing]))).toBe('ADBDeck Fixture');
  });

  it('尾块解析（区间读要点①）：整夹具或覆盖中央目录的尾块都能列出条目；装不下时 entries 为空并给出 cdSize', () => {
    const whole = readZipCentralDirectoryFromTail(FIXTURE_REF);
    expect(whole.fileLength).toBe(FIXTURE_REF.length);
    expect(whole.entries.map((e) => e.name).sort()).toEqual(['AndroidManifest.xml', 'resources.arsc']);
    // 只给覆盖中央目录的尾块（最后 500 字节）同样可解析
    const tight = readZipCentralDirectoryFromTail(FIXTURE_REF.subarray(FIXTURE_REF.length - 500));
    expect(tight.entries.map((e) => e.name).sort()).toEqual(['AndroidManifest.xml', 'resources.arsc']);
    // 64 字节装不下中央目录 → entries 空、cdSize 报出（调用方按它自适应重读）
    const tooSmall = readZipCentralDirectoryFromTail(FIXTURE_REF.subarray(FIXTURE_REF.length - 64));
    expect(tooSmall.entries).toEqual([]);
    expect(tooSmall.cdSize).toBeGreaterThan(0);
  });

  it('区间部件（要点①）：本地头定起点、zipEntryContent 解 DEFLATED；resolveApkLabelFromParts 与整包入口等价', () => {
    const info = readZipCentralDirectoryFromTail(FIXTURE_REF);
    const partBytes = (src: Buffer, entry: { localOffset: number; csize: number; name: string; method: number }): Uint8Array => {
      const head = zipEntryDataStart(src.subarray(entry.localOffset, entry.localOffset + 30));
      return zipEntryContent(entry, src.subarray(entry.localOffset + head, entry.localOffset + head + entry.csize));
    };
    const manifestEntry = info.entries.find((e) => e.name === 'AndroidManifest.xml')!;
    const arscEntry = info.entries.find((e) => e.name === 'resources.arsc')!;
    const manifest = partBytes(FIXTURE_REF, manifestEntry);
    const arsc = partBytes(FIXTURE_REF, arscEntry);
    expect(resolveApkLabelFromParts(manifest, arsc)).toBe('ADBDeck Fixture'); // 与 readApkDisplayName(整包) 等价
    expect(resolveApkLabelFromParts(manifest, null)).toBeNull(); // label 是资源引用而 arsc 未给 → null（不猜值）
    // 字面量夹具：不依赖 arsc
    const litInfo = readZipCentralDirectoryFromTail(FIXTURE_LITERAL);
    const litManifest = partBytes(FIXTURE_LITERAL, litInfo.entries.find((e) => e.name === 'AndroidManifest.xml')!);
    expect(resolveApkLabelFromParts(litManifest, null)).toBe('字面量显示名 Fixture');
    // 边界：本地头签名不符 / 未知压缩方法 → ApkParseError
    expect(() => zipEntryDataStart(new Uint8Array(30))).toThrow(ApkParseError);
    expect(() => zipEntryContent({ name: 'x', method: 7, csize: 1 }, new Uint8Array([0]))).toThrow(ApkParseError);
  });
});

// ---------------------------------------------------------------------------
// core.apps.label 能力（经 FakeRunner 脚本化；不连真机）
// ---------------------------------------------------------------------------

const BASE_APK = '/data/app/~~1a2b/com.adbdeck.fixture-_kV==/base.apk';
const PKG = 'com.adbdeck.fixture';

/**
 * pm path 给出 base.apk；exec-out 的 tail|head 区间读由 fake 直接切片夹具字节（模拟真机 toybox shell 的行为，
 * 命令形态与真机实验一致：`tail -c N 'path'` 取尾块、`tail -c +S 'path' | head -c L` 取 [S, S+L)）。
 * 全部不连真机（P-06 / MC-03）。
 */
function labelRig(fixtureBytes: Uint8Array): Rig {
  const rig = makeRig();
  rig.fake.on(`-s S1 shell pm path ${PKG}`, () => ({ stdout: `package:${BASE_APK}\n` }));
  rig.fake.on('*', (args) => {
    if (args[2] !== 'exec-out') return undefined;
    const cmd = args[3] ?? '';
    const last = /^tail -c (\d+) '(.+)'$/.exec(cmd);
    if (last) {
      const n = Number(last[1]);
      return { stdout: fixtureBytes.subarray(Math.max(0, fixtureBytes.length - n)) };
    }
    const range = /^tail -c \+(\d+) '(.+)' \| head -c (\d+)$/.exec(cmd);
    if (range) {
      const start = Number(range[1]) - 1;
      const len = Number(range[3]);
      return { stdout: fixtureBytes.subarray(start, start + len) };
    }
    return undefined;
  });
  return rig;
}

describe('core.apps.label（契约 §4.4.2 #15a / D-14；桌面端专用，MCP 不新增工具）', () => {
  it('成功：pm path → 区间读（尾块 + manifest 本地头/数据 + arsc 本地头/数据）→ 解析默认配置；不拉整包、不产生活动事件', async () => {
    const rig = labelRig(FIXTURE_REF);
    const label = await rig.core.apps.label({ serial: 'S1', pkg: PKG });
    expect(label).toEqual({ package: PKG, name: 'ADBDeck Fixture' });
    expect(rig.fake.calls.every((c) => c.args[2] !== 'pull')).toBe(true); // 区间读，不拉整包（ADR-019 要点①）
    const ranges = rig.fake.calls.filter((c) => c.args[2] === 'exec-out');
    expect(ranges.length).toBe(5); // 尾块 + manifest 本地头 + manifest 数据 + arsc 本地头 + arsc 数据
    expect(ranges[0]!.opts?.timeoutMs).toBe(30_000); // 整体 30 s 预算挂在每次区间读上
    expect(rig.events).toHaveLength(0); // 不产生活动事件（契约副作用行）
  });

  it('pm path 无输出 / 只有 split APK（无 base.apk）→ APP_LABEL_NOT_FOUND', async () => {
    const rig = labelRig(FIXTURE_REF);
    rig.fake.on(`-s S1 shell pm path ${PKG}`, () => ({ stdout: '', stderr: '' }));
    const err = await expectRejection(rig.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_NOT_FOUND');
    expect(err.details?.pkg).toBe(PKG);
    const rig2 = labelRig(FIXTURE_REF);
    rig2.fake.on(`-s S1 shell pm path ${PKG}`, () => ({
      stdout: `package:/data/app/xx/${PKG}/split_config.arm64_v8a.apk\npackage:/data/app/xx/${PKG}/split_en.apk\n`,
    }));
    await expectRejection(rig2.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_NOT_FOUND'); // split APK 只取 base
  });

  it('区间读失败（tail 非零退出）→ APP_LABEL_FAILED', async () => {
    const rig = labelRig(FIXTURE_REF);
    rig.fake.on('*', () => ({ exitCode: 1, stderr: 'tail: bad file descriptor\n' }));
    const err = await expectRejection(rig.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_FAILED');
    expect(err.details?.exitCode).toBe(1);
  });

  it('区间条目超过上限 → APP_LABEL_PARSE_FAILED（details.limitBytes = 上限）', async () => {
    const original = LIMITS.appLabelRangeBytes;
    Object.assign(LIMITS, { appLabelRangeBytes: 64 }); // 夹具的 manifest / arsc 条目都远大于 64 字节
    try {
      const rig = labelRig(FIXTURE_REF);
      const err = await expectRejection(rig.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_PARSE_FAILED');
      expect(err.details?.limitBytes).toBe(64);
    } finally {
      Object.assign(LIMITS, { appLabelRangeBytes: original });
    }
  });

  it('自适应尾块：首块装不下中央目录时按 cdSize 重读（appLabelRangeTailBytes 临时调小）', async () => {
    const original = LIMITS.appLabelRangeTailBytes;
    Object.assign(LIMITS, { appLabelRangeTailBytes: 64 }); // 夹具 1.6 KB：64 字节尾块装不下中央目录
    try {
      const rig = labelRig(FIXTURE_REF);
      const label = await rig.core.apps.label({ serial: 'S1', pkg: PKG });
      expect(label).toEqual({ package: PKG, name: 'ADBDeck Fixture' });
      const tails = rig.fake.calls.filter(
        (c) => c.args[2] === 'exec-out' && (c.args[3] ?? '').startsWith('tail -c ') && !(c.args[3] ?? '').includes('| head -c'),
      );
      expect(tails.length).toBe(2); // 首块 + 自适应重读
      expect(tails[0]!.args[3]).toContain('tail -c 64 ');
    } finally {
      Object.assign(LIMITS, { appLabelRangeTailBytes: original });
    }
  });

  it('并发同包去重：区间读只执行一轮（进行中的 Promise 复用）；结束后再调用则重新执行', async () => {
    const rig = labelRig(FIXTURE_REF);
    const [a, b] = await Promise.all([rig.core.apps.label({ serial: 'S1', pkg: PKG }), rig.core.apps.label({ serial: 'S1', pkg: PKG })]);
    expect(a).toEqual(b);
    expect(rig.fake.calls.filter((c) => c.args[2] === 'exec-out')).toHaveLength(5); // 一轮区间读（尾块 + 4 段）
    // 缓存不在核心（实现要点④）：进行中的请求结束后，新请求照常重新执行
    expect(await rig.core.apps.label({ serial: 'S1', pkg: PKG })).toEqual(a);
    expect(rig.fake.calls.filter((c) => c.args[2] === 'exec-out')).toHaveLength(10);
  });

  it('整体预算耗尽 → APP_LABEL_TIMEOUT（pm path 或区间读挂起都归此码）', async () => {
    const rig = makeRig({ timeouts: { appLabel: 20 } });
    rig.fake.on(`-s S1 shell pm path ${PKG}`, () => ({ hang: true }));
    await expectRejection(rig.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_TIMEOUT');
    const rig2 = makeRig({ timeouts: { appLabel: 20 } });
    rig2.fake.on(`-s S1 shell pm path ${PKG}`, () => ({ stdout: `package:${BASE_APK}\n` }));
    rig2.fake.on('*', () => ({ hang: true }));
    await expectRejection(rig2.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_TIMEOUT');
  });

  it('pm path 设备侧失败（非零退出）→ SYS_INTERNAL_ERROR；退出码 0 的干净输出才归 APP_LABEL_NOT_FOUND', async () => {
    const rig = labelRig(FIXTURE_REF);
    rig.fake.on(`-s S1 shell pm path ${PKG}`, () => ({ exitCode: 1, stderr: 'error: device not found\n' }));
    const err = await expectRejection(rig.core.apps.label({ serial: 'S1', pkg: PKG }), 'SYS_INTERNAL_ERROR');
    expect(err.details?.raw).toContain('device not found');
    // 对照：退出码 0 + 空输出 = 应用不存在的正常回答 → 仍是 NOT_FOUND
    const rig2 = labelRig(FIXTURE_REF);
    rig2.fake.on(`-s S1 shell pm path ${PKG}`, () => ({ stdout: '' }));
    await expectRejection(rig2.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_NOT_FOUND');
  });

  it('预算在区间读之间耗尽 → 下一步不再执行，直接 APP_LABEL_TIMEOUT', async () => {
    const rig = makeRig({ timeouts: { appLabel: 20 } });
    rig.fake.on(`-s S1 shell pm path ${PKG}`, () => ({ stdout: `package:${BASE_APK}\n` }));
    let ticked = false;
    rig.fake.on('*', (args) => {
      if (args[2] !== 'exec-out') return undefined;
      const cmd = args[3] ?? '';
      const last = /^tail -c (\d+) '(.+)'$/.exec(cmd);
      const range = /^tail -c \+(\d+) '(.+)' \| head -c (\d+)$/.exec(cmd);
      if (!ticked) {
        ticked = true;
        for (let i = 0; i < 30; i += 1) rig.tick(); // 注入时钟走完 20 ms 预算
      }
      if (last) return { stdout: FIXTURE_REF.subarray(Math.max(0, FIXTURE_REF.length - Number(last[1]))) };
      if (range) return { stdout: FIXTURE_REF.subarray(Number(range[1]) - 1, Number(range[1]) - 1 + Number(range[3])) };
      return undefined;
    });
    const err = await expectRejection(rig.core.apps.label({ serial: 'S1', pkg: PKG }), 'APP_LABEL_TIMEOUT');
    expect(err.details?.pkg).toBe(PKG);
  });

  it('设备不在列表 → DEV_SERIAL_NOT_FOUND（设备通用错误）', async () => {
    const rig = makeRig({ devices: [] });
    await expectRejection(rig.core.apps.label({ serial: 'X9', pkg: PKG }), 'DEV_SERIAL_NOT_FOUND');
  });
});
