/**
 * 桌面状态胶囊 · 纯状态机。
 *
 * @impl v1-full
 * @fill 完整实现（从 dsh-work-status 复制，改 derive 为 4 态）
 * @why  v1 核心逻辑，必须有
 *
 * 这里不 import 任何 DSH 包、不碰 ctx/fs/时间源，全部是「旧记录 + 事件 → 新记录」的纯函数，
 * 这样单测不需要起 Harness。时间一律由调用方传入（now）。
 *
 * 四态口径（docs/specs/2026-11-25-dsh-status-widget-v1.md）：
 *   进行中 running  = running 且无挂起请求
 *   卡住   blocked  = running 且 approval/question 挂起中；或本轮 turn/end 是 error/blocked
 *   完成   done     = 本轮 turn/end(completed 或 max-tokens) 且 idle
 *   空闲   idle     = 其余（含 aborted/interrupted/forked —— 用户主动取消/崩溃残留/分叉，不该报警）
 *
 * ⚠ 关键差异（相比 dsh-work-status 的 5 态）：
 *   旧代码把 6 种「没正常完成」全归到 unfinished（第 5 态）；
 *   新口径是 4 态 —— error/blocked 归到 blocked（要报警），其余归到 idle（不报警）。
 *   这样用户点「停止」(aborted) 不会误响警报。
 */

export const STATE = {
  running: 'running',
  blocked: 'blocked',
  done: 'done',
  idle: 'idle',
}

/**
 * blocked 的三种原因（对应快照的 blocked.kind）。
 * @readonly
 */
export const BLOCKED_KIND = {
  approval: 'approval',   // 等审批 → 响一声
  question: 'question',   // 等回答 → 响一声（与 approval 同音）
  error: 'error',         // 本轮报错 → 响两声低音
}

/** 两种挂起请求的副标。 */
export const PENDING_LABEL = {
  approval: '等审批',
  question: '等你回答',
}

/** 归到 idle、不报警的三种 turn/end kind。 */
export const SILENT_KINDS = ['aborted', 'interrupted', 'forked']

/** 一个会话的状态记录。 */
export function createRecord(sessionId) {
  return {
    sessionId,
    running: false,
    pending: { approval: 0, question: 0 },
    blockedSince: null,
    startedAt: null,
    steps: 0,
    lastTool: null,
    outcome: null,
    lastElapsedMs: null,
    updatedAt: null,
  }
}

const clone = (record) => ({
  ...record,
  pending: { ...record.pending },
  outcome: record.outcome === null ? null : { ...record.outcome },
})

/** 置空挂起请求（轮次结束时兜底：瀑布监听器万一没收尾，也不能永远卡在「卡住」）。 */
const clearPending = (record) => {
  record.pending = { approval: 0, question: 0 }
  record.blockedSince = null
}

/** 开始新一轮：重置本轮计数，但**不动** lastElapsedMs（上次耗时必须留着）。 */
export function beginRound(record, now) {
  const next = clone(record)
  next.running = true
  next.startedAt = now
  next.steps = 0
  next.lastTool = null
  next.outcome = null
  next.updatedAt = now
  clearPending(next)
  return next
}

/** agent/status：running 开新一轮；idle 结算本轮耗时并清挂起。 */
export function onStatus(record, status, now) {
  if (status === 'running') {
    // 已经在跑：别把本轮 startedAt/steps 冲掉（等审批期间状态一直是 running）。
    if (record.running) {
      const next = clone(record)
      next.updatedAt = now
      return next
    }
    return beginRound(record, now)
  }
  const next = clone(record)
  next.running = false
  next.updatedAt = now
  // 本轮耗时在 idle 时定案：有 turn/end 就按它结算，没有 turn/end 也照样记下，
  // 免得胶囊在空闲时变空白（spec：空闲显示「完成」并保留上次耗时）。
  if (next.startedAt !== null) next.lastElapsedMs = Math.max(0, now - next.startedAt)
  clearPending(next)
  return next
}

/** session/event: turn/start */
export function onTurnStart(record, now) {
  return beginRound(record, now)
}

/** session/event: step/start —— 「已过几步」 */
export function onStepStart(record, now) {
  const next = clone(record)
  next.steps += 1
  next.updatedAt = now
  return next
}

