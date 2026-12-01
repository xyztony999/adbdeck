import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORE_NAME } from '../src';

// 工程就绪冒烟测试：包可导入、零运行时依赖纪律成立。
describe('@adbdeck/core 脚手架', () => {
  it('入口可导入且包名一致', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as {
      name: string;
      dependencies?: Record<string, string>;
    };
    expect(CORE_NAME).toBe(pkg.name);
  });

  it('运行时零依赖', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).toHaveLength(0);
  });
});
