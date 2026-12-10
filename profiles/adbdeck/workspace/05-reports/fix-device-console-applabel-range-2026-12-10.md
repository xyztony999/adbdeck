# /fix 修复报告 — device-console：应用显示名取数改为区间读（2026-12-10）

**模块**：device-console（domain: core）
**问题来源**：用户对交付说明 W-2 的追问——「获取应用名有没有别的办法？这样一个一个通过 adb 下载 base.apk 获取太麻烦了！adb 不能直接读取应用名吗？」
**执行方式**：会话轨（/fix；计划在追问答复里给出并经用户 yes 确认）
**关联文档**：MCP 契约 v1.9、fix 报告本篇、INDEX note

## 问题陈述与根因

- adb **没有**直接读取应用显示名的命令（dumpsys 只给 label 资源 id 不解析；设备上无 aapt；adb backup 已废弃；设备端跑代码被新系统封死）。显示名物理上就在 APK 内部的 resources.arsc 里，任何方案都要读到这几个字节。
- 此前 `core.apps.label` 用 `adb pull` 拉整个 base.apk（24–150 MB）。无线 adb 实测 ~0.5 MB/s：145 MB 应用 292 s，30 s 上限必超（W-2）。
- **真正的解法**：整包里只有 AndroidManifest.xml（~30 KB 压缩）与 resources.arsc（典型 0.2–2.4 MB）与显示名有关。真机 toybox shell 支持 `tail -c N` / `tail -c +S | head -c L`——**只读这几个字节区间，不拉整包**。

## 设计期实验（真机实测，145 MB 的 vz.com）

| 步骤 | 字节 | 耗时 |
|------|------|------|
| 尾块 1 MB（EOCD + 9378 条目的中央目录 613 KB） | 1.0 MB | 2.1 s |
| AndroidManifest.xml（DEFLATED 30 KB → 解压 210 KB，核心解析器认出 label 是资源引用 0x7F120965） | 30 KB | 0.3 s |
| resources.arsc（STORED 2.36 MB，RES_TABLE 真格式） | 2.3 MB | 5.1 s |
| **合计** | **≈3.4 MB / 7.5 s** | 整包 145 MB / 292 s 的约 1/40 |

## 改了什么

| 文件 | 改动 |
|------|------|
| `packages/core/src/apk.ts` | 新增尾块与区间读纯函数：`readZipCentralDirectoryFromTail`（EOCD 自洽反推文件长与基址；中央目录装不下时 entries 空数组 + cdSize 报给调用方自适应重读）、`zipEntryDataStart`（本地头签名校验 + 数据区起点）、`zipEntryContent`（STORED / DEFLATED，解压输出上限防炸弹）、`resolveApkLabelFromParts`（部件路径的解析顺序与整包入口一致）；`readApkDisplayName` 保留为整文件便捷入口 |
| `packages/core/src/apps.ts` | `resolveLabel` 的「pull 到临时目录 → 读文件」替换为 3–5 次 `exec-out tail|head` 区间读（自适应尾块重读一次）；无临时文件；错误映射不变（NOT_FOUND / FAILED / PARSE_FAILED / TIMEOUT）；并发去重不变 |
| `packages/core/src/constants.ts` | LIMITS 新增 `appLabelRangeTailBytes`（1 MB 首块）与 `appLabelRangeBytes`（16 MB 单次区间读上限）；`appLabelApkBytes`（300 MB）语义改为区间条目解压输出上限 |
| `packages/core/src/errors.ts` | APP_LABEL_FAILED 建议文案随契约更新（「设备或网络忙时会出现，重试」） |
| `packages/core/src/index.ts` | 导出新纯函数与类型 |
| `packages/core/test/apk.test.ts` | 能力用例重写为区间读 fake（命令形态与真机一致，切片夹具字节应答）：成功 5 次区间读、NOT_FOUND、区间读失败 FAILED、条目超上限（LIMITS 临时调小）、自适应尾块重读、并发去重、预算耗尽 TIMEOUT、SYS_INTERNAL、DEV_SERIAL_NOT_FOUND；解析链 describe 新增尾块解析与区间部件两条（与整包入口等价交叉验证）；建议文案逐字断言同步 |
| `profiles/adbdeck/workspace/02-detailed/api/device-console-mcp.md` | v1.9：要点①（区间读 + 自适应重读 + 无临时文件 + 不回退整包的理由）、副作用行、3.4.2 APP_LABEL_FAILED 行、3.4.3 常量两行（区间读 16 MB / 解压输出 300 MB）、6.1 v1.9 行、API-16 措辞 |

**没改**：接口签名（`core.apps.label({ serial, pkg }) → { package, name }`）、返回结构、错误码集合、IPC 与桌面端、MCP 工具面。

## 验证了什么

1. **类型与构建**：`npm run typecheck -w @adbdeck/core`、`npm run build -w @adbdeck/core` 退出码 0。
2. **测试**：`npx vitest run --project server` → 25 个文件 / **392 条全部通过**（apk.test 23 条：新增尾块解析、区间部件等价、自适应重读、超上限、区间读失败等）。
3. **真机端到端**（`range-e2e-smoke.cjs`，主会话验证；真实核心实例 `createCore({ adbPath })` → `core.apps.label`）：`au.com.amaysim.android` → **amaysim（2.8 s）**、`au.com.kmart` → **Kmart（4.4 s）**——区间读全链路在真实设备 + 真实应用上成立，30 s 预算内余量充足（对照：整包路径 145 MB 应用 292 s 必超时）。
4. **范围内规则**：MC-02（核心零依赖不变，新增函数仍只用 node 内置）、P-06（测试切片夹具字节，不连真机）不变。

## 没验证什么

- 全量规则扫描与覆盖率（/fix 轻量口径；要升级用 /validate）。
- 桌面端 UI 与 IPC 未改动，无需重验；客户端重启后才用上新核心（交付时已重启）。
- 中央目录极端巨大的 APK（> 16 MB 上限）没有真实样本——单测以 LIMITS 调小覆盖同一分支。
- `tail | head` 在 Android 6 以下的古董设备上的可用性未验证（v1 范围是 Android 11+ 无线调试）。

## 待跟进

- W-2 解除：30 s 上限不再被大 APK 拉取击穿（区间读 7.5 s）；建议项只剩界面点验与提交。
- 既有挂账不变（厂商属性键、MCP 不带分组等）。
