// @impl v1-stub
// @fill 多显示器选择（follow / pinned 两种策略）、吸附边缘计算、monitorSignature 加 DPI
// @why  v1 只支持单屏。但接口按多屏写，exe 已按 pickMonitor 的返回值定位窗口，
//       所以将来填实现时 exe 一行不用动。

/**
 * 桌面状态胶囊 · 屏幕几何（纯函数）。
 *
 * v1 状态：单屏。
 *   - `pickMonitor` 返回第一个或 lastMonitor 命中的那个
 *   - `clampToWorkArea` **v1 就真实现**（窗口不能拖到屏幕外）
 *   - `snapToEdge` 恒返回 `edge: null`（不做贴边隐藏）
 *   - `monitorSignature` 返回 `宽x高`（v2 加 DPI 和位置）
 *
 * 零依赖：不 import 任何 DSH 包、不碰 fs。
 */

/**
 * 选一个显示器。
 *
 * @param {object} input
 * @param {Array<{deviceName:string,bounds:{x:number,y:number,width:number,height:number},workArea?:object}>} input.monitors
 * @param {string|null} [input.lastMonitor] 上次用的显示器设备名
 * @param {'follow'|'pinned'} [input.strategy='follow'] v1 恒 follow
 * @param {string|null} [input.pinnedTo=null] v1 恒 null
 * @returns {object|null}
 */
export function pickMonitor({ monitors = [], lastMonitor = null, strategy = 'follow', pinnedTo = null } = {}) {
  const list = Array.isArray(monitors) ? monitors.filter(Boolean) : []
  if (list.length === 0) return null

  // v1: pinned 分支已写（为将来预留），但 strategy 恒为 follow
  if (strategy === 'pinned' && pinnedTo) {
    const pinned = list.find(m => m.deviceName === pinnedTo)
    if (pinned) return pinned
  }

  // follow: 优先 lastMonitor
  if (lastMonitor) {
    const hit = list.find(m => m.deviceName === lastMonitor)
    if (hit) return hit
  }

  return list[0]
}

/**
 * 把窗口坐标夹到工作区内（**v1 就要真实现**，否则窗口会拖出屏幕）。
 *
 * @param {object} input
 * @param {number} input.x
 * @param {number} input.y
 * @param {number} input.width 窗口宽
 * @param {number} input.height 窗口高
 * @param {{x:number,y:number,width:number,height:number}} input.workArea
 * @param {number} [input.margin=0] 留边
 * @returns {{x:number,y:number}}
 */
export function clampToWorkArea({ x, y, width, height, workArea, margin = 0 } = {}) {
  if (!workArea) return { x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) }

  const w = Math.max(0, Number(width) || 0)
  const h = Math.max(0, Number(height) || 0)
  const m = Math.max(0, Number(margin) || 0)

  const minX = workArea.x + m
  const minY = workArea.y + m
  const maxX = workArea.x + workArea.width - w - m
  const maxY = workArea.y + workArea.height - h - m

  // 如果窗口比工作区还大，贴左上角
  const safeX = maxX < minX ? minX : Math.min(maxX, Math.max(minX, Number(x) || 0))
  const safeY = maxY < minY ? minY : Math.min(maxY, Math.max(minY, Number(y) || 0))

  return { x: Math.round(safeX), y: Math.round(safeY) }
}

/**
 * 显示器签名（用于检测显示器变化）。
 *
 * @param {object|null} monitor
 * @returns {string}
 */
export function monitorSignature(monitor) {
  if (!monitor?.bounds) return ''
  const { width = 0, height = 0 } = monitor.bounds
  return `${width}x${height}`
}

/**
 * 吸附到屏幕边缘（**预留接口，v1 不实现**）。
 *
 * @impl v1-stub
 * @fill 将来实现贴边隐藏：
 *   1. 判断窗口距哪条边小于 threshold（默认 12px）
 *   2. 返回 edge: 'left'|'right'|'top'|'bottom'|null
 *   3. hiddenOffset：隐藏时露出多少像素（如 4px，鼠标靠近弹出）
 *   4. x/y：吸附后的实际位置（贴边隐藏时是「露出一条」的位置）
 *
 * @why 用户明确要求「以后做贴边隐藏」，接口先定完整（四边 + hiddenOffset），
 *      将来只改本函数，exe 的拖动/定位逻辑一行不用动。
 *
 * @param {object} input
 * @param {number} input.x 窗口左上角 x
 * @param {number} input.y 窗口左上角 y
 * @param {number} input.width 窗口宽
 * @param {number} input.height 窗口高
 * @param {{x:number,y:number,width:number,height:number}} input.workArea 屏幕工作区
 * @param {number} [input.threshold=12] 吸附阈值（像素）
 * @param {number} [input.peekPx=4] 隐藏时露出的像素
 * @returns {{
 *   edge: 'left'|'right'|'top'|'bottom'|null,
 *   x: number,
 *   y: number,
 *   hiddenOffset: number,
 *   shouldHide: boolean
 * }}
 */
