// 包信息：名称 / 版本 / 服务名（{slots.mcp_server_name} = bin 名 adbdeck-mcp）。
// 运行时从 package.json 读取，避免把版本号复制成第二份事实。

import { createRequire } from 'node:module';

interface PackageJson {
  name: string;
  version: string;
  bin?: Record<string, string>;
}

function readPackage(): PackageJson {
  try {
    const req = createRequire(__filename);
    return req('../package.json') as PackageJson;
  } catch {
    return { name: '@adbdeck/mcp-server', version: '0.0.0', bin: { 'adbdeck-mcp': 'dist/bin/mcp.js' } };
  }
}

const pkg = readPackage();

/** npm 包名（与 package.json 一致；脚手架测试断言） */
export const MCP_SERVER_NAME = pkg.name;

/** MCP 服务名：注册到 AI 工具时的条目名，与 bin 名一致（slots.mcp_server_name） */
export const MCP_SERVICE_NAME = Object.keys(pkg.bin ?? {})[0] ?? 'adbdeck-mcp';

/** 服务版本 */
export const MCP_SERVER_VERSION: string = pkg.version;

/** MCP 协议握手用的 Implementation */
export const MCP_IMPLEMENTATION = { name: MCP_SERVICE_NAME, version: MCP_SERVER_VERSION } as const;
