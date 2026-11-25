// @impl v1-full
// @fill 完整实现（校验 + 夹取 + 迁移）
// @why  v1 核心测试：越界不崩、旧配置能迁

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_SETTINGS,
  RANGES,
  clampNumber,
  clampColor,
  deepMerge,
  migrateSettings,
  validateSettings,
  migratePosition,
  validatePosition,
  validateCommand,
  validateSnapshot,
} from '../lib/core/schema.js'

// ── 基础工具 ──────────────────────────────────────────────

test('S-1 clampNumber 夹取', () => {
  assert.equal(clampNumber(999, [24, 48], 32), 48)
  assert.equal(clampNumber(0, [24, 48], 32), 24)
  assert.equal(clampNumber(30, [24, 48], 32), 30)
  assert.equal(clampNumber('abc', [24, 48], 32), 32)
  assert.equal(clampNumber(null, [24, 48], 32), 32)
})

test('S-2 clampColor 只认 #RRGGBB', () => {
  assert.equal(clampColor('#ff0000', '#000'), '#FF0000')
  assert.equal(clampColor('red', '#000'), '#000')
  assert.equal(clampColor('#FFF', '#000'), '#000')
  assert.equal(clampColor(null, '#000'), '#000')
})

test('S-3 deepMerge 只覆盖存在的键', () => {
  const base = { a: 1, b: { c: 2, d: 3 } }
  const out = deepMerge(base, { b: { c: 99 } })
  assert.equal(out.a, 1)
  assert.equal(out.b.c, 99)
  assert.equal(out.b.d, 3, 'd 不能丢')
})

test('S-4 deepMerge 数组整体替换', () => {
  assert.deepEqual(deepMerge({ a: [1, 2, 3] }, { a: [9] }), { a: [9] })
})

// ── settings 迁移 ────────────────────────────────────────

test('S-5 v1 的 appearance.theme 搬到顶层', () => {
  const out = migrateSettings({ appearance: { theme: 'macos', cornerRadius: 16 } })
  assert.equal(out.theme, 'macos')
  assert.equal('theme' in out.appearance, false)
  assert.equal(out.appearance.cornerRadius, 16)
})

test('S-6 两者都有 → 以顶层为准', () => {
  const out = migrateSettings({ theme: 'default', appearance: { theme: 'macos' } })
  assert.equal(out.theme, 'default')
  assert.equal('theme' in out.appearance, false)
})

test('S-7 都没有 → custom（说明改过单项）', () => {
  const out = migrateSettings({ appearance: { cornerRadius: 20 } })
  assert.equal(out.theme, 'custom')
})

test('S-8 未知主题名 → custom', () => {
  assert.equal(migrateSettings({ theme: '不存在的' }).theme, 'custom')
})

test('S-9 完全空 → macos', () => {
  assert.equal(migrateSettings({}).theme, 'macos')
})

// ── settings 夹取 ────────────────────────────────────────

test('S-10 越界夹取且报告 errors', () => {
  const r = validateSettings({ collapsed: { height: 999 } })
  assert.equal(r.value.collapsed.height, RANGES.collapsedHeight[1])
  assert.ok(r.errors.length > 0)
})

test('S-11 minWidth >= maxWidth 自动对调', () => {
  const r = validateSettings({ collapsed: { minWidth: 300, maxWidth: 150 } })
  assert.ok(r.value.collapsed.minWidth < r.value.collapsed.maxWidth)
})

test('S-12 staleMs < pollMs×3 被夹', () => {
  const r = validateSettings({ pollMs: 500, staleMs: 100 })
  assert.equal(r.value.staleMs, 1500, 'staleMs 必须 ≥ pollMs×3')
})

test('S-13 颜色格式错误用默认值', () => {
  const r = validateSettings({ colors: { light: { running: 'green' } } })
  assert.equal(r.value.colors.light.running, DEFAULT_SETTINGS.colors.light.running)
})

test('S-14 sound 是对象结构（为将来音频留口）', () => {
  const r = validateSettings({})
  assert.equal(typeof r.value.sound.blocked, 'object')
  assert.ok('volume' in r.value.sound.blocked)
  assert.ok('audio' in r.value.sound.blocked)
  assert.ok(Array.isArray(r.value.sound.blocked.beep))
})

