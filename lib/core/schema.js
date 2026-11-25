// @impl v1-full
// @fill 完整实现（三个 JSON 的校验 + 夹取 + 迁移）
// @why  v1 核心：设置越界不崩、旧配置能迁移

/**
 * 桌面状态胶囊 · schema 校验与夹取（纯函数）。
 *
 * 职责：
 *   ① 校验三个 JSON（settings / snapshot / command）
 *   ② 越界夹取（用户手改文件填了 999，不能崩，要夹到上限）
 *   ③ 版本迁移（settings v1→v2 的 theme 移位、position v1→v2 的单坐标→monitors）
 *
 * 为什么单独一个文件：
 *   夹取规则如果散落在 io 层各处，改一处容易漏。集中在这里，改规则只动一个文件。
 *
 * 零依赖：不 import 任何 DSH 包、不碰 fs。
 */

// ══ 默认值（唯一来源，io 层和界面都读这里）══════════════════

export const DEFAULT_SETTINGS = {
  v: 2,
  collapsed: { height: 32, minHeight: 24, maxHeight: 48, minWidth: 120, maxWidth: 260 },
  expanded: { width: 320, minWidth: 240, maxWidth: 800, maxRows: 30, titleChars: 24, animMs: 200 },
  fontSize: 12,
  appearance: {
    fontFamily: 'Segoe UI',
    cornerRadius: 16,
    dotSize: 6,
    backdrop: 'acrylic',
  },
  theme: 'macos',
  /**
   * 全屏场景（spec §13）。
   *
   * ⚠ 反直觉策略（用户明确要求）：
   *   浏览器全屏 → 胶囊弹出来显示，但静音
   *   游戏全屏   → 不弹胶囊，但响（音量降低）
   */
  fullscreen: {
    /** 总开关（false = 恒 normal，检测完全不跑） */
    enabled: true,
    /** 判定切换的去抖时长（毫秒，防模式抖动） */
    debounceMs: 2000,
    /** 检测周期（毫秒） */
    checkMs: 2000,
    /** game 模式的音量缩放（0.3 = 三成音量） */
    gameVolumeScale: 0.35,
  },
  /**
   * 内存看门狗（验收 32/33）。
   *
   * ⚠ 文档明确要求：**设置页不显示这一组**，只能手改文件。
   * ⚠ 超限 → 窗口写 leak.log + 退出码 8（本次不再拉起）。
   * ⚠ 调试：把 baselineMultiplier 调到 1.01 可立刻触发。
   */
  memory: {
    baselinePrivateMB: 30,
    baselineHandles: 400,
    baselineGdi: 60,
    baselineMultiplier: 1.8,
    checkMs: 60_000,
    warmupMs: 120_000,
  },
  /**
   * 完成态停留时长（用户确认 2 分钟）。
   *
   * ⚠ 超过这个时长，完成会话转「空闲」从胶囊消散（避免越积越多）。
   */
  doneLingerMs: 120_000,
  pollMs: 500,
  staleMs: 15_000,
  flash: { enabled: true, times: 10, onMs: 500, offMs: 500, scale: 1.04 },
  /**
   * 贴边隐藏（spec §4.4）。
   *
   * @impl v1-full（左/右；上/下留接口）
   * @fill 四边吸附（Top/Bottom）代码已留分支，只需在 DetectEdge 里打开
   * @why  用户确认：先做左/右，四边接口留好
   */
  edge: {
    /** 总开关 */
    enabled: true,
    /** 距边缘多少 px 内算「贴边」 */
    threshold: 12,
    /** 隐藏时露出多少 px */
    peekPx: 6,
    /** 鼠标离开多久后隐藏（毫秒） */
    hideDelayMs: 600,
    /** 隐藏/弹出的滑动动画时长（毫秒，0=瞬间） */
    animMs: 180,
    /**
     * 隐藏时若会话状态变化（卡住/完成/报错）自动弹出提醒。
     *
     * @impl v1-full
     * @fill 用户确认要（A），保留开关便于关闭
     */
    popOutOnEvent: true,
    /** 两次自动弹出最小间隔（毫秒，5 秒内不重复） */
    popOutCooldownMs: 5000,
  },
  sound: {
    enabled: true,
    blocked: { volume: 0.6, audio: null, beep: [880, 120] },
    done: { volume: 0.6, audio: null, beep: [988, 100, 1319, 120] },
    error: { volume: 0.6, audio: null, beep: [392, 110, 330, 130] },
  },
  colors: {
    light: { blocked: '#E8A33D', running: '#2EA043', done: '#D93F36', idle: '#B8B8B8' },
    dark: { blocked: '#F0B44A', running: '#3FB950', done: '#F0655B', idle: '#6E6E6E' },
  },
}

