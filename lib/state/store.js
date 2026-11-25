// @impl v1-full
// @fill 完整实现（已改：MAX_RECORDS 50 + all() + dispose()）
// @why  v1 核心：内存防线 1（有界 + 自动清理）

/**
 * 桌面状态胶囊 · 会话级快照缓存。
 *
 * 把 DSH 事件 payload 翻译成 status.js 的纯函数调用，并按 sessionId 存一份内存快照。
 * 宿主只在这里缓存，聚合后写 snapshot.json（界面读文件，不订阅宿主事件）。
 *
 * ⚠ 内存防线 1（框架级机制，不是靠人工检查）：
 *   - `MAX_RECORDS = 50` 硬上限，超过淘汰最旧（LRU）
 *   - `dispose(sessionId)` 立即删（配合 host.js 订阅 agent/disposed）
 *   - 绝不存 SessionEvent 本体（只提标量）
 */

import {
  beginRound,
  createRecord,
  derive,
  onError,
  onStatus,
  onStepStart,
  onToolCall,
  onTurnEnd,
  onTurnStart,
  pendingBegin,
  pendingEnd,
  primeFromEvents,
  snapshotOf,
  STATE,
} from '../core/status.js'

/**
 * 一个会话最多留多少条记录。
 *
 * ⚠ 这是内存防线的硬上限，不是建议值。验收 50 要求「开 60 个会话后不涨」。
 */
export const MAX_RECORDS = 50

/** 从 Agent / 事件 payload 里安全取 sessionId。 */
export function agentIdOf(value) {
  const id = value?.agent?.id ?? value?.id
  return typeof id === 'string' && id !== '' ? id : null
}

