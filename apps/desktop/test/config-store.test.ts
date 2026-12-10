import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConfigStore, DEFAULT_SETTINGS, MAX_PAIRED_DEVICES, PAIRED_DEVICES_FILE, SETTINGS_FILE, localTimestamp } from '../src/main/services/config-store';
import { type FsPort, nodeFs } from '../src/main/services/fs-port';

let dir = '';
const newId = (prefix: string) => `${prefix}_test_${Math.random().toString(36).slice(2, 8)}`;
const now = () => new Date('2026-12-01T10:00:00.000Z');

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'adbdeck-config-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  for (const d of privateDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const storeWith = (fs: FsPort, at = dir) => new ConfigStore({ dir: at, fs, now, newId });

/** 用例私有的临时目录（用例结束即删） */
const privateDirs: string[] = [];
const freshDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'adbdeck-config-case-'));
  privateDirs.push(d);
  return d;
};

describe('ConfigStore · 客户端设置', () => {
  it('无文件时返回默认设置且无 warning', async () => {
    const s = new ConfigStore({ dir, now });
    const r = await s.getSettings();
    expect(r.data).toEqual(DEFAULT_SETTINGS);
    expect(r.warning).toBeUndefined();
  });

  it('patch 语义更新并原子写入（UTF-8、缩进 2、末尾换行）', async () => {
    const s = storeWith(nodeFs);
    const next = await s.updateSettings({ hubPort: 52000, rememberLastDevice: false });
    expect(next).toEqual({ ...DEFAULT_SETTINGS, hubPort: 52000, rememberLastDevice: false });
    const text = readFileSync(join(dir, SETTINGS_FILE), 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('"hubPort": 52000');
    expect(text).toContain('"rememberLastDevice": false');
    // 再次读取 = 刚写入的值（未给字段保持原值）
    expect((await s.updateSettings({ lastSerial: 'ABC123' })).hubPort).toBe(52000);
    // 无临时文件残留
    expect(readdirSync(dir).filter((f) => f.includes('.tmp-'))).toEqual([]);
  });

  it('settings.update 拒绝 adbPath（只能经 env.setAdbPath）与非法字段值', async () => {
    const s = storeWith(nodeFs);
    await expect(s.updateSettings({ adbPath: 'C:/adb.exe' } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID', details: { field: 'adbPath' } });
    await expect(s.updateSettings({ hubPort: 70000 })).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
    await expect(s.updateSettings({ hubPort: 1.5 })).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
    await expect(s.updateSettings({ rememberLastDevice: 'yes' } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID', details: { field: 'rememberLastDevice' } });
    await expect(s.updateSettings({ whatever: 1 } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID', details: { field: 'whatever' } });
    await expect(s.updateSettings({ locale: 'fr-FR' } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
  });

  it('allowAdbPath 时可写 adbPath，null 表示恢复自动探测', async () => {
    const s = storeWith(nodeFs);
    const a = await s.updateSettings({ adbPath: 'D:/platform-tools/adb.exe' }, { allowAdbPath: true });
    expect(a.adbPath).toBe('D:/platform-tools/adb.exe');
    const b = await s.updateSettings({ adbPath: null }, { allowAdbPath: true });
    expect(b.adbPath).toBeNull();
  });

  it('同一文件的读-改-写串行执行：并发提交的两次 patch 都生效，谁也不覆盖谁；上一次失败不阻塞下一次', async () => {
    const s = storeWith(nodeFs, freshDir());
    await Promise.all([s.updateSettings({ hubPort: 52000 }), s.updateSettings({ rememberLastDevice: false })]);
    expect((await s.getSettings()).data).toEqual({ ...DEFAULT_SETTINGS, hubPort: 52000, rememberLastDevice: false });
    const results = await Promise.allSettled([s.updateSettings({ hubPort: 70000 }), s.updateSettings({ locale: 'zh-CN' })]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
    expect((await s.getSettings()).data).toEqual({ ...DEFAULT_SETTINGS, hubPort: 52000, rememberLastDevice: false });
  });

  it('损坏文件改名为 .corrupt-<时间戳>，以默认值重建并附 CFG_STORE_CORRUPT', async () => {
    const corruptDir = mkdtempSync(join(tmpdir(), 'adbdeck-corrupt-'));
    try {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(corruptDir, SETTINGS_FILE), '{ not json');
      const s = new ConfigStore({ dir: corruptDir, now, newId });
      const r = await s.getSettings();
      expect(r.data).toEqual(DEFAULT_SETTINGS);
      expect(r.warning?.code).toBe('CFG_STORE_CORRUPT');
      const files = readdirSync(corruptDir).sort();
      expect(files).toContain(`settings.json.corrupt-${localTimestamp(now())}`);
      // 已重建为合法 JSON
      expect(JSON.parse(readFileSync(join(corruptDir, SETTINGS_FILE), 'utf8'))).toEqual(DEFAULT_SETTINGS);
    } finally {
      rmSync(corruptDir, { recursive: true, force: true });
    }
  });

  it('结构不合法的设置文件同样视为损坏并重置', async () => {
    const oddDir = mkdtempSync(join(tmpdir(), 'adbdeck-odd-'));
    try {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(oddDir, SETTINGS_FILE), '[1,2,3]');
      const r = await new ConfigStore({ dir: oddDir, now }).getSettings();
      expect(r.warning?.code).toBe('CFG_STORE_CORRUPT');
      expect(r.data).toEqual(DEFAULT_SETTINGS);
    } finally {
      rmSync(oddDir, { recursive: true, force: true });
    }
  });

  it('写入失败抛 CFG_WRITE_FAILED 且不留临时文件', async () => {
    const failing: FsPort = {
      ...nodeFs,
      rename: async () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    };
    const s = storeWith(failing);
    await expect(s.updateSettings({ hubPort: 5001 })).rejects.toMatchObject({ code: 'CFG_WRITE_FAILED' });
    expect(readdirSync(dir).filter((f) => f.includes('.tmp-'))).toEqual([]);
  });
});

describe('ConfigStore · 已配对设备', () => {
  const base = { alias: '客厅手机', host: '192.168.1.8', port: 37000, connectionMode: 'wireless_pairing' as const };
  /** 每个用例一个独立目录：用例之间不共享记录 */
  const freshStore = (): ConfigStore => storeWith(nodeFs, freshDir());

  it('新建（prd_ 前缀）→ 列表 → 编辑（保留 lastConnectedAt）→ 删除幂等', async () => {
    const s = freshStore();
    const created = await s.savePairedDevice(base);
    expect(created.id.startsWith('prd_')).toBe(true);
    expect(created).toEqual({ id: created.id, alias: '客厅手机', host: '192.168.1.8', port: 37000, connectionMode: 'wireless_pairing', pairedAt: null, lastConnectedAt: null });
    const touched = await s.touchPairedDeviceConnected(created.id);
    expect(touched.lastConnectedAt).toBe('2026-12-01T10:00:00.000Z');
    const edited = await s.savePairedDevice({ ...base, id: created.id, alias: '卧室手机', port: 37001, pairedAt: '2026-12-01T09:00:00.000Z' });
    expect(edited).toEqual({ id: created.id, alias: '卧室手机', host: '192.168.1.8', port: 37001, connectionMode: 'wireless_pairing', pairedAt: '2026-12-01T09:00:00.000Z', lastConnectedAt: '2026-12-01T10:00:00.000Z' });
    // 编辑时不传 alias / pairedAt → 保留原值
    const kept = await s.savePairedDevice({ id: created.id, host: '192.168.1.8', port: 37002, connectionMode: 'wireless_tcpip' });
    expect(kept).toMatchObject({ alias: '卧室手机', pairedAt: '2026-12-01T09:00:00.000Z', connectionMode: 'wireless_tcpip', lastConnectedAt: '2026-12-01T10:00:00.000Z' });
    // 别名传空串 → 清空
    expect((await s.savePairedDevice({ id: created.id, alias: '', host: '192.168.1.8', port: 37002, connectionMode: 'wireless_tcpip' })).alias).toBeNull();
    expect((await s.listPairedDevices()).data).toHaveLength(1);
    await s.deletePairedDevice(created.id);
    expect((await s.listPairedDevices()).data).toHaveLength(0);
    // 已不存在时幂等成功（契约：ipc:pairedDevices.delete 不报错）
    await expect(s.deletePairedDevice(created.id)).resolves.toBeUndefined();
    await expect(s.touchPairedDeviceConnected('prd_missing')).rejects.toMatchObject({ code: 'CFG_PROFILE_NOT_FOUND' });
    await expect(s.savePairedDevice({ ...base, id: 'prd_missing' })).rejects.toMatchObject({ code: 'CFG_PROFILE_NOT_FOUND' });
  });

  it('upsert（I-14）：无 id 且已有同 host:port 的记录 → 更新它；别名不要求唯一', async () => {
    const s = freshStore();
    const first = await s.savePairedDevice(base);
    const again = await s.savePairedDevice({ host: '192.168.1.8', port: 37000, connectionMode: 'wireless_pairing', pairedAt: '2026-12-01T09:30:00.000Z' });
    expect(again.id).toBe(first.id);
    // 自动保存不带别名 → 已有的别名保留；pairedAt 以本次传入为准
    expect(again).toMatchObject({ alias: '客厅手机', pairedAt: '2026-12-01T09:30:00.000Z' });
    expect((await s.listPairedDevices()).data).toHaveLength(1);
    // 同一地址换了端口 = 另一条记录；两台同型号设备的别名可以相同
    const second = await s.savePairedDevice({ ...base, port: 37001 });
    expect(second.id).not.toBe(first.id);
    expect((await s.listPairedDevices()).data).toHaveLength(2);
  });

  it('校验失败：超长别名 / 非法主机 / 非法端口 / 非法连接方式', async () => {
    const s = freshStore();
    const cases = [
      { ...base, alias: 'x'.repeat(33) },
      { ...base, host: 'not a host' },
      { ...base, host: '' },
      { ...base, port: 0 },
      { ...base, port: 65536 },
      { ...base, port: 1.2 },
      { ...base, connectionMode: 'usb' as never },
    ];
    for (const c of cases) {
      await expect(s.savePairedDevice(c)).rejects.toMatchObject({ code: 'CFG_PROFILE_VALIDATE_FAILED' });
    }
    expect((await s.listPairedDevices()).data).toHaveLength(0);
  });

  it('编辑时把地址改成另一条记录的地址 → CFG_PROFILE_VALIDATE_FAILED（同一 host:port 至多一条，INV-13）', async () => {
    const s = freshStore();
    const a = await s.savePairedDevice(base);
    const b = await s.savePairedDevice({ ...base, host: '192.168.1.9' });
    await expect(s.savePairedDevice({ ...base, id: a.id, host: '192.168.1.9', port: b.port })).rejects.toMatchObject({
      code: 'CFG_PROFILE_VALIDATE_FAILED',
      details: { field: 'host', reason: 'address_in_use' },
    });
    // 改回自己的地址不算冲突
    await expect(s.savePairedDevice({ ...base, id: a.id })).resolves.toMatchObject({ id: a.id });
    expect((await s.listPairedDevices()).data).toHaveLength(2);
  });

  it('记录数量上限 200', async () => {
    const capDir = mkdtempSync(join(tmpdir(), 'adbdeck-cap-'));
    try {
      const { writeFileSync } = await import('node:fs');
      const full = Array.from({ length: MAX_PAIRED_DEVICES }, (_, i) => ({
        id: `prd_${i}`,
        alias: null,
        host: '10.0.0.1',
        port: 5000 + i,
        connectionMode: 'wireless_tcpip',
        pairedAt: null,
        lastConnectedAt: null,
      }));
      writeFileSync(join(capDir, PAIRED_DEVICES_FILE), JSON.stringify(full));
      const s = new ConfigStore({ dir: capDir, now, newId });
      await expect(s.savePairedDevice(base)).rejects.toMatchObject({ code: 'CFG_PROFILE_VALIDATE_FAILED' });
      // 已有同地址的记录仍可更新
      await expect(s.savePairedDevice({ host: '10.0.0.1', port: 5000, connectionMode: 'wireless_tcpip', alias: '满了也能改' })).resolves.toMatchObject({ id: 'prd_0' });
    } finally {
      rmSync(capDir, { recursive: true, force: true });
    }
  });

  it('刷新端口回写：改 port；新地址与另一条记录相同时合并为一条（INV-13），被并入那条的信息不丢', async () => {
    const s = freshStore();
    const stale = await s.savePairedDevice({ ...base, alias: '旧记录', port: 38000, pairedAt: '2026-12-01T09:00:00.000Z' });
    const fresh = await s.savePairedDevice({ ...base, alias: null, port: 39000, pairedAt: '2026-12-01T09:30:00.000Z' });
    await s.touchPairedDeviceConnected(fresh.id);
    // 只改端口：不触发合并
    expect(await s.updatePairedDevicePort(stale.id, 38500)).toMatchObject({ id: stale.id, alias: '旧记录', port: 38500 });
    expect((await s.listPairedDevices()).data).toHaveLength(2);
    // 新地址 = 另一条记录的地址：保留被刷新的这条（别名保留），配对时间 / 上次连接时间取两者中较晚的
    const merged = await s.updatePairedDevicePort(stale.id, 39000);
    expect(merged).toEqual({
      id: stale.id,
      alias: '旧记录',
      host: '192.168.1.8',
      port: 39000,
      connectionMode: 'wireless_pairing',
      pairedAt: '2026-12-01T09:30:00.000Z',
      lastConnectedAt: '2026-12-01T10:00:00.000Z',
    });
    const list = (await s.listPairedDevices()).data;
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual(merged);
    expect(fresh.id).not.toBe(list[0].id);
    // 被刷新的这条没有别名 → 沿用被并入那条的
    const s2 = freshStore();
    const bare = await s2.savePairedDevice({ ...base, alias: null, port: 38000 });
    await s2.savePairedDevice({ ...base, alias: '新记录', port: 39000 });
    expect(await s2.updatePairedDevicePort(bare.id, 39000)).toMatchObject({ id: bare.id, alias: '新记录', port: 39000 });
    expect((await s2.listPairedDevices()).data).toHaveLength(1);
    await expect(s.updatePairedDevicePort('prd_missing', 1)).rejects.toMatchObject({ code: 'CFG_PROFILE_NOT_FOUND' });
  });

  it('同一文件的读-改-写串行执行：并发的两次写互不覆盖（后到的基于前一次写完后的内容）', async () => {
    const s = freshStore();
    const a = await s.savePairedDevice(base);
    // 侧栏「连接」成功后的 touch 与向导的自动保存同时落盘：两条结果都在
    const [, b] = await Promise.all([s.touchPairedDeviceConnected(a.id), s.savePairedDevice({ ...base, host: '192.168.1.9' })]);
    let list = (await s.listPairedDevices()).data;
    expect(list.map((p) => p.host).sort()).toEqual(['192.168.1.8', '192.168.1.9']);
    expect(list.find((p) => p.id === a.id)?.lastConnectedAt).toBe('2026-12-01T10:00:00.000Z');
    // 删除与再写并发：被删的不会被另一次写带回来
    await Promise.all([s.deletePairedDevice(a.id), s.savePairedDevice({ ...base, host: '192.168.1.10' })]);
    list = (await s.listPairedDevices()).data;
    expect(list.map((p) => p.host).sort()).toEqual(['192.168.1.10', '192.168.1.9']);
    // 改端口与新建并发：两条都在，端口已改
    await Promise.all([s.updatePairedDevicePort(b.id, 39500), s.savePairedDevice({ ...base, host: '192.168.1.11' })]);
    list = (await s.listPairedDevices()).data;
    expect(list.map((p) => `${p.host}:${p.port}`).sort()).toEqual(['192.168.1.10:37000', '192.168.1.11:37000', '192.168.1.9:39500']);
    // 队列里某一次失败不影响其后的写
    const results = await Promise.allSettled([s.touchPairedDeviceConnected('prd_missing'), s.savePairedDevice({ ...base, host: '192.168.1.12' })]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
    expect((await s.listPairedDevices()).data).toHaveLength(4);
  });

  it('只存连接地址（INV-13 / P-11）：文件里只有已配对设备的字段；写入时多余的键不落盘', async () => {
    const ownDir = mkdtempSync(join(tmpdir(), 'adbdeck-paired-fields-'));
    try {
      const s = new ConfigStore({ dir: ownDir, now, newId });
      await s.savePairedDevice({ ...base, pairPort: 38001, code: '123456', password: '123456' } as never);
      const text = readFileSync(join(ownDir, PAIRED_DEVICES_FILE), 'utf8');
      expect(Object.keys(JSON.parse(text)[0]).sort()).toEqual(['alias', 'connectionMode', 'host', 'id', 'lastConnectedAt', 'pairedAt', 'port']);
      expect(text).not.toMatch(/code|password|pairPort|secret|123456|38001/i);
    } finally {
      rmSync(ownDir, { recursive: true, force: true });
    }
  });

  it('读入时只认已配对设备的字段；结构不对的文件视为损坏：改名 .corrupt 并重建为空列表', async () => {
    const oddDir = mkdtempSync(join(tmpdir(), 'adbdeck-odd-paired-'));
    try {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(oddDir, PAIRED_DEVICES_FILE), JSON.stringify([{ id: 'prd_1', host: '192.168.1.8', port: 37000, connectionMode: 'wireless_pairing', code: '123456', pairPort: 38001 }]));
      const s = new ConfigStore({ dir: oddDir, now, newId });
      expect((await s.listPairedDevices()).data).toEqual([
        { id: 'prd_1', alias: null, host: '192.168.1.8', port: 37000, connectionMode: 'wireless_pairing', pairedAt: null, lastConnectedAt: null },
      ]);
      writeFileSync(join(oddDir, PAIRED_DEVICES_FILE), JSON.stringify([{ id: 'prd_1', host: '192.168.1.8', port: 70000 }]));
      const r = await new ConfigStore({ dir: oddDir, now, newId }).listPairedDevices();
      expect(r.warning?.code).toBe('CFG_STORE_CORRUPT');
      expect(r.data).toEqual([]);
      expect(readdirSync(oddDir).sort()).toContain(`${PAIRED_DEVICES_FILE}.corrupt-${localTimestamp(now())}`);
      expect(JSON.parse(readFileSync(join(oddDir, PAIRED_DEVICES_FILE), 'utf8'))).toEqual([]);
    } finally {
      rmSync(oddDir, { recursive: true, force: true });
    }
  });
});
