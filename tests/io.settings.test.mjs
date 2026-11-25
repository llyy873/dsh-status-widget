// @impl v1-full
// @fill 完整实现（假 fs 测原子写 / patch 不丢更新 / mtime）
// @why  v1 验收 14/15/36/64：原子写、不丢更新、mtime、不含废弃字段

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  atomicWrite,
  atomicWriteJson,
  readJsonSafe,
  exists,
  mtimeOf,
} from '../lib/io/atomic.js'
import { createSettings } from '../lib/io/settings.js'

/**
 * 造一个假 fs（内存文件系统）。
 * 支持 writeFile / readFile / rename / unlink / stat / access。
 */
function createFakeFs() {
  const files = new Map()   // path → { data, mtime }
  let clock = 1000

  return {
    files,   // 测试直接看
    async writeFile(path, data) {
      clock += 1
      files.set(path, { data: String(data), mtime: clock })
    },
    async readFile(path) {
      const f = files.get(path)
      if (!f) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      return f.data
    },
    async rename(from, to) {
      const f = files.get(from)
      if (!f) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      files.set(to, f)
      files.delete(from)
    },
    async unlink(path) {
      files.delete(path)
    },
    async stat(path) {
      const f = files.get(path)
      if (!f) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
      return { mtimeMs: f.mtime, size: f.data.length }
    },
    async access(path) {
      if (!files.has(path)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e }
    },
    /** 测试用：手动改文件（模拟外部写入） */
    _touch(path, data) {
      clock += 1
      files.set(path, { data: String(data), mtime: clock })
    },
  }
}

// ══ atomic ═══════════════════════════════════════════════

test('IO-1 原子写：写 .tmp 再 rename', async () => {
  const fs = createFakeFs()
  await atomicWrite({ fs, path: '/a.json', data: '{"x":1}' })

  assert.equal(fs.files.get('/a.json').data, '{"x":1}')
  assert.equal(fs.files.has('/a.json.tmp'), false, '.tmp 应该被 rename 掉')
})

test('IO-2 原子写失败时清理 .tmp', async () => {
  const fs = createFakeFs()
  const origRename = fs.rename
  fs.rename = async () => { throw new Error('rename failed') }

  await assert.rejects(() => atomicWrite({ fs, path: '/a.json', data: 'x' }))
  assert.equal(fs.files.has('/a.json.tmp'), false, '失败要清理 .tmp')
  fs.rename = origRename
})

test('IO-3 原子写 JSON', async () => {
  const fs = createFakeFs()
  await atomicWriteJson({ fs, path: '/a.json', value: { v: 2, x: [1, 2] } })
  const parsed = JSON.parse(fs.files.get('/a.json').data)
  assert.equal(parsed.v, 2)
  assert.deepEqual(parsed.x, [1, 2])
})

test('IO-4 readJsonSafe 半截文件返回 null（不崩）', async () => {
  const fs = createFakeFs()
  fs._touch('/bad.json', '{"v":2,"x":')   // 半截
  assert.equal(await readJsonSafe({ fs, path: '/bad.json' }), null)
})

test('IO-5 readJsonSafe 不存在返回 null', async () => {
  const fs = createFakeFs()
  assert.equal(await readJsonSafe({ fs, path: '/nope.json' }), null)
})

test('IO-6 exists / mtimeOf', async () => {
  const fs = createFakeFs()
  assert.equal(await exists({ fs, path: '/a' }), false)
  fs._touch('/a', 'x')
  assert.equal(await exists({ fs, path: '/a' }), true)
  assert.equal(typeof await mtimeOf({ fs, path: '/a' }), 'number')
  assert.equal(await mtimeOf({ fs, path: '/nope' }), null)
})

// ══ settings：不存在写默认 ════════════════════════════════

test('IO-7 文件不存在 → 写默认值', async () => {
  const fs = createFakeFs()
  const s = createSettings({ fs, path: '/settings.json' })
  const value = await s.load()

  assert.equal(value.v, 2)
  assert.equal(value.pollMs, 500)
  assert.ok(fs.files.has('/settings.json'), '应该写盘了')
})

test('IO-8 损坏文件 → 沿用默认（不崩）', async () => {
  const fs = createFakeFs()
  fs._touch('/settings.json', 'not json at all')
  const s = createSettings({ fs, path: '/settings.json' })
  const value = await s.load()
  assert.equal(value.v, 2, '解析失败应该回默认')
})

test('IO-9 越界值被夹取', async () => {
  const fs = createFakeFs()
  fs._touch('/settings.json', JSON.stringify({ collapsed: { height: 999 } }))
  const s = createSettings({ fs, path: '/settings.json' })
  const value = await s.load()
  assert.equal(value.collapsed.height, 48, '应该夹到上限')
})

