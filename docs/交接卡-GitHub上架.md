# 交接卡：GitHub 上架

> **接手人只需按本卡执行即可完成上架。** 所有代码和文档已就绪，只差 push。

**最后更新**：2026-11-27
**当前状态**：✅ 本地就绪，❌ 未推送

---

## 一、现状快照

| 项 | 值 |
| --- | --- |
| 本地仓库 | `<插件目录>`（`C:\Users\llyy\Downloads\插件制作\dsh-status-widget`） |
| GitHub 用户名 | **`llyy873`**（显示名：爱摸鱼的大肥鱼） |
| 目标仓库 | `https://github.com/llyy873/dsh-status-widget` |
| 版本 | `0.1.0` |
| 测试 DSH 版本 | `0.2.2-rc.5` |
| 跟踪文件 | 95 个 |
| 工作区 | ✅ 干净 |

### 分支状态

| 分支 | HEAD | 提交数 | 说明 |
| --- | --- | --- | --- |
| **main** | `2eaf6e8` | 116 | 星标版（需 `@michengai/dsh-archive-manager`） |
| **plain** | `f5e2864` | 125 | 原版（零依赖） |
| `feature/multi-status` | `43c5b6d` | 16 | 旧特性分支，**不推送** |

> main 和 plain **功能完全一致**，差异只在收藏星标。plain 落后 0 个提交。

### ✅ git 配置（已完成）

```
user.name  = llyy873
user.email = 349137252+llyy873@users.noreply.github.com
remote     = 未配置
```

**提交历史已重写**（2026-11-27）：
- 125 个提交的作者/提交者全部改为 `llyy873 <349137252+llyy873@users.noreply.github.com>`
- 提交信息、时间戳、文件内容、树结构**完全未变**
- 备份：`dsh-status-widget-backup-20261127-132112.bundle`（630KB）

> GitHub 侧已开启「保持我的电子邮件地址私密」，该 noreply 邮箱被认可。

---

## 二、执行步骤

### 步骤 1：在 GitHub 创建空仓库

1. 打开 https://github.com/new
2. Repository name：**`dsh-status-widget`**
3. Visibility：**Public**（开源）
4. ❗**不要**勾选 "Add a README file" / "Add .gitignore" / "Choose a license"
   （勾了会产生冲突，需要 force push）
5. 点 **Create repository**

### 步骤 2：改 git 身份

```powershell
cd "C:\Users\llyy\Downloads\插件制作\dsh-status-widget"
git config user.name "llyy873"
git config user.email "你的GitHub邮箱"
```

> 邮箱查法：GitHub → Settings → Emails，或用
> `llyy873@users.noreply.github.com`（隐私邮箱，推荐）

### 步骤 3：添加远程并推送

```powershell
cd "C:\Users\llyy\Downloads\插件制作\dsh-status-widget"

# 添加远程
git remote add origin https://github.com/llyy873/dsh-status-widget.git

# 推送 main（默认分支）
git push -u origin main

# 推送 plain
git push origin plain
```

**认证方式**：
- **HTTPS**（上面用的）→ 需要 Personal Access Token（不是密码）
  - 生成：GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token
  - 权限勾选：`repo`（完整仓库访问）
- **SSH**（推荐，一次配置长期可用）
  ```powershell
  git remote set-url origin git@github.com:llyy873/dsh-status-widget.git
  git push -u origin main
  git push origin plain
  ```

### 步骤 4：GitHub 仓库设置

推送后在仓库页面：

1. **Settings → General → Default branch** → 设为 **`main`**（如果还不是）
2. **About（右上角齿轮）**：
   - Description：`DSH 桌面状态悬浮胶囊 —— 会话状态钉在桌面角落`
   - Website：留空
   - Topics：`dsh-plugin` `deepseek-harness` `cordis` `desktop-widget` `windows` `winforms`
3. **Settings → Features**：确认 Issues 开启（CI 和 Issue 模板依赖）

### 步骤 5：验证 CI

推送后自动触发 `.github/workflows/ci.yml`：

