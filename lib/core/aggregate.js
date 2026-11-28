// @impl v1-full
// @fill 完整实现（分组 + collapsed 文案 + min(startedAt)）
// @why  v1 核心：快照聚合，界面直接显示结果不二次加工

/**
 * 桌面状态胶囊 · 快照聚合（纯函数）。
 *
 * 职责：把「多个会话的单体视图」聚合成「一份完整快照」。
 * 这是 L0 层最后一个环节，输出直接就是 snapshot.json 的内容。
 *
 * ⚠ 关键：collapsed 文案由这里算好，界面拿到 text 直接显示，不二次加工。
 *   这样避免「界面算一份、逻辑算一份」的分叉。
 */

import { STATE, derive } from './status.js'
import { buildCollapsedText, earliestTimer } from './format.js'

/** 快照版本（改结构时递增，并写迁移） */
export const SNAPSHOT_VERSION = 2

/** 默认最多显示多少行 */
/**
 * 快照里最多列几个会话。
 *
 * ⚠ 为什么从 5 提到 30：用户要看「所有工作区和会话」，5 个不够
 *   （实测磁盘上有 22 个会话，只显示 5 个会让用户以为丢失）。
 *   30 足够覆盖日常使用，同时避免快照过大。
 *
 * ⚠ 这是**输出上限**，不是内存上限 —— store 里的记录数由 MAX_RECORDS 管。
 */
const DEFAULT_MAX_ROWS = 30

/** 默认标题截断字数 */
const DEFAULT_TITLE_CHARS = 24

/**
 * 默认「完成态停留时长」（用户确认 2 分钟）。
 *
 * ⚠ 超过这个时长，完成会话转 idle 从胶囊上消散，避免越积越多。
 */
const DEFAULT_DONE_LINGER_MS = 120_000

/**
 * 截断标题。
 *
 * @param {string|null} title
 * @param {number} maxChars
 * @returns {string}
 */
export function truncateTitle(title, maxChars = DEFAULT_TITLE_CHARS) {
  const t = typeof title === 'string' ? title : ''
  if (t === '') return ''
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : DEFAULT_TITLE_CHARS
  return t.length <= limit ? t : `${t.slice(0, limit)}…`
}

/**
 * 判断一个会话该不该进快照。
 *
 * ⚠ 子代理排除：origin === 'subagent' 的不进快照、不计数、不列出。
 *
 * @param {object} record
 * @returns {boolean}
 */
export function shouldInclude(record) {
  if (!record || !record.sessionId) return false
  // 子代理排除
  if (record.origin === 'subagent') return false
  if (record.header?.origin === 'subagent') return false
  return true
}

/**
 * 把一批 record 聚合成快照。
 *
 * @param {object} input
 * @param {Array<object>} input.records 会话记录数组
 * @param {number} input.now 当前时间
 * @param {object} [input.settings] 只用 titleChars / maxRows
 * @param {Map<string,{id:string,name:string}>} [input.workspaces] sessionId → workspace
 * @param {Array<{id:string|null,name:string}>} [input.workspaceList] 权威工作区列表（含空工作区）
 * @returns {object} 完整快照
 */
export function buildSnapshot({
  records = [],
  now,
  settings = {},
  workspaces = new Map(),
  workspaceList = null,
} = {}) {
  const titleChars = settings?.expanded?.titleChars ?? DEFAULT_TITLE_CHARS
  const maxRows = settings?.expanded?.maxRows ?? DEFAULT_MAX_ROWS
  // ⚠ 完成态停留时长（用户确认 2 分钟），透传给 derive
  const doneLingerMs = Number.isFinite(settings?.doneLingerMs)
    ? settings.doneLingerMs
    : DEFAULT_DONE_LINGER_MS

  // ① 过滤 + 转单体视图
  const views = []
  for (const rec of records) {
    if (!shouldInclude(rec)) continue
    const view = derive(rec, now, { doneLingerMs })
    const ws = workspaces.get?.(rec.sessionId) ?? null
    views.push({
      id: rec.sessionId,
      title: truncateTitle(rec.title, titleChars),
      workspace: ws ? { id: ws.id, name: ws.name } : null,
      state: view.state,
      startedAt: rec.startedAt ?? null,
      startedAtEstimated: rec.startedAtEstimated === true,
      blocked: view.state === STATE.blocked
        ? { kind: view.kind, since: view.since ?? null, toolName: view.toolName ?? null }
        : null,
      lastTurnMs: rec.lastElapsedMs ?? null,
      truncated: rec.outcome?.kind === 'max-tokens',
      pinned: rec.pinned === true,
    })
  }

  // ② 统计
  const summary = { running: 0, blocked: 0, done: 0, idle: 0 }
  for (const v of views) summary[v.state] = (summary[v.state] ?? 0) + 1

  // ③ 排序：blocked > running > done > idle，同状态按 startedAt 升序（早的在前）
  const order = { blocked: 0, running: 1, done: 2, idle: 3 }
  views.sort((a, b) => {
    const d = (order[a.state] ?? 9) - (order[b.state] ?? 9)
    if (d !== 0) return d
    return (a.startedAt ?? 0) - (b.startedAt ?? 0)
  })

  // ④ 分组（按工作区）
  //
  // ⚠ 空工作区也要保留：DSH 左侧栏会显示没有会话的工作区，
  //   如果这里只从 views 推导，空工作区会消失，和左侧栏不一致。
  //   所以 `workspaceList`（可选）里的工作区即使没有会话也要建 group。
  const groups = new Map()

  // 先按 workspaceList 的权威顺序建空 group
  if (Array.isArray(workspaceList)) {
    for (const ws of workspaceList) {
      const id = ws?.id ?? null
      const key = id ?? '__other__'
      if (groups.has(key)) continue
      groups.set(key, {
        id,
        name: ws?.name ?? ws?.title ?? '其它',
        sessions: [],
      })
    }
  }

  // 再填会话
  for (const v of views) {
    const key = v.workspace?.id ?? '__other__'
    if (!groups.has(key)) {
      groups.set(key, { id: v.workspace?.id ?? null, name: v.workspace?.name ?? '其它', sessions: [] })
    }
    groups.get(key).sessions.push(v)
  }

  // ⑤ 收起态文案（由这里算好）
  //
  // ⚠ 计时只算「当前正在跑（running）」的会话，取最早开始的那个。
  //   不能再用 `r.startedAt !== null` 去筛：会话跑完转 idle/done 后 startedAt
  //   不会被清（status.js 的 onStatus/onTurnEnd 只记 lastElapsedMs），于是历史
  //   会话的旧 startedAt 也混进来，header 取到最老的那个，越用越大，和正在跑
  //   那一行的计时对不上（2026-11-28 用户截图：header 11:32 / running 行 07:48）。
  //   多个 running 时仍取最早开始的那个（保持「看最久那个跑了多久」的语义）。
  const runningViews = views.filter(v => v.state === STATE.running)
  const timerMs = earliestTimer(runningViews, now)
  const collapsed = buildCollapsedText({
    running: summary.running,
    blocked: summary.blocked,
    done: summary.done,
    timerMs,
    doneIsStatic: true,
  })

  return {
    v: SNAPSHOT_VERSION,
    at: now,
    summary,
    sessions: views.slice(0, maxRows),
    groups: [...groups.values()],
    total: views.length,
    collapsed,
  }
}
