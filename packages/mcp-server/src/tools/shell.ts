// tool.shell_run_command —— 命令执行（双投递对象，P-05）；超时由调用方 signal 触发 core.shell.cancel。

import { defineTool, OPEN_WORLD, type AnyToolDefinition } from './define';
import { shellRunCommandSchema } from './schemas';

export const SHELL_TOOLS: AnyToolDefinition[] = [
  defineTool({
    name: 'shell_run_command',
    title: '执行 shell 命令',
    description:
      '在设备上执行一条 shell 命令并返回 stdout / stderr / 退出码 / 耗时；需要 adb 能力之外的信息（dumpsys、pm、getprop 的一次性查询等）时调用；长命令设置 timeoutMs。status=timeout / cancelled 也以成功返回，由 status 表达。',
    schema: shellRunCommandSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true },
    async run(args, env) {
      return (await env.core.shell.run({ serial: args.serial, command: args.command, timeoutMs: args.timeoutMs, signal: env.signal })) as unknown as Record<string, unknown>;
    },
  }),
];