test('S-15 自定义 beep 数组生效', () => {
  const r = validateSettings({ sound: { done: { beep: [1000, 50] } } })
  assert.deepEqual(r.value.sound.done.beep, [1000, 50])
})

test('S-16 完全空配置也能返回合法值', () => {
  const r = validateSettings({})
  assert.equal(r.ok, true)
  assert.equal(r.value.collapsed.height, DEFAULT_SETTINGS.collapsed.height)
  assert.equal(r.value.pollMs, DEFAULT_SETTINGS.pollMs)
})

test('S-17 null 输入不崩', () => {
  const r = validateSettings(null)
  assert.ok(r.value)
  assert.equal(r.value.v, 2)
})

test('S-18 非法 backdrop 用默认', () => {
  assert.equal(validateSettings({ appearance: { backdrop: 'xxx' } }).value.appearance.backdrop, 'acrylic')
})

// ── position 迁移 ────────────────────────────────────────

test('S-19 v1 裸坐标 → v2 monitors', () => {
  const out = migratePosition({ x: 100, y: 200 }, '\\\\.\\DISPLAY1')
  assert.equal(out.v, 2)
  assert.equal(out.monitors['\\\\.\\DISPLAY1'].x, 100)
  assert.equal(out.monitors['\\\\.\\DISPLAY1'].edge, null)
  assert.equal(out.lastMonitor, '\\\\.\\DISPLAY1')
})

test('S-20 已是 v2 原样返回', () => {
  const v2 = { v: 2, monitors: { a: { x: 1, y: 2, edge: null } }, lastMonitor: 'a' }
  assert.deepEqual(migratePosition(v2), v2)
})

test('S-21 无法识别 → 空结构', () => {
  const out = migratePosition({ foo: 'bar' })
  assert.equal(out.v, 2)
  assert.deepEqual(out.monitors, {})
})

test('S-22 position 校验过滤非法项', () => {
  const r = validatePosition({
    v: 2,
    monitors: { a: { x: 1, y: 2 }, b: { x: 'bad', y: 2 }, c: { x: 3, y: 4, edge: 'left' } },
  })
  assert.equal(Object.keys(r.value.monitors).length, 2, 'b 应被过滤')
  assert.equal(r.value.monitors.c.edge, 'left')
})

// ── command 校验 ─────────────────────────────────────────

test('S-23 合法命令', () => {
  const r = validateCommand({ seq: 5, sessionId: 's1', at: 123 })
  assert.equal(r.ok, true)
  assert.equal(r.value.seq, 5)
})

test('S-24 缺 sessionId / seq 非法 → 拒绝', () => {
  assert.equal(validateCommand({ seq: 1 }).ok, false)
  assert.equal(validateCommand({ sessionId: 's1' }).ok, false)
  assert.equal(validateCommand({ seq: 0, sessionId: 's1' }).ok, false)
  assert.equal(validateCommand(null).ok, false)
})

// ── snapshot 校验 ────────────────────────────────────────

test('S-25 合法快照', () => {
  const r = validateSnapshot({
    v: 2,
    at: 123,
    summary: { running: 1, blocked: 0, done: 0, idle: 0 },
    sessions: [{ id: 's1', state: 'running', title: 'x' }],
    collapsed: { text: '进行中 1', colorKey: 'running' },
  })
  assert.equal(r.ok, true)
  assert.equal(r.value.sessions.length, 1)
})

test('S-26 半截快照被拒（防半截文件）', () => {
  assert.equal(validateSnapshot(null).ok, false)
  assert.equal(validateSnapshot({}).ok, false)
  assert.equal(validateSnapshot({ sessions: [] }).ok, false, '缺 summary/collapsed')
})

test('S-27 非法 state 的会话被过滤', () => {
  const r = validateSnapshot({
    summary: { running: 1 },
    sessions: [{ id: 's1', state: 'running' }, { id: 's2', state: 'xxx' }],
    collapsed: { text: 'x', colorKey: 'running' },
  })
  assert.equal(r.value.sessions.length, 1)
})

test('S-28 blocked.kind 未知值降级为 approval', () => {
  const r = validateSnapshot({
    summary: {},
    sessions: [{ id: 's1', state: 'blocked', blocked: { kind: 'xxx' } }],
    collapsed: { text: 'x', colorKey: 'blocked' },
  })
  assert.equal(r.value.sessions[0].blocked.kind, 'approval')
})
