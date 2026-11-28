# AGENTS.md

> **给 AI agent 的项目操作手册。** 人类读者看 [docs/使用指南.md](docs/使用指南.md)。
> 本文件只写「怎么做」和「不能做什么」，不写营销描述。

> ⚠ **你当前在 `plain` 分支（原版·零依赖）。**
> 本分支**已彻底移除收藏星标**，不含任何 `archive-manager` 相关代码。
> 下文凡提到「星标 ★」「`pinned` / `Pinned`」「`readFavoriteSessionIds`」的地方，
> 都是描述 `main` 分支的差异 —— **在本分支上不要去实现它们**。
> 涉及分支的操作（第 6 章）在本分支只需要**接收** main 的合并，不需要反向同步。

---

## 0. 一分钟事实表

| 事实 | 值 |
| --- | --- |
| 类型 | DSH 插件（Cordis）+ 独立 C# 桌面进程 |
| 运行时 | Windows 10/11，.NET Framework 4.8，Node ≥ 22 |
| 验证版本 | DSH `0.2.2-rc.5` |
| 入口 | `lib/host.js` 的 `export function apply(ctx)` |
| 客户端 | `client.js`（React，设置页） |
| 原生层 | `ui-exe/*.cs` → 编译成 `build/Widget.exe` |
| 测试 | `node tests/all.mjs` → **331 用例 / 19 文件** |
| 数据目录 | `%USERPROFILE%\.dsh\dsh-status-widget\`（`DSH_HOME` 可覆盖） |
| 分支 | `main`（有星标）/ `plain`（无星标，零依赖） |

**代码规模**：`lib/` 25 文件 4961 行 ｜ `ui-exe/` 10 文件 6838 行 ｜ `client.js` 1253 行 ｜ `tests/` 19 文件 3917 行。

---

## 1. 必须遵守的硬约束

### 1.1 绘制与命中必须共用同一套几何函数

`Render.cs`（画）和 `Widget.cs`（命中测试）**必须调用同一个函数**。

```csharp
// ✅ 正确：两边都调 HeaderLogoW()
private int HeaderLogoW() { return Math.Min(HeaderH(), 64); }
private int ArrowBtnLeft() { return HeaderLogoW() + 3; }
```

```csharp
// ❌ 错误：各写一份公式 → 看得见点不到
// Render.cs:  int logoW = 64;
// Widget.cs:  int logoW = HeaderH();
```

**行高同理**：`RowHeight`（Widget.cs）和 `rowHeight`（Render.cs）必须是同一公式 `fontSize × 2.4`。

**改任何绘制/命中代码前**，先 grep 两侧是否已有共用函数。

### 1.2 `GetClientRect` 返回逻辑值，不是物理值

125% DPI 下实测：

```csharp
GetClientRect(hwnd, out r);   r.Height           // 47（逻辑值）
GetWindowRect(hwnd, out wr);  wr.Bottom - wr.Top // 38（物理值）
```

**要物理客户高必须用 `GetRealClientHeight()`**，别直接用 `GetClientRect`。

### 1.3 DSH 耦合只改 `lib/dsh-adapter.js`

`lib/host.js` 通过 adapter 拿所有 DSH 东西。**不要在别处直接 `ctx.get('workspaceRegistry')`**。

6 个事件（`EVENTS` 常量）：
```js
agentStatus:      'agent/status'
agentError:       'agent/error'
sessionEvent:     'session/event'
agentDisposed:    'agent/disposed'
approvalRequest:  'approval/request'
questionRequest:  'user-questions/request'
```

4 个服务（全走 `safeGet`，缺失时降级不崩）：
```js
workspaceRegistry   // 工作区列表 + 归档集合
sessionQuery        // 会话标题（⚠ readTitle 返回对象，不是字符串）
agents              // 装载补偿
sessions            // 装载补偿
```

### 1.4 `compiler.js` 的 `/utf8output` 不能删

中文 Windows 上 `csc.exe` 默认按 **GBK** 输出诊断信息，而 `execFile` 按 UTF-8 解码 → 中文错误全变 `δָ��Դ�ļ�`。

```js
const args = [
  '/nologo', '/target:winexe', '/optimize+',
  '/utf8output',   // ⚠ 删掉这行 → 所有中文编译错误变乱码
  // ...
]
```

**`/utf8output` 有测试锁住（CP-1d），删了会红。**

### 1.5 源文件必须显式传给 csc

```js
const args = [
  // ... 所有 /开关 ...
  ...files.map(name => join(sourceDir, name)),   // ⚠ 漏掉 → CS2008 + CS5001
]
```

csc 把**非 `/` 开头**的参数当源文件，所以源文件必须放最后且不带 `/` 前缀。
**有测试锁住（CP-1b / CP-1c）。**

### 1.6 编译失败必须同时读 stdout 和 stderr

```js
// ❌ csc 把错误写 stdout，只读 stderr → message 永远空
return { ok: false, message: result.stderr ?? 'compile failed' }

