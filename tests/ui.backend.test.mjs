// @impl v1-full
// @fill 完整实现（假后端测启动/重启/退出码）
// @why  v1 验收 64/65/67/87：契约、不 import 具体后端、退出码、preflight 被调用

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  preflight,
  pickBackend,
  pickBackdrop,
  pickDpiApi,
} from '../lib/ui/preflight.js'
import {
  validateBackend,
  interpretExitCode,
  CONTRACT_MEMBERS,
} from '../lib/ui/backend.js'
import {
  createSupervisor,
  RESTART_WINDOW_MS,
  MAX_RESTARTS,
} from '../lib/ui/supervisor.js'
import { compile } from '../lib/ui/compiler.js'
import { createBackendExe } from '../lib/ui/backend-exe.js'
import { createBackendPs1 } from '../lib/ui/backend-ps1.js'

// ══ preflight（兼容性统一探测）═══════════════════════════

test('PF-1 探测结果结构完整（6 大项）', () => {
  const caps = preflight({ env: {} })
  assert.ok(caps.csc)
  assert.ok(caps.powershell)
  assert.ok(caps.mediaPlayer)
  assert.ok(caps.dwm)
  assert.ok(caps.dpi)
  assert.ok(caps.os)
})

test('PF-2 Win11 build 26200 → dwm 全部可用', () => {
  const caps = preflight({ env: { osBuild: 26200 } })
  assert.equal(caps.dwm.acrylic, true)
  assert.equal(caps.dwm.mica, true)
  assert.equal(caps.dwm.corner, true)
  assert.equal(caps.os.isWin11, true)
})

test('PF-3 Win10 build 19045 → dwm 全部不可用', () => {
  const caps = preflight({ env: { osBuild: 19045 } })
  assert.equal(caps.dwm.acrylic, false)
  assert.equal(caps.os.isWin11, false)
})

test('PF-4 csc 不可用会 warn', () => {
  const warns = []
  preflight({ env: { cscExists: false }, logger: { warn: m => warns.push(m) } })
  assert.ok(warns.some(w => w.includes('csc')))
})

test('PF-5 pickBackend 优先 exe', () => {
  assert.equal(pickBackend({ csc: { available: true }, powershell: { available: true } }).backend, 'exe')
})

test('PF-6 pickBackend csc 不可用回退 ps1', () => {
  assert.equal(pickBackend({ csc: { available: false }, powershell: { available: true } }).backend, 'ps1')
})

test('PF-7 pickBackend 都不可用 → null', () => {
  assert.equal(pickBackend({ csc: { available: false }, powershell: { available: false } }).backend, null)
})

test('PF-8 pickBackdrop 四级降级', () => {
  assert.equal(pickBackdrop({ dwm: { acrylic: true } }).backdrop, 'acrylic')
  assert.equal(pickBackdrop({ dwm: { acrylic: false, mica: true } }).backdrop, 'mica')
  assert.equal(pickBackdrop({ dwm: { acrylic: false, mica: false } }).backdrop, 'semi')
  assert.equal(pickBackdrop({ dwm: {} }, 'solid').backdrop, 'solid')
})

test('PF-9 pickDpiApi 两级降级', () => {
  assert.equal(pickDpiApi({ dpi: { contextApi: true } }).api, 'context')
  assert.equal(pickDpiApi({ dpi: { contextApi: false, shcoreApi: true } }).api, 'shcore')
  assert.equal(pickDpiApi({ dpi: {} }).api, 'none')
})

// ══ backend 契约（验收 64）═══════════════════════════════

test('BK-1 契约 5 成员', () => {
  assert.deepEqual(CONTRACT_MEMBERS, ['id', 'probe', 'prepare', 'startupTimeoutMs', 'interpretExit'])
})

test('BK-2 validateBackend 通过合法对象', () => {
  const r = validateBackend(createBackendExe({}))
  assert.equal(r.ok, true)
})

test('BK-3 validateBackend 拒绝缺成员的', () => {
  assert.equal(validateBackend({}).ok, false)
  assert.equal(validateBackend(null).ok, false)
  assert.equal(validateBackend({ id: 'x' }).ok, false)
})

