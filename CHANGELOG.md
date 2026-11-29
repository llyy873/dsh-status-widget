# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.1.4] - 2026-11-30

### 安全

- **本地 HTTP 路由接入 DSH 宿主准入校验**：`/dsh-status-widget/{pending,ack,diag,theme,themes,settings,audio}` 每条路由先调用 `ctx.connection.requestRejection({ headers })`，未认证或跨源请求返回 401/403 直接拒绝（此前浏览器里任意网页都能直接调用，可改设置/传音频/读命令）。`connection` 服务缺失（非 dsh web 组合）时降级放行并写诊断 `routes-guarded=none`，存在时 `routes-guarded=connection`。消除 awesome-dsh-plugin 条目里「HTTP 路由未做 DSH 权限校验」的安全披露（已向该仓库提 PR 删除该句）。

> 已发布到 GitHub Releases：https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.4

## [0.1.3] - 2026-11-29

### 修复

- **贴边隐藏：事件自动弹出后不再自动缩回**。状态变化（完成/需处理）触发「自动弹出提醒」时，原实现停掉了隐藏计时器却从不重新布防；若弹出瞬间鼠标不在胶囊上，就再没有「鼠标离开」事件来布防 → 胶囊停在吸附位置一直不缩回（「贴边但不隐藏」）。现改为：弹出后若光标不在窗内，按 `max(hideDelayMs, popOutCooldownMs)`（默认 5s）自动缩回；光标在窗内则仍交给鼠标离开处理。
- **贴边隐藏：重启后不吸附、要手动拖一次**。`RestorePosition()` 只还原坐标不判定吸附，`_edgeSide` 启动为 `None`，重启后胶囊虽停在边缘却不自动隐藏。新增 `RedetectEdgeOnStartup()`：启动即按还原位置 `DetectEdge` 重新吸附，光标不在窗内则布防隐藏，使重启后也能正常自动隐藏。

> 已发布到 GitHub Releases：https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.3

## [0.1.2] - 2026-11-29

### 修复

- **需处理状态不亮**：会话弹窗询问（`ask_user_question`）或审批时，胶囊没有显示橙色「需处理」。根因是 `approval/request` 与 `user-questions/request` 为 **scoped waterfall** 事件：① 按 agent 作用域过滤，profile 插件需 `{ global: true }` 才收得到；② 客户端应答后 `dsh-api-remotes` 直接 `resolve('result')` 短路后续监听器，需 `{ prepend: true }` 排到应答者之前先记录再 `next()`。两者缺一即收不到，挂起计数永远为 0。

> 已发布到 GitHub Releases：https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.2

## [0.1.1] - 2026-11-29

### 修复

- **贴边隐藏**：修复「贴边唤出 → 展开 → 收起」后胶囊仍贴边、但不再自动隐藏的问题。原因是收起动画期间窗口在光标下方缩小，`OnMouseLeave` 先于 `_expanded=false` 触发而被挡掉，隐藏计时器再未被布防；现于收起动画结束时补一次布防（仅当仍贴边、光标已在窗口外）。

> 已发布到 GitHub Releases：https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.1

## [0.1.0] - 2026-11-28

首个可用版本。

> 已于 2026-11-28 发布到 GitHub Releases：https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.0

### 功能

- **胶囊显示**：四态（进行中/卡住/完成/空闲）+ 已跑时长 + 多状态并行
- **展开列表**：按工作区分组，点击跳转到 DSH 会话
- **状态筛选**：点状态段筛选该状态的会话
- **智能提醒**：任务完成/卡住时闪烁 + 提示音，贴边时自动弹出
- **桌面融合**：Acrylic 毛玻璃、DWM 圆角、深浅色跟随、不进 Alt+Tab
- **贴边吸附**：拖到边缘自动吸附，鼠标离开隐藏、靠近弹出
- **电源模式**：看视频静音、打游戏隐藏+降音、勿扰不静音
- **设置页**：字号（滑块，行高自适应）、颜色、音量（感知曲线）、音频导入
- **收藏星标**：与 DSH 侧栏收藏同步（星标版，需 archive-manager）
- **内存看门狗**：句柄/内存超限自动退出并写 `leak.log`

### 技术

- **三层架构**：host JS（Cordis）+ native C#（WinForms）+ client（React）
- **数据契约**：`snapshot.json` 解耦 host 与 exe
- **音频**：WAV 走 SoundPlayer + 自缩放 PCM；MP3/WMA/M4A 走 WPF MediaPlayer
- **测试**：331 个用例（19 个文件）

### 已知限制

- 仅 Windows
- 单显示器（多显示器接口预留）
- MP3 首次播放会加载 WPF（内存 +14MB）
- 右键菜单：仅「退出」

---

## 分支说明

| 分支 | 说明 |
| --- | --- |
| `main` | 星标版，需 `@michengai/dsh-archive-manager` |
| `plain` | 原版，零依赖 |

两个分支功能完全相同，**差异只在收藏星标**。
