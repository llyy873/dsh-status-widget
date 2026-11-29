# 交接卡：GitHub 上架

> **接手人只需按本卡执行即可完成上架。** 代码、文档、CI、提交历史全部就绪，只差 push。

**最后更新**：2026-11-30 01:15（v0.1.4 已发布）
**当前状态**：✅ **已上架（Public）** —— 2026-11-28 已推送 `main` + `plain`，默认分支 `main`
**闸门状态**：⚠️ 本目录（`C:\Users\llyy\Downloads\插件制作\dsh-status-widget`）**无 `docs/specs/`，未解锁**。
本卡正文的 `git remote add` / `git push` 属命令执行，不受闸门限制；但只要涉及**改文件**（改版本号、改 CHANGELOG、同步 plain），
新 session 第一次 `write` 会被拦，且报错只说「缺需求文档」。届时需先建 spec 并 `/gate`。

---

## 一、现状快照

| 项 | 值 |
| --- | --- |
| 本地仓库 | `C:\Users\llyy\Downloads\插件制作\dsh-status-widget` |
| GitHub 用户名 | **`llyy873`**（显示名：爱摸鱼的大肥鱼） |
| GitHub 邮箱 | `349137252+llyy873@users.noreply.github.com`（隐私邮箱，已开启） |
| 目标仓库 | `https://github.com/llyy873/dsh-status-widget` |
| 版本 | `0.1.4` |
| 测试 DSH 版本 | `0.2.2-rc.5` |
| 跟踪文件 | 101 个 |
| 代码行数 | 12245 行（lib 5390 + ui-exe 6855） |
| 工作区 | ✅ 干净 |

### 分支状态

| 分支 | HEAD（完整） | 提交数 | 说明 |
| --- | --- | --- | --- |
| **main** | `42665a966a4b1ab1b0c062fd28760f4b2e90dd40` | 134 | 星标版（需 `@michengai/dsh-archive-manager`） |
| **plain** | `7e283e5946bb806a341119b8fb2db8ca975d62ee` | 161 | 原版（零依赖） |
| ~~`feature/multi-status`~~ | — | — | 已于 2026-11-28 删除，**不推送** |

> main 和 plain **功能完全一致**，差异只在收藏星标。plain 落后 0 个提交。
>
> **2026-11-28 本次同步要点**：
> - **推荐口径改为「零依赖原版 plain」**：README（两分支）与下方差异表已把「推荐」标记从星标版移到 plain；GitHub 默认分支仍保持 main。
> - 修复两个 bug 并已同步两分支：①右键菜单崩溃（`0351663`，延迟 Dispose + UI 线程异常兜底 + 重启可观测）；②胶囊 header 计时不同步（`d4ddc66`，计时只算 running 会话）。
> - 测试 **331 用例 / 19 文件**全绿（main、plain 均 331）。
> - 顺带修正 README/交接卡里「右键无菜单（计划中）」的过期描述（实际已支持「右键→退出」）。
> - **修复 CI 的 C# 编译步骤**：原 `ci.yml` 给源文件路径手工加双引号，splat 给原生 `csc` 时引号变成文件名一部分 → `CS2001`。改为 `$cscArgs`（不加引号）+ 补 `/utf8output`，本地已复现并验证通过。
> - 分支表 HEAD/提交数为本次书写时的值；实际以 `git push` 时 HEAD 为准。

### ✅ git 配置（已完成）

```
user.name  = llyy873
user.email = 349137252+llyy873@users.noreply.github.com
remote     = 未配置
```

### ✅ 提交历史已重写（2026-11-27）

| 项 | 结果 |
| --- | --- |
| 改写范围 | 全部 125 个提交（重写时点数） |
| 新作者/提交者 | `llyy873 <349137252+llyy873@users.noreply.github.com>` |
| author 唯一性 | ✅ 1 种（`git log --all --format='%an <%ae>' \| sort -u`） |
| committer 唯一性 | ✅ 1 种 |
| **树哈希** | ✅ **完全未变**（文件内容零改动） |
| 提交信息/时间戳 | ✅ 未变 |
| 提交数 | ✅ main 116→117、plain 125→127（含重写后新增的文档提交） |

