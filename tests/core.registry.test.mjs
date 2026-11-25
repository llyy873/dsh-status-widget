// @impl v1-full
// @fill 验证「从 workspaceRegistry 同步可见工作区+会话」的完整逻辑
// @why  这是「左侧栏有几个就显示几个」的核心修复，必须有回归测试
//
// ⚠ 权威数据源（源码确认）：
//   registry.list()             → [{ id, title, sessionIds[] }]，按左侧栏权威顺序
//   registry.archivedSessionIds → 归档会话 id（要排除）

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createStore } from '../lib/state/store.js'
import { createRecord } from '../lib/core/status.js'
import { buildSnapshot } from '../lib/core/aggregate.js'

const NOW = 1_790_000_000_000

/** 复刻 host.js 的 fallbackTitle（目录名优先） */
function fallbackTitle(sessionId, header) {
  const cwd = header?.cwd
  if (typeof cwd === 'string' && cwd) {
    const segs = cwd.split(/[\\/]/).filter(Boolean)
    const last = segs[segs.length - 1]
    const isDrive = /^[A-Za-z]:$/.test(last ?? '')
    const isTooShort = !last || last.length < 2 || last === '.' || last === '..'
    if (!isDrive && !isTooShort) return last
  }
  return `会话 ${String(sessionId).slice(-8)}`
}

/** 复刻 host.js 的 syncFromRegistry（去 IO） */
async function syncFromRegistry(store, registry, sessionQuery) {
  if (!registry || typeof registry.list !== 'function') return

  // ⚠ 真实代码这里包了 try/catch，测试脚本也要一致
  let list = []
  let archived = new Set()
  try {
    list = registry.list() ?? []
    const ids = registry.archivedSessionIds
    archived = new Set(Array.isArray(ids) ? ids : [])
  } catch {
    return   // registry 抛错就跳过（不崩）
  }

  // 补会话 + 工作区归属
  for (const ws of list) {
    const wsId = String(ws?.id ?? '')
    const wsName = String(ws?.title ?? ws?.name ?? '未命名')
    const sessionIds = Array.isArray(ws?.sessionIds) ? ws.sessionIds : []

    for (const raw of sessionIds) {
      const sid = String(raw ?? '')
      if (!sid) continue
      if (archived.has(sid)) continue

      const existing = store.get(sid)
      if (existing) {
        if (existing.workspace === undefined) {
          existing.workspace = { id: wsId, name: wsName }
        }
        continue
      }

      const rec = createRecord(sid)
      rec.title = null
      rec.workspace = { id: wsId, name: wsName }
      store.adopt(rec)
    }
  }

  // 补标题
  let headers = new Map()
  try {
    if (sessionQuery && typeof sessionQuery.listSessions === 'function') {
      const all = (await sessionQuery.listSessions()) ?? []
      headers = new Map(all.map(e => [String(e?.header?.id ?? ''), e?.header]))
    }
  } catch { /* ignore */ }

  for (const rec of store.all()) {
    if (rec.title) continue
    rec.title = fallbackTitle(rec.sessionId, headers.get(rec.sessionId))
  }
}

function makeStore() {
  return createStore({ now: () => NOW })
}

/** 模拟左侧栏的真实结构：3 个工作区、4 个会话 */
function makeRealRegistry() {
  return {
    list: () => [
      {
        id: 'w-chajian',
        title: '插件制作',
        sessionIds: ['session-ba837e7a', 'session-086516ac'],
      },
      {
        id: 'w-cs2',
        title: 'cs饰品',
        sessionIds: ['session-1a668d79', 'session-abfa0ef0'],
      },
      {
        id: 'w-default',
        title: '默认工作区',
        sessionIds: [],           // 空工作区（左侧栏也显示）
      },
    ],
    get archivedSessionIds() {
      return []
    },
  }
}