test('BK-4 退出码 7 = 用户关闭，不重启', () => {
  const v = interpretExitCode(7)
  assert.equal(v.kind, 'user-closed')
  assert.equal(v.restart, false)
})

test('BK-5 退出码 8 = 内存自杀，不重启（v1 不产生但认）', () => {
  const v = interpretExitCode(8)
  assert.equal(v.kind, 'leak')
  assert.equal(v.restart, false, '内存自杀不能重启掩盖问题')
})

test('BK-6 退出码 0 = 正常，不重启', () => {
  assert.equal(interpretExitCode(0).restart, false)
})

test('BK-7 其它退出码 = 崩溃，重启', () => {
  const v = interpretExitCode(1)
  assert.equal(v.kind, 'crash')
  assert.equal(v.restart, true)
})

// ══ supervisor（验收 65：只调契约）══════════════════════

/** 造假后端 */
function fakeBackend({ id = 'fake', probeResult = true, prepareResult = { command: 'x', args: [] } } = {}) {
  return {
    id,
    probe: () => probeResult,
    prepare: async () => prepareResult,
    startupTimeoutMs: 1000,
    interpretExit: code => interpretExitCode(code),
  }
}

/** 造假 spawn */
function fakeSpawn() {
  const calls = []
  let exitCb = null
  return {
    calls,
    fireExit(code) { if (exitCb) exitCb(code) },
    spawn(command, args) {
      calls.push({ command, args })
      return {
        pid: 1234,
        kill() {},
        onExit(cb) { exitCb = cb },
      }
    },
  }
}

test('SV-1 选第一个 probe 通过的后端', async () => {
  const s = fakeSpawn()
  const sup = createSupervisor({
    backends: [fakeBackend({ id: 'a', probeResult: false }), fakeBackend({ id: 'b' })],
    spawn: s.spawn,
  })
  const r = await sup.start()
  assert.equal(r.ok, true)
  assert.equal(r.backend, 'b')
})

test('SV-2 没有可用后端时报错', async () => {
  const sup = createSupervisor({
    backends: [fakeBackend({ probeResult: false })],
    spawn: fakeSpawn().spawn,
  })
  const r = await sup.start()
  assert.equal(r.ok, false)
})

test('SV-3 不合契约的后端被跳过', async () => {
  const warns = []
  const sup = createSupervisor({
    backends: [{ id: 'bad' }, fakeBackend({ id: 'good' })],
    spawn: fakeSpawn().spawn,
    logger: { warn: m => warns.push(m) },
  })
  const r = await sup.start()
  assert.equal(r.backend, 'good')
  assert.ok(warns.some(w => w.includes('不合契约')))
})

test('SV-4 退出码 7 不重启', async () => {
  const s = fakeSpawn()
  const sup = createSupervisor({ backends: [fakeBackend()], spawn: s.spawn })
  await sup.start()
  s.fireExit(7)
  await new Promise(r => setTimeout(r, 10))
  assert.equal(s.calls.length, 1, '不该重启')
})

test('SV-5 退出码 8 不重启', async () => {
  const s = fakeSpawn()
  const sup = createSupervisor({ backends: [fakeBackend()], spawn: s.spawn })
  await sup.start()
  s.fireExit(8)
  await new Promise(r => setTimeout(r, 10))
  assert.equal(s.calls.length, 1)
})

test('SV-6 崩溃会重启', async () => {
  const s = fakeSpawn()
  const sup = createSupervisor({ backends: [fakeBackend()], spawn: s.spawn })
  await sup.start()
  s.fireExit(1)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(s.calls.length, 2, '崩溃应该重启一次')
})

test('SV-7 重启上限 3 次（10 分钟窗口）', async () => {
  const s = fakeSpawn()
  let clock = 1000
  const sup = createSupervisor({
    backends: [fakeBackend()],
    spawn: s.spawn,
    now: () => clock,
  })
  await sup.start()

  // 连续崩溃 4 次
  for (let i = 0; i < 4; i += 1) {
    s.fireExit(1)
    await new Promise(r => setTimeout(r, 20))
  }

  assert.equal(s.calls.length, 1 + MAX_RESTARTS, `最多重启 ${MAX_RESTARTS} 次`)
})

