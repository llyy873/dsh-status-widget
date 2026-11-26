// @impl v1-full
// @fill 完整实现（时长格式化 + 收起态文案）
// @why  v1 核心：界面和网页都要用，不抽出来会「两处各算一份」

/**
 * 桌面状态胶囊 · 格式化与文案拼装（纯函数）。
 *
 * 为什么单独一个文件：
 *   「时长怎么显示」和「胶囊文案怎么拼」原来没有归属，界面会自己写一套，
 *   变成「界面算一份、逻辑算一份」的分叉。抽成纯函数后，界面只调这里。
 *
 * 零依赖：不 import 任何 DSH 包、不碰 fs/时间源。时间一律由调用方传入。
 */

/** 分钟上限（超过就封顶，避免宽度撑破） */
const MAX_MINUTES = 99

/**
 * 进行中时长：`mm:ss`，**不带单位**。
 *
 * 为什么短格式：每秒都在跳，短格式宽度固定不抖动，
 * 不会因为「2m13s」→「2m14s」宽度变化让胶囊抖。
 *
 * @param {number} ms 毫秒
 * @returns {string} 如 "02:13"
 */
export function formatRunning(ms) {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0
  const totalSec = Math.floor(safe / 1000)

  // 超过上限时，分和秒一起封顶（否则会出现 99:00 这种「封了分没封秒」的错）
  if (totalSec >= MAX_MINUTES * 60 + 59) return `${MAX_MINUTES}:59`

  const minutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/**
 * 完成时长：`2m13s`，**带单位**。
 *
 * 为什么带单位：静态值，带单位更清楚，且完成后不再变化不会抖。
 *
 * @param {number} ms 毫秒
 * @returns {string} 如 "2m13s" / "13s" / "0s"
 */
export function formatDone(ms) {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0
  const totalSec = Math.floor(safe / 1000)

  // 同样的封顶规则：分和秒一起封
  if (totalSec >= MAX_MINUTES * 60 + 59) return `${MAX_MINUTES}m59s`

  if (totalSec < 60) return `${totalSec}s`
  const minutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  return seconds === 0 ? `${minutes}m` : `${minutes}m${seconds}s`
}

/**
 * 徽标计数：`+3`。
 *
 * @param {number} count
 * @returns {string}
 */
export function formatBadge(count) {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  return n > 0 ? `+${n}` : ''
}

/**
 * 收起态文案（5 种组合）。
 *
 * ⚠ 这是**唯一**拼文案的地方。界面拿到 text 直接显示，不二次加工。
 *
 * @param {object} input
 * @param {number} [input.running=0] 进行中会话数
 * @param {number} [input.blocked=0] 卡住会话数
 * @param {number} [input.done=0] 完成会话数
 * @param {number|null} [input.timerMs=null] 计时（最早开始的会话累计时长）
 * @param {boolean} [input.doneIsStatic=false] 完成态的时长是否是静态值（true 用 formatDone）
 * @returns {{ text: string, colorKey: 'blocked'|'running'|'done'|'idle', timerMs: number|null, segments: Array<{key:string,label:string,timer:string|null,colorKey:string}> }}
 */
export function buildCollapsedText({
  running = 0,
  blocked = 0,
  done = 0,
  timerMs = null,
  doneIsStatic = true,
} = {}) {
  const r = Math.max(0, Math.floor(running))
  const b = Math.max(0, Math.floor(blocked))
  const d = Math.max(0, Math.floor(done))
  const hasTimer = Number.isFinite(timerMs) && timerMs > 0

  /**
   * 多状态段 —— **并行显示，不合并**。
   *
   * ⚠ 用户要求：每个状态各自独立成块并排显示，不用 `·` 串成一串。
   *   例：`● 需处理 2   ● 进行中 1 21:15   ● 完成 3`
   *
   * ⚠ 顺序按紧急度：需处理 → 进行中 → 完成
   * ⚠ 「完成」不显示时长（并行显示会太长，用户确认保持简洁）
   *
   * @type {Array<{key:string,label:string,timer:string|null,colorKey:string}>}
   */
  const segments = []

  if (b > 0) {
    segments.push({ key: 'blocked', label: `需处理 ${b}`, timer: null, colorKey: 'blocked', count: b })
  }
  if (r > 0) {
    segments.push({
      key: 'running',
      label: `进行中 ${r}`,
      timer: hasTimer ? formatRunning(timerMs) : null,
      colorKey: 'running',
      count: r,
    })
  }
  if (d > 0) {
    segments.push({ key: 'done', label: d > 1 ? `完成 ${d}` : '完成', timer: null, colorKey: 'done', count: d })
  }

  // 全空 → 空闲
  if (segments.length === 0) {
    segments.push({ key: 'idle', label: '空闲', timer: null, colorKey: 'idle', count: 0 })
  }

  // 主状态 = 优先级最高的段（决定边框色）
  const colorKey = segments[0].colorKey

  // 兼容旧字段：用 ` · ` 串起来（日志/旧代码用）
  const text = segments.map(s => (s.timer ? `${s.label} · ${s.timer}` : s.label)).join(' · ')

  return { text, colorKey, timerMs: hasTimer ? timerMs : null, segments }
}

/**
 * 取最早开始的会话的计时（聚合口径）。
 *
 * 为什么用最早的：多个会话同时跑时，用户关心的是「最久那个跑了多久」，
 * 而不是最新那个。这也是验收 9 的要求。
 *
 * @param {Array<{ startedAt: number|null }>} records
 * @param {number} now
 * @returns {number|null} 毫秒；没有可计时的返回 null
 */
export function earliestTimer(records, now) {
  if (!Array.isArray(records) || records.length === 0) return null
  let earliest = null
  for (const rec of records) {
    const at = rec?.startedAt
    if (Number.isFinite(at) && at > 0) {
      if (earliest === null || at < earliest) earliest = at
    }
  }
  if (earliest === null) return null
  return Math.max(0, now - earliest)
}