// ══ settings：patch 不丢更新（验收 64，关键）══════════════

test('IO-10 patch 只改一个字段，其他字段不丢', async () => {
  const fs = createFakeFs()
  fs._touch('/settings.json', JSON.stringify({
    v: 2,
    collapsed: { height: 32 },
    appearance: { cornerRadius: 16 },
  }))
  const s = createSettings({ fs, path: '/settings.json' })
  await s.load()

  // 只改 height
  await s.patch({ collapsed: { height: 40 } })

  const after = JSON.parse(fs.files.get('/settings.json').data)
  assert.equal(after.collapsed.height, 40, '改的字段生效')
  assert.equal(after.appearance.cornerRadius, 16, '⚠ 没改的字段不能丢')
})

test('IO-11 两个入口改不同字段都保留（并发场景）', async () => {
  const fs = createFakeFs()
  fs._touch('/settings.json', JSON.stringify({
    v: 2,
    collapsed: { height: 32 },
    appearance: { cornerRadius: 16 },
  }))
  const s = createSettings({ fs, path: '/settings.json' })
  await s.load()

  // 模拟设置页改 height，面板改 cornerRadius
  await s.patch({ collapsed: { height: 44 } })
  await s.patch({ appearance: { cornerRadius: 20 } })

  const after = JSON.parse(fs.files.get('/settings.json').data)
  assert.equal(after.collapsed.height, 44, 'height 保留')
  assert.equal(after.appearance.cornerRadius, 20, 'cornerRadius 保留')
})

test('IO-12 连续 10 次交替改不同字段，全部保留', async () => {
  const fs = createFakeFs()
  fs._touch('/settings.json', JSON.stringify({ v: 2, pollMs: 500 }))
  const s = createSettings({ fs, path: '/settings.json' })
  await s.load()

  for (let i = 0; i < 10; i += 1) {
    if (i % 2 === 0) await s.patch({ collapsed: { height: 30 + i } })
    else await s.patch({ fontSize: 12 + (i % 5) })
  }

  const after = JSON.parse(fs.files.get('/settings.json').data)
  assert.equal(after.pollMs, 500, '原始字段保留')
  assert.ok(after.collapsed?.height >= 30, 'collapsed 保留')
  assert.ok(after.fontSize >= 12, 'fontSize 保留')
})

// ══ settings：mtime 检查（性能机制 1，验收 36）══════════════

test('IO-13 readIfChanged 首次读返回内容', async () => {
  const fs = createFakeFs()
  const s = createSettings({ fs, path: '/settings.json' })
  await s.load()
  const changed = await s.readIfChanged()
  assert.equal(changed, null, 'load 刚读过，mtime 没变 → null')
})

test('IO-14 readIfChanged 文件变了才返回内容', async () => {
  const fs = createFakeFs()
  const s = createSettings({ fs, path: '/settings.json' })
  await s.load()

  // 外部改文件
  fs._touch('/settings.json', JSON.stringify({ v: 2, pollMs: 800 }))

  const changed = await s.readIfChanged()
  assert.ok(changed, 'mtime 变了应该返回内容')
  assert.equal(changed.pollMs, 800)
})

test('IO-15 挂机不动 → readIfChanged 一直返回 null（0 次内容读取）', async () => {
  const fs = createFakeFs()
  const s = createSettings({ fs, path: '/settings.json' })
  await s.load()

  for (let i = 0; i < 10; i += 1) {
    assert.equal(await s.readIfChanged(), null, `第 ${i} 次不该读内容`)
  }
})

// ══ settings：v1→v2 迁移 ═════════════════════════════════

test('IO-16 旧配置 appearance.theme 迁到顶层', async () => {
  const fs = createFakeFs()
  fs._touch('/settings.json', JSON.stringify({
    v: 1,
    appearance: { theme: 'macos', cornerRadius: 16 },
  }))
  const s = createSettings({ fs, path: '/settings.json' })
  const value = await s.load()

  assert.equal(value.theme, 'macos', 'theme 应迁到顶层')
  assert.equal('theme' in value.appearance, false, 'appearance 里不该有 theme')
})

test('IO-17 preview 不写盘', async () => {
  const fs = createFakeFs()
  const s = createSettings({ fs, path: '/settings.json' })
  await s.load()
  const before = fs.files.get('/settings.json').data

  const preview = s.preview({ collapsed: { height: 999 } })
  assert.equal(preview.value.collapsed.height, 48, '预览会夹取')

  assert.equal(fs.files.get('/settings.json').data, before, 'preview 不能写盘')
})
