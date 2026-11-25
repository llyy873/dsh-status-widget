# dsh-work-status

在会话头部显示「这个会话现在在做的这一件事」：**进行中 / 卡住 / 完成 / 未完成**，带已跑时长；点一下展开明细（本轮开始时间、已过几步、最近一个工具）。

本文件所在版本只含**宿主半边**；头部胶囊（客户端半边）稍后加。

## 四态口径

| 状态 | 判定 |
| --- | --- |
| 进行中 | `running` 且没有挂起请求 |
| 卡住 | `running` 且 `approval/request` 或 `user-questions/request` 挂起中（跑得久**不算**卡住） |
| 完成 | 本轮 `turn/end(completed)` 且 `idle` |
| 未完成 | 其余六种 kind：`aborted`(已取消) / `blocked`(被拦下) / `error`(报错) / `max-tokens`(超长) / `interrupted`(异常中断) / `forked`(分叉截断) |

`error` 不算卡住：轮次已经结束，没在等任何东西。

## 数据从哪来

宿主订阅事件、自己缓存快照，前端只读快照（**不轮询 `agent/status`**，平台明确不让）：

- `agent/status` → 进行中 / 空闲
- `agent/error` → 提前记「未完成·报错」，最终以 `turn/end` 的 kind 为准
- `session/event` → `turn/start`、`step/start`、`tool/call`、`turn/end`
- `approval/request`、`user-questions/request` → 只**旁听**挂起：任何分支都 `return next()`，绝不返回 outcome（这两条 waterfall 是 fail-closed 的，返回结果就等于替用户批审批/答问题）

## 路由

`GET /dsh-work-status/snapshot?sessionId=<id>` → `{ ok, sessionId, state, reasonKind, reasonLabel, startedAt, elapsedMs, lastElapsedMs, steps, lastTool, updatedAt }`

未知会话返回空态（`state: 'idle'`, `empty: true`），不抛错。

**判定与文案是两件事**：客户端只按 `reasonKind`（`error` / `aborted` / `approval` / `question` / …）判色与分派，`reasonLabel` 是宿主侧中文兜底。UI 文案全部走客户端 locale 服务（ns `dsh-work-status`，`zh` + `en`）。拿文案比较判色会让英文界面下的红色静默消失。

## 装在中途的会话

`agent/status` 只在状态翻转时发事件，所以插件装在轮次中途时收不到 `running`。宿主在 `apply()` 里做一次装载补偿：对 `agents.list()` 中 `status === 'running'` 的会话，从会话日志倒扫找到真实的 `turn/start` 起点，再正扫数 `step/start` 与 `tool/call`。日志读不到就按 running 起记（宁可计时偏短，也不谎报「空闲」）。

## 测试

```bash
node tests/all.mjs
```

单进程跑全部（沙箱里 `node --test tests/` 会因子进程 spawn 被拒）。覆盖：四态状态机、六种 kind、`reasonKind` 机器值、挂起计数、瀑布旁听不吞结果、路由 200/空态/异常兜底、装载补偿、客户端结构（注册参数、2500ms、locale 词条、判色来源、浮层开关不留残留、Escape/点空白）。
