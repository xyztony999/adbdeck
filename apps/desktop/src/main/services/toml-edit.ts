// TOML 定点文本编辑（IPC 契约 3.4.4「编辑策略」）：存在则替换本服务表块（含相邻子表，如 [mcp_servers.<name>.env]），
// 不存在则在文件末尾追加（空行分隔）；其他字节不动（保留注释与格式）。
// 表头位置来自解析器记录的行号，不受多行字符串中以「[」开头的行干扰。
import { escapeTomlString, getTomlPath, type TomlHeader, type TomlParseResult, type TomlTable } from './toml-subset';

/** 写入用的条目（非空） */
export interface McpEntry {
  command: string;
  args: string[];
}

/** 从配置文件读出的条目快照：字段可能缺失（不完整条目视为 stale） */
export interface EntrySnapshot {
  command: string | null;
  args: string[] | null;
}

export type ConfigEditError = {
  ok: false;
  code: 'MCP_CONFIG_INVALID' | 'MCP_CONFIG_UNSUPPORTED';
  message: string;
};

const isTable = (v: unknown): v is TomlTable => typeof v === 'object' && v !== null && !Array.isArray(v);
const samePath = (a: string[], b: string[]): boolean => a.length === b.length && a.every((k, i) => k === b[i]);
const isUnder = (prefix: string[], path: string[]): boolean => path.length > prefix.length && prefix.every((k, i) => k === path[i]);

/** 每行起始字符偏移（保留原有换行风格） */
const lineOffsets = (text: string): number[] => {
  const offsets = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') offsets.push(i + 1);
  }
  return offsets;
};

/** 读取本服务条目：不存在 → null；存在但不是表 → 无效 */
export const readTomlEntry = (value: TomlTable, tablePath: string[]): { ok: true; entry: EntrySnapshot | null } | ConfigEditError => {
  const node = getTomlPath(value, tablePath);
  if (node === undefined) return { ok: true, entry: null };
  if (!isTable(node)) return { ok: false, code: 'MCP_CONFIG_INVALID', message: `本服务条目 [${tablePath.join('.')}] 不是表` };
  const command = typeof node.command === 'string' ? node.command : null;
  const args = Array.isArray(node.args) && node.args.every((a) => typeof a === 'string') ? (node.args as string[]) : null;
  return { ok: true, entry: { command, args } };
};

/**
 * 定位本服务表块：从表头行起，到下一个「不属于本服务子表」的表头行之前。
 * 本服务子表若不相邻（中间夹着别的表），无法安全定点编辑 → null 且不能编辑。
 */
export const findTomlBlock = (
  headers: TomlHeader[],
  tablePath: string[],
  lineCount: number,
): { startLine: number; endLine: number; adjacent: boolean } | null => {
  const index = headers.findIndex((h) => !h.arrayOfTables && samePath(h.path, tablePath));
  if (index < 0) return null;
  const startLine = headers[index].line;
  let endLine = lineCount;
  let adjacent = true;
  let seenOther = false;
  for (let j = index + 1; j < headers.length; j += 1) {
    if (isUnder(tablePath, headers[j].path)) {
      if (seenOther) adjacent = false;
      continue;
    }
    if (!seenOther) endLine = headers[j].line;
    seenOther = true;
  }
  return { startLine, endLine, adjacent };
};

export const formatTomlKey = (key: string): string => (/^[A-Za-z0-9_-]+$/.test(key) ? key : `"${escapeTomlString(key)}"`);

export const formatTomlTable = (tablePath: string[], entry: McpEntry): string =>
  [
    `[${tablePath.map(formatTomlKey).join('.')}]`,
    `command = "${escapeTomlString(entry.command)}"`,
    `args = [${entry.args.map((a) => `"${escapeTomlString(a)}"`).join(', ')}]`,
    '',
  ].join('\n');

export const upsertTomlEntry = (text: string, parsed: Extract<TomlParseResult, { ok: true }>, tablePath: string[], entry: McpEntry): { ok: true; text: string } | ConfigEditError => {
  const current = readTomlEntry(parsed.value, tablePath);
  if (!current.ok) return current;
  const offsets = lineOffsets(text);
  const block = findTomlBlock(parsed.headers, tablePath, offsets.length);
  if (current.entry !== null && block === null) {
    return {
      ok: false,
      code: 'MCP_CONFIG_UNSUPPORTED',
      message: `本服务条目以点分键或行内表定义（非 [${tablePath.join('.')}] 表头），无法定点编辑；可点「导出片段」手工添加`,
    };
  }
  if (block && !block.adjacent) {
    return {
      ok: false,
      code: 'MCP_CONFIG_UNSUPPORTED',
      message: `本服务子表与其他表交错，无法定点编辑 [${tablePath.join('.')}]；可点「导出片段」手工添加`,
    };
  }
  const formatted = formatTomlTable(tablePath, entry);
  if (block) {
    const start = offsets[block.startLine] ?? text.length;
    const end = block.endLine < offsets.length ? offsets[block.endLine] : text.length;
    const removed = text.slice(start, end);
    // 保留被替换块末尾的空行（与下一个表之间的分隔）
    const tail = removed.match(/((?:\r?\n[ \t]*)+)$/)?.[1] ?? '\n';
    return { ok: true, text: `${text.slice(0, start)}${formatted.replace(/\n$/, '')}${tail}${text.slice(end)}` };
  }
  if (text.length === 0) return { ok: true, text: formatted };
  const head = text.endsWith('\n') ? text : `${text}\n`;
  return { ok: true, text: `${head}\n${formatted}` };
};
