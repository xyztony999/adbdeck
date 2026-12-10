// 执行器抽象（B3 / mcp-specs §2）：`Runner` 接口 + 默认 spawn 实现 + 测试用 fake 实现 + 失败分类。
// 全部外部命令只经本模块启动：参数数组进、不经宿主 shell（shell:false）、非 detached、windowsHide。
// 测试注入 FakeRunner，永不触碰真实外部命令（P-06 / MC-03）。

import { spawn as nodeSpawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { LIMITS } from './constants';
import { normalizeNewlines } from './platform';

/** 执行器级失败（一次性命令无法启动） */
export type RunnerFailureKind = 'SPAWN_FAILED';

export class RunnerError extends Error {
  readonly kind: RunnerFailureKind;
  /** Node 错误码（ENOENT / EACCES / ENOTDIR …），用于区分「adb 不存在」与「adb 不可执行」 */
  readonly causeCode: string | null;

  constructor(kind: RunnerFailureKind, message: string, causeCode: string | null = null) {
    super(message);
    this.name = 'RunnerError';
    this.kind = kind;
    this.causeCode = causeCode;
  }
}

export function isRunnerError(value: unknown): value is RunnerError {
  return value instanceof RunnerError;
}

export interface RunOptions {
  /** 超过即 kill；结果以 timedOut=true 表达（不 reject） */
  timeoutMs?: number;
  /** 启动后写入 stdin 并关闭（配对码等只经 stdin 传递） */
  stdin?: string | Uint8Array;
  /** 触发即 kill；结果以 cancelled=true 表达（不 reject） */
  signal?: AbortSignal;
  /** 二进制收集 stdout（截图）；默认按 UTF-8 文本收集并归一换行 */
  binary?: boolean;
  /** 单流保留上限（stdout、stderr 各自计），默认 1 MB；超出截断并置 truncated */
  maxOutputBytes?: number;
  /** 流式回调：文本模式下的增量输出（不截断） */
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface RunResult {
  /** 实际执行的 argv（含命令本身） */
  argv: string[];
  /** 超时 / 取消为 null */
  exitCode: number | null;
  /** 文本模式下的 stdout（已归一换行）；二进制模式为空串 */
  stdout: string;
  stderr: string;
  /** 二进制模式下的 stdout 字节 */
  stdoutBytes: Uint8Array | null;
  timedOut: boolean;
  cancelled: boolean;
  /** 任一流被截断 */
  truncated: boolean;
  durationMs: number;
}

export interface RunOutcome extends RunResult {
  ok: boolean;
}

export interface Runner {
  run(cmd: string, args: string[], opts?: RunOptions): Promise<RunResult>;
  spawn(spec: LongProcessSpec): LongProcess;
}

// ---------------------------------------------------------------------------
// 长驻进程（track-devices / logcat）
// ---------------------------------------------------------------------------

export interface LongProcessSpec {
  cmd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  onStdoutLine(line: string): void;
  onStderrLine?(line: string): void;
}

export interface ExitInfo {
  exitCode: number | null;
  signal: string | null;
}

export interface LongProcess {
  readonly pid: number | undefined;
  /** 进程创建成功后 resolve；创建失败（如 adb 不存在）reject RunnerError */
  readonly started: Promise<void>;
  readonly exited: Promise<ExitInfo>;
  /** kill 并等待退出（≤ 2 s，超时强杀） */
  kill(): Promise<ExitInfo>;
}

/** 结束等待上限（PRD 7.4） */
const KILL_GRACE_MS = 2_000;

// ---------------------------------------------------------------------------
// 输出收集：按上限保留，但持续读取（PRD 7.2：禁止因消费方变慢而停止读取）
// ---------------------------------------------------------------------------

class Collector {
  private chunks: Buffer[] = [];
  private length = 0;
  truncated = false;
  private readonly decoder = new StringDecoder('utf8');

  constructor(
    private readonly binary: boolean,
    private readonly maxBytes: number,
    private readonly onText: ((text: string) => void) | undefined,
  ) {}

  push = (chunk: Buffer): void => {
    if (this.length < this.maxBytes) {
      const room = this.maxBytes - this.length;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      this.chunks.push(part);
      this.length += part.length;
      if (chunk.length > room) this.truncated = true;
    } else if (chunk.length > 0) {
      this.truncated = true;
    }
    if (!this.binary && this.onText) {
      const text = this.decoder.write(chunk);
      if (text.length > 0) this.onText(normalizeNewlines(text));
    }
  };

  text(): string {
    if (this.binary) return '';
    return normalizeNewlines(Buffer.concat(this.chunks).toString('utf8'));
  }

  bytes(): Uint8Array | null {
    if (!this.binary) return null;
    return new Uint8Array(Buffer.concat(this.chunks));
  }
}

class LineSplitter {
  private pending = '';

  constructor(private readonly onLine: (line: string) => void) {}

  push(text: string): void {
    this.pending += text;
    let idx = this.pending.indexOf('\n');
    while (idx >= 0) {
      const line = this.pending.slice(0, idx);
      this.pending = this.pending.slice(idx + 1);
      this.onLine(line.length > 0 && line.endsWith('\r') ? line.slice(0, -1) : line);
      idx = this.pending.indexOf('\n');
    }
  }

  flush(): void {
    if (this.pending.length > 0) {
      const line = this.pending;
      this.pending = '';
      this.onLine(line);
    }
  }
}

function killChild(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    child.kill(signal);
  } catch {
    // 进程已退出
  }
}

// ---------------------------------------------------------------------------
// 默认实现：真实 spawn
// ---------------------------------------------------------------------------

export class SpawnRunner implements Runner {
  run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
    return new Promise<RunResult>((resolve, reject) => {
      const argv = [cmd, ...args];
      const startedAt = Date.now();
      const maxBytes = opts.maxOutputBytes ?? LIMITS.outputBytes;

      if (opts.signal?.aborted) {
        resolve({
          argv,
          exitCode: null,
          stdout: '',
          stderr: '',
          stdoutBytes: null,
          timedOut: false,
          cancelled: true,
          truncated: false,
          durationMs: 0,
        });
        return;
      }

      let child: ChildProcess;
      try {
        child = nodeSpawn(cmd, args, {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          shell: false,
          detached: false,
          env: opts.env ?? process.env,
          cwd: opts.cwd,
        });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? null;
        reject(new RunnerError('SPAWN_FAILED', `无法启动 ${cmd}: ${(err as Error).message}`, code));
        return;
      }

      const out = new Collector(opts.binary === true, maxBytes, opts.onStdout);
      const errOut = new Collector(false, maxBytes, opts.onStderr);
      let settled = false;
      let timedOut = false;
      let cancelled = false;
      let killTimer: NodeJS.Timeout | undefined;

      const cleanup = (): void => {
        if (killTimer) clearTimeout(killTimer);
        opts.signal?.removeEventListener('abort', onAbort);
      };
      const finish = (code: number | null): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          argv,
          exitCode: timedOut || cancelled ? null : code,
          stdout: out.text(),
          stderr: errOut.text(),
          stdoutBytes: out.bytes(),
          timedOut,
          cancelled,
          truncated: out.truncated || errOut.truncated,
          durationMs: Date.now() - startedAt,
        });
      };
      function onAbort(): void {
        if (settled) return;
        cancelled = true;
        killChild(child, 'SIGKILL');
      }

      child.on('error', (err: NodeJS.ErrnoException) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new RunnerError('SPAWN_FAILED', `无法启动 ${cmd}: ${err.message}`, err.code ?? null));
      });
      child.on('close', (code) => finish(code));
      child.stdout?.on('data', out.push);
      child.stderr?.on('data', errOut.push);

      const stdin = child.stdin;
      if (stdin) {
        stdin.on('error', () => {
          // 子进程提前退出导致的 EPIPE：忽略
        });
        if (opts.stdin !== undefined) stdin.end(opts.stdin);
        else stdin.end();
      }

      if (opts.timeoutMs !== undefined && opts.timeoutMs > 0) {
        killTimer = setTimeout(() => {
          timedOut = true;
          killChild(child, 'SIGKILL');
        }, opts.timeoutMs);
        // 超时计时器不阻止进程退出
        killTimer.unref?.();
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  spawn(spec: LongProcessSpec): LongProcess {
    const child = nodeSpawn(spec.cmd, spec.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
      detached: false,
      env: spec.env ?? process.env,
      cwd: spec.cwd,
    });
    let exited = false;
    let exitInfo: ExitInfo = { exitCode: null, signal: null };

    const started = new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve());
      child.once('error', (err: NodeJS.ErrnoException) => {
        reject(new RunnerError('SPAWN_FAILED', `无法启动 ${spec.cmd}: ${err.message}`, err.code ?? null));
      });
    });
    // 未处理的 reject 会污染进程：started 的失败路径由 exited 一并表达
    started.catch(() => undefined);

    const out = new LineSplitter(spec.onStdoutLine);
    const errOut = new LineSplitter(spec.onStderrLine ?? (() => undefined));
    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');
    child.stdout?.on('data', (chunk: Buffer) => out.push(outDecoder.write(chunk)));
    child.stderr?.on('data', (chunk: Buffer) => errOut.push(errDecoder.write(chunk)));

    const exitedPromise = new Promise<ExitInfo>((resolve) => {
      child.once('error', () => {
        if (exited) return;
        exited = true;
        exitInfo = { exitCode: null, signal: null };
        resolve(exitInfo);
      });
      child.once('close', (code, signal) => {
        if (exited) return;
        exited = true;
        exitInfo = { exitCode: code, signal: signal ?? null };
        outDecoder.end();
        errDecoder.end();
        out.flush();
        errOut.flush();
        resolve(exitInfo);
      });
    });

    return {
      get pid(): number | undefined {
        return child.pid;
      },
      started,
      exited: exitedPromise,
      async kill(): Promise<ExitInfo> {
        if (exited) return exitInfo;
        killChild(child, 'SIGTERM');
        const grace = new Promise<'timeout'>((resolve) => {
          const t = setTimeout(() => resolve('timeout'), KILL_GRACE_MS);
          t.unref?.();
        });
        const winner = await Promise.race([exitedPromise.then(() => 'exited' as const), grace]);
        if (winner === 'timeout') killChild(child, 'SIGKILL');
        return exitedPromise;
      },
    };
  }
}

