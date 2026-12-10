// core.apps.* —— 应用列表 / 显示名 / 安装 / 卸载 / 启动 / 停止（PRD 4.2.4–4.2.6，契约 §4.4.2）。

import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  APK_MANIFEST_ENTRY,
  APK_RESOURCES_ENTRY,
  parseManifestLabel,
  resolveResourceString,
  zipEntryContent,
  zipEntryDataStart,
} from './apk';
import { readZipCentralDirectoryFromTail, type ZipTailInfo } from './apk';
import { LIMITS } from './constants';
import { CoreError, argError } from './errors';
import { isCodeOf, APP_SCOPE_CODES } from './enums';
import type { AppActionCode, AppScopeCode } from './enums';
import { createActivityEvent } from './events';
import { assertNonEmptyString, isoNow, runAdb, type CoreContext } from './context';
import type { AppInfo, AppLabel, AppListResult, AppOpResult } from './types';

// ---------------------------------------------------------------------------
// 解析器
// ---------------------------------------------------------------------------

/** `pm list packages` 输出 → 包名列表（跳过无法解析的行） */
export function parsePackageList(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('package:')) {
      const name = line.slice('package:'.length).trim().split(/\s+/)[0];
      if (name) out.push(name);
    }
  }
  return out;
}

export interface AppDetailInfo {
  versionName: string | null;
  versionCode: number | null;
  enabled: boolean;
}

/** `dumpsys package <pkg>` 片段：versionName / versionCode / enabled */
export function parseDumpsysPackage(text: string): AppDetailInfo {
  const versionName = /^\s*versionName=(.*)$/m.exec(text)?.[1].trim() ?? null;
  const codeText = /^\s*versionCode=(\d+)/m.exec(text)?.[1] ?? null;
  const versionCode = codeText ? Number(codeText) : null;
  const enabledText = /^\s*enabled=(\d+)/m.exec(text)?.[1] ?? null;
  // 0=DEFAULT 1=ENABLED 4=DISABLED_UNTIL_USED → 启用；2=DISABLED 3=DISABLED_USER → 禁用；缺失 → 启用
  const enabled = enabledText === null ? true : enabledText !== '2' && enabledText !== '3';
  return { versionName: versionName && versionName.length > 0 ? versionName : null, versionCode, enabled };
}

export type InstallOutcome = { ok: true } | { ok: false; reason: string };

/** install / uninstall 输出：`Success` 或 `Failure [REASON]` */
export function parseInstallOutcome(text: string): InstallOutcome {
  const failure = /Failure \[([^\]]+)\]/.exec(text);
  if (failure) return { ok: false, reason: failure[1] };
  if (/\bSuccess\b/.test(text)) return { ok: true };
  return { ok: false, reason: 'UNKNOWN' };
}

/** `cmd package resolve-activity --brief <pkg>`：取最后一行非空输出；无入口 / 失败返回 null */
export function parseResolveActivity(text: string): string | null {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const last = lines[lines.length - 1] ?? null;
  if (!last) return null;
  if (/no activity found|not found|unable to resolve|does not exist/i.test(last)) return null;
  if (!/^[A-Za-z0-9_.]+\/[A-Za-z0-9_.$]+$/.test(last)) return null;
  return last;
}

/** 组件名归一：`.Act` / `Act` → `pkg/.Act` / `pkg/Act`；`pkg/activity` 原样；含空白等非法字符返回 null */
export function expandComponent(pkg: string, component: string): string | null {
  const c = component.trim();
  if (c.length === 0) return null;
  if (!/^[A-Za-z0-9_.$]+(?:\/[A-Za-z0-9_.$]+)?$/.test(c)) return null;
  if (c.includes('/')) return c;
  return `${pkg}/${c}`;
}

export type StartOutcome = { ok: true } | { ok: false; code: 'APP_START_NOT_FOUND' | 'APP_START_FAILED' };

/** `am start` 输出分类：Error / Exception 行视为失败 */
export function classifyStartOutput(text: string, exitCode: number | null): StartOutcome {
  const hasError = exitCode !== null && exitCode !== 0 ? true : /^Error\b|\bException\b/m.test(text);
  if (!hasError) return { ok: true };
  if (/does not exist|Error type 3|not found|not exist/i.test(text)) return { ok: false, code: 'APP_START_NOT_FOUND' };
  return { ok: false, code: 'APP_START_FAILED' };
}

