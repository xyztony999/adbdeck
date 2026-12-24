// gen-icons.mjs — 由 brand/brand.mjs（品牌 logo 唯一事实源）生成全部图标资产，零依赖：
//   brand/logo.svg                                      应用图标 SVG
//   brand/lockup.svg                                    横版组合标识（README 头部）
//   brand/logo-256.png / brand/logo-512.png             光栅图标（社媒卡片、商店等）
//   apps/desktop/build/icon.ico                         Windows 图标（16/20/24/32/40/48/64/256，electron-builder）
//   apps/desktop/build/icon.png                         512 光栅（electron-builder 其它目标的回退）
//   apps/desktop/resources/icon.png                     窗口图标（开发态与打包态同一路径，随 files 进 asar）
//   apps/desktop/src/renderer/public/logo.svg           渲染层 favicon
//   apps/desktop/src/renderer/src/assets/logo.svg       侧栏品牌区 / 设置页「关于」
// 用法：pnpm run icons
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tileSvg, lockupSvg, png, ico } from './brand.mjs';

const brandDir = dirname(fileURLToPath(import.meta.url));
const desktop = join(brandDir, '..', 'apps', 'desktop');

const outputs = [
  [join(brandDir, 'logo.svg'), tileSvg()],
  [join(brandDir, 'lockup.svg'), lockupSvg()],
  [join(brandDir, 'logo-256.png'), png(256)],
  [join(brandDir, 'logo-512.png'), png(512)],
  [join(desktop, 'build', 'icon.ico'), ico()],
  [join(desktop, 'build', 'icon.png'), png(512)],
  [join(desktop, 'resources', 'icon.png'), png(256)],
  [join(desktop, 'src', 'renderer', 'public', 'logo.svg'), tileSvg('adbdeck-favicon-g')],
  [join(desktop, 'src', 'renderer', 'src', 'assets', 'logo.svg'), tileSvg()],
];
for (const [file, data] of outputs) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(`${file}  (${Buffer.byteLength(data)}B)`);
}
