// @impl v1-full
// @fill 完整实现（拉起/监督/退出码语义/重启上限/清残留）
// @why  v1 核心：只调契约 5 成员，不 import 具体后端

/**
 * 桌面状态胶囊 · 界面进程监督。
 *
 * ⚠ 可插拔的硬保证（验收 65）：**只调契约的 5 个成员，绝不 import backend-exe**。
 *
 * 职责：
 *   ① 选后端（probe 通过的第一个）
 *   ② prepare（可能编译）
 *   ③ 拉起进程
 *   ④ 监控退出，按退出码决定是否重启
 *   ⑤ 重启上限（10 分钟 3 次）
 *   ⑥ 清 widget.lock 残留
 */

import { validateBackend, interpretExitCode } from './backend.js'

/** 重启窗口（10 分钟） */
export const RESTART_WINDOW_MS = 10 * 60 * 1000
/** 窗口内最多重启几次 */
export const MAX_RESTARTS = 3

/**
 * 创建监督器。
 *
 * @param {object} input
 * @param {object[]} input.backends 后端列表（按优先级）
 * @param {Function} input.spawn (command, args) => {pid, onExit(cb)}
 * @param {Function} [input.now=Date.now]
 * @param {Function} [input.logger]
 * @param {object} [input.prepareCtx] prepare 需要的上下文（settingsDir / sourceDir 等）
 * @returns {object}
 */