/** 各字段的取值范围 */
export const RANGES = {
  collapsedHeight: [24, 48],
  collapsedWidth: [120, 400],
  expandedWidth: [240, 800],
  maxRows: [1, 50],
  titleChars: [8, 60],
  fontSize: [10, 22],
  cornerRadius: [0, 24],
  dotSize: [4, 12],
  animMs: [0, 500],
  pollMs: [200, 5000],
  doneLingerMs: [1000, 3_600_000],
  flashTimes: [1, 30],
  flashMs: [100, 2000],
  volume: [0, 1],
}

// ══ 基础工具 ══════════════════════════════════════════════

/**
 * 夹取数字到区间。
 *
 * ⚠ 陷阱：`Number(null) === 0`、`Number('') === 0`、`Number([]) === 0`，
 *   如果不先排除这些「假数字」，null 会被夹成最小值而不是返回 fallback。
 *   所以先用 `typeof` 和空值检查挡掉。
 *
 * @param {*} value
 * @param {[number, number]} range
 * @param {number} fallback
 * @returns {number}
 */
export function clampNumber(value, range, fallback) {
  // 挡掉 null / undefined / 空字符串 / 空数组 / 布尔
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value === 'boolean') return fallback
  if (Array.isArray(value)) return fallback

  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  const [lo, hi] = range
  return Math.min(hi, Math.max(lo, n))
}

/**
 * 校验颜色格式 `#RRGGBB`。
 * @param {*} value
 * @param {string} fallback
 * @returns {string}
 */
export function clampColor(value, fallback) {
  if (typeof value !== 'string') return fallback
  const s = value.trim()
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback
}

/**
 * 深合并：把 partial 覆盖到 base（只覆盖存在的键）。
 * ⚠ 数组整体替换，不逐项合并。
 * @param {object} base
 * @param {object} partial
 * @returns {object}
 */
export function deepMerge(base, partial) {
  if (partial === null || partial === undefined) return base
  if (typeof partial !== 'object' || Array.isArray(partial)) return partial
  const out = Array.isArray(base) ? [...base] : { ...base }
  for (const [key, value] of Object.entries(partial)) {
    const baseValue = out[key]
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      baseValue !== null &&
      typeof baseValue === 'object' &&
      !Array.isArray(baseValue)
    ) {
      out[key] = deepMerge(baseValue, value)
    } else {
      out[key] = value
    }
  }
  return out
}

// ══ settings 迁移 ═════════════════════════════════════════

/**
 * settings v1 → v2 迁移。
 *
 * v1 的问题：`theme` 写在 `appearance` 内部，但「选主题 = 批量覆盖 appearance」，
 * theme 自己也在覆盖范围内 → 逻辑循环。v2 把 theme 提到顶层。
 *
 * @param {object} raw 原始配置
 * @returns {object} 迁移后的配置（不改原对象）
 */
export function migrateSettings(raw) {
  if (raw === null || typeof raw !== 'object') return { ...DEFAULT_SETTINGS }
  const out = { ...raw }

  // 已经是 v2 且有顶层 theme → 只清掉 appearance 里的残留
  const appearanceTheme = out.appearance?.theme
  if (out.theme === undefined && typeof appearanceTheme === 'string') {
    out.theme = appearanceTheme
  }
  if (out.appearance && 'theme' in out.appearance) {
    const { theme: _drop, ...restAppearance } = out.appearance
    out.appearance = restAppearance
  }

  // 两者都没有 → custom（说明用户改过 appearance 的单项）
  if (out.theme === undefined) {
    out.theme = out.appearance ? 'custom' : 'macos'
  }

  // 未知主题名 → custom
  const knownThemes = ['macos', 'default', 'minimal', 'custom']
  if (!knownThemes.includes(out.theme)) out.theme = 'custom'

  out.v = 2
  return out
}

// ══ settings 校验与夹取 ═══════════════════════════════════

/**
 * 校验并夹取 settings。**永远返回一个合法的配置对象，不抛异常。**
 *
 * @param {object} raw 原始配置（可能缺字段、越界、类型错）
 * @returns {{ ok: boolean, value: object, errors: string[] }}
 */
