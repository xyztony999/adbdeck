// brand.mjs — adbdeck 品牌 logo 唯一事实源
// 64 网格几何；SVG 字符串与零依赖光栅化（PNG / ICO）共用同一组常量。
// 图形语言：深蓝底板上的白色机身手机 + 熄屏黑 + 安卓绿提示符 ❯_，右上角紫色角标 = MCP 代理接入。
// 生成入口：brand/gen-icons.mjs（改图形只改本文件，再跑 pnpm run icons）。
import { deflateSync } from 'node:zlib';

export const GRADIENT = ['#1c2840', '#0b111c']; // 90°：上 → 下
export const TILE_RADIUS = 14;
const SCREEN = '#05070c';
const WHITE = '#f4f6f8';
export const GREEN = '#3ddc84'; // Android green
export const VIOLET = '#b37feb'; // MCP 紫（与客户端 --adb-purple-soft 一致）

// 设备机身（居中于 32,32）
const FRAME = { w: 28, h: 42, r: 6.5, stroke: 3.8 };
// 提示符 ❯_
const CHEVRON = [
  [25, 26.5],
  [32, 33],
  [25, 39.5],
];
const STROKE = 4.6;
const UNDERSCORE = { x1: 35.2, x2: 40.2, y: 39.8 };
// MCP 角标：压在机身右上角，外圈用底板色与白描边分离
const BADGE = { cx: 47.2, cy: 10.2, r: 3.5, ring: 5.3 };
// ≤24px 光学修正：机身加粗放大、提示符放大加粗、去掉下划线与角标
const SMALL_FRAME = { w: 30, h: 44, r: 7, stroke: 5 };
const SMALL_CHEVRON = [
  [24.5, 25.5],
  [32, 32.5],
  [24.5, 39.5],
];
const SMALL_STROKE = 6.2;

const pts = (p) => p.map(([x, y]) => `${x},${y}`).join(' ');
const geo = (size) => (size <= 24
  ? { frame: SMALL_FRAME, chevron: SMALL_CHEVRON, stroke: SMALL_STROKE, underscore: false, badge: false }
  : { frame: FRAME, chevron: CHEVRON, stroke: STROKE, underscore: true, badge: size > 32 });

/** 底板 + 图形的 SVG 片段（不含 <svg> 外壳，供外层 <g transform> 摆放），gradientId 由调用方保证唯一 */
export function tileInner(gradientId) {
  const g = geo(64);
  const [x, y] = [32 - g.frame.w / 2, 32 - g.frame.h / 2];
  return [
    `<rect width="64" height="64" rx="${TILE_RADIUS}" fill="url(#${gradientId})"/>`,
    `<rect x="${x}" y="${y}" width="${g.frame.w}" height="${g.frame.h}" rx="${g.frame.r}" fill="${SCREEN}" stroke="${WHITE}" stroke-width="${g.frame.stroke}"/>`,
    `<circle cx="${BADGE.cx}" cy="${BADGE.cy}" r="${BADGE.ring}" fill="${GRADIENT[0]}"/>`,
    `<circle cx="${BADGE.cx}" cy="${BADGE.cy}" r="${BADGE.r}" fill="${VIOLET}"/>`,
    `<polyline points="${pts(g.chevron)}" fill="none" stroke="${GREEN}" stroke-width="${g.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<line x1="${UNDERSCORE.x1}" y1="${UNDERSCORE.y}" x2="${UNDERSCORE.x2}" y2="${UNDERSCORE.y}" stroke="${GREEN}" stroke-width="${g.stroke}" stroke-linecap="round"/>`,
  ].join('');
}

const defs = (gradientId) =>
  `<defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${GRADIENT[0]}"/><stop offset="1" stop-color="${GRADIENT[1]}"/></linearGradient></defs>`;

