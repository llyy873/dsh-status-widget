// @impl v1-full
// @fill 完整实现（薄封装 ctx.timer.debounce/throttle）
// @why  v1 核心：闪烁去抖、事件唤醒去抖、徽标计时

/**
 * 桌面状态胶囊 · 去抖/节流/计时（薄封装）。
 *
 * ⚠ 为什么是「薄封装」而不是自己实现：
 *   DSH 官方 `ctx.timer` 已提供 `debounce` / `throttle` / `timeout`，
 *   且**自带 dispose**（不需要手写清理）。
 *   自己实现会多一份「忘了 clearTimeout」的泄漏风险。
 *
 * 本文件只做两件事：
 *   ① 把官方 timer 包装成业务语义（闪烁去抖、唤醒去抖、徽标计时）
 *   ② 提供纯函数版本（便于单测，不依赖 ctx）
 *
 * 零依赖（纯函数部分）：不 import 任何 DSH 包。
 */

/**
 * 创建一个可手动触发的「倒计时开关」。
 *
 * 用途：徽标显示 3 秒后自动消失、闪烁序列结束。
 *
 * 纯函数版（不依赖 timer），测试时手动 advance 时间。
 *
 * @param {object} input
 * @param {number} input.durationMs 持续时间
 * @param {Function} [input.onExpire] 到期回调
 * @returns {{ start: Function, stop: Function, isActive: Function, remainingMs: Function }}
 */
export function createCountdown({ durationMs, onExpire } = {}) {
  let startedAt = null
  const duration = Math.max(0, Number(durationMs) || 0)

  return {
    /** 开始（或重新开始）倒计时 */
    start(now) {
      startedAt = Number.isFinite(now) ? now : Date.now()
    },
    /** 停止 */
    stop() {
      startedAt = null
    },
    /** 是否在倒计时中 */
    isActive(now) {
      if (startedAt === null) return false
      const at = Number.isFinite(now) ? now : Date.now()
      return at - startedAt < duration
    },
    /** 剩余毫秒（未激活返回 0） */
    remainingMs(now) {
      if (startedAt === null) return 0
      const at = Number.isFinite(now) ? now : Date.now()
      return Math.max(0, duration - (at - startedAt))
    },
    /**
     * 检查是否刚到期（调用方每 tick 调一次）。
     * @returns {boolean} true 表示「这一 tick 刚到期」，且会自动 stop
     */
    checkExpired(now) {
      if (startedAt === null) return false
      const at = Number.isFinite(now) ? now : Date.now()
      if (at - startedAt >= duration) {
        startedAt = null
        if (typeof onExpire === 'function') onExpire(at)
        return true
      }
      return false
    },
  }
}

/**
 * 纯函数版去抖：判断「这次事件该不该触发」。
 *
 * 用途：事件唤醒的 5 秒去抖、闪烁的 200ms 去抖。
 *
 * @param {object} input
 * @param {number|null} input.lastAt 上次触发时间
 * @param {number} input.now 当前时间
 * @param {number} input.windowMs 去抖窗口
 * @returns {{ shouldFire: boolean, nextAt: number|null }}
 */
export function debounceGate({ lastAt, now, windowMs } = {}) {
  const at = Number.isFinite(now) ? now : Date.now()
  const win = Math.max(0, Number(windowMs) || 0)
  if (lastAt === null || lastAt === undefined) return { shouldFire: true, nextAt: at }
  if (at - lastAt >= win) return { shouldFire: true, nextAt: at }
  return { shouldFire: false, nextAt: lastAt }
}

/**
 * 闪烁序列状态机（纯函数）。
 *
 * 用途：完成时闪 10 次（亮 500ms / 暗 500ms）。
 *
 * @param {object} input
 * @param {number} input.times 总次数
 * @param {number} input.onMs 亮时长
 * @param {number} input.offMs 暗时长
 * @param {number} input.startedAt 开始时间
 * @param {number} input.now 当前时间
 * @returns {{ phase: 'idle'|'on'|'off'|'done', index: number, remaining: number }}
 */
export function flashPhase({ times, onMs, offMs, startedAt, now } = {}) {
  const total = Math.max(0, Math.floor(Number(times) || 0))
  if (total === 0) return { phase: 'idle', index: 0, remaining: 0 }

  const t0 = Number.isFinite(startedAt) ? startedAt : null
  if (t0 === null) return { phase: 'idle', index: 0, remaining: total }

  const at = Number.isFinite(now) ? now : Date.now()
  const elapsed = Math.max(0, at - t0)
  const on = Math.max(1, Number(onMs) || 500)
  const off = Math.max(1, Number(offMs) || 500)
  const cycle = on + off
  const totalMs = total * cycle

  if (elapsed >= totalMs) return { phase: 'done', index: total, remaining: 0 }

  const index = Math.floor(elapsed / cycle)
  const inCycle = elapsed % cycle
  const phase = inCycle < on ? 'on' : 'off'
  return { phase, index, remaining: total - index - (phase === 'off' ? 1 : 0) }
}

/**
 * 创建基于官方 ctx.timer 的业务去抖器。
 *
 * ⚠ 必须传入真实的 `ctx.timer`（来自 `ctx.get('timer')`），否则返回 no-op。
 *
 * @param {object} input
 * @param {object} input.timer 官方 timer 服务
 * @param {Function} input.callback
 * @param {number} input.delayMs
 * @returns {{ trigger: Function, dispose: Function }}
 */
export function createDebouncer({ timer, callback, delayMs } = {}) {
  if (!timer || typeof timer.debounce !== 'function') {
    // 拿不到官方 timer → no-op（不崩，但也不去抖）
    return {
      trigger: () => { if (typeof callback === 'function') callback() },
      dispose: () => {},
    }
  }
  const fn = timer.debounce(callback, Math.max(0, Number(delayMs) || 0))
  return {
    trigger: () => fn(),
    dispose: () => {
      if (typeof fn.dispose === 'function') fn.dispose()
    },
  }
}