export function validateSettings(raw) {
  const errors = []
  const migrated = migrateSettings(raw)
  const d = DEFAULT_SETTINGS

  // ── collapsed ──
  const collapsedHeight = clampNumber(
    migrated.collapsed?.height, RANGES.collapsedHeight, d.collapsed.height,
  )
  if (migrated.collapsed?.height !== undefined && migrated.collapsed.height !== collapsedHeight) {
    errors.push(`collapsed.height 越界，夹到 ${collapsedHeight}`)
  }

  let minWidth = clampNumber(migrated.collapsed?.minWidth, RANGES.collapsedWidth, d.collapsed.minWidth)
  let maxWidth = clampNumber(migrated.collapsed?.maxWidth, RANGES.collapsedWidth, d.collapsed.maxWidth)
  // minWidth 必须小于 maxWidth，否则对调
  if (minWidth >= maxWidth) {
    errors.push(`collapsed.minWidth(${minWidth}) >= maxWidth(${maxWidth})，已对调`)
    const t = minWidth
    minWidth = Math.min(maxWidth, RANGES.collapsedWidth[0])
    maxWidth = Math.max(t, minWidth + 10)
  }

  // ── expanded ──
  const expandedWidth = clampNumber(migrated.expanded?.width, RANGES.expandedWidth, d.expanded.width)
  const maxRows = clampNumber(migrated.expanded?.maxRows, RANGES.maxRows, d.expanded.maxRows)
  const titleChars = clampNumber(migrated.expanded?.titleChars, RANGES.titleChars, d.expanded.titleChars)
  const animMs = clampNumber(migrated.expanded?.animMs, RANGES.animMs, d.expanded.animMs)

  // ── 字号 / 外观 ──
  const fontSize = clampNumber(migrated.fontSize, RANGES.fontSize, d.fontSize)
  const cornerRadius = clampNumber(migrated.appearance?.cornerRadius, RANGES.cornerRadius, d.appearance.cornerRadius)
  const dotSize = clampNumber(migrated.appearance?.dotSize, RANGES.dotSize, d.appearance.dotSize)
  const backdrop = ['acrylic', 'mica', 'solid'].includes(migrated.appearance?.backdrop)
    ? migrated.appearance.backdrop
    : d.appearance.backdrop

  // ── 轮询 / 心跳 ──
  const pollMs = clampNumber(migrated.pollMs, RANGES.pollMs, d.pollMs)
  let staleMs = clampNumber(migrated.staleMs, [1000, 300_000], d.staleMs)
  // staleMs 必须 ≥ pollMs × 3（否则会误判宿主已死）
  const minStale = pollMs * 3
  if (staleMs < minStale) {
    errors.push(`staleMs(${staleMs}) < pollMs×3(${minStale})，夹到 ${minStale}`)
    staleMs = minStale
  }

  // ── 闪烁 ──
  const flash = {
    enabled: migrated.flash?.enabled !== false,
    times: clampNumber(migrated.flash?.times, RANGES.flashTimes, d.flash.times),
    onMs: clampNumber(migrated.flash?.onMs, RANGES.flashMs, d.flash.onMs),
    offMs: clampNumber(migrated.flash?.offMs, RANGES.flashMs, d.flash.offMs),
    scale: clampNumber(migrated.flash?.scale, [1, 1.5], d.flash.scale),
  }

  // ── 声音（对象结构，为将来音频管理留口）──
  const sound = {
    enabled: migrated.sound?.enabled !== false,
    blocked: normalizeSoundSlot(migrated.sound?.blocked, d.sound.blocked),
    done: normalizeSoundSlot(migrated.sound?.done, d.sound.done),
    error: normalizeSoundSlot(migrated.sound?.error, d.sound.error),
  }

  // ── 颜色 ──
  const colors = {
    light: normalizeColors(migrated.colors?.light, d.colors.light),
    dark: normalizeColors(migrated.colors?.dark, d.colors.dark),
  }

  // ── 贴边隐藏 ──
  const edge = {
    enabled: migrated.edge?.enabled !== false,
    threshold: clampNumber(migrated.edge?.threshold, [4, 60], d.edge.threshold),
    peekPx: clampNumber(migrated.edge?.peekPx, [2, 20], d.edge.peekPx),
    hideDelayMs: clampNumber(migrated.edge?.hideDelayMs, [100, 5000], d.edge.hideDelayMs),
    animMs: clampNumber(migrated.edge?.animMs, [0, 1000], d.edge.animMs),
    popOutOnEvent: migrated.edge?.popOutOnEvent !== false,
    popOutCooldownMs: clampNumber(migrated.edge?.popOutCooldownMs, [500, 60_000], d.edge.popOutCooldownMs),
  }

  // ── 全屏场景（设置页不显示，只改文件）──
  const fullscreen = {
    enabled: migrated.fullscreen?.enabled !== false,
    debounceMs: clampNumber(migrated.fullscreen?.debounceMs, [200, 30000], d.fullscreen.debounceMs),
    checkMs: clampNumber(migrated.fullscreen?.checkMs, [500, 30000], d.fullscreen.checkMs),
    gameVolumeScale: clampNumber(migrated.fullscreen?.gameVolumeScale, [0, 1], d.fullscreen.gameVolumeScale),
  }

  // ── 内存看门狗（不在设置页显示，只改文件）──
  const memory = {
    baselinePrivateMB: clampNumber(migrated.memory?.baselinePrivateMB, [5, 500], d.memory.baselinePrivateMB),
    baselineHandles: clampNumber(migrated.memory?.baselineHandles, [50, 10000], d.memory.baselineHandles),
    baselineGdi: clampNumber(migrated.memory?.baselineGdi, [5, 5000], d.memory.baselineGdi),
    baselineMultiplier: clampNumber(migrated.memory?.baselineMultiplier, [1.01, 10], d.memory.baselineMultiplier),
    checkMs: clampNumber(migrated.memory?.checkMs, [1000, 3_600_000], d.memory.checkMs),
    warmupMs: clampNumber(migrated.memory?.warmupMs, [0, 3_600_000], d.memory.warmupMs),
  }

  return {
    ok: errors.length === 0,
    errors,
    value: {
      v: 2,
      collapsed: { height: collapsedHeight, minWidth, maxWidth },
      expanded: { width: expandedWidth, maxRows, titleChars, animMs },
      fontSize,
      appearance: {
        fontFamily: typeof migrated.appearance?.fontFamily === 'string' && migrated.appearance.fontFamily
          ? migrated.appearance.fontFamily
          : d.appearance.fontFamily,
        cornerRadius,
        dotSize,
        backdrop,
      },
      theme: migrated.theme,
      doneLingerMs: clampNumber(migrated.doneLingerMs, RANGES.doneLingerMs, d.doneLingerMs),
      pollMs,
      staleMs,
      flash,
      sound,
      colors,
      edge,
      memory,
      fullscreen,
    },
  }
}

