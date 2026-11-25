// @impl v1-full
// @fill 完整实现（v2 快照写盘 + 原子覆盖，不 append）
// @why  v1 核心：内存防线 2（不累积）

/**
 * 桌面状态胶囊 · 快照写盘。
 *
 * ⚠ 内存/磁盘防线 2（框架级）：
 *   快照**只保留最新一份**，原子覆盖，**绝不 append**。
 *   如果 append，文件会一直涨 → 界面读取越来越慢 → 最终 OOM。
 *
 * ⚠ 职责边界：本文件**只负责序列化 + 原子写**，不做任何计算。
 *   聚合（分组、排序、collapsed 文案）在 `lib/core/aggregate.js`。
 */

import { atomicWriteJson, readJsonSafe, mtimeOf } from './atomic.js'
import { validateSnapshot } from '../core/schema.js'

/**
 * 创建快照读写器。
 *
 * @param {object} input
 * @param {object} input.fs fs/promises（可注入）
 * @param {string} input.path snapshot.json 路径
 * @param {Function} [input.logger]
 * @returns {object}
 */
export function createSnapshot({ fs, path, logger } = {}) {
  let lastMtime = null
  let cached = null

  return {
    /**
     * 写快照（原子覆盖）。
     *
     * @param {object} snapshot 已经是最终形状（aggregate.buildSnapshot 的输出）
     * @returns {Promise<void>}
     */
    async write(snapshot) {
      // 只序列化 + 原子写，不做计算
      await atomicWriteJson({ fs, path, value: snapshot, space: 0 })
      cached = snapshot
      lastMtime = await mtimeOf({ fs, path })
    },

    /**
     * 读快照（校验过）。
     *
     * @returns {Promise<object|null>} null 表示文件不存在/损坏（调用方沿用上次）
     */
    async read() {
      const raw = await readJsonSafe({ fs, path })
      if (raw === null) return null
      const result = validateSnapshot(raw)
      if (!result.ok) {
        logger?.warn?.('[snapshot] 快照格式不对，忽略这份')
        return null
      }
      cached = result.value
      lastMtime = await mtimeOf({ fs, path })
      return result.value
    },

    /**
     * 只在 mtime 变化时读（界面每 500ms 调，避免无谓读盘）。
     *
     * @returns {Promise<object|null>} null 表示没变或读失败
     */
    async readIfChanged() {
      const mtime = await mtimeOf({ fs, path })
      if (mtime === null) return null
      if (mtime === lastMtime) return null
      return this.read()
    },

    /** 当前缓存（readIfChanged 返回 null 时用） */
    current() {
      return cached
    },

    /** 当前 mtime（调试用） */
    get mtime() {
      return lastMtime
    },
  }
}