test('SV-8 窗口外的重启记录被清掉', async () => {
  const s = fakeSpawn()
  let clock = 1000
  const sup = createSupervisor({
    backends: [fakeBackend()],
    spawn: s.spawn,
    now: () => clock,
  })
  await sup.start()

  // 三次崩溃用掉配额
  for (let i = 0; i < 3; i += 1) {
    s.fireExit(1)
    await new Promise(r => setTimeout(r, 20))
  }
  assert.equal(sup.restarts.length, 3)

  // 时间过去 11 分钟
  clock += RESTART_WINDOW_MS + 1000
  assert.equal(sup.restarts.length, 0, '窗口外记录应被清')
})

test('SV-9 stop 后不再重启', async () => {
  const s = fakeSpawn()
  const sup = createSupervisor({ backends: [fakeBackend()], spawn: s.spawn })
  await sup.start()
  await sup.stop()
  s.fireExit(1)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(s.calls.length, 1, 'stop 后不重启')
})

test('SV-10 status 反映状态', async () => {
  const s = fakeSpawn()
  const sup = createSupervisor({ backends: [fakeBackend()], spawn: s.spawn })
  await sup.start()
  const st = sup.status()
  assert.equal(st.running, true)
  assert.equal(st.pid, 1234)
  assert.equal(st.backend, 'fake')
})

// ⚠ 回归：崩溃后要能从 boot.log 查到「退出/重启」痕迹。
//   supervisor 的 logger.info 不落 boot.log，故加了 onEvent 钩子让宿主 writeDiag。
test('SV-11 onEvent 记录 启动/退出/重启 三条关键事件', async () => {
  const s = fakeSpawn()
  const events = []
  const sup = createSupervisor({
    backends: [fakeBackend()],
    spawn: s.spawn,
    onEvent: line => events.push(line),
  })
  await sup.start()
  assert.ok(events.some(e => /已启动 pid=1234/.test(e)), '应记录已启动')

  s.fireExit(1)                               // crash → 重启
  await new Promise(r => setTimeout(r, 20))
  assert.ok(events.some(e => /界面退出 code=1 kind=crash/.test(e)), '应记录退出')
  assert.ok(events.some(e => /准备重启/.test(e)), '应记录准备重启')
})

test('SV-12 onEvent 记录放弃（重启配额耗尽）', async () => {
  const s = fakeSpawn()
  const events = []
  let clock = 1000
  const sup = createSupervisor({
    backends: [fakeBackend()],
    spawn: s.spawn,
    now: () => clock,
    onEvent: line => events.push(line),
  })
  await sup.start()
  for (let i = 0; i < MAX_RESTARTS + 1; i += 1) {
    s.fireExit(1)
    await new Promise(r => setTimeout(r, 20))
  }
  assert.ok(events.some(e => /放弃/.test(e)), '配额耗尽应记录放弃')
})

test('SV-13 退出码 7 时 onEvent 记录 kind=user-closed 且不重启', async () => {
  const s = fakeSpawn()
  const events = []
  const sup = createSupervisor({
    backends: [fakeBackend()],
    spawn: s.spawn,
    onEvent: line => events.push(line),
  })
  await sup.start()
  s.fireExit(7)
  await new Promise(r => setTimeout(r, 20))
  assert.ok(events.some(e => /kind=user-closed/.test(e)), '应记录 user-closed')
  assert.ok(events.some(e => /不重启/.test(e)), '应记录不重启')
  assert.equal(s.calls.length, 1, '用户关闭不重启')
})

test('SV-14 不传 onEvent 也不报错（向后兼容）', async () => {
  const s = fakeSpawn()
  const sup = createSupervisor({ backends: [fakeBackend()], spawn: s.spawn })
  const r = await sup.start()
  assert.equal(r.ok, true)
  s.fireExit(1)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(s.calls.length, 2, '没有 onEvent 也应正常重启')
})

