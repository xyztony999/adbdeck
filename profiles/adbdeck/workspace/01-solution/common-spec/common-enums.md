# 公共枚举

> 跨模块通用的系统级枚举（非业务专属）。

## platform — 运行平台

| code | label | 说明 |
|------|-------|------|
| win32 | Windows | v1 唯一验证与打包目标（ADR-008） |
| darwin | macOS | 预留 |
| linux | Linux | 预留 |

## log_level — logcat 日志级别（Android 固定）

| code | label |
|------|-------|
| V | Verbose |
| D | Debug |
| I | Info |
| W | Warn |
| E | Error |
| F | Fatal |

## android_keycode — 常用按键（Android 固定键码，`input keyevent` 可用）

> D2 登记的常用键子集；未列出的键可直接传数字键码（0–300）。label 为界面显示名。

| code | label | 说明 |
|------|-------|------|
| HOME | 主页 | KEYCODE_HOME（3） |
| BACK | 返回 | KEYCODE_BACK（4） |
| APP_SWITCH | 最近任务 | KEYCODE_APP_SWITCH（187） |
| MENU | 菜单 | KEYCODE_MENU（82） |
| BACKSPACE | 退格 | KEYCODE_DEL（67） |
| ENTER | 回车 | KEYCODE_ENTER（66） |
| TAB | Tab | KEYCODE_TAB（61） |
| SPACE | 空格 | KEYCODE_SPACE（62） |
| ESCAPE | Esc | KEYCODE_ESCAPE（111） |
| DPAD_UP | 方向上 | KEYCODE_DPAD_UP（19） |
| DPAD_DOWN | 方向下 | KEYCODE_DPAD_DOWN（20） |
| DPAD_LEFT | 方向左 | KEYCODE_DPAD_LEFT（21） |
| DPAD_RIGHT | 方向右 | KEYCODE_DPAD_RIGHT（22） |
| DPAD_CENTER | 方向确认 | KEYCODE_DPAD_CENTER（23） |
| VOLUME_UP | 音量加 | KEYCODE_VOLUME_UP（24） |
| VOLUME_DOWN | 音量减 | KEYCODE_VOLUME_DOWN（25） |
| VOLUME_MUTE | 静音 | KEYCODE_VOLUME_MUTE（164） |
| POWER | 电源 | KEYCODE_POWER（26） |
| CAMERA | 相机 | KEYCODE_CAMERA（27） |

## locale — 界面语言

| code | label | 说明 |
|------|-------|------|
| zh-CN | 简体中文 | v1 默认（ADR-010） |
| en-US | English | 预留 |
## config_format — 配置片段格式

| code | label | 说明 |
|------|-------|------|
| json | JSON | ZCode / Cursor 配置文件格式 |
| toml | TOML | Codex 配置文件格式 |

## output_stream — 命令输出流

| code | label |
|------|-------|
| stdout | 标准输出 |
| stderr | 标准错误 |

## hub_close_code — 本地同步通道关闭码（WebSocket close code）

| code | label | 说明 |
|------|-------|------|
| 4001 | token 被拒 | 握手 token 校验失败，服务端立即关闭 |
| 4002 | 握手超时 | 连接后 5 s 内未收到 hub.hello |
| 4003 | 帧非法 | 帧无法解析或超过 8 MB 上限 |

