import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  annotateProperties,
  annotateProperty,
  COMMON_PROPERTY_LABELS,
  compilePropertyRule,
  PROPERTY_GROUP_CODES,
  PROPERTY_GROUP_RULES,
  PROPERTY_GROUPS,
} from '../src';

// 属性注释规则（契约 §3.4.4 / D-13，ADR-018）：两张常量表与契约逐项对齐，判定以契约的四条为准。
// 纯计算：不涉及执行器 / 套接字 / 设备（P-06）。
const CONTRACT = readFileSync(resolve(__dirname, '../../../profiles/adbdeck/workspace/02-detailed/api/device-console-mcp.md'), 'utf8');

/** 取 §3.4.4 里锚点之后那张表的行（单元格数组）：表格到空行为止；首格是序号的才是数据行（跳过表头与分隔行） */
function tableOf(anchor: string): string[][] {
  const lines = CONTRACT.split('\n');
  const start = lines.findIndex((line) => line.startsWith(anchor));
  if (start < 0) throw new Error(`契约里找不到「${anchor}」`);
  const rows: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) {
      if (rows.length > 0) break; // 表格之后的空行
      continue; // 锚点段落与表格之间的空行
    }
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (/^\d+$/.test(cells[0] ?? '')) rows.push(cells);
  }
  return rows;
}

const unquote = (text: string): string => text.replaceAll('`', '');

/** 契约「常见属性清单」：[键, 中文名]，按清单顺序 */
const contractCommon = (): Array<[string, string]> =>
  tableOf('**常见属性清单**').map(([, key, label]) => [unquote(key!), label!]);