// ══ compiler ════════════════════════════════════════════

test('CP-1 编译成功', async () => {
  const calls = []
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async (cmd, args) => { calls.push({ cmd, args }); return { code: 0 } },
  })
  assert.equal(r.ok, true)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].args.includes('/target:winexe'))
})

// ⚠ 回归：源文件漏传 → CS2008「未指定源文件」+ CS5001「找不到 Main」。
//   这个 bug 从初始提交就存在，编译器只在真编译时才暴露，单测必须锁住。
test('CP-1b 源文件必须全部出现在 args 里', async () => {
  const calls = []
  // ⚠ 用真实 Windows 路径：源文件以盘符开头，才能验证「不带 / 前缀」这条
  await compile({
    cscPath: 'csc.exe',
    sourceDir: 'C:\\plug\\ui-exe',
    outputPath: 'C:\\data\\build\\Widget.exe',
    exec: async (cmd, args) => { calls.push({ cmd, args }); return { code: 0 } },
  })
  const args = calls[0].args
  for (const name of ['Models.cs', 'Widget.cs', 'Render.cs', 'Audio.cs', 'Logo.cs']) {
    assert.ok(args.some(a => a.endsWith(name)), `args 里缺源文件 ${name}`)
  }
  // 源文件必须在最后，且不能带 / 前缀（csc 靠这个区分开关和源文件）
  const tail = args[args.length - 1]
  assert.ok(tail.endsWith('.cs'), `最后一个参数应是源文件，实际是 ${tail}`)
  assert.ok(!tail.startsWith('/'), `源文件不能带 / 前缀，实际是 ${tail}`)
})

test('CP-1d 必须带 /utf8output（否则中文错误乱码）', async () => {
  const calls = []
  await compile({
    cscPath: 'csc.exe',
    sourceDir: 'C:\\plug\\ui-exe',
    outputPath: 'C:\\data\\build\\Widget.exe',
    exec: async (cmd, args) => { calls.push({ cmd, args }); return { code: 0 } },
  })
  assert.ok(
    calls[0].args.includes('/utf8output'),
    '缺 /utf8output → csc 按 GBK 输出，中文错误会变成乱码',
  )
})

test('CP-1c 传了 sources 就用传入的，不混入默认列表', async () => {
  const calls = []
  await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    sources: ['Only.cs'],
    exec: async (cmd, args) => { calls.push({ cmd, args }); return { code: 0 } },
  })
  const args = calls[0].args
  assert.ok(args.some(a => a.endsWith('Only.cs')))
  assert.ok(!args.some(a => a.endsWith('Widget.cs')), '不该混入默认列表')
})

test('CP-2 编译失败返回错误', async () => {
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => ({ code: 1, stderr: 'syntax error' }),
  })
  assert.equal(r.ok, false)
  assert.equal(r.code, 1)
})

test('CP-3 exe 比源码新 → 跳过编译', async () => {
  let execCalled = false
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => { execCalled = true; return { code: 0 } },
    stat: async path => ({ mtimeMs: path.includes('Widget.exe') ? 9999 : 1000 }),
  })
  assert.equal(r.ok, true)
  assert.equal(r.skipped, true)
  assert.equal(execCalled, false, '不该编译')
})

test('CP-4 源码比 exe 新 → 编译', async () => {
  let execCalled = false
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => { execCalled = true; return { code: 0 } },
    stat: async path => ({ mtimeMs: path.includes('Widget.exe') ? 1000 : 9999 }),
  })
  assert.equal(r.ok, true)
  assert.equal(execCalled, true, '应该编译')
})

test('CP-5 缺 exec 返回错误（不崩）', async () => {
  const r = await compile({ cscPath: 'x', sourceDir: '/a', outputPath: '/b' })
  assert.equal(r.ok, false)
})

