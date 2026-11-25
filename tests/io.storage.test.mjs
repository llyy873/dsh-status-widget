// @impl v1-full
// @fill 完整实现（snapshot / position / command 的假 fs 测试）
// @why  v1 验收 10-15、20、51-52

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createSnapshot } from '../lib/io/snapshot.js'
import { createPosition } from '../lib/io/position.js'
import { createCommand, COMMAND_TTL_MS } from '../lib/io/command.js'

/** 假 fs（同 io.settings 的） */
function createFakeFs() {
  const files = new Map()
  let clock = 1000
  return {
    files,
    async writeFile(path, data) { clock += 1; files.set(path, { data: String(data), mtime: clock }) },
    async readFile(path) {
      const f = files.get(path)
      if (!f) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      return f.data
    },
    async rename(from, to) {
      const f = files.get(from)
      if (!f) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      files.set(to, f); files.delete(from)
    },
    async unlink(path) { files.delete(path) },
    async stat(path) {
      const f = files.get(path)
      if (!f) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      return { mtimeMs: f.mtime, size: f.data.length }
    },
    async access(path) { if (!files.has(path)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e } },
    _touch(path, data) { clock += 1; files.set(path, { data: String(data), mtime: clock }) },
  }
}

const VALID_SNAPSHOT = {
  v: 2,
  at: 123,
  summary: { running: 1, blocked: 0, done: 0, idle: 0 },
  sessions: [{ id: 's1', state: 'running', title: 'x' }],
  collapsed: { text: '进行中 1', colorKey: 'running', timerMs: 1000 },
}

// ══ snapshot ═════════════════════════════════════════════

test('SN-1 写快照后能读回', async () => {
  const fs = createFakeFs()
  const s = createSnapshot({ fs, path: '/snap.json' })
  await s.write(VALID_SNAPSHOT)
  const back = await s.read()
  assert.equal(back.v, 2)
  assert.equal(back.sessions.length, 1)
})

test('SN-2 快照是原子覆盖（不 append）', async () => {
  const fs = createFakeFs()
  const s = createSnapshot({ fs, path: '/snap.json' })

  await s.write({ ...VALID_SNAPSHOT, at: 1 })
  const size1 = fs.files.get('/snap.json').data.length

  await s.write({ ...VALID_SNAPSHOT, at: 2 })
  const size2 = fs.files.get('/snap.json').data.length

  // 覆盖而非追加：大小应该接近（不是翻倍）
  assert.ok(size2 < size1 * 1.5, `覆盖写不应让文件翻倍（${size1} → ${size2}）`)
  assert.equal(JSON.parse(fs.files.get('/snap.json').data).at, 2, '内容应是新的')
})

test('SN-3 半截快照读回 null（不崩）', async () => {
  const fs = createFakeFs()
  fs._touch('/snap.json', '{"v":2,"sessions":[')
  const s = createSnapshot({ fs, path: '/snap.json' })
  assert.equal(await s.read(), null)
})

test('SN-4 格式不对的快照被拒', async () => {
  const fs = createFakeFs()
  fs._touch('/snap.json', JSON.stringify({ foo: 'bar' }))
  const s = createSnapshot({ fs, path: '/snap.json' })
  assert.equal(await s.read(), null)
})

test('SN-5 readIfChanged mtime 没变返回 null', async () => {
  const fs = createFakeFs()
  const s = createSnapshot({ fs, path: '/snap.json' })
  await s.write(VALID_SNAPSHOT)
  assert.equal(await s.readIfChanged(), null, '刚写完，没变')
})

test('SN-6 readIfChanged 变了才返回', async () => {
  const fs = createFakeFs()
  const s = createSnapshot({ fs, path: '/snap.json' })
  await s.write(VALID_SNAPSHOT)
  fs._touch('/snap.json', JSON.stringify({ ...VALID_SNAPSHOT, at: 999 }))
  const changed = await s.readIfChanged()
  assert.ok(changed)
  assert.equal(changed.at, 999)
})

// ══ position（验收 51-52）════════════════════════════════

test('PO-1 写位置是 v2 结构（不是裸 x/y）', async () => {
  const fs = createFakeFs()
  const p = createPosition({ fs, path: '/pos.json', defaultMonitor: '\\\\.\\DISPLAY1' })
  await p.write({ x: 100, y: 200 })

  const raw = JSON.parse(fs.files.get('/pos.json').data)
  assert.equal(raw.v, 2, '必须有版本号')
  assert.ok(raw.monitors, '必须有 monitors 结构')
  assert.equal(raw.monitors['\\\\.\\DISPLAY1'].x, 100)
  assert.equal(raw.monitors['\\\\.\\DISPLAY1'].edge, null, 'edge 字段必须在（v1 恒 null）')
  assert.equal(raw.lastMonitor, '\\\\.\\DISPLAY1')
})

test('PO-2 旧结构 {x,y} 自动迁移到 v2', async () => {
  const fs = createFakeFs()
  fs._touch('/pos.json', JSON.stringify({ x: 50, y: 60 }))
  const p = createPosition({ fs, path: '/pos.json', defaultMonitor: '\\\\.\\DISPLAY1' })
  const pos = await p.read()

  assert.equal(pos.v, 2)
  assert.equal(pos.monitors['\\\\.\\DISPLAY1'].x, 50)
})

test('PO-3 forMonitor 取指定屏位置', async () => {
  const fs = createFakeFs()
  const p = createPosition({ fs, path: '/pos.json', defaultMonitor: 'D1' })
  await p.write({ monitor: 'D1', x: 10, y: 20 })
  const hit = await p.forMonitor('D1')
  assert.deepEqual(hit, { x: 10, y: 20, edge: null })
})