/** 单个声音槽位标准化 */
function normalizeSoundSlot(raw, fallback) {
  const beep = Array.isArray(raw?.beep) && raw.beep.length >= 2 && raw.beep.every(n => Number.isFinite(Number(n)))
    ? raw.beep.map(Number)
    : fallback.beep
  return {
    volume: clampNumber(raw?.volume, RANGES.volume, fallback.volume),
    audio: typeof raw?.audio === 'string' && raw.audio ? raw.audio : null,
    beep,
  }
}

/** 一组颜色标准化 */
function normalizeColors(raw, fallback) {
  return {
    blocked: clampColor(raw?.blocked, fallback.blocked),
    running: clampColor(raw?.running, fallback.running),
    done: clampColor(raw?.done, fallback.done),
    idle: clampColor(raw?.idle, fallback.idle),
  }
}

// ══ position 迁移与校验 ═══════════════════════════════════

/**
 * position v1 → v2 迁移。
 *
 * v1：`{ x, y, edge }`（单屏）
 * v2：`{ v: 2, monitors: { deviceName: { x, y, edge } }, lastMonitor, monitorSignature }`
 *
 * @param {object} raw
 * @param {string} [currentMonitor] 当前主屏设备名（v1 迁移时用）
 * @returns {object} v2 结构
 */
export function migratePosition(raw, currentMonitor = '\\\\.\\DISPLAY1') {
  if (raw === null || typeof raw !== 'object') {
    return { v: 2, monitors: {}, lastMonitor: null, monitorSignature: null }
  }

  // 已经是 v2
  if (raw.v === 2 && raw.monitors && typeof raw.monitors === 'object') {
    return raw
  }

  // v1 裸坐标 → v2
  if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
    return {
      v: 2,
      monitors: {
        [currentMonitor]: {
          x: raw.x,
          y: raw.y,
          edge: raw.edge ?? null,
        },
      },
      lastMonitor: currentMonitor,
      monitorSignature: null,
    }
  }

  // 无法识别 → 空结构（调用方用默认位置）
  return { v: 2, monitors: {}, lastMonitor: null, monitorSignature: null }
}

