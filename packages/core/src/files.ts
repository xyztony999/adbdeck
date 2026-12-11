// core.files.* —— 目录浏览 / 推送 / 拉取（PRD 4.2.7–4.2.9，契约 §4.4.2）。

import * as fs from 'node:fs';
import * as path from 'node:path';
import { argError, CoreError, toCoreError } from './errors';
import { createActivityEvent, newId } from './events';
import { assertNonEmptyString, isoNow, runAdb, spawnFailureToCore, type CoreContext } from './context';
import { isRunnerError } from './runner';
import { isWritableDirectory } from './platform';
import type { FileEntry, FileListResult, FileTransfer } from './types';
import { BYTES_PER_MB, DEFAULTS, ID_PREFIX } from './constants';

const MONTHS: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
/** 传输进度回调最小间隔（IPC 契约：每 200 ms） */
const PROGRESS_INTERVAL_MS = 200;

// ---------------------------------------------------------------------------
// 解析器
// ---------------------------------------------------------------------------

/** toybox / toolbox `ls -la` 行：权限位、链接数、属主、属组、大小、日期时间、名称（含空格取行尾剩余部分） */
const LS_NEW = /^([\-dlbcps][\w@.\-]{9}[.+]?)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)\s+(.+)$/;
const LS_OLD = /^([\-dlbcps][\w@.\-]{9}[.+]?)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{4}|\d{2}:\d{2})\s+(.+)$/;

export function parseLsLa(text: string, dirPath: string, currentYear = new Date().getFullYear()): FileEntry[] {
  const dir = normalizeDir(dirPath);
  const entries: FileEntry[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.trim().length === 0 || line.startsWith('total ')) continue;
    let m = LS_NEW.exec(line);
    let mtime: string | null = null;
    let nameIndex = 9;
    if (m) {
      const time = m[7].length === 5 ? `${m[7]}:00` : m[7];
      mtime = `${m[6]}T${time}`;
      nameIndex = 8;
    } else {
      m = LS_OLD.exec(line);
      if (!m) continue;
      const month = MONTHS[m[6]];
      const time = m[8].includes(':') ? `${m[8]}:00` : null;
      const year = m[8].includes(':') ? currentYear : Number(m[8]);
      const clock = time ?? '00:00:00';
      if (month) mtime = `${year}-${pad(month)}-${pad(Number(m[7]))}T${clock}`;
    }
    const perms = m[1];
    const name = (m[nameIndex] ?? '').split(' -> ')[0].trim();
    if (name === '.' || name === '..' || name.length === 0) continue;
    entries.push({
      path: joinDevice(dir, name),
      name,
      size: Number(m[5]),
      isDir: perms.startsWith('d'),
      mtime,
    });
  }
  entries.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return entries;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function normalizeDir(p: string): string {
  const trimmed = p.trim().replace(/\/+$/, '');
  return trimmed.length === 0 ? '/' : trimmed;
}

