// @impl v1-full
// @fill 完整实现（csc 编译 + 新鲜度检查）
// @why  v1 核心：后端 A 的 prepare

/**
 * 桌面状态胶囊 · 界面后端 A（csc 编译 exe）。
 *
 * ⚠ 实现 BackendContract 的 5 个成员：
 *   id / probe / prepare / startupTimeoutMs / interpretExit
 */

import { compile } from './compiler.js'
import { interpretExitCode } from './backend.js'

/**
 * 创建 exe 后端。
 *
 * @param {object} input
 * @param {string} input.cscPath csc.exe 路径
 * @param {string} input.sourceDir ui-exe/ 目录
 * @param {string} input.outputPath build/Widget.exe
 * @param {Function} input.exec
 * @param {Function} [input.stat]
 * @param {Function} [input.exists]
 * @returns {object} BackendContract
 */
export function createBackendExe({
  cscPath,
  sourceDir,
  outputPath,
  exec,
  stat,
  exists,
} = {}) {
  return {
    id: 'exe',

    /**
     * 探测：csc.exe 是否存在。
     * @returns {boolean}
     */
    probe() {
      if (typeof exists !== 'function') return false
      return exists(cscPath) === true
    },

    /**
     * 准备：编译（如果源码比 exe 新）。
     *
     * @param {object} ctx
     * @param {object} [ctx.logger]
     * @returns {Promise<{command: string, args: string[]}>}
     */
    async prepare({ logger } = {}) {
      const result = await compile({
        cscPath,
        sourceDir,
        outputPath,
        exec,
        stat,
        logger,
      })

      if (!result.ok) {
        throw new Error(`编译失败：${result.message ?? 'unknown'}`)
      }

      if (result.skipped) {
        logger?.info?.('[backend-exe] 复用已编译的 exe')
      }

      return { command: outputPath, args: [] }
    },

    startupTimeoutMs: 15_000,

    /**
     * 解释退出码。
     * @param {number} code
     * @returns {{kind: string, restart: boolean}}
     */
    interpretExit(code) {
      return interpretExitCode(code)
    },
  }
}
