// @impl v1-full
// @fill 完整实现（csc 编译 + 新鲜度检查 + 失败回退）
// @why  v1 核心：界面后端 A 的准备步骤

/**
 * 桌面状态胶囊 · csc 编译。
 *
 * 职责：
 *   ① 检查 build/Widget.exe 是否比 ui-exe/*.cs 新（新鲜度）
 *   ② 旧了就调 csc.exe 编译
 *   ③ 编译失败返回错误（调用方回退 ps1）
 *
 * ⚠ 不 import node:child_process —— 由调用方注入 `exec`，便于单测。
 */

/**
 * 编译界面。
 *
 * @param {object} input
 * @param {string} input.cscPath csc.exe 路径
 * @param {string} input.sourceDir ui-exe/ 目录
 * @param {string} input.outputPath build/Widget.exe
 * @param {string[]} [input.sources] 源文件列表（不传则用默认）
 * @param {Function} input.exec (command, args) => Promise<{code, stdout, stderr}>
 * @param {Function} [input.stat] (path) => Promise<{mtimeMs}|null>
 * @param {Function} [input.logger]
 * @returns {Promise<{ok: boolean, skipped?: boolean, code?: number, message?: string}>}
 */
export async function compile({
  cscPath,
  sourceDir,
  outputPath,
  sources,
  exec,
  stat,
  logger,
} = {}) {
  if (typeof exec !== 'function') {
    return { ok: false, message: 'compile: 缺 exec' }
  }

  const files = sources ?? [
    'Models.cs',
    'Widget.cs',
    'Render.cs',
    'Theme.cs',
    'Fonts.cs',
    'Backdrop.cs',
    'Audio.cs',
    'Interact.cs',
    'PowerMode.cs',
    'Logo.cs',
  ]

  // ② 编译（⚠ 必须带 manifest，否则 DPI 感知不生效）

  // WPF 程序集目录（csc 默认找不到，必须给完整路径）
  const wpfDir = join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "WPF")

  const args = [
    '/nologo',
    '/target:winexe',
    '/optimize+',
    `/out:${outputPath}`,
    `/win32manifest:${join(sourceDir, 'app.manifest')}`,
    '/r:System.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Core.dll',
    '/r:System.Web.Extensions.dll',
    '/r:Microsoft.CSharp.dll',
    // ⚠ WPF 程序集不在 csc 的默认搜索路径，必须给完整路径（用于 mp3 播放）
    '/r:' + join(wpfDir, 'PresentationCore.dll'),
    '/r:' + join(wpfDir, 'WindowsBase.dll'),
  ]

  // ① 新鲜度检查：exe 比所有 .cs 都新 → 跳过
  if (typeof stat === 'function') {
    const exeStat = await stat(outputPath).catch(() => null)
    if (exeStat) {
      let newestSource = 0
      for (const name of files) {
        const s = await stat(join(sourceDir, name)).catch(() => null)
        if (s && s.mtimeMs > newestSource) newestSource = s.mtimeMs
      }
      if (newestSource > 0 && exeStat.mtimeMs >= newestSource) {
        logger?.info?.('[compiler] exe 比源码新，跳过编译')
        return { ok: true, skipped: true }
      }
    }
  }

  // ② 编译（args 已在上方定义）

  logger?.info?.(`[compiler] 开始编译：${cscPath}`)

  try {
    const result = await exec(cscPath, args)
    if (result.code !== 0) {
      logger?.warn?.(`[compiler] 编译失败（code ${result.code}）：${result.stderr?.slice(0, 500) ?? ''}`)
      return { ok: false, code: result.code, message: result.stderr ?? 'compile failed' }
    }
    logger?.info?.('[compiler] 编译成功')
    return { ok: true }
  } catch (error) {
    logger?.warn?.(`[compiler] 编译异常：${String(error)}`)
    return { ok: false, message: String(error) }
  }
}

/**
 * 拼路径（不依赖 node:path，便于测试）。
 * @param {...string} parts
 * @returns {string}
 */
function join(...parts) {
  return parts
    .filter(p => typeof p === 'string' && p !== '')
    .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, '')))
    .join('\\')
}
