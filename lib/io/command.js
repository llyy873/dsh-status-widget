// @impl v1-full
// @fill 完整实现（seq 单调 + 队列只在内存 + ack 出队 + 30 秒过期）
// @why  v1 核心：跳转链路

/**
 * 桌面状态胶囊 · 命令通道。
 *
 * 数据流：
 *   界面点会话行 → 写 command.json（seq 自增）
 *   宿主 stat 文件 → seq 变大 → 进内存队列
 *   网页半边 GET /pending → 取队首 → POST /ack → 出队 → openSession
 *
 * ⚠ 内存防线 2（框架级）：**队列只在内存，不落盘、不累积**。
 *   - ack 立即删
 *   - 30 秒过期删
 *   - DSH 重启后旧 seq 自动失效（宿主启动时把 lastSeq 初始化为文件现值）
 */

import { readJsonSafe, mtimeOf } from './atomic.js'
import { validateCommand } from '../core/schema.js'

/** 命令过期时间（30 秒） */
export const COMMAND_TTL_MS = 30_000

/**
 * 创建命令通道。
 *
 * @param {object} input
 * @param {object} input.fs
 * @param {string} input.path command.json 路径
 * @param {Function} [input.now=Date.now]
 * @param {Function} [input.logger]
 * @returns {object}
 */
export function createCommand({ fs, path, now = Date.now, logger } = {}) {
  /** 上次见到的 seq（单调递增判断） */
  let lastSeq = 0
  /** 上次读到的文件 mtime（避免重复读） */
  let lastMtime = null
  /** 内存队列（不落盘） */
  const queue = []
  /** 已 ack 的 seq 集合（幂等：重复 ack 不报错） */
  const acked = new Set()

  /**
   * 初始化：把 lastSeq 设为文件里现有的值。
   *
   * ⚠ 为什么：宿主重启后，command.json 里可能有旧命令。
   *   如果不初始化 lastSeq，会把这些旧命令当成新命令跳转 —— 用户会很困惑。
   *
   * @returns {Promise<void>}
   */
  async function init() {
    const raw = await readJsonSafe({ fs, path })
    const result = validateCommand(raw)
    if (result.ok) {
      lastSeq = result.value.seq
      lastMtime = await mtimeOf({ fs, path })
      logger?.info?.(`[command] 初始化 lastSeq=${lastSeq}（旧命令不重放）`)
    }
  }

  /**
   * 清掉过期命令（内存防线 2）。
   */
  function evictExpired() {
    const at = now()
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      if (at - queue[i].at > COMMAND_TTL_MS) {
        logger?.info?.(`[command] 命令 seq=${queue[i].seq} 过期，丢弃`)
        queue.splice(i, 1)
      }
    }
  }

  return {
    /** 初始化（宿主 apply 时调一次） */
    init,

    /**
     * 轮询文件（宿主每 500ms 调）。
     *
     * @returns {Promise<{ enqueued: boolean, seq: number|null }>}
     */
    async poll() {
      const mtime = await mtimeOf({ fs, path })
      if (mtime === null) return { enqueued: false, seq: null }
      if (mtime === lastMtime) return { enqueued: false, seq: null }  // 没变，跳过

      lastMtime = mtime
      const raw = await readJsonSafe({ fs, path })
      const result = validateCommand(raw)
      if (!result.ok) return { enqueued: false, seq: null }

      const cmd = result.value

      // seq 没变大 → 旧命令，忽略
      if (cmd.seq <= lastSeq) return { enqueued: false, seq: null }

      // 已 ack 过的也忽略（防重复）
      if (acked.has(cmd.seq)) {
        lastSeq = Math.max(lastSeq, cmd.seq)
        return { enqueued: false, seq: null }
      }

      lastSeq = cmd.seq
      queue.push({ ...cmd, at: now() })
      evictExpired()
      logger?.info?.(`[command] 收到跳转命令 seq=${cmd.seq} → ${cmd.sessionId}`)
      return { enqueued: true, seq: cmd.seq }
    },

    /**
     * 取队首命令（不删）。
     *
     * @returns {object|null}
     */
    peek() {
      evictExpired()
      return queue[0] ?? null
    },

    /**
     * 确认消费（出队）。
     *
     * ⚠ 幂等：重复 ack 同一个 seq 不报错（网页半边可能重试）。
     *
     * @param {number} seq
     * @returns {{ ok: boolean, removed: boolean }}
     */
    ack(seq) {
      const n = Number(seq)
      if (!Number.isFinite(n)) return { ok: false, removed: false }

      acked.add(n)

      // ⚠ 内存防线：acked 只保留最近 100 个，避免长跑进程无限增长
      if (acked.size > 100) {
        const sorted = [...acked].sort((a, b) => a - b)
        const drop = sorted.slice(0, sorted.length - 100)
        for (const d of drop) acked.delete(d)
      }

      const idx = queue.findIndex(c => c.seq === n)
      if (idx < 0) return { ok: true, removed: false }   // 幂等：已经不在队列里

      queue.splice(idx, 1)
      logger?.info?.(`[command] seq=${n} 已 ack 出队`)
      return { ok: true, removed: true }
    },

    /** 队列长度（调试用） */
    get size() {
      evictExpired()
      return queue.length
    },

    /** 当前 lastSeq（调试用） */
    get seq() {
      return lastSeq
    },

    /** 清空（测试用） */
    clear() {
      queue.length = 0
      acked.clear()
    },
  }
}