// ✅ 两路都收
const stdout = String(result.stdout ?? '')
const stderr = String(result.stderr ?? '')
const message = [stdout, stderr].map(s => s.trim()).filter(Boolean).join('\n') || 'compile failed'
return { ok: false, code: result.code, stdout, stderr, message }
```

**有测试锁住（CP-6/7/8/9）。**

---

## 2. 常用命令

### 2.1 测试

```powershell
cd "C:\Users\llyy\Downloads\插件制作\dsh-status-widget"

node tests/all.mjs                 # 全部（331 用例 / 19 文件），必须全绿
node tests/diag.verify-client.mjs  # client.js 能否被 DSH 加载
node tests/diag.apply-smoke.mjs    # host apply() 能否跑起来
node tests/diag.restart-smoke.mjs  # 崩溃后能否自动重启（隔离）
```

**三个 `diag.*`（verify-client / apply-smoke / restart-smoke）不在 `all.mjs` 里**，因为它们依赖真实 DSH 服务（`workspaceRegistry` 等），沙盒里必然 `MISSING`。**不要把它们加进 CI。**

`diag.apply-smoke.mjs` 会：
- 在 `import host.js` **之前**设 `process.env.DSH_HOME` 到系统 TEMP 临时目录（**不污染真实环境**）
- 退出时按临时 dataDir 路径精确匹配 kill 自己拉起的 `Widget.exe`
- 挂了 `exit` / `SIGINT` / `SIGTERM` / `uncaughtException` / `unhandledRejection` 五个钩子

⚠ **绝不要改成按进程名批量杀 `Widget.exe`** —— 用户可能正开着胶囊。

### 2.2 编译 C#

**顺序不能变，否则 CS0016 文件锁。**

```powershell
# 1. 停插件
plugin_manager set_plugin enabled=false

# 2. 循环 kill（exe 可能被 supervisor 反复拉起）
for($i=0;$i -lt 25;$i++){
  $n = (Get-Process -Name "Widget" -ErrorAction SilentlyContinue | Measure-Object).Count
  if($n -eq 0){ break }
  Get-Process -Name "Widget" -ErrorAction SilentlyContinue | ForEach-Object { $_.Kill() }
  Start-Sleep -Milliseconds 500
}

