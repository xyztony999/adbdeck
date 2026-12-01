// 系统 Node 可执行文件定位（IPC 契约 3.4.4「条目内容」）：在 PATH 各目录中按名查找 node.exe / node，只做文件查找，不启动任何进程。
// 平台差异不写分支：目录分隔符取 path.delimiter，两种文件名逐目录尝试（哪个存在用哪个）。
import { delimiter as pathDelimiter, join } from 'node:path';
import { type FsPort, nodeFs } from './fs-port';

export const NODE_CANDIDATES = ['node.exe', 'node'] as const;

export interface NodeResolverOptions {
  env?: Record<string, string | undefined>;
  fs?: FsPort;
}

export async function resolveNodePath(options: NodeResolverOptions = {}): Promise<string | null> {
  const env = options.env ?? process.env;
  const fs = options.fs ?? nodeFs;
  const pathValue = env.PATH ?? env.Path ?? env.path ?? '';
  for (const raw of pathValue.split(pathDelimiter)) {
    const dir = raw.replace(/^"|"$/g, '').trim();
    if (!dir) continue;
    for (const name of NODE_CANDIDATES) {
      const candidate = join(dir, name);
      try {
        const st = await fs.stat(candidate);
        if (st.isFile()) return candidate;
      } catch {
        // 不存在，继续
      }
    }
  }
  return null;
}