export function createSpawnRunner(): Runner {
  return new SpawnRunner();
}

// ---------------------------------------------------------------------------
// 测试用 fake 实现：按 argv 脚本化返回，记录全部调用，可模拟退出码 / 输出 / 超时 / 取消 / 启动失败
// ---------------------------------------------------------------------------

export interface FakeResponse {
  /** 默认 0 */
  exitCode?: number;
  /** 字符串 = 文本输出；Uint8Array = 二进制输出（截图等） */
  stdout?: string | Uint8Array;
  stderr?: string;
  /** 永不结束：直到 timeoutMs（timedOut）或 signal 触发（cancelled） */
  hang?: boolean;
  /** 模拟启动失败：Node 错误码（如 ENOENT） */
  spawnError?: string;
  /** 模拟输出超过上限被截断 */
  truncated?: boolean;
  delayMs?: number;
}

export type FakeHandler = (
  args: string[],
  opts: RunOptions | undefined,
  cmd: string,
) => FakeResponse | Promise<FakeResponse> | void;

export interface FakeCall {
  cmd: string;
  args: string[];
  argv: string[];
  opts: RunOptions | undefined;
}

/** fake 长驻进程：测试用 emitLine / end / fail 驱动 */
export class FakeLongProcess implements LongProcess {
  readonly args: string[];
  killed = false;
  private failed = false;
  private exitInfo: ExitInfo = { exitCode: null, signal: null };
  private exitedFlag = false;
  private resolveExit!: (info: ExitInfo) => void;
  private resolveStarted!: () => void;
  private rejectStarted!: (err: Error) => void;
  readonly started: Promise<void>;
  readonly exited: Promise<ExitInfo>;

