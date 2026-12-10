// 系统属性注释规则（契约 §3.4.4 / 决策 D-13，ADR-018）：给 getprop 的键值行附上两项派生信息——
// 常见属性的中文名 label 与所属分组 group。两张常量表 + 纯函数，不依赖设备状态、不缓存、不调用 adb。
// core.devices.detail 解析后调用；桌面端与 MCP 都直接用这里的标注结果（device_get_props 返回时只保留中文名）。

import type { PropertyGroupCode } from './enums';
import type { DeviceProperty, RawProperty } from './types';

/** annotateProperty 的返回：键名对应的中文名（可缺省）与分组 */
export interface PropertyAnnotation {
  /** 常见属性清单登记的中文名；键不在清单内时省略该字段 */
  label?: string;
  group: PropertyGroupCode;
}

/**
 * 常见属性清单（契约 §3.4.4，52 项）：键 → 中文名。书写顺序即清单顺序——带中文名的属性按此顺序排在前。
 * 键精确等于清单里的某个键才附中文名。
 */
export const COMMON_PROPERTY_LABELS: Readonly<Record<string, string>> = {
  'ro.product.marketname': '产品名称',
  'ro.product.model': '型号',
  'ro.product.brand': '品牌',
  'ro.product.manufacturer': '制造商',
  'ro.product.name': '产品代号',
  'ro.product.device': '设备代号',
  'ro.build.version.release': 'Android 版本',
  'ro.build.version.sdk': 'SDK 级（API 级别）',
  'ro.build.version.security_patch': '安全补丁级别',
  'ro.vendor.build.security_patch': '厂商分区安全补丁级别',
  'ro.build.version.incremental': 'Build 号',
  'ro.build.display.id': '系统版本号（Build 显示名）',
  'ro.build.id': 'Build ID',
  'ro.build.fingerprint': '构建指纹',
  'ro.build.type': '构建类型',
  'ro.build.tags': '构建签名标签',
  'ro.build.date': '构建时间',
  'ro.build.flavor': '构建变体',
  'ro.miui.ui.version.name': 'MIUI 版本（小米）',
  'ro.mi.os.version.name': '澎湃 OS 版本（小米）',
  'ro.build.version.emui': 'EMUI 版本（华为 / 荣耀）',
  'ro.build.version.magic': 'MagicOS 版本（荣耀）',
  'ro.build.version.oneui': 'One UI 版本（三星）',
  'ro.build.version.opporom': 'ColorOS 版本（OPPO）',
  'ro.build.version.oplusrom': 'ColorOS 版本（OPPO / 一加，较新机型）',
  'ro.build.version.oxygen': 'OxygenOS 版本（一加）',
  'ro.build.version.realmeui': 'realme UI 版本（realme）',
  'ro.vivo.os.version': 'vivo OS 版本（vivo）',
  'ro.vivo.os.build.display.id': '系统版本号（vivo）',
  'ro.build.version.bbk': '系统版本号（vivo，旧机型）',
  'ro.product.cpu.abi': 'CPU 架构',
  'ro.product.cpu.abilist': '支持的 ABI 列表',
  'ro.soc.manufacturer': 'SoC 厂商',
  'ro.soc.model': 'SoC 型号',
  'ro.board.platform': '芯片平台（代号）',
  'ro.hardware.egl': '图形驱动（EGL）',
  'ro.hardware.vulkan': '图形驱动（Vulkan）',
  'gsm.version.baseband': '基带版本',
  'ro.sf.lcd_density': '屏幕密度（dpi）',
  'ro.boot.verifiedbootstate': '启动校验状态',
  'ro.boot.flash.locked': 'Bootloader 是否锁定（1 = 已锁）',
  'ro.boot.vbmeta.device_state': '设备锁定状态',
  'ro.boot.secureboot': '安全启动',
  'ro.boot.slot_suffix': '当前启动槽位（A / B）',
  'ro.boot.bootreason': '本次开机原因',
  'ro.secure': '是否启用安全限制（1 = adb shell 无 root）',
  'ro.debuggable': '是否可调试（1 = userdebug / eng）',
  'ro.adb.secure': 'adb 授权校验（1 = 开启）',
  'ro.crypto.state': '数据加密状态',
  'persist.sys.locale': '系统语言与地区',
  'persist.sys.timezone': '系统时区',
  'dalvik.vm.heapsize': '应用 Java 堆上限',
};

