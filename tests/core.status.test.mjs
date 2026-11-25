// @impl v1-full
// @fill 完整实现（4 态版，覆盖 7 种 turn/end kind）
// @why  v1 核心测试：验收 A 组（1-5）

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  STATE,
  BLOCKED_KIND,
  SILENT_KINDS,
  createRecord,
  beginRound,
  onTurnEnd,
  pendingBegin,
  pendingEnd,
  onStatus,
  derive,
  snapshotOf,
} from '../lib/core/status.js'

const NOW = 1_790_000_000_000

/** 造一个「刚跑完某一轮」的记录 */
function finishedWith(kind) {
  let rec = beginRound(createRecord('s_test'), NOW - 133_000)
  rec = onStatus(rec, 'idle', NOW)
  rec = onTurnEnd(rec, kind, NOW)
  return rec
}

// ── 验收 1：7 种 turn/end kind 映射 ──────────────────────────

test('A1-1 completed → done', () => {
  const view = derive(finishedWith('completed'), NOW)
  assert.equal(view.state, STATE.done)
  assert.equal(view.kind, null)
})

test('A1-2 max-tokens → done（且 truncated）', () => {
  const rec = finishedWith('max-tokens')
  const view = derive(rec, NOW)
  assert.equal(view.state, STATE.done)
  assert.equal(snapshotOf(rec, 's_test', NOW).truncated, true)
})

test('A1-3 error → blocked (kind: error)', () => {
  const view = derive(finishedWith('error'), NOW)
  assert.equal(view.state, STATE.blocked)
  assert.equal(view.kind, BLOCKED_KIND.error)
})

test('A1-4 blocked → blocked (kind: error)', () => {
  const view = derive(finishedWith('blocked'), NOW)
  assert.equal(view.state, STATE.blocked)
  assert.equal(view.kind, BLOCKED_KIND.error)
})

// ── 验收 2（关键反例）：aborted/interrupted/forked 不报警 ────

test('A2-1 aborted → idle（用户点停止不该报警）', () => {
  const view = derive(finishedWith('aborted'), NOW)
  assert.equal(view.state, STATE.idle, 'aborted 必须是 idle，不能是 blocked')
  assert.equal(view.kind, null)
})

test('A2-2 interrupted → idle', () => {
  assert.equal(derive(finishedWith('interrupted'), NOW).state, STATE.idle)
})

test('A2-3 forked → idle', () => {
  assert.equal(derive(finishedWith('forked'), NOW).state, STATE.idle)
})

test('A2-4 三种静默 kind 都在 SILENT_KINDS 里', () => {
  assert.deepEqual(SILENT_KINDS, ['aborted', 'interrupted', 'forked'])
})

// ── 验收 3：卡住优先级 ──────────────────────────────────────

test('A3-1 running + approval 挂起 → blocked (approval)', () => {
  let rec = beginRound(createRecord('s_test'), NOW)
  rec = pendingBegin(rec, 'approval', NOW)
  const view = derive(rec, NOW)
  assert.equal(view.state, STATE.blocked)
  assert.equal(view.kind, BLOCKED_KIND.approval)
})

test('A3-2 running + question 挂起 → blocked (question)', () => {
  let rec = beginRound(createRecord('s_test'), NOW)
  rec = pendingBegin(rec, 'question', NOW)
  const view = derive(rec, NOW)
  assert.equal(view.state, STATE.blocked)
  assert.equal(view.kind, BLOCKED_KIND.question)
})

test('A3-3 approval 优先于 question（同时挂起时）', () => {
  let rec = beginRound(createRecord('s_test'), NOW)
  rec = pendingBegin(rec, 'question', NOW)
  rec = pendingBegin(rec, 'approval', NOW)
  assert.equal(derive(rec, NOW).kind, BLOCKED_KIND.approval)
})

test('A3-4 pendingEnd 后回到 running', () => {
  let rec = beginRound(createRecord('s_test'), NOW)
  rec = pendingBegin(rec, 'approval', NOW)
  rec = pendingEnd(rec, 'approval', NOW + 1000)
  assert.equal(derive(rec, NOW + 1000).state, STATE.running)
})

// ── 基础态 ────────────────────────────────────────────────

test('A4-1 running 无挂起 → running', () => {
  const rec = beginRound(createRecord('s_test'), NOW)
  assert.equal(derive(rec, NOW).state, STATE.running)
})

test('A4-2 从没跑过 → idle', () => {
  assert.equal(derive(createRecord('s_test'), NOW).state, STATE.idle)
})

test('A4-3 跑过一轮但没 turn/end → done（空闲时不能空白）', () => {
  // 注意：beginRound 会设 running=true，所以要显式转 idle 才测得到这个分支
  let rec = beginRound(createRecord('s_test'), NOW - 5000)
  rec = onStatus(rec, 'idle', NOW)   // 转空闲，但没有 turn/end
  assert.equal(rec.outcome, null, '前提：没有 outcome')
  assert.notEqual(rec.startedAt, null, '前提：跑过一轮')
  assert.equal(derive(rec, NOW).state, STATE.done)
})

// ── 快照形状 ──────────────────────────────────────────────

test('A5-1 快照含 blocked 对象（不是布尔）', () => {
  let rec = beginRound(createRecord('s_test'), NOW)
  rec = pendingBegin(rec, 'approval', NOW)
  const snap = snapshotOf(rec, 's_test', NOW)
  assert.equal(snap.state, STATE.blocked)
  assert.equal(typeof snap.blocked, 'object')
  assert.equal(snap.blocked.kind, BLOCKED_KIND.approval)
  assert.equal(typeof snap.blocked.since, 'number')
})

test('A5-2 非 blocked 时 blocked 是 null', () => {
  const snap = snapshotOf(beginRound(createRecord('s_test'), NOW), 's_test', NOW)
  assert.equal(snap.blocked, null)
})

test('A5-3 空记录也返回合法快照', () => {
  const snap = snapshotOf(undefined, 's_missing', NOW)
  assert.equal(snap.ok, true)
  assert.equal(snap.empty, true)
  assert.equal(snap.state, STATE.idle)
  assert.equal(snap.blocked, null)
})

test('A5-4 快照不含 steps / lastTool（第 13 轮决定删掉）', () => {
  const snap = snapshotOf(finishedWith('completed'), 's_test', NOW)
  assert.equal('steps' in snap, false)
  assert.equal('lastTool' in snap, false)
})
