// TOML 子集解析器（IPC 契约 3.4.4 / I-11；仓内实现、零依赖，P-10）。
// 用途：① 注册前校验原文件可解析 ② 写入后校验新文本可解析 ③ 定位本服务表（记录每个表头所在行）。
// 支持：注释；裸键 / 基本字符串键 / 字面字符串键；基本 / 字面 / 多行字符串；整数（含 0x/0o/b 与下划线）、浮点、inf/nan、布尔；数组；行内表；表头与表数组。
// 不支持（→ MCP_CONFIG_UNSUPPORTED）：日期 / 时间类型。语法错误 → MCP_CONFIG_INVALID（附行列）。

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}
export interface TomlHeader {
  path: string[];
  /** 0 起始的行号 */
  line: number;
  arrayOfTables: boolean;
}
export type TomlErrorCode = 'MCP_CONFIG_INVALID' | 'MCP_CONFIG_UNSUPPORTED';
export interface TomlParseError {
  ok: false;
  code: TomlErrorCode;
  message: string;
  line: number;
  column: number;
}
export type TomlParseResult = { ok: true; value: TomlTable; headers: TomlHeader[] } | TomlParseError;

class TomlSyntaxError extends Error {
  readonly kind: 'invalid' | 'unsupported';
  readonly at: { line: number; column: number };
  constructor(kind: 'invalid' | 'unsupported', message: string, line: number, column: number) {
    super(message);
    this.name = 'TomlSyntaxError';
    this.kind = kind;
    this.at = { line, column };
  }
}

const isSpace = (c: string): boolean => c === ' ' || c === '\t';
const isNewline = (c: string): boolean => c === '\n' || c === '\r';
const isBareKeyChar = (c: string): boolean => /[A-Za-z0-9_-]/.test(c);
const isDigit = (c: string): boolean => c >= '0' && c <= '9';

class TomlParser {
  private i = 0;
  private line = 1;
  private lineStart = 0;
  private readonly root: TomlTable = {};
  private readonly headers: TomlHeader[] = [];
  private readonly explicitTables = new Set<string>();
  private readonly dottedTables = new Set<string>();
  private readonly inlineTables = new Set<TomlTable>();
  private readonly arrayTables = new Set<string>();

  constructor(private readonly src: string) {}

  parse(): { value: TomlTable; headers: TomlHeader[] } {
    let current: TomlTable = this.root;
    for (;;) {
      this.skipWhitespaceAndComments();
      if (this.eof()) break;
      if (this.peek() === '[') {
        current = this.parseHeader();
      } else {
        this.parseKeyValue(current);
        this.expectEndOfLine();
      }
    }
    return { value: this.root, headers: this.headers };
  }

  // ---------- 基础 ----------

  private eof(): boolean {
    return this.i >= this.src.length;
  }
  private peek(offset = 0): string {
    return this.src[this.i + offset] ?? '';
  }
  private next(): string {
    const c = this.src[this.i] ?? '';
    this.i += 1;
    if (c === '\n') {
      this.line += 1;
      this.lineStart = this.i;
    }
    return c;
  }
  private invalid(message: string): never {
    throw new TomlSyntaxError('invalid', message, this.line, this.i - this.lineStart + 1);
  }
  private unsupported(message: string): never {
    throw new TomlSyntaxError('unsupported', message, this.line, this.i - this.lineStart + 1);
  }
  private skipInlineSpace(): void {
    while (isSpace(this.peek())) this.next();
  }
  private skipComment(): void {
    if (this.peek() === '#') {
      while (!this.eof() && !isNewline(this.peek())) this.next();
    }
  }
  private skipWhitespaceAndComments(): void {
    for (;;) {
      const c = this.peek();
      if (isSpace(c) || isNewline(c)) {
        this.next();
      } else if (c === '#') {
        this.skipComment();
      } else {
        return;
      }
    }
  }
  private expectEndOfLine(): void {
    this.skipInlineSpace();
    this.skipComment();
    if (this.eof()) return;
    if (this.peek() === '\r') this.next();
    if (this.peek() !== '\n') this.invalid('行尾有多余内容');
    this.next();
  }
  private expect(ch: string): void {
    if (this.peek() !== ch) this.invalid(`期望「${ch}」`);
    this.next();
  }

  // ---------- 键 ----------

