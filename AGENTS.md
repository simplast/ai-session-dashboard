# AI Session Dashboard — Agent Guide

> 给 AI 编码助手看的项目说明。人类开发者请看 `docs/specs/` 下的设计文档。

## 项目概述

macOS 菜单栏应用，监控 Claude Code 会话，追踪 API token 用量，发送系统通知，支持终端标签页跳转。
单进程 Electron 应用，内嵌 Express HTTP 服务器，通过 Claude Code 的 hook 系统接收事件。

## 目录结构

```
ai-session-dashboard/
├── src/
│   ├── shared/types.ts          # 所有共享类型定义、IPC 常量、路由常量
│   ├── main/                    # Electron 主进程（Node.js 环境）
│   │   ├── main.ts              # 入口：tray、window、IPC、初始化流程
│   │   ├── server.ts            # Express HTTP 服务器（127.0.0.1 only）
│   │   ├── session-manager.ts   # 内存会话状态机
│   │   ├── usage-tracker.ts     # Token 用量累积与持久化
│   │   ├── hook-installer.ts    # 安装/卸载 Claude Code hooks
│   │   ├── terminal-jump.ts     # AppleScript 终端跳转
│   │   └── preload.ts           # contextBridge，暴露 window.dashboard API
│   ├── renderer/                # Electron 渲染进程（浏览器环境，Vite 打包）
│   │   ├── main.tsx             # React 入口
│   │   ├── App.tsx              # 根组件，数据拉取与状态管理
│   │   ├── app.css              # Tailwind 入口
│   │   ├── index.html           # HTML 模板
│   │   ├── preload.d.ts         # window.dashboard 类型声明
│   │   └── components/
│   │       ├── Header.tsx       # 标题栏：session 数、today tokens
│   │       ├── SessionList.tsx  # session 列表容器
│   │       ├── SessionCard.tsx  # 单个 session 卡片
│   │       ├── UsageSummary.tsx # 今日 token 用量图表
│   │       └── Footer.tsx       # Hook 安装/卸载按钮
│   └── hooks/
│       └── bridge.ts            # ⚠️ 仅作参考，未参与编译。实际部署的是 hook-installer.ts 内嵌的模板
├── docs/specs/
│   └── 2026-06-07-ai-session-dashboard-design.md   # 原始设计文档
├── assets/                      # 打包图标（目前为空）
├── dist/                        # 编译产物（勿手动修改）
│   ├── main/                    # tsc 输出（CommonJS）
│   └── renderer/                # Vite 输出
├── tsconfig.json                # 复合根配置（references main + renderer）
├── tsconfig.main.json           # 主进程：target ES2022, module CommonJS
├── tsconfig.renderer.json       # 渲染进程：bundler 模式, noEmit
├── vite.config.ts               # root=src/renderer, outDir=dist/renderer, @shared alias
└── package.json
```

## 数据流

```
Claude Code 触发 hook
  → 执行 ~/.ai-dashboard/hooks/bridge.js（Node.js 脚本）
  → POST http://127.0.0.1:4920/api/event
  → DashboardServer.handleEvent()
      → SessionManager.handleEvent()   # 更新内存会话
      → UsageTracker.recordEvent()     # 累积 token 用量并持久化
      → emit("event", ...)             # 通知主进程
  → main.ts handleServerEvent()
      → webContents.send(SESSION_UPDATED)  # 推送给渲染进程
      → showNotification()                 # macOS 通知
  → React 渲染进程 onSessionUpdated → refreshData()
```

## 关键约定

### 类型与常量位置
- 所有类型、IPC 频道名、API 路由常量都定义在 `src/shared/types.ts`，主进程和渲染进程均从此导入。
- 渲染进程通过 `window.dashboard`（`preload.ts` 注入）访问主进程，**不能**直接 `require` Node 模块。
- IPC 频道字符串必须与 `IPC_CHANNELS` 常量保持一致，不要硬编码字符串字面量。

