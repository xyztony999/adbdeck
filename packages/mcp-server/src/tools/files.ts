// tool.file_* —— 目录浏览 / 推送 / 拉取（契约 §4.4.3）。

import { defineTool, OPEN_WORLD, type AnyToolDefinition } from './define';
import { fileListDirSchema, filePullRemoteSchema, filePushLocalSchema } from './schemas';

export const FILE_TOOLS: AnyToolDefinition[] = [
  defineTool({
    name: 'file_list_dir',
    title: '列出目录',
    description: '列出设备目录的条目（path、name、size、isDir、mtime）；默认 /sdcard。',
    schema: fileListDirSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true, idempotentHint: true },
    async run(args, env) {
      return (await env.core.files.list({ serial: args.serial, path: args.path })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'file_push_local',
    title: '推送文件',
    description: '把本机文件（或目录）推送到设备目录。',
    schema: filePushLocalSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true },
    async run(args, env) {
      return (await env.core.files.push({ serial: args.serial, local: args.localPath, remoteDir: args.remoteDir, signal: env.signal })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'file_pull_remote',
    title: '拉取文件',
    description: '把设备文件（或目录）拉取到本机目录。',
    schema: filePullRemoteSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true },
    async run(args, env) {
      return (await env.core.files.pull({ serial: args.serial, remote: args.remotePath, localDir: args.localDir, signal: env.signal })) as unknown as Record<string, unknown>;
    },
  }),
];
