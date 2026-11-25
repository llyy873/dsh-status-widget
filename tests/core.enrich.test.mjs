// @impl v1-full
// @fill 验证「全量会话补全」链路（listSessions → adopt → 快照）
// @why  这是「只显示 1 个工作区」的根因修复，必须有回归测试

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createStore } from '../lib/state/store.js'
import { createRecord } from '../lib/core/status.js'
import { buildSnapshot } from '../lib/core/aggregate.js'

const NOW = 1_790_000_000_000

/** 复刻 host.js 的 enrichTitles 核心逻辑（去 IO） */
function makeEnricher(store, sessionQuery, workspaceRegistry) {
  const titleAttempts = new Map()
  const MAX_TITLE_ATTEMPTS = 3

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

  return async function enrich() {
    let all = []
    try {
      if (sessionQuery && typeof sessionQuery.listSessions === 'function') {
        all = (await sessionQuery.listSessions()) ?? []
      }
    } catch { /* ignore */ }

    const known = new Set(store.all().map(r => r.sessionId))
    for (const entry of all) {
      const h = entry?.header
      const sid = String(h?.id ?? '')
      if (!sid || known.has(sid)) continue
      if (h?.origin === 'subagent') continue
      const rec = createRecord(sid)
      rec.title = null
      rec.running = entry?.live === true
      rec.cwd = typeof h?.cwd === 'string' ? h.cwd : undefined
      store.adopt(rec)
    }

    const wsMap = new Map()
    try {
      if (workspaceRegistry && typeof workspaceRegistry.list === 'function') {
        for (const ws of workspaceRegistry.list() ?? []) {
          for (const sid of ws.sessionIds ?? []) {
            wsMap.set(String(sid), { id: String(ws.id ?? ''), name: String(ws.title ?? '未命名') })
          }
        }
      }
    } catch { /* ignore */ }

    const byId = new Map(all.map(e => [String(e?.header?.id ?? ''), e?.header]))
    for (const rec of store.all()) {
      if (rec.workspace === undefined) rec.workspace = wsMap.get(rec.sessionId) ?? null
      if (rec.title) continue
      const tried = titleAttempts.get(rec.sessionId) ?? 0
      if (tried >= MAX_TITLE_ATTEMPTS) { rec.title = fallbackTitle(rec, byId); continue }
      titleAttempts.set(rec.sessionId, tried + 1)
      try {
        if (sessionQuery && typeof sessionQuery.readTitle === 'function') {
          const t = await sessionQuery.readTitle(rec.sessionId)
          if (typeof t === 'string' && t.trim()) { rec.title = t.trim(); continue }
        }
      } catch { /* ignore */ }
      rec.title = fallbackTitle(rec, byId)
    }
  }
}

function makeStore() {
  return createStore({ now: () => NOW })
}

function makeListSessions(n) {
  const cwds = [
    'C:\\Users\\llyy\\Downloads\\插件制作',
    'C:\\Users\\llyy\\Documents\\deepseek-harness\\default-workspace',
    'C:\\Users\\llyy\\Desktop\\cs饰品',
  ]
  return Array.from({ length: n }, (_, i) => ({
    header: {
      version: 4,
      id: `session-${String(i).padStart(4, '0')}`,
      createdAt: NOW - i * 60000,
      cwd: cwds[i % cwds.length],
    },
    live: i === 0,
    persisted: true,
  }))
}

function makeRegistry() {
  return {
    list: () => [
      { id: 'w1', title: '插件制作', sessionIds: Array.from({ length: 11 }, (_, i) => `session-${String(i).padStart(4, '0')}`) },
      { id: 'w2', title: '默认工作区', sessionIds: Array.from({ length: 11 }, (_, i) => `session-${String(i + 11).padStart(4, '0')}`) },
    ],
  }
}

/** 和 host.js 一致地调 buildSnapshot */
function snapshotOf(store) {
  const wsMap = new Map()
  for (const rec of store.all()) {
    if (rec.workspace) wsMap.set(rec.sessionId, rec.workspace)
  }
  return buildSnapshot({ records: store.all(), now: NOW, workspaces: wsMap })
}

// ══ 测试 ═════════════════════════════════════════════════

test('ENRICH-1 只有 1 条事件记录时，补全到 22 个', async () => {
  const store = makeStore()
  store.agentStatus({ id: 'session-0000' }, 'running')
  assert.equal(store.all().length, 1, '初始只有 1 个')

  const enrich = makeEnricher(store, { listSessions: async () => makeListSessions(22) }, makeRegistry())
  await enrich()

  assert.equal(store.all().length, 22, '补全到 22 个')
})

