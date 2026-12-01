// core.env.detect —— 环境检测（PRD 4.1.1 / 契约 §4.4.2）。
// 不可用不 reject，而以 ok=false + error 表达（ADB_ENV_NOT_FOUND / ADB_ENV_UNUSABLE / ADB_ENV_TIMEOUT）。

import { toCoreError } from './errors';
import { listAdbCandidates, isRegularFile } from './platform';
import { isRunnerError, type RunResult } from './runner';
import { spawnFailureToCore, type CoreContext } from './context';
import type { AdbEnv } from './types';

export interface DetectOptions {
  /** 覆盖实例的 adbPath；给出时只探测该路径（来源 manual） */
  adbPath?: string;
  timeoutMs?: number;
  /** 环境变量来源（测试注入；默认 process.env） */
  env?: NodeJS.ProcessEnv;
}

/** 从 `adb version` 输出解析版本行，如 `Android Debug Bridge version 1.0.41` */
export function parseAdbVersion(stdout: string): string | null {
  const match = /^Android Debug Bridge version .+$/m.exec(stdout);
  return match ? match[0].trim() : null;
}

/** 候选去重（同一路径保留靠前的来源） */
export function dedupeCandidates(candidates: { path: string; source: 'manual' | 'env' | 'path' }[]): { path: string; source: 'manual' | 'env' | 'path' }[] {
  const seen = new Set<string>();
  const out: { path: string; source: 'manual' | 'env' | 'path' }[] = [];
  for (const c of candidates) {
    const key = process.platform === 'win32' ? c.path.toLowerCase() : c.path;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

export async function detectAdb(ctx: CoreContext, options: DetectOptions = {}): Promise<AdbEnv> {
  const override = options.adbPath ?? ctx.adbPathOverride;
  const env = options.env ?? process.env;
  const all = listAdbCandidates(override, env, process.platform);
  // 实例级覆盖优先于自动探测（W-01 裁决口径：用户指定路径优先）：给出覆盖时只看 manual 候选
  const scoped = override && override.trim().length > 0 ? all.filter((c) => c.source === 'manual') : all;
  const candidates = dedupeCandidates(scoped);
  // 自动候选只对存在的文件执行 adb version；手动覆盖不做存在性预判，交给执行器给出明确错误
  const toProbe = candidates.filter((c) => c.source === 'manual' || isRegularFile(c.path));
  const timeoutMs = options.timeoutMs ?? ctx.timeouts.adbVersion;

  if (toProbe.length === 0) {
    return {
      ok: false,
      path: null,
      version: null,
      source: null,
      error: { code: 'ADB_ENV_NOT_FOUND', message: '未找到 adb：已配置路径、环境变量目录、PATH 中均无 adb' },
    };
  }

  let firstError: NonNullable<AdbEnv['error']> | null = null;
  for (const candidate of toProbe) {
    let result: RunResult;
    try {
      result = await ctx.runner.run(candidate.path, ['version'], { timeoutMs });
    } catch (err) {
      if (isRunnerError(err)) {
        const core = spawnFailureToCore(err);
        firstError ??= { code: core.code, message: `${core.message}（${candidate.path}）` };
        continue;
      }
      throw toCoreError(err);
    }
    if (result.timedOut) {
      firstError ??= { code: 'ADB_ENV_TIMEOUT', message: `adb version 超过 ${timeoutMs} ms 未响应（${candidate.path}）` };
      continue;
    }
    if (result.exitCode !== 0) {
      firstError ??= {
        code: 'ADB_ENV_UNUSABLE',
        message: `adb version 退出码 ${result.exitCode}（${candidate.path}）${result.stderr.trim() ? `: ${result.stderr.trim()}` : ''}`,
      };
      continue;
    }
    const version = parseAdbVersion(result.stdout);
    if (!version) {
      firstError ??= { code: 'ADB_ENV_UNUSABLE', message: `无法从 adb version 输出解析版本（${candidate.path}）` };
      continue;
    }
    return { ok: true, path: candidate.path, version, source: candidate.source, error: null };
  }

  const first = toProbe[0];
  return {
    ok: false,
    path: first.path,
    version: null,
    source: first.source,
    error: firstError,
  };
}
