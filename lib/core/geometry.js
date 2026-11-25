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
 * 吸附到屏幕边缘。
 *
 * v1: 恒返回 `{ edge: null, x, y }`（不做贴边隐藏）。
 * @fill 靠近左右边缘 threshold 内时返回 edge: 'left'|'right' 和吸附后的 x
 *
 * @param {object} input
 * @returns {{ edge: 'left'|'right'|null, x: number, y: number }}
 */
export function snapToEdge({ x, y, workArea, width = 0, threshold = 12 } = {}) {
  // v1: 不吸附
  return { edge: null, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) }
}