/** session/event: tool/call —— 「最近一个工具」 */
export function onToolCall(record, name, now) {
  const next = clone(record)
  next.lastTool = typeof name === 'string' && name !== '' ? name : null
  next.updatedAt = now
  return next
}

/** session/event: turn/end —— 六种 kind 在这里定案。 */
export function onTurnEnd(record, kind, now) {
  const next = clone(record)
  next.outcome = { kind: String(kind ?? ''), at: now }
  if (next.startedAt !== null) next.lastElapsedMs = Math.max(0, now - next.startedAt)
  clearPending(next)
  next.updatedAt = now
  return next
}

/**
 * agent/error —— 只是提前信号：先记成未完成·报错。
 * 显示上仍以四态表为准（running 时仍是「进行中」），等 turn/end 的 kind 到了以它为准。
 */
export function onError(record, now) {
  const next = clone(record)
  next.outcome = { kind: 'error', at: now }
  next.updatedAt = now
  return next
}

/** approval/request 或 user-questions/request 进入（挂起计数 +1）。 */
export function pendingBegin(record, reason, now) {
  const next = clone(record)
  if (!(reason in next.pending)) return next
  next.pending[reason] += 1
  if (next.blockedSince === null) next.blockedSince = now
  next.updatedAt = now
  return next
}

/** 挂起请求结算（挂起计数 -1，不会减到负数）。 */
export function pendingEnd(record, reason, now) {
  const next = clone(record)
  if (!(reason in next.pending)) return next
  next.pending[reason] = Math.max(0, next.pending[reason] - 1)
  if (next.pending.approval + next.pending.question === 0) next.blockedSince = null
  next.updatedAt = now
  return next
}

/**
 * 从会话事件日志重建「当前这一轮」的记录。
 *
 * 为什么需要它：`agent/status` 只在**状态翻转**时发事件。插件装上的那一刻如果会话已经
 * 在跑中途（本轮 `turn/start` 早就过去了），我们永远收不到 running，胶囊会显示「空闲」
 * ——会话明明在干活。所以装载时按会话日志补一次，用真实的 `turn/start` 时间当起点。
 *
 * 返回 null 表示「日志里最后一轮已经关掉了」，调用方自己决定要不要按 running 处理。
 */
export function primeFromEvents(sessionId, events, now) {
  if (!Array.isArray(events) || events.length === 0) return null
  let startIndex = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const type = events[index]?.type
    if (type === 'turn/start') {
      startIndex = index
      break
    }
    if (type === 'turn/end') return null // 最后一轮已经收口，没在跑
  }
  if (startIndex < 0) return null

  const startedAt = Number(events[startIndex]?.time)
  let record = beginRound(createRecord(sessionId), Number.isFinite(startedAt) ? startedAt : now)
  for (let index = startIndex + 1; index < events.length; index += 1) {
    const event = events[index]
    const at = Number(event?.time)
    const time = Number.isFinite(at) ? at : now
    if (event?.type === 'step/start') record = onStepStart(record, time)
    else if (event?.type === 'tool/call') record = onToolCall(record, event?.data?.name, time)
    else if (event?.type === 'turn/end') {
      record = onTurnEnd(record, event?.data?.reason?.kind, time)
      record = { ...record, running: false }
      break
    }
  }
  return record
}

/**
 * 记录 → 四态中的一个（+ blocked 原因）。
 *
 * @impl v1-full
 * @fill 已实现（4 态版，见文件头说明）
 * @why  v1 核心逻辑
 *
 * 返回 `{ state, kind, since, toolName }`：
 *   - `state` 是四值枚举（running / blocked / done / idle）
 *   - `kind` 只在 state === 'blocked' 时有值：approval / question / error
 *   - `since` 是进入 blocked 的时间戳（界面可用它显示「卡了多久」，v1 不显示）
 *   - `toolName` 是触发审批的工具名（v1 不显示，留给以后）
 *
 * ⚠ `kind` 是**机器值**，界面靠它选声音（approval/question → 一声，error → 两声低音）。
 *   文案不能用来判色/判音 —— 一旦本地化就会静默失效。
 */
/**
 * 把记录转成「当前状态」。
 *
 * @param {object} record 会话记录
 * @param {number} now 当前时间戳
 * @param {object} [options]
 * @param {number} [options.doneLingerMs] 完成后停留多久转空闲（0/缺省=永不转）
 * @returns {{state:string, kind:string|null, since:number|null, toolName:string|null}}
 */
