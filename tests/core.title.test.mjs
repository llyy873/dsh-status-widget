// @impl v1-full
// @fill 补测标题回退链 + 工作区映射（纯函数部分）
// @why  新增的 enrichTitles 逻辑需要测试，但它在 host.js 闭包里不好测
//       这里测它依赖的纯函数行为

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildSnapshot, truncateTitle } from '../lib/core/aggregate.js'
import { createRecord, beginRound, onStatus, onTurnEnd } from '../lib/core/status.js'

const NOW = 1_790_000_000_000

// ── 标题回退链的行为（模拟 host.js 的 fallbackTitle）──

/** 复刻 host.js 的 fallbackTitle 逻辑，验证其行为 */
function fallbackTitle(sessionId, cwd) {
  if (typeof cwd === 'string' && cwd) {
    const segs = cwd.split(/[\\/]/).filter(Boolean)
    const last = segs[segs.length - 1]
    const isDrive = /^[A-Za-z]:$/.test(last ?? '')
    const isTooShort = !last || last.length < 2 || last === '.' || last === '..'
    if (!isDrive && !isTooShort) return last
  }
  return `会话 ${String(sessionId).slice(-8)}`
}

test('TITLE-1 cwd 有值 → 用最后一段', () => {
  assert.equal(fallbackTitle('session-abc12345', 'C:\\Users\\llyy\\Downloads\\插件制作'), '插件制作')
  assert.equal(fallbackTitle('session-abc12345', '/home/user/myproject'), 'myproject')
})

test('TITLE-2 cwd 为空 → 用会话 id 后 8 位', () => {
  assert.equal(fallbackTitle('session-abc12345', null), '会话 abc12345')
  assert.equal(fallbackTitle('session-abc12345', ''), '会话 abc12345')
  assert.equal(fallbackTitle('session-abc12345', undefined), '会话 abc12345')
})

test('TITLE-3 cwd 是根路径 → 回退到 id', () => {
  // 根路径 split 后过滤空段是空数组，pop() 得 undefined
  assert.equal(fallbackTitle('session-abc12345', 'C:\\'), '会话 abc12345')
  assert.equal(fallbackTitle('session-abc12345', '/'), '会话 abc12345')
})

test('TITLE-4 中文路径正确取最后一段', () => {
  assert.equal(fallbackTitle('s1', 'C:\\Users\\llyy\\Desktop\\cs饰品'), 'cs饰品')
})

// ── 工作区映射 → 快照分组 ──

test('WS-1 workspace 有值 → 快照里正确', () => {
  const rec = beginRound(createRecord('s1'), NOW - 5000)
  rec.title = '测试'
  const wsMap = new Map([['s1', { id: 'w1', name: '插件制作' }]])
  const snap = buildSnapshot({ records: [rec], now: NOW, workspaces: wsMap })

  assert.equal(snap.sessions[0].workspace.id, 'w1')
  assert.equal(snap.sessions[0].workspace.name, '插件制作')
  assert.equal(snap.groups.length, 1)
  assert.equal(snap.groups[0].name, '插件制作')
})

test('WS-2 workspace 为 null → 归「其它」', () => {
  const rec = beginRound(createRecord('s1'), NOW - 5000)
  rec.title = '测试'
  const snap = buildSnapshot({ records: [rec], now: NOW, workspaces: new Map() })

  assert.equal(snap.sessions[0].workspace, null)
  assert.equal(snap.groups[0].name, '其它')
  assert.equal(snap.groups[0].id, null)
})

test('WS-3 两个工作区分开分组', () => {
  const r1 = beginRound(createRecord('s1'), NOW - 5000); r1.title = 'a'
  const r2 = beginRound(createRecord('s2'), NOW - 4000); r2.title = 'b'
  const wsMap = new Map([
    ['s1', { id: 'w1', name: '项目A' }],
    ['s2', { id: 'w2', name: '项目B' }],
  ])
  const snap = buildSnapshot({ records: [r1, r2], now: NOW, workspaces: wsMap })

  assert.equal(snap.groups.length, 2)
  const names = snap.groups.map(g => g.name).sort()
  assert.deepEqual(names, ['项目A', '项目B'])
})

// ── 标题截断与回退的组合 ──

test('TITLE-5 长 cwd 名称也会被截断', () => {
  const longName = 'a'.repeat(40)
  const title = fallbackTitle('s1', `C:\\work\\${longName}`)
  assert.equal(title, longName, 'fallbackTitle 不截断（截断在 aggregate 里做）')

  // aggregate 层才截断
  const rec = beginRound(createRecord('s1'), NOW - 5000)
  rec.title = title
  const snap = buildSnapshot({ records: [rec], now: NOW, settings: { expanded: { titleChars: 24 } } })
  assert.equal(snap.sessions[0].title.length, 25, '24 字符 + 省略号')
  assert.ok(snap.sessions[0].title.endsWith('…'))
})

test('TITLE-6 truncateTitle 边界', () => {
  assert.equal(truncateTitle('abc', 24), 'abc')
  assert.equal(truncateTitle('a'.repeat(24), 24), 'a'.repeat(24), '刚好 24 不截断')
  assert.equal(truncateTitle('a'.repeat(25), 24), `${'a'.repeat(24)}…`, '25 才截断')
})
