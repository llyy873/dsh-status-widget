// @impl v1-stub
// @fill 超过 256KB 时滚动成 .1，最多留 2 份
// @why  v1 只 append 不滚动。但接口完整（append + size），
//       将来加看门狗时只改本文件，调用方不用动。

/**
 * 桌面状态胶囊 · 泄漏日志（JSON Lines）。
 *
 * v1 状态：只 append，**不滚动**。
 *   - 文件会一直涨（但 v1 只有看门狗才会写，而 v1 不做看门狗 → 实际不会写）
 *   - 接口完整（`append` / `size` / `rotate`），将来填实现
 *
 * @fill 超过 maxBytes 时：leak.log → leak.log.1，leak.log.1 → leak.log.2（最多 2 份）
 */

import { atomicWrite } from './atomic.js'

/**
 * 创建泄漏日志写入器。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.path leak.log 路径
 * @param {number} [input.maxBytes=262144] 256KB
 * @param {number} [input.keep=2] 最多留几份
 * @param {Function} [input.now=Date.now]
 * @returns {object}
 */
export function createLeakLog({ fs, path, maxBytes = 262_144, keep = 2, now = Date.now } = {}) {
  return {
    /**
     * 追加一条（JSON Lines）。
     *
     * v1: 直接 append，不检查大小。
     * @fill append 前先查 size，超过 maxBytes 就 rotate
     *
     * @param {object} entry
     * @returns {Promise<void>}
     */
    async append(entry) {
      const line = `${JSON.stringify({ ...entry, at: now() })}\n`
      try {
        if (typeof fs.appendFile === 'function') {
          await fs.appendFile(path, line, 'utf8')
        } else {
          // 降级：读-拼-写（不是原子，但 v1 极少调用）
          const existing = typeof fs.readFile === 'function'
            ? await fs.readFile(path, 'utf8').catch(() => '')
            : ''
          await atomicWrite({ fs, path, data: existing + line })
        }
      } catch {
        // 日志写失败不能影响主流程
      }
    },

    /**
     * 取当前文件大小。
     *
     * @returns {Promise<number>}
     */
    async size() {
      try {
        const stat = await fs.stat(path)
        return stat.size ?? 0
      } catch {
        return 0
      }
    },

    /**
     * 滚动日志。
     *
     * v1: 空实现（返回 false）。
     * @fill 把 leak.log → leak.log.1，leak.log.1 → leak.log.2，删掉超过 keep 的
     *
     * @returns {Promise<boolean>} 是否真的滚动了
     */
    async rotate() {
      try {
        // 从最老的开始：删掉 {path}.{keep}，然后 keep-1 → keep ... 1 → 2，最后 path → path.1
        for (let i = keep; i >= 1; i--) {
          const from = i === 1 ? path : `${path}.${i - 1}`
          const to = `${path}.${i}`

          if (i === keep) {
            try { await fs.unlink(to) } catch { /* 不存在 */ }
          }

          let exists = false
          try {
            if (typeof fs.access === 'function') {
              await fs.access(from)
              exists = true
            } else {
              await fs.stat(from)
              exists = true
            }
          } catch { exists = false }

          if (exists) {
            try { await fs.rename(from, to) } catch { /* 跳过 */ }
          }
        }
        return true
      } catch {
        return false
      }
    },

    /**
     * 追加前若超限先滚动一次（看门狗用这个）。
     *
     * @param {object} entry
     * @returns {Promise<void>}
     */
    async appendWithRotate(entry) {
      const current = await this.size()
      if (current >= maxBytes) await this.rotate()
      await this.append(entry)
    },

    /** 配置（调试用） */
    get config() {
      return { maxBytes, keep }
    },
  }
}