  constructor(
    readonly spec: LongProcessSpec,
    readonly cmd: string,
  ) {
    this.args = spec.args;
    this.started = new Promise<void>((resolve, reject) => {
      this.resolveStarted = resolve;
      this.rejectStarted = reject;
    });
    this.started.catch(() => undefined);
    this.exited = new Promise<ExitInfo>((resolve) => {
      this.resolveExit = resolve;
    });
    // fake 进程默认视为创建成功；spawn 后同步调用 fail()（failNextSpawn）则改为启动失败
    queueMicrotask(() => {
      if (!this.failed) this.resolveStarted();
    });
  }

  get pid(): number | undefined {
    return undefined;
  }

  emitLine(line: string): void {
    if (this.exitedFlag) return;
    this.spec.onStdoutLine(line);
  }

  emitStderr(line: string): void {
    if (this.exitedFlag) return;
    this.spec.onStderrLine?.(line);
  }

  end(exitCode: number | null = 0, signal: string | null = null): void {
    if (this.exitedFlag) return;
    this.exitedFlag = true;
    this.exitInfo = { exitCode, signal };
    this.resolveExit(this.exitInfo);
  }

  fail(code = 'ENOENT'): void {
    this.failed = true;
    this.exitInfo = { exitCode: null, signal: null };
    this.rejectStarted(new RunnerError('SPAWN_FAILED', `fake spawn failure: ${code}`, code));
    this.end(null, null);
  }

