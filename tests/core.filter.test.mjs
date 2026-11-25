// @impl v1-full
// @fill 验证展开态筛选/默认选中/滚动范围逻辑（C# 同逻辑的 JS 对等实现）
// @why  筛选逻辑在 Widget.cs 里，不好直接单测；这里用 JS 复刻同一套算法验证边界，
//       保证「需处理>完成>全部」「多选切换」「滚动范围」正确

import { test } from 'node:test'
import assert from 'node:assert/strict'

// ── 复刻 Widget.cs 的默认筛选逻辑（用户最终确认：
//    只有需处理>0 时筛卡住，否则全部；不再「否则完成>0 筛完成」）──
function initDefaultFilter(summary) {
  const set = new Set()
  const blocked = summary?.blocked ?? 0
  if (blocked > 0) set.add('blocked')
  return set
}

// ── 复刻多选切换 ──
function toggleFilter(set, key) {
  if (set.has(key)) set.delete(key)
  else set.add(key)
  return set
}

// ── 复刻 MatchesFilter ──
function matchesFilter(state, filterSet) {
  if (!filterSet || filterSet.size === 0) return true
  return filterSet.has(state ?? 'idle')
}

// ── 复刻 FilterSessions ──
function filterSessions(sessions, filterSet) {
  if (!filterSet || filterSet.size === 0) return sessions
  return sessions.filter(s => filterSet.has(s.state ?? 'idle'))
}

// ── 复刻滚动范围 ──
function computeScrollRange(totalRows, visibleRows) {
  return Math.max(0, totalRows - visibleRows)
}

function clampScroll(offset, delta, maxScroll) {
  const next = Math.max(0, Math.min(offset + delta, maxScroll))
  return next
}

// ══ 默认筛选 ═══════════════════════════════════════════

test('FLT-1 需处理>0 → 默认选需处理', () => {
  const set = initDefaultFilter({ blocked: 2, done: 5, running: 1 })
  assert.deepEqual([...set], ['blocked'])
})

test('FLT-2 需处理=0 完成>0 → 显示全部（不再筛完成）', () => {
  const set = initDefaultFilter({ blocked: 0, done: 3, running: 1 })
  assert.equal(set.size, 0, '需处理=0 → 空集合（全部），不再选完成')
})

test('FLT-3 需处理=0 完成=0 → 空集合（显示全部）', () => {
  const set = initDefaultFilter({ blocked: 0, done: 0, running: 2 })
  assert.equal(set.size, 0)
})

test('FLT-4 全 0 → 空集合', () => {
  const set = initDefaultFilter({ blocked: 0, done: 0, running: 0 })
  assert.equal(set.size, 0)
})

// ══ 多选切换 ═══════════════════════════════════════════

test('FLT-5 多选：加入两个状态', () => {
  const set = new Set()
  toggleFilter(set, 'running')
  toggleFilter(set, 'done')
  assert.deepEqual([...set].sort(), ['done', 'running'])
})

test('FLT-6 多选：再点一次取消', () => {
  const set = new Set(['running'])
  toggleFilter(set, 'running')
  assert.equal(set.size, 0, '取消后回到全部')
})

test('FLT-7 取消到空 = 显示全部', () => {
  const set = new Set(['running', 'done'])
  toggleFilter(set, 'running')
  toggleFilter(set, 'done')
  assert.equal(set.size, 0)
})

// ══ 匹配 ═══════════════════════════════════════════════

test('FLT-8 空筛选匹配所有', () => {
  assert.equal(matchesFilter('running', new Set()), true)
  assert.equal(matchesFilter('done', new Set()), true)
  assert.equal(matchesFilter('idle', new Set()), true)
})

test('FLT-9 选中进行中 → 只匹配 running', () => {
  const set = new Set(['running'])
  assert.equal(matchesFilter('running', set), true)
  assert.equal(matchesFilter('done', set), false)
  assert.equal(matchesFilter('idle', set), false)
})

test('FLT-10 选中进行中+完成 → 匹配两者', () => {
  const set = new Set(['running', 'done'])
  assert.equal(matchesFilter('running', set), true)
  assert.equal(matchesFilter('done', set), true)
  assert.equal(matchesFilter('idle', set), false)
})