/** 并发上限内执行映射 */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// 能力
// ---------------------------------------------------------------------------

function bareInfo(pkg: string, system: boolean): AppInfo {
  return { package: pkg, name: pkg, versionName: null, versionCode: null, system, enabled: true };
}

export function createApps(ctx: CoreContext) {
  const emit = (action: AppActionCode, serial: string, pkg: string, ok: boolean, message: string | null): void => {
    ctx.events.emit(createActivityEvent('app', ctx.source, isoNow(ctx), serial, { action, serial, package: pkg, ok, message }));
  };

  // core.apps.label 的进程内去重（契约实现要点①）：同包并发请求复用进行中的 Promise，只拉取与解析一次。
  // 显示名随 APK 变化，缓存不在核心（要点④）——请求结束后即移除，只挡住真正并发的重复拉取。
  const labelInflight = new Map<string, Promise<AppLabel>>();

  async function list(params: { serial: string; scope?: AppScopeCode; keyword?: string }): Promise<AppListResult> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const scope = params.scope ?? 'third_party';
    if (!isCodeOf(APP_SCOPE_CODES, scope)) throw argError('scope', 'scope 须为 third_party 或 all');
    const keyword = params.keyword?.trim() ?? '';
    await ctx.assertDeviceReady(serial);
    // 整体 20 s 上限按真实时间计
    const deadline = Date.now() + ctx.timeouts.appList;
    const baseArgs = ['-s', serial, 'shell', 'pm', 'list', 'packages', ...(scope === 'third_party' ? ['-3'] : [])];
    const [listRun, sysRun] = await Promise.all([
      runAdb(ctx, baseArgs, { timeoutMs: ctx.timeouts.appList, timeoutCode: 'APP_LIST_TIMEOUT', what: '应用列表' }),
      runAdb(ctx, ['-s', serial, 'shell', 'pm', 'list', 'packages', '-s'], {
        timeoutMs: ctx.timeouts.appList,
        timeoutCode: 'APP_LIST_TIMEOUT',
        what: '系统应用列表',
      }),
    ]);
    if (listRun.exitCode !== 0) {
      throw new CoreError('SYS_INTERNAL_ERROR', `pm list packages 退出码 ${listRun.exitCode}：${listRun.stderr.trim()}`, {
        exitCode: listRun.exitCode,
        raw: listRun.stderr.trim().slice(0, 2000),
      });
    }
    const systemSet = new Set(sysRun.exitCode === 0 ? parsePackageList(sysRun.stdout) : []);
    let packages = parsePackageList(listRun.stdout);
    if (keyword) packages = packages.filter((p) => p.includes(keyword));
    packages.sort();

    let partial = false;
    const infos = await mapWithConcurrency(packages, LIMITS.appDetailConcurrency, async (pkg): Promise<AppInfo> => {
      const system = systemSet.has(pkg);
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        partial = true;
        return bareInfo(pkg, system);
      }
      let info: AppDetailInfo;
      try {
        const r = await runAdb(ctx, ['-s', serial, 'shell', 'dumpsys', 'package', pkg], {
          timeoutMs: Math.min(remaining, ctx.timeouts.appList),
          timeoutCode: 'APP_LIST_TIMEOUT',
          what: 'dumpsys package',
        });
        info = r.exitCode === 0 ? parseDumpsysPackage(r.stdout) : { versionName: null, versionCode: null, enabled: true };
      } catch (err) {
        if (err instanceof CoreError && err.code === 'APP_LIST_TIMEOUT') {
          partial = true;
          return bareInfo(pkg, system);
        }
        throw err;
      }
      if (info.versionCode === null && info.versionName === null) partial = true;
      return { package: pkg, name: pkg, ...info, system };
    });
    return { items: infos, partial };
  }

  /** 按需解析单个应用的显示名（契约 §4.4.2 core.apps.label，#15a：桌面端专用，无对应 MCP 工具）；不产生活动事件 */
  async function label(params: { serial: string; pkg: string }): Promise<AppLabel> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const pkg = assertNonEmptyString(params.pkg, 'pkg');
    await ctx.assertDeviceReady(serial);
    const key = `${serial}\u0000${pkg}`;
    const inflight = labelInflight.get(key);
    if (inflight) return inflight;
    const task = resolveLabel(serial, pkg).finally(() => {
      labelInflight.delete(key);
    });
    labelInflight.set(key, task);
    return task;
  }

  /** 单次解析：`pm path` 取 base.apk → pull 到系统临时目录（用完即删）→ 纯 JS 解析链（D-14 / D0 R-N5） */
  async function resolveLabel(serial: string, pkg: string): Promise<AppLabel> {
    const deadline = ctx.now() + ctx.timeouts.appLabel;
    const remainingMs = (): number => deadline - ctx.now();
    const fail = (
      code: 'APP_LABEL_NOT_FOUND' | 'APP_LABEL_FAILED' | 'APP_LABEL_PARSE_FAILED' | 'APP_LABEL_TIMEOUT' | 'SYS_INTERNAL_ERROR',
      message: string,
      details?: Record<string, unknown>,
    ): never => {
      throw new CoreError(code, message, { serial, pkg, ...details });
    };

    // 1) pm path：split APK 只取以 /base.apk 结尾的行（契约 APP_LABEL_NOT_FOUND 触发条件）
    const pathRun = await runAdb(ctx, ['-s', serial, 'shell', 'pm', 'path', pkg], {
      timeoutMs: Math.max(1, remainingMs()),
      timeoutCode: 'APP_LABEL_TIMEOUT',
      what: '查询应用 APK 路径',
    });
    const baseApk = pathRun.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('package:'))
      .map((line) => line.slice('package:'.length).trim())
      .find((line) => line.endsWith('/base.apk'));
    if (!baseApk) {
      // 找不到 base.apk 时区分两种情形：命令非零退出是设备侧失败（设备通用错误，与 core.apps.list
      // 对 pm 命令失败归 SYS_INTERNAL_ERROR 一致）；干净的空输出才是「应用不存在或没有可拉取的 APK」
      if (pathRun.exitCode !== 0) {
        return fail('SYS_INTERNAL_ERROR', `查询 ${pkg} 的 APK 路径失败（退出码 ${pathRun.exitCode}）：${pathRun.stderr.trim().slice(0, 500)}`, {
          exitCode: pathRun.exitCode,
          raw: `${pathRun.stdout}\n${pathRun.stderr}`.trim().slice(0, 2000),
        });
      }
      return fail('APP_LABEL_NOT_FOUND', `应用 ${pkg} 不存在或没有可拉取的 APK（split APK 只取 base.apk）`, {
        exitCode: pathRun.exitCode,
        raw: `${pathRun.stdout}\n${pathRun.stderr}`.trim().slice(0, 2000),
      });
    }

    // 2) 区间读（契约要点①，ADR-019）：exec-out 的 tail | head 只取 EOCD / 中央目录尾块与 manifest / arsc 两个条目，
    //    不拉整包——145 MB 的应用只需 ~3 MB 字节（真机实测 7.5 s），无线连接下也落在 30 s 预算内。
    //    结构不合 / 解析不出显示名都归 PARSE_FAILED，不猜值（要点③）；无临时文件（要点①不再落盘）。
    const rangeRead = async (cmd: string, what: string, sizeBytes: number): Promise<Uint8Array> => {
      if (remainingMs() <= 0) {
        return fail('APP_LABEL_TIMEOUT', `显示名解析超过 ${ctx.timeouts.appLabel} ms 未完成（${what} 前预算耗尽）`);
      }
      if (sizeBytes > LIMITS.appLabelRangeBytes) {
        return fail('APP_LABEL_PARSE_FAILED', `${what} 超过区间读上限（${sizeBytes} > ${LIMITS.appLabelRangeBytes} 字节）`, {
          sizeBytes,
          limitBytes: LIMITS.appLabelRangeBytes,
        });
      }
      const run = await runAdb(ctx, ['-s', serial, 'exec-out', cmd], {
        timeoutMs: Math.max(1, remainingMs()),
        timeoutCode: 'APP_LABEL_TIMEOUT',
        what,
        binary: true,
        maxOutputBytes: LIMITS.appLabelRangeBytes,
      });
      if (run.exitCode !== 0) {
        return fail('APP_LABEL_FAILED', `读取 ${what} 失败（退出码 ${run.exitCode}）：${run.stderr.trim().slice(0, 500)}`, {
          exitCode: run.exitCode,
          raw: `${run.stdout}\n${run.stderr}`.trim().slice(0, 2000),
        });
      }
      return run.stdoutBytes ?? new TextEncoder().encode(run.stdout);
    };
    // 纯解析步骤的统一出口：ApkParseError 等解析异常 → PARSE_FAILED（不猜值），CoreError 原样上抛
    const parsePart = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (err) {
        if (err instanceof CoreError) throw err;
        return fail('APP_LABEL_PARSE_FAILED', `APK 解析不出显示名：${err instanceof Error ? err.message : String(err)}`, {
          cause: err instanceof Error ? err.message : String(err),
        });
      }
    };
    const parseTail = (bytes: Uint8Array): ZipTailInfo => parsePart(() => readZipCentralDirectoryFromTail(bytes));

    // ① 尾块（自适应：首块装不下中央目录时按 cdSize 重读一次，上限 appLabelRangeBytes）
    let cd = parseTail(await rangeRead(`tail -c ${LIMITS.appLabelRangeTailBytes} '${baseApk}'`, 'APK 尾块（中央目录）', LIMITS.appLabelRangeTailBytes));
    if (cd.entries.length === 0) {
      const tailSize = Math.min(cd.cdSize + 65536, LIMITS.appLabelRangeBytes);
      cd = parseTail(await rangeRead(`tail -c ${tailSize} '${baseApk}'`, 'APK 尾块（中央目录，自适应重读）', tailSize));
    }
    const manifestEntry = cd.entries.find((e) => e.name === APK_MANIFEST_ENTRY);
    const arscEntry = cd.entries.find((e) => e.name === APK_RESOURCES_ENTRY);
    if (!manifestEntry || !arscEntry) {
      return fail('APP_LABEL_PARSE_FAILED', `APK ${baseApk} 缺少 ${!manifestEntry ? APK_MANIFEST_ENTRY : APK_RESOURCES_ENTRY}`);
    }

    // ② AndroidManifest.xml：本地头（拿数据区起点）→ 数据 → 解析 label
    const manifestHeader = await rangeRead(
      `tail -c +${manifestEntry.localOffset + 1} '${baseApk}' | head -c 30`,
      'AndroidManifest.xml 本地头',
      30,
    );
    const manifestDataStart = parsePart(() => zipEntryDataStart(manifestHeader));
    const manifestBytes = await rangeRead(
      `tail -c +${manifestEntry.localOffset + manifestDataStart + 1} '${baseApk}' | head -c ${manifestEntry.csize}`,
      'AndroidManifest.xml',
      manifestEntry.csize,
    );
    // ③ label：字面量直接返回；资源引用再读 resources.arsc（默认配置优先，无默认取任意）
    const label = parsePart(() => parseManifestLabel(zipEntryContent(manifestEntry, manifestBytes)));
    if (label === null) return fail('APP_LABEL_PARSE_FAILED', `APK ${baseApk} 内没有可解析的应用显示名`);
    if (label.kind === 'literal') return { package: pkg, name: label.value };
    const arscHeader = await rangeRead(`tail -c +${arscEntry.localOffset + 1} '${baseApk}' | head -c 30`, 'resources.arsc 本地头', 30);
    const arscDataStart = parsePart(() => zipEntryDataStart(arscHeader));
    const arscBytes = await rangeRead(
      `tail -c +${arscEntry.localOffset + arscDataStart + 1} '${baseApk}' | head -c ${arscEntry.csize}`,
      'resources.arsc',
      arscEntry.csize,
    );
    const name = parsePart(() => resolveResourceString(zipEntryContent(arscEntry, arscBytes), label.resId));
    if (!name) return fail('APP_LABEL_PARSE_FAILED', `APK ${baseApk} 内没有可解析的应用显示名`);
    return { package: pkg, name };
  }

  /** 本地 APK 校验：绝对路径、存在、可读、.apk */
  function validateApk(apk: string): string {
    if (typeof apk !== 'string' || apk.trim().length === 0 || !path.isAbsolute(apk)) {
      throw new CoreError('APP_INSTALL_LOCAL_NOT_FOUND', 'apk 须为本机 APK 的绝对路径', { field: 'apk', apk: String(apk) });
    }
    const p = apk.trim();
    let stat: fs.Stats;
    try {
      stat = fs.statSync(p);
    } catch {
      throw new CoreError('APP_INSTALL_LOCAL_NOT_FOUND', `本地 APK 不存在：${p}`, { apk: p });
    }
    if (!stat.isFile()) {
      throw new CoreError('APP_INSTALL_LOCAL_NOT_FOUND', `本地路径不是文件：${p}`, { apk: p });
    }
    if (path.extname(p).toLowerCase() !== '.apk') {
      throw new CoreError('APP_INSTALL_LOCAL_NOT_FOUND', `本地文件不是 .apk：${p}`, { apk: p });
    }
    try {
      fs.accessSync(p, fs.constants.R_OK);
    } catch {
      throw new CoreError('APP_INSTALL_LOCAL_NOT_FOUND', `本地 APK 不可读：${p}`, { apk: p });
    }
    return p;
  }

  async function install(params: { serial: string; apk: string; replace?: boolean }): Promise<AppOpResult> {
    const apk = validateApk(params.apk);
    const serial = assertNonEmptyString(params.serial, 'serial');
    const replace = params.replace ?? true;
    await ctx.assertDeviceReady(serial);
    const startedAt = ctx.now();
    // adb install 不输出包名（v1 无 aapt），package 字段以 APK 文件名标识
    const label = path.basename(apk);
    let result: AppOpResult;
    try {
      const r = await runAdb(ctx, ['-s', serial, 'install', ...(replace ? ['-r'] : []), apk], {
        timeoutMs: ctx.timeouts.install,
        timeoutCode: 'APP_INSTALL_TIMEOUT',
        what: `安装 ${label}`,
      });
      const text = `${r.stdout}\n${r.stderr}`;
      const outcome = parseInstallOutcome(text);
      if (!outcome.ok || r.exitCode !== 0) {
        throw new CoreError('APP_INSTALL_FAILED', `安装 ${label} 失败：${outcome.ok ? `退出码 ${r.exitCode}` : outcome.reason}`, {
          apk,
          reason: outcome.ok ? `EXIT_${r.exitCode}` : outcome.reason,
          raw: text.trim().slice(0, 2000),
        });
      }
      result = { ok: true, action: 'install', package: label, durationMs: ctx.now() - startedAt };
    } catch (err) {
      if (err instanceof CoreError && err.code.startsWith('APP_INSTALL')) {
        emit('install', serial, label, false, err.message);
      }
      throw err;
    }
    emit('install', serial, label, true, null);
    return result;
  }

  async function uninstall(params: { serial: string; pkg: string }): Promise<AppOpResult> {
    const pkg = assertNonEmptyString(params.pkg, 'pkg');
    const serial = assertNonEmptyString(params.serial, 'serial');
    await ctx.assertDeviceReady(serial);
    const startedAt = ctx.now();
    try {
      const r = await runAdb(ctx, ['-s', serial, 'uninstall', pkg], {
        timeoutMs: ctx.timeouts.uninstall,
        timeoutCode: 'APP_UNINSTALL_FAILED',
        what: `卸载 ${pkg}`,
      });
      const text = `${r.stdout}\n${r.stderr}`;
      const outcome = parseInstallOutcome(text);
      if (!outcome.ok || r.exitCode !== 0) {
        throw new CoreError('APP_UNINSTALL_FAILED', `卸载 ${pkg} 失败：${outcome.ok ? `退出码 ${r.exitCode}` : outcome.reason}`, {
          pkg,
          reason: outcome.ok ? `EXIT_${r.exitCode}` : outcome.reason,
          raw: text.trim().slice(0, 2000),
        });
      }
    } catch (err) {
      if (err instanceof CoreError && err.code === 'APP_UNINSTALL_FAILED') {
        emit('uninstall', serial, pkg, false, err.message);
      }
      throw err;
    }
    emit('uninstall', serial, pkg, true, null);
    return { ok: true, action: 'uninstall', package: pkg, durationMs: ctx.now() - startedAt };
  }

  async function start(params: { serial: string; pkg: string; component?: string }): Promise<AppOpResult> {
    const pkg = assertNonEmptyString(params.pkg, 'pkg');
    const serial = assertNonEmptyString(params.serial, 'serial');
    await ctx.assertDeviceReady(serial);
    const startedAt = ctx.now();
    const failWith = (code: 'APP_START_NOT_FOUND' | 'APP_START_NO_LAUNCHER' | 'APP_START_FAILED', message: string, details: Record<string, unknown>): never => {
      emit('start', serial, pkg, false, message);
      throw new CoreError(code, message, { pkg, ...details });
    };
    let component: string | null = null;
    if (params.component !== undefined && params.component.trim().length > 0) {
      component = expandComponent(pkg, params.component);
      if (!component) throw argError('component', 'component 须为 pkg/activity 形式');
    } else {
      const r = await runAdb(ctx, ['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', pkg], {
        timeoutMs: ctx.timeouts.appStart,
        timeoutCode: 'APP_START_FAILED',
        what: `解析 ${pkg} 的入口界面`,
      });
      const text = `${r.stdout}\n${r.stderr}`;
      component = parseResolveActivity(text);
      if (!component) {
        if (/not found|unknown|does not exist|Error:/i.test(text) && r.exitCode !== 0) {
          return failWith('APP_START_NOT_FOUND', `包 ${pkg} 未安装或无法解析`, { raw: text.trim().slice(0, 2000), exitCode: r.exitCode });
        }
        return failWith('APP_START_NO_LAUNCHER', `应用 ${pkg} 没有可启动的入口界面，请指定 component（pkg/activity）`, {
          raw: text.trim().slice(0, 2000),
          exitCode: r.exitCode,
        });
      }
    }
    const r = await runAdb(ctx, ['-s', serial, 'shell', 'am', 'start', '-n', component], {
      timeoutMs: ctx.timeouts.appStart,
      timeoutCode: 'APP_START_FAILED',
      what: `启动 ${component}`,
    });
    const text = `${r.stdout}\n${r.stderr}`;
    const outcome = classifyStartOutput(text, r.exitCode);
    if (!outcome.ok) {
      return failWith(
        outcome.code,
        outcome.code === 'APP_START_NOT_FOUND' ? `组件 ${component} 不存在` : `启动 ${component} 异常：${text.trim().slice(0, 500)}`,
        { raw: text.trim().slice(0, 2000), exitCode: r.exitCode, component },
      );
    }
    emit('start', serial, pkg, true, component);
    return { ok: true, action: 'start', package: pkg, message: component, durationMs: ctx.now() - startedAt };
  }

  async function stop(params: { serial: string; pkg: string }): Promise<AppOpResult> {
    const pkg = assertNonEmptyString(params.pkg, 'pkg');
    const serial = assertNonEmptyString(params.serial, 'serial');
    await ctx.assertDeviceReady(serial);
    const startedAt = ctx.now();
    const r = await runAdb(ctx, ['-s', serial, 'shell', 'am', 'force-stop', pkg], {
      timeoutMs: ctx.timeouts.appStop,
      timeoutCode: 'SYS_INTERNAL_ERROR',
      what: `停止 ${pkg}`,
    });
    // 包不存在时 adb 静默成功，视为幂等
    if (r.exitCode !== 0) {
      emit('stop', serial, pkg, false, `am force-stop 退出码 ${r.exitCode}`);
      throw new CoreError('SYS_INTERNAL_ERROR', `停止 ${pkg} 失败（退出码 ${r.exitCode}）：${r.stderr.trim().slice(0, 500)}`, {
        pkg,
        exitCode: r.exitCode,
        raw: `${r.stdout}\n${r.stderr}`.trim().slice(0, 2000),
      });
    }
    emit('stop', serial, pkg, true, null);
    return { ok: true, action: 'stop', package: pkg, durationMs: ctx.now() - startedAt };
  }

  return { list, label, install, uninstall, start, stop };
}
