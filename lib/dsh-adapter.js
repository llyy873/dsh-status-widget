// @impl v1-full
// @fill DSH 适配层：集中本插件对 DSH 内部 API 的全部依赖（事件名 / payload / 服务），
// @why  跟随 DSH 版本升级时**只需改这一个文件**；其余代码不直接碰 DSH 细节。
//       并带「启动自检」：记录 DSH 实际版本 + 各服务/事件可用性，
//       升级后看 boot.log 一眼就能定位是哪坏了。

import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

/** 本插件开发/验证时的 DSH 版本。升级 DSH 后自检会提示是否仍在此版本验证过。 */
export const TESTED_DSH_VERSION = '0.2.2-rc.5'

// ══════════════════════════════════════════════════════════════════
//  事件名（集中管理：DSH 若改事件名，只改这里）
// ══════════════════════════════════════════════════════════════════
export const EVENTS = {
  agentStatus: 'agent/status',
  agentError: 'agent/error',
  sessionEvent: 'session/event',
  agentDisposed: 'agent/disposed',
  approvalRequest: 'approval/request',
  questionRequest: 'user-questions/request',
}

// ══════════════════════════════════════════════════════════════════
//  事件 payload 防御式解析（DSH 若改字段名，只改这里）
// ══════════════════════════════════════════════════════════════════
/** 取 agent 状态（兼容 status / state 两种字段名） */
export function statusOf(payload) {
  if (!payload || typeof payload !== 'object') return null
  return payload.status ?? payload.state ?? null
}

/** 取 pending 的 request 对象 */
export function requestOf(payload) {
  if (!payload || typeof payload !== 'object') return null
  return payload.request ?? null
}

/** 判断是 pending 结算事件（有 response、无 request） */
export function isPendingSettle(payload) {
  if (!payload || typeof payload !== 'object') return false
  return payload.response !== undefined && payload.request === undefined
}

/** agent 引用可能是对象或 id 字符串，统一取 id */
export function agentIdOf(agent) {
  if (agent == null) return null
  if (typeof agent === 'string') return agent
  if (typeof agent === 'object') {
    return agent.id ?? agent.sessionId ?? agent.session?.id ?? agent.session?.sessionId ?? null
  }
  return null
}

// ══════════════════════════════════════════════════════════════════
//  服务访问（容错：不可用返回 null，调用方自行降级）
// ══════════════════════════════════════════════════════════════════
export function getRegistry(ctx) { return safeGet(ctx, 'workspaceRegistry') }
export function getSessionQuery(ctx) { return safeGet(ctx, 'sessionQuery') }
export function getAgents(ctx) { return safeGet(ctx, 'agents') }
export function getSessions(ctx) { return safeGet(ctx, 'sessions') }
// 连接/准入服务：用于给本插件自注册的 HTTP 路由做宿主准入校验（requestRejection）。
// 仅在 dsh web 组合下存在；缺失时调用方降级（见 host.js 路由守卫）。
export function getConnection(ctx) { return safeGet(ctx, 'connection') }

// ══════════════════════════════════════════════════════════════════
//  会话收藏（☆ 星标）
//
// 🔗 **可选依赖插件：@michengai/dsh-archive-manager**
//    （本插件的「收藏星标」功能需要它才能工作；未安装时星标不显示，其它功能不受影响）
//
// ⚠ 数据来源不是 DSH 核心，而是该第三方插件的 storage domain
//   「archive_manager_favorites」，落盘在：
//   ~/.dsh/storages/archive_manager_favorites.json
//   格式：{ unit:{...}, global:{ favoriteSessionIds:[...] }, tables:{} }
//   （registry.pinnedSessionIds 是「置顶」，不是收藏，别搞混）
//
// ⚠ 若该插件被卸载 / 改名 / 改了 storage domain 名 → 这里读不到，
//   胶囊只是不显示 ★，不会报错。届时改下面的 FAVORITES_FILE / 字段名即可。
// ══════════════════════════════════════════════════════════════════
const FAVORITES_FILE = path.join(os.homedir(), '.dsh', 'storages', 'archive_manager_favorites.json')

