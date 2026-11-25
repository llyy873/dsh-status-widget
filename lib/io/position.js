// @impl v1-full
// @fill 完整实现（v2 结构，单屏；多屏时只改 pickMonitor 调用）
// @why  v1 核心 + 预留 1（position v2 结构，将来加贴边/多屏不用迁移）

/**
 * 桌面状态胶囊 · 位置读写。
 *
 * ⚠ 预留 1（框架级）：**v1 就按 v2 结构写**，即使只有一台显示器。
 *
 * v2 结构：
 *   {
 *     v: 2,
 *     monitors: { "\\\\.\\DISPLAY1": { x, y, edge: null } },
 *     lastMonitor: "\\\\.\\DISPLAY1",
 *     monitorSignature: "2048x1152"
 *   }
 *
 * 为什么这样写：
 *   将来加「贴边隐藏」只需让 edge 有值（'left'/'right'），**不用迁移**；
 *   加「多显示器」只需往 monitors 里多写一项，**不用迁移**。
 *   多写约 15 行，省约 1 小时返工。
 */

import { atomicWriteJson, readJsonSafe } from './atomic.js'
import { migratePosition, validatePosition } from '../core/schema.js'

/**
 * 创建位置读写器。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.path position.json 路径
 * @param {string} [input.defaultMonitor='\\\\.\\DISPLAY1']
 * @param {Function} [input.logger]
 * @returns {object}
 */
export function createPosition({
  fs,
  path,
  defaultMonitor = '\\\\.\\DISPLAY1',
  logger,
} = {}) {
  return {
    /**
     * 读位置（自动迁移 v1 → v2）。
     *
     * @returns {Promise<{ monitors: object, lastMonitor: string|null, monitorSignature: string|null }>}
     */
    async read() {
      const raw = await readJsonSafe({ fs, path })
      if (raw === null) {
        return { v: 2, monitors: {}, lastMonitor: null, monitorSignature: null }
      }
      const migrated = migratePosition(raw, defaultMonitor)
      const result = validatePosition(migrated)
      if (raw.v !== 2) {
        logger?.info?.('[position] 从旧结构迁移到 v2')
      }
      return result.value
    },

    /**
     * 写位置（v2 结构）。
     *
     * @param {object} input
     * @param {string} input.monitor 显示器设备名
     * @param {number} input.x
     * @param {number} input.y
     * @param {'left'|'right'|null} [input.edge=null] v1 恒 null
     * @param {string} [input.signature]
     * @returns {Promise<object>} 写入后的完整结构
     */
    async write({ monitor = defaultMonitor, x, y, edge = null, signature = null } = {}) {
      // 先读现有的（保留其他显示器的记录）
      const current = await this.read()

      const next = {
        v: 2,
        monitors: {
          ...current.monitors,
          [monitor]: {
            x: Math.round(Number(x) || 0),
            y: Math.round(Number(y) || 0),
            edge: ['left', 'right'].includes(edge) ? edge : null,
          },
        },
        lastMonitor: monitor,
        monitorSignature: signature ?? current.monitorSignature ?? null,
      }

      await atomicWriteJson({ fs, path, value: next, space: 2 })
      return next
    },

    /**
     * 取某台显示器上的位置（没有返回 null）。
     *
     * @param {string} [monitor]
     * @returns {Promise<{x:number,y:number,edge:string|null}|null>}
     */
    async forMonitor(monitor = defaultMonitor) {
      const current = await this.read()
      const hit = current.monitors?.[monitor]
      if (!hit) return null
      return { x: hit.x, y: hit.y, edge: hit.edge ?? null }
    },

    /**
     * 删掉某台显示器的记录（显示器消失时调）。
     *
     * @param {string} monitor
     * @returns {Promise<object>}
     */
    async removeMonitor(monitor) {
      const current = await this.read()
      if (!current.monitors?.[monitor]) return current
      const { [monitor]: _drop, ...rest } = current.monitors
      const next = {
        ...current,
        monitors: rest,
        lastMonitor: current.lastMonitor === monitor ? null : current.lastMonitor,
      }
      await atomicWriteJson({ fs, path, value: next, space: 2 })
      return next
    },
  }
}
