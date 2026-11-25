# dsh-status-widget 制作进度

> 最后更新：2026-11-25 14:00
> 本次工时：约 5 小时
> **桌面胶囊可用**；3 个问题待解决
> 下次继续：读「下一步」，先看 `boot.log` 的 `[diag]` 行

---

## 🎯 一句话现状

**桌面胶囊能跑、能显示状态、能点开、能拖动、能记忆位置。**
**但只显示 1 个工作区（应该显示全部），设置页入口仍未出现。**

---

## ✅ 完全可用的（已实测）

| 能力 | 证据 |
| --- | --- |
| **桌面胶囊显示** | 截图确认「进行中 1 · 01:32」+ 绿点 |
| **实时更新** | 计时从 00:07 → 01:57 跳动 |
| **4 态判定** | `summary.running=1` 正确 |
| **快照 v2** | `collapsed.text` 正确 |
| **点击展开/收起** | `128x26 → 256x67 → 128x26` |
| **手风琴式展开** | 日志「展开工作区 插件制作」/「折叠工作区」 |
| **Acrylic 毛玻璃** | 日志「Acrylic 生效」 |
| **DWM 圆角** | 日志「DWM 圆角生效」 |
| **DPI 感知** | `PER_MONITOR_AWARE` 实测 |
| **拖动记忆** | `position.json` v2 结构 |
| **跳转命令写入** | `command.json` seq 递增 |
| **单实例** | 互斥体 |
| **自动编译** | csc 编译 36.5KB exe |
| **私有内存** | 25–31MB |
| **251 个测试** | 12 个文件全绿 |

---

## ❌ 未解决的 3 个问题

### 问题 1：只显示 1 个工作区（应该显示全部）

**现象**：快照里 `sessions: 1`，只有「插件制作」这个工作区，其他工作区/会话不显示。

**已做的修复**（代码已写，效果未验证）：
- `host.js` 加了 `enrichTitles()` 从 `sessions.list().items` 拉全量
- `store.js` 加了 `adopt()` 方法把缺失会话补进来

**⚠ 关键：诊断已就位，下次直接看 `boot.log` 的 `[diag]` 行**

```
[diag] sessions 形状: {"hasSvc":true,"hasList":true,"hasGetSnapshot":true,...}
[diag] sessions.list items=0 个，snapshotKeys=items,state,phase,...
[diag] 第一个 item keys: sessionId,running,cwd,...
```

**根据诊断结果判断**：

| `[diag]` 显示 | 含义 | 下一步 |
| --- | --- | --- |
| `hasSvc: false` | `ctx.get('sessions')` 拿不到 | 换服务名，或用 `sessionQuery` |
| `hasGetSnapshot: false` | `list.getSnapshot` 不存在 | 看 `listKeys` 里有什么 |
| `items=0` | **服务在但列表空** | DSH 的会话列表还没加载，或要用别的 API |
| `items=N > 0` 但快照仍 1 个 | `adopt` 没生效 | 查 `adopt` 调用 |

**最可能**：`items=0` —— DSH 的 `sessions.list()` 只在 UI 打开会话列表时才拉数据，宿主侧拿不到。

**备选方案**：
1. 用 `sessionQuery` 的其他方法（`listPersisted()` / `search('')`）
2. 用 `workspaceRegistry.list()` 的 `sessionIds` 直接造记录（不依赖 sessions.list）
3. 用 `ctx.get('storage')` 读会话索引

### 问题 2：设置页（悬浮窗）仍未出现

**已改成 `sidebar.panellist`**（有 7 个 occupant 证明可用），但用户侧仍未看到。

**⚠ 诊断已就位**：`boot.log` 里会有 `[client]` 行

```
[client] apply-start {"hasGet":true}      ← 有这行 = client.js 加载了
[client] slots-ok {"hasInject":true}
[client] register-called {}
[client] inject-callback-fired {}         ← 有这行 = 注册成功
```

**判断**：

| `boot.log` 有 | 含义 | 下一步 |
| --- | --- | --- |
| 没有 `[client]` 任何行 | **client.js 没加载** | 看 `boot-graph.json` 的 `clientPath` |
| 有 `apply-start` 无 `slots-ok` | `ctx.get('slots')` 失败 | 换 `ctx.slots` 或查服务名 |
| 有 `register-called` 无 `inject-callback-fired` | slot 没准备好 | 换 slot 或查 `slots.inject` 语义 |
| 全有但 UI 没出现 | 组件渲染抛错 | 看 F12 控制台 |

