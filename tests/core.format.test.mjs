// @impl v1-full
// @fill 完整实现（时长格式化 + 文案 5 组合）
// @why  v1 核心测试：验收 B 组（6-9）

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  formatRunning,
  formatDone,
  formatBadge,
  buildCollapsedText,
  earliestTimer,
} from '../lib/core/format.js'

// ── 验收 6：两种时长格式故意不同 ─────────────────────────────

test('B6-1 进行中格式：mm:ss 不带单位', () => {
  assert.equal(formatRunning(133_000), '02:13')
  assert.equal(formatRunning(0), '00:00')
  assert.equal(formatRunning(5_000), '00:05')
  assert.equal(formatRunning(3_600_000), '60:00')
})

test('B6-2 完成格式：带单位', () => {
  assert.equal(formatDone(133_000), '2m13s')
  assert.equal(formatDone(13_000), '13s')
  assert.equal(formatDone(120_000), '2m')
  assert.equal(formatDone(0), '0s')
})

test('B6-3 两种格式对同一毫秒数结果不同（不是笔误）', () => {
  assert.notEqual(formatRunning(133_000), formatDone(133_000))
})

// ── 验收 7：边界 ──────────────────────────────────────────

test('B7-1 负数 → 00:00 / 0s', () => {
  assert.equal(formatRunning(-1), '00:00')
  assert.equal(formatDone(-1), '0s')
})

test('B7-2 超过 99 分钟 → 封顶 99:59（不溢出）', () => {
  const huge = 6_000_000 // 100 分钟
  assert.equal(formatRunning(huge), '99:59')
  assert.equal(formatDone(huge), '99m59s')
})

test('B7-3 NaN / null → 0', () => {
  assert.equal(formatRunning(NaN), '00:00')
  assert.equal(formatRunning(null), '00:00')
  assert.equal(formatDone(undefined), '0s')
})

// ── 徽标 ─────────────────────────────────────────────────

test('B7-4 徽标格式', () => {
  assert.equal(formatBadge(3), '+3')
  assert.equal(formatBadge(0), '')
  assert.equal(formatBadge(-1), '')
  assert.equal(formatBadge(1.9), '+1')
})

// ── 验收 8：收起态文案 5 种组合 ──────────────────────────────

test('B8-1 只有进行中', () => {
  const r = buildCollapsedText({ running: 1, timerMs: 133_000 })
  assert.equal(r.text, '进行中 1 · 02:13')
  assert.equal(r.colorKey, 'running')
})

test('B8-2 只有卡住', () => {
  const r = buildCollapsedText({ blocked: 1 })
  assert.equal(r.text, '需处理 1')
  assert.equal(r.colorKey, 'blocked')
})

test('B8-3 卡住 + 进行中（同时显示，卡住优先）', () => {
  const r = buildCollapsedText({ blocked: 1, running: 2, timerMs: 133_000 })
  assert.equal(r.text, '需处理 1 · 进行中 2 · 02:13')
  assert.equal(r.colorKey, 'blocked')
})

test('B8-4 只有完成（不带时长，并行显示保持简洁）', () => {
  const r = buildCollapsedText({ done: 1, timerMs: 133_000 })
  assert.equal(r.text, '完成')
  assert.equal(r.colorKey, 'done')
  assert.equal(r.segments.length, 1)
  assert.equal(r.segments[0].label, '完成')
  assert.equal(r.segments[0].timer, null, '完成段不显示时长')
})

test('B8-5 多个完成（不带时长）', () => {
  const r = buildCollapsedText({ done: 2, timerMs: 133_000 })
  assert.equal(r.text, '完成 2')
  assert.equal(r.colorKey, 'done')
  assert.equal(r.segments[0].label, '完成 2')
  assert.equal(r.segments[0].timer, null)
})

// ── 多状态并行（用户要求：各自独立成块，不合并）─────────────

test('B8-8 三状态并行 → 3 个 segments', () => {
  const r = buildCollapsedText({ running: 1, blocked: 2, done: 3, timerMs: 1_275_303 })
  assert.equal(r.segments.length, 3)
  assert.equal(r.segments[0].key, 'blocked')
  assert.equal(r.segments[1].key, 'running')
  assert.equal(r.segments[2].key, 'done')
  assert.equal(r.segments[1].timer, '21:15', '进行中带计时')
  assert.equal(r.colorKey, 'blocked', '主色取优先级最高')
})

test('B8-9 进行中 + 完成并行', () => {
  const r = buildCollapsedText({ running: 1, done: 1, timerMs: 133_000 })
  assert.equal(r.segments.length, 2)
  assert.equal(r.segments[0].key, 'running')
  assert.equal(r.segments[0].timer, '02:13')
  assert.equal(r.segments[1].key, 'done')
})

test('B8-10 空闲也有 1 个 segment', () => {
  const r = buildCollapsedText({})
  assert.equal(r.segments.length, 1)
  assert.equal(r.segments[0].key, 'idle')
  assert.equal(r.segments[0].label, '空闲')
})

test('B8-6 全空 → 空闲', () => {
  const r = buildCollapsedText({})
  assert.equal(r.text, '空闲')
  assert.equal(r.colorKey, 'idle')
  assert.equal(r.timerMs, null)
})

test('B8-7 无计时时不带时长', () => {
  const r = buildCollapsedText({ running: 2 })
  assert.equal(r.text, '进行中 2')
  assert.equal(r.timerMs, null)
})

// ── 验收 9：计时取最早开始的 ─────────────────────────────────

test('B9-1 取最早 startedAt（不是最晚）', () => {
  const now = 10_000
  const records = [
    { startedAt: 1_000 },
    { startedAt: 2_000 },
    { startedAt: 3_000 },
  ]
  // 最早是 1000 → now - 1000 = 9000（不是 7000 或 8000）
  assert.equal(earliestTimer(records, now), 9_000)
})

test('B9-2 无有效 startedAt → null', () => {
  assert.equal(earliestTimer([{ startedAt: null }, {}], 10_000), null)
  assert.equal(earliestTimer([], 10_000), null)
  assert.equal(earliestTimer(null, 10_000), null)
})

test('B9-3 负数/零被忽略', () => {
  assert.equal(earliestTimer([{ startedAt: 0 }, { startedAt: -5 }], 10_000), null)
})

test('B9-4 结果不为负（时钟回拨保护）', () => {
  assert.equal(earliestTimer([{ startedAt: 20_000 }], 10_000), 0)
})
