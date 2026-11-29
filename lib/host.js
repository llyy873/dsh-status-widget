// @impl v1-full
// @fill 装配层：订阅 DSH 事件 + 装配各层 + 8 条 HTTP 路由 + 监督 exe
// @why  v1 核心：把 core/io/state/ui 接到 Cordis 上，本层只装配不写业务规则
//
// ⚠ 改功能前先看文件头的「apply() 分区索引」，按区定位，不要通读 1200 行。

/**
 * 桌面状态胶囊 · 宿主半边（L4 装配层）。
 *
 * ⚠ 本层只装配，不写业务规则：
 *   - 状态判定 → lib/core/status.js
 *   - 聚合 → lib/core/aggregate.js
 *   - 文件读写 → lib/io/*
 *   - 进程监督 → lib/ui/*
 *
 * 职责：
 *   ① 订阅 DSH 事件 → 喂给 store
 *   ② 装载补偿（prime）
 *   ③ 状态变化 + 5 秒心跳 → 写 snapshot.json
 *   ④ 4 条 HTTP 路由（pending / ack / audio POST / audio DELETE）
 *   ⑤ 拉起并监督界面进程
 *
 * ⚠ 内存防线（框架级）：
 *   - 订阅全部包 ctx.effect（卸载即解绑）
 *   - 定时器用 ctx.timer（自带 dispose）
 *   - 订阅 agent/disposed → store.dispose（防记录累积）
 *   - 绝不存 SessionEvent 本体
 *
 * ┌──────────────────────── apply() 分区索引 ────────────────────────┐
 * │ [1] 初始化        路径 / 各层实例 / preflight / 诊断（可选）      │
 * │ [2] 快照写盘      去抖写 snapshot.json + 心跳                    │
 * │ [3] 会话采集      工作区 + 会话 + 标题 → store                   │
 * │ [4] 事件订阅      6 个 DSH 事件 → store（ctx.effect 防泄漏）      │
 * │ [5] 装载补偿      agent/status 只在翻转时发，启动要 prime         │
 * │ [6] 命令轮询      500ms 读 command.json                          │
 * │ [7] HTTP 路由     4 条路由给 client.js                            │
 * │ [8] 拉起界面      编译 C# → supervisor 启动 exe                   │
 * └──────────────────────────────────────────────────────────────────┘
 *
 * ⚠ **改功能时先按分区定位**，不要通读 1200 行。
 * ⚠ 文件末尾是工具函数（writeDiag / makeExec / buildRoutes 等），不属于任何分区。
 */

import { createStore, agentIdOf } from './state/store.js'
import { createRecord } from './core/status.js'
import { buildSnapshot } from './core/aggregate.js'
import { THEME_PRESETS, themePatch } from './core/theme.js'
import { createSettings } from './io/settings.js'
import { createSnapshot } from './io/snapshot.js'
import { createPosition } from './io/position.js'
import { createCommand } from './io/command.js'
import { createAudio } from './io/audio.js'
import { preflight, pickBackend } from './ui/preflight.js'
import { createSupervisor } from './ui/supervisor.js'
import { createBackendExe } from './ui/backend-exe.js'
import { createBackendPs1 } from './ui/backend-ps1.js'
// DSH 适配层：事件名/服务调用集中（便于跟随 DSH 版本升级）
import { EVENTS, onEvent, selfCheck, readFavoriteSessionIds, getConnection } from './dsh-adapter.js'

// 顶层 import（同步 fs 用于诊断，异步 fs 用于业务）
import * as fsSync from 'node:fs'
import * as fsAsync from 'node:fs/promises'
import { execFile, spawn as cpSpawn } from 'node:child_process'

export const name = 'dsh-status-widget'

/**
 * 插件自身目录（从 import.meta.url 推）。
 *
 * ⚠ 不能用 `%DSH_HOME%` 相对路径推 —— 插件装在 node_modules 里，
 *   和 dataDir 完全无关。ui-exe/ 在插件目录下。
 */