export function createStore({ now = () => Date.now() } = {}) {
  /** @type {Map<string, ReturnType<typeof createRecord>>} */
  const records = new Map()

  const read = (sessionId) => records.get(sessionId)

  const write = (sessionId, next) => {
    records.delete(sessionId)
    records.set(sessionId, next)
    if (records.size > MAX_RECORDS) {
      const oldest = records.keys().next()
      if (!oldest.done) records.delete(oldest.value)
    }
    return next
  }

  /** 记录不存在就新建；所有事件都从「干净记录」开始，避免半截状态。 */
  const touch = (sessionId) => read(sessionId) ?? createRecord(sessionId)

  const apply = (sessionId, mutate) => {
    if (sessionId === null) return
    write(sessionId, mutate(touch(sessionId), now()))
  }

  return {
    /** agent/status → { agent, status } */
    agentStatus(agent, status) {
      const id = agentIdOf(agent)
      if (id === null) return
      if (status !== 'running' && status !== 'idle') return
      apply(id, (record, at) => onStatus(record, status, at))
    },

    /** agent/error → { agent, turn, step, error }（提前信号，最终以 turn/end 为准） */
    agentError(agent) {
      const id = agentIdOf(agent)
      if (id === null) return
      apply(id, (record, at) => onError(record, at))
    },

    /** session/event → (session, event) */
    sessionEvent(session, event) {
      const id = typeof session?.id === 'string' && session.id !== '' ? session.id : null
      if (id === null || event === undefined || event === null) return
      const type = event.type
      const data = event.data ?? {}

      // 兜底：插件装载前就开着的轮次收不到 turn/start 与 agent/status running。
      // 第一次看到「回合内的活动」时按 running 起记，起点用当前时间（能补到日志的话
      // prime() 已经写成真实起点，这条只是最后一道保险）。
      if (type === 'step/start' || type === 'tool/call') {
        const known = read(id)
        if (known === undefined || (known.running === false && known.outcome === null)) {
          write(id, beginRound(touch(id), now()))
        }
      }

      if (type === 'turn/start') return apply(id, (record, at) => onTurnStart(record, at))
      if (type === 'step/start') return apply(id, (record, at) => onStepStart(record, at))
      if (type === 'tool/call') return apply(id, (record, at) => onToolCall(record, data.name, at))
      if (type === 'turn/end') {
        return apply(id, (record, at) => onTurnEnd(record, data.reason?.kind, at))
      }
      return undefined
    },

    /**
     * 装载时的补偿：`agent/status` 只在翻转时发，装在轮次中途就收不到 running。
     * 这里按 live agent 的 `status` + 会话日志重建一次（只补还没有记录的会话）。
     * @returns 补了几条
     */
    prime(agentList, sessionOf) {
      if (!Array.isArray(agentList)) return 0
      let primed = 0
      for (const agent of agentList) {
        const id = agentIdOf(agent)
        if (id === null || records.has(id)) continue
        if (agent?.status !== 'running') continue
        let events = null
        try {
          const session = typeof sessionOf === 'function' ? sessionOf(id) : undefined
          events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : null
        } catch {
          events = null
        }
        let record = events === null ? null : primeFromEvents(id, events, now())
        // 日志读不到 / 上一轮已收口，但 agent 现在是 running：按 running 起记，别显示空闲。
        if (record === null || record.outcome !== null) record = beginRound(createRecord(id), now())
        else record = { ...record, running: true }
        write(id, record)
        primed += 1
      }
      return primed
    },

    /** 挂起请求开始（approval / question）。拿不到 agent 就不记：宁可不显示，也不串到别的会话。 */
    pendingBegin(reason, agent) {
      const id = agentIdOf(agent)
      if (id === null) return
      apply(id, (record, at) => pendingBegin(record, reason, at))
    },

    pendingEnd(reason, agent) {
      const id = agentIdOf(agent)
      if (id === null) return
      apply(id, (record, at) => pendingEnd(record, reason, at))
    },

    /** 前端读的快照；未知会话返回空态而不是抛错。 */
    snapshot(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') {
        return snapshotOf(null, sessionId ?? null, now())
      }
      return snapshotOf(read(sessionId), sessionId, now())
    },

    /**
     * 返回所有记录（快照聚合用）。
     *
     * @impl v1-full
     * @fill 已实现
     * @why  aggregate.buildSnapshot 需要遍历全部记录
     *
     * ⚠ 返回的是**浅拷贝数组**，元素仍是内部 record 引用。
     *   调用方不许改元素（纯函数会 clone，但数组本身可以随便动）。
     *
     * @returns {Array<object>}
     */
    all() {
      return [...records.values()]
    },

    /**
     * 取单条记录（不存在返回 undefined）。
     *
     * @impl v1-full
     * @fill 已实现
     * @why  syncFromRegistry 需要「已有记录就补字段，没有就新建」的判断
     *
     * @param {string} sessionId
     * @returns {object|undefined}
     */
    get(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return undefined
      return records.get(sessionId)
    },

    /**
     * 收编一条外部造好的记录（从 sessions.list 补全量会话时用）。
     *
     * @impl v1-full
     * @fill 已实现
     * @why  store 只记录「收到过事件」的会话，没在跑的会话不在里面。
     *       这个方法是「从 sessions.list 补全量」的入口。
     *
     * ⚠ 已存在就不覆盖（事件驱动的记录更准）。
     *
     * @param {object} record 至少含 sessionId
     * @returns {boolean} 是否真的收编了
     */
    adopt(record) {
      const sid = record?.sessionId
      if (typeof sid !== 'string' || sid === '') return false
      if (records.has(sid)) return false   // 已有记录，不覆盖
      write(sid, record)
      return true
    },

    /**
     * 立即删掉一个会话（内存防线 1）。
     *
     * @impl v1-full
     * @fill 已实现
     * @why  agent/disposed 时调它，否则记录会一直占内存
     *
     * @param {string} sessionId
     * @returns {boolean} 是否真的删了
     */
    dispose(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return false
      return records.delete(sessionId)
    },

    /** 清空全部（测试和「DSH 重启」时用）。 */
    clear() {
      records.clear()
    },

    /** 排查用（不进路由）：现在缓存了几个会话、各自什么状态。 */
    debug() {
      const at = now()
      const out = []
      for (const [id, record] of records) out.push({ id, state: derive(record, at).state })
      return out
    },

    get size() {
      return records.size
    },

    STATE,
  }
}