export function snapToEdge({ x, y, workArea, width = 0, height = 0, threshold = 12, peekPx = 4 } = {}) {
  const wx = Math.round(Number(x) || 0)
  const wy = Math.round(Number(y) || 0)
  const w = Math.max(0, Math.round(Number(width) || 0))
  const h = Math.max(0, Math.round(Number(height) || 0))
  const t = Math.max(0, Number(threshold) || 0)
  const peek = Math.max(0, Number(peekPx) || 0)

  const none = { edge: null, x: wx, y: wy, hiddenOffset: 0, shouldHide: false }

  // 没有工作区信息 → 不吸附
  if (!workArea || typeof workArea !== 'object') return none

  const waLeft = Math.round(Number(workArea.x) || 0)
  const waTop = Math.round(Number(workArea.y) || 0)
  const waW = Math.max(0, Math.round(Number(workArea.width) || 0))
  const waH = Math.max(0, Math.round(Number(workArea.height) || 0))
  if (waW <= 0 || waH <= 0) return none
  const waRight = waLeft + waW
  const waBottom = waTop + waH

  // 距四条边的距离（正值=在屏幕内，负值=已出界）
  const distLeft = wx - waLeft
  const distRight = waRight - (wx + w)
  const distTop = wy - waTop
  const distBottom = waBottom - (wy + h)

  /**
   * ⚠ 用户确认：v1 只做左/右吸附；上/下留接口。
   *   要启用上/下，把下面两个分支的 `false &&` 去掉即可。
   *   （上/下贴边会挡状态栏/任务栏，一般不启用）
   */
  const ENABLE_TOP_BOTTOM = false

  // ── 左边缘 ──
  if (Math.abs(distLeft) <= t) {
    return {
      edge: 'left',
      x: waLeft,                       // 吸附位置：贴左边缘
      y: wy,
      hiddenOffset: 0,                 // 未隐藏
      shouldHide: false,
      // 供调用方计算隐藏位置：x = waLeft - w + peek
      hideX: waLeft - w + peek,
      hideY: wy,
    }
  }

  // ── 右边缘 ──
  if (Math.abs(distRight) <= t) {
    return {
      edge: 'right',
      x: waRight - w,                  // 吸附位置：贴右边缘
      y: wy,
      hiddenOffset: 0,
      shouldHide: false,
      hideX: waRight - peek,           // 隐藏位置：左侧只剩 peek
      hideY: wy,
    }
  }

  // ── 上边缘（接口留好，默认不启用）──
  if (ENABLE_TOP_BOTTOM && Math.abs(distTop) <= t) {
    return {
      edge: 'top',
      x: wx,
      y: waTop,
      hiddenOffset: 0,
      shouldHide: false,
      hideX: wx,
      hideY: waTop - h + peek,
    }
  }

  // ── 下边缘（接口留好，默认不启用）──
  if (ENABLE_TOP_BOTTOM && Math.abs(distBottom) <= t) {
    return {
      edge: 'bottom',
      x: wx,
      y: waBottom - h,
      hiddenOffset: 0,
      shouldHide: false,
      hideX: wx,
      hideY: waBottom - peek,
    }
  }

  return none
}

/**
 * 计算某个吸附边对应的「隐藏位置」（缩出屏幕，只留 peekPx）。
 *
 * ⚠ 与 snapToEdge 返回的 hideX/hideY 等价，单独抽出来给 exe 侧对照。
 *
 * @param {object} input
 * @param {'left'|'right'|'top'|'bottom'} input.edge 吸附边
 * @param {number} input.x 吸附时的 x
 * @param {number} input.y 吸附时的 y
 * @param {number} input.width 窗口宽
 * @param {number} input.height 窗口高
 * @param {object} input.workArea 工作区
 * @param {number} input.peekPx 露出像素
 * @returns {{x:number,y:number}}
 */
export function hiddenPosition({ edge, x, y, width = 0, height = 0, workArea, peekPx = 4 } = {}) {
  const wx = Math.round(Number(x) || 0)
  const wy = Math.round(Number(y) || 0)
  const w = Math.round(Number(width) || 0)
  const h = Math.round(Number(height) || 0)
  const peek = Math.max(0, Number(peekPx) || 0)

  if (!workArea || typeof workArea !== 'object') return { x: wx, y: wy }

  const waLeft = Math.round(Number(workArea.x) || 0)
  const waTop = Math.round(Number(workArea.y) || 0)
  const waRight = waLeft + Math.max(0, Math.round(Number(workArea.width) || 0))
  const waBottom = waTop + Math.max(0, Math.round(Number(workArea.height) || 0))

  switch (edge) {
    case 'left': return { x: waLeft - w + peek, y: wy }
    case 'right': return { x: waRight - peek, y: wy }
    case 'top': return { x: wx, y: waTop - h + peek }
    case 'bottom': return { x: wx, y: waBottom - peek }
    default: return { x: wx, y: wy }
  }
}