test('ENRICH-2 补全后快照列出全部 22 个（maxRows 默认 30）', async () => {
  const store = makeStore()
  const enrich = makeEnricher(store, { listSessions: async () => makeListSessions(22) }, makeRegistry())
  await enrich()

  const snap = snapshotOf(store)
  assert.equal(snap.sessions.length, 22, '快照列 22 个')
  assert.equal(snap.total, 22, 'total 是 22')
})

test('ENRICH-3 两个工作区都出现在快照 groups 里', async () => {
  const store = makeStore()
  const enrich = makeEnricher(store, { listSessions: async () => makeListSessions(22) }, makeRegistry())
  await enrich()

  const snap = snapshotOf(store)
  assert.equal(snap.groups.length, 2, '2 个工作区')
  const names = snap.groups.map(g => g.name).sort()
  assert.deepEqual(names, ['插件制作', '默认工作区'])
})

test('ENRICH-4 subagent 排除', async () => {
  const store = makeStore()
  const list = makeListSessions(5)
  list[2].header.origin = 'subagent'
  const enrich = makeEnricher(store, { listSessions: async () => list }, makeRegistry())
  await enrich()

  assert.equal(store.all().length, 4, '5 个里排除 1 个子代理')
})

test('ENRICH-5 重复调用不重复添加（幂等）', async () => {
  const store = makeStore()
  const enrich = makeEnricher(store, { listSessions: async () => makeListSessions(10) }, makeRegistry())
  await enrich()
  const n1 = store.all().length
  await enrich()
  const n2 = store.all().length

  assert.equal(n1, 10)
  assert.equal(n2, 10, '第二次不增长')
})

test('ENRICH-6 标题用 cwd 最后一段（不是会话 id）', async () => {
  const store = makeStore()
  const enrich = makeEnricher(store, { listSessions: async () => makeListSessions(3) }, makeRegistry())
  await enrich()

  const titles = store.all().map(r => r.title).sort()
  assert.ok(titles.includes('插件制作'), '有 插件制作')
  assert.ok(titles.includes('default-workspace'), '有 default-workspace')
  assert.ok(titles.includes('cs饰品'), '有 cs饰品')
})

test('ENRICH-7 readTitle 优先于 cwd 兜底', async () => {
  const store = makeStore()
  const enrich = makeEnricher(
    store,
    {
      listSessions: async () => makeListSessions(2),
      readTitle: async (sid) => (sid === 'session-0000' ? '真实标题' : null),
    },
    makeRegistry(),
  )
  await enrich()

  const rec = store.all().find(r => r.sessionId === 'session-0000')
  assert.equal(rec.title, '真实标题', 'readTitle 优先')
})

test('ENRICH-8 listSessions 抛错时不影响已有记录', async () => {
  const store = makeStore()
  store.agentStatus({ id: 'session-0000' }, 'running')
  const before = store.all().length

  const enrich = makeEnricher(
    store,
    { listSessions: async () => { throw new Error('模拟失败') } },
    makeRegistry(),
  )
  await enrich()

  assert.equal(store.all().length, before, '失败时保持原样，不崩')
})

test('ENRICH-9 maxRows 上限仍然生效（不会无限输出）', async () => {
  const store = makeStore()
  const enrich = makeEnricher(store, { listSessions: async () => makeListSessions(100) }, makeRegistry())
  await enrich()

  // ⚠ store 的 MAX_RECORDS=50 会截断到 50 个（内存防线），这是设计如此
  const stored = store.all().length
  assert.equal(stored, 50, 'store 最多留 50 个（MAX_RECORDS）')

  const wsMap = new Map()
  for (const rec of store.all()) {
    if (rec.workspace) wsMap.set(rec.sessionId, rec.workspace)
  }
  // 默认 maxRows=30 → 输出 30 个
  const snap = buildSnapshot({ records: store.all(), now: NOW, workspaces: wsMap })
  assert.equal(snap.sessions.length, 30, '默认输出 30 个（maxRows）')
  assert.equal(snap.total, 50, 'total 是 store 里的总数 50')
})

test('ENRICH-10 自定义 maxRows 生效', async () => {
  const store = makeStore()
  const enrich = makeEnricher(store, { listSessions: async () => makeListSessions(50) }, makeRegistry())
  await enrich()

  const wsMap = new Map()
  for (const rec of store.all()) {
    if (rec.workspace) wsMap.set(rec.sessionId, rec.workspace)
  }
  const snap = buildSnapshot({
    records: store.all(),
    now: NOW,
    settings: { expanded: { maxRows: 50 } },
    workspaces: wsMap,
  })
  assert.equal(snap.sessions.length, 50, '50 个都能列出')
})
