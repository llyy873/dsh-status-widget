# DSH 升级适配指南

> 本插件与 DeepSeek Harness 的内部 API 有耦合。DSH 升级后若功能异常，按本指南排查。

## 一、快速判断：是不是 DSH 升级导致的？

### 1. 看 boot.log 的自检行

```
%DSH_HOME%/dsh-status-widget/boot.log
```

搜索 `[selfcheck]`：

```
[selfcheck] DSH=0.2.3 tested=0.2.2-rc.5 ⚠版本不一致   ← 版本变了
[selfcheck] service workspaceRegistry: ok
[selfcheck] service sessionQuery: ok
[selfcheck] service agents: MISSING                  ← 服务没了
[selfcheck] event agentStatus = agent/status
[selfcheck] optional-dep archive-manager(收藏星标): MISSING（星标不显示，其它功能正常）
```

**判读**：
- `⚠版本不一致` → DSH 升级了，需要验证
- `service xxx: MISSING` → 该服务被改名/删除，对应功能会失效
- `event xxx` 行 → 确认事件名是否还是这些

### 2. 看 widget.log

```
%DSH_HOME%/dsh-status-widget/widget.log
```

搜 `异常` / `失败` / `Exception`。

---

## 二、所有 DSH 耦合点（升级时逐个核对）

**全部集中在 `lib/dsh-adapter.js`（139 行）** —— 这是设计上的隔离层，升级只改这一个文件。

### 2.1 事件名（`EVENTS` 常量，L17-24）

| 键 | 值 | 用途 |
| --- | --- | --- |
| `agentStatus` | `agent/status` | agent 状态变化（核心） |
| `agentError` | `agent/error` | agent 报错 |
| `sessionEvent` | `session/event` | 会话事件 |
| `agentDisposed` | `agent/disposed` | agent 销毁 |
| `approvalRequest` | `approval/request` | 待审批（卡住态） |
| `questionRequest` | `user-questions/request` | 待回答（卡住态） |

**DSH 改了事件名** → 改这里。改完重启插件，看 boot.log 的 `event` 行确认。

### 2.2 事件 payload 字段（`statusOf` / `requestOf` / `agentIdOf`）

```js
statusOf(payload)   // 兼容 payload.status / payload.state
requestOf(payload)  // payload.request
agentIdOf(agent)    // 兼容 string / {id} / {sessionId} / {session:{id}}
```

**DSH 改了字段名** → 在对应函数里加 `??` 兜底。

### 2.3 服务（`ctx.get(key)`）

| 服务 | 用途 | 缺失后果 |
| --- | --- | --- |
| `workspaceRegistry` | 工作区列表 + 归档集合 | **核心失效**（拿不到会话） |
| `sessionQuery` | 会话标题 | 标题显示「未命名会话」 |
| `agents` | agent 状态 | 状态不准 |
| `sessions` | 会话列表 | 降级到 registry |

**全部经 `safeGet()` 容错**，缺失返回 `null`，调用方降级。

### 2.4 订阅机制（`onEvent`）

```js
ctx.effect(() => ctx.on(name, handler))
```

**DSH 改了订阅 API** → 改 `onEvent()` 一个函数。

> **⚠ 本节仅适用于 `main`（星标版）。`plain`（原版）分支已移除星标功能，可跳过。**

### 2.5 可选依赖：收藏星标

```js
FAVORITES_FILE = ~/.dsh/storages/archive_manager_favorites.json
```

依赖第三方插件 `@michengai/dsh-archive-manager`。
**它改了 storage domain 名 / 字段名** → 改 `FAVORITES_FILE` 和 `raw?.global?.favoriteSessionIds`。

缺失时**只丢星标**，其它功能正常。

### 2.6 版本号读取（`readDshVersion`）

依次尝试：`DSH_INSTALL_DIR` env → `cwd` 上溯 → `DSH_HOME` → 已知安装路径。
读 `runtime/primary-runtime/runtime.json` 的 `desktopVersion`。

**DSH 改了 runtime.json 位置/字段** → 改这里（只影响自检显示，不影响功能）。

---

## 三、升级后的标准检查流程

```powershell
# 1. 更新版本标记
#    改 lib/dsh-adapter.js 的 TESTED_DSH_VERSION
#    改 package.json 的 dsh.testedVersion

# 2. 跑测试
cd <插件目录>
node tests/all.mjs

# 3. 重启插件（禁用→启用），看自检
Get-Content "$env:USERPROFILE\.dsh\dsh-status-widget\boot.log" | Select-String 'selfcheck'

# 4. 手工验收清单
#    □ 胶囊出现，显示状态（进行中/卡住/完成）
#    □ 点击展开，看到工作区 + 会话列表
#    □ 状态点颜色正确（绿=进行中 / 琥珀=卡住 / 红=完成）
#    □ 星标显示（若装了 archive-manager）
#    □ 点击状态段能筛选
#    □ 贴边隐藏/弹出正常
#    □ 任务完成时有声音 + 状态点闪烁
#    □ 设置页能打开
```

---

## 四、客户端半边（client.js）的 DSH 耦合

`client.js` 用 `__ModuleLoader__.load({id, factory})` 注册。
**DSH 改了 ModuleLoader 协议** → 设置页不显示。

排障见 [客户端插件踩坑手册.md](./客户端插件踩坑手册.md)。

开启深度诊断（会写 boot-graph.json / bundle-dump.js）：

```powershell
$env:DSH_STATUS_WIDGET_DIAG = '1'
# 然后重启 DSH
```

---

## 五、数据契约（host ↔ exe 之间）

`snapshot.json` 是 host 写、exe 读的契约文件。**这是本插件内部的，不受 DSH 升级影响**。

改了 snapshot 结构 → 要同步改 `ui-exe/Models.cs` 的 `ReadSnapshot()`。
测试在 `tests/core.schema.test.mjs`。