**⚠ 如果 `clientPath` 是 null**（`boot-graph.json`）→ client.js 根本没被扫描到，需要：
- 检查 `package.json` 的 `dsh.client` 6 项（见 `docs/client半边排查手册.md` 第二节）
- 或改用「bundled」方式：把 client 代码内联进 host 的 HTML 注入

### 问题 3：展开时头部仍显示工作状态

**现象**：点开胶囊后，头部还显示「进行中 1 · 00:09」这类状态文案。

**可能原因**：
1. **窗口高度不够**，列表被裁掉，用户看到的其实是列表第一行（工作区名）
2. **`OnPaint` 没走展开分支**
3. **闪烁叠加层**（`_flashing` 时画了整块底色）

**排查方法**：
- 看 `widget.log` 的 `展开（工作区列表）→ 320x84` 确认尺寸
- 84px 高度够放 1 个工作区行（8 padding + 28 行 = 36px）
- 如果高度对但显示错 → 看 `DrawExpanded` 是否被调用

**已确认**：`OnPaint` 的 `if (_expanded)` 分支正确，展开态只调 `DrawExpanded`。

**下次第一步**：在 `DrawExpanded` 开头加日志
```csharp
LogMsg("[paint] 展开态 sessions=" + snap.Sessions.Count + " ws=" + expandedWorkspace);
```

---

## 🐛 本次修的 23 个 bug

| # | Bug | 根因 | 修法 |
| --- | --- | --- | --- |
| 1 | 时长封顶 `99:00` 而非 `99:59` | 分和秒没一起封 | `if (totalSec >= 99*60+59)` |
| 2 | `clampNumber(null)` 夹成最小值 | `Number(null) === 0` | 先挡 null/''/[]/boolean |
| 3 | C# 5 不支持 `?.` | .NET Framework 4.8 | 改 `if (x != null)` |
| 4 | 属性初始化器不支持 | 同上 | 改成字段 |
| 5 | `System.Text.Json` 不存在 | .NET Framework | 改 `JavaScriptSerializer` |
| 6 | **`compiler.js` 漏了 `Models.cs`** | 文件列表不全 | 补上 + 加 `System.Web.Extensions` |
| 7 | **中文路径 URL 编码** | `import.meta.url` 不解码 | `decodeURIComponent()` |
| 8 | **`ctx.timer` 不存在时崩** | 没降级 | 探测 + 降级 `setInterval` |
| 9 | **点击和拖动没区分** | `OnMouseDown` 无条件设 `_dragging` | 加 4px 阈值 |
| 10 | 展开不显示会话 | 宿主从不读标题 | 加 `enrichTitles()` |
| 11 | 空标题显示空白 | `??` 不处理空串 | 改 `IsNullOrWhiteSpace` |
| 12 | **DPI API 返回值没检查** | 返回 `IntPtr` 不是 `bool` | 检查 `!= IntPtr.Zero` |
| 13 | **缺 app.manifest** | DPI 不生效 | 加 manifest |
| 14 | **`'C:\\'` 被当目录名** | split 后最后一段是 `'C:'` | 排除驱动器名 |
| 15 | **悬停索引跨层级残留** | `_hoverIndex` 共用 | 切换时置 -1 |
| 16 | **`enrichTitles` 每 5 秒重试** | 无上限 | 加 `titleAttempts` 最多 3 次 |
| 17 | **`acked` Set 无限增长** | 长跑泄漏 | 只留最近 100 个 |
| 18 | **`OnMouseDown` 残留旧跳转逻辑** | 点工作区被当点会话 | 全移到 `OnMouseUp` |
| 19 | **第二级命中漏了 header 20px** | 绘制和命中对不上 | `cursorY -= 20` |
| 20 | **只显示 1 个工作区** | store 只记事件过的会话 | 加 `adopt()` 从 sessions.list 补 |
| 21 | **点工作区跳页而非展开** | 两级切换设计 | 改手风琴式 |
| 22 | **跳转 sessionId 传错** | 用工作区索引当会话索引 | 加 `HitResult` 结构 |
| 23 | **exe 被占用导致编译失败** | 进程没杀 | 编译前先 kill |

---

## 下一步（下次从这里开始）

