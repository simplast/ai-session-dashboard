# Bug 报告

Date: 2026-06-07  
Status: Open

对照设计文档 `docs/specs/2026-06-07-ai-session-dashboard-design.md` 梳理出的现有问题，按严重度排序。

---

## 🔴 高优先级（功能完全失效）

### Bug 1 — `UsageTracker.load()` 从未调用，重启后历史用量归零

**文件**：`src/main/main.ts:303-304`  
**症状**：每次重启应用，usage 数据全部清空，今日 token 计数从 0 开始。  
**原因**：`initialize()` 中只做了 `new UsageTracker()`，但 `load()` 方法（从磁盘恢复数据）从未被 await。

```ts
// main.ts 当前代码
usageTracker = new UsageTracker();   // ❌ load() 未调用

// 修复：在 server.start() 之前加一行
await usageTracker.load();
```

---

### Bug 2 — `SessionManager.start()` 从未调用，会话永不清理

**文件**：`src/main/main.ts:303`，`src/main/session-manager.ts:161`  
**症状**：已结束的会话在内存中永久堆积，永远不会被移除（设计要求 30 分钟后清理）。  
**原因**：`SessionManager.start()` 方法存在但从未在 `main.ts` 中调用。

```ts
// 修复：在 initialize() 中加一行
sessionManager = new SessionManager();
sessionManager.start();   // ← 启动清理定时器
```

---

### Bug 3 — `jumpToSession` 传的是 sessionId，终端跳转完全失效

**文件**：`src/main/preload.ts:11-12`，`src/renderer/App.tsx:65-72`  
**症状**：点击 "Jump →" 按钮后，终端窗口不会被切换。  
**原因**：`App.tsx` 的 `handleJump(sessionId)` 把 **session UUID** 传给 IPC，而 `main.ts` 把它当 `projectName` 直接传给 AppleScript。AppleScript 用 UUID 去匹配 tab 名称，当然找不到。

```ts
// App.tsx:65 当前代码
const handleJump = useCallback(async (sessionId: string) => {
  await d.jumpToSession(sessionId);  // ❌ 传的是 UUID
}, []);

// preload.ts:11
jumpToSession: (sessionId: string) =>
  ipcRenderer.invoke("dashboard:jump-to-session", sessionId),  // ❌ 参数名就是 sessionId

// main.ts:202
ipcMain.handle(IPC_CHANNELS.JUMP_TO_SESSION, (_event, projectName: string) => {
  return jumpToTerminal(projectName);  // ← 期望收到项目名
});
```

**修复**：在 `SessionCard` 中把 `session.projectName`（而非 `session.id`）传给 `onJump` 回调，并相应修改类型签名。

---

### Bug 4 — Bridge 脚本用 `total_cost_usd` 伪造 token 数，实际 token 计数全错

**文件**：`src/main/hook-installer.ts:78-84`  
**症状**：所有 token 用量数据不准确（用费用乘以 1000 估算 inputTokens，outputTokens 硬编码为 0）。  
**原因**：`generateBridgeScript()` 内嵌的模板与 `src/hooks/bridge.ts`（参考版本）逻辑不一致。

```js
// hook-installer.ts 内嵌模板（当前，错误）
if (eventType === "stop" && payload.total_cost_usd !== undefined) {
  event.usage = {
    inputTokens: payload.num_turns ? Math.round(payload.total_cost_usd * 1000) : 0,
    outputTokens: 0,       // ❌ 始终为 0
    model: payload.model || "unknown",
  };
}

// src/hooks/bridge.ts（正确，但此文件从未被部署）
if (payload.usage) {
  event.usage = {
    inputTokens: payload.usage.input_tokens || payload.usage.inputTokens || 0,
    outputTokens: payload.usage.output_tokens || payload.usage.outputTokens || 0,
    model: payload.usage.model || "unknown",
  };
}
```

**修复**：将 `generateBridgeScript()` 中的 stop 事件 usage 解析替换为 `bridge.ts` 中的正确逻辑。

---

## 🟡 中优先级（UI 数据显示错误）

### Bug 5 — `UsageSummary` 读 `usage[0]`（最旧记录），今日用量显示错误

**文件**：`src/renderer/components/UsageSummary.tsx:32`  
**症状**："Today's Usage" 区块显示的是 7 天前的数据，而非今天。  
**原因**：`UsageTracker.getUsage(7)` 返回按日期升序排列的数组，`usage[0]` 是最旧记录；且同一天可能有多条记录（每个 model 一条），应按日期过滤后聚合。

```ts
// 当前代码（错误）
const today = usage[0];   // ❌ 最旧的一条

// 修复：按今日日期过滤并聚合
const todayStr = new Date().toISOString().slice(0, 10);
const todayRecords = usage.filter(u => u.date === todayStr);
const today = todayRecords.reduce(
  (acc, u) => ({
    ...acc,
    inputTokens: acc.inputTokens + u.inputTokens,
    outputTokens: acc.outputTokens + u.outputTokens,
  }),
  { inputTokens: 0, outputTokens: 0 }
);
```

---

