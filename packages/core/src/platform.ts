// 平台抽象层（P-07 / MW-03）：win32 / posix 差异只出现在本文件。
// 桌面端与 MCP 层需要平台能力时调用这里导出的函数，不自行写 process.platform 分支。

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AdbSourceCode, PlatformCode } from './enums';
import { PLATFORM_CODES, isCodeOf } from './enums';

export function platformName(): PlatformCode {
  return isCodeOf(PLATFORM_CODES, process.platform) ? process.platform : 'linux';
}

export function isWindows(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32';
}

/** 可执行文件名：win32 为 adb.exe，posix 为 adb */
export function adbExecutableName(platform: NodeJS.Platform = process.platform): string {
  return isWindows(platform) ? 'adb.exe' : 'adb';
}

/** 文本输出归一：CRLF 与孤立 CR → LF（D-11；adb 在 Windows 下输出带 \r\n，进度行用裸 \r） */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/** 客户端配置目录（slots.config_dir_win / config_dir_posix） */
export function configDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  if (isWindows(platform)) {
    const appData = env.APPDATA;
    const base = appData && appData.length > 0 ? appData : path.join(home, 'AppData', 'Roaming');
    return path.join(base, 'adbdeck');
  }
  return path.join(home, '.config', 'adbdeck');
}

/** 通道发现文件 hub.json 的路径（桌面端写入，MCP 服务读取；仅用户可读） */
export function hubDiscoveryFile(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  return path.join(configDir(env, home, platform), 'hub.json');
}

/** 桌面客户端设置文件 settings.json 的路径（桌面端写入；MCP 服务启动时读取 adbPath） */
export function clientSettingsFile(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  return path.join(configDir(env, home, platform), 'settings.json');
}

/**
 * 读取桌面客户端设置里的 adbPath（PRD 4.1.1：已配置的 adbPath 优先于自动探测；桌面端与 MCP 服务口径一致）。
 * 文件不存在 / 不可解析 / 未配置 / 不是存在的常规文件 → null，调用方回退自动探测；
 * 任何异常都不抛出——MCP 服务的启动不依赖桌面端（P-02）。
 */
export function readClientAdbPath(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(clientSettingsFile(env, home, platform), 'utf8'));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const adbPath = (raw as { adbPath?: unknown }).adbPath;
  if (typeof adbPath !== 'string' || adbPath.length === 0) return null;
  return isAbsolutePath(adbPath) && isRegularFile(adbPath) ? adbPath : null;
}

export function isAbsolutePath(p: string): boolean {
  return path.isAbsolute(p);
}

/** Windows PATHEXT（含点，大写） */
function pathExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD';
  return raw
    .split(';')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 1 && s.startsWith('.'));
}

/**
 * 在 PATH 各目录中按名查找可执行文件（不 spawn）。win32 同时尝试 PATHEXT 扩展名。
 * 用途：探测 PATH 中的 adb；桌面端注册器定位 node.exe / node。
 */
export function findOnPath(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  isFile: (p: string) => boolean = isRegularFile,
): string | null {
  const raw = env.PATH ?? '';
  if (raw.length === 0) return null;
  const dirs = raw.split(path.delimiter).filter((d) => d.length > 0);
  const names = isWindows(platform) ? [name, ...pathExtensions(env).map((ext) => `${name}${ext.toLowerCase()}`)] : [name];
  for (const dir of dirs) {
    for (const candidate of names) {
      const full = path.resolve(dir, candidate);
      try {
        if (isFile(full)) return full;
      } catch {
        // 不可访问：跳过
      }
    }
  }
  return null;
}

export interface AdbCandidate {
  path: string;
  source: AdbSourceCode;
}

/**
 * adb 探测候选（PRD 4.1.1）：已配置 adbPath（manual）→ ANDROID_HOME / ANDROID_SDK_ROOT 下的 platform-tools（env）→ PATH（path）。
 * 只列出候选，不判断存在性；可执行名由本层决定。
 */
export function listAdbCandidates(
  adbPath: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): AdbCandidate[] {
  const out: AdbCandidate[] = [];
  if (adbPath && adbPath.trim().length > 0) {
    out.push({ path: adbPath.trim(), source: 'manual' });
  }
  const exe = adbExecutableName(platform);
  for (const key of ['ANDROID_HOME', 'ANDROID_SDK_ROOT'] as const) {
    const root = env[key];
    if (root && root.trim().length > 0) {
      out.push({ path: path.join(root.trim(), 'platform-tools', exe), source: 'env' });
    }
  }
  const raw = env.PATH ?? '';
  for (const dir of raw.split(path.delimiter)) {
    if (dir.length === 0) continue;
    out.push({ path: path.resolve(dir, exe), source: 'path' });
  }
  return out;
}

/** 文件是否存在且为普通文件 */
export function isRegularFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 目录是否存在且可写（用于 pull 的本地目标目录） */
export function isWritableDirectory(p: string): boolean {
  try {
    if (!fs.statSync(p).isDirectory()) return false;
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** 路径分隔符（供调用方拼接显示） */
export function pathDelimiter(): string {
  return path.delimiter;
}
