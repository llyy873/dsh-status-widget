// @impl v1-full
// @fill 完整实现（空壳接口契约测试）
// @why  v1 验收 66/80：空壳必须接口完整、validate 已实现、save/remove 抛 NotImplemented

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createLeakLog } from '../lib/io/leaklog.js'
import { createAudio, AUDIO_EXTS, MAX_AUDIO_BYTES } from '../lib/io/audio.js'

/** 假 fs */
function createFakeFs() {
  const files = new Map()
  let clock = 1000
  return {
    files,
    async writeFile(path, data) { clock += 1; files.set(path, { data: String(data), mtime: clock }) },
    async appendFile(path, data) {
      clock += 1
      const prev = files.get(path)?.data ?? ''
      files.set(path, { data: prev + String(data), mtime: clock })
    },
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
  }
}

// ══ leaklog（空壳：只 append 不滚动）══════════════════════

test('LK-1 append 写一行 JSON Lines', async () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/leak.log', now: () => 12345 })
  await log.append({ private: 25.3, handles: 300 })

  const content = fs.files.get('/leak.log').data
  const line = JSON.parse(content.trim())
  assert.equal(line.private, 25.3)
  assert.equal(line.handles, 300)
  assert.equal(line.at, 12345, '应自动加时间戳')
})

test('LK-2 append 多次是追加不是覆盖', async () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/leak.log', now: () => 1 })
  await log.append({ n: 1 })
  await log.append({ n: 2 })

  const lines = fs.files.get('/leak.log').data.trim().split('\n')
  assert.equal(lines.length, 2)
})

test('LK-3 size 返回文件大小', async () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/leak.log' })
  await log.append({ x: 1 })
  assert.ok(await log.size() > 0)
})

test('LK-4 size 文件不存在返回 0（不崩）', async () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/nope.log' })
  assert.equal(await log.size(), 0)
})

test('LK-5 rotate 把 leak.log 滚到 .1（v1-full）', async () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/leak.log', keep: 2 })
  await log.append({ kind: 'a' })
  assert.ok(fs.files.has('/leak.log'), '先有主文件')

  const ok = await log.rotate()
  assert.equal(ok, true)
  assert.ok(!fs.files.has('/leak.log'), '主文件被移走')
  assert.ok(fs.files.has('/leak.log.1'), '滚到 .1')
})

test('LK-5b rotate 最多保留 keep 份（旧的被删）', async () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/leak.log', keep: 2 })
  // 造出 .1 和 .2
  fs.files.set('/leak.log', { data: 'cur', mtime: 1 })
  fs.files.set('/leak.log.1', { data: 'old1', mtime: 2 })
  fs.files.set('/leak.log.2', { data: 'old2', mtime: 3 })

  await log.rotate()
  // keep=2：.2 被删，.1 → .2，主 → .1
  assert.ok(!fs.files.has('/leak.log'), '主文件被移走')
  assert.ok(fs.files.has('/leak.log.1'), '滚动后 .1 存在')
  assert.ok(fs.files.has('/leak.log.2'), '.2 存在（旧的 .1 挪过来）')
  assert.equal(fs.files.get('/leak.log.1').data, 'cur', '.1 是刚才的主文件内容')
})

test('LK-5c appendWithRotate 超限才滚动', async () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/leak.log', maxBytes: 50, keep: 2 })
  // 没超限：直接追加，不滚
  await log.appendWithRotate({ kind: 'small' })
  assert.ok(fs.files.has('/leak.log'))
  assert.ok(!fs.files.has('/leak.log.1'), '没超限不该滚动')

  // 撑到超限
  fs.files.set('/leak.log', { data: 'x'.repeat(60), mtime: 99 })
  await log.appendWithRotate({ kind: 'big' })
  assert.ok(fs.files.has('/leak.log.1'), '超限后应滚动')
})

test('LK-6 config 暴露 maxBytes / keep', () => {
  const fs = createFakeFs()
  const log = createLeakLog({ fs, path: '/x', maxBytes: 100, keep: 3 })
  assert.equal(log.config.maxBytes, 100)
  assert.equal(log.config.keep, 3)
})

test('LK-7 写失败不抛（日志不能影响主流程）', async () => {
  const fs = createFakeFs()
  fs.appendFile = async () => { throw new Error('disk full') }
  fs.writeFile = async () => { throw new Error('disk full') }
  const log = createLeakLog({ fs, path: '/x' })
  await assert.doesNotReject(() => log.append({ x: 1 }))
})