### Bug 6 — `App.tsx` 的 `todayTokens` 累加 7 天数据，Header 显示错误

**文件**：`src/renderer/App.tsx:75-77`  
**症状**：Header 显示的 "12.4k tok" 是 7 天总量，不是今天的量。  
**原因**：`usage.reduce(...)` 遍历了全部 7 条记录，没有过滤日期。

```ts
// 当前代码（错误）
const todayTokens = usage.length > 0
  ? usage.reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0)  // ❌ 7天总和
  : 0;

// 修复
const todayStr = new Date().toISOString().slice(0, 10);
const todayTokens = usage
  .filter(u => u.date === todayStr)
  .reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0);
```

---

## 🔵 低优先级（功能缺失 / 环境问题）

### Bug 7 — `setup-hooks` npm script 路径不存在

**文件**：`package.json:15`  
**症状**：`npm run setup-hooks` 直接报 `Cannot find module`。  
**原因**：引用了 `dist/main/hooks/install-hooks.js`，该文件从未存在过。  
**修复**：删除该 script，或改为调用正确的入口（hook 安装已集成在 Electron 主进程里，不需要独立 CLI）。

---

### Bug 8 — `electron-store` 依赖未使用

**文件**：`package.json` dependencies  
**症状**：无运行时影响，但增加了安装体积和潜在的 native rebuild 步骤。  
**原因**：所有持久化改用了 `fs` + JSON 文件，`electron-store` 从未被 import。  
**修复**：`npm uninstall electron-store`。

---

### Bug 9 — 托盘图标不随会话状态变化

**文件**：`src/main/main.ts:295`  
**症状**：不管有没有活跃会话，菜单栏图标始终是同一个静态圆点；设计要求绿点（active）、橙点（alert）三种状态。  
**原因**：`handleServerEvent()` 中没有任何更新 `tray.setImage()` 的逻辑。  
**修复**：在 `handleServerEvent()` 里根据 `sessionManager.getActiveSessions()` 状态调用 `tray.setImage()`。

---

### Bug 10 — 空闲超时通知未实现

**文件**：`src/main/main.ts`  
**症状**：会话空闲 10 分钟后不会推送通知（设计文档明确要求此功能）。  
**原因**：`AppConfig` 里有 `idleTimeoutMinutes` 字段，但 `main.ts` / `session-manager.ts` 中没有任何相关定时器或触发逻辑。  
**修复**：在 `SessionManager.cleanup()` 中，将状态从 active → idle 的同时 emit 一个事件，供 `main.ts` 监听并发送通知。

---

### Bug 11 — `assets/icon.icns` 缺失，`npm run package` 必然失败

**文件**：`package.json` build config，`assets/`（目录为空）  
**症状**：`npm run package` 会因找不到图标文件而中止。  
**原因**：`electron-builder` 配置指向 `assets/icon.icns`，但 `assets/` 目录为空。  
**修复**：提供一个 1024×1024 的 PNG，用 `iconutil` 或在线工具转为 `.icns` 放入 `assets/`。

---

### Bug 12 — `src/hooks/bridge.ts` 是死文件

**文件**：`src/hooks/bridge.ts`，`tsconfig.main.json`  
**症状**：修改 `bridge.ts` 不会影响实际部署的 bridge 脚本（容易造成误解）。  
**原因**：`tsconfig.main.json` 的 `include` 只覆盖 `src/main/**/*` 和 `src/shared/**/*`，`bridge.ts` 不在编译范围内；实际部署的 bridge 是 `hook-installer.ts` 中的内嵌字符串模板。  
**修复**：在文件顶部加注释说明其为参考文件，或将其合并进 `hook-installer.ts` 避免两处维护。

---

## 汇总

| # | 严重度 | 模块 | 一句话摘要 |
|---|--------|------|-----------|
| 1 | 🔴 高 | `main.ts` | `UsageTracker.load()` 未调用，重启丢失历史用量 |
| 2 | 🔴 高 | `main.ts` | `SessionManager.start()` 未调用，会话不清理 |
| 3 | 🔴 高 | `preload.ts` / `App.tsx` | Jump 传 sessionId 而非 projectName，终端跳转失效 |
| 4 | 🔴 高 | `hook-installer.ts` | Bridge 模板用 cost 估算 token，数据全错 |
| 5 | 🟡 中 | `UsageSummary.tsx` | `usage[0]` 是最旧记录，今日用量显示错误 |
| 6 | 🟡 中 | `App.tsx` | `todayTokens` 累加 7 天，Header 数字错误 |
| 7 | 🔵 低 | `package.json` | `setup-hooks` 脚本路径不存在 |
| 8 | 🔵 低 | `package.json` | `electron-store` 依赖未使用 |
| 9 | 🔵 低 | `main.ts` | 托盘图标不随会话状态变化 |
| 10 | 🔵 低 | `main.ts` | 空闲超时通知未实现 |
| 11 | 🔵 低 | `assets/` | 缺少 `icon.icns`，打包必然失败 |
| 12 | 🔵 低 | `src/hooks/bridge.ts` | 死文件，从未编译或部署 |