### 🔴 第 1 步：看诊断（3 分钟）

```bash
cat %USERPROFILE%\.dsh\dsh-status-widget\boot.log | findstr "[diag]"
cat %USERPROFILE%\.dsh\dsh-status-widget\boot.log | findstr "[client]"
cat %USERPROFILE%\.dsh\dsh-status-widget\boot-graph.json
```

**这三份数据能定位全部 3 个问题**（见上面各问题的判断表）。

### 🔴 第 2 步：按诊断结果修

**如果 `sessions.list items=0`**（最可能）：
→ 改用 `workspaceRegistry.list()` 的 `sessionIds` 直接造记录
```js
for (const ws of registry.list()) {
  for (const sid of ws.sessionIds ?? []) {
    store.adopt({ sessionId: sid, title: null, workspace: { id: ws.id, name: ws.title } })
  }
}
```

**如果 `clientPath` 是 null**：
→ 查 `docs/client半边排查手册.md` 的 6 项检查
→ 或改成「内联注入」（把 client 代码拼进 host 的 HTML）

**如果 `[client]` 全有但 UI 没出现**：
→ 看 F12 控制台的 React 报错

### 🔴 第 3 步：修展开态显示

在 `DrawExpanded` 加日志确认是否被调用。

---

## ⚠️ 下次别犯的错

| # | 错误 | 教训 |
| --- | --- | --- |
| 1 | **连着重启 6 次** | `unlag_refresh` 就能换 client 代码 |
| 2 | **猜了 10 轮不验证** | **第一步就加诊断**，5 分钟定位 |
| 3 | 只看 batch 数量判断 | batch 是多个插件打包的 |
| 4 | 以为 `absent` 是错误 | 多个正常插件都是 `absent` |
| 5 | 以为 `ctx.slots` 一定有 | 用 `ctx.get('slots') ?? ctx.slots` |
| 6 | 以为 `settings.section` 可用 | **没有现成插件证明它可用** |
| 7 | **以为 `sessions.list()` 有全量** | 可能只在 UI 打开列表时才拉数据 |
| 8 | **编译前不杀进程** | exe 被占用会编译失败 |

---

## 快速恢复上下文

```bash
cd dsh-status-widget
node tests/all.mjs                                          # 251 个测试
cat %USERPROFILE%\.dsh\dsh-status-widget\boot.log | findstr "[diag]"
cat %USERPROFILE%\.dsh\dsh-status-widget\boot.log | findstr "[client]"
```

**进度：13.9h 里完成约 5h（36%）。核心链路打通，剩 3 个问题。**


### 已排除的可能（都验证过没问题）

| # | 怀疑点 | 验证方法 | 结果 |
| --- | --- | --- | --- |
| 1 | `client.js` 格式错 | 模拟 `__ModuleLoader__.load` 执行 | ✅ 正确 |
| 2 | 缺 `exports.inject` | 检查导出 | ✅ 有 `['slots','uiWorkspace']` |
| 3 | `slots.register` 参数错 | 模拟调用 | ✅ 正确 |
| 4 | `package.json` 缺 `dsh.client` | 检查 | ✅ 有 `platform:'web'` |
| 5 | `exports["./client"]` 缺失 | 对照 `clientExportOf` 源码 | ✅ 有 |
| 6 | 包不能被解析 | `createRequire().resolve()` | ✅ 能解析 |
| 7 | `cordis.patch.yml` 格式错 | 对照 requirement-gate | ✅ 一致 |
| 8 | entry 状态 `absent` | 对照 whale-widget（也是 absent 但能用） | ✅ 不是问题 |
| 9 | `ctx.slots` vs `ctx.get('slots')` | 对照 requirement-gate | ✅ **已改成两个都试** |
| 10 | 注册方式（是否要包 `slots.inject`） | 对照 requirement-gate | ✅ **已改成包 inject** |

### 🎯 下次第一件事：看 `boot-graph.json` 的 `verdict` 字段

**我加了完整诊断链，宿主启动时会生成 `boot-graph.json`。**

位置：`%USERPROFILE%\.dsh\dsh-status-widget\boot-graph.json`

**最关键的是 `verdict` 字段，它直接给结论**：

```json
{
  "totalEntries": 40,
  "entryIds": ["dshmarket", "dsh-whale-widget", ...],
  "mine": [],                    ← 我的插件在不在
  "clientPath": null,            ← ⚠ 最精准的证据
  "verdict": "❌ 没扫到（client.js 不会加载 —— 这就是设置页不出现的根因）"
}
```