// ══ audio（validate 完整，save/remove 抛 NotImplemented）══

test('AU-1 validate 只接受 wav（本机无 mp3 解码器）', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  for (const ext of AUDIO_EXTS) {
    const r = a.validate({ filename: `x.${ext}`, bytes: 1000 })
    assert.equal(r.ok, true, `${ext} 应该接受`)
  }
})

test('AU-2 validate 大小写不敏感', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  assert.equal(a.validate({ filename: 'X.WAV', bytes: 1000 }).ok, true)
})

test('AU-3 validate 拒绝不支持的扩展名', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  const r = a.validate({ filename: 'x.txt', bytes: 1000 })
  assert.equal(r.ok, false)
  assert.equal(r.code, 400)
})

test('AU-4 validate 拒绝超过 2MB', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  const r = a.validate({ filename: 'x.wav', bytes: MAX_AUDIO_BYTES + 1 })
  assert.equal(r.ok, false)
  assert.equal(r.code, 413)
})

test('AU-5 validate 接受刚好 2MB', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  assert.equal(a.validate({ filename: 'x.wav', bytes: MAX_AUDIO_BYTES }).ok, true)
})

test('AU-6 validate 拒绝无效大小', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  assert.equal(a.validate({ filename: 'x.wav', bytes: 0 }).ok, false)
  assert.equal(a.validate({ filename: 'x.wav', bytes: -1 }).ok, false)
  assert.equal(a.validate({ filename: 'x.wav', bytes: NaN }).ok, false)
})

test('AU-7 validate 拒绝无扩展名', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  assert.equal(a.validate({ filename: 'noext', bytes: 1000 }).ok, false)
})

test('AU-8 save 落盘 + 返回文件名（v1-full）', async () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  const saved = await a.save('done', 'x.wav', Buffer.from('abc'))
  assert.equal(saved.filename, 'done.wav')
  assert.equal(saved.ext, 'wav')
  // 正式文件存在，临时文件已清
  assert.ok(fs.files.has('/sounds/done.wav'), '正式文件应存在')
  assert.ok(!fs.files.has('/sounds/done.wav.tmp'), '临时文件应被 rename 掉')
})

test('AU-8b save 同 slot 覆盖（同名文件替换，不留 .tmp）', async () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  await a.save('done', 'a.wav', Buffer.from('1'))
  assert.ok(fs.files.has('/sounds/done.wav'), '第一次保存应存在')
  await a.save('done', 'b.wav', Buffer.from('2'))
  assert.ok(fs.files.has('/sounds/done.wav'), '覆盖后文件应存在')
  assert.equal(fs.files.get('/sounds/done.wav').data, '2', '内容应被新文件覆盖')
  assert.ok(!fs.files.has('/sounds/done.wav.tmp'), '不应残留 .tmp')
})

test('AU-8c save 拒绝非法扩展名/超大文件', async () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  await assert.rejects(() => a.save('done', 'x.txt', Buffer.from('x')), /不支持的扩展名/)
  await assert.rejects(
    () => a.save('done', 'big.wav', Buffer.alloc(MAX_AUDIO_BYTES + 1)),
    /文件太大/,
  )
  await assert.rejects(() => a.save('bad-slot', 'x.wav', Buffer.from('x')), /未知的 slot/)
})

test('AU-9 remove 删除文件（v1-full）', async () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  await a.save('done', 'x.wav', Buffer.from('abc'))
  const r = await a.remove('done')
  assert.deepEqual(r.removed, ['done.wav'])
  assert.equal(await a.current('done'), null)
  // 重复删不报错
  const r2 = await a.remove('done')
  assert.deepEqual(r2.removed, [])
})

test('AU-10 current 返回当前文件名（v1-full）', async () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/sounds' })
  assert.equal(await a.current('done'), null, '没文件时 null')
  await a.save('done', 'x.wav', Buffer.from('abc'))
  assert.equal(await a.current('done'), 'done.wav')
})

test('AU-11 config 暴露配置', () => {
  const fs = createFakeFs()
  const a = createAudio({ fs, dir: '/my/sounds' })
  assert.equal(a.config.dir, '/my/sounds')
  assert.deepEqual(a.config.exts, AUDIO_EXTS)
})