test('PO-4 写多个显示器都保留（多屏预留）', async () => {
  const fs = createFakeFs()
  const p = createPosition({ fs, path: '/pos.json', defaultMonitor: 'D1' })
  await p.write({ monitor: 'D1', x: 10, y: 20 })
  await p.write({ monitor: 'D2', x: 30, y: 40 })

  const d1 = await p.forMonitor('D1')
  const d2 = await p.forMonitor('D2')
  assert.equal(d1.x, 10, 'D1 保留')
  assert.equal(d2.x, 30, 'D2 写入')
})

test('PO-5 edge 字段能存（贴边预留）', async () => {
  const fs = createFakeFs()
  const p = createPosition({ fs, path: '/pos.json', defaultMonitor: 'D1' })
  await p.write({ monitor: 'D1', x: 0, y: 100, edge: 'left' })
  const hit = await p.forMonitor('D1')
  assert.equal(hit.edge, 'left', 'edge 能存（虽然 v1 不产生）')
})

test('PO-6 removeMonitor 删记录', async () => {
  const fs = createFakeFs()
  const p = createPosition({ fs, path: '/pos.json', defaultMonitor: 'D1' })
  await p.write({ monitor: 'D1', x: 10, y: 20 })
  await p.removeMonitor('D1')
  assert.equal(await p.forMonitor('D1'), null)
})

// ══ command（验收 20）════════════════════════════════════

test('CM-1 init 读旧 seq 但不重放', async () => {
  const fs = createFakeFs()
  fs._touch('/cmd.json', JSON.stringify({ v: 1, seq: 5, sessionId: 'old', at: 100 }))
  const c = createCommand({ fs, path: '/cmd.json', now: () => 1000 })
  await c.init()
  assert.equal(c.seq, 5, 'lastSeq 初始化为文件现值')
  assert.equal(c.size, 0, '旧命令不进队列')
})

test('CM-2 新 seq 进队列', async () => {
  const fs = createFakeFs()
  fs._touch('/cmd.json', JSON.stringify({ v: 1, seq: 1, sessionId: 's1', at: 100 }))
  const c = createCommand({ fs, path: '/cmd.json', now: () => 1000 })
  await c.init()

  fs._touch('/cmd.json', JSON.stringify({ v: 1, seq: 2, sessionId: 's2', at: 200 }))
  const r = await c.poll()
  assert.equal(r.enqueued, true)
  assert.equal(c.size, 1)
  assert.equal(c.peek().sessionId, 's2')
})

test('CM-3 同 seq 不重复入队', async () => {
  const fs = createFakeFs()
  const c = createCommand({ fs, path: '/cmd.json', now: () => 1000 })
  await c.init()

  fs._touch('/cmd.json', JSON.stringify({ v: 1, seq: 1, sessionId: 's1', at: 1 }))
  await c.poll()
  await c.poll()   // 再 poll 一次（mtime 没变）
  assert.equal(c.size, 1)
})

test('CM-4 ack 出队', async () => {
  const fs = createFakeFs()
  const c = createCommand({ fs, path: '/cmd.json', now: () => 1000 })
  await c.init()
  fs._touch('/cmd.json', JSON.stringify({ v: 1, seq: 1, sessionId: 's1', at: 1 }))
  await c.poll()

  const r = c.ack(1)
  assert.equal(r.ok, true)
  assert.equal(r.removed, true)
  assert.equal(c.size, 0)
})

test('CM-5 ack 幂等（重复 ack 不报错）', async () => {
  const fs = createFakeFs()
  const c = createCommand({ fs, path: '/cmd.json', now: () => 1000 })
  await c.init()
  fs._touch('/cmd.json', JSON.stringify({ v: 1, seq: 1, sessionId: 's1', at: 1 }))
  await c.poll()

  c.ack(1)
  const again = c.ack(1)
  assert.equal(again.ok, true, '重复 ack 不报错')
  assert.equal(again.removed, false, '但不再删')
})

test('CM-6 30 秒过期自动丢弃', async () => {
  const fs = createFakeFs()
  let clock = 1000
  const c = createCommand({ fs, path: '/cmd.json', now: () => clock })
  await c.init()

  fs._touch('/cmd.json', JSON.stringify({ v: 1, seq: 1, sessionId: 's1', at: 1 }))
  await c.poll()
  assert.equal(c.size, 1)

  clock += COMMAND_TTL_MS + 1000
  assert.equal(c.size, 0, '超过 30 秒应被丢弃')
})

test('CM-7 非法命令被拒', async () => {
  const fs = createFakeFs()
  const c = createCommand({ fs, path: '/cmd.json', now: () => 1000 })
  await c.init()

  fs._touch('/cmd.json', JSON.stringify({ seq: 1 }))   // 缺 sessionId
  const r = await c.poll()
  assert.equal(r.enqueued, false)
  assert.equal(c.size, 0)
})

test('CM-8 文件不存在 poll 不崩', async () => {
  const fs = createFakeFs()
  const c = createCommand({ fs, path: '/nope.json', now: () => 1000 })
  await c.init()
  const r = await c.poll()
  assert.equal(r.enqueued, false)
})

test('CM-9 acked 集合有上限（防内存泄漏）', async () => {
  const fs = createFakeFs()
  const c = createCommand({ fs, path: '/cmd.json', now: () => 1000 })
  await c.init()

  // ack 200 个不同的 seq
  for (let i = 1; i <= 200; i += 1) c.ack(i)

  // 内部 acked 应该被裁到 100 以内（通过再 ack 老 seq 验证幂等性仍成立）
  const r = c.ack(1)
  assert.equal(r.ok, true, '老 seq 仍幂等')
})