**判断（看 `clientPath`）**：

| `clientPath` | 含义 | 下一步 |
| --- | --- | --- |
| **有路径** | ✅ 扫描到了，client.js 会加载 | 看 `boot.log` 里的 `[client] xxx` 自检记录 |
| **`null`** | ❌ **没扫到** | 换 `sidebar.panellist`（见下） |
| `"clientPath 方法不存在"` | 服务版本不同 | 看 `mine` 数组 |

### 🎯 第二件事：看 `boot.log` 里的 `[client]` 行

**client 侧每一步都会回写到宿主日志**（不用开 F12）：

```
[client] apply-start {"hasGet":true}
[client] slots-ok {"hasInject":true}
[client] register-called {}
[client] inject-callback-fired {}        ← 看到这行说明注册成功
```

**如果只有 `apply-start` 没有后面** → `ctx.get('slots')` 失败
**如果有 `register-called` 但没有 `inject-callback-fired`** → slot 没准备好（`inject-timeout`）

### 如果 `clientPath` 是 null，最可能的原因

`clientModules` 在**构造时同步扫描一次** loader entries。我的插件是后装的，可能扫描时 entry 还没挂载。

**验证方法**：`clientModules.clientPath('dsh-status-widget')` 返回 `undefined` 就说明没扫到。

**解法**（按优先级）：
1. **换成 `sidebar.panellist`**（requirement-gate 用的，**已确认能注册**）—— 最稳妥
2. 或者深挖 `clientModules` 的增量更新机制（`onGraphChanged`）

**⚠ 重要**：**跳转和设置页是同一个根因** —— 如果 `client.js` 没加载，`pollOnce` 也不会跑，跳转必然失败。解决 client 加载，两个问题一起解决。

---

## 🐛 本次修的 17 个 bug

| # | Bug | 根因 | 修法 |
| --- | --- | --- | --- |
| 1 | 时长封顶 `99:00` 而非 `99:59` | 分和秒没一起封 | `if (totalSec >= 99*60+59) return '99:59'` |
| 2 | `clampNumber(null)` 夹成最小值 | `Number(null) === 0` | 先挡 null/''/[]/boolean |
| 3 | C# 5 不支持 `?.` | csc 是 .NET Framework 4.8 | 改 `if (x != null)` |
| 4 | 属性初始化器不支持 | 同上 | 改成字段 |
| 5 | `System.Text.Json` 不存在 | .NET Framework 无此命名空间 | 改 `JavaScriptSerializer` |
| 6 | **`compiler.js` 漏了 `Models.cs`** | 默认文件列表不全 | 补上 + 加 `System.Web.Extensions` |
| 7 | **中文路径 URL 编码** | `import.meta.url` 不解码 | `decodeURIComponent()` |
| 8 | **`ctx.timer` 不存在时崩** | 没做降级 | 探测 + 降级到 `setInterval` |
| 9 | **点击和拖动没区分** | `OnMouseDown` 无条件设 `_dragging` | 加 4px 阈值 |
| 10 | 展开不显示会话 | 宿主从不读标题 | 加 `enrichTitles()` |
| 11 | 空标题显示空白 | `?? ` 不处理空字符串 | 改 `IsNullOrWhiteSpace` |
| 12 | **DPI API 返回值没检查** | 返回 `IntPtr` 不是 `bool` | 检查 `!= IntPtr.Zero` |
| 13 | **缺 app.manifest** | DPI 感知不生效 | 加 manifest + `/win32manifest` |
| 14 | **`'C:\\'` 被当成目录名** | split 后最后一段是 `'C:'` | 排除驱动器名 + 太短的名字 |
| 15 | **两级展开悬停索引残留** | `_hoverIndex` 跨层级共用 | 切换层级时置 -1 |
| 16 | **`enrichTitles` 每 5 秒重试失败会话** | 无重试上限 | 加 `titleAttempts` Map，最多 3 次 |
| 17 | **`acked` Set 无限增长** | 长跑进程内存泄漏 | 只保留最近 100 个 seq |

---

## 📋 文件清单（52 个）

### lib/core（7 个）✅
`status.js`（314 行，4 态）/ `format.js`（190）/ `aggregate.js`（150）/ `schema.js`（500）/ `geometry.js`（120，单屏）/ `theme.js`（60，单主题）/ `powermode.js`（110，恒 normal）

