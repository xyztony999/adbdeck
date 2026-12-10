import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_SOURCE_CODES,
  ACTIVITY_TYPE_CODES,
  ADB_SOURCE_CODES,
  ANDROID_KEYCODES,
  APP_ACTION_CODES,
  APP_SCOPE_CODES,
  COMMAND_STATUS_CODES,
  CONNECTION_ACTION_CODES,
  CONNECTION_MODE_CODES,
  DEVICE_CHANGE_KIND_CODES,
  DEVICE_STATE_CODES,
  DEVICE_TRANSPORT_CODES,
  HUB_CLOSE_CODES,
  INPUT_TYPE_CODES,
  LOG_LEVEL_CODES,
  LOGCAT_END_REASON_CODES,
  MDNS_SERVICE_TYPE_CODES,
  OUTPUT_STREAM_CODES,
  PAIRING_METHOD_CODES,
  PAIRING_STATUS_CODES,
  PLATFORM_CODES,
  PROPERTY_GROUP_CODES,
  TRANSFER_DIRECTION_CODES,
  TRANSFER_STATUS_CODES,
} from '../src';

// 枚举码在核心内只有 enums.ts 一个落点；本测试把镜像与两份池文件逐项对齐（G1-07 / GL-021）。
const WORKSPACE = resolve(__dirname, '../../../profiles/adbdeck/workspace/01-solution/common-spec');
const POOL = readFileSync(resolve(WORKSPACE, 'enum-pool.md'), 'utf8');
const COMMON = readFileSync(resolve(WORKSPACE, 'common-enums.md'), 'utf8');

/** 表格行 → 单元格（去掉首尾竖线）；不是表格行返回 null */
function cellsOf(raw: string): string[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('|')) return null;
  return trimmed.split('|').slice(1, -1).map((c) => c.trim());
}

const isSeparatorRow = (cells: string[]): boolean => cells.every((c) => /^[-: ]*$/.test(c));

/**
 * 解析 markdown：`## <name> …` 下的表格行 `| code | label | … |`。
 * 表头按结构识别（紧跟分隔行 `|---|---|` 的那一行），不按首格文字——枚举值本身可能就叫 `code`（pairing_method）。
 */
function parseSections(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let current: string | null = null;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const header = /^##\s+(\S+)/.exec(lines[i]);
    if (header) {
      current = header[1];
      sections.set(current, []);
      continue;
    }
    if (!current) continue;
    const cells = cellsOf(lines[i]);
    if (!cells || cells.length < 2) continue;
    if (isSeparatorRow(cells)) continue;
    const next = i + 1 < lines.length ? cellsOf(lines[i + 1]) : null;
    if (next && isSeparatorRow(next)) continue;
    sections.get(current)!.push(cells[0]);
  }
  return sections;
}

const pool = parseSections(POOL);
const common = parseSections(COMMON);

describe('枚举镜像 ↔ 枚举池（G1-07）', () => {
  // 池中存在但核心不镜像的 code（须写明原因）
  const excluded: Record<string, string[]> = {
    // connecting 为客户端进度态，不进入 Device.state（契约 §4.2.1）
    device_state: ['connecting'],
  };

  const mirrors: Array<[string, readonly string[]]> = [
    ['device_state', DEVICE_STATE_CODES],
    ['connection_mode', CONNECTION_MODE_CODES],
    ['pairing_status', PAIRING_STATUS_CODES],
    ['pairing_method', PAIRING_METHOD_CODES],
    ['mdns_service_type', MDNS_SERVICE_TYPE_CODES],
    ['command_status', COMMAND_STATUS_CODES],
    ['activity_source', ACTIVITY_SOURCE_CODES],
    ['activity_type', ACTIVITY_TYPE_CODES],
    ['transfer_direction', TRANSFER_DIRECTION_CODES],
    ['device_transport', DEVICE_TRANSPORT_CODES],
    ['device_change_kind', DEVICE_CHANGE_KIND_CODES],
    ['input_type', INPUT_TYPE_CODES],
    ['app_scope', APP_SCOPE_CODES],
    ['app_action', APP_ACTION_CODES],
    ['connection_action', CONNECTION_ACTION_CODES],
    ['adb_source', ADB_SOURCE_CODES],
    ['transfer_status', TRANSFER_STATUS_CODES],
    ['logcat_end_reason', LOGCAT_END_REASON_CODES],
    ['property_group', PROPERTY_GROUP_CODES],
    ['log_level', LOG_LEVEL_CODES],
    ['output_stream', OUTPUT_STREAM_CODES],
    ['platform', PLATFORM_CODES],
  ];

  for (const [name, codes] of mirrors) {
    const source = name === 'log_level' || name === 'output_stream' || name === 'platform' ? common : pool;
    it(`${name}：核心镜像与池完全一致（排除项须登记）`, () => {
      const poolCodes = source.get(name);
      expect(poolCodes, `池中缺少枚举 ${name}`).toBeDefined();
      const expected = poolCodes!.filter((c) => !(excluded[name] ?? []).includes(c));
      expect([...codes].sort()).toEqual(expected.sort());
      // code 无重复
      expect(new Set(codes).size).toBe(codes.length);
    });
  }

  it('property_group：核心镜像的顺序与池一致（顺序即界面上的分组显示顺序，也是契约 §3.4.4 分组规则的匹配顺序）', () => {
    expect(PROPERTY_GROUP_CODES).toEqual(pool.get('property_group'));
    expect(PROPERTY_GROUP_CODES).toHaveLength(13);
  });

  it('android_keycode：常用键 code 与数字键码均与公共枚举一致', () => {
    const text = COMMON.split('## android_keycode')[1]!.split('\n## ')[0]!;
    const rows = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('|'))
      .slice(2)
      .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
      .filter((cells) => cells.length >= 3);
    expect(rows.length).toBeGreaterThan(0);
    expect(Object.keys(ANDROID_KEYCODES).sort()).toEqual(rows.map((r) => r[0]).sort());
    for (const [code, , note] of rows) {
      const num = /（(\d+)）/.exec(note)?.[1];
      expect(num, `${code} 缺少数字键码`).toBeDefined();
      expect(ANDROID_KEYCODES[code as keyof typeof ANDROID_KEYCODES]).toBe(Number(num));
    }
  });

  it('hub_close_code：关闭码与公共枚举一致', () => {
    const codes = common.get('hub_close_code')!.map(Number).sort();
    expect(Object.values(HUB_CLOSE_CODES).sort()).toEqual(codes);
  });

  it('池中新增而核心未镜像的枚举会被发现：本文件镜像清单覆盖池的全部枚举名', () => {
    const mirrored = new Set(mirrors.map(([n]) => n));
    const notMirrored = [...pool.keys()].filter((n) => !mirrored.has(n));
    // 桌面端专属枚举（由前端栈从池构建字典），核心不镜像
    expect(notMirrored.sort()).toEqual(['ai_tool', 'registration_status']);
    const commonNotMirrored = [...common.keys()].filter((n) => !mirrored.has(n));
    expect(commonNotMirrored.sort()).toEqual(['android_keycode', 'config_format', 'hub_close_code', 'locale']);
  });
});