/** 应用图标：底板 + 图形 */
export function tileSvg(gradientId = 'adbdeck-g') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="adbdeck">${defs(gradientId)}${tileInner(gradientId)}</svg>\n`;
}

/** 横版组合标识：底板图标 + adbdeck 字样，用于 README 头部与社媒卡片 */
export function lockupSvg(gradientId = 'adbdeck-lockup-g') {
  const tile = `<g transform="translate(24 24)">${tileInner(gradientId)}</g>`;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 352 112" role="img" aria-label="adbdeck">',
    defs(gradientId),
    '<rect x="1" y="1" width="350" height="110" rx="24" fill="#0a0f19" stroke="#1f2b40" stroke-width="2"/>',
    tile,
    `<text x="108" y="73" font-family="'Segoe UI Variable Display','Segoe UI',system-ui,-apple-system,'Helvetica Neue',Arial,sans-serif" font-size="48" font-weight="700" letter-spacing="-0.5" fill="${WHITE}">adb<tspan fill="${GREEN}">deck</tspan></text>`,
    '</svg>\n',
  ].join('');
}

// ---------------- 光栅化（4×4 超采样，SDF 采样） ----------------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const G1 = hex(GRADIENT[0]);
const G2 = hex(GRADIENT[1]);
const C_SCREEN = hex(SCREEN);
const C_WHITE = hex(WHITE);
const C_GREEN = hex(GREEN);
const C_VIOLET = hex(VIOLET);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function sdRoundRect(x, y, w, h, r) {
  const qx = Math.abs(x - 32) - (w / 2 - r);
  const qy = Math.abs(y - 32) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function distToSeg(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}
function distToPolyline(x, y, path) {
  let d = Infinity;
  for (let i = 0; i < path.length - 1; i++) d = Math.min(d, distToSeg(x, y, path[i][0], path[i][1], path[i + 1][0], path[i + 1][1]));
  return d;
}

// 64 网格坐标上的单点颜色（RGBA，A ∈ 0..1）
function sample(x, y, g) {
  if (sdRoundRect(x, y, 64, 64, TILE_RADIUS) > 0) return [0, 0, 0, 0];
  const tile = lerp(G1, G2, y / 64);
  let c = [...tile, 1];
  const fd = sdRoundRect(x, y, g.frame.w, g.frame.h, g.frame.r);
  if (fd < -g.frame.stroke / 2) c = [...C_SCREEN, 1];
  if (Math.abs(fd) <= g.frame.stroke / 2) c = [...C_WHITE, 1];
  if (g.badge) {
    const bd = Math.hypot(x - BADGE.cx, y - BADGE.cy);
    if (bd <= BADGE.ring) c = [...tile, 1];
    if (bd <= BADGE.r) c = [...C_VIOLET, 1];
  }
  if (distToPolyline(x, y, g.chevron) <= g.stroke / 2) c = [...C_GREEN, 1];
  if (g.underscore && distToSeg(x, y, UNDERSCORE.x1, UNDERSCORE.y, UNDERSCORE.x2, UNDERSCORE.y) <= g.stroke / 2) c = [...C_GREEN, 1];
  return c;
}

/** 渲染 size×size RGBA 位图（按尺寸做光学修正） */
export function raster(size) {
  const SS = 4;
  const k = 64 / size;
  const g = geo(size);
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let gg = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [cr, cg, cb, ca] = sample((px + (sx + 0.5) / SS) * k, (py + (sy + 0.5) / SS) * k, g);
          r += cr * ca;
          gg += cg * ca;
          b += cb * ca;
          a += ca;
        }
      }
      const o = (py * size + px) * 4;
      out[o] = a ? Math.round(r / a) : 0;
      out[o + 1] = a ? Math.round(gg / a) : 0;
      out[o + 2] = a ? Math.round(b / a) : 0;
      out[o + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  return out;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** RGBA 位图编码为 PNG */
export function png(size, rgba = raster(size)) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 多尺寸 ICO（PNG 条目，Vista+ 通用） */
export function ico(sizes = [16, 20, 24, 32, 40, 48, 64, 256]) {
  const pngs = sizes.map((s) => png(s));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    header[e] = s >= 256 ? 0 : s;
    header[e + 1] = s >= 256 ? 0 : s;
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(pngs[i].length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += pngs[i].length;
  });
  return Buffer.concat([header, ...pngs]);
}
