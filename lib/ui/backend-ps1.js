// @impl v1-none
// @fill 实现 ps1 回退后端：probe 检查 powershell.exe 存在，prepare 返回 ps1 启动参数
// @why  v1 不启用 ps1 回退（只在 csc 编译失败时才需要）。
//       probe 恒返回 false，所以 supervisor 永远不会选它。
//       ⚠ 但文件存在、契约完整，将来只需改 probe + prepare 两处。

/**
 * 桌面状态胶囊 · 界面后端 B（PowerShell 脚本回退）。
 *
 * v1 状态：**不启用**。`probe()` 恒返回 false。
 *
 * 为什么保留这个文件：
 *   如果 v1 直接删掉，将来要加回退时得重新想「契约长什么样」。
 *   现在文件在、契约在、supervisor 已经支持多后端，
 *   将来只需把 `probe` 改成真检查、`prepare` 改成返回 ps1 参数。
 */

import { interpretExitCode } from './backend.js'

/**
 * 创建 ps1 后端。
 *
 * @param {object} input
 * @param {string} [input.scriptPath] widget.ps1 路径
 * @param {string} [input.powershellPath] powershell.exe 路径
 * @param {Function} [input.exists]
 * @returns {object} BackendContract
 */
export function createBackendPs1({
  scriptPath = '',
  powershellPath = '',
  exists,
} = {}) {
  return {
    id: 'ps1',

    /**
     * 探测：v1 恒 false（不启用）。
     *
     * @fill 改成 `exists(powershellPath) && exists(scriptPath)`
     * @returns {boolean}
     */
    probe() {
      // v1: 不启用
      return false
    },

    /**
     * 准备：v1 抛 NotImplemented。
     *
     * @fill 返回 { command: powershellPath, args: ['-NoProfile', '-STA', '-File', scriptPath] }
     * @returns {Promise<{command: string, args: string[]}>}
     */
    async prepare() {
      throw new Error('NotImplemented: ps1 后端（v1 不启用）')
    },

    startupTimeoutMs: 20_000,

    /**
     * 解释退出码（ps1 的退出码语义和 exe 一致）。
     * @param {number} code
     * @returns {{kind: string, restart: boolean}}
     */
    interpretExit(code) {
      return interpretExitCode(code)
    },
  }
}
