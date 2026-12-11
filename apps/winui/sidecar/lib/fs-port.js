// 文件系统端口：sidecar 服务（config-store / MCP 注册器）全部经此访问磁盘，
// 测试注入失败副本或临时目录（EC-05 口径：不写真实用户目录）。
// 迁移自 apps/desktop/src/main/services/fs-port.ts（一行未改语义）。
'use strict';

const { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } = require('node:fs/promises');

const nodeFs = {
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

const readText = async (fs, path) => new TextDecoder('utf-8').decode(await fs.readFile(path));

module.exports = { nodeFs, readText };