# 3. 编译到 dataDir\build（⚠ 不是插件目录的 build）
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$wpf = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF"
$out = "$env:USERPROFILE\.dsh\dsh-status-widget\build\Widget.exe"
$src = Get-ChildItem "ui-exe\*.cs" | ForEach-Object { "`"$($_.FullName)`"" }
& $csc /nologo /target:winexe /optimize+ /utf8output /out:$out `
  "/win32manifest:`"ui-exe\app.manifest`"" `
  /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
  /r:System.Core.dll /r:System.Web.Extensions.dll /r:Microsoft.CSharp.dll `
  "/r:$wpf\PresentationCore.dll" "/r:$wpf\WindowsBase.dll" @src

# 4. 启插件
plugin_manager set_plugin enabled=true
```

### 2.3 重载

| 改了什么 | 怎么重载 |
| --- | --- |
| `client.js` | 插件禁用 → 启用 + **刷新页面** |
| `lib/*.js` | 插件禁用 → 启用 |
| `ui-exe/*.cs` | 走 2.2 完整流程 |

---

## 3. 代码地图

```
dsh-status-widget/
├── lib/                       host JS（25 文件 / 4961 行）
│   ├── host.js                1267 行  ★ 装配层，apply() 分 8 区
│   ├── dsh-adapter.js          155 行  ★ DSH 依赖隔离（升级只改这个）
│   ├── core/                  1522 行  纯函数，无副作用（7 文件）
│   │   ├── schema.js           500 行  设置校验 + 夹取 + 迁移
│   │   ├── status.js           311 行  状态机（事件 → 四态）
│   │   ├── geometry.js         211 行  多显示器 + 吸附计算
│   │   ├── aggregate.js        159 行  快照聚合
│   │   ├── format.js                  时长格式化
│   │   ├── theme.js                   主题预设
│   │   └── powermode.js               电源模式纯函数
│   ├── io/                     946 行  文件读写（都走 atomic.js，7 文件）
│   │   ├── audio.js            223 行  音频校验 + 落盘
│   │   ├── settings.js         157 行  设置读写 + mtime 检查
│   │   ├── snapshot.js                快照原子写
│   │   ├── command.js                 seq 单调 + 队列
│   │   ├── position.js                位置记忆
│   │   ├── atomic.js                  .tmp + rename
│   │   └── leaklog.js                 滚动日志
│   ├── state/                  369 行  内存状态（3 文件）
│   │   ├── store.js            219 行  会话记录表
│   │   ├── cooldown.js                提示音冷却
│   │   └── pending.js                 挂起请求
│   └── ui/                     690 行  进程监督（6 文件）
│       ├── supervisor.js       218 行  exe 生命周期
│       ├── compiler.js                csc 编译
│       └── backend*.js                后端探测（ps1 / 原生）
├── ui-exe/                    native C#（10 文件 / 6838 行）
│   ├── Widget.cs              3068 行  主窗口，**14 区**
│   ├── Render.cs               925 行  纯绘制（static，**8 区**）
│   ├── Audio.cs                642 行  WAV 缩放 + WPF MP3
│   ├── Models.cs               626 行  JSON 解析（snapshot 契约）
│   ├── PowerMode.cs            312 行  五模式 + 1.5s 去抖
│   ├── Interact.cs             355 行  贴边几何 + 光标轮询 + 右键菜单
│   ├── Theme.cs                205 行  调色板 + 画笔复用
│   ├── Backdrop.cs             170 行  Acrylic/Mica 降级链
│   ├── Logo.cs                 131 行  base64 PNG 鲸鱼
│   └── Fonts.cs                 55 行  字体复用 + 回退
├── client.js                  1253 行  设置页，**6 区**
└── tests/                     19 文件 / 3917 行 / 331 用例
```

> 上表行数取自工作区实测（`2026-11-28`）。改动代码后请重新实测，别凭记忆填。

### 3.1 我要改 X → 看 Y

| 目标 | 文件 |
| --- | --- |
| 状态判定 | `lib/core/status.js` |
| 快照结构 | `lib/core/aggregate.js` + `lib/core/schema.js` |
| DSH 事件/服务 | `lib/dsh-adapter.js` |
| host 装配 | `lib/host.js`（文件头 8 区索引） |
| 窗口绘制 | `ui-exe/Render.cs`（8 区） |
| 窗口交互 | `ui-exe/Widget.cs`（14 区） |
| 声音 | `ui-exe/Audio.cs` |
| 电源模式 | `ui-exe/PowerMode.cs` |
| 设置页 | `client.js`（6 区） |
| 设置默认值 | `ui-exe/Models.cs` 的 `Appearance` 类 |

### 3.2 分区索引（改大文件前先定位）

**`Widget.cs` 14 区**：
```
[1] 入口/数据目录        [8] 工作区/筛选/点击
[2] Win32/DPI/物理尺寸   [9] 贴边/翻转/弹出
[3] 内存监控            [10] 命中/计数/展开收起/尺寸动画
[4] 电源/屏幕           [11] 尺寸与几何计算·收起
[5] 句柄/系统事件        [12] 位置记忆·主题
[6] 轮询/迁移/闪烁       [13] 日志
[7] 绘制/鼠标基础        [14] 生命周期·释放
```

---

## 4. 数据流

```
DSH 进程 (Node)  --写-->  snapshot.json  --读-->  Widget.exe (C#)
                                                  |
                              command.json  <--写--+
                                   |
                                   v
                          host.js 轮询命令 → 跳转会话

浏览器 client.js  --HTTP 5 条路由-->  host.js
```

**三层不共享内存**，只通过 `%USERPROFILE%\.dsh\dsh-status-widget\` 下的 JSON 文件通信。

### 4.1 运行时文件

| 文件 | 写方 | 读方 | 说明 |
| --- | --- | --- | --- |
| `snapshot.json` | host | exe | **核心契约**，会话状态快照 |
| `settings.json` | client（HTTP） | host + exe | 设置 |
| `command.json` | exe | host | 命令队列 |
| `position.json` | exe | exe | 窗口位置 |
| `build\Widget.exe` | host（csc） | host（spawn） | 编译产物 |
| `boot.log` | host | 人/AI | 启动 + selfCheck，**排障第一入口** |
| `widget.log` | exe | 人/AI | 运行日志 |
| `leak.log` | exe | 人/AI | 泄漏自杀 |
| `audio-diag.log` | exe | 人/AI | 音频诊断 |
| `widget.lock` | exe | host | 单实例互斥（含 pid） |

`boot.log` 超 **2MB** 自动轮转为 `boot.log.1`（只留一代，失败静默）。

### 4.2 HTTP 路由（5 条）

| 路由 | 方法 | 作用 |
| --- | --- | --- |
| `/dsh-status-widget/pending` | GET | 取待处理命令 |
| `/dsh-status-widget/ack` | POST | 确认命令已处理 |
| `/dsh-status-widget/diag` | POST | 客户端自检回写 |
| `/dsh-status-widget/theme` | POST | 应用主题预设 |
| `/dsh-status-widget/audio` | POST/DELETE | 上传/删除音频 |

---

## 5. 排障流程

### 5.1 三板斧

```powershell
$d = "$env:USERPROFILE\.dsh\dsh-status-widget"

Get-Process -Name Widget -ErrorAction SilentlyContinue          # 1. 进程在不在
Get-Content "$d\boot.log" | Select-String '\[selfcheck\]' | Select-Object -Last 10  # 2. 自检
Get-Content "$d\widget.log" | Select-String '异常|Exception' | Select-Object -Last 5 # 3. 异常
```

### 5.2 症状 → 根因

| 症状 | 先查 |
| --- | --- |
| 胶囊不出现 | `boot.log` 的 `[selfcheck]`（服务 MISSING？编译失败？） |
| 胶囊突然消失 | `leak.log`（泄漏自杀） |
| 听不到声音 | `audio-diag.log` + 电源模式是否静音 |
| 设置页空白 | `DSH_STATUS_WIDGET_DIAG=1` 深度诊断 |
| 点击位置不准 | 字号设置 + 截图，查铁律 1.1 |
| CS0016 | exe 还在跑，走 2.2 先 kill |
| 编译错误乱码 | `compiler.js` 的 `/utf8output` 是否还在 |

### 5.3 `[selfcheck]` 输出解读

```
[selfcheck] DSH=0.2.2-rc.5 tested=0.2.2-rc.5        ← 版本匹配
[selfcheck] service workspaceRegistry: ok/MISSING    ← 服务可用性
[selfcheck] event agentStatus = agent/status         ← 事件名
[selfcheck] optional-dep archive-manager(收藏星标): ok/MISSING  ← 可选依赖
```

**`MISSING` 在诊断沙盒里是正常的**（`diag.apply-smoke.mjs` 没有真 DSH 上下文）。
**在真实 DSH 里 MISSING 才是问题** → 看 [docs/DSH升级适配指南.md](docs/DSH升级适配指南.md)。

---

## 6. 双分支规则

| | `main` | `plain` |
| --- | --- | --- |
| 星标 ★ | 有 | 无 |
| 外部依赖 | 可选 `@michengai/dsh-archive-manager` | 零依赖 |

### 6.1 同步流程

```powershell
git switch main
# ...改代码、提交...

git switch plain
git merge main
# 冲突时：以 main 为基础，移除星标代码：
#   lib/core/status.js     删 pinned: false
#   lib/core/aggregate.js  删 pinned: rec.pinned === true
#   ui-exe/Models.cs       删 SessionView.Pinned + 反序列化
#   ui-exe/Render.cs       删 ★ 绘制 + starSlotW（状态点改 rowRect.X + 4）
#   lib/dsh-adapter.js     删 readFavoriteSessionIds / favoritesSourceAvailable
#   lib/host.js            删 readFavoriteSessionIds import 和调用
#   package.json           删 dsh.optionalPeerPlugins
git add -A; git commit
```

### 6.2 同步后必须验证

```powershell
# 星标代码必须 0 结果
Select-String -Path lib\core\status.js,ui-exe\Models.cs,ui-exe\Render.cs,lib\dsh-adapter.js -Pattern 'pinned|Pinned|★|favorite|archive-manager'

# 零依赖必须成立
node -e "const p=require('./package.json'); console.log('deps:',p.dependencies,'optionalPeerPlugins:',p.dsh?.optionalPeerPlugins)"

# 测试必须全绿
node tests/all.mjs
```

### 6.3 禁止事项

- ❌ **不要在 `plain` 上单独开发功能**（同步会越来越难）
- ❌ **不要把 `plain` 合并回 `main`** —— 会把星标代码删掉，把 main 变成 plain
  （2026-11-28 实际发生过一次，main 的 `pinned`/`Pinned`/`★` 全被抹掉）
- ❌ **不要在两个分支各写一份 README 的差异部分后忘记同步**

---

## 7. 提交前检查清单

```
[ ] node tests/all.mjs            → 331 全绿，fail = 0
[ ] node tests/diag.verify-client.mjs → exit 0
[ ] node tests/diag.apply-smoke.mjs   → exit 0，编译成功，无残留进程
[ ] C# 编译 0 错误
[ ] 没留下孤儿 Widget.exe（除用户正在用的）
[ ] 注释已更新（过时注释比没注释更危险）
[ ] 大文件仍有分区注释和文件头索引
[ ] 注释写「为什么」不是「是什么」
```

### 7.1 提交信息风格

```
fix: 一句话说清修了什么
feat: 新功能
docs: 文档
test: 测试
chore: 杂务
merge: 分支合并
```

正文写「为什么」，不写「改了什么」（diff 已经显示了）。

---

## 8. 已知陷阱（真实踩过）

| 陷阱 | 症状 | 避免 |
| --- | --- | --- |
| 绘制/命中各写公式 | 看得见点不到 | 铁律 1.1，共用函数 |
| `GetClientRect` 当物理值 | 125% DPI 下尺寸算错 | 用 `GetRealClientHeight()` |
| 编译时 exe 还在跑 | CS0016 文件锁 | 先 kill 再编 |
| csc 错误只读 stderr | 错误信息全空 | 两路都收（1.6） |
| 漏传源文件给 csc | CS2008 + CS5001 | 显式传 files（1.5） |
| 缺 `/utf8output` | 中文错误乱码 | 别删（1.4） |
| 改中文 Markdown 用 PowerShell 管道 | 文件编码被破坏 | 用 `edit` 工具或 Node 按字节写 |
| `.gitattributes` 用中文注释 + CRLF | git 报 `is not a valid attribute name` | 注释只用 ASCII，文件用 LF |
| `plain` 合并回 `main` | main 星标功能被删 | 只允许 `main → plain` 单向 |
| 诊断脚本不隔离 | 和真 DSH 抢 `snapshot.json` | `diag.apply-smoke.mjs` 已用 `DSH_HOME` 隔离 |
| 诊断脚本崩了不清理 | 留下孤儿 `Widget.exe` | 已挂五个退出钩子 |

---

## 9. 文档索引

| 文档 | 用途 |
| --- | --- |
| [docs/使用指南.md](docs/使用指南.md) | **人类读者的完整指南** |
| [docs/交接卡-插件全貌.md](docs/交接卡-插件全貌.md) | 全貌 + 数据流 + 关键文件索引 |
| [docs/经验总结.md](docs/经验总结.md) | 四类经验 + 18 个真实 bug |
| [docs/架构.md](docs/架构.md) | 详细架构 + 分区索引 |
| [docs/DSH升级适配指南.md](docs/DSH升级适配指南.md) | DSH 升级适配 |
| [docs/客户端插件踩坑手册.md](docs/客户端插件踩坑手册.md) | 改设置页的 11 个坑 |
| [docs/踩坑-泄漏误杀.md](docs/踩坑-泄漏误杀.md) | 胶囊突然消失 |
| [docs/交接卡-GitHub上架.md](docs/交接卡-GitHub上架.md) | 上架流程 |

---

## 10. 一句话

> **`lib/host.js` 订阅 DSH 事件写 `snapshot.json`；`Widget.exe` 读它渲染；`client.js` 管设置页。**
> 改代码守住铁律 1.1 / 1.2，DSH 升级只动 `dsh-adapter.js`，分支只允许 `main → plain` 单向。