- 访问 `https://github.com/llyy873/dsh-status-widget/actions`
- 应该看到两个 job（matrix: main / plain）
- 每个 job 跑：JS 语法 → 315 个测试 → C# 编译

**如果失败**，检查：
- Windows runner 的 csc 路径是否为 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`
- WPF 程序集路径是否为 `...\WPF\PresentationCore.dll`

---

## 三、上架内容清单

### 代码

```
lib/           host JS（4395 行，Cordis 插件）
ui-exe/        native C#（5904 行，WinForms）
client.js      设置页（1253 行，React）
tests/         315 个用例（17 个文件）
```

### 开源必备文件（全部就绪）

| 文件 | 说明 |
| --- | --- |
| `LICENSE` | MIT |
| `README.md` | 306 行：截图/功能/安装/配置/架构/排障/贡献 |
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
| `.github/ISSUE_TEMPLATE/bug_report.md` | 带日志收集清单 |
| `.github/ISSUE_TEMPLATE/feature_request.md` | 功能建议 |
| `scripts/setup-github.ps1` | 占位符替换脚本（**已用完，可留作参考**） |
| `docs/images/collapsed.png` | 胶囊截图（35KB） |
| `docs/images/expanded.png` | 展开列表截图（65KB） |

### 文档（docs/）

**主文档 9 个**：
- `README.md` — 索引（四级分类）
- `经验总结.md` — **16KB，四类工作流经验 + 18 个真实 bug**
- `架构.md` — 三层架构 + 分区索引 + 两条铁律
- `DSH升级适配指南.md` — 耦合点 + 升级检查清单
- `客户端插件踩坑手册.md` — 11 个坑详解
- `踩坑-泄漏误杀.md` — 恢复步骤
- `待办.md` / `备份约定.md` / `交接卡-GitHub上架.md`（本文件）

**历史归档 7 个**（`docs/history/`）：开发过程报告，对用户价值低。

---

## 四、两分支的差异（重要）

| | main | plain |
| --- | --- | --- |
| 收藏星标 ★ | ✅ 有 | ❌ 无 |
| 外部依赖 | ❗`@michengai/dsh-archive-manager` | ✅ 零依赖 |
| README 推荐标记 | 在 main | **在 plain** |
| `package.json` description | 星标版 | 原版·零依赖 |
| `dsh.optionalPeerPlugins` | 有 | 无 |
| 代码差异 | — | 少 `Pinned` 字段 + `★` 绘制 |

**同步方法**（以后改代码时）：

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
- **无右键菜单**（计划中）
- **MP3 依赖 WPF**（本机实测 MCI/WMP/MF 全失败，唯一可用路径）

---

## 七、故障速查

| 问题 | 解法 |
| --- | --- |
| `git push` 报 403 | 用 PAT 而不是密码；或改 SSH |
| `git push` 报 `remote has changes` | 仓库创建时勾了 README，需 `git pull --allow-unrelated-histories` 或重建空仓库 |
| CI 失败：csc 找不到 | 检查 workflow 里的 csc 路径（GitHub Windows runner 应该是 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`） |
| CI 失败：WPF 找不到 | `...\v4.0.30319\WPF\PresentationCore.dll` |
| 提交不显示在主页 | `user.email` 不是 GitHub 账号绑定的邮箱 |
| 中文文件名乱码 | 仓库 Settings 不用改，GitHub 默认 UTF-8；本地确保 `git config core.quotepath false` |

---

## 八、联系与参考

- **GitHub 用户名**：`llyy873`
- **仓库地址**（推送后）：`https://github.com/llyy873/dsh-status-widget`
- **本地目录**：`C:\Users\llyy\Downloads\插件制作\dsh-status-widget`
- **插件运行目录**：`%USERPROFILE%\.dsh\dsh-status-widget`（配置/日志/exe）
- **DSH 插件安装目录**：`%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-status-widget`（Junction 指向本地目录）

---

## ✅ 一句话交接

> **改好 git 邮箱 → GitHub 建空仓库 → `git remote add` → 推 main 和 plain → 设默认分支和 topics。**
> 代码、文档、CI、Issue 模板全部就绪，不需要再写任何东西。
