import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adbExecutableName,
  configDir,
  findOnPath,
  hubDiscoveryFile,
  isAbsolutePath,
  isRegularFile,
  isWritableDirectory,
  listAdbCandidates,
  normalizeNewlines,
} from '../src';

// P-07 / MW-03：平台差异只在核心平台抽象层。本测试注入 env / home / platform，不改 process 全局。
describe('platform：文本与路径', () => {
  it('换行归一：CRLF 与孤立 CR 均变为 LF', () => {
    expect(normalizeNewlines('a\r\nb\rc\nd\r\n')).toBe('a\nb\nc\nd\n');
  });

  it('可执行名：win32 → adb.exe，posix → adb', () => {
    expect(adbExecutableName('win32')).toBe('adb.exe');
    expect(adbExecutableName('linux')).toBe('adb');
    expect(adbExecutableName('darwin')).toBe('adb');
  });

  it('配置目录：win32 → %APPDATA%/adbdeck；posix → ~/.config/adbdeck（slots.config_dir_*）', () => {
    expect(configDir({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'C:\\Users\\u', 'win32')).toBe(
      join('C:\\Users\\u\\AppData\\Roaming', 'adbdeck'),
    );
    expect(configDir({}, '/home/u', 'linux')).toBe(join('/home/u', '.config', 'adbdeck'));
    // APPDATA 缺失时回退到用户目录
    expect(configDir({}, 'C:\\Users\\u', 'win32')).toBe(join('C:\\Users\\u', 'AppData', 'Roaming', 'adbdeck'));
    expect(hubDiscoveryFile({}, '/home/u', 'darwin')).toBe(join('/home/u', '.config', 'adbdeck', 'hub.json'));
  });

  it('绝对路径判定走 path 模块', () => {
    expect(isAbsolutePath('/sdcard')).toBe(true);
    expect(isAbsolutePath('relative/x')).toBe(false);
  });
});

describe('platform：adb 探测候选（PRD 4.1.1 顺序）', () => {
  it('顺序：manual → env（ANDROID_HOME、ANDROID_SDK_ROOT）→ PATH', () => {
    const candidates = listAdbCandidates('/custom/adb.exe', { ANDROID_HOME: '/ah', ANDROID_SDK_ROOT: '/asr', PATH: '/p1;/p2' }, 'win32');
    expect(candidates.map((c) => c.source)).toEqual(['manual', 'env', 'env', 'path', 'path']);
    expect(candidates[0]!.path).toBe('/custom/adb.exe');
    expect(candidates[1]!.path).toBe(join('/ah', 'platform-tools', 'adb.exe'));
    expect(candidates[4]!.path.endsWith(join('p2', 'adb.exe'))).toBe(true);
  });

  it('无 adbPath 且环境变量缺失时只有 PATH 候选；posix 使用 adb', () => {
    const candidates = listAdbCandidates(undefined, { PATH: '/usr/bin' }, 'linux');
    expect(candidates).toEqual([{ path: resolve('/usr/bin', 'adb'), source: 'path' }]);
    expect(listAdbCandidates('  ', {}, 'linux')).toEqual([]);
  });
});

describe('platform：PATH 查找（不 spawn）', () => {
  it('win32：按目录顺序命中首个存在的文件，并尝试 PATHEXT（扩展名小写以匹配磁盘文件名）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-path-'));
    const hit = join(dir, 'node.exe');
    const isFile = (p: string): boolean => p === hit;
    expect(findOnPath('node', { PATH: `${join(dir, 'other')}${path.delimiter}${dir}`, PATHEXT: '.COM;.EXE' }, 'win32', isFile)).toBe(hit);
    expect(findOnPath('missing', { PATH: dir, PATHEXT: '.COM;.EXE' }, 'win32', isFile)).toBeNull();
  });

  it('posix：只按原名查找；PATH 为空返回 null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-path-'));
    const hit = join(dir, 'adb');
    const isFile = (p: string): boolean => p === hit;
    expect(findOnPath('adb', { PATH: `${join(dir, 'a')}${path.delimiter}${dir}` }, 'linux', isFile)).toBe(hit);
    expect(findOnPath('adb', { PATH: '' }, 'linux', isFile)).toBeNull();
  });

  it('真实文件系统：临时目录中创建的文件可被定位，目录不算', () => {
    const dir = mkdtempSync(join(tmpdir(), 'adbdeck-path-'));
    writeFileSync(join(dir, 'adbdeck-fake-tool'), '');
    expect(isRegularFile(join(dir, 'adbdeck-fake-tool'))).toBe(true);
    expect(isRegularFile(dir)).toBe(false);
    expect(isRegularFile(join(dir, 'nope'))).toBe(false);
    expect(isWritableDirectory(dir)).toBe(true);
    expect(isWritableDirectory(join(dir, 'nope'))).toBe(false);
    expect(findOnPath('adbdeck-fake-tool', { PATH: dir }, 'linux', undefined)).toBe(join(dir, 'adbdeck-fake-tool'));
  });
});
