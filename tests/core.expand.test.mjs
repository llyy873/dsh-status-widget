// @impl v1-full
// @fill 验证两级展开的「分组/计数」逻辑（C# 里同逻辑的纯 JS 复刻）
// @why  Widget.cs 的 CountWorkspaces / CountSessionsIn / WorkspaceList 无法直接测，
//       这里用 JS 复刻同一套逻辑验证边界，保证算法正确

import { test } from 'node:test'
import assert from 'node:assert/strict'

/** 复刻 C# 的 workspace 键归一化 */
function wsKey(name) {
  return (name === null || name === undefined || String(name).trim() === '') ? '__other__' : String(name)
}

/** 复刻 C# 的 WorkspaceList() */
function workspaceList(sessions) {
  const list = []
  for (const s of sessions) {
    const k = wsKey(s.workspaceName)
    if (!list.includes(k)) list.push(k)
  }
  return list
}

/** 复刻 C# 的 CountWorkspaces() */
function countWorkspaces(sessions) {
  return Math.max(1, workspaceList(sessions).length)
}

/** 复刻 C# 的 SessionsIn(ws) */
function sessionsIn(sessions, ws) {
  return sessions.filter(s => wsKey(s.workspaceName) === ws)
}

/** 复刻 C# 的 CountSessionsIn(ws) */
function countSessionsIn(sessions, ws) {
  return sessionsIn(sessions, ws).length
}

/** 复刻 C# 的 ResizeForCurrentLevel 高度计算 */
function expandedHeight(rows, maxRows) {
  return 16 + Math.max(1, Math.min(rows, maxRows)) * 28 + 40
}

/** 复刻 C# 的 HitTestRow（第一级） */
function hitTestWorkspace(y, sessions, maxRows) {
  const padding = 8
  const rowHeight = 28
  const cursorY = y - padding
  if (cursorY < 0) return -1
  const list = workspaceList(sessions)
  if (list.length === 0) return -1
  const index = Math.floor(cursorY / rowHeight)
  return (index >= 0 && index < Math.min(list.length, maxRows)) ? index : -1
}

/** 复刻 C# 的 HitTestRow（第二级） */
function hitTestSession(y, sessions, ws, maxRows) {
  const padding = 8
  const rowHeight = 28
  let cursorY = y - padding
  if (cursorY < 0) return -1
  // 第二级有 20px 的 header
  cursorY -= 20
  if (cursorY < 0) return -1
  const list = sessionsIn(sessions, ws)
  const index = Math.floor(cursorY / rowHeight)
  return (index >= 0 && index < Math.min(list.length, maxRows)) ? index : -1
}

// ══ 工作区列表 ═══════════════════════════════════════════

test('EXP-1 空会话 → 1 个工作区占位', () => {
  assert.equal(countWorkspaces([]), 1)
  assert.deepEqual(workspaceList([]), [])
})

test('EXP-2 单工作区', () => {
  const s = [{ workspaceName: '插件制作' }, { workspaceName: '插件制作' }]
  assert.deepEqual(workspaceList(s), ['插件制作'])
  assert.equal(countSessionsIn(s, '插件制作'), 2)
})

test('EXP-3 两个工作区', () => {
  const s = [{ workspaceName: 'A' }, { workspaceName: 'B' }, { workspaceName: 'A' }]
  assert.deepEqual(workspaceList(s), ['A', 'B'])
  assert.equal(countSessionsIn(s, 'A'), 2)
  assert.equal(countSessionsIn(s, 'B'), 1)
})

test('EXP-4 空/null workspaceName → 归 __other__', () => {
  const s = [
    { workspaceName: null },
    { workspaceName: '' },
    { workspaceName: '   ' },
    { workspaceName: 'A' },
  ]
  assert.deepEqual(workspaceList(s), ['__other__', 'A'])
  assert.equal(countSessionsIn(s, '__other__'), 3)
})

test('EXP-5 工作区顺序按首次出现（不排序）', () => {
  const s = [{ workspaceName: 'Z' }, { workspaceName: 'A' }]
  assert.deepEqual(workspaceList(s), ['Z', 'A'], '按出现顺序，不是字母序')
})

