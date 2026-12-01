import { describe, expect, it } from 'vitest';
import { escapeTomlString, parseTomlSubset } from '../src/main/services/toml-subset';

const rich = [
  '# Codex 配置',
  'model = "gpt-5"', // 行尾注释
  "literal = 'C:\\Users\\dev'",
  'escaped = "line\\n\\"quoted\\" \\u00e9"',
  'multiline = """',
  'first',
  'line \\',
  '   continued"""',
  "ml_literal = '''",
  "raw 'text' here",
  "'''",
  'count = 1_000',
  'hex = 0xDEAD_beef',
  'oct = 0o755',
  'bin = 0b1010',
  'negative = -17',
  'pi = 3.14159',
  'exp = 1e6',
  'pos_inf = +inf',
  'neg_nan = -nan',
  'enabled = true',
  'disabled = false',
  'list = [',
  '  1,',
  '  "two", # comment',
  '  [3, 4],',
  ']',
  'inline = { name = "x", nested = { a = 1 } }',
  'dotted.key.path = "v"',
  '',
  '[server]',
  'host = "127.0.0.1"',
  'port = 8080',
  '',
  '[server.tls."quoted key"]',
  'cert = """',
  'PEM',
  '"""',
  '',
  '[[jobs]]',
  'name = "a"',
  '',
  '[[jobs]]',
  'name = "b"',
  '',
  '[mcp_servers]',
  'other = { command = "node" }',
  '',
  '[mcp_servers.adbdeck-mcp]',
  'command = "node"',
  'args = ["a.js"]',
  '',
  '[mcp_servers.adbdeck-mcp.env]',
  'TOKEN = "x"',
  '',
  '[after]',
  'k = 1',
].join('\n');

describe('TOML 子集解析器 · 支持的语法', () => {
  it('解析完整样例：标量 / 字符串 / 数组 / 行内表 / 点分键 / 表头 / 表数组', () => {
    const r = parseTomlSubset(rich);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const v = r.value as Record<string, unknown>;
    expect(v.model).toBe('gpt-5');
    expect(v.literal).toBe('C:\\Users\\dev');
    expect(v.escaped).toBe('line\n"quoted" é');
    expect(v.multiline).toBe('first\nline continued');
    expect(v.ml_literal).toBe("raw 'text' here\n");
    expect(v.count).toBe(1000);
    expect(v.hex).toBe(0xdeadbeef);
    expect(v.oct).toBe(0o755);
    expect(v.bin).toBe(10);
    expect(v.negative).toBe(-17);
    expect(v.pi).toBe(3.14159);
    expect(v.exp).toBe(1e6);
    expect(v.pos_inf).toBe(Number.POSITIVE_INFINITY);
    expect(Number.isNaN(v.neg_nan as number)).toBe(true);
    expect(v.enabled).toBe(true);
    expect(v.disabled).toBe(false);
    expect(v.list).toEqual([1, 'two', [3, 4]]);
    expect(v.inline).toEqual({ name: 'x', nested: { a: 1 } });
    expect((v.dotted as Record<string, unknown>).key).toEqual({ path: 'v' });
    expect(v.server).toEqual({ host: '127.0.0.1', port: 8080, tls: { 'quoted key': { cert: 'PEM\n' } } });
    expect(v.jobs).toEqual([{ name: 'a' }, { name: 'b' }]);
    expect(v.mcp_servers).toEqual({
      other: { command: 'node' },
      'adbdeck-mcp': { command: 'node', args: ['a.js'], env: { TOKEN: 'x' } },
    });
    expect(v.after).toEqual({ k: 1 });
  });

  it('记录每个表头的路径与 0 起始行号', () => {
    const r = parseTomlSubset(rich);
    if (!r.ok) throw new Error(r.message);
    const lines = rich.split('\n');
    const header = r.headers.find((h) => h.path.join('.') === 'mcp_servers.adbdeck-mcp');
    expect(header?.line).toBe(lines.indexOf('[mcp_servers.adbdeck-mcp]'));
    expect(header?.arrayOfTables).toBe(false);
    const job = r.headers.find((h) => h.path.join('.') === 'jobs');
    expect(job?.arrayOfTables).toBe(true);
    expect(r.headers.find((h) => h.path.length === 3)?.path).toEqual(['server', 'tls', 'quoted key']);
  });

  it('空文件 / 只有注释 → 空表', () => {
    expect(parseTomlSubset('')).toMatchObject({ ok: true, value: {} });
    expect(parseTomlSubset('# nothing\n')).toMatchObject({ ok: true, value: {} });
    const crlf = parseTomlSubset('\r\n# crlf\r\n');
    expect(crlf.ok && crlf.headers).toHaveLength(0);
  });

  it('基本字符串转义：反斜杠 / 引号 / 控制字符', () => {
    expect(escapeTomlString('C:\\Program Files\\node.exe')).toBe('C:\\\\Program Files\\\\node.exe');
    expect(escapeTomlString('say "hi"')).toBe('say \\"hi\\"');
    expect(escapeTomlString('a\u0007b')).toBe('a\\u0007b');
  });
});

describe('TOML 子集解析器 · 拒绝的输入（MCP_CONFIG_INVALID）', () => {
  const invalid = [
    'a = 1\na = 2',
    '[t]\n[t]',
    'a.b = 1\n[a]',
    'x = "unterminated',
    "x = 'unterminated\n",
    'x = """unterminated',
    'x = "bad \\q escape"',
    'x = [1, 2',
    'x = { a = 1',
    'x = { a = 1, }',
    '= 1',
    'x =',
    'x = 1 2',
    'x = 007',
    'x = 1__0',
    'x = tru',
    '[t] extra',
    '[[a]]\n[a]',
    '[a]\n[[a]]',
    'x = "ctrl \u0001 char"',
  ];
  for (const [i, text] of invalid.entries()) {
    it(`#${i} ${JSON.stringify(text)}`, () => {
      const r = parseTomlSubset(text);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe('MCP_CONFIG_INVALID');
        expect(r.line).toBeGreaterThanOrEqual(1);
        expect(r.message.length).toBeGreaterThan(0);
      }
    });
  }

  it('行内表不能再被扩展 / 静态数组不能作为表路径 / 表数组不能再以表头定义', () => {
    expect(parseTomlSubset('a = { b = 1 }\na.c = 2').ok).toBe(false);
    expect(parseTomlSubset('a = [1]\na.b = 2').ok).toBe(false);
    expect(parseTomlSubset('a = [1]\n[a.b]').ok).toBe(false);
    expect(parseTomlSubset('[[a]]\n[a.b]\n[a]').ok).toBe(false);
    expect(parseTomlSubset('[[a]]\n[a.b]\n[[a]]\n[a.b]').ok).toBe(true);
  });
});

describe('TOML 子集解析器 · 不支持的类型（MCP_CONFIG_UNSUPPORTED）', () => {
  for (const text of ['d = 1979-05-27', 't = 07:32:00', 'dt = 1979-05-27T07:32:00Z', 'lt = 1979-05-27T07:32:00']) {
    it(text, () => {
      const r = parseTomlSubset(text);
      expect(r).toMatchObject({ ok: false, code: 'MCP_CONFIG_UNSUPPORTED' });
    });
  }
});
