// @impl v1-full
// @fill 3 套内置主题预设 + 自定义检测 + themes/*.json 覆盖
// @why  文档 §4.1/§58：**选主题 = 把预设值写进 appearance**（不是运行时叠加），
//       所以 exe 只需读 appearance，不用管 theme 字段。

/**
 * 桌面状态胶囊 · 主题预设（纯函数）。
 *
 * 设计（文档 §4.1）：
 *   - 选主题 → 预设的 appearance 值**写进 settings.appearance**
 *   - 之后手改任一项 → theme 变 'custom'
 *   - exe 只读 appearance，不解析 theme
 *
 * 增删预设只改本文件（或放 themes/*.json 让 host 读后合并）。
 */

/**
 * 内置主题预设。
 *
 * ⚠ 只含 appearance 字段（不碰 colors/sound 等）。
 */
export const THEME_PRESETS = {
  macos: {
    label: 'macOS',
    appearance: {
      fontFamily: 'Segoe UI',
      cornerRadius: 16,
      dotSize: 6,
      backdrop: 'acrylic',
    },
    expandedAnimMs: 200,
  },
  default: {
    label: 'Default',
    appearance: {
      fontFamily: 'Segoe UI',
      cornerRadius: 10,
      dotSize: 7,
      backdrop: 'solid',
    },
    expandedAnimMs: 120,
  },
  minimal: {
    label: 'Minimal',
    appearance: {
      fontFamily: 'Segoe UI',
      cornerRadius: 4,
      dotSize: 5,
      backdrop: 'solid',
    },
    expandedAnimMs: 0,
  },
}

/** 预设名列表（含 custom） */
export const THEME_NAMES = [...Object.keys(THEME_PRESETS), 'custom']

/**
 * 应用主题预设到 appearance。
 *
 * @param {object} baseAppearance 当前 appearance
 * @param {object|null} themePreset 预设（含 appearance 字段）
 * @returns {object} 合并后的 appearance（不修改入参）
 */
export function applyAppearance(baseAppearance = {}, themePreset = null) {
  if (!themePreset || typeof themePreset !== 'object') return baseAppearance
  const presetAppearance = themePreset.appearance
  if (!presetAppearance || typeof presetAppearance !== 'object') return baseAppearance
  return { ...baseAppearance, ...presetAppearance }
}

/**
 * 按名字取主题预设。
 *
 * @param {string} name
 * @param {Record<string, object>} [themes] 额外预设（如从 themes/*.json 读的），优先于内置
 * @returns {object|null} null = 不应用（custom 或未知）
 */
export function resolveTheme(name, themes = {}) {
  if (!name || name === 'custom') return null
  return themes?.[name] ?? THEME_PRESETS[name] ?? null
}

/**
 * 判断改单项后主题是否应该变成 custom。
 *
 * @param {string} currentTheme
 * @param {object} baseAppearance
 * @param {object} patchAppearance 本次要改的项
 * @returns {string} 'custom' 或原主题名
 */
export function themeAfterEdit(currentTheme, baseAppearance = {}, patchAppearance = {}) {
  if (!currentTheme || currentTheme === 'custom') return 'custom'
  const preset = resolveTheme(currentTheme)
  if (!preset) return 'custom'

  const current = applyAppearance(baseAppearance, preset)
  // 有任何一项与预设不同 → custom
  for (const key of Object.keys(patchAppearance)) {
    if (patchAppearance[key] !== current[key]) return 'custom'
  }
  return currentTheme
}

/**
 * 选主题时要一起写入的完整 patch。
 *
 * ⚠ client 选主题时 POST 这个，一次性把 theme + appearance 写掉，
 *   避免分两次写导致中间状态不一致。
 *
 * @param {string} name
 * @param {object} [baseAppearance] 当前 appearance（补齐预设没定义的键）
 * @param {Record<string, object>} [themes]
 * @returns {{theme:string, appearance?:object, expanded?:object}}
 */
export function themePatch(name, baseAppearance = {}, themes = {}) {
  if (!name || name === 'custom') return { theme: 'custom' }

  const preset = resolveTheme(name, themes)
  if (!preset) return { theme: name }

  const patch = { theme: name }

  const appearance = applyAppearance(baseAppearance, preset)
  const cleanAppearance = {}
  for (const key of Object.keys(preset.appearance ?? {})) {
    cleanAppearance[key] = appearance[key]
  }
  patch.appearance = cleanAppearance

  if (Number.isFinite(preset.expandedAnimMs)) {
    patch.expanded = { animMs: preset.expandedAnimMs }
  }

  return patch
}