// ⚠ csc.exe 把编译错误写到 stdout（不是 stderr）。只读 stderr 会让错误信息全丢。
test('CP-6 错误在 stdout、stderr 空 → message 含 stdout 内容', async () => {
  const warns = []
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => ({ code: 1, stdout: 'CS9999 假错误', stderr: '' }),
    logger: { warn: m => warns.push(m), info: () => {} },
  })
  assert.equal(r.ok, false)
  assert.equal(r.code, 1)
  assert.ok(r.message.includes('CS9999'), `message 应含 stdout：${r.message}`)
  assert.equal(r.stdout, 'CS9999 假错误')
  assert.equal(r.stderr, '')
  assert.ok(warns.some(w => w.includes('CS9999')), '日志里也要能看到 stdout')
})

test('CP-7 两路都空 → message 回退 compile failed（不返回空串）', async () => {
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => ({ code: 1, stdout: '', stderr: '' }),
  })
  assert.equal(r.ok, false)
  assert.equal(r.message, 'compile failed')
})

test('CP-8 错误在 stderr、stdout 空 → message 含 stderr 内容（不回归）', async () => {
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => ({ code: 1, stdout: '', stderr: 'fatal error CS0016' }),
  })
  assert.equal(r.ok, false)
  assert.ok(r.message.includes('CS0016'), `message 应含 stderr：${r.message}`)
})

test('CP-9 两路都有 → message 两段都在', async () => {
  const r = await compile({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => ({ code: 1, stdout: 'warning CS0162', stderr: 'error CS0016' }),
  })
  assert.equal(r.ok, false)
  assert.ok(r.message.includes('CS0162'))
  assert.ok(r.message.includes('CS0016'))
})

// ══ backend-exe / backend-ps1 ═══════════════════════════

test('BE-1 backend-exe probe 检查 csc 存在', () => {
  const b = createBackendExe({ cscPath: 'csc.exe', exists: () => true })
  assert.equal(b.probe(), true)
  const b2 = createBackendExe({ cscPath: 'csc.exe', exists: () => false })
  assert.equal(b2.probe(), false)
})

test('BE-2 backend-exe prepare 返回 command', async () => {
  const b = createBackendExe({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => ({ code: 0 }),
    stat: async () => null,
  })
  const r = await b.prepare({})
  assert.equal(r.command, '/build/Widget.exe')
})

test('BE-3 backend-exe prepare 编译失败抛异常', async () => {
  const b = createBackendExe({
    cscPath: 'csc.exe',
    sourceDir: '/ui-exe',
    outputPath: '/build/Widget.exe',
    exec: async () => ({ code: 1, stderr: 'err' }),
    stat: async () => null,
  })
  await assert.rejects(() => b.prepare({}), /编译失败/)
})

test('BP-1 backend-ps1 没脚本时 probe 返回 false', () => {
  const b = createBackendPs1({})
  assert.equal(b.probe(), false, '没 scriptPath → 不启用')

  const b2 = createBackendPs1({ scriptPath: '/x/widget.ps1', exists: () => false })
  assert.equal(b2.probe(), false, '脚本不存在 → 不启用')
})

test('BP-1b backend-ps1 有脚本时 probe 返回 true（验收 49 回退链）', () => {
  const b = createBackendPs1({ scriptPath: '/x/widget.ps1', exists: () => true })
  assert.equal(b.probe(), true, '脚本存在 → 启用 ps1 回退')
})

test('BP-2 backend-ps1 prepare 返回 powershell 启动参数', async () => {
  const b = createBackendPs1({ scriptPath: '/x/widget.ps1', exists: () => true })
  const r = await b.prepare()
  assert.equal(r.command, 'powershell.exe')
  assert.ok(r.args.includes('-STA'), '必须带 -STA（PowerShell 跑 UI 需要）')
  assert.ok(r.args.includes('/x/widget.ps1'), '要带上脚本路径')
})

test('BP-2b backend-ps1 prepare 没脚本时抛错', async () => {
  const b = createBackendPs1({})
  await assert.rejects(() => b.prepare(), /未配置 scriptPath/)
})

test('BP-3 backend-ps1 契约完整（验收 66）', () => {
  assert.equal(validateBackend(createBackendPs1({})).ok, true)
})