export function joinDevice(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`;
}

export type LsErrorKind = 'not_found' | 'permission_denied' | 'not_dir' | 'other';

/** `ls` 失败文本分类 */
export function classifyLsError(text: string): LsErrorKind {
  if (/No such file or directory/i.test(text)) return 'not_found';
  if (/Permission denied/i.test(text)) return 'permission_denied';
  if (/Not a directory/i.test(text)) return 'not_dir';
  return 'other';
}

/** 进度行 `[ 42%] path` → 百分比 */
export function parseProgressLine(line: string): number | null {
  const m = /^\s*\[\s*(\d+)%\]/.exec(line);
  return m ? Number(m[1]) : null;
}

export interface TransferSummary {
  files: number;
  bytes: number;
}

/** 结尾行 `N file(s) pushed. X bytes in Y s` / `pulled`（兼容旧版 `N bytes in Y s` 写法） */
export function parseTransferSummary(text: string, direction: 'push' | 'pull'): TransferSummary | null {
  const verb = direction === 'push' ? 'pushed' : 'pulled';
  const m = new RegExp(`(\\d+) file\\(s\\) ${verb}[,.]?\\s*(\\d+) bytes`, 'i').exec(text);
  if (m) return { files: Number(m[1]), bytes: Number(m[2]) };
  const legacy = new RegExp(`${verb}.*(\\d+) bytes in`, 'i').exec(text);
  if (legacy) return { files: 1, bytes: Number(legacy[1]) };
  return null;
}

/** 本地路径大小估算（文件 / 目录递归） */
export function estimateLocalSize(local: string): number {
  let total = 0;
  const walk = (p: string): void => {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(p);
    } catch {
      return;
    }
    if (stat.isFile()) {
      total += stat.size;
      return;
    }
    if (stat.isDirectory()) {
      let names: string[] = [];
      try {
        names = fs.readdirSync(p);
      } catch {
        return;
      }
      for (const n of names) walk(path.join(p, n));
    }
  };
  walk(local);
  return total;
}

export function transferTimeoutMs(baseMs: number, perMbMs: number, bytes: number): number {
  return baseMs + perMbMs * Math.ceil(bytes / BYTES_PER_MB);
}

// ---------------------------------------------------------------------------
// 能力
// ---------------------------------------------------------------------------

export function createFiles(ctx: CoreContext) {
  const emit = (t: FileTransfer): void => {
    ctx.events.emit(
      createActivityEvent('file', ctx.source, t.endedAt ?? t.startedAt, t.serial, {
        transferId: t.id,
        serial: t.serial,
        direction: t.direction,
        local: t.local,
        remote: t.remote,
        bytes: t.bytes,
        status: t.status,
        message: t.message,
      }),
    );
  };

  function validateRemote(p: unknown, field: string): string {
    const value = assertNonEmptyString(p, field);
    if (!value.startsWith('/')) throw argError(field, `${field} 须为设备绝对路径（以 / 开头）`);
    return normalizeDir(value);
  }

  async function list(params: { serial: string; path?: string }): Promise<FileListResult> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const dir = validateRemote(params.path ?? DEFAULTS.filesPath, 'path');
    await ctx.assertDeviceReady(serial);
    // 列目录一律带尾斜杠：Android 11+ 上 /sdcard 是指向 /storage/self/primary 的符号链接，
    // 不带斜杠时 ls 列出的是链接自身（真机实测整页只剩一行「/sdcard 21 B」）。
    const listedDir = dir === '/' ? '/' : `${dir}/`;
    const r = await runAdb(ctx, ['-s', serial, 'shell', 'ls', '-la', listedDir], {
      timeoutMs: ctx.timeouts.filesList,
      timeoutCode: 'SYS_INTERNAL_ERROR',
      what: `列出 ${dir}`,
    });
    if (r.exitCode !== 0) {
      const text = `${r.stdout}\n${r.stderr}`;
      const kind = classifyLsError(text);
      const code = kind === 'not_found' ? 'FIL_PATH_NOT_FOUND' : kind === 'permission_denied' ? 'FIL_PATH_PERMISSION_DENIED' : kind === 'not_dir' ? 'FIL_PATH_NOT_DIR' : 'SYS_INTERNAL_ERROR';
      const message =
        kind === 'not_found'
          ? `设备路径不存在：${dir}`
          : kind === 'permission_denied'
            ? `设备路径需要 root 权限：${dir}（v1 不提供提权）`
            : kind === 'not_dir'
              ? `设备路径不是目录：${dir}`
              : `ls ${dir} 失败（退出码 ${r.exitCode}）`;
      throw new CoreError(code, message, { path: dir, exitCode: r.exitCode, raw: text.trim().slice(0, 2000) });
    }
    return { path: dir, entries: parseLsLa(r.stdout, dir, new Date(ctx.now()).getFullYear()) };
  }

  interface TransferSpec {
    direction: 'push' | 'pull';
    serial: string;
    args: string[];
    local: string;
    remote: string;
    localForSize: string | null;
    failureCode: 'FIL_PUSH_FAILED' | 'FIL_PULL_FAILED';
    onProgress?: (t: FileTransfer) => void;
    signal?: AbortSignal | undefined;
  }

  /** 执行一次传输：解析进度、落终态、发事件；失败时 reject 对应 FIL_* 并在 details.transfer 附终态 */
  async function transfer(spec: TransferSpec): Promise<FileTransfer> {
    const sizeBytes = spec.localForSize ? estimateLocalSize(spec.localForSize) : 0;
    const timeoutMs = transferTimeoutMs(ctx.timeouts.transfer, ctx.timeouts.transferPerMb, sizeBytes);
    const startedAtMs = ctx.now();
    const record: FileTransfer = {
      id: newId(ID_PREFIX.transfer),
      serial: spec.serial,
      direction: spec.direction,
      local: spec.local,
      remote: spec.remote,
      bytes: 0,
      status: 'running',
      startedAt: isoNow(ctx),
      endedAt: null,
      durationMs: null,
      message: null,
    };
    let lastProgressAt = 0;
    let pending = '';
    const onStdout = (chunk: string): void => {
      pending += chunk;
      let idx = pending.indexOf('\n');
      while (idx >= 0) {
        const line = pending.slice(0, idx);
        pending = pending.slice(idx + 1);
        const pct = parseProgressLine(line);
        if (pct !== null && spec.onProgress) {
          const t = ctx.now();
          if (t - lastProgressAt >= PROGRESS_INTERVAL_MS) {
            lastProgressAt = t;
            spec.onProgress({ ...record, bytes: Math.round((pct / 100) * sizeBytes) });
          }
        }
        idx = pending.indexOf('\n');
      }
    };

    const settle = (status: 'succeeded' | 'failed', bytes: number, message: string | null): FileTransfer => {
      const final: FileTransfer = { ...record, bytes, status, endedAt: isoNow(ctx), durationMs: ctx.now() - startedAtMs, message };
      spec.onProgress?.(final);
      emit(final);
      return final;
    };

    const adb = await ctx.adb();
    let r;
    try {
      r = await ctx.runner.run(adb, spec.args, { timeoutMs, signal: spec.signal, onStdout });
    } catch (err) {
      // 启动失败：没有传输终态可附，按通用错误抛出
      if (isRunnerError(err)) throw spawnFailureToCore(err);
      throw toCoreError(err);
    }
    const text = `${r.stdout}\n${r.stderr}`;
    if (r.timedOut) {
      const final = settle('failed', 0, `传输超时（${timeoutMs} ms）`);
      throw new CoreError('FIL_TRANSFER_TIMEOUT', `传输超时（${timeoutMs} ms）：${spec.local} → ${spec.remote}`, { timeoutMs, transfer: final });
    }
    if (r.cancelled) {
      const final = settle('failed', 0, '传输被取消');
      throw new CoreError('FIL_TRANSFER_CANCELLED', `传输被取消：${spec.local} → ${spec.remote}`, { transfer: final });
    }
    if (r.exitCode !== 0) {
      const kind = classifyLsError(text);
      const code = spec.direction === 'pull' && (kind === 'not_found' || kind === 'permission_denied') ? (kind === 'not_found' ? 'FIL_PATH_NOT_FOUND' : 'FIL_PATH_PERMISSION_DENIED') : spec.failureCode;
      const final = settle('failed', 0, text.trim().slice(0, 500));
      throw new CoreError(code, `传输失败（退出码 ${r.exitCode}）：${text.trim().slice(0, 500)}`, { exitCode: r.exitCode, raw: text.trim().slice(0, 2000), transfer: final });
    }
    const summary = parseTransferSummary(text, spec.direction);
    return settle('succeeded', summary?.bytes ?? sizeBytes, null);
  }

  async function push(params: {
    serial: string;
    local: string;
    remoteDir: string;
    onProgress?: (t: FileTransfer) => void;
    signal?: AbortSignal;
  }): Promise<FileTransfer> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const local = assertNonEmptyString(params.local, 'local');
    const remoteDir = validateRemote(params.remoteDir, 'remoteDir');
    if (!path.isAbsolute(local) || !fs.existsSync(local)) {
      throw new CoreError('FIL_LOCAL_NOT_FOUND', `本地路径不存在：${local}`, { local });
    }
    await ctx.assertDeviceReady(serial);
    return transfer({
      direction: 'push',
      serial,
      args: ['-s', serial, 'push', local, remoteDir],
      local,
      remote: joinDevice(remoteDir, path.basename(local)),
      localForSize: local,
      failureCode: 'FIL_PUSH_FAILED',
      onProgress: params.onProgress,
      signal: params.signal,
    });
  }

  async function pull(params: {
    serial: string;
    remote: string;
    localDir: string;
    onProgress?: (t: FileTransfer) => void;
    signal?: AbortSignal;
  }): Promise<FileTransfer> {
    const serial = assertNonEmptyString(params.serial, 'serial');
    const remote = validateRemote(params.remote, 'remote');
    const localDir = assertNonEmptyString(params.localDir, 'localDir');
    if (!path.isAbsolute(localDir) || !isWritableDirectory(localDir)) {
      throw new CoreError('FIL_LOCAL_UNWRITABLE', `本地目录不存在或不可写：${localDir}`, { localDir });
    }
    await ctx.assertDeviceReady(serial);
    return transfer({
      direction: 'pull',
      serial,
      args: ['-s', serial, 'pull', remote, localDir],
      local: path.join(localDir, path.basename(remote)),
      remote,
      localForSize: null,
      failureCode: 'FIL_PULL_FAILED',
      onProgress: params.onProgress,
      signal: params.signal,
    });
  }

  return { list, push, pull };
}