  async kill(): Promise<ExitInfo> {
    this.killed = true;
    this.end(null, 'SIGTERM');
    return this.exitInfo;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

export class FakeRunner implements Runner {
  /** 全部一次性命令调用（按发生顺序） */
  readonly calls: FakeCall[] = [];
  /** 全部长驻进程启动记录（按发生顺序） */
  readonly processes: FakeLongProcess[] = [];
  /** 下一次 spawn 模拟启动失败（Node 错误码，如 ENOENT） */
  failNextSpawn: string | null = null;
  private readonly handlers = new Map<string, FakeHandler>();

  /** 登记脚本：key 为 args.join(' ')（如 `-s S1 shell getprop`）；'*' 为兜底 */
  on(key: string, handler: FakeHandler): this {
    this.handlers.set(key, handler);
    return this;
  }

  /** 便捷：脚本化 `adb devices -l` 输出 */
  setDevices(devices: Array<{ serial: string; state?: string; model?: string; product?: string }>): this {
    return this.on('devices -l', () => ({ stdout: formatDevicesOutput(devices) }));
  }

  /** 便捷：任意 `devices -l` 原始输出 */
  devicesText(text: string): this {
    return this.on('devices -l', () => ({ stdout: text }));
  }

  reset(): void {
    this.calls.length = 0;
    this.processes.length = 0;
    this.handlers.clear();
  }

  argsOf(key: string): string[][] | undefined {
    const found = this.calls.filter((c) => c.args.join(' ') === key);
    return found.length === 0 ? undefined : found.map((c) => c.args);
  }

  async run(cmd: string, args: string[], opts?: RunOptions): Promise<RunResult> {
    this.calls.push({ cmd, args, argv: [cmd, ...args], opts });
    const argv = [cmd, ...args];
    const key = args.join(' ');
    const handler = this.handlers.get(key) ?? this.handlers.get('*');
    let res: FakeResponse = { exitCode: 0, stdout: '' };
    if (handler) {
      const produced = await handler(args, opts, cmd);
      if (produced) res = produced;
    }
    if (opts?.signal?.aborted) {
      return { argv, exitCode: null, stdout: '', stderr: '', stdoutBytes: null, timedOut: false, cancelled: true, truncated: false, durationMs: 0 };
    }
    if (res.spawnError) {
      throw new RunnerError('SPAWN_FAILED', `fake spawn failure for ${cmd} ${key}`, res.spawnError);
    }
    if (res.delayMs && res.delayMs > 0) await sleep(res.delayMs);

    const stdoutText = typeof res.stdout === 'string' ? res.stdout : '';
    if (opts?.onStdout && stdoutText.length > 0) opts.onStdout(normalizeNewlines(stdoutText));
    if (opts?.onStderr && res.stderr) opts.onStderr(normalizeNewlines(res.stderr));

    const base = {
      argv,
      stdout: normalizeNewlines(stdoutText),
      stderr: normalizeNewlines(res.stderr ?? ''),
      stdoutBytes: res.stdout instanceof Uint8Array ? res.stdout : null,
      truncated: res.truncated ?? false,
    };
    if (res.hang) {
      return new Promise<RunResult>((resolve) => {
        let done = false;
        const finish = (r: RunResult): void => {
          if (done) return;
          done = true;
          resolve(r);
        };
        const timeoutMs = opts?.timeoutMs;
        const timer =
          timeoutMs && timeoutMs > 0
            ? setTimeout(() => finish({ ...base, exitCode: null, timedOut: true, cancelled: false, durationMs: timeoutMs }), timeoutMs)
            : undefined;
        opts?.signal?.addEventListener(
          'abort',
          () => {
            if (timer) clearTimeout(timer);
            finish({ ...base, exitCode: null, timedOut: false, cancelled: true, durationMs: 0 });
          },
          { once: true },
        );
      });
    }
    return { ...base, exitCode: res.exitCode ?? 0, timedOut: false, cancelled: false, durationMs: res.delayMs ?? 0 };
  }

  spawn(spec: LongProcessSpec): FakeLongProcess {
    const proc = new FakeLongProcess(spec, spec.cmd);
    this.processes.push(proc);
    if (this.failNextSpawn) {
      const code = this.failNextSpawn;
      this.failNextSpawn = null;
      proc.fail(code);
    }
    return proc;
  }
}

/** 生成 `adb devices -l` 风格输出（测试夹具；与 adb 一致，model / product 中的空格替换为下划线） */
export function formatDevicesOutput(devices: Array<{ serial: string; state?: string; model?: string; product?: string }>): string {
  const lines = ['List of devices attached'];
  for (const d of devices) {
    const extras = [
      d.product ? `product:${d.product.replace(/ /g, '_')}` : null,
      d.model ? `model:${d.model.replace(/ /g, '_')}` : null,
      'device:usb:1',
      'transport_id:1',
    ].filter(Boolean);
    lines.push(`${d.serial} ${d.state ?? 'device'} ${extras.join(' ')}`);
  }
  return lines.join('\n') + '\n';
}