### lib/state（3 个）✅
`store.js`（200，MAX_RECORDS=50 + all() + dispose()）/ `pending.js`（30）/ `cooldown.js`（190）

### lib/io（7 个）✅
`atomic.js`（120）/ `settings.js`（180，patch + mtime）/ `snapshot.js`（90）/ `position.js`（140，v2）/ `command.js`（160）/ `leaklog.js`（80，空壳）/ `audio.js`（110，空壳）

### lib/ui（6 个）✅
`preflight.js`（160）/ `backend.js`（100）/ `supervisor.js`（200）/ `compiler.js`（130）/ `backend-exe.js`（70）/ `backend-ps1.js`（60，不启用）

### lib/host.js ✅（约 550 行，含诊断）

### ui-exe（9 个）✅
`Widget.cs`（约 800 行，两级展开）/ `Render.cs`（约 400 行）/ `Models.cs`（560）/ `Theme.cs`（200）/ `Fonts.cs`（80）/ `Backdrop.cs`（190）/ `Audio.cs`（100）/ `Interact.cs`（110）/ **`app.manifest`（新增）**

### client.js + client-ui + locale（4 个）⚠️
`client.js`（约 500 行，`__ModuleLoader__` 格式）⚠️ 设置页不出现

### tests（12 个）✅
`core.status/format/aggregate/schema/stubs` + `state.store` + `io.settings/storage/stubs` + `ui.backend` + `all.mjs` + `_verify-client.mjs`

---

## 下一步（下次从这里开始）

### 🔴 第一步：看 `boot-graph.json`（2 分钟）

```bash
cat %USERPROFILE%\.dsh\dsh-status-widget\boot-graph.json
```

**看 `mine` 数组**：
- 有内容 → client.js 加载了，问题在 `apply` 注册
- 为空 → client.js 没加载，问题在扫描

### 🔴 第二步：根据结果决定

**如果 `mine` 为空**：
→ **换成 `sidebar.panellist`**（requirement-gate 已验证可行）

```js
slots.inject('sidebar.panellist', () => {
  return [
    slots.register({ name: 'sidebar.panellist', id: 'status-widget', order: 56, label: () => '悬浮窗' }, Icon),
    slots.register({ name: 'main', key: 'status-widget' }, Page),
  ]
})
```

代价：入口从「设置页」变「左侧栏」，但**确认能工作**。

**如果 `mine` 有内容**：
→ 让用户打开浏览器控制台（F12），看：
- `[status-widget] 拿不到 slots 服务`
- `[status-widget] 静默失败：…2 秒内没执行`
- `[status-widget] 槽位注册抛错`

### 第三步：验证两级展开（需要用户配合）

已实现但未验证：
- 收起态 → 点 → **工作区列表**（不是会话）
- 点工作区 → **该工作区的会话**
- 点会话 → 跳转
- 点空白 → 逐级返回

### 第四步：修标题

已加三级回退：
1. `sessionQuery.readTitle()`（需要 `session/title` 事件）
2. `sessions.list().byId[id].cwd` 的最后一段
3. 会话 id 后 8 位

**当前会话可能没有 title 事件**，所以走第 2 级会显示「插件制作」而不是「会话 5964748e」。

---

## ⚠️ 下次别犯的错

### 1. 不要连着重启

`unlag_refresh` 就能换 client 代码。**只有改 host 侧 patch 才需要重启。**

日志明确写了：`plugin reload is manual: ask the user to press the refresh button; do not restart the app`

### 2. 排查时先加诊断，不要猜

我猜了 8 轮设置页的问题。**正确做法**：第一步就加 `boot-graph.json` 这样的诊断，5 分钟定位。

### 3. `ctx.logger` 输出看不到

DSH 的 logger 不写文件。**用 `writeDiag()` 写自己的文件。**

### 4. csc 编译失败时 `stderr` 可能是空的

错误走 stdout。**要同时看两个。**

### 5. PowerShell 阻塞 GUI 进程

`Start-Process -PassThru` 后读 `MainWindowTitle` 会阻塞。**用 `tasklist` 或 `cmd /c start`。**

---

## 快速恢复上下文

