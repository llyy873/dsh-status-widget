// 重启诊断：验证 supervisor 崩溃后自动重启，且把「退出/重启」写进 boot.log。
//
// 为什么单独一个脚本：这是验收 C 的证据。apply-smoke 只验证「能起来」，
// 不验证「崩了会不会自动回来」——而 2026-11-28 的事故正是崩了没回来。
//
// ⚠ 隔离 + 自清理，规矩同 apply-smoke：只按临时 dataDir 精确杀，绝不按名批量。
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const stamp = Date.now()
const smokeHome = join(tmpdir(), `dsh-status-widget-restart-${stamp}`)
process.env.DSH_HOME = smokeHome
const dataDir = join(smokeHome, 'dsh-status-widget')

function findWidgetPids() {
  try {
    const out = execSync(
      'powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'Widget.exe\'\\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"',
      { encoding: 'utf8', windowsHide: true },
    )
    if (!out.trim()) return []
    const parsed = JSON.parse(out)
    const list = Array.isArray(parsed) ? parsed : [parsed]
    const needle = dataDir.toLowerCase()
    return list
      .filter(p => String(p.CommandLine ?? '').toLowerCase().includes(needle))
      .map(p => p.ProcessId)
  } catch { return [] }
}

function killPid(pid) {
  try { execSync(`taskkill /PID ${pid} /F`, { windowsHide: true, stdio: 'ignore' }) } catch { }
}

function cleanup() {
  if (cleanup.done) return
  cleanup.done = true
  for (const pid of findWidgetPids()) { try { killPid(pid) } catch { } }
  try { rmSync(smokeHome, { recursive: true, force: true }) } catch { }
}
process.on('exit', cleanup)
process.on('SIGINT', () => { cleanup(); process.exit(130) })
process.on('SIGTERM', () => { cleanup(); process.exit(143) })
process.on('uncaughtException', (e) => { console.error('[err]', e?.message ?? e); cleanup(); process.exit(1) })
process.on('unhandledRejection', (e) => { console.error('[err]', e?.message ?? e); cleanup(); process.exit(1) })

const mod = await import('../lib/host.js')
const fakeCtx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  effect: (fn) => { const d = fn(); return () => d && d() },
  on: () => () => {}, get: () => undefined,
  timer: { interval: () => () => {}, timeout: () => () => {} },
  inject: () => {}, provide: () => {},
}

console.log(`[restart-smoke] 隔离目录: ${smokeHome}`)
mod.apply(fakeCtx)
await new Promise(r => setTimeout(r, 9000))

const pid1 = findWidgetPids()
console.log('首次拉起 pid:', pid1)
if (pid1.length === 0) { console.log('❌ 首次没起来'); cleanup(); process.exit(1) }

// 崩溃：taskkill /F → 退出码 1 → interpretExitCode → crash → 应自动重启
console.log('模拟崩溃（taskkill 一个实例）…')
killPid(pid1[0])

// 等重启（含编译/启动时间）
let pid2 = []
for (let i = 0; i < 20; i += 1) {
  await new Promise(r => setTimeout(r, 1000))
  pid2 = findWidgetPids()
  if (pid2.length > 0 && !pid2.includes(pid1[0])) break
}
console.log('重启后 pid:', pid2)

const boot = existsSync(join(dataDir, 'boot.log')) ? readFileSync(join(dataDir, 'boot.log'), 'utf8') : ''
console.log('')
console.log('=== 检查 boot.log ===')
const hasExit = /\[supervisor\] 界面退出 code=\d+ kind=crash/.test(boot)
const hasRestart = /\[supervisor\] 准备重启/.test(boot)
const hasStart2 = new RegExp(`\\[supervisor\\] 已启动 pid=${pid2[0]}\\b`).test(boot)
console.log('界面退出 kind=crash:', hasExit ? '✅' : '❌')
console.log('准备重启:', hasRestart ? '✅' : '❌')
console.log(`已启动 pid=${pid2[0]}:`, hasStart2 ? '✅' : '❌')

const restarted = pid2.length > 0 && !pid2.includes(pid1[0])
console.log('进程确实换了一个:', restarted ? '✅' : '❌')

// 只打印 supervisor 相关行便于人工核对
console.log('')
console.log('--- boot.log 中 supervisor 行 ---')
for (const line of boot.split('\n')) if (line.includes('[supervisor]')) console.log(line)

cleanup()
const ok = hasExit && hasRestart && hasStart2 && restarted
console.log('')
console.log(ok ? '[restart-smoke] PASS' : '[restart-smoke] FAIL')
process.exit(ok ? 0 : 1)
