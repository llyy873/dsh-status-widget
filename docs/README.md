# 文档索引

> 改代码前先看这里，找对文档再动手。

## 🚀 我要做什么？

| 我想… | 看这个 |
| --- | --- |
| **了解整体架构** | [架构.md](./架构.md) — 三层结构、数据流、14+8 区索引 |
| **DSH 升级后功能坏了** | [DSH升级适配指南.md](./DSH升级适配指南.md) — 所有耦合点 + 检查清单 |
| **改客户端设置页** | [客户端插件踩坑手册.md](./客户端插件踩坑手册.md) — 11 个坑 |
| **胶囊突然消失** | [踩坑-泄漏误杀.md](./踩坑-泄漏误杀.md) — 恢复步骤 |
| **想避开历史踩过的坑** | [经验总结.md](./经验总结.md) — 六大类实战经验 + 17 个真实 bug 清单 |
| **看还有什么没做** | [待办.md](./待办.md) |

## 📚 全部文档

### 核心（必读）

| 文档 | 内容 |
| --- | --- |
| [架构.md](./架构.md) | **主文档**：三层结构、依赖方向、Widget.cs 14 区、Render.cs 8 区、改代码两条铁律 |
| [DSH升级适配指南.md](./DSH升级适配指南.md) | DSH 所有耦合点（事件名/payload/服务/订阅）、升级检查清单 |
| [客户端插件踩坑手册.md](./客户端插件踩坑手册.md) | client.js 的 11 个坑（React #310、ModuleLoader、IME 等） |
| [经验总结.md](./经验总结.md) | **实战经验大全**：DSH 插件 / C# DPI / 音频 / 调试 / 工程实践 + 真实 bug 清单 |

### 踩坑记录（遇到问题先查）

| 文档 | 问题 |
| --- | --- |
| [踩坑-泄漏误杀.md](./踩坑-泄漏误杀.md) | 胶囊突然消失 = 泄漏检测阈值太紧，含恢复步骤 |
| [备份约定.md](./备份约定.md) | 数据目录备份规则 |

### 历史（了解演进，一般不用看）

| 文档 | 内容 |
| --- | --- |
| [进度快照-M0到M7完成.md](./进度快照-M0到M7完成.md) | 里程碑进度 |
| [展开增强完成报告.md](./展开增强完成报告.md) | 展开功能实现报告 |
| [B1B2完成报告.md](./B1B2完成报告.md) | B1/B2 阶段报告 |
| [完整版对比-20261125.md](./完整版对比-20261125.md) | 与完整版的功能对比 |
| [自查报告-20261125.md](./自查报告-20261125.md) | 自查发现的问题 |
| [备选方案-侧栏入口.md](./备选方案-侧栏入口.md) | 未采用的方案 |

---

## 🧭 代码结构速查

```
lib/                      host 半边（Node.js，Cordis 插件）
├── host.js               ★ 装配层，apply() 有 8 个分区
├── dsh-adapter.js        ★ DSH 依赖隔离层（升级只改这个）
├── core/                 纯函数：状态判定/聚合/格式化/几何（无副作用）
├── io/                   文件读写（都走 atomic.js）
├── state/                内存状态（store/cooldown/pending）
└── ui/                   进程监督（compiler/supervisor/backend）

client.js                 客户端半边（React，设置页）6 个分区
ui-exe/                   原生 C#（WinForms）
├── Widget.cs             ★ 主窗口，14 个分区（2652 行）
├── Render.cs             纯绘制，8 个分区
├── Models.cs             JSON 解析（snapshot 契约）
├── Audio.cs              声音（WAV 缩放 + WPF MP3）
└── ...                   Theme/Backdrop/Interact/PowerMode/Logo/Fonts

tests/                    17 个测试文件 / 315 个用例
└── diag.*.mjs            诊断脚本（不参与 CI）
```

## 🔧 常用命令

```powershell
# 跑全部测试
cd <插件目录>; node tests/all.mjs

# 编译 C#（通常由 host 自动做）
# 手动编译见 lib/ui/compiler.js

# 诊断：验证 client.js 能否被 DSH 加载
node tests/diag.verify-client.mjs

# 诊断：验证 host apply() 能跑起来
node tests/diag.apply-smoke.mjs

# 深度诊断（会写 boot-graph.json，重启 DSH 生效）
$env:DSH_STATUS_WIDGET_DIAG = '1'
```