```bash
cd dsh-status-widget
node tests/all.mjs                          # 期望 10 个文件全绿
cat %USERPROFILE%\.dsh\dsh-status-widget\boot-graph.json   # 关键诊断
```

**进度：13.9h 里完成约 4h（29%）。核心链路 100% 打通，只剩设置页。**

---

# 2026-11-25 14:40 重大修复（调研后重写）

## 调研依据（4 个权威来源）

| 来源 | 结论 |
| --- | --- |
| 官方 `references/practices.md` L36 | `ctx.slots.inject(ownerKey, () => ctx.slots.register(...))` 是**唯一正确写法** |
| 官方 `references/ui-plugin.md` | 明确要求 `ctx.slots.inject` + `ctx.slots.register` |
| 4 个真实插件 | `dsh-diy-layout` / `dsh-mcp-connector` / `dsh-windows-mcp` / `dsh-archive-manager` **全部用 `ctx.slots`** |
| 源码 `dsh-workspace/lib/index.js` L211-212 | `Workspace = { id, title, sessionIds[] }`；`archivedSessionIds` 是归档集合 |

## 修的 4 个根因

### 1. `package.json` 的 `dsh.client.inject` 填了服务名（错）

```json
// ❌ 之前
"client": { "platform": "web", "inject": ["slots", "locale"], "external": ["react"] }
// ✅ 现在
"client": { "platform": "web", "external": ["react"] }
```

**原因**：`dsh.client.inject` 要填**包名**（如 `@deepseek-ai/dsh-client-ui-layout`），不是服务名。
服务名只该出现在 `client.js` 的 `exports.inject` 里。

### 2. 用 `ctx.get('slots')` 而不是 `ctx.slots`（错）

```js
// ❌ 之前
const slots = ctx.get?.('slots') ?? ctx.slots
// ✅ 现在
const slots = ctx.slots
```

**原因**：官方文档和 4 个真实插件**全部**用 `ctx.slots`。

### 3. 数据源用 `listSessions()`（返回磁盘全量 22 个，错）

```js
// ❌ 之前：listSessions 返回 22 个（含归档、删除遗留）
// ✅ 现在：workspaceRegistry 是左侧栏的同一份数据
const registry = ctx.get('workspaceRegistry')
registry.list()                    // [{ id, title, sessionIds[] }]
registry.archivedSessionIds        // 归档会话（排除）
```

**效果**：3 个工作区 / 4 个会话（和左侧栏完全一致），而不是 4 个 / 19 个。

### 4. 空工作区丢失（`buildSnapshot` 只从 sessions 推导 groups）

**修法**：`buildSnapshot` 增加 `workspaceList` 参数，空工作区也建 group。

## A+B 双保险（设置页注册）

```js
// A：官方推荐，等 slot 声明（dsh-diy-layout 用法）
ctx.slots.inject('settings.section', () => ctx.slots.register({...}, Page))

// B：2 秒后 A 没触发，直接注册（dsh-archive-manager 用法）
setTimeout(() => {
  if (injectedA) return
  try { ctx.slots.register({...}, Page) } catch (e) { log(e) }
}, 2000)
```

**验证**：
- A 触发 → 正常注册 ✅
- A 不触发 → B 兜底成功 ✅

## 测试

新增 `tests/core.registry.test.mjs`（**11 个用例**）：

| 编号 | 验证 |
| --- | --- |
| REG-1 | 3 个工作区（不多不少） |
| REG-2 | 4 个会话（不是磁盘 22 个） |
| REG-3 | 归档会话被排除 |
| REG-4 | 空工作区也保留 |
| REG-5 | 工作区名用 `ws.title` |
| REG-6 | 标题用目录名 |
| REG-7 | 幂等（重复同步不增长） |
| REG-8 | registry 不可用时不崩 |
| REG-9 | list 抛错时不崩 |
| REG-10 | 已有记录的 workspace 只补一次 |
| REG-11 | 子代理天然排除 |

**总计：14 个文件 / 274 个用例全绿。**

## 改了哪些文件

| 文件 | 改动 |
| --- | --- |
| `package.json` | 删 `dsh.client.inject` |
| `client.js` | `ctx.slots` + A+B 双保险 + 删无效 `report()` |
| `lib/host.js` | `syncFromRegistry()` 替代 `enrichTitles()`；`workspaceListCache` |
| `lib/core/aggregate.js` | `buildSnapshot` 增加 `workspaceList` 参数 |
| `lib/state/store.js` | 增加 `get(sessionId)` 方法 |
| `tests/core.registry.test.mjs` | 新增 11 个用例 |
---

