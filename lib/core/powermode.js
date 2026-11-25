// @impl v1-stub
// @fill 实现 SHQueryUserNotificationState + GetForegroundWindow 检测，
//       按 notificationState + 前台进程名判定 video/game/suspended/dnd
// @why  v1 不做全屏特殊处理（恒返回 normal）。但 exe 已按 resolvePowerMode 的
//       返回值执行（Timer 间隔从 pollMs 读、静音从 silent 读），
//       所以将来只改本文件，exe 一行不用动。

/**
 * 桌面状态胶囊 · 性能模式判定（纯函数）。
 *
 * v1 状态：恒返回 `normal`。
 *
 * ⚠ 返回结构必须完整（5 个字段），因为 exe 真的按它执行：
 *   - `pollMs`     → 设置 Timer.Interval
 *   - `silent`     → 决定是否静音
 *   - `showCapsule`→ 决定是否显示窗口
 *
 * @fill 五种模式的完整判定（见 v1 spec §13 或全功能版 §13）
 */

/** 五种模式 */
export const POWER_MODES = ['normal', 'video', 'game', 'suspended', 'dnd']

/** 各模式的默认参数 */
export const MODE_DEFAULTS = {
  normal: { pollMs: 500, silent: false, showCapsule: true },
  video: { pollMs: 1000, silent: true, showCapsule: true },
  game: { pollMs: 2000, silent: false, showCapsule: false },
  suspended: { pollMs: 2000, silent: true, showCapsule: false },
  dnd: { pollMs: 1000, silent: true, showCapsule: true },
}

/**
 * 判定当前性能模式。
 *
 * v1: 恒返回 normal。
 *
 * @param {object} input
 * @param {number} [input.notificationState] SHQueryUserNotificationState 返回值 0-6
 * @param {{processName:string,isFullscreen:boolean}|null} [input.foreground]
 * @param {object} [input.settings] 用 settings.pollMs
 * @returns {{ mode: string, reason: string, pollMs: number, silent: boolean, showCapsule: boolean }}
 */
export function resolvePowerMode({ notificationState, foreground, settings } = {}) {
  const basePoll = Number(settings?.pollMs) > 0 ? Number(settings.pollMs) : 500

  // ── v1: 恒 normal ──
  // @fill 下面这段替换成真判定：
  //   if (notificationState === 0) return suspended   // 锁屏
  //   if (notificationState === 5) return dnd         // 勿扰
  //   if (notificationState === 2) return game        // D3D 独占全屏
  //   if (isBrowser(foreground) && isFullscreen) return video
  //   if (isGame(foreground) || (isFullscreen && !isBrowser)) return game
  //   return normal

  return {
    mode: 'normal',
    reason: 'v1-not-implemented',
    pollMs: basePoll,
    silent: false,
    showCapsule: true,
  }
}

/**
 * 调系统 API 探测（v1 不调）。
 *
 * @param {object} input
 * @param {Function} [input.queryNotificationState] 返回 0-6
 * @param {Function} [input.getForeground] 返回 { processName, isFullscreen }
 * @param {object} [input.settings]
 * @returns {{ mode, reason, pollMs, silent, showCapsule }}
 */
export function detectPowerMode({ queryNotificationState, getForeground, settings } = {}) {
  // v1: 不调系统 API（避免开销和兼容性问题），直接返回 normal
  return resolvePowerMode({ notificationState: 4, foreground: null, settings })
}

/**
 * 按模式取参数（带 fallback）。
 *
 * @param {string} mode
 * @param {object} [settings]
 * @returns {{ pollMs:number, silent:boolean, showCapsule:boolean }}
 */
export function modeParams(mode, settings = {}) {
  const base = MODE_DEFAULTS[mode] ?? MODE_DEFAULTS.normal
  return {
    pollMs: base.pollMs,
    silent: base.silent,
    showCapsule: base.showCapsule,
  }
}
