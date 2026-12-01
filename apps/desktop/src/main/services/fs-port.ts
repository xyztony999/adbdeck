// 文件系统端口：主进程服务全部经此访问磁盘，测试注入失败副本或临时目录（EC-05：不写真实用户目录）。
import { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';

export interface FileStat {
  isFile(): boolean;
  isDirectory(): boolean;
}

export interface FsPort {
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array | string, opts?: { mode?: number }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  stat(path: string): Promise<FileStat>;
  mkdir(path: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
}

export const nodeFs: FsPort = {
  readFile: (p) => readFile(p),
  writeFile: async (p, data, opts) => {
    await writeFile(p, data, opts);
  },
  rename: (a, b) => rename(a, b),
  unlink: (p) => unlink(p),
  stat: async (p) => stat(p),
  mkdir: async (p) => {
    await mkdir(p, { recursive: true });
  },
  copyFile: (a, b) => copyFile(a, b),
  readdir: (p) => readdir(p),
};

export const readText = async (fs: FsPort, path: string): Promise<string> => new TextDecoder('utf-8').decode(await fs.readFile(path));

export const exists = async (fs: FsPort, path: string): Promise<boolean> => {
  try {
    await fs.stat(path);
    return true;
  } catch {
    return false;
  }
};