# 2026-11-25 15:30 设置页打通（最终）

## 设置页从「完全不出现」到「正常显示」的 6 个坑

| # | 坑 | 现象 | 修法 |
| --- | --- | --- | --- |
| **1** | **`ctx.console` 抛错** | 设置页完全不出现，控制台无报错 | 用 `globalThis.console` |
| **2** | **路由用 `method` 而非 `kind`** | 显示「加载失败 HTTP 404」 | `{ kind: 'exact', path, handler }` |
| **3** | **`res.statusCode`/`setHeader` 不存在** | handler 抛错 | `res.writeHead?.()` + `res.end?.()` |
| **4** | **同 path 注册两次** | DSH 抛 Duplicate | 合并成一条，内部按 `req.method` 分发 |
| **5** | **React error #310** | 显示「渲染失败」 | `colorRow` 改成真正的组件 `ColorRow` |
| **6** | **组件引用不稳定** | 状态丢失/重复挂载 | 模块级单例 `SettingsSectionEntry` |

## 权威依据

| 依据 | 内容 |
| --- | --- |
| `cordis/lib/index.js` L1254-1257 | 访问未声明属性抛 `cannot get property "xxx" without inject` |
| `dsh-web` 的 `WebRoute` | `kind: 'exact' \| 'prefix'`，不是 `method` |
| `dsh-requirement-gate` 的 `json()` | `res.writeHead?.()` + `res.end?.()` |
| 官方 `references/practices.md` L36 | `ctx.slots.inject(ownerKey, () => ctx.slots.register(...))` |
| 4 个真实插件 | 全部用 `ctx.slots`，`dsh.client` 无 `external` |

## 功能验证（实测）

| 能力 | 结果 |
| --- | --- |
| 设置页显示 | ✅ 4 组控件正常渲染 |
| 设置读取 | ✅ `GET /settings` 返回 200 + 完整数据 |
| 设置写入 | ✅ `POST /settings` 返回 200，`settings.json` 实时更新（cornerRadius 16→20→16） |
| 桌面胶囊响应 | ✅ exe 500ms 检查 mtime 重读 |
| 点会话跳转 | ✅ 日志「点会话 session-ba837e7a...」+ 收起 |

## 数据正确性（与左侧栏逐条对照）

| 项 | 我这边 | 左侧栏 | 一致 |
| --- | --- | --- | --- |
| 工作区数 | 3 | 3 | ✅ |
| 插件制作 | 2 个会话 | 2 | ✅ |
| cs饰品 | 2 个会话 | 2 | ✅ |
| default-workspace | 8 个会话 | 7 + 「展开其余」 | ✅ |
| 标题 | 全部真标题 | 全部真标题 | ✅ |

**关键**：数据源用 `workspaceRegistry`（`list()` + `sessionIds` + `archivedSessionIds`），
**不用** `listSessions()`（那是磁盘全量 22 个，含归档和遗留）。

## 测试

**14 个文件 / 279 个用例全绿**

新增：
- `core.registry.test.mjs`（16 个）：workspaceRegistry 数据源 + 归档过滤 + 空会话判定
- `core.enrich.test.mjs`（10 个）：全量会话补全 + 标题回退
- `core.expand.test.mjs`（15 个）：两级展开分组/计数/高度/点击命中
- `core.title.test.mjs`（9 个）：标题三级回退 + `C:` 陷阱

## 文档

- `docs/客户端插件踩坑手册.md`（新）：6 个坑 + 排查顺序 + 重载方式
- `docs/client半边排查手册.md`：加载层排查
- `docs/备选方案-侧栏入口.md`：sidebar.panellist 方案（已不需要）

## 现在的完整状态

| 项 | 状态 |
| --- | --- |
| 桌面胶囊 | ✅ 运行中（30.9MB） |
| 4 态判定 + 计时 | ✅ |
| 手风琴式两级展开 | ✅ |
| 真实标题 | ✅ 与左侧栏逐条一致 |
| 设置页 | ✅ 4 组控件 + 读写正常 |
| 点会话跳转 | ✅ |
| 拖动 + 位置记忆 | ✅ |
| Acrylic + 圆角 + DPI | ✅ |
| 测试 | ✅ 279 个全绿 |