/**
 * 分组规则（契约 §3.4.4，13 组）：分组 → 规则列表（契约记法原样书写）。组的书写顺序即匹配顺序（先匹配者优先），
 * 也是界面上的分组显示顺序；同一组内的规则是「或」关系。other 没有规则，是前面各组都不命中时的兜底。
 */
export const PROPERTY_GROUP_RULES: Readonly<Record<PropertyGroupCode, readonly string[]>> = {
  build: ['ro.build', '**.build'],
  hardware: ['ro.hardware', 'ro.board', 'ro.soc', '**.product.cpu', 'ro.chipname', 'ro.arch', 'ro.baseband', 'ro.revision'],
  product: ['ro.product', 'ro.serialno'],
  boot: [
    'ro.boot', 'ro.bootimage', 'ro.bootloader', 'ro.bootmode', 'ro.secure', 'ro.debuggable', 'ro.adb', 'service.adb', 'persist.sys.usb', 'sys.usb',
    'init.svc.adbd', 'ro.secureboot', 'ro.frp', 'ro.organization_owned', 'ro.control_privapp_permissions', 'security', 'selinux', 'ro.virtual_ab',
    'persist.security.adbinput', 'persist.security.adbinstall',
  ],
  storage: ['dev', 'partition', 'vold', 'ro.crypto'],
  services: ['init', 'service', 'sys.system_server', 'ro.lmk', 'hwservicemanager', 'ro.iorapd', 'events'],
  network: [
    '**.gsm', '**.ril', '**.rild', '**.radio', '**.telephony', '**.net', '**.wifi', '**.wlan', '**.bluetooth', '**.nfc', 'ro.carrier', 'persist.data',
    'persist.rmnet', 'persist.rcs', 'persist.tel', 'ro.com.android.dataroaming', 'ro.com.android.mobiledata',
  ],
  media: [
    'audio', 'aaudio', 'af', 'ro.af', 'media', 'mmp', 'sensors', '**.audio', '**.camera', '**.media', '**.display', '**.graphics', 'ro.surface_flinger',
    'ro.hwui', 'debug.hwui', 'debug.sf', 'ro.sf', 'ro.egl', 'debug.egl', 'ro.gfx', 'ro.opengles', 'ro.kernel.qemu.gles', 'sys.haptic', 'sys.volume',
    'ro.vibrator', 'ro.lcd', 'ro.light', 'persist.mm',
  ],
  runtime: [
    'dalvik', 'pm', 'odsign', 'ro.dalvik', 'persist.dalvik', 'ro.zygote', 'ro.vndk', 'ro.treble', 'ro.actionable_compatible_property', 'ro.malloc',
    'arm64', 'ro.bionic', 'ro.property_service', 'ro.apex', 'ro.postinstall',
  ],
  debug: ['debug', 'log', 'logd', 'logredirector', 'persist.debug', 'persist.logd', 'persist.log', 'ro.logd', 'ro.log.tag', 'persist.traced', 'persist.timed', 'persist.mtb'],
  vendor: [
    'ro.miui', 'ro.mi', 'ro.xiaomi', 'ro.millet', 'ro.huawei', 'ro.hw', 'ro.honor', 'ro.oplus', 'ro.oppo', 'ro.vivo', 'ro.samsung', 'ro.google', 'ro.meizu',
    'persist.sys.miui', 'persist.sys.mi', 'persist.sys.xiaomi', 'persist.sys.millet', 'persist.sys.huawei', 'persist.sys.hw', 'persist.sys.honor',
    'persist.sys.oplus', 'persist.sys.oppo', 'persist.sys.vivo', 'persist.sys.samsung', 'persist.sys.google', 'persist.sys.meizu',
    'ro.vendor', 'persist.vendor', 'vendor', 'odm', 'ro.odm', 'miui', 'miui_daemon', 'mcd', 'ro.netflix', 'qcom',
  ],
  config: [
    'sys', 'persist.sys', 'persist.device_config', 'cache_key', 'config', 'cache', 'ro.config', 'ro.com', 'ro.enable', 'ro.zk', 'persist.wm',
    'persist.fuse_sdcard', 'persist.backup', 'persist', 'ro.fota', 'ro.rom',
  ],
  other: [],
};

/** 分组的显示顺序（契约 §3.4.4）= 分组规则的组顺序 = 匹配顺序 */
export const PROPERTY_GROUPS: readonly PropertyGroupCode[] = Object.keys(PROPERTY_GROUP_RULES) as PropertyGroupCode[];

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/** 把一段规则名按字面量放进正则（规则名里的正则特殊字符不当作元字符） */
function escapeRegex(text: string): string {
  return text.replace(REGEX_SPECIAL, '\\$&');
}

/**
 * 把契约 §3.4.4 的规则记法翻译成整键锚定的正则：点分名 + 通配，按 `.` 分段比较——`*` 恰好一段，`**` 零或多段。
 * 键以规则为前缀（停在段边界上）即算命中，所以不带通配的名同时命中自身及其子孙（ro.hardware 命中 ro.hardware 与 ro.hardware.egl），
 * 而不命中别的段（ro.secure 不命中 ro.secureboot）。键只作被比较的一方，键名里的正则特殊字符不会被当成模式。
 */
export function compilePropertyRule(rule: string): RegExp {
  // 相邻的 `**` 是同一个意思（零或多段再接零或多段），先合并
  const tokens = rule.split('.').filter((token, i, all) => !(token === '**' && all[i - 1] === '**'));
  let source = '^';
  tokens.forEach((token, i) => {
    const last = i === tokens.length - 1;
    // `**` 零或多段，自带分隔点（零段时分隔点也不出现）：每段带其后的分隔点；居末时改为带其前的，独占一条规则时等于任意键
    const dotsBefore = token === '**' && last && i > 0;
    if (i > 0 && !dotsBefore && tokens[i - 1] !== '**') source += '\\.';
    if (token === '**') source += last ? (i > 0 ? '(?:\\.[^.]+)*' : '[^.]*') : '(?:[^.]+\\.)*';
    else source += token === '*' ? '[^.]+' : escapeRegex(token);
  });
  return new RegExp(`${source}(?:\\.|$)`);
}

interface CompiledRule {
  group: PropertyGroupCode;
  regex: RegExp;
}

/** 全部分组规则按匹配顺序展开并编译（模块加载时一次） */
const COMPILED_RULES: readonly CompiledRule[] = Object.entries(PROPERTY_GROUP_RULES).flatMap(([group, rules]) =>
  rules.map((rule) => ({ group: group as PropertyGroupCode, regex: compilePropertyRule(rule) })),
);

// 用 Map 查找：对象上的同名成员（constructor 等）不会被误当成清单里的键
const COMMON_LABELS: ReadonlyMap<string, string> = new Map(Object.entries(COMMON_PROPERTY_LABELS));
const COMMON_RANK: ReadonlyMap<string, number> = new Map([...COMMON_LABELS.keys()].map((key, i) => [key, i]));

/** 分组：自上而下逐条匹配，首个命中的规则即分组；都不命中 → other */
function groupOf(key: string): PropertyGroupCode {
  for (const { group, regex } of COMPILED_RULES) if (regex.test(key)) return group;
  return 'other';
}

/** 给一个属性键做两项标注：常见属性附中文名 label（清单外没有该字段），每条属性恰有一个分组 */
export function annotateProperty(key: string): PropertyAnnotation {
  const group = groupOf(key);
  const label = COMMON_LABELS.get(key);
  return label === undefined ? { group } : { label, group };
}

/**
 * 给 getprop 的键值行逐条附上标注（不改入参）：带中文名的常见属性在前、按清单顺序；其余保持输入顺序。
 * 属性集合以设备实际返回为准——清单里的键输入里没有时不补占位。
 */
export function annotateProperties(props: readonly RawProperty[]): DeviceProperty[] {
  const common: DeviceProperty[] = [];
  const rest: DeviceProperty[] = [];
  for (const { key, value } of props) {
    const { label, group } = annotateProperty(key);
    const annotated: DeviceProperty = label === undefined ? { key, value, group } : { key, value, label, group };
    (label === undefined ? rest : common).push(annotated);
  }
  common.sort((a, b) => COMMON_RANK.get(a.key)! - COMMON_RANK.get(b.key)!);
  return [...common, ...rest];
}
