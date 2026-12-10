import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 入口装配守卫（Gate 2 W-12 / GR-03）：main/index.ts 是 Electron 入口，测试不起窗口，
// 它把各服务接到一起的那几行只有行为测试覆盖不到——删掉装配调用，全部行为测试仍然绿。
// 这里对入口源码做结构断言，装配缺失时立刻变红。
describe('main/index.ts 装配守卫', () => {
  const source = readFileSync(resolve(__dirname, '../src/main/index.ts'), 'utf8');
  const indexOf = (needle: string): number => {
    const at = source.indexOf(needle);
    expect(at, `入口源码缺少「${needle}」`).toBeGreaterThan(-1);
    return at;
  };

  it('活动总线 → ipc:event.activity 的广播装配存在，且先于 HubServer 与 CoreManager 的创建（EC-06 链路）', () => {
    const wiring = indexOf('connectActivityBroadcast(bus, broadcast)');
    expect(wiring).toBeLessThan(indexOf('new HubServer('));
    expect(wiring).toBeLessThan(indexOf('new CoreManager('));
    // 退出时退订
    indexOf('disconnectActivity()');
  });

  it('平台值不写 process.platform：app.info 与窗口关闭逻辑都经核心取（MW-03 / P-07）', () => {
    expect(source).not.toContain('process.platform');
    expect(source).toMatch(/platform:\s*platformName\(\)/);
    expect(source).toMatch(/platformName\(\)\s*!==\s*'darwin'/);
  });

  it('配置目录经核心解析，不在桌面端另算一份（W-09）', () => {
    expect(source).toContain('coreConfigDir()');
    expect(source).not.toContain('resolveConfigDir');
  });

  it('安全基线（EC-01）', () => {
    expect(source).toMatch(/contextIsolation:\s*true/);
    expect(source).toMatch(/nodeIntegration:\s*false/);
    expect(source).toMatch(/sandbox:\s*true/);
  });

  it('菜单栏：打包态移除 Electron 默认英文菜单，开发态菜单自动隐藏', () => {
    expect(source).toMatch(/if \(app\.isPackaged\)\s*\{\s*Menu\.setApplicationMenu\(null\);/);
    expect(source).toMatch(/autoHideMenuBar:\s*true/);
  });

  it('无线服务发现：二维码名称的主机名经 deps 注入；核心重建与退出前取消全部进行中的发现（I-15 / O-7）', () => {
    indexOf('new DiscoveryRegistry()');
    expect(source).toMatch(/hostname:\s*\(\)\s*=>\s*hostname\(\)/);
    // rebuildCore：先取消旧核心上的发现，再重建
    const rebuild = indexOf('rebuildCore:');
    const cancel = source.indexOf('discoveries.cancelAll()', rebuild);
    expect(cancel).toBeGreaterThan(rebuild);
    expect(cancel).toBeLessThan(source.indexOf('coreManager.rebuild(adbPath)', rebuild));
    const quit = indexOf("app.on('before-quit'");
    expect(source.indexOf('discoveries.cancelAll()', quit)).toBeGreaterThan(quit);
    expect(source.indexOf('hub.stop()', quit)).toBeGreaterThan(quit);
  });

  it('配对凭据不落日志（P-11）：二维码材料与配对码所在的 handler 不写任何日志', () => {
    const read = (rel: string): string => readFileSync(resolve(__dirname, '..', rel), 'utf8');
    expect(read('src/main/ipc/wireless.ts')).not.toMatch(/\blog\b|console\./);
    expect(read('src/main/ipc/devices.ts')).not.toMatch(/console\./);
    // 配对码只作为参数传给核心
    expect(read('src/main/ipc/devices.ts')).toMatch(/pair\.start\(\{ host, port, code \}\)/);
  });
});