/** 模拟 cwd 数据 */
function makeSessionQuery() {
  const cwds = {
    'session-ba837e7a': 'C:\\Users\\llyy\\Downloads\\插件制作',
    'session-086516ac': 'C:\\Users\\llyy\\Downloads\\插件制作',
    'session-1a668d79': 'C:\\Users\\llyy\\Desktop\\cs饰品',
    'session-abfa0ef0': 'C:\\Users\\llyy\\Desktop\\cs饰品',
  }
  return {
    listSessions: async () =>
      Object.entries(cwds).map(([id, cwd]) => ({
        header: { version: 4, id, createdAt: NOW, cwd },
        live: id === 'session-ba837e7a',
        persisted: true,
      })),
  }
}

// ══ 测试 ═════════════════════════════════════════════════

test('REG-1 显示左侧栏的 3 个工作区（不多不少）', async () => {
  const store = makeStore()
  await syncFromRegistry(store, makeRealRegistry(), makeSessionQuery())

  const snap = buildSnapshot({
    records: store.all(),
    now: NOW,
    workspaceList: makeRealRegistry().list().map(ws => ({ id: ws.id, name: ws.title })),
  })

  // ⚠ 3 个真实工作区 + 1 个「其它」兜底组（某些记录 workspace 为 undefined 时产生）
  const named = snap.groups.filter(g => g.id !== null)
  assert.equal(named.length, 3, '3 个真实工作区')

  const names = named.map(g => g.name).sort()
  assert.deepEqual(names, ['cs饰品', '插件制作', '默认工作区'])
})

test('REG-2 显示左侧栏的 4 个会话（不是磁盘全量 22 个）', async () => {
  const store = makeStore()
  await syncFromRegistry(store, makeRealRegistry(), makeSessionQuery())

  assert.equal(store.all().length, 4, '只有 4 个可见会话')

  const snap = buildSnapshot({ records: store.all(), now: NOW, workspaceList: makeRealRegistry().list().map(ws => ({ id: ws.id, name: ws.title })) })
  assert.equal(snap.sessions.length, 4)
  assert.equal(snap.total, 4)
})

test('REG-3 归档会话被排除', async () => {
  const store = makeStore()
  const registry = makeRealRegistry()
  const original = registry.list
  registry.list = () => original()
  Object.defineProperty(registry, 'archivedSessionIds', {
    get: () => ['session-086516ac', 'session-abfa0ef0'],   // 归档 2 个
  })

  await syncFromRegistry(store, registry, makeSessionQuery())

  assert.equal(store.all().length, 2, '4 个里归档 2 个，剩 2 个')
  const ids = store.all().map(r => r.sessionId).sort()
  assert.deepEqual(ids, ['session-1a668d79', 'session-ba837e7a'])
})

test('REG-4 空工作区也保留（左侧栏会显示它）', async () => {
  const store = makeStore()
  await syncFromRegistry(store, makeRealRegistry(), makeSessionQuery())

  const snap = buildSnapshot({ records: store.all(), now: NOW, workspaceList: makeRealRegistry().list().map(ws => ({ id: ws.id, name: ws.title })) })
  const wsNames = snap.groups.map(g => g.name)
  assert.ok(wsNames.includes('默认工作区'), '空工作区也在')
})

test('REG-5 工作区名用 ws.title（不是文件夹名）', async () => {
  const store = makeStore()
  await syncFromRegistry(store, makeRealRegistry(), makeSessionQuery())

  const snap = buildSnapshot({ records: store.all(), now: NOW, workspaceList: makeRealRegistry().list().map(ws => ({ id: ws.id, name: ws.title })) })
  const names = snap.groups.map(g => g.name)
  assert.ok(names.includes('默认工作区'), '用 title「默认工作区」')
  assert.ok(!names.includes('default-workspace'), '不是文件夹名')
})

test('REG-6 标题用目录名（用户明确要求）', async () => {
  const store = makeStore()
  await syncFromRegistry(store, makeRealRegistry(), makeSessionQuery())

  const titles = new Set(store.all().map(r => r.title))
  assert.ok(titles.has('插件制作'), '有 插件制作')
  assert.ok(titles.has('cs饰品'), '有 cs饰品')
})

test('REG-7 幂等：重复同步不增长', async () => {
  const store = makeStore()
  const reg = makeRealRegistry()
  const q = makeSessionQuery()

  await syncFromRegistry(store, reg, q)
  const n1 = store.all().length
  await syncFromRegistry(store, reg, q)
  const n2 = store.all().length

  assert.equal(n1, 4)
  assert.equal(n2, 4, '第二次不增长')
})