// ══ 会话筛选 ═══════════════════════════════════════════

test('FLT-11 筛选会话：只留符合的', () => {
  const sessions = [
    { id: 'a', state: 'running' },
    { id: 'b', state: 'done' },
    { id: 'c', state: 'running' },
    { id: 'd', state: 'idle' },
  ]
  const result = filterSessions(sessions, new Set(['running']))
  assert.deepEqual(result.map(s => s.id), ['a', 'c'])
})

test('FLT-12 空筛选返回全部', () => {
  const sessions = [{ id: 'a', state: 'running' }, { id: 'b', state: 'done' }]
  const result = filterSessions(sessions, new Set())
  assert.equal(result.length, 2)
})

test('FLT-13 筛选后可能为空', () => {
  const sessions = [{ id: 'a', state: 'idle' }]
  const result = filterSessions(sessions, new Set(['blocked']))
  assert.equal(result.length, 0, '空结果 → UI 显示「暂无」')
})

// ══ 滚动 ═══════════════════════════════════════════════

test('SCR-1 行数少于可视 → 不需滚动', () => {
  assert.equal(computeScrollRange(3, 5), 0)
})

test('SCR-2 行数多于可视 → 可滚动', () => {
  assert.equal(computeScrollRange(10, 5), 5)
})

test('SCR-3 滚动向上不越界', () => {
  assert.equal(clampScroll(0, -1, 5), 0)
})

test('SCR-4 滚动向下不越界', () => {
  assert.equal(clampScroll(5, 1, 5), 5)
})

test('SCR-5 正常滚动', () => {
  assert.equal(clampScroll(2, 1, 5), 3)
  assert.equal(clampScroll(2, -1, 5), 1)
})

// ══ 自动展开（用户需求：点状态按钮主动显示）══════════════

/** 复刻 Widget.cs 的 AutoExpandMatchedWorkspaces */
function autoExpandMatched(workspaces, filterSet) {
  // 无筛选 → 不动（返回 null 表示"保持现状"）
  if (!filterSet || filterSet.size === 0) return null

  const open = []
  for (const ws of workspaces) {
    for (const s of ws.sessions) {
      if (filterSet.has(s.state ?? 'idle')) { open.push(ws.name); break }
    }
  }
  return open
}

const WS_FIXTURE = [
  { name: '插件制作', sessions: [{ state: 'running' }, { state: 'running' }] },
  { name: 'cs饰品', sessions: [{ state: 'done' }, { state: 'idle' }] },
  { name: 'default-workspace', sessions: [{ state: 'idle' }] },
]

test('AUTO-1 点「完成」→ 只展开含完成的 cs饰品', () => {
  const open = autoExpandMatched(WS_FIXTURE, new Set(['done']))
  assert.deepEqual(open, ['cs饰品'])
})

test('AUTO-2 点「进行中」→ 只展开含进行中的 插件制作', () => {
  const open = autoExpandMatched(WS_FIXTURE, new Set(['running']))
  assert.deepEqual(open, ['插件制作'])
})

test('AUTO-3 多选「进行中+完成」→ 展开两者', () => {
  const open = autoExpandMatched(WS_FIXTURE, new Set(['running', 'done']))
  assert.deepEqual(open, ['插件制作', 'cs饰品'])
})

test('AUTO-4 筛选无匹配（如 blocked）→ 展开集合为空', () => {
  const open = autoExpandMatched(WS_FIXTURE, new Set(['blocked']))
  assert.deepEqual(open, [])
})

test('AUTO-5 取消筛选（空集合）→ 返回 null（保持现状不动）', () => {
  const open = autoExpandMatched(WS_FIXTURE, new Set())
  assert.equal(open, null, '空筛选时不应改变展开状态')
})

test('AUTO-6 一个工作区有多个会话，只算一次', () => {
  const ws = [{ name: 'A', sessions: [{ state: 'done' }, { state: 'done' }, { state: 'done' }] }]
  const open = autoExpandMatched(ws, new Set(['done']))
  assert.deepEqual(open, ['A'], '不重复添加同一工作区')
})