  private parseKeyPath(): string[] {
    const parts = [this.parseSimpleKey()];
    for (;;) {
      this.skipInlineSpace();
      if (this.peek() !== '.') return parts;
      this.next();
      this.skipInlineSpace();
      parts.push(this.parseSimpleKey());
    }
  }

  private parseSimpleKey(): string {
    const c = this.peek();
    if (c === '"') return this.parseBasicString();
    if (c === "'") return this.parseLiteralString();
    if (!isBareKeyChar(c)) this.invalid('期望键名');
    const start = this.i;
    while (isBareKeyChar(this.peek())) this.next();
    return this.src.slice(start, this.i);
  }

  // ---------- 字符串 ----------

  private parseEscape(): string {
    const e = this.next();
    switch (e) {
      case 'b':
        return '\b';
      case 't':
        return '\t';
      case 'n':
        return '\n';
      case 'f':
        return '\f';
      case 'r':
        return '\r';
      case '"':
        return '"';
      case '\\':
        return '\\';
      case 'u':
        return String.fromCodePoint(this.readHex(4));
      case 'U':
        return String.fromCodePoint(this.readHex(8));
      default:
        return this.invalid(`无效的转义：\\${e}`);
    }
  }

  private readHex(n: number): number {
    let hex = '';
    for (let k = 0; k < n; k += 1) {
      const c = this.next();
      if (!/[0-9A-Fa-f]/.test(c)) this.invalid('转义序列须为十六进制');
      hex += c;
    }
    const code = parseInt(hex, 16);
    if (code > 0x10ffff) this.invalid('码点超出范围');
    return code;
  }

  private parseBasicString(): string {
    if (this.src.startsWith('"""', this.i)) return this.parseMultilineBasic();
    this.next();
    let out = '';
    for (;;) {
      const c = this.peek();
      if (c === '' || c === '\n' || c === '\r') this.invalid('字符串未闭合');
      this.next();
      if (c === '"') return out;
      if (c === '\\') out += this.parseEscape();
      else if (c < ' ' && c !== '\t') this.invalid('字符串含控制字符');
      else out += c;
    }
  }

  private parseMultilineBasic(): string {
    this.i += 3;
    if (this.src.startsWith('\r\n', this.i)) this.i += 2;
    else if (this.peek() === '\n') this.next();
    let out = '';
    for (;;) {
      if (this.eof()) this.invalid('多行字符串未闭合');
      if (this.src.startsWith('"""', this.i)) {
        let quotes = 0;
        while (this.peek(quotes) === '"') quotes += 1;
        if (quotes > 5) this.invalid('多行字符串结尾引号过多');
        const extra = Math.min(quotes - 3, 2);
        out += '"'.repeat(extra);
        for (let k = 0; k < extra + 3; k += 1) this.next();
        return out;
      }
      const c = this.next();
      if (c === '\\') {
        // 行尾反斜杠：其后只允许空白与换行，全部跳过
        if (isSpace(this.peek()) || isNewline(this.peek())) {
          let j = this.i;
          while (isSpace(this.src[j] ?? '')) j += 1;
          if ((this.src[j] ?? '') === '\n' || this.src.startsWith('\r\n', j)) {
            while (!this.eof() && (isSpace(this.peek()) || isNewline(this.peek()))) this.next();
            continue;
          }
        }
        out += this.parseEscape();
      } else if (c === '\r') {
        if (this.peek() === '\n') this.next();
        out += '\n';
      } else if (c < ' ' && c !== '\t' && c !== '\n') {
        this.invalid('多行字符串含控制字符');
      } else {
        out += c;
      }
    }
  }

  private parseLiteralString(): string {
    const triple = this.src.startsWith("'''", this.i);
    this.i += triple ? 3 : 1;
    if (triple) {
      if (this.src.startsWith('\r\n', this.i)) this.i += 2;
      else if (this.peek() === '\n') this.next();
    }
    let out = '';
    for (;;) {
      if (this.eof()) this.invalid('字符串未闭合');
      if (triple && this.src.startsWith("'''", this.i)) {
        let quotes = 0;
        while (this.peek(quotes) === "'") quotes += 1;
        if (quotes > 5) this.invalid('多行字符串结尾引号过多');
        const extra = Math.min(quotes - 3, 2);
        out += "'".repeat(extra);
        for (let k = 0; k < extra + 3; k += 1) this.next();
        return out;
      }
      const c = this.next();
      if (!triple && c === "'") return out;
      if (!triple && (c === '\n' || c === '\r')) this.invalid('字符串未闭合');
      if (c === '\r') {
        if (this.peek() === '\n') this.next();
        out += '\n';
      } else if (c < ' ' && c !== '\t' && c !== '\n') {
        this.invalid('字符串含控制字符');
      } else {
        out += c;
      }
    }
  }

