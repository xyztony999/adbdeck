// tool.input_* —— 点按 / 滑动 / 输入文字 / 按键（契约 §4.4.3）。

import { defineTool, OPEN_WORLD, type AnyToolDefinition } from './define';
import { inputSendKeySchema, inputSendSwipeSchema, inputSendTapSchema, inputSendTextSchema } from './schemas';

export const INPUT_TOOLS: AnyToolDefinition[] = [
  defineTool({
    name: 'input_send_tap',
    title: '点按',
    description: '在指定坐标点按（屏幕物理像素；用 device_get_props 的分辨率或截图尺寸换算）。',
    schema: inputSendTapSchema,
    annotations: { ...OPEN_WORLD, idempotentHint: false },
    async run(args, env) {
      return (await env.core.input.tap({ serial: args.serial, x: args.x, y: args.y })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'input_send_swipe',
    title: '滑动',
    description: '从起点滑动到终点，可指定时长（默认 300 ms）。',
    schema: inputSendSwipeSchema,
    annotations: { ...OPEN_WORLD, idempotentHint: false },
    async run(args, env) {
      return (await env.core.input.swipe(args)) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'input_send_text',
    title: '输入文字',
    description: '向设备当前焦点输入文本（仅 ASCII；中文需设备端输入法，v1 不支持）。事件不回传文本明文。',
    schema: inputSendTextSchema,
    annotations: { ...OPEN_WORLD, idempotentHint: false },
    async run(args, env) {
      return (await env.core.input.text({ serial: args.serial, text: args.text })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'input_send_key',
    title: '发送按键',
    description: '发送按键：常用键名（HOME、BACK、APP_SWITCH、POWER、VOLUME_UP…）或数字键码（0–300）。',
    schema: inputSendKeySchema,
    annotations: { ...OPEN_WORLD, idempotentHint: false },
    async run(args, env) {
      return (await env.core.input.key({ serial: args.serial, key: args.key })) as unknown as Record<string, unknown>;
    },
  }),
];