### 构建系统
- **主进程**：`tsc -p tsconfig.main.json` → `dist/main/`（CommonJS，直接被 Electron 加载）
- **渲染进程**：`vite build` → `dist/renderer/`（ESM bundle）
- `src/hooks/bridge.ts` **未包含**在 tsconfig.main.json 的 `include` 中，不会被编译。
- 开发时运行 `npm run dev`（concurrently 启动 tsc watch + vite dev server）。

### 数据持久化
- 所有持久数据存放在 `~/.ai-dashboard/`：
  - `config.json` — 端口、通知开关、hooksInstalled 标志
  - `usage/usage.json` — DailyUsage 数组（按 `date:model` 键去重）
  - `hooks/bridge.js` — 实际部署的 bridge 脚本
  - `hooks/settings.json.backup` — hook 安装前的 settings.json 备份

### Bridge 脚本的部署方式
`HookInstaller.generateBridgeScript(port)` 内嵌了 bridge 的完整 JS 源码（字符串模板）。
安装时写入 `~/.ai-dashboard/hooks/bridge.js`，端口号直接硬编码在脚本里。
**修改 bridge 逻辑时，必须同时修改 `hook-installer.ts` 中的模板字符串，`src/hooks/bridge.ts` 仅供参考。**

### Claude Code Hook 的数据格式
Claude Code 通过 stdin 传入 JSON，字段名使用 snake_case：
- `session_id`、`cwd`、`tool_name`、`prompt`
- Stop 事件的 token 数据在 `payload.usage.input_tokens` / `payload.usage.output_tokens`（不是 `total_cost_usd`）

## 已知问题（详见 docs/bugs.md）

| # | 严重度 | 模块 | 摘要 |
|---|--------|------|------|
| 1 | 高 | main.ts | `UsageTracker.load()` 未调用，重启后历史用量丢失 |
| 2 | 高 | main.ts | `SessionManager.start()` 未调用，会话不会被清理 |
| 3 | 高 | preload.ts | `jumpToSession` 传 sessionId 而非 projectName，终端跳转失效 |
| 4 | 高 | hook-installer.ts | bridge 模板用 `total_cost_usd` 估算 token 数，应读 `payload.usage` |
| 5 | 中 | UsageSummary.tsx | `usage[0]` 是最旧记录不是今天，显示数据错误 |
| 6 | 中 | App.tsx | `todayTokens` 累加 7 天数据，应只算今天 |
| 7 | 低 | package.json | `setup-hooks` 脚本路径不存在 |
| 8 | 低 | package.json | `electron-store` 依赖未被使用 |
| 9 | 低 | main.ts | 托盘图标不随会话状态变化（缺少 active/alert 状态） |
| 10 | 低 | main.ts | 空闲超时通知逻辑未实现 |
| 11 | 低 | assets/ | 缺少 `icon.icns`，`npm run package` 会失败 |

## 常用命令

```bash
npm run dev          # 开发模式（tsc watch + vite dev server）
npm run build        # 全量构建（renderer + main）
npm start            # 启动已构建的 Electron 应用
npm run package      # 打包为 macOS .dmg（需先 build，assets/icon.icns 必须存在）
```

## 扩展指南

### 新增 Hook 事件
1. 在 `src/shared/types.ts` 添加事件接口并并入 `HookEvent` union
2. 在 `session-manager.ts` 的 `switch` 中处理新事件
3. 在 `hook-installer.ts` 的 `CLAUDE_HOOK_EVENTS` 数组和 `EVENT_TYPE_MAP` 中注册
4. 更新 `generateBridgeScript()` 中的字段映射

### 新增 IPC 频道
1. 在 `IPC_CHANNELS` 中添加常量
2. 在 `preload.ts` 中暴露方法
3. 在 `preload.d.ts` 中添加类型声明
4. 在 `main.ts` 的 `setupIpcHandlers()` 中注册 handler
