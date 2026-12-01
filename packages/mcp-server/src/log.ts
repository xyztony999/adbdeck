// 日志出口：stdio 传输下 stdout 只写协议流量，日志一律走 stderr（MC-06）。

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export function createStderrLogger(prefix = '[adbdeck-mcp]'): Logger {
  const write = (level: string, message: string): void => {
    try {
      process.stderr.write(`${prefix} ${level} ${message}\n`);
    } catch {
      // stderr 不可写时静默：日志不能影响协议流量
    }
  };
  return {
    info: (m) => write('INFO', m),
    warn: (m) => write('WARN', m),
    error: (m) => write('ERROR', m),
  };
}

/** 测试用：收集到内存的日志 */
export function createMemoryLogger(): Logger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    info: (m) => lines.push(`INFO ${m}`),
    warn: (m) => lines.push(`WARN ${m}`),
    error: (m) => lines.push(`ERROR ${m}`),
  };
}