/** 契约「分组规则」：[分组, 规则[]]，按匹配顺序 */
const contractGroups = (): Array<[string, string[]]> =>
  tableOf('**分组规则**').map(([, group, rules]) => [
    /`([^`]+)`/.exec(group!)![1]!,
    rules === '以上都不命中' ? [] : rules.split('、').map(unquote),
  ]);

describe('常量表 ↔ 契约 §3.4.4（代码与文档逐项一致）', () => {
  it('常见属性清单：52 项，键、中文名、顺序逐项一致', () => {
    const rows = contractCommon();
    expect(rows).toHaveLength(52);
    expect(Object.entries(COMMON_PROPERTY_LABELS)).toEqual(rows);
  });

  it('分组规则：13 组，组的顺序与每组的规则逐项一致；组顺序 = 枚举池顺序 = 匹配顺序 = 显示顺序', () => {
    const rows = contractGroups();
    expect(rows).toHaveLength(13);
    expect(Object.entries(PROPERTY_GROUP_RULES)).toEqual(rows);
    expect(Object.keys(PROPERTY_GROUP_RULES)).toEqual([...PROPERTY_GROUP_CODES]);
    expect(PROPERTY_GROUPS).toEqual([...PROPERTY_GROUP_CODES]);
  });
});

describe('annotateProperty：中文名（判定 1）', () => {
  it('键精确等于清单里的键 → 取该表中文名；带中文名的常见属性同样有分组', () => {
    expect(annotateProperty('ro.product.model')).toEqual({ label: '型号', group: 'product' });
    expect(annotateProperty('ro.build.version.release')).toEqual({ label: 'Android 版本', group: 'build' });
    expect(annotateProperty('ro.boot.flash.locked')).toEqual({ label: 'Bootloader 是否锁定（1 = 已锁）', group: 'boot' });
    expect(annotateProperty('gsm.version.baseband')).toEqual({ label: '基带版本', group: 'network' });
    expect(annotateProperty('dalvik.vm.heapsize')).toEqual({ label: '应用 Java 堆上限', group: 'runtime' });
    for (const [key, label] of Object.entries(COMMON_PROPERTY_LABELS)) {
      const annotation = annotateProperty(key);
      expect(annotation.label, key).toBe(label);
      expect(PROPERTY_GROUPS, key).toContain(annotation.group);
    }
  });

  it('清单外 → 没有 label 字段（不是值为 undefined），但仍有分组：大小写不同、多一段、少一段、对象原型成员都算清单外', () => {
    for (const key of ['RO.PRODUCT.MODEL', 'ro.product.models', 'x.ro.product.model', 'ro.product.model.x', 'constructor', 'toString', '__proto__', '']) {
      const annotation = annotateProperty(key);
      expect(Object.keys(annotation), key).toEqual(['group']);
      expect(PROPERTY_GROUPS, key).toContain(annotation.group);
    }
    // 大小写按字面量比较（清单与规则都是小写）
    expect(annotateProperty('ro.product.model')).toEqual({ label: '型号', group: 'product' });
    expect(annotateProperty('Ro.Product.Model')).toEqual({ group: 'other' });
  });
});

describe('annotateProperty：分组（判定 2 / 3，先匹配者优先）', () => {
  it('靠前的组先认领：后面的组即使也命中也不改判', () => {
    const cases: Array<[string, string]> = [
      ['ro.product.cpu.abi', 'hardware'], // 硬件平台的 **.product.cpu 先于产品信息的 ro.product
      ['ro.product.cpu.abilist', 'hardware'],
      ['ro.vendor.build.date', 'build'], // **.build 先于厂商定制的 ro.vendor
      ['ro.bootimage.build.fingerprint', 'build'], // **.build 先于启动与安全的 ro.bootimage
      ['ro.hardware.egl', 'hardware'],
      ['persist.vendor.x', 'vendor'],
      ['persist.data.x', 'network'],
      ['init.svc.adbd', 'boot'],
      ['init.svc.vendor.wifi_hal_service', 'services'], // 系统服务状态的 init 先于网络与通话的 **.wifi
      ['DEVICE_PROVISIONED', 'other'],
      ['ro.boot.wifi.x', 'boot'], // ro.boot 先于 **.wifi
      ['service.adb.tcp.port', 'boot'], // service.adb 先于 service
      ['persist.sys.usb.config', 'boot'], // 先于系统配置与状态的 persist.sys
      ['persist.security.adbinstall', 'boot'],
      ['sys.usb.config', 'boot'], // sys.usb 先于 sys
      ['dev.mnt.user.0', 'storage'],
      ['sys.system_server.start_count', 'services'], // sys.system_server 先于 sys
      ['vendor.audio.something', 'media'], // **.audio 先于 vendor
      ['persist.vendor.camera.x', 'media'],
      ['debug.hwui.x', 'media'], // debug.hwui 先于 debug
      ['debug.egl.x', 'media'],
      ['ro.opengles.version', 'media'],
      ['pm.dexopt.first-boot', 'runtime'],
      ['persist.dalvik.vm.heapsize', 'runtime'],
      ['ro.logd.size', 'debug'],
      ['ro.com.android.dataroaming', 'network'], // 先于系统配置与状态的 ro.com
      ['ro.carrier.x', 'network'],
      ['persist.sys.miui.x', 'vendor'], // persist.sys.miui 先于 persist.sys
      ['ro.miui.ui.version.name', 'vendor'],
      ['persist.device_config.x', 'config'],
      ['persist.sys.timezone', 'config'],
      ['persist.x.y', 'config'], // 前面各行都没命中的 persist.* 归入系统配置与状态
      ['ro.com.google.x', 'config'],
      ['ro.secure', 'boot'],
      ['ro.debuggable', 'boot'],
      ['ro.adb.secure', 'boot'],
      ['ro.crypto.state', 'storage'],
      ['qemu.hw.mainkeys', 'other'],
      ['ro.kernel.qemu.x', 'other'],
    ];
    for (const [key, group] of cases) expect(annotateProperty(key).group, key).toBe(group);
  });

  it('每条属性恰属一个分组：分组的取值不超出枚举池 property_group', () => {
    const keys = [...Object.keys(COMMON_PROPERTY_LABELS), 'x', 'a.b.c', 'DEVICE_PROVISIONED', 'persist.vendor.radio.x'];
    for (const key of keys) expect(PROPERTY_GROUP_CODES, key).toContain(annotateProperty(key).group);
  });
});

describe('规则记法（判定 3）：点分名 + 通配，按段比较', () => {
  it('不带通配的名：命中自身及其子孙，不命中别的段（ro.secure 不命中 ro.secureboot）', () => {
    const secure = compilePropertyRule('ro.secure');
    expect(secure.test('ro.secure')).toBe(true);
    expect(secure.test('ro.secure.x')).toBe(true);
    expect(secure.test('ro.secureboot')).toBe(false);
    expect(secure.test('x.ro.secure')).toBe(false);
    // 落到分组上：ro.secureboot 归 boot 是因为规则表里有它自己那一条；只差几个字符的别的键不沾光
    expect(annotateProperty('ro.secureboot').group).toBe('boot');
    expect(annotateProperty('ro.securex').group).toBe('other');
    expect(annotateProperty('ro.debuggable').group).toBe('boot');
    expect(annotateProperty('ro.debuggablex').group).toBe('other');
    expect(annotateProperty('dev').group).toBe('storage');
    expect(annotateProperty('device_provisioned').group).toBe('other');
  });

  it('通配：`*` 恰好一段，`**` 零或多段；锚定在键的开头', () => {
    const anyBuild = compilePropertyRule('**.build');
    expect(anyBuild.test('build')).toBe(true);
    expect(anyBuild.test('ro.vendor.build.date')).toBe(true);
    expect(anyBuild.test('x.buildy')).toBe(false);
    const midBuild = compilePropertyRule('ro.*.build');
    expect(midBuild.test('ro.vendor.build')).toBe(true);
    expect(midBuild.test('ro.build')).toBe(false); // * 不匹配零段
    expect(midBuild.test('ro.a.b.build')).toBe(false); // * 不匹配两段
    const middle = compilePropertyRule('a.**.b');
    expect(middle.test('a.b')).toBe(true);
    expect(middle.test('a.x.y.b')).toBe(true);
    expect(middle.test('a.x.y.c')).toBe(false);
    const tail = compilePropertyRule('ro.**');
    expect(tail.test('ro')).toBe(true);
    expect(tail.test('ro.a.b')).toBe(true);
    expect(tail.test('x.ro.a')).toBe(false);
    expect(compilePropertyRule('**').test('any.thing')).toBe(true);
    expect(compilePropertyRule('*').test('a.b')).toBe(true);
    expect(compilePropertyRule('*').test('')).toBe(false);
  });

  it('键名里的正则特殊字符按字面量比较，匹配不出错；规则名里的特殊字符也不当作元字符', () => {
    const cases: Array<[string, string]> = [
      ['ro.build.a+b', 'build'],
      ['ro.hardware.(egl)', 'hardware'],
      ['ro.soc.^$', 'hardware'],
      ['vendor.x[y]', 'vendor'],
      ['debug.a|b', 'debug'],
      ['ro.build.\\1', 'build'],
      ['ro.hardware.*', 'hardware'],
      ['ro.a+b', 'other'], // a+b 是别的段：不是 ro.adb 的子孙
      ['x.build|y', 'other'], // | 不是「或」：build|y 是别的段
      ['ro.(build)', 'other'],
    ];
    for (const [key, group] of cases) expect(annotateProperty(key), key).toEqual({ group });
    const weird = compilePropertyRule('a.b+c');
    expect(weird.test('a.b+c')).toBe(true);
    expect(weird.test('a.bbc')).toBe(false);
  });

  it('与按段递归的参考匹配器交叉验证：契约全部规则 + 各种记法 × 派生键与伪随机键，逐条规则与先匹配者优先的结果都一致', () => {
    // 记法样例：契约的规则只用到「开头的 **」，补上居中 / 居末 / 独占的 ** 与 * 的写法
    const samples = ['ro.**', '*', '**', 'ro.*.build', 'a.**.b', '**.**.build', '*.*.x', 'a.**.**', 'ro.**.x', 'a.b+c'];
    const rules = [...Object.values(PROPERTY_GROUP_RULES).flat(), ...samples];
    // 参考实现不走正则：模式与键各按 `.` 切段后递归比对，模式用尽即命中（余下的段是子孙）
    const refMatch = (rule: string, key: string): boolean => {
      const pattern = rule.split('.');
      const segments = key === '' ? [] : key.split('.');
      const walk = (p: number, s: number): boolean =>
        p === pattern.length
          ? true
          : pattern[p] === '**'
            ? walk(p + 1, s) || (s < segments.length && walk(p, s + 1))
            : s < segments.length && (pattern[p] === '*' || pattern[p] === segments[s]) && walk(p + 1, s + 1);
      return walk(0, 0);
    };
    // 真实属性名没有空段：语料不含空串、首尾点与连续点
    const isPlain = (key: string): boolean => key !== '' && !key.startsWith('.') && !key.endsWith('.') && !key.includes('..');
    // 语料：由全部规则派生（自身 / 加子孙 / 加前缀 / 粘连成别的段 / 改大小写 / 去掉一段或换掉一段）+ 伪随机的段组合
    const vocabulary = [
      ...new Set([...rules.flatMap((rule) => rule.split('.')), 'x', 'y', 'zz', 'a+b', '(p)', '[q]', 'r|s', 't{1}', 'u\\v', 'w^e', 'i$j', 'k*l', 'm?n']),
    ];
    const keys = new Set<string>();
    for (const rule of rules) {
      const segs = rule.split('.');
      for (const variant of [
        rule,
        `${rule}.tail`,
        `${rule}.a.b`,
        `x.${rule}`,
        `x.y.${rule}`,
        `${rule}x`,
        `x${rule}`,
        rule.toUpperCase(),
        segs.slice(1).join('.'),
        segs.slice(0, -1).join('.'),
        segs.map((s, i) => (i === 0 ? 'zz' : s)).join('.'),
        segs.filter((_, i) => i !== 1).join('.'),
      ]) {
        if (isPlain(variant)) keys.add(variant);
      }
    }
    let seed = 20261209;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 3000; i += 1) {
      const count = 1 + Math.floor(next() * 4);
      keys.add(Array.from({ length: count }, () => vocabulary[Math.floor(next() * vocabulary.length)]).join('.'));
    }

    const mismatches: string[] = [];
    for (const rule of rules) {
      const regex = compilePropertyRule(rule);
      for (const key of keys) {
        if (regex.test(key) !== refMatch(rule, key)) mismatches.push(`${rule} ~ ${key}`);
      }
    }
    expect(mismatches).toEqual([]);

    const table = PROPERTY_GROUP_RULES as Record<string, readonly string[]>;
    const order = Object.keys(PROPERTY_GROUP_RULES);
    const wrongGroups: string[] = [];
    for (const key of keys) {
      const expected = order.find((group) => table[group]!.some((rule) => refMatch(rule, key))) ?? 'other';
      if (annotateProperty(key).group !== expected) wrongGroups.push(`${key}: ${annotateProperty(key).group} ≠ ${expected}`);
    }
    expect(wrongGroups).toEqual([]);
    expect(keys.size).toBeGreaterThan(3000);
  });
});

describe('annotateProperties：输出顺序（判定 4）', () => {
  it('带中文名的在前、按清单顺序；其余保持输入顺序；每条的字段为 key / value / label? / group', () => {
    const input = [
      { key: 'persist.sys.timezone', value: 'Asia/Shanghai' }, // 清单 #51
      { key: 'zz.unknown', value: '1' },
      { key: 'ro.build.version.release', value: '14' }, // 清单 #7
      { key: 'ro.product.model', value: 'Pixel 8' }, // 清单 #2
      { key: 'init.svc.adbd', value: 'running' },
      { key: 'ro.product.cpu.abi', value: 'arm64-v8a' }, // 清单 #31
    ];
    const out = annotateProperties(input);
    expect(out).toEqual([
      { key: 'ro.product.model', value: 'Pixel 8', label: '型号', group: 'product' },
      { key: 'ro.build.version.release', value: '14', label: 'Android 版本', group: 'build' },
      { key: 'ro.product.cpu.abi', value: 'arm64-v8a', label: 'CPU 架构', group: 'hardware' },
      { key: 'persist.sys.timezone', value: 'Asia/Shanghai', label: '系统时区', group: 'config' },
      { key: 'zz.unknown', value: '1', group: 'other' },
      { key: 'init.svc.adbd', value: 'running', group: 'boot' },
    ]);
    expect(out.map((p) => Object.keys(p))).toEqual([
      ['key', 'value', 'label', 'group'],
      ['key', 'value', 'label', 'group'],
      ['key', 'value', 'label', 'group'],
      ['key', 'value', 'label', 'group'],
      ['key', 'value', 'group'],
      ['key', 'value', 'group'],
    ]);
  });

  it('不补占位、不改入参：清单里的键输入里没有就不出现；空集合 → 空数组；输出是新对象，原始键值原样保留', () => {
    expect(annotateProperties([])).toEqual([]);
    const input = [{ key: 'ro.product.model', value: 'Pixel 8' }, { key: 'x.y', value: '' }];
    const out = annotateProperties(input);
    expect(out).toHaveLength(input.length);
    expect(out[1]).not.toBe(input[1]);
    expect(out[1]).toEqual({ key: 'x.y', value: '', group: 'other' });
    expect(input).toEqual([
      { key: 'ro.product.model', value: 'Pixel 8' },
      { key: 'x.y', value: '' },
    ]);
  });
});
