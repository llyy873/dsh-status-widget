// @impl v1-full
// @fill 完整实现（聚合 + 分组 + collapsed）
// @why  v1 核心测试：验收 C 组部分

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildSnapshot, shouldInclude, truncateTitle, SNAPSHOT_VERSION } from '../lib/core/aggregate.js'
import { createRecord, beginRound, onStatus, onTurnEnd, pendingBegin } from '../lib/core/status.js'

const NOW = 1_790_000_000_000

/** 造一个正在跑的会话 */
function runningSession(id, startedAt = NOW - 60_000, title = 'test') {
  const rec = beginRound(createRecord(id), startedAt)
  rec.title = title
  return rec
}

/** 造一个刚完成的会话 */
function doneSession(id, kind = 'completed', startedAt = NOW - 133_000) {
  let rec = beginRound(createRecord(id), startedAt)
  rec.title = id
  rec = onStatus(rec, 'idle', NOW)
  rec = onTurnEnd(rec, kind, NOW)
  return rec
}

// ── 快照结构 ──────────────────────────────────────────────

test('C-1 快照含所有必需字段', () => {
  const snap = buildSnapshot({ records: [runningSession('s1')], now: NOW })
  assert.equal(snap.v, SNAPSHOT_VERSION)
  assert.equal(snap.at, NOW)
  assert.ok(snap.summary)
  assert.ok(Array.isArray(snap.sessions))
  assert.ok(snap.collapsed)
  assert.equal(typeof snap.collapsed.text, 'string')
  assert.equal(typeof snap.collapsed.colorKey, 'string')
})

test('C-2 快照不含 steps / lastTool（第 13 轮删掉）', () => {
  const snap = buildSnapshot({ records: [runningSession('s1')], now: NOW })
  const s = snap.sessions[0]
  assert.equal('steps' in s, false)
  assert.equal('lastTool' in s, false)
})

test('C-3 summary 计数正确', () => {
  const snap = buildSnapshot({
    records: [
      runningSession('s1'),
      runningSession('s2'),
      doneSession('s3'),
    ],
    now: NOW,
  })
  assert.equal(snap.summary.running, 2)
  assert.equal(snap.summary.done, 1)
  assert.equal(snap.summary.blocked, 0)
})

// ── blocked 对象形状 ───────────────────────────────────────

test('C-4 blocked 是对象（含 kind），不是布尔', () => {
  let rec = beginRound(createRecord('s1'), NOW - 5000)
  rec.title = 'x'
  rec = pendingBegin(rec, 'approval', NOW)
  const snap = buildSnapshot({ records: [rec], now: NOW })
  assert.equal(snap.sessions[0].state, 'blocked')
  assert.equal(typeof snap.sessions[0].blocked, 'object')
  assert.equal(snap.sessions[0].blocked.kind, 'approval')
})

test('C-5 非 blocked 时 blocked 是 null', () => {
  const snap = buildSnapshot({ records: [runningSession('s1')], now: NOW })
  assert.equal(snap.sessions[0].blocked, null)
})

// ── 子代理排除 ────────────────────────────────────────────

test('C-6 子代理不进快照（origin 在 record 上）', () => {
  const sub = runningSession('s_sub')
  sub.origin = 'subagent'
  const snap = buildSnapshot({ records: [runningSession('s1'), sub], now: NOW })
  assert.equal(snap.sessions.length, 1)
  assert.equal(snap.sessions[0].id, 's1')
})

test('C-7 子代理不进快照（origin 在 header 上）', () => {
  const sub = runningSession('s_sub')
  sub.header = { origin: 'subagent' }
  const snap = buildSnapshot({ records: [runningSession('s1'), sub], now: NOW })
  assert.equal(snap.sessions.length, 1)
})

test('C-8 子代理不计入 summary', () => {
  const sub = runningSession('s_sub')
  sub.origin = 'subagent'
  const snap = buildSnapshot({ records: [runningSession('s1'), sub], now: NOW })
  assert.equal(snap.summary.running, 1)
})

test('C-9 shouldInclude 单测', () => {
  assert.equal(shouldInclude({ sessionId: 'a' }), true)
  assert.equal(shouldInclude({ sessionId: 'a', origin: 'subagent' }), false)
  assert.equal(shouldInclude({ sessionId: 'a', header: { origin: 'subagent' } }), false)
  assert.equal(shouldInclude(null), false)
  assert.equal(shouldInclude({}), false)
})

// ── collapsed 由聚合算 ─────────────────────────────────────

test('C-10 collapsed 文案由这里算（进行中）', () => {
  const snap = buildSnapshot({
    records: [runningSession('s1', NOW - 133_000)],
    now: NOW,
  })
  assert.equal(snap.collapsed.colorKey, 'running')
  assert.ok(snap.collapsed.text.includes('进行中 1'))
  assert.ok(snap.collapsed.text.includes('02:13'))
})

test('C-11 卡住优先于进行中', () => {
  let blocked = beginRound(createRecord('s_b'), NOW - 5000)
  blocked.title = 'b'
  blocked = pendingBegin(blocked, 'approval', NOW)
  const snap = buildSnapshot({
    records: [blocked, runningSession('s1')],
    now: NOW,
  })
  assert.equal(snap.collapsed.colorKey, 'blocked')
  assert.ok(snap.collapsed.text.startsWith('需处理 1'))
})

test('C-12 全空 → 空闲', () => {
  const snap = buildSnapshot({ records: [], now: NOW })
  assert.equal(snap.collapsed.text, '空闲')
  assert.equal(snap.collapsed.colorKey, 'idle')
})

test('C-12b 计时只算 running，不被历史 idle 会话的旧 startedAt 撑大', () => {
  // 历史会话：11:32 前开始、已跑完（status.js 不清 startedAt，仍留着旧值）
  const old = doneSession('old', 'completed', NOW - 692_000)
  // 正在跑：7:48 前开始
  const run = runningSession('magpie', NOW - 468_000, 'magpie')
  const snap = buildSnapshot({ records: [old, run], now: NOW })
  assert.equal(snap.summary.running, 1)
  assert.equal(snap.collapsed.timerMs, 468_000) // 只取 running 的
  assert.ok(snap.collapsed.text.includes('07:48')) // 与那一行一致
  assert.ok(!snap.collapsed.text.includes('11:32')) // 不能被历史会话撑大
})

test('C-12c 无 running（即便带旧 startedAt）→ 不显示进行中计时', () => {
  const old = doneSession('old', 'completed', NOW - 692_000)
  const snap = buildSnapshot({ records: [old], now: NOW })
  assert.equal(snap.summary.running, 0)
  assert.equal(snap.collapsed.timerMs, null)
  assert.ok(!/\d\d:\d\d/.test(snap.collapsed.text))
})

// ── 排序与截断 ────────────────────────────────────────────

test('C-13 排序：blocked 在前', () => {
  let blocked = beginRound(createRecord('s_b'), NOW - 5000)
  blocked.title = 'b'
  blocked = pendingBegin(blocked, 'approval', NOW)
  const snap = buildSnapshot({
    records: [runningSession('s1'), blocked],
    now: NOW,
  })
  assert.equal(snap.sessions[0].state, 'blocked')
})

test('C-14 maxRows 截断', () => {
  const records = []
  for (let i = 0; i < 10; i += 1) records.push(runningSession(`s${i}`))
  const snap = buildSnapshot({ records, now: NOW, settings: { expanded: { maxRows: 5 } } })
  assert.equal(snap.sessions.length, 5)
  assert.equal(snap.total, 10)
})

test('C-15 标题截断加省略号', () => {
  assert.equal(truncateTitle('short', 24), 'short')
  assert.equal(truncateTitle('a'.repeat(30), 24), `${'a'.repeat(24)}…`)
  assert.equal(truncateTitle(null), '')
})

test('C-16 truncated 标记（max-tokens）', () => {
  const snap = buildSnapshot({ records: [doneSession('s1', 'max-tokens')], now: NOW })
  assert.equal(snap.sessions[0].truncated, true)
})

// ── 分组 ─────────────────────────────────────────────────

test('C-17 按工作区分组', () => {
  const r1 = runningSession('s1'); r1.title = 'a'
  const r2 = runningSession('s2'); r2.title = 'b'
  const ws = new Map([
    ['s1', { id: 'w1', name: '项目A' }],
    ['s2', { id: 'w2', name: '项目B' }],
  ])
  const snap = buildSnapshot({ records: [r1, r2], now: NOW, workspaces: ws })
  assert.equal(snap.groups.length, 2)
  const names = snap.groups.map(g => g.name).sort()
  assert.deepEqual(names, ['项目A', '项目B'])
})

test('C-18 无工作区归到「其它」', () => {
  const snap = buildSnapshot({ records: [runningSession('s1')], now: NOW })
  assert.equal(snap.groups.length, 1)
  assert.equal(snap.groups[0].name, '其它')
  assert.equal(snap.groups[0].id, null)
})

// ── maxRows 默认值（防回归：从 5 提到 30）─────────────────

test('AGG-MAXROWS 默认输出上限是 30（不是 5）', () => {
  const records = Array.from({ length: 50 }, (_, i) => {
    const r = beginRound(createRecord(`s${i}`), NOW - i * 1000)
    r.title = `会话${i}`
    return r
  })
  const snap = buildSnapshot({ records, now: NOW })
  assert.equal(snap.sessions.length, 30, '默认列 30 个')
  assert.equal(snap.total, 50, 'total 是真实总数')
})

test('AGG-MAXROWS 自定义值覆盖默认', () => {
  const records = Array.from({ length: 50 }, (_, i) => {
    const r = beginRound(createRecord(`s${i}`), NOW - i * 1000)
    r.title = `会话${i}`
    return r
  })
  const snap = buildSnapshot({ records, now: NOW, settings: { expanded: { maxRows: 10 } } })
  assert.equal(snap.sessions.length, 10)
})