/**
 * 校验 position。
 * @param {object} raw
 * @returns {{ ok: boolean, value: object }}
 */
export function validatePosition(raw) {
  const v2 = migratePosition(raw)
  const monitors = {}
  for (const [name, pos] of Object.entries(v2.monitors ?? {})) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) continue
    monitors[name] = {
      x: Math.round(Number(pos.x)),
      y: Math.round(Number(pos.y)),
      edge: ['left', 'right'].includes(pos.edge) ? pos.edge : null,
    }
  }
  return {
    ok: true,
    value: {
      v: 2,
      monitors,
      lastMonitor: typeof v2.lastMonitor === 'string' ? v2.lastMonitor : null,
      monitorSignature: typeof v2.monitorSignature === 'string' ? v2.monitorSignature : null,
    },
  }
}

// ══ command 校验 ══════════════════════════════════════════

/**
 * 校验命令。
 * @param {object} raw
 * @returns {{ ok: boolean, value: object|null }}
 */
export function validateCommand(raw) {
  if (raw === null || typeof raw !== 'object') return { ok: false, value: null }
  const seq = Number(raw.seq)
  const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId : ''
  if (!Number.isFinite(seq) || seq <= 0) return { ok: false, value: null }
  if (sessionId === '') return { ok: false, value: null }
  return {
    ok: true,
    value: {
      v: 1,
      seq: Math.floor(seq),
      sessionId,
      at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
    },
  }
}

// ══ snapshot 校验 ═════════════════════════════════════════

/**
 * 校验快照（界面读之前过一遍，防半截文件）。
 * @param {object} raw
 * @returns {{ ok: boolean, value: object|null }}
 */
export function validateSnapshot(raw) {
  if (raw === null || typeof raw !== 'object') return { ok: false, value: null }
  if (!Array.isArray(raw.sessions)) return { ok: false, value: null }
  if (!raw.summary || typeof raw.summary !== 'object') return { ok: false, value: null }
  if (!raw.collapsed || typeof raw.collapsed.text !== 'string') return { ok: false, value: null }

  const validStates = ['running', 'blocked', 'done', 'idle']
  const sessions = raw.sessions
    .filter(s => s && typeof s.id === 'string' && validStates.includes(s.state))
    .map(s => ({
      id: s.id,
      title: typeof s.title === 'string' ? s.title : '',
      workspace: s.workspace && typeof s.workspace === 'object'
        ? { id: String(s.workspace.id ?? ''), name: String(s.workspace.name ?? '') }
        : null,
      state: s.state,
      startedAt: Number.isFinite(Number(s.startedAt)) ? Number(s.startedAt) : null,
      startedAtEstimated: s.startedAtEstimated === true,
      blocked: s.blocked && typeof s.blocked === 'object'
        ? {
          kind: ['approval', 'question', 'error'].includes(s.blocked.kind) ? s.blocked.kind : 'approval',
          since: Number.isFinite(Number(s.blocked.since)) ? Number(s.blocked.since) : null,
          toolName: typeof s.blocked.toolName === 'string' ? s.blocked.toolName : null,
        }
        : null,
      lastTurnMs: Number.isFinite(Number(s.lastTurnMs)) ? Number(s.lastTurnMs) : null,
      truncated: s.truncated === true,
    }))

  return {
    ok: true,
    value: {
      v: Number(raw.v) || 2,
      at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : 0,
      summary: {
        running: Math.max(0, Math.floor(Number(raw.summary.running) || 0)),
        blocked: Math.max(0, Math.floor(Number(raw.summary.blocked) || 0)),
        done: Math.max(0, Math.floor(Number(raw.summary.done) || 0)),
        idle: Math.max(0, Math.floor(Number(raw.summary.idle) || 0)),
      },
      sessions,
      groups: Array.isArray(raw.groups) ? raw.groups : [],
      total: Math.max(sessions.length, Math.floor(Number(raw.total) || sessions.length)),
      collapsed: {
        text: raw.collapsed.text,
        colorKey: validStates.includes(raw.collapsed.colorKey) ? raw.collapsed.colorKey : 'idle',
        timerMs: Number.isFinite(Number(raw.collapsed.timerMs)) ? Number(raw.collapsed.timerMs) : null,
      },
    },
  }
}