**备份（可回滚）**：

| 文件 | 大小 |
| --- | --- |
| `..\dsh-status-widget-backup-20261127-132112.bundle` | 630KB |
| `..\git-refs-before-rewrite-20261127-132112.txt` | ref 记录 |

回滚命令：

```powershell
cd "C:\Users\llyy\Downloads\插件制作\dsh-status-widget"
git bundle unbundle ..\dsh-status-widget-backup-20261127-132112.bundle
```

---

## 二、执行步骤

### 步骤 1：在 GitHub 创建空仓库

1. 打开 https://github.com/new
2. Repository name：**`dsh-status-widget`**
3. Visibility：**Public**（开源）
4. ❗**不要**勾选 "Add a README file" / "Add .gitignore" / "Choose a license"
   （勾了会产生冲突，需要 `git pull --allow-unrelated-histories` 或重建仓库）
5. 点 **Create repository**

### 步骤 2：添加远程并推送

```powershell
cd "C:\Users\llyy\Downloads\插件制作\dsh-status-widget"

# 添加远程
git remote add origin https://github.com/llyy873/dsh-status-widget.git

# 推送 main（设为默认分支）
git push -u origin main

# 推送 plain
git push origin plain
```

**认证方式**（二选一）：

**A. HTTPS + PAT**（上面用的）
- 生成 Token：GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token
- 权限勾选：`repo`（完整仓库访问）
- 推送时用户名填 `llyy873`，密码填 **Token**（不是账号密码）

**B. SSH**（推荐，一次配置长期可用）
```powershell
git remote set-url origin git@github.com:llyy873/dsh-status-widget.git
git push -u origin main
git push origin plain
```
（前提：本地已有 SSH key 并上传到 GitHub）

### 步骤 3：GitHub 仓库设置

推送后在仓库页面：

1. **Settings → General → Default branch** → 设为 **`main`**
2. **About（右侧齿轮）**：
   - Description：`DSH 桌面状态悬浮胶囊 —— 会话状态钉在桌面角落`
   - Topics：`dsh-plugin` `deepseek-harness` `cordis` `desktop-widget` `windows` `winforms`
3. **Settings → Features**：确认 Issues 开启（Issue 模板和 CI 依赖）

### 步骤 4：验证 CI

推送后自动触发 `.github/workflows/ci.yml`（52 行）：

- 访问 `https://github.com/llyy873/dsh-status-widget/actions`
- 应该看到 **2 个 job**（matrix: main / plain）
- 每个 job 跑 3 步：JS 语法检查 → 331 个测试 → C# 编译

**如果失败**，检查点：

| 失败步骤 | 检查 |
| --- | --- |
| C# 编译 | runner 上 csc 路径应为 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` |
| C# 编译 | WPF 路径应为 `...\v4.0.30319\WPF\PresentationCore.dll` |
| 测试 | Node 版本 ≥ 22（workflow 里已指定） |

---

## 三、上架内容清单

### 代码结构

```
lib/           host JS（Cordis 插件，分 core/io/state/ui 四层）
ui-exe/        native C#（WinForms，Widget.cs 3068 行分 14 区）
client.js      设置页（React，分 6 区）
tests/         331 个用例（19 个文件）
```

### 开源必备文件（全部就绪）

| 文件 | 说明 |
| --- | --- |
| `LICENSE` | MIT |
| `README.md` | ~310 行：截图/功能/安装/配置/架构/排障/贡献 |
| `CHANGELOG.md` | 0.1.0 版本历史 |
| `package.json` | 含 author/repository/bugs/homepage |
| `.gitignore` | 排除 node_modules/build/test-data/日志 |
| `.gitattributes` | C# CRLF，js/md LF，图片 binary |
| `.editorconfig` | UTF-8/LF/2 空格（C# 4 空格） |
| `jsconfig.json` | 编辑器类型检查 |
| `cordis.patch.yml` | DSH 插件清单 |
| `icon.svg` | 插件图标 |

