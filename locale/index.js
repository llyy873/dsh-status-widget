// @impl v1-full
// @fill 完整实现（设置页文案）
// @why  v1 核心：设置页需要 label

/**
 * 设置页文案（简化的 locale 解析）。
 *
 * v1 只支持中英两种，从 locale/*.json 读。
 */

const ZH = {
  title: '悬浮窗',
  'group.size': '尺寸与行为',
  'group.color': '状态颜色',
  'group.sound': '声音',
  'group.appearance': '外观',
}

const EN = {
  title: 'Floating Widget',
  'group.size': 'Size & Behavior',
  'group.color': 'State Colors',
  'group.sound': 'Sound',
  'group.appearance': 'Appearance',
}

/**
 * 解析一条文案。
 *
 * @param {string} key
 * @param {object} [ctx] Cordis 上下文（可选，用 ctx.locale）
 * @returns {string}
 */
export function resolveLocale(key, ctx) {
  try {
    const locale = ctx?.get?.('locale')
    if (locale && typeof locale.getLocale === 'function') {
      const snap = locale.getLocale()
      const id = snap?.id ?? snap?.locale ?? 'zh-CN'
      if (String(id).toLowerCase().startsWith('en')) return EN[key] ?? ZH[key] ?? key
    }
  } catch {
    // 拿不到就用中文
  }
  return ZH[key] ?? key
}