const PLUGIN_DIR = (() => {
  try {
    const url = import.meta.url // file:///C:/.../dsh-status-widget/lib/host.js
    // ⚠ 必须 decodeURIComponent：路径里有中文时 import.meta.url 会 URL 编码
    const decoded = decodeURIComponent(url)
    const path = decoded.replace(/^file:\/\/\//, '').replace(/\//g, '\\')
    const libIndex = path.lastIndexOf('\\lib\\')
    return libIndex > 0 ? path.slice(0, libIndex) : null
  } catch {
    return null
  }
})()

/** 心跳间隔（5 秒） */
const HEARTBEAT_MS = 5000
/** 状态变化后的写盘去抖（200ms） */
const FLUSH_DEBOUNCE_MS = 200
/** 命令轮询间隔（500ms） */
const COMMAND_POLL_MS = 500

/**
 * 插件入口。
 *
 * @param {object} ctx Cordis 上下文
 */
export function apply(ctx) {
  const logger = ctx.logger
  const now = () => Date.now()

  // ── 路径（%DSH_HOME%/dsh-status-widget/）──
  const home = process.env.DSH_HOME ?? `${process.env.USERPROFILE ?? '.'}\\.dsh`
  const dataDir = `${home}\\dsh-status-widget`
  const paths = {
    dir: dataDir,
    snapshot: `${dataDir}\\snapshot.json`,
    settings: `${dataDir}\\settings.json`,
    position: `${dataDir}\\position.json`,
    command: `${dataDir}\\command.json`,
    lock: `${dataDir}\\widget.lock`,
    build: `${dataDir}\\build\\Widget.exe`,
    sounds: `${dataDir}\\sounds`,
  }

  // ── 各层实例（fs 由真实 node:fs/promises 提供）──
  let fs = null
  let store = null
  let settings = null
  let snapshot = null
  let position = null
  let command = null
  let audio = null
  let supervisor = null
  let caps = null


  // ══════════════════════════════════════════════════════════════════
  //  [1] 初始化
  //  路径 / 各层实例 / preflight 自检 / 诊断（可选）
  // ══════════════════════════════════════════════════════════════════
  // ── ① 初始化（异步，失败不阻塞插件加载）──
  void (async () => {
    try {
      // 诊断：写一个启动标记文件，确认 apply 进来了
      writeDiag(dataDir, 'apply-start')

      fs = fsAsync
      await fs.mkdir(dataDir, { recursive: true }).catch(() => {})
      await fs.mkdir(`${dataDir}\\build`, { recursive: true }).catch(() => {})
      writeDiag(dataDir, 'fs-ready')

      store = createStore({ now })
      settings = createSettings({ fs, path: paths.settings, logger })
      snapshot = createSnapshot({ fs, path: paths.snapshot, logger })
      position = createPosition({ fs, path: paths.position, logger })
      command = createCommand({ fs, path: paths.command, now, logger })
      audio = createAudio({ fs, dir: paths.sounds })

      const settingsValue = await settings.load()
      writeDiag(dataDir, 'settings-loaded')
      await command.init()
      writeDiag(dataDir, 'command-inited')

      // 启动自检（一次探测，缓存结果）
      caps = preflight({
        env: {
          cscExists: await fileExists(fs, 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'),
          cscPath: 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
          powershellExists: await fileExists(fs, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'),
          powershellPath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
          osBuild: 26200,
        },
        logger,
      })
      writeDiag(dataDir, `preflight: csc=${caps.csc.available} dwm=${caps.dwm.acrylic}`)

      // ── 诊断（默认关闭）：把 clientModules 的启动图写成文件 ──
      //
      // ⚠ 这是排障期的产物（用于定位「client.js 有没有被加载」），
      //   每次启动会写 boot-graph.json(10KB) + bundle-dump.js(46KB) + bundle-check.json。
      //   **默认不生成**，需要排障时设环境变量 DSH_STATUS_WIDGET_DIAG=1。
      const DIAG_DEEP = process.env.DSH_STATUS_WIDGET_DIAG === '1'

      if (DIAG_DEEP) try {
        const cm = ctx.get?.('clientModules')
        if (cm && typeof cm.graph === 'function') {
          const graph = cm.graph()
          const mine = (graph.entries ?? []).filter(e => String(e.id ?? '').includes('status-widget'))

          // ⚠ 最精准的证据：clientPath() 返回我的 bundle 绝对路径就说明扫到了
          let clientPath = null
          try {
            clientPath = typeof cm.clientPath === 'function'
              ? (cm.clientPath('dsh-status-widget') ?? null)
              : 'clientPath 方法不存在'
          } catch (e) {
            clientPath = `clientPath 抛错: ${String(e?.message ?? e)}`
          }

          const dump = {
            at: new Date().toISOString(),
            rev: graph.rev,
            totalEntries: (graph.entries ?? []).length,
            entryIds: (graph.entries ?? []).map(e => e.id),
            mine,
            clientPath,
            batches: (graph.batches ?? []).map(b => ({ phase: b.phase, entries: b.entries })),
            verdict: clientPath
              ? '✅ 扫描到了（client.js 会被加载）'
              : '❌ 没扫到（client.js 不会加载 —— 这就是设置页不出现的根因）',
          }
          await fs.writeFile(`${dataDir}\\boot-graph.json`, JSON.stringify(dump, null, 2), 'utf8')
          writeDiag(dataDir, `boot-graph: ${dump.totalEntries} 个 entry，我的 ${mine.length} 个，clientPath=${clientPath ?? 'null'}`)
          writeDiag(dataDir, `boot-graph 结论: ${dump.verdict}`)
        } else {
          writeDiag(dataDir, 'boot-graph: clientModules 服务不可用')
        }
      } catch (error) {
        writeDiag(dataDir, `boot-graph 失败: ${String(error?.message ?? error)}`)
      }

      // ── 诊断 2：抓取 DSH 实际生成的 bundle，检查我的代码是否在里面 ──
      //
      // ⚠ 这是定位「client.js 被扫描到但 apply 不执行」的**决定性证据**。
      //   可能的情况：
      //   ① bundle 里没有我的代码 → 合并时被跳过
      //   ② bundle 里有我的代码，但前面有语法错误 → 整个 bundle 解析失败
      //   ③ bundle 里有我的代码且能解析 → 问题在运行时
      if (DIAG_DEEP) try {
        const cm = ctx.get?.('clientModules')
        const graph = cm?.graph?.()
        const mine = (graph?.entries ?? []).find(e => String(e.id) === 'dsh-status-widget')

        if (cm && typeof cm.fetchBundle === 'function' && mine?.url) {
          // 构造一个最小 Request 给 fetchBundle
          const req = new Request(new URL(`/${mine.url}`, 'http://localhost'), { method: 'GET' })
          const res = await cm.fetchBundle(req)
          const body = await res.text()

          const hasMyCode = body.includes('dsh-status-widget') && body.includes('__ModuleLoader__')
          const hasApply = body.includes('function apply')
          const hasStatusWidget = body.includes('status-widget')

          // 尝试解析整段 bundle（Node 侧用 vm 检查语法）
          let parseError = null
          try {
            // 只做语法检查，不执行
            new Function(body)
          } catch (e) {
            parseError = String(e?.message ?? e)
          }

          await fs.writeFile(
            `${dataDir}\\bundle-dump.js`,
            body,
            'utf8',
          )

          const report = {
            at: new Date().toISOString(),
            url: mine.url,
            bytes: body.length,
            hasMyCode,
            hasApply,
            hasStatusWidget,
            parseError,
            verdict: !hasMyCode
              ? '❌ bundle 里没有我的代码（合并时被跳过）'
              : parseError
                ? `❌ bundle 解析失败：${parseError}`
                : '✅ bundle 完整且可解析（问题在运行时 apply 内部）',
          }
          await fs.writeFile(`${dataDir}\\bundle-check.json`, JSON.stringify(report, null, 2), 'utf8')
          writeDiag(dataDir, `bundle-check: ${report.verdict}`)
          writeDiag(dataDir, `bundle-check: ${body.length} 字节，含我的代码=${hasMyCode}，解析错误=${parseError ?? '无'}`)
        } else {
          writeDiag(dataDir, `bundle-check 跳过: cm=${!!cm} fetchBundle=${typeof cm?.fetchBundle} url=${mine?.url}`)
        }
      } catch (error) {
        writeDiag(dataDir, `bundle-check 失败: ${String(error?.message ?? error)}`)
      }

      logger?.info?.(`[status-widget] preflight: csc=${caps.csc.available} dwm=${caps.dwm.acrylic}`)


  // ══════════════════════════════════════════════════════════════════
  //  [2] 快照写盘
  //  去抖写 snapshot.json + 心跳，exe 靠这个文件渲染
  // ══════════════════════════════════════════════════════════════════
      // ── ② 写盘（去抖 + 心跳）──
      let flushTimer = null

      /**
       * 从 `workspaceRegistry` 同步「可见工作区 + 可见会话」。
       *
       * ⚠ 这是唯一正确的数据源（左侧栏用的就是它）：
       *   `registry.list()`            → [{ id, title, sessionIds[] }]，按左侧栏权威顺序
       *   `registry.archivedSessionIds` → 归档会话 id（要排除）
       *
       * ⚠ 为什么不用 `sessionQuery.listSessions()`：
       *   它返回**磁盘全量**（实测 22 个），包括归档的、删除遗留的、旧版本的。
       *   左侧栏只显示 4 个 —— 差异就是可见性规则。
       *   用户要的是「左侧栏有几个就显示几个」，所以必须用 registry。
       *
       * ⚠ 「删除」不用额外处理：DSH 删除会话时会从 `ws.sessionIds` 移除。
       *
       * ⚠ 标题用 cwd 最后一段（用户明确要求「目录名」）。
       *   真标题在 session/title 事件里，不是每个会话都有，所以不作为主路径。
       *
       * ⚠ 性能：每 5 秒（心跳）调一次。adopt 是幂等的（已存在就跳过）。
       */
      const diagCount = { registry: 0, blank: 0, title: 0 }

      /** 标题获取尝试计数（每会话最多 3 次，避免无限重试贵操作） */
      const titleAttempts = new Map()
      const MAX_TITLE_ATTEMPTS = 3

      /**
       * 最近一次从 registry 读到的工作区列表（含空工作区）。
       *
       * ⚠ 为什么缓存：`buildSnapshot` 需要「权威工作区顺序 + 空工作区」，
       *   但它是同步函数，不能 await。所以 syncFromRegistry 先更新这个缓存。
       *
       * @type {Array<{id:string|null,name:string}>}
       */
      let workspaceListCache = []

      /** 当前工作区列表（供 buildSnapshot 用） */
      function currentWorkspaceList() {
        return workspaceListCache
      }

      /**
       * 空会话缓存：sessionId → true（空）/ false（有消息）。
       *
       * ⚠ 为什么缓存：空会话永远变不成非空（除非用户开始发消息），
       *   所以判定一次就够。而 readSession 要读整个会话日志，很贵。
       *
       * ⚠ 只缓存 `true`（空）：非空的可能因为新消息变化，但我们的判定是
       *   「events.length === 0」，有消息后就不会再变回空，所以缓存 false 也安全。
       *   为了保守，只缓存 true。
       */
      const blankCache = new Set()
      /** 非空会话缓存（有用户消息后不会变回空） */
      const nonBlankCache = new Set()

      /**
       * 判定会话是否「空会话」（用户从未在里面发过消息）。
       *
       * ⚠ 对应 DSH 左侧栏的 `SessionSummary.blank`：
       *   左侧栏只显示「当前那个」空会话，其余空会话全部隐藏。
       *
       * ⚠ `blank` 是 client 侧字段（manager.ts 的 `effectiveBlank`），宿主侧拿不到。
       *   等价判定（实测得出）：
       *     - `events.length === 0` → 空（全新会话）
       *     - 有事件但**没有任何 `user/message`** → 空（只有 seed/系统事件，用户没发过话）
       *     - 有 `user/message` → 非空（用户真的用过）
       *
       * ⚠ 为什么不能只看 events.length：
       *   实测有 8 个会话 events=1648，但左侧栏不显示 —— 它们只有系统/seed 事件，
       *   没有真实用户对话，所以 blank 仍是 true。
       *
       * ⚠ 缓存：判定为「空」的永久缓存（空会话不会自己变满）；
       *   判定为「非空」的也缓存（有用户消息后不会变回空）。
       *
       * @param {string} sessionId
       * @returns {Promise<boolean>}
       */
      async function isBlankSession(sessionId) {
        if (blankCache.has(sessionId)) return true
        if (nonBlankCache.has(sessionId)) return false

        try {
          const query = ctx.get?.('sessionQuery')
          if (!query || typeof query.readSession !== 'function') {
            if (diagCount.blank < 3) {
              diagCount.blank += 1
              writeDiag(dataDir, `[diag] readSession 不可用: query=${!!query} readSession=${typeof query?.readSession}`)
            }
            return false
          }

          const loaded = await query.readSession(sessionId)
          const events = Array.isArray(loaded?.events) ? loaded.events : []
          // ⚠ inheritedEventCount = 从父会话/seed 继承来的事件数
          //   只有它**之后**的事件才是本会话自己的
          const inherited = Number(loaded?.inheritedEventCount ?? 0)

          // ① 完全没事件 → 空
          if (events.length === 0) {
            blankCache.add(sessionId)
            if (diagCount.blank < 8) {
              diagCount.blank += 1
              writeDiag(dataDir, `[diag] blank ${sessionId.slice(-8)}: 无事件 → 空`)
            }
            return true
          }

          // ② 只看本会话自己的事件（跳过继承部分）里有没有用户消息
          const ownEvents = events.slice(inherited)
          const hasOwnUserMessage = ownEvents.some(e => e?.type === 'user/message')
          if (!hasOwnUserMessage) {
            blankCache.add(sessionId)
            if (diagCount.blank < 8) {
              diagCount.blank += 1
              writeDiag(dataDir, `[diag] blank ${sessionId.slice(-8)}: 继承${inherited}/总${events.length}，自身无用户消息 → 空`)
            }
            return true
          }

          // ③ 有用户消息 → 非空
          nonBlankCache.add(sessionId)
          if (diagCount.blank < 8) {
            diagCount.blank += 1
            writeDiag(dataDir, `[diag] blank ${sessionId.slice(-8)}: 继承${inherited}/总${events.length}，自身有用户消息 → 非空`)
          }
          return false
        } catch (error) {
          if (diagCount.blank < 8) {
            diagCount.blank += 1
            writeDiag(dataDir, `[diag] readSession 抛错 ${sessionId.slice(-8)}: ${String(error?.message ?? error)}`)
          }
          // 读失败就当作非空（宁可多显示，不要漏掉正在跑的）
          return false
        }
      }

      async function syncFromRegistry() {
        const registry = ctx.get?.('workspaceRegistry')
        if (!registry || typeof registry.list !== 'function') {
          if (diagCount.registry < 1) {
            diagCount.registry += 1
            writeDiag(dataDir, '[diag] workspaceRegistry 不可用，跳过同步')
          }
          return
        }


  // ══════════════════════════════════════════════════════════════════
  //  [3] 会话采集
  //  工作区 + 会话 + 标题 → store（registry 为真源）
  // ══════════════════════════════════════════════════════════════════
        // ── ① 拿可见工作区 + 归档集合 ──
        let list = []
        let archived = new Set()
        try {
          list = registry.list() ?? []
          const ids = registry.archivedSessionIds
          archived = new Set(Array.isArray(ids) ? ids : [])
        } catch (error) {
          writeDiag(dataDir, `[diag] registry.list 抛错: ${String(error?.message ?? error)}`)
          return
        }

        // 收藏（☆ 星标）数据源：第三方插件 @michengai/dsh-archive-manager 的
        // storage domain「archive_manager_favorites」落盘文件（adapter 统一读取）。
        // ⚠ registry.pinnedSessionIds 是「置顶」，不是收藏，别用。
        const favorites = readFavoriteSessionIds()


        if (diagCount.registry < 3) {
          diagCount.registry += 1
          writeDiag(dataDir, `[diag] registry: ${list.length} 个工作区，${archived.size} 个归档会话，${favorites.size} 个收藏`)
        }

        // 更新权威工作区列表（含空工作区，供 buildSnapshot 用）
        workspaceListCache = list.map(ws => ({
          id: ws?.id ?? null,
          name: String(ws?.title ?? ws?.name ?? '未命名'),
        }))

        // ── ② 把可见会话补进 store（带工作区归属）──
        //
        // ⚠ 可见性规则（抄 dsh-client-ui-workspace/src/client/tree.ts L229-248）：
        //   function sessionVisible(session, current, archived, archivedFilter) {
        //     if (session.origin === 'subagent') return false            // ① 子代理
        //     if (session.blank && session.id !== current) return false   // ② 非当前的空会话
        //     if (archivedFilter === 'default') return !archived.has(id)  // ③ 归档
        //   }
        //
        // ⚠ `blank` 是 client 侧概念（SessionSummary.blank），宿主侧拿不到。
        //   等价判定：会话没有任何消息事件 → blank。
        //   用 `readSession(id).events.length === 0` 判定，结果缓存（空会话不会变满）。
        let adopted = 0
        for (const ws of list) {
          const wsId = String(ws?.id ?? '')
          const wsName = String(ws?.title ?? ws?.name ?? '未命名')
          const sessionIds = Array.isArray(ws?.sessionIds) ? ws.sessionIds : []

          for (const raw of sessionIds) {
            const sid = String(raw ?? '')
            if (!sid) continue
            if (archived.has(sid)) continue          // ③ 归档排除

            const existing = store.get?.(sid)
            if (existing) {
              if (existing.workspace === undefined) {
                existing.workspace = { id: wsId, name: wsName }
              }
              continue
            }

            // ② 空会话排除（只保留「当前那个」，但宿主侧不知道谁是当前，
            //    所以策略是：空会话一律不显示 —— 和左侧栏默认表现一致）
            const blank = await isBlankSession(sid)
            if (blank) continue

            const rec = createRecord(sid)
            rec.title = null
            rec.workspace = { id: wsId, name: wsName }
            if (store.adopt(rec)) adopted += 1
          }
        }

        if (adopted > 0) {
          writeDiag(dataDir, `[diag] adopt 新增 ${adopted} 个会话（store 现有 ${store.all().length} 个）`)
        }

        // ⚠ 收藏标记必须在「会话补进 store **之后**」才能赋值：
        //   之前在补进 store 之前赋值，此时 store.all() 是空的 → 星标永远不显示（真实 bug）。
        try {
          for (const rec of store.all()) {
            rec.pinned = favorites.has(String(rec.sessionId))
          }
        } catch { /* 忽略 */ }

        // ── ③ 补标题（真标题优先，目录名兜底）──
        //
        // ⚠ 用户要「按左侧栏的标题显示」，左侧栏显示的是真标题
        //   （如「DSH 插件开发流程与规划」），不是目录名。
        //
        // ⚠ 真标题来源：`sessionQuery.readTitle(id)`
        //   它 fold `session/title` 事件；没有该事件的会话返回 undefined → 用目录名兜底。
        //
        // ⚠ 性能：readTitle 要读会话日志，很贵。所以：
        //   - 已拿到真标题的会话跳过
        //   - 每个会话最多试 3 次
        //   - 试满 3 次仍拿不到 → 永久用目录名兜底
        let headers = new Map()
        try {
          const query = ctx.get?.('sessionQuery')
          if (query && typeof query.listSessions === 'function') {
            const all = (await query.listSessions()) ?? []
            headers = new Map(all.map(e => [String(e?.header?.id ?? ''), e?.header]))
          }
        } catch { /* 拿不到就用 id 兜底 */ }

        const query3 = ctx.get?.('sessionQuery')
        for (const rec of store.all()) {
          // 已有真标题 → 跳过
          if (rec.title && rec.titleIsReal) continue

          // 试满 3 次 → 用目录名兜底（不再重试）
          const tried = titleAttempts.get(rec.sessionId) ?? 0
          if (tried >= MAX_TITLE_ATTEMPTS) {
            if (!rec.title) rec.title = fallbackTitle(rec, headers)
            continue
          }

          // 试 readTitle
          let real = null
          try {
            if (query3 && typeof query3.readTitle === 'function') {
              const t = await query3.readTitle(rec.sessionId)
              // ⚠ readTitle 返回的是**对象**（SessionTitleSnapshot），不是字符串！
              //   { title, messageSeqs, source, eventSeq, updatedAt }
              //   实测：{"title":"DSH 状态组件规格文档","messageSeqs":[13],...}
              const titleText = typeof t === 'string'
                ? t
                : (t && typeof t.title === 'string' ? t.title : null)
              if (titleText && titleText.trim()) real = titleText.trim()
              if (diagCount.title < 3) {
                diagCount.title += 1
                writeDiag(dataDir, `[diag] readTitle ${rec.sessionId.slice(-8)}: type=${typeof t} 提取=${JSON.stringify(real)}`)
              }
            } else if (diagCount.title < 3) {
              diagCount.title += 1
              writeDiag(dataDir, `[diag] readTitle 不可用: query=${!!query3} fn=${typeof query3?.readTitle}`)
            }
          } catch (e) {
            if (diagCount.title < 5) {
              diagCount.title += 1
              writeDiag(dataDir, `[diag] readTitle 抛错 ${rec.sessionId.slice(-8)}: ${String(e?.message ?? e)}`)
            }
          }

          titleAttempts.set(rec.sessionId, tried + 1)

          if (real) {
            rec.title = real
            rec.titleIsReal = true
          } else if (!rec.title) {
            rec.title = fallbackTitle(rec, headers)
          }
        }
      }

      /**
       * 标题兜底：cwd 最后一段 → 会话 id 后 8 位。
       *
       * ⚠ 陷阱：`'C:\\'` 用 split 拆出 `['C:']`，最后一段是 `'C:'` —— 这是驱动器名，
       *   不是有意义的目录名。必须排除「纯驱动器名」和「太短的名字」。
       */
      function fallbackTitle(rec, byId) {
        try {
          const header = byId.get(rec.sessionId)
          const cwd = header?.cwd ?? rec.cwd
          if (typeof cwd === 'string' && cwd) {
            const segs = cwd.split(/[\\/]/).filter(Boolean)
            const last = segs[segs.length - 1]
            const isDrive = /^[A-Za-z]:$/.test(last ?? '')
            const isTooShort = !last || last.length < 2 || last === '.' || last === '..'
            if (!isDrive && !isTooShort) return last
          }
        } catch { /* ignore */ }
        return `会话 ${String(rec.sessionId).slice(-8)}`
      }

      const flushNow = async () => {
        if (!store || !snapshot) return
        try {
          await syncFromRegistry()

          // ⚠ 性能机制 1：每次 flush 前检查 settings 的 mtime
          //   没变就返回 null（只 stat，不读内容）→ 常态下 0 次内容读取
          //   变了就用新值 → 用户改 settings.json 无需重启
          try {
            const changed = await settings.readIfChanged()
            if (changed) {
              writeDiag(dataDir, `settings 已重载（maxRows=${changed.expanded?.maxRows}）`)
            }
          } catch { /* 读失败沿用旧值 */ }

          // 把 workspace 映射传给 aggregate
          const wsMapForAgg = new Map()
          for (const rec of store.all()) {
            if (rec.workspace) wsMapForAgg.set(rec.sessionId, rec.workspace)
          }

          // 权威工作区列表（含空工作区，和左侧栏一致）
          const wsListForAgg = currentWorkspaceList()

          const snap = buildSnapshot({
            records: store.all(),
            now: now(),
            settings: settings.current() ?? {},
            workspaces: wsMapForAgg,
            workspaceList: wsListForAgg,
          })
          await snapshot.write(snap)
        } catch (error) {
          logger?.warn?.(`[status-widget] 写快照失败：${String(error)}`)
        }
      }
      const scheduleFlush = () => {
        if (flushTimer !== null) return
        flushTimer = setTimeout(() => {
          flushTimer = null
          void flushNow()
        }, FLUSH_DEBOUNCE_MS)
      }

      // 心跳：5 秒必写一次（即使没变化，让界面知道宿主还活着）
      // ⚠ ctx.timer 可能不存在（依赖 cordis-plugin-timer），要降级到原生 setInterval
      const timer = ctx.get?.('timer')
      if (timer && typeof timer.interval === 'function') {
        ctx.effect(() => timer.interval(() => { void flushNow() }, HEARTBEAT_MS))
        writeDiag(dataDir, 'heartbeat: ctx.timer')
      } else {
        const handle = setInterval(() => { void flushNow() }, HEARTBEAT_MS)
        ctx.effect(() => () => clearInterval(handle))
        writeDiag(dataDir, 'heartbeat: native setInterval')
      }

      // 首次写
      scheduleFlush()
      writeDiag(dataDir, 'flush-scheduled')


  // ══════════════════════════════════════════════════════════════════
  //  [4] 事件订阅
  //  6 个 DSH 事件 → store 更新（全部包 ctx.effect 防泄漏）
  // ══════════════════════════════════════════════════════════════════
      // ── ③ 事件订阅（全部包 ctx.effect）──
      onEvent(ctx, EVENTS.agentStatus, (payload) => {
        store?.agentStatus(payload?.agent, payload?.status)
        scheduleFlush()
      })

      onEvent(ctx, EVENTS.agentError, (payload) => {
        store?.agentError(payload?.agent)
        scheduleFlush()
      })

      onEvent(ctx, EVENTS.sessionEvent, (session, event) => {
        store?.sessionEvent(session, event)
        scheduleFlush()
      })

      // 内存防线 1：会话销毁立即删
      onEvent(ctx, EVENTS.agentDisposed, (payload) => {
        const id = agentIdOf(payload?.agent)
        if (id) store?.dispose(id)
        scheduleFlush()
      })

      // 挂起旁听（必须 return next()）
      const pendDiag = (m) => writeDiag(dataDir, m)
      const approvalObserver = wrapPending(store, 'approval', scheduleFlush, pendDiag)
      const questionObserver = wrapPending(store, 'question', scheduleFlush, pendDiag)
      // ⚠ approval/request、user-questions/request 是 **scoped waterfall** 事件，双重坑：
      //   ① 派发按 agent 作用域过滤监听器（dsh-scope scopeTarget）→ 必须 { global: true }；
      //   ② 客户端作答走 dsh-api-remotes 的 waterfall，命中的应答者 resolve('result') 后
      //      **不调 next() 直接短路**后续监听器 → 必须 { prepend: true } 排到它前面先观察，
      //      再 next() 放行。否则排在应答者后面的监听器永远收不到（橙点不亮）。
      const subGlobal = (name, fn, opts) => ctx.effect(() => ctx.on(name, fn, { global: true, ...(opts || {}) }))
      subGlobal(EVENTS.approvalRequest, approvalObserver, { prepend: true })
      subGlobal(EVENTS.questionRequest, questionObserver, { prepend: true })
      writeDiag(dataDir, 'events-subscribed')
      writeDiag(dataDir, 'pending-wrap-v2')

      // ── 启动自检：记录 DSH 版本 + 各服务/事件可用性（升级 DSH 后一眼定位哪坏）──
      try {
        const checkLines = selfCheck(ctx)
        for (const line of checkLines) writeDiag(dataDir, line)

        // ⚠ 版本不一致 / 服务缺失 → 用 logger.warn 显式告警（不只写日志）
        //   旧实现只写 boot.log，用户升级 DSH 后功能悄悄坏掉、毫无感知。
        const versionLine = checkLines.find((x) => x.indexOf("[selfcheck] DSH=") >= 0) || ""
        const missing = checkLines.filter((x) => x.indexOf("MISSING") >= 0 && x.indexOf("optional-dep") < 0)
        if (versionLine.indexOf("版本不一致") >= 0) {
          logger?.warn?.(`[dsh-status-widget] ${versionLine} —— 功能可能异常，见 docs/DSH升级适配指南.md`)
        }
        for (const m of missing) {
          logger?.warn?.(`[dsh-status-widget] ${m}`)
        }
      } catch { }


  // ══════════════════════════════════════════════════════════════════
  //  [5] 装载补偿
  //  agent/status 只在翻转时发，启动时要主动 prime 一次
  // ══════════════════════════════════════════════════════════════════
      // ── ④ 装载补偿（agent/status 只在翻转时发）──
      try {
        const agents = ctx.get?.('agents')
        const sessions = ctx.get?.('sessions')
        const primed = store.prime(
          typeof agents?.list === 'function' ? agents.list() : [],
          (id) => (typeof sessions?.get === 'function' ? sessions.get(id) : undefined),
        )
        if (primed > 0) {
          logger?.info?.(`[status-widget] 装载补偿：重建了 ${primed} 个进行中会话`)
        }
      } catch (error) {
        logger?.warn?.(`[status-widget] 装载补偿失败（不影响后续）：${String(error)}`)
      }

      writeDiag(dataDir, 'prime-done')


  // ══════════════════════════════════════════════════════════════════
  //  [6] 命令轮询
  //  500ms 读 command.json，执行界面发来的指令
  // ══════════════════════════════════════════════════════════════════
      // ── ⑤ 命令轮询（500ms）──
      if (timer && typeof timer.interval === 'function') {
        ctx.effect(() => timer.interval(async () => {
          try {
            await command?.poll()
          } catch (error) {
            logger?.warn?.(`[status-widget] 命令轮询失败：${String(error)}`)
          }
        }, COMMAND_POLL_MS))
      } else {
        const handle = setInterval(async () => {
          try {
            await command?.poll()
          } catch (error) {
            logger?.warn?.(`[status-widget] 命令轮询失败：${String(error)}`)
          }
        }, COMMAND_POLL_MS)
        ctx.effect(() => () => clearInterval(handle))
      }
      writeDiag(dataDir, 'command-poll-started')


  // ══════════════════════════════════════════════════════════════════
  //  [7] HTTP 路由
  //  4 条路由：状态/设置/音频/位置（给 client.js 用）
  // ══════════════════════════════════════════════════════════════════
      // ── ⑥ 4 条路由 ──
      ctx.inject(['webServer'], (scoped) => {
        // ⚠ 宿主准入校验（安全）：这些本地 HTTP 路由（设置/音频/命令/主题）必须拒绝
        //   未认证或跨源请求，否则浏览器里任意网页都能直接调用（改设置/传音频/读命令）。
        //   用 DSH 的 connection.requestRejection({headers})：未通过返回 401/403，通过返回 undefined。
        //   connection 缺失（非 dsh web 组合）时降级放行并记诊断，不阻断。
        const admissionGuard = (req) => {
          let conn = null
          try { conn = getConnection(scoped) } catch { }
          if (!conn || typeof conn.requestRejection !== 'function') return undefined
          try { return conn.requestRejection({ headers: req?.headers ?? {} }) } catch { return undefined }
        }
        writeDiag(dataDir, 'routes-guarded=' + (getConnection(scoped) ? 'connection' : 'none'))
        for (const route of buildRoutes({ command, audio, settings, logger })) {
          const registered = (route && typeof route.handler === 'function')
            ? {
                ...route,
                handler: async (req, res) => {
                  const rejection = admissionGuard(req)
                  if (rejection !== undefined && rejection !== null) {
                    try { res.writeHead?.(rejection, { 'cache-control': 'no-store' }); res.end?.('') } catch { }
                    return
                  }
                  return route.handler(req, res)
                },
              }
            : route
          scoped.effect(() => scoped.webServer.register(registered))
        }
      })
      writeDiag(dataDir, 'routes-registered')


  // ══════════════════════════════════════════════════════════════════
  //  [8] 拉起界面进程
  //  编译 C# → supervisor 启动 exe
  // ══════════════════════════════════════════════════════════════════
      // ── ⑦ 拉起界面进程 ──
      const backendChoice = pickBackend(caps)
      if (backendChoice.backend) {
        const exeBackend = createBackendExe({
          cscPath: caps.csc.path,
          // ⚠ sourceDir 用插件自身目录（不是 dataDir 的相对路径）
          sourceDir: PLUGIN_DIR ? `${PLUGIN_DIR}\\ui-exe` : `${dataDir}\\ui-exe`,
          outputPath: paths.build,
          exec: makeExec(),
          stat: async (p) => fs.stat(p).then(s => ({ mtimeMs: s.mtimeMs })).catch(() => null),
          exists: (p) => fileExistsSync(p),
        })
        const ps1Backend = createBackendPs1({
          // ⚠ 只有 ui-exe/widget.ps1 存在时 probe 才返回 true（验收 49 回退链）
          scriptPath: PLUGIN_DIR ? `${PLUGIN_DIR}\\ui-exe\\widget.ps1` : '',
          exists: (p) => fileExistsSync(p),
        })

        supervisor = createSupervisor({
          backends: [exeBackend, ps1Backend],
          spawn: makeSpawn(logger),
          now,
          logger,
          prepareCtx: {},
          // 退出码 8（内存自杀）时宿主读 leak.log 转发给 logger.error
          leakLogPath: `${dataDir}\\leak.log`,
          readFileImpl: fsAsync.readFile,
          onLeakLog: (line) => {
            writeDiag(dataDir, `[leak] ${line}`)
            logger?.error?.(`[status-widget][leak] ${line}`)
          },
          // ⚠ supervisor 的 logger.info 不落 boot.log；用 onEvent 把退出/重启
          //   关键事件写进 boot.log，崩溃后能查到「有没有重启、为什么没起来」。
          onEvent: (line) => {
            try { writeDiag(dataDir, line) } catch { }
          },
        })

        const started = await supervisor.start()
        // ⚠ 诊断：启动结果写入 boot.log（supervisor 的 logger.info 不落 boot.log）
        try {
          writeDiag(dataDir, `[supervisor] start=${JSON.stringify(started)}`)
        } catch { }
        if (started.ok) {
          logger?.info?.(`[status-widget] 界面已启动（${started.backend}, pid ${started.pid}）`)
        } else {
          logger?.warn?.(`[status-widget] 界面启动失败：${started.message}`)
        }

        // 卸载时停掉界面
        ctx.effect(() => () => { void supervisor?.stop() })
      } else {
        logger?.error?.('[status-widget] 没有可用界面后端（csc 和 PowerShell 都不可用）')
      }

      // 保存 settings 引用（设置页会读）
      ctx.provide?.('statusWidget', {
        settings,
        snapshot,
        position,
        paths,
        caps,
      })
    } catch (error) {
      // ⚠ 必须写诊断：ctx.logger 的输出看不到，否则「初始化失败」等于静默失败
      writeDiag(dataDir, `❌ 初始化失败: ${error?.message ?? error}`)
      writeDiag(dataDir, `❌ 堆栈: ${String(error?.stack ?? '').slice(0, 800)}`)
      logger?.error?.(`[status-widget] 初始化失败：${String(error)}`)
    }
  })()
}

// ══ 辅助函数 ══════════════════════════════════════════════

/**
 * 写诊断标记（同步，失败静默）。
 *
 * ⚠ 为什么用同步写：`ctx.logger` 的输出看不到（日志文件里没有），
 *   所以直接写一个文件，排查时能确认「初始化走到哪一步了」。
 */
function writeDiag(dataDir, message) {
  try {
    // 用顶层 import 的 fs（不用 getBuiltinModule，避免兼容问题）
    const { appendFileSync, mkdirSync, statSync, renameSync, unlinkSync, existsSync } = fsSync
    if (typeof mkdirSync === 'function') mkdirSync(dataDir, { recursive: true })

    const logPath = `${dataDir}\\boot.log`
    const rotated = `${logPath}.1`
    // ⚠ 限制 2MB：client 每次诊断上报都会写这里，不限制会一直涨
    const MAX_BYTES = 2 * 1024 * 1024
    try {
      if (typeof statSync === 'function' && existsSync && existsSync(logPath)) {
        const st = statSync(logPath)
        if (st && st.size >= MAX_BYTES) {
          // 只保留一份历史（boot.log.1）
          try { if (existsSync(rotated)) unlinkSync(rotated) } catch { }
          try { renameSync(logPath, rotated) } catch { }
        }
      }
    } catch { /* 轮转失败也要继续写 */ }

    const line = `${new Date().toISOString()} ${message}\n`
    appendFileSync(logPath, line, 'utf8')
  } catch {
    // 诊断失败不影响主流程
  }
}

/** 异步检查文件存在 */
async function fileExists(fs, path) {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

/** 同步检查文件存在（probe 需要同步） */
function fileExistsSync(path) {
  try {
    const { existsSync } = fsSync
    if (typeof existsSync === 'function') return existsSync(path)
    return false
  } catch {
    return false
  }
}

/** 造 exec（child_process.execFile 的 promise 版） */
function makeExec() {
  return async (command, args) => {
    try {
      return await new Promise((resolve) => {
        execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
          resolve({ code: error ? (error.code ?? 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
        })
      })
    } catch (error) {
      return { code: 1, stderr: String(error) }
    }
  }
}

/** 造 spawn */
function makeSpawn(logger) {
  return (command, args) => {
    const child = cpSpawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
    return {
      pid: child.pid,
      kill() { try { child.kill() } catch { /* ignore */ } },
      onExit(cb) { child.on('exit', code => cb(code ?? 0)) },
    }
  }
}

/**
 * 旁听挂起请求（waterfall：必须原样 return/await next()）。
 *
 * ⚠ payload 是「请求对象本体 + 顶层 agent」，**没有** `.request` 包层：
 *   - approval/request        → ctx.waterfall('approval/request', req, …)，agent = req.agent（顶层）
 *   - user-questions/request  → payload = { ...request, agent }（agent 顶层；部分调用方不带 agent）
 * 旧实现误读 payload.request.agent、并用 payload.response 判结算 → 挂起从不记录（询问不亮橙点）。
 * 结算时机是 waterfall 的 next() resolve（用户答/批完成）；用 finally 兜底减计数，防止泄漏。
 */
function wrapPending(store, reason, onChange, diag) {
  return async function observePendingRequest(payload, next) {
    const agent = payload?.agent ?? payload?.request?.agent
    try {
      const aid = agent?.id ?? agent?.agent?.id ?? ''
      diag?.(`[pending] ${reason} agent=${agent ? 'yes' : 'no'} id=${aid} keys=${Object.keys(payload || {}).join('|')}`)
    } catch { }
    try {
      store?.pendingBegin(reason, agent)
      onChange?.()
    } catch { /* 旁听失败不能影响主流程 */ }
    try {
      return typeof next === 'function' ? await next() : undefined
    } finally {
      try {
        store?.pendingEnd(reason, agent)
        onChange?.()
      } catch { /* 同上 */ }
    }
  }
}

/**
 * 路由表。
 *
 * ⚠ v1 有 **4 条业务路由 + 2 条设置路由**：
 *   - pending / ack（跳转链路）
 *   - audio POST / DELETE（v1 返回 501）
 *   - settings GET / POST（设置页读写，字段级 patch）
 *
 * 注：设置路由是「降级方案」—— 优先用官方 ctx.configForms，
 * 拿不到 entryId 时才走这两条。
 *
 * @param {object} input
 * @returns {Array<{method:string, path:string, handler:Function}>}
 */
function buildRoutes({ command, audio, settings, logger }) {
  /**
   * 统一的 JSON 响应。
   *
   * ⚠ 必须用 `res.writeHead()` + `res.end()`，不能设 `res.statusCode` / `res.setHeader()`：
   *   DSH 的 `ServerResponse` 是它自己的接口（dsh-web 的 `WebRoute.handler`），
   *   不是 Node 的 `http.ServerResponse`。
   *   实测 `requirement-gate` 用的就是 `res.writeHead?.()` + `res.end?.()`。
   *
   * ⚠ 全部可选调用（`?.`）：连接断了不该让 handler 抛错。
   */
  const sendJson = (res, status, value) => {
    try {
      res.writeHead?.(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end?.(JSON.stringify(value))
    } catch { /* 连接已断就算了 */ }
  }

  /** 统一文本响应。 */
  const sendText = (res, status, text) => {
    try {
      res.writeHead?.(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end?.(text)
    } catch { /* ignore */ }
  }

  /** 读请求体（DSH 的 req 是 IncomingMessage，可异步迭代）。 */
  /**
   * 读 JSON body（限制大小，防大请求打爆内存）。
   *
   * @param {object} req
   * @returns {Promise<object>}
   */
  const readBody = async (req, maxBytes = 1024 * 1024) => {
    let body = ''
    let total = 0
    try {
      if (req && typeof req[Symbol.asyncIterator] === 'function') {
        for await (const chunk of req) {
          total += chunk.length ?? 0
          if (total > maxBytes) {
            // ⚠ 超限就中止并销毁流，否则内存会被慢慢吃满
            try { req.destroy?.() } catch { }
            return {}
          }
          body += chunk
        }
      }
    } catch {
      return {}
    }
    if (body === '') return {}
    try {
      return JSON.parse(body)
    } catch {
      return {}
    }
  }

  /**
   * 读原始二进制 body（音频上传用）。
   *
   * ⚠ **必须限制大小**：音频上限 2MB，这里给 4MB 余量。
   *   不加限制的话，一个 1GB 的请求会把整个文件读进内存（OOM）。
   *
   * @param {object} req
   * @param {number} [maxBytes=4MB]
   * @returns {Promise<Buffer|null>}
   */
  const readBinary = async (req, maxBytes = 4 * 1024 * 1024) => {
    const chunks = []
    let total = 0
    try {
      if (req && typeof req[Symbol.asyncIterator] === 'function') {
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          total += buf.length
          if (total > maxBytes) {
            try { req.destroy?.() } catch { }
            return null
          }
          chunks.push(buf)
        }
      }
    } catch {
      return null
    }
    if (chunks.length === 0) return null
    return Buffer.concat(chunks)
  }

  return [
    {
      kind: 'exact',
      path: '/dsh-status-widget/pending',
      handler: async (req, res) => {
        const cmd = command?.peek()
        if (!cmd) {
          sendText(res, 204, '')
          return
        }
        sendJson(res, 200, cmd)
      },
    },
    {
      kind: 'exact',
      path: '/dsh-status-widget/ack',
      handler: async (req, res) => {
        const body = await readBody(req)
        const result = command?.ack(body?.seq) ?? { ok: false }
        sendJson(res, result.ok ? 200 : 400, result)
      },
    },
    {
      // 客户端自检回写（不用看浏览器控制台也能排查设置页问题）
      kind: 'exact',
      path: '/dsh-status-widget/diag',
      handler: async (req, res) => {
        try {
          const info = await readBody(req)
          writeDiag(
            `${process.env.USERPROFILE}\\.dsh\\dsh-status-widget`,
            `[client] ${info.stage} ${JSON.stringify(info.detail ?? {})}`,
          )
        } catch { /* ignore */ }
        sendText(res, 200, 'ok')
      },
    },
    {
      // 应用主题预设（服务端算 patch，客户端只传名字）
      //
      // ⚠ 比让 client 自己算 patch 可靠：client 是 __ModuleLoader__ 包装，
      //   不能 import lib/core/theme.js，之前靠 GET /themes 拉预设再自己拼，
      //   一旦拉取或本地逻辑出问题就「点了没反应」。
      //   现在服务端一步到位，client 只管发名字。
      kind: 'exact',
      path: '/dsh-status-widget/theme',
      handler: async (req, res) => {
        const method = String(req?.method ?? 'POST').toUpperCase()
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, message: `不支持的方法：${method}` })
          return
        }
        try {
          const body = await readBody(req)
          const name = String(body?.name ?? '').trim()
          if (!name) { sendJson(res, 400, { ok: false, message: '缺 name' }); return }

          const current = settings?.current?.() ?? {}
          const patchValue = themePatch(name, current.appearance ?? {})
          const value = await settings?.patch?.(patchValue)
          writeDiag(dataDir, `[theme] 应用预设=${name} → ${JSON.stringify(patchValue)}`)
          sendJson(res, 200, value ?? {})
        } catch (error) {
          sendJson(res, 500, { ok: false, message: String(error?.message ?? error) })
        }
      },
    },
    {
      // 主题预设（客户端选主题时拉取）
      kind: 'exact',
      path: '/dsh-status-widget/themes',
      handler: async (req, res) => {
        sendJson(res, 200, THEME_PRESETS)
      },
    },
    {
      // 设置：GET 读 / POST 写（**字段级 patch**，不整份覆盖）
      //
      // ⚠ 同一条 route 里按 method 分发：DSH 的 route 只按 (kind, path) 去重，
      //   同 path 注册两次会抛「Duplicate (kind, path)」。
      kind: 'exact',
      path: '/dsh-status-widget/settings',
      handler: async (req, res) => {
        const method = String(req?.method ?? 'GET').toUpperCase()

        if (method === 'GET') {
          try {
            sendJson(res, 200, settings?.current?.() ?? {})
          } catch (error) {
            sendJson(res, 500, { ok: false, message: String(error?.message ?? error) })
          }
          return
        }

        if (method === 'POST' || method === 'PUT') {
          try {
            const partial = await readBody(req)
            const value = await settings?.patch(partial)
            sendJson(res, 200, value ?? {})
          } catch (error) {
            sendJson(res, 400, { ok: false, message: String(error?.message ?? error) })
          }
          return
        }

        // DELETE = 恢复全部默认值（设置页「恢复默认」按钮）
        if (method === 'DELETE') {
          try {
            const value = await settings?.reset?.()
            sendJson(res, 200, value ?? {})
          } catch (error) {
            sendJson(res, 500, { ok: false, message: String(error?.message ?? error) })
          }
          return
        }

        sendJson(res, 405, { ok: false, message: `不支持的方法：${method}` })
      },
    },
    {
      // 音频文件管理（导入 / 删除 / 查询）
      //
      // 上传协议（避免 multipart 解析）：
      //   POST /dsh-status-widget/audio?slot=done
      //   Header: x-filename: xxx.mp3
      //   Body: 原始二进制
      kind: 'exact',
      path: '/dsh-status-widget/audio',
      handler: async (req, res) => {
        const method = String(req?.method ?? 'GET').toUpperCase()
        const slot = String(req?.url ?? '').includes('slot=')
          ? decodeURIComponent(String(req.url).split('slot=')[1].split('&')[0])
          : ''

        // 查询：返回三档当前的音频文件名
        if (method === 'GET') {
          try {
            const result = {}
            for (const s of ['blocked', 'done', 'error']) {
              result[s] = await audio?.current?.(s) ?? null
            }
            sendJson(res, 200, result)
          } catch (error) {
            sendJson(res, 500, { ok: false, message: String(error?.message ?? error) })
          }
          return
        }

        // 删除
        if (method === 'DELETE') {
          try {
            if (!slot) { sendJson(res, 400, { ok: false, message: '缺 slot 参数' }); return }
            const result = await audio.remove(slot)
            // 同步清掉 settings 里的引用
            await settings?.patch?.({ sound: { [slot]: { audio: null } } })
            sendJson(res, 200, { ok: true, ...result })
          } catch (error) {
            sendJson(res, Number(error?.code) || 500, { ok: false, message: String(error?.message ?? error) })
          }
          return
        }

        // 上传
        if (method === 'POST' || method === 'PUT') {
          try {
            if (!slot) { sendJson(res, 400, { ok: false, message: '缺 slot 参数' }); return }

            const filenameRaw = String(req?.headers?.['x-filename'] ?? '').trim()
            if (!filenameRaw) { sendJson(res, 400, { ok: false, message: '缺 x-filename 头' }); return }

            // ⚠ 客户端用 encodeURIComponent 编码（HTTP header 不能有非 Latin-1 字符）
            let filename = filenameRaw
            try { filename = decodeURIComponent(filenameRaw) } catch { /* 没编码就原样用 */ }

            const buffer = await readBinary(req)
            if (!buffer || buffer.length === 0) {
              sendJson(res, 400, { ok: false, message: '空文件' })
              return
            }

            const saved = await audio.save(slot, filename, buffer)
            // 写入 settings.sound.{slot}.audio
            await settings?.patch?.({ sound: { [slot]: { audio: saved.filename } } })
            sendJson(res, 200, { ok: true, ...saved })
          } catch (error) {
            sendJson(res, Number(error?.code) || 500, { ok: false, message: String(error?.message ?? error) })
          }
          return
        }

        sendJson(res, 405, { ok: false, message: `不支持的方法：${method}` })
      },
    },
  ]
}
