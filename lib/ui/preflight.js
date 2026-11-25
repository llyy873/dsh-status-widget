// @impl v1-full
// @fill 完整实现（探测 csc / PowerShell / DWM / DPI / OS 版本）
// @why  v1 核心：兼容性统一探测（不是到处 try/catch）

/**
 * 桌面状态胶囊 · 启动自检。
 *
 * ⚠ 兼容性框架机制：**启动时探测一次，缓存结果，全局读**。
 *
 * 为什么不在运行时逐个 try/catch：
 *   ① 散落各处 → 同一个探测写 5 遍，可能不一致
 *   ② 每次 try/catch 有开销（每秒 2 次就不小）
 *   ③ 排查时不知道「现在用的是哪一档」
 *
 * 探测方法都是**只读**（读文件存在性、查类型、读 OS 版本、查导出符号），
 * **不实际调 DWM**（避免副作用）。
 *
 * ⚠ 本文件不 import 任何 DSH 包，也不 import node:fs ——
 *   所有探测依赖由调用方通过 `env` 注入，便于单测。
 */

/**
 * 探测能力。
 *
 * @param {object} input
 * @param {object} [input.env] 环境信息（测试注入）
 * @param {boolean} [input.env.cscExists]
 * @param {string} [input.env.cscPath]
 * @param {boolean} [input.env.powershellExists]
 * @param {string} [input.env.powershellPath]
 * @param {boolean} [input.env.mediaPlayerAvailable]
 * @param {string} [input.env.mediaPlayerReason]
 * @param {number} [input.env.osBuild]
 * @param {number} [input.env.scale]
 * @param {boolean} [input.env.hasShcore]
 * @param {boolean} [input.env.hasContextApi]
 * @param {Function} [input.logger]
 * @returns {object} 探测结果（结构固定，见 v1 spec §13）
 */
export function preflight({ env = {}, logger } = {}) {
  const osBuild = Number(env.osBuild) || 0
  const isWin11 = osBuild >= 22_000

  // csc 编译器（.NET Framework 4.x）
  const csc = {
    available: env.cscExists === true,
    path: env.cscExists === true ? (env.cscPath ?? null) : null,
    version: env.cscVersion ?? null,
  }
  if (!csc.available) {
    logger?.warn?.('[preflight] csc.exe 不可用 → 界面将回退 PowerShell（如果可用）')
  }

  // PowerShell（回退后端）
  const powershell = {
    available: env.powershellExists === true,
    path: env.powershellExists === true ? (env.powershellPath ?? null) : null,
  }
  if (!powershell.available && !csc.available) {
    logger?.error?.('[preflight] csc 和 PowerShell 都不可用 → 界面无法启动')
  }

  // 音频栈（v1 用 Beep，但探测结果留着将来用）
  const mediaPlayer = {
    available: env.mediaPlayerAvailable === true,
    reason: env.mediaPlayerAvailable === true ? null : (env.mediaPlayerReason ?? 'unavailable'),
  }

  // DWM 能力（只读 OS 版本判断，不实际调用）
  const dwm = {
    acrylic: isWin11,
    mica: isWin11,
    corner: isWin11,
  }
  if (!dwm.acrylic) {
    logger?.warn?.(`[preflight] OS build ${osBuild} < 22000 → 毛玻璃退纯色，圆角退 GraphicsPath`)
  }

  // DPI API
  const dpi = {
    contextApi: env.hasContextApi === true,   // SetProcessDpiAwarenessContext (Win10 1703+)
    shcoreApi: env.hasShcore === true,        // SetProcessDpiAwareness (Win8.1+)
  }

  return {
    csc,
    powershell,
    mediaPlayer,
    dwm,
    dpi,
    os: {
      build: osBuild,
      isWin11,
      scale: Number(env.scale) || 1,
    },
  }
}

/**
 * 根据探测结果决定「用哪个界面后端」。
 *
 * @param {object} caps preflight 的结果
 * @returns {{ backend: 'exe'|'ps1'|null, reason: string }}
 */
export function pickBackend(caps) {
  if (caps?.csc?.available) return { backend: 'exe', reason: 'csc-available' }
  if (caps?.powershell?.available) return { backend: 'ps1', reason: 'csc-missing' }
  return { backend: null, reason: 'no-runtime' }
}

/**
 * 根据探测结果决定「毛玻璃降级到哪一档」。
 *
 * @param {object} caps
 * @param {string} [requested='acrylic'] 用户要的档位
 * @returns {{ backdrop: 'acrylic'|'mica'|'semi'|'solid', reason: string }}
 */
export function pickBackdrop(caps, requested = 'acrylic') {
  // 用户主动降级 → 尊重
  if (requested === 'solid') return { backdrop: 'solid', reason: 'user-requested' }
  if (requested === 'mica') {
    return caps?.dwm?.mica
      ? { backdrop: 'mica', reason: 'user-requested' }
      : { backdrop: 'semi', reason: 'mica-unavailable' }
  }
  // acrylic（默认）
  if (caps?.dwm?.acrylic) return { backdrop: 'acrylic', reason: 'available' }
  if (caps?.dwm?.mica) return { backdrop: 'mica', reason: 'acrylic-unavailable' }
  return { backdrop: 'semi', reason: 'dwm-unavailable' }
}

/**
 * 根据探测结果决定「DPI 用哪个 API」。
 *
 * @param {object} caps
 * @returns {{ api: 'context'|'shcore'|'none', reason: string }}
 */
export function pickDpiApi(caps) {
  if (caps?.dpi?.contextApi) return { api: 'context', reason: 'available' }
  if (caps?.dpi?.shcoreApi) return { api: 'shcore', reason: 'context-unavailable' }
  return { api: 'none', reason: 'both-unavailable' }
}
