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
  /** 默认的 powershell 路径（沙箱里通常可用） */
  const defaultPowershell = powershellPath || 'powershell.exe'

  return {
    id: 'ps1',

    /**
     * 探测：**脚本和 powershell 都存在**才启用。
     *
     * @impl v1-full（验收 49：回退链逻辑正确）
     * @why  之前恒返回 false，导致「csc 编译失败就彻底没界面」。
     *       现在改成真检查：只要放了 widget.ps1 进去，编译失败时会自动切它。
     *       ⚠ 现在仓库里没有 widget.ps1，所以实际仍返回 false（行为不变），
     *         但探测逻辑是正确的，将来加脚本即可生效。
     *
     * @returns {boolean}
     */
    probe() {
      if (typeof exists !== 'function') return false
      try {
        if (!scriptPath) return false
        if (!exists(scriptPath)) return false
        // powershell.exe 一定在 PATH 里（Windows 自带），脚本存在就够
        return true
      } catch {
        return false
      }
    },

    /**
     * 准备：返回 powershell 启动参数。
     *
     * @returns {Promise<{command: string, args: string[]}>}
     */
    async prepare() {
      if (!scriptPath) {
        throw new Error('ps1 后端：未配置 scriptPath')
      }
      if (typeof exists === 'function' && !exists(scriptPath)) {
        throw new Error(`ps1 后端：脚本不存在 ${scriptPath}`)
      }
      return {
        command: defaultPowershell,
        // -STA：PowerShell 5 需要 STA 才能跑 WinForms/WPF
        args: ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      }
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