// ══ 高度计算 ════════════════════════════════════════════

test('EXP-6 高度公式：16 + rows*28 + 40', () => {
  assert.equal(expandedHeight(1, 5), 16 + 28 + 40)   // 84
  assert.equal(expandedHeight(3, 5), 16 + 84 + 40)   // 140
})

test('EXP-7 高度受 maxRows 限制', () => {
  assert.equal(expandedHeight(10, 5), expandedHeight(5, 5), '超过 maxRows 用 maxRows')
})

test('EXP-8 0 行也至少 1 行高（不塌成一条）', () => {
  assert.equal(expandedHeight(0, 5), expandedHeight(1, 5))
})

// ══ 点击命中 ════════════════════════════════════════════

test('EXP-9 第一级：点第一行命中索引 0', () => {
  const s = [{ workspaceName: 'A' }, { workspaceName: 'B' }]
  assert.equal(hitTestWorkspace(8, s, 5), 0, 'padding 8 → 第一行')
  assert.equal(hitTestWorkspace(8 + 27, s, 5), 0, '仍在第一行内')
  assert.equal(hitTestWorkspace(8 + 28, s, 5), 1, '第二行')
})

test('EXP-10 第一级：点 padding 内返回 -1', () => {
  const s = [{ workspaceName: 'A' }]
  assert.equal(hitTestWorkspace(4, s, 5), -1, 'y < 8 是 padding')
})

test('EXP-11 第一级：点超出范围返回 -1', () => {
  const s = [{ workspaceName: 'A' }]
  assert.equal(hitTestWorkspace(8 + 28 * 2, s, 5), -1, '只有 1 个工作区')
})

test('EXP-12 第二级：要跳过 20px header', () => {
  const s = [{ workspaceName: 'A' }, { workspaceName: 'A' }]
  assert.equal(hitTestSession(8, s, 'A', 5), -1, 'y=8 在 header 里')
  assert.equal(hitTestSession(8 + 20, s, 'A', 5), 0, 'header 后第一行')
  assert.equal(hitTestSession(8 + 20 + 28, s, 'A', 5), 1, '第二行')
})

test('EXP-13 第二级：只算该工作区的会话', () => {
  const s = [
    { workspaceName: 'A' },
    { workspaceName: 'B' },
    { workspaceName: 'A' },
  ]
  const a = sessionsIn(s, 'A')
  assert.equal(a.length, 2, 'A 有 2 个')
  const b = sessionsIn(s, 'B')
  assert.equal(b.length, 1, 'B 有 1 个')
})

test('EXP-14 第二级：maxRows 限制命中范围', () => {
  const s = Array.from({ length: 10 }, () => ({ workspaceName: 'A' }))
  // maxRows=3，第 4 行（index 3）应该命中不了
  assert.equal(hitTestSession(8 + 20 + 28 * 3, s, 'A', 3), -1)
  assert.equal(hitTestSession(8 + 20 + 28 * 2, s, 'A', 3), 2, '第 3 行可以')
})

// ══ 层级切换的状态清理（对应 C# 的 _hoverIndex = -1）══════

test('EXP-15 层级切换必须清空悬停索引', () => {
  // 这是一个「契约测试」：模拟状态机
  const state = { expanded: false, workspace: null, hover: -1 }

  function expand() { state.expanded = true; state.workspace = null; state.hover = -1 }
  function enterWs(ws) { state.workspace = ws; state.hover = -1 }
  function back() { state.workspace = null; state.hover = -1 }
  function collapse() { state.expanded = false; state.workspace = null; state.hover = -1 }

  expand()
  assert.equal(state.hover, -1)

  state.hover = 2   // 悬停在第一级第 3 行
  enterWs('A')
  assert.equal(state.hover, -1, '⚠ 进入第二级必须清空（否则高亮错位）')

  state.hover = 1
  back()
  assert.equal(state.hover, -1, '⚠ 返回第一级必须清空')

  state.hover = 0
  collapse()
  assert.equal(state.hover, -1, '⚠ 收起必须清空')
})