/** 读收藏的会话 id 集合；文件不存在/损坏返回空 Set（胶囊无星标）。 */
export function readFavoriteSessionIds() {
  try {
    const raw = JSON.parse(fs.readFileSync(FAVORITES_FILE, 'utf8'))
    const ids = raw?.global?.favoriteSessionIds
    if (Array.isArray(ids)) return new Set(ids.map(String))
  } catch { }
  return new Set()
}

/** 收藏数据源是否可用（依赖插件 @michengai/dsh-archive-manager 的落盘文件是否存在）。 */
export function favoritesSourceAvailable() {
  try { return fs.existsSync(FAVORITES_FILE) } catch { return false }
}

function safeGet(ctx, key) {
  try { return ctx?.get?.(key) ?? null } catch { return null }
}

// ══════════════════════════════════════════════════════════════════
//  订阅（统一 try 包：单个事件订阅失败不拖垮整个插件）
// ══════════════════════════════════════════════════════════════════
export function onEvent(ctx, name, handler) {
  try {
    return ctx.effect(() => ctx.on(name, handler))
  } catch {
    return () => {}
  }
}

// ══════════════════════════════════════════════════════════════════
//  启动自检：报告 DSH 版本 + 各服务/事件可用性，返回行数组（host 写 diag）
// ══════════════════════════════════════════════════════════════════
export function selfCheck(ctx) {
  const lines = []
  const version = readDshVersion()
  const match = version === TESTED_DSH_VERSION
  lines.push(`[selfcheck] DSH=${version ?? 'unknown'} tested=${TESTED_DSH_VERSION}${match ? '' : ' ⚠版本不一致'}`)
  lines.push(`[selfcheck] env.DSH_INSTALL_DIR=${process.env.DSH_INSTALL_DIR ? 'present' : 'MISSING'} cwd=${process.cwd()}`)

  const services = ['workspaceRegistry', 'sessionQuery', 'agents', 'sessions']
  for (const key of services) {
    lines.push(`[selfcheck] service ${key}: ${safeGet(ctx, key) ? 'ok' : 'MISSING'}`)
  }
  for (const key of Object.keys(EVENTS)) {
    lines.push(`[selfcheck] event ${key} = ${EVENTS[key]}`)
  }
  // 可选依赖：收藏星标需要第三方插件 @michengai/dsh-archive-manager
  lines.push(`[selfcheck] optional-dep archive-manager(收藏星标): ${favoritesSourceAvailable() ? 'ok' : 'MISSING（星标不显示，其它功能正常）'}`)
  return lines
}

/** 读 DSH 桌面版版本号。
 *
 * ⚠ host 进程里 DSH_INSTALL_DIR 可能不存在（只有 shell 有），
 *   所以依次尝试：env → cwd 上溯 → DSH_HOME 同级 → 已知安装路径。
 */
function readDshVersion() {
  const seen = new Set()
  const roots = []
  if (process.env.DSH_INSTALL_DIR) roots.push(process.env.DSH_INSTALL_DIR)
  roots.push(process.cwd())
  if (process.env.DSH_HOME) roots.push(process.env.DSH_HOME)
  // 常见安装位置兜底
  roots.push('D:\\deep harness\\resources\\app.asar\\dsh', 'C:\\Program Files\\DeepSeek Harness\\resources\\app.asar\\dsh')

  for (const root of roots) {
    if (!root) continue
    let dir = root
    for (let i = 0; i < 10; i++) {
      if (seen.has(dir)) break
      seen.add(dir)
      const cand = path.join(dir, 'runtime', 'primary-runtime', 'runtime.json')
      try {
        if (fs.existsSync(cand)) {
          const j = JSON.parse(fs.readFileSync(cand, 'utf8'))
          if (j?.desktopVersion) return j.desktopVersion
        }
      } catch { }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return null
}