export function derive(record, now, options = {}) {
  const doneLingerMs = Number.isFinite(options.doneLingerMs) ? options.doneLingerMs : 0
  const pendingTotal = record.pending.approval + record.pending.question

  // ① 有人在等审批/回答 → blocked（要响一声）
  if (record.running && pendingTotal > 0) {
    const kind = record.pending.approval > 0 ? BLOCKED_KIND.approval : BLOCKED_KIND.question
    return {
      state: STATE.blocked,
      kind,
      since: record.blockedSince,
      toolName: record.lastTool ?? null,
    }
  }

  // ② 正在跑 → running
  if (record.running) return { state: STATE.running, kind: null, since: null, toolName: null }

  // ③ 本轮已结束，看 kind
  if (record.outcome !== null) {
    const k = record.outcome.kind

    // 正常完成 或 输出超长（都算完成）
    if (k === 'completed' || k === 'max-tokens') {
      // ⚠ doneLingerMs：完成态只停留 N 毫秒，超时转 idle 消散。
      //   用户确认：2 分钟（120000ms）。
      //   endedAt 缺失（旧记录）→ 不转，保持 done（宁可多显示也不误判消散）。
      const endedAt = record.outcome.at
      if (doneLingerMs > 0 && Number.isFinite(endedAt) && now - endedAt > doneLingerMs) {
        return { state: STATE.idle, kind: null, since: null, toolName: null }
      }
      return { state: STATE.done, kind: null, since: null, toolName: null }
    }

    // 报错 / 被拦下 → blocked（要响两声低音）
    if (k === 'error' || k === 'blocked') {
      return {
        state: STATE.blocked,
        kind: BLOCKED_KIND.error,
        since: record.outcome.at ?? null,
        toolName: record.lastTool ?? null,
      }
    }

    // ⚠ aborted / interrupted / forked → idle，不报警
    // 用户主动点停止（aborted）不该响警报；崩溃残留、分叉截断同理。
    return { state: STATE.idle, kind: null, since: null, toolName: null }
  }

  // ④ 空闲但没有 turn/end：跑过一轮就按完成显示（空闲时不能变空白）。
  //    ⚠ 同样受 doneLingerMs 约束（用 updatedAt 或 startedAt 兜底算时长）。
  if (record.startedAt !== null) {
    const since = Number.isFinite(record.updatedAt) ? record.updatedAt : record.startedAt
    if (doneLingerMs > 0 && Number.isFinite(since) && now - since > doneLingerMs) {
      return { state: STATE.idle, kind: null, since: null, toolName: null }
    }
    return { state: STATE.done, kind: null, since: null, toolName: null }
  }

  // ⑤ 从没跑过
  return { state: STATE.idle, kind: null, since: null, toolName: null }
}

/**
 * 对外快照（界面唯一读的东西）。
 *
 * @impl v1-full
 * @fill 已实现（4 态版）
 * @why  v1 核心
 *
 * 注意：这里返回的是「单会话视图」，聚合后的多会话快照在 lib/core/aggregate.js。
 */
export function snapshotOf(record, sessionId, now) {
  if (record === undefined || record === null) {
    return {
      ok: true,
      empty: true,
      sessionId: sessionId ?? null,
      state: STATE.idle,
      blocked: null,
      startedAt: null,
      elapsedMs: 0,
      lastElapsedMs: null,
      truncated: false,
      updatedAt: null,
    }
  }
  const view = derive(record, now)
  const live = view.state === STATE.running || view.state === STATE.blocked
  const elapsedMs = live
    ? (record.startedAt === null ? 0 : Math.max(0, now - record.startedAt))
    : (record.lastElapsedMs ?? 0)

  // blocked 是对象或 null（界面靠 kind 选声音）
  const blocked = view.state === STATE.blocked
    ? { kind: view.kind, since: view.since, toolName: view.toolName ?? null }
    : null

  return {
    ok: true,
    empty: false,
    sessionId: record.sessionId,
    state: view.state,
    blocked,
    startedAt: record.startedAt,
    elapsedMs,
    lastElapsedMs: record.lastElapsedMs,
    truncated: record.outcome?.kind === 'max-tokens',
    updatedAt: record.updatedAt,
  }
}
