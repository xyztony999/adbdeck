import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(resolve(__dirname, '../', rel), 'utf8');

// 工程就绪冒烟测试 + 安全基线守卫（栈规则 EC-01）
describe('apps/desktop 脚手架', () => {
  it('主窗口启用安全基线（contextIsolation / 无 Node / sandbox）', () => {
    const main = read('src/main/index.ts');
    expect(main).toMatch(/contextIsolation:\s*true/);
    expect(main).toMatch(/nodeIntegration:\s*false/);
    expect(main).toMatch(/sandbox:\s*true/);
  });

  it('preload 只经 contextBridge 暴露能力', () => {
    const preload = read('src/preload/index.ts');
    expect(preload).toMatch(/contextBridge\.exposeInMainWorld\(/);
    expect(preload).toMatch(/ipcRenderer\.invoke\(/);
  });

  it('渲染层入口 HTML 挂载点存在', () => {
    expect(read('src/renderer/index.html')).toContain('id="app"');
  });
});
