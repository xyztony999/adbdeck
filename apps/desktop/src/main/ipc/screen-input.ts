// 截图与输入：ipc:screen.* / ipc:input.*（IPC 契约 4.4.2「截图与输入」）。
// 截图字节以 Uint8Array 经 IPC 结构化克隆传递（I-05）；活动事件由核心 events 经总线到达渲染层。
import type { SaveResult } from '../../shared/channels';
import { fail, ok } from '../../shared/result';
import { entry } from './types';
import type { HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needBytes, needInt, needString, optInt, optString } from './validate';

const MAX_COORD = 100000;
const MAX_SWIPE_MS = 60000;
const MAX_TEXT_LENGTH = 1024;

export function createScreenInputHandlers(deps: IpcDeps): HandlerEntry[] {
  const capture: HandlerFn<'ipc:screen.capture'> = (payload) =>
    guard(async () => ok(await deps.core.current.screen.capture(needString(asRecord(payload), 'serial'))));

  const save: HandlerFn<'ipc:screen.save'> = (payload) =>
    guard<SaveResult>(async () => {
      const p = asRecord(payload);
      const png = needBytes(p, 'png');
      const suggestedName = optString(p, 'suggestedName');
      const choice = await deps.host.showSaveDialog({
        title: '保存截图',
        defaultPath: suggestedName,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }],
      });
      if (choice.canceled || !choice.filePath) return ok<SaveResult>({ canceled: true });
      try {
        await deps.writeFile(choice.filePath, png);
      } catch (e) {
        return fail('SCR_SAVE_FAILED', `保存失败，检查目标路径：${choice.filePath}（${e instanceof Error ? e.message : String(e)}）`);
      }
      return ok<SaveResult>({ canceled: false, path: choice.filePath });
    });

  const tap: HandlerFn<'ipc:input.tap'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      return ok(await deps.core.current.input.tap({ serial: needString(p, 'serial'), x: needInt(p, 'x', 0, MAX_COORD), y: needInt(p, 'y', 0, MAX_COORD) }));
    });

  const swipe: HandlerFn<'ipc:input.swipe'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const base = { serial: needString(p, 'serial') };
      const fromX = needInt(p, 'fromX', 0, MAX_COORD);
      const fromY = needInt(p, 'fromY', 0, MAX_COORD);
      const toX = needInt(p, 'toX', 0, MAX_COORD);
      const toY = needInt(p, 'toY', 0, MAX_COORD);
      const durationMs = optInt(p, 'durationMs', 1, MAX_SWIPE_MS);
      return ok(
        await deps.core.current.input.swipe(durationMs === undefined ? { ...base, fromX, fromY, toX, toY } : { ...base, fromX, fromY, toX, toY, durationMs }),
      );
    });

  const text: HandlerFn<'ipc:input.text'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const value = needString(p, 'text');
      if (value.length > MAX_TEXT_LENGTH) return fail('SYS_ARG_INVALID', `文本不能超过 ${MAX_TEXT_LENGTH} 字符`, { field: 'text' });
      return ok(await deps.core.current.input.text({ serial: needString(p, 'serial'), text: value }));
    });

  const key: HandlerFn<'ipc:input.key'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      return ok(await deps.core.current.input.key({ serial: needString(p, 'serial'), key: needString(p, 'key') }));
    });

  return [
    entry('ipc:screen.capture', capture),
    entry('ipc:screen.save', save),
    entry('ipc:input.tap', tap),
    entry('ipc:input.swipe', swipe),
    entry('ipc:input.text', text),
    entry('ipc:input.key', key),
  ];
}