### GitHub 专用

| 文件 | 说明 |
| --- | --- |
| `.github/workflows/ci.yml` | 自动跑测试 + 编译（matrix 覆盖两分支） |
| `.github/ISSUE_TEMPLATE/bug_report.md` | 带日志收集清单（boot.log / widget.log） |
| `.github/ISSUE_TEMPLATE/feature_request.md` | 功能建议 |
| `scripts/setup-github.ps1` | 占位符替换脚本（**已用完，留作参考**） |
| `docs/images/collapsed.png` | 胶囊截图（35KB） |
| `docs/images/expanded.png` | 展开列表截图（65KB） |

### 文档（docs/）

**主文档 10 个**：

| 文档 | 内容 |
| --- | --- |
| `README.md` | 索引（四级分类） |
| `经验总结.md` | **16KB，四类工作流经验 + 18 个真实 bug** |
| `架构.md` | 三层架构 + 分区索引 + 两条铁律 |
| `DSH升级适配指南.md` | 耦合点 + 升级检查清单 |
| `客户端插件踩坑手册.md` | 11 个坑详解 |
| `踩坑-泄漏误杀.md` | 恢复步骤 |
| `交接卡-GitHub上架.md` | 本文件 |
| `待办.md` / `备份约定.md` | 杂项 |
| `client半边排查手册.md` | 客户端排查 |

**历史归档 7 个**（`docs/history/`）：开发过程报告，对用户价值低。

---

## 四、两分支的差异（重要）

| | main | plain |
| --- | --- | --- |
| 收藏星标 ★ | ✅ 有 | ❌ 无 |
| 外部依赖 | ❗`@michengai/dsh-archive-manager` | ✅ 零依赖 |
| README 推荐标记 | **推荐 `plain`（零依赖）** | **推荐 `plain`（本分支）** |
| `package.json` description | 星标版 | 原版·零依赖 |
| `dsh.optionalPeerPlugins` | 有 | 无 |
| 代码差异 | — | 少 `Pinned` 字段 + `★` 绘制 |

### 同步方法（以后改代码时）

```powershell
git switch main
# ...改代码、提交...

git switch plain
git merge main
# 冲突时：用 main 版本为基础，再移除星标代码：
#   lib/core/status.js    删 pinned: false
#   lib/core/aggregate.js 删 pinned: rec.pinned === true
#   ui-exe/Models.cs      删 SessionView.Pinned + 反序列化
#   ui-exe/Render.cs      删 ★ 绘制 + starSlotW（状态点改 rowRect.X + 4）
git add -A; git commit
```

⚠ **不要在 plain 上单独开发功能**，否则同步会越来越难。

---

## 五、上架后维护清单

### 发新版时

```powershell
# 1. 改版本号（两分支都要）
#    package.json 的 version
#    CHANGELOG.md 加新版本条目

# 2. 跑测试
node tests/all.mjs

# 3. 提交 + 打 tag
git add -A; git commit -m "release: v0.2.0"
git tag v0.2.0
git push origin main --tags

# 4. plain 同步
git switch plain; git merge main; git commit
git push origin plain
```

### DSH 升级时

1. 改 `lib/dsh-adapter.js` 的 `TESTED_DSH_VERSION`
2. 改 `package.json` 的 `dsh.testedVersion`
3. 看 `boot.log` 的 `[selfcheck]` 确认服务/事件可用
4. 按 `docs/DSH升级适配指南.md` 的 8 项清单验收

### 用户报 Bug 时

让用户提供（Issue 模板里已要求）：
- `boot.log` 的 `[selfcheck]` 段
- `widget.log` 的「异常」段
- 截图 + 字号设置

---

## 六、已知限制（README 里也写了）

- **仅 Windows**（依赖 WinForms + DWM + WASAPI）
- **单显示器**（多显示器接口已预留，未完全实现）
- **MP3 首次播放**会加载 WPF（内存 +14MB，不释放）
- **右键菜单**：仅「退出」
- **MP3 依赖 WPF**（本机实测 MCI/WMP/MF 全失败，唯一可用路径）

---

## 七、故障速查

| 问题 | 解法 |
| --- | --- |
| `git push` 报 403 | 用 PAT 而不是密码；或改 SSH |
| `git push` 报 `remote has changes` | 仓库创建时勾了 README，需 `git pull --allow-unrelated-histories` 或重建空仓库 |
| `git push` 报 `no upstream` | 用 `git push -u origin main` 建立跟踪 |
| CI 失败：csc 找不到 | 检查 workflow 里的 csc 路径 |
| CI 失败：WPF 找不到 | `...\v4.0.30319\WPF\PresentationCore.dll` |
| 提交不显示在主页 | 确认 `user.email` = `349137252+llyy873@users.noreply.github.com`，且 GitHub 已开启隐私邮箱 |
| 中文文件名乱码 | `git config core.quotepath false` |
| 推送后想改历史 | **不要**（已公开的提交改写会影响其他人）。如必须，用 `git push --force-with-lease` |
| 需要回滚本地历史 | `git bundle unbundle ..\dsh-status-widget-backup-20261127-132112.bundle` |

---

## 八、联系与参考

| 项 | 值 |
| --- | --- |
| GitHub 用户名 | `llyy873` |
| 仓库地址（推送后） | `https://github.com/llyy873/dsh-status-widget` |
| 本地仓库 | `C:\Users\llyy\Downloads\插件制作\dsh-status-widget` |
| 插件运行目录 | `%USERPROFILE%\.dsh\dsh-status-widget`（配置/日志/exe） |
| DSH 插件安装目录 | `%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-status-widget`（Junction 指向本地） |

---

## 九、上架结果（2026-11-28）

| 项 | 值 |
| --- | --- |
| 仓库 | https://github.com/llyy873/dsh-status-widget |
| 可见性 | **Public** |
| 默认分支 | `main` |
| 推送分支 | `main`、`plain`（首次推送：main `42665a9`/134 提交、plain `7e283e5`/161 提交） |
| Description | DSH 桌面状态悬浮胶囊 —— 会话状态钉在桌面角落 |
| Topics | dsh-plugin / deepseek-harness / cordis / desktop-widget / windows / winforms |
| remote | `origin` → https://github.com/llyy873/dsh-status-widget.git |
| CI | 推送即触发 `.github/workflows/ci.yml`（matrix: main / plain）→ https://github.com/llyy873/dsh-status-widget/actions |

> ⚠ 上表分支 SHA 为**首次推送时**的值；此后每次文档提交都会把 HEAD 前移，实际以 `git rev-parse <branch>` / `git ls-remote --heads origin` 为准。

---

## ✅ 一句话交接

> **GitHub 建空仓库（不勾任何初始化）→ `git remote add` → 推 main 和 plain → 设默认分支和 topics。**
>
> 代码、文档、CI、Issue 模板、提交历史全部就绪，不需要再写任何东西。

---

## 十、v0.1.1 发布记录（2026-11-29）

| 项 | 值 |
| --- | --- |
| 版本 | `0.1.1` |
| Release | https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.1 （Latest） |
| tag 指向 | `main` 提交 `33c971a`（release 提交） |
| main HEAD | `33c971a`（release: v0.1.1） |
| plain HEAD | `e476569`（release: v0.1.1，cherry-pick） |
| 附件 | `dsh-status-widget-main-v0.1.1.zip`、`dsh-status-widget-plain-v0.1.1.zip` |
| 修复 | 贴边唤出→展开→收起后胶囊贴边但不再自动隐藏（收起动画结束补布防；`ui-exe/Widget.cs` 新增 `RearmEdgeHideAfterCollapse()`） |
| 图标 | `assets/icon-180.png`（市场卡片）；`market/index.json` 的 icon 已从 `icon.svg` 改为 PNG |
| 市场索引 | `market/index.json` 两条目 version→0.1.1、pin→plain `e476569` / main `33c971a` |
| 测试 | 331 用例 / 15 文件，fail 0 |