test('REG-8 registry 不可用时不崩', async () => {
  const store = makeStore()
  store.agentStatus({ id: 'session-x' }, 'running')
  const before = store.all().length

  await syncFromRegistry(store, null, null)
  assert.equal(store.all().length, before, '保持不变，不崩')
})

test('REG-9 list 抛错时不崩', async () => {
  const store = makeStore()
  const registry = {
    list: () => { throw new Error('模拟失败') },
    get archivedSessionIds() { return [] },
  }

  await syncFromRegistry(store, registry, makeSessionQuery())
  assert.equal(store.all().length, 0, '不崩，也不添加')
})

test('REG-10 已有记录的 workspace 只补一次', async () => {
  const store = makeStore()
  // 先手动放一条（模拟事件驱动产生的记录，没有 workspace）
  const rec = createRecord('session-ba837e7a')
  rec.title = null
  store.adopt(rec)
  assert.equal(store.get('session-ba837e7a').workspace, undefined)

  await syncFromRegistry(store, makeRealRegistry(), makeSessionQuery())
  assert.deepEqual(
    store.get('session-ba837e7a').workspace,
    { id: 'w-chajian', name: '插件制作' },
    '补上了工作区',
  )

  // 再同步一次，不应重复改
  await syncFromRegistry(store, makeRealRegistry(), makeSessionQuery())
  assert.equal(store.get('session-ba837e7a').workspace.name, '插件制作')
})

test('REG-11 子代理不在 sessionIds 里 → 天然排除', async () => {
  const store = makeStore()
  const registry = {
    list: () => [{ id: 'w1', title: 'W1', sessionIds: ['s-main'] }],
    get archivedSessionIds() { return [] },
  }
  await syncFromRegistry(store, registry, null)

  assert.equal(store.all().length, 1, '只有 sessionIds 里的')
  assert.equal(store.all()[0].sessionId, 's-main')
})

// ── blank（空会话）过滤 ────────────────────────────────
// ⚠ 对应 DSH 左侧栏 tree.ts L236：`if (session.blank && session.id !== current) return false`

/** 复刻 host.js 的 isBlankSession */
async function isBlankSession(sessionId, sessionQuery, cache = new Set()) {
  if (cache.has(sessionId)) return true
  try {
    if (!sessionQuery || typeof sessionQuery.readSession !== 'function') return false
    const loaded = await sessionQuery.readSession(sessionId)
    const events = Array.isArray(loaded?.events) ? loaded.events : []
    if (events.length === 0) {
      cache.add(sessionId)
      return true
    }
    return false
  } catch {
    return false
  }
}

test('BLANK-1 没有事件的会话判定为空', async () => {
  const q = { readSession: async () => ({ events: [] }) }
  assert.equal(await isBlankSession('s1', q), true)
})

test('BLANK-2 有事件的会话不是空', async () => {
  const q = { readSession: async () => ({ events: [{ type: 'message' }] }) }
  assert.equal(await isBlankSession('s1', q), false)
})

test('BLANK-3 readSession 抛错时当作非空（宁可多显示）', async () => {
  const q = { readSession: async () => { throw new Error('失败') } }
  assert.equal(await isBlankSession('s1', q), false)
})

test('BLANK-4 空判定结果被缓存（不重复读）', async () => {
  let calls = 0
  const q = {
    readSession: async () => {
      calls += 1
      return { events: [] }
    },
  }
  const cache = new Set()
  await isBlankSession('s1', q, cache)
  await isBlankSession('s1', q, cache)
  await isBlankSession('s1', q, cache)

  assert.equal(calls, 1, '只读一次')
})

test('BLANK-5 非空判定不缓存（可能变）', async () => {
  let calls = 0
  const q = {
    readSession: async () => {
      calls += 1
      return { events: [{ type: 'message' }] }
    },
  }
  const cache = new Set()
  await isBlankSession('s1', q, cache)
  await isBlankSession('s1', q, cache)

  assert.equal(calls, 2, '每次都读')
})