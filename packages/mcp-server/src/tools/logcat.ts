// tool.logcat_read_lines —— 有界读取日志（请求 / 响应模式，不提供长驻订阅，D-05）。

import { defineTool, OPEN_WORLD, type AnyToolDefinition } from './define';
import { logcatReadLinesSchema } from './schemas';

export const LOGCAT_TOOLS: AnyToolDefinition[] = [
  defineTool({
    name: 'logcat_read_lines',
    title: '读取日志',
    description:
      '读取一段设备日志（最新若干行或持续一小段时间的输出），按级别 / 标签 / 进程 / 关键字过滤；请求 / 响应模式，不提供长驻订阅。truncated=true 表示因 maxLines 截断。',
    schema: logcatReadLinesSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true },
    async run(args, env) {
      return (await env.core.logcat.read({
        serial: args.serial,
        maxLines: args.maxLines,
        durationMs: args.durationMs,
        filters: { levelMin: args.levelMin, tags: args.tags, pid: args.pid, keyword: args.keyword },
      })) as unknown as Record<string, unknown>;
    },
  }),
];