---

## 十一、v0.1.2 发布记录（2026-11-29）

| 项 | 值 |
| --- | --- |
| 版本 | `0.1.2` |
| Release | https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.2 （Latest） |
| tag 指向 | `main` 提交 `10068cf`（release 提交） |
| main HEAD | `10068cf`（release: v0.1.2） |
| plain HEAD | `25762d1`（release: v0.1.2，cherry-pick） |
| 附件 | `dsh-status-widget-main-v0.1.2.zip`、`dsh-status-widget-plain-v0.1.2.zip` |
| 修复 | 会话询问/审批时胶囊不亮橙色「需处理」：`approval/request`、`user-questions/request` 为 scoped waterfall 事件，改为 `ctx.on(name, fn, { global: true, prepend: true })` 订阅（作用域过滤 + 应答者短路两个坑；`lib/host.js`） |
| 市场索引 | `market/index.json` 两条目 version→0.1.2、pin→plain `25762d1` / main `10068cf` |
| 测试 | 331 用例 / 15 文件，fail 0 |

---

## 十二、v0.1.3 发布记录（2026-11-30）

| 项 | 值 |
| --- | --- |
| 版本 | `0.1.3` |
| Release | https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.3 （Latest） |
| tag 指向 | `main` 提交 `8c32556`（release 提交） |
| main HEAD | `8c32556`（release: v0.1.3） |
| plain HEAD | `2876112`（release: v0.1.3，cherry-pick） |
| 附件 | `dsh-status-widget-main-v0.1.3.zip`、`dsh-status-widget-plain-v0.1.3.zip` |
| 修复 | ① 事件自动弹出后不自动缩回（光标不在窗内时按 max(hideDelayMs,popOutCooldownMs)≈5s 缩回）；② 重启后不吸附（新增 `RedetectEdgeOnStartup()` 启动按位置重新 `DetectEdge`）（`ui-exe/Widget.cs`） |
| 市场索引 | `market/index.json` 两条目 version→0.1.3、pin→plain `2876112` / main `8c32556` |
| 测试 | 331 用例 / 15 文件，fail 0 |

---

## 十三、v0.1.4 发布记录（2026-11-30）

| 项 | 值 |
| --- | --- |
| 版本 | `0.1.4` |
| Release | https://github.com/llyy873/dsh-status-widget/releases/tag/v0.1.4 （Latest） |
| tag 指向 | `main` 提交 `b6e302d`（release 提交） |
| main HEAD | `b6e302d`（release: v0.1.4） |
| plain HEAD | `23396aa`（release: v0.1.4，cherry-pick） |
| 附件 | `dsh-status-widget-main-v0.1.4.zip`、`dsh-status-widget-plain-v0.1.4.zip` |
| 安全修复 | 本地 HTTP 路由接入 DSH 宿主准入校验：每条路由先 `ctx.connection.requestRejection({headers})`，未认证/跨源返回 401/403；`connection` 缺失降级放行并记 `routes-guarded=none`（`lib/host.js` + `lib/dsh-adapter.js` 的 `getConnection`）。匿名 curl 验证由 200 → 401。 |
| 待办 | 向 awesome-dsh-plugin 提 PR 删除条目描述里的「HTTP 路由未做 DSH 权限校验」披露句 |
| 市场索引 | `market/index.json` 两条目 version→0.1.4、pin→plain `23396aa` / main `b6e302d` |
| 测试 | 331 用例 / 15 文件，fail 0 |
