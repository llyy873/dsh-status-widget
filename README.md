# dsh-status-widget

> **DSH 桌面状态悬浮胶囊** —— 把 DeepSeek Harness 的会话状态钉在桌面角落，随时知道哪个会话在跑、哪个卡住了。

![status](https://img.shields.io/badge/DSH-0.2.2--rc.5-blue)
![platform](https://img.shields.io/badge/platform-Windows%2010%2F11-lightgrey)
![license](https://img.shields.io/badge/license-MIT-green)

---

## ⚠️ 两个版本，请选一个

| 版本 | 分支 | 收藏星标 ★ | 外部依赖 |
| --- | --- | --- | --- |
| **原版**（零依赖，**推荐**） | [`plain`](https://github.com/llyy873/dsh-status-widget/tree/plain) | ❌ 无 | ✅ 装了就能用，不装任何额外插件 |
| **星标版** | [`main`](https://github.com/llyy873/dsh-status-widget) | ✅ 有 | 需另装 [`@michengai/dsh-archive-manager`](https://www.npmjs.com/package/@michengai/dsh-archive-manager) 才有 ★ |

- **推荐：只想状态胶囊、不装额外插件** → 用 `plain`（零依赖，装了就能用）
- **要金色 ★**（和 DSH 侧栏收藏同步）→ 用 `main`（需另装 archive-manager）

> 星标版**没装 archive-manager 也不会报错**，只是不显示 ★，其它功能全部正常。

---

## 截图

| 胶囊（收起态） | 展开列表 |
| :---: | :---: |
| ![胶囊](docs/images/collapsed.png) | ![展开](docs/images/expanded.png) |

---

## 功能

### 胶囊（收起态）

常驻桌面角落的小条，一眼看到当前状态：

```
🐋  ● 进行中 2  03:20        ← 单状态：点 + 标签 + 已跑时长
🐋  ●2  ●1  ●3               ← 多状态并行：点 + 数量（省宽度）
```

- **四态**：进行中（绿） / 卡住（琥珀） / 完成（红） / 空闲（灰）
- **鲸鱼变色**：有任务时蓝色，全空闲灰色
- **状态点闪烁**：任务刚完成时闪 3.2 秒（60fps 平滑呼吸，不是硬切）

### 展开列表

点一下展开，按工作区分组显示所有会话：

```
🐋  ⌄  ● 进行中 1  03:20
────────────────────────
📁 插件制作                    2 ›
   ★ ● DSH 状态组件规格文档
     ● dsh 插件规范与需求
📁 default-workspace           9 ›
     ● 学校软件源码
     ● Magpie 的用途 (1)
```

- **点工作区** → 展开/折叠该组
- **点会话** → 跳转到 DSH 里那个会话
- **点状态段** → 筛选该状态（再点取消）
- **点箭头** → 全部展开/全部折叠
- **滚轮** → 滚动列表

### 智能提醒

| 场景 | 行为 |
| --- | --- |
| 任务完成 | 状态点闪烁 + 播放提示音 |
| 任务卡住（等审批/等回答） | 播放提示音（可区分报错音） |
| 胶囊贴边隐藏时 | 状态变化**自动弹出**提醒 |
| 鼠标停在胶囊上 | 不闪烁（你正看着） |

### 桌面融合

- **Acrylic 毛玻璃**（降级链：Acrylic → Mica → 纯色）
- **DWM 圆角**，无自绘边框
- **深浅色跟随系统**
- **不进 Alt+Tab**（`WS_EX_TOOLWINDOW`）
- **贴边吸附**：拖到屏幕边缘自动吸附，鼠标离开 600ms 后隐藏只露 6px，鼠标靠近自动弹出

### 电源模式

自动识别场景并调整行为：

| 模式 | 判定 | 行为 |
| --- | --- | --- |
| **正常** | 默认 | 正常显示 + 正常音量 |
| **看视频** | 浏览器全屏 | 静音（不打扰） |
| **打游戏** | D3D 全屏 / 游戏进程 | 隐藏胶囊 + 降低音量 |
| **勿扰** | 系统专注助手 | **不静音**（工具提示不是社交通知） |
| **锁屏** | 无用户 | 静音 |

> 截图/录屏等瞬时全屏有 **1.5 秒去抖**，不会误隐藏胶囊。

### 设置页

DSH 设置里的一整页：

- **尺寸**：胶囊高度/宽度、展开宽度、最大行数、**字号（滑块 8-22，行高自适应）**
- **颜色**：四态颜色（浅色/深色各一套）
- **音频**：三档音量（感知曲线，5%=刚好、50%=不刺耳）、导入自定义音频（WAV/MP3/WMA/M4A）
- **行为**：闪烁次数、动画时长、完成保留时长、贴边隐藏开关
- **主题**：深色/浅色/跟随系统

---

## 安装

### 前置要求

- **Windows 10/11**
- **DeepSeek Harness 桌面版** ≥ 0.2.2-rc.5
- **.NET Framework 4.8**（Windows 自带）
- Node.js ≥ 22（DSH 自带）

### 方式一：git clone（推荐）

```powershell
# 推荐：零依赖原版（plain）
git clone -b plain https://github.com/llyy873/dsh-status-widget.git `
  "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-status-widget"

# 需要金色 ★ 时用星标版（main，需另装 archive-manager）
git clone -b main https://github.com/llyy873/dsh-status-widget.git `
  "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-status-widget"
```

然后在 DSH 里：**设置 → 插件 → 启用 `dsh-status-widget`**

### 方式二：直接下载 ZIP（无需 git）

到 [最新 Release](https://github.com/llyy873/dsh-status-widget/releases/latest) 下载对应 ZIP：

| 你想装 | 下载文件 |
| --- | --- |
| 原版（零依赖，推荐） | `dsh-status-widget-plain-v0.1.0.zip` |
| 星标版（需 archive-manager） | `dsh-status-widget-main-v0.1.0.zip` |

1. 解压，把里面的 `dsh-status-widget\` 文件夹放到 `%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-status-widget`
2. 在 DSH 里启用插件
3. 首次启动会自动编译 C#（约 3-5 秒），胶囊出现

### 星标版额外步骤（可选）

只想看状态、不要金色 ★ → **跳过这步，胶囊照常工作**。

```powershell
# 在 DSH 里安装 archive-manager（仅为了让 ★ 显示）
# 设置 → 插件 → 安装 @michengai/dsh-archive-manager
```

装完后，在 DSH 侧栏给会话点 ☆，胶囊就会显示金色 ★。

---

## 使用

### 基本操作

| 操作 | 效果 |
| --- | --- |
| 点胶囊 | 展开列表 |
| 点鲸鱼图标 | 收起/展开（贴边时会翻转方向） |
| 拖动 | 移动位置（拖到边缘自动吸附） |
| 右键 | 弹出菜单：退出 |

### 贴边隐藏

把胶囊拖到屏幕左/右边缘，松手后：
1. 自动吸附
2. 鼠标离开 600ms → 缩到只剩 6px
3. 鼠标靠近 → 滑回来
4. 有任务状态变化 → 自动弹出提醒

### 快捷键

暂无。通过 DSH 设置页配置。

---

## 配置

配置文件：`%USERPROFILE%\.dsh\dsh-status-widget\settings.json`

主要字段：

```jsonc
{
  "fontSize": 15,                    // 字号（行高自动 = fontSize × 2.4）
  "collapsed": { "height": 32 },     // 胶囊高度
  "expanded": { "width": 320, "maxRows": 30 },
  "flash": { "enabled": true, "times": 4, "onMs": 400, "offMs": 400 },
  "sound": {
    "enabled": true,
    "done": { "volume": 0.05, "audio": "done.mp3" },
    "blocked": { "volume": 0.2, "audio": null }
  },
  "colors": { "light": {...}, "dark": {...} },
  "edge": { "enabled": true, "threshold": 12, "peekPx": 6 }
}
```

**改配置的两种方式**：
1. **设置页**（推荐，实时生效）
2. 直接改文件（部分字段需要禁用→启用插件）

---

## 技术架构

```
host JS（Cordis 插件）        ← 订阅 DSH 事件，写 snapshot.json
        ↓ snapshot.json（文件契约）
native exe（C# WinForms）     ← 独立进程，读文件渲染桌面窗口
        ↑ HTTP（设置页操作）
client.js（React）            ← 跑在 DSH 设置页里
```

**为什么这么设计**：
- **host 侧**用 Node.js，能直接拿 DSH 的 `workspaceRegistry` / `sessionQuery` 等服务
- **原生窗口**用 C#，能做到 Acrylic 毛玻璃、DWM 圆角、贴边吸附这些 Web 做不到的效果
- **两者不共享内存**，只通过 JSON 文件通信，互不影响

**代码规模**：
- host JS：4395 行（`lib/`，分 core/io/state/ui 四层）
- native C#：5904 行（`ui-exe/`，`Widget.cs` 3068 行分 14 区）
- client：1253 行（设置页，分 6 区）
- 测试：331 个用例（19 个文件）

详细架构见 [docs/架构.md](./docs/架构.md)。

---

## 开发

```powershell
# 跑全部测试
node tests/all.mjs

# 诊断：验证 client.js 能否被 DSH 加载
node tests/diag.verify-client.mjs

# 诊断：验证 host apply() 能跑起来
node tests/diag.apply-smoke.mjs

# 深度诊断（写 boot-graph.json，需重启 DSH）
$env:DSH_STATUS_WIDGET_DIAG = '1'
```

**改代码前必读**：
- [docs/经验总结.md](./docs/经验总结.md) — 制作/流程/修Bug/踩坑四类经验
- [docs/架构.md](./docs/架构.md) — 架构 + 分区索引 + 两条铁律

**两条铁律**：
1. 绘制与命中必须共用同一套几何函数（否则「看得见点不到」）
2. `GetClientRect` 在本进程返回**逻辑值**，真实物理高用 `GetRealClientHeight()`

---

## 故障排查

| 症状 | 解法 |
| --- | --- |
| 胶囊不出现 | 看 `%USERPROFILE%\.dsh\dsh-status-widget\boot.log` 的 `[selfcheck]` |
| 胶囊突然消失 | 泄漏检测误杀 → 删 `leak.log` + 禁用→启用插件 |
| 听不到声音 | 检查勿扰模式、系统音量、`audio-diag.log` |
| 设置页不显示 | 确认 client.js 被扫描（深度诊断） |
| 点击位置不准 | 报告 bug，附字号设置和截图 |

详见 [docs/踩坑-泄漏误杀.md](./docs/踩坑-泄漏误杀.md) 和 [docs/经验总结.md](./docs/经验总结.md)。

---

## 已知限制

- **仅 Windows**（依赖 WinForms + DWM + WASAPI）
- **单显示器**（多显示器接口已预留，未完全实现）
- **MP3 依赖 WPF**（首次播放会加载 PresentationCore，内存 +14MB）
- **音频格式**：WAV 走 SoundPlayer，MP3/WMA/M4A 走 WPF MediaPlayer
- **右键菜单**：仅「退出」

---

## 贡献

欢迎 PR 和 Issue。

**提交前请**：
1. `node tests/all.mjs` 全绿
2. C# 编译 0 错误
3. 更新相关注释（过时注释比没注释更危险）

**代码风格**：
- 见 `.editorconfig`（UTF-8 / LF / 2 空格，C# 用 4 空格）
- 大文件必须有分区注释和文件头索引
- 注释写「为什么」不是「是什么」

---

## 许可

[MIT](./LICENSE)

---

## 致谢

- [DeepSeek Harness](https://github.com/deepseek-ai) — 宿主平台
- [Cordis](https://github.com/cordiverse/cordis) — 插件框架
- [@michengai/dsh-archive-manager](https://www.npmjs.com/package/@michengai/dsh-archive-manager) — 收藏数据源（星标版）
