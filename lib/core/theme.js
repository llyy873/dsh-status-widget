// @impl v1-stub
// @fill 读 themes/*.json 套用预设、自定义状态检测（theme 变 custom）
// @why  v1 只做 1 套主题（macos），参数直接在 settings.appearance 里调。
//       但接口按多主题写，将来加预设时只改本文件。

/**
 * 桌面状态胶囊 · 主题应用（纯函数）。
 *
 * v1 状态：只有 1 套（macos），`resolveTheme` 对其他名字返回 null，
 * 调用方用 settings.appearance 的当前值。
 *
 * @fill 从 themes/ 目录读任意预设，深合并到 appearance
 */

/**
 * 应用主题预设到 appearance。
 *
 * @param {object} baseAppearance 当前 appearance（settings 里的）
 * @param {object|null} themePreset 主题预设（v1 恒 null）
 * @returns {object} 合并后的 appearance
 */
export function applyAppearance(baseAppearance = {}, themePreset = null) {
  if (!themePreset || typeof themePreset !== 'object') return baseAppearance
  return { ...baseAppearance, ...themePreset.appearance }
}

/**
 * 按名字取主题预设。
 *
 * v1: 只认 'macos'，返回 null（用默认值）；其他也返回 null。
 *
 * @param {string} name
 * @param {Record<string, object>} [themes] 主题表（v1 不用）
 * @returns {object|null}
 */
export function resolveTheme(name, themes = {}) {
  if (!name || name === 'custom') return null
  // v1: 不读主题文件，全部返回 null → 用 settings.appearance 的值
  return themes?.[name] ?? null
}

/**
 * 判断改单项后主题是否应该变成 custom。
 *
 * @param {string} currentTheme
 * @param {string} changedKey appearance 里被改的键
 * @returns {string} 新的 theme 名
 */
export function themeAfterEdit(currentTheme, changedKey) {
  if (currentTheme === 'custom') return 'custom'
  // 改了 appearance 的任一键 → custom
  return changedKey ? 'custom' : currentTheme
}