export function createSupervisor({
  backends = [],
  spawn,
  now = Date.now,
  logger,
  prepareCtx = {},
  /** leak.log 路径（退出码 8 时读出来转发给 logger.error，验收 32 期望 ①b） */
  leakLogPath = null,
  /** 读文件（注入，便于测试）；默认用 node:fs/promises */
  readFileImpl = null,
  /**
   * 转发泄漏记录的回调（宿主注入：通常 logger.error + writeDiag 双写）。
   * @type {((line: string) => void) | null}
   */
  onLeakLog = null,
  /**
   * 关键生命周期事件回调（退出 / 重启 / 放弃）。
   *
   * ⚠ 为什么需要它：supervisor 内部用 `logger.info` 记这些事，而宿主注入的
   *   logger.info **不落 boot.log**（见 host.js 拉起界面处的注释）。导致崩溃
   *   后从 boot.log 完全看不出「有没有触发重启、为什么没起来」。
   *   本回调让宿主把这些事件写进 boot.log，事后可查。
   *
   * @type {((line: string) => void) | null}
   */
  onEvent = null,
} = {}) {
  /** 重启时间戳记录（内存防线：不累积，只留窗口内的） */
  let restartLog = []
  /** 当前进程 */
  let current = null
  /** 当前用的后端 */
  let activeBackend = null
  /** 是否已被要求停止（停止后不再重启） */
  let stopped = false

  /** 清掉窗口外的重启记录 */
  function evictOldRestarts() {
    const at = now()
    restartLog = restartLog.filter(t => at - t < RESTART_WINDOW_MS)
  }

  /** 还能重启吗 */
  function canRestart() {
    evictOldRestarts()
    return restartLog.length < MAX_RESTARTS
  }

  return {
    /**
     * 选一个能用的后端（probe 通过的第一个）。
     *
     * @returns {object|null}
     */
    pickBackend() {
      for (const backend of backends) {
        const check = validateBackend(backend)
        if (!check.ok) {
          logger?.warn?.(`[supervisor] 后端不合契约，跳过：${check.errors.join('; ')}`)
          continue
        }
        try {
          if (backend.probe()) return backend
        } catch (error) {
          logger?.warn?.(`[supervisor] 后端 ${backend.id} probe 抛异常：${String(error)}`)
        }
      }
      return null
    },

    /**
     * 启动。
     *
     * @returns {Promise<{ ok: boolean, pid?: number, backend?: string, message?: string }>}
     */
    async start() {
      stopped = false

      const backend = this.pickBackend()
      if (!backend) {
        return { ok: false, message: '没有可用后端（csc 和 PowerShell 都不可用）' }
      }
      activeBackend = backend

      // prepare（可能编译）
      let prepared
      try {
        prepared = await backend.prepare({ ...prepareCtx, logger })
      } catch (error) {
        logger?.error?.(`[supervisor] ${backend.id} prepare 失败：${String(error)}`)
        return { ok: false, message: String(error) }
      }

      if (!prepared?.command) {
        return { ok: false, message: 'prepare 没返回 command' }
      }

      // 拉起
      try {
        current = spawn(prepared.command, prepared.args ?? [])
      } catch (error) {
        logger?.error?.(`[supervisor] spawn 失败：${String(error)}`)
        return { ok: false, message: String(error) }
      }

      logger?.info?.(`[supervisor] 已启动 ${backend.id}（pid ${current.pid}）`)
      onEvent?.(`[supervisor] 已启动 pid=${current.pid}（${backend.id}）`)

      // 监控退出
      if (typeof current.onExit === 'function') {
        current.onExit((code) => {
          const verdict = backend.interpretExit(code)
          logger?.info?.(`[supervisor] 界面退出 code=${code} kind=${verdict.kind}`)
          onEvent?.(`[supervisor] 界面退出 code=${code} kind=${verdict.kind}`)

          if (stopped) return
          if (!verdict.restart) {
            logger?.info?.('[supervisor] 不重启（用户关闭或内存自杀）')
            onEvent?.(`[supervisor] 不重启（${verdict.kind}）`)

            // ⚠ 验收 32 期望 ①b：退出码 8（内存自杀）→ 读 leak.log 转发给 logger.error
            //   窗口进程拿不到 ctx，不能自己调 logger，必须宿主接力。
            if (verdict.kind === 'leak') {
              void (async () => {
                try {
                  if (!leakLogPath) return
                  const readFile = readFileImpl ?? (await import('node:fs/promises')).readFile
                  const text = await readFile(leakLogPath, 'utf8')
                  if (!text) return
                  // 只转发最后一条（最新的泄漏记录）
                  const lines = String(text).trim().split('\n').filter(Boolean)
                  const last = lines[lines.length - 1] ?? ''
                  if (!last) return
                  logger?.error?.(`[status-widget][leak] ${last}`)
                  onLeakLog?.(last)
                } catch (error) {
                  logger?.warn?.(`[supervisor] 读 leak.log 失败：${String(error?.message ?? error)}`)
                }
              })()
            }
            return
          }

          if (!canRestart()) {
            logger?.warn?.(`[supervisor] ${RESTART_WINDOW_MS / 60000} 分钟内已重启 ${MAX_RESTARTS} 次，放弃`)
            onEvent?.(`[supervisor] 放弃（${RESTART_WINDOW_MS / 60000} 分钟内已重启 ${MAX_RESTARTS} 次）`)
            return
          }

          restartLog.push(now())
          logger?.info?.('[supervisor] 准备重启')
          onEvent?.('[supervisor] 准备重启')
          void this.start()
        })
      }

      return { ok: true, pid: current.pid, backend: backend.id }
    },

    /**
     * 停止（不再重启）。
     *
     * @returns {Promise<void>}
     */
    async stop() {
      stopped = true
      if (current && typeof current.kill === 'function') {
        try {
          current.kill()
        } catch (error) {
          logger?.warn?.(`[supervisor] kill 失败：${String(error)}`)
        }
      }
      current = null
    },

    /** 状态 */
    status() {
      evictOldRestarts()
      return {
        running: current !== null,
        pid: current?.pid ?? null,
        backend: activeBackend?.id ?? null,
        restarts: restartLog.length,
      }
    },

    /** 重启记录（调试用） */
    get restarts() {
      evictOldRestarts()
      return [...restartLog]
    },
  }
}

/** 重新导出退出码语义（便捷） */
export { interpretExitCode }