  // ---------- 值 ----------

  private parseValue(): TomlValue {
    const c = this.peek();
    if (c === '"' || c === "'") return c === '"' ? this.parseBasicString() : this.parseLiteralString();
    if (c === '[') return this.parseArray();
    if (c === '{') return this.parseInlineTable();
    if (this.src.startsWith('true', this.i) && !isBareKeyChar(this.peek(4))) {
      this.i += 4;
      return true;
    }
    if (this.src.startsWith('false', this.i) && !isBareKeyChar(this.peek(5))) {
      this.i += 5;
      return false;
    }
    if (isDigit(c) || c === '+' || c === '-' || /[a-z]/.test(c)) return this.parseNumberOrSpecial();
    return this.invalid('期望值');
  }

  private parseNumberOrSpecial(): number {
    const start = this.i;
    while (!this.eof() && !/[\s,\]\}#]/.test(this.peek())) this.next();
    const tok = this.src.slice(start, this.i);
    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(tok) || /^\d{1,2}:\d{2}/.test(tok)) {
      this.i = start;
      return this.unsupported('本工具暂不支持日期 / 时间类型');
    }
    if (/^(inf|nan|[+-]inf|[+-]nan)$/.test(tok)) {
      const negative = tok.startsWith('-');
      if (tok.endsWith('inf')) return negative ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
      return negative ? -Number.NaN : Number.NaN;
    }
    const cleaned = tok.replace(/_/g, '');
    if (/^0x[0-9A-Fa-f]+$/.test(cleaned) || /^0o[0-7]+$/.test(cleaned) || /^0b[01]+$/.test(cleaned)) {
      // 下划线只能夹在数字之间：不能连续、不能紧邻前缀字母
      if (/__/.test(tok) || /^0_/.test(tok) || /[xob]_/.test(tok)) this.invalid(`非法数字：${tok}`);
      return Number(cleaned);
    }
    if (/^[+-]?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(cleaned)) {
      if (/__/.test(tok) || /_(?=[eE.])/.test(tok) || /(?<=[eE.])_/.test(tok) || /^[+-]_/.test(tok)) this.invalid(`非法数字：${tok}`);
      return Number(cleaned);
    }
    return this.invalid(`无法解析的值：${tok}`);
  }

  private parseArray(): TomlValue[] {
    this.next();
    const out: TomlValue[] = [];
    for (;;) {
      this.skipWhitespaceAndComments();
      if (this.eof()) this.invalid('数组未闭合');
      if (this.peek() === ']') {
        this.next();
        return out;
      }
      out.push(this.parseValue());
      this.skipWhitespaceAndComments();
      if (this.peek() === ',') {
        this.next();
        continue;
      }
      if (this.peek() === ']') {
        this.next();
        return out;
      }
      this.invalid('数组元素后须为「,」或「]」');
    }
  }

  private parseInlineTable(): TomlTable {
    this.next();
    const table: TomlTable = {};
    this.inlineTables.add(table);
    this.skipWhitespaceAndComments();
    if (this.peek() === '}') {
      this.next();
      return table;
    }
    for (;;) {
      this.skipWhitespaceAndComments();
      const path = this.parseKeyPath();
      this.skipInlineSpace();
      this.expect('=');
      this.skipInlineSpace();
      const value = this.parseValue();
      this.assign(table, path, value);
      this.skipWhitespaceAndComments();
      if (this.peek() === ',') {
        this.next();
        continue;
      }
      if (this.peek() === '}') {
        this.next();
        return table;
      }
      this.invalid('行内表元素后须为「,」或「}」');
    }
  }

  // ---------- 表结构 ----------

  private parseKeyValue(table: TomlTable): void {
    const path = this.parseKeyPath();
    this.skipInlineSpace();
    this.expect('=');
    this.skipInlineSpace();
    const value = this.parseValue();
    this.assign(table, path, value);
  }

  private assign(table: TomlTable, path: string[], value: TomlValue): void {
    let node = table;
    for (let k = 0; k < path.length - 1; k += 1) {
      const key = path[k];
      let child = node[key];
      if (child === undefined) {
        child = {};
        node[key] = child;
        this.dottedTables.add(this.fullPath(path.slice(0, k + 1)));
      } else if (typeof child !== 'object' || Array.isArray(child) || this.inlineTables.has(child as TomlTable)) {
        this.invalid(`键「${key}」不是表，不能用点分键扩展`);
      }
      node = child as TomlTable;
    }
    const last = path[path.length - 1];
    if (last in node) this.invalid(`重复的键：${path.join('.')}`);
    node[last] = value;
  }

  private parseHeader(): TomlTable {
    const line = this.line;
    this.next();
    const arrayOfTables = this.peek() === '[';
    if (arrayOfTables) this.next();
    this.skipInlineSpace();
    const path = this.parseKeyPath();
    this.skipInlineSpace();
    this.expect(']');
    if (arrayOfTables) this.expect(']');
    this.skipInlineSpace();
    this.skipComment();
    if (!this.eof()) {
      if (this.peek() === '\r') this.next();
      if (this.peek() !== '\n') this.invalid('表头行尾有多余内容');
      this.next();
    }
    this.headers.push({ path, line: line - 1, arrayOfTables });
    return this.defineTable(path, arrayOfTables);
  }

  private defineTable(path: string[], arrayOfTables: boolean): TomlTable {
    let node = this.root;
    for (let k = 0; k < path.length - 1; k += 1) {
      const key = path[k];
      let child = node[key];
      if (child === undefined) {
        child = {};
        node[key] = child;
      } else if (Array.isArray(child)) {
        if (!this.arrayTables.has(this.fullPath(path.slice(0, k + 1)))) this.invalid(`「${key}」是静态数组，不能作为表路径`);
        child = child[child.length - 1];
      }
      if (typeof child !== 'object' || this.inlineTables.has(child as TomlTable)) this.invalid(`键「${key}」不是表`);
      node = child as TomlTable;
    }
    const last = path[path.length - 1];
    const full = this.fullPath(path);
    const existing = node[last];
    if (arrayOfTables) {
      if (existing === undefined) {
        const arr: TomlValue[] = [];
        node[last] = arr;
        this.arrayTables.add(full);
        const table: TomlTable = {};
        arr.push(table);
        return table;
      }
      if (!Array.isArray(existing) || !this.arrayTables.has(full)) this.invalid(`「${last}」已存在且不是表数组`);
      const table: TomlTable = {};
      existing.push(table);
      return table;
    }
    if (existing === undefined) {
      const table: TomlTable = {};
      node[last] = table;
      this.explicitTables.add(full);
      return table;
    }
    if (Array.isArray(existing) && this.arrayTables.has(full)) this.invalid(`表「${last}」已由表数组定义`);
    if (typeof existing !== 'object' || this.inlineTables.has(existing as TomlTable)) this.invalid(`键「${last}」已存在，不是表`);
    if (this.explicitTables.has(full)) this.invalid(`重复定义表：${path.join('.')}`);
    if (this.dottedTables.has(full)) this.invalid(`表「${path.join('.')}」已由点分键定义，不能再用表头扩展`);
    this.explicitTables.add(full);
    return existing as TomlTable;
  }

  private fullPath(path: string[]): string {
    return path.join('\u0000');
  }
}

/** 解析 TOML 子集；失败返回错误码与行列，供注册器判断「不写入」的原因 */
export const parseTomlSubset = (text: string): TomlParseResult => {
  try {
    const { value, headers } = new TomlParser(text).parse();
    return { ok: true, value, headers };
  } catch (e) {
    if (e instanceof TomlSyntaxError) {
      return { ok: false, code: e.kind === 'unsupported' ? 'MCP_CONFIG_UNSUPPORTED' : 'MCP_CONFIG_INVALID', message: e.message, line: e.at.line, column: e.at.column };
    }
    return { ok: false, code: 'MCP_CONFIG_INVALID', message: e instanceof Error ? e.message : String(e), line: 0, column: 0 };
  }
};

/** 沿表路径取值；不存在或中途不是表返回 undefined */
export const getTomlPath = (table: TomlTable, path: string[]): TomlValue | undefined => {
  let node: TomlValue | undefined = table;
  for (const key of path) {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) return undefined;
    node = (node as TomlTable)[key];
  }
  return node;
};

/** TOML 基本字符串转义（反斜杠、引号、控制字符） */
export const escapeTomlString = (s: string): string => {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return out;
};
