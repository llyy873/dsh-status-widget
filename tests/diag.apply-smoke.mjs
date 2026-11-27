// 冒烟诊断：跑一遍 host 的 apply()，验证 exe 能编译并起来。
//
// ⚠ 隔离：在 import host.js 之前把 DSH_HOME 指向临时目录。
//   host.js 第 103 行 `process.env.DSH_HOME ?? ~/.dsh` 支持这个覆盖。
//   不隔离的话本脚本会和真 DSH 宿主抢同一套 snapshot.json / widget.lock。
//
// ⚠ 自清理：退出前 kill 掉本脚本自己拉起的 Widget.exe。
//   按临时 dataDir 路径精确匹配，绝不按进程名批量杀。
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const stamp = Date.now()
const smokeHome = join(tmpdir(), `dsh-status-widget-smoke-${stamp}`)
process.env.DSH_HOME = smokeHome

const dataDir = join(smokeHome, 'dsh-status-widget')

/** 按 dataDir 路径精确匹配本脚本拉起的 Widget 进程 */
function findSmokeWidgetPids() {
  try {
    const out = execSync(
      'powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'Widget.exe\'\\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"',
      { encoding: 'utf8', windowsHide: true },
    )
    if (!out.trim()) return []
    const parsed = JSON.parse(out)
    const list = Array.isArray(parsed) ? parsed : [parsed]
    // ⚠ 只认命令行里含本次临时 dataDir 的进程
    const needle = dataDir.toLowerCase()
    return list
      .filter(p => String(p.CommandLine ?? '').toLowerCase().includes(needle))
      .map(p => p.ProcessId)
  } catch {
    return []
  }
}

function killSmokeWidgets() {
  const pids = findSmokeWidgetPids()
  for (const pid of pids) {
    try {
      execSync(`taskkill /PID ${pid} /F`, { windowsHide: true, stdio: 'ignore' })
      console.log(`   已清理本次拉起的 Widget.exe (pid ${pid})`)
    } catch { /* 已经退了 */ }
  }
  return pids.length
}

/**
 * 清理现场：杀进程 + 删临时目录。
 * ⚠ 必须能被 process.on('exit') 调用，所以全同步、不抛异常。
 */
function cleanup() {
  if (cleanup.done) return
  cleanup.done = true
  try { killSmokeWidgets() } catch { /* 清理失败不能影响退出 */ }
  try {
    rmSync(smokeHome, { recursive: true, force: true })
    console.log('[smoke] 已删除临时目录')
  } catch {
    console.log(`[smoke] 临时目录未删除（可手动清理）: ${smokeHome}`)
  }
}

// ⚠ 任何退出路径（正常结束、抛错、Ctrl+C、process.exit）都要清理。
//   不加这个的话，脚本中途崩了会留下孤儿 Widget.exe 和临时目录。
process.on('exit', cleanup)
process.on('SIGINT', () => { cleanup(); process.exit(130) })
process.on('SIGTERM', () => { cleanup(); process.exit(143) })
process.on('uncaughtException', (e) => {
  console.error('[smoke] 未捕获异常:', e?.message ?? e)
  cleanup()
  process.exit(1)
})
process.on('unhandledRejection', (e) => {
  console.error('[smoke] 未处理的 rejection:', e?.message ?? e)
  cleanup()
  process.exit(1)
})

const mod = await import('../lib/host.js')
const fakeCtx = {
  logger: { info: m => console.log('[info]', m), warn: m => console.log('[warn]', m), error: m => console.log('[error]', m) },
  effect: (fn) => { const d = fn(); return () => d && d() },
  on: () => () => {},
  get: () => undefined,
  timer: { interval: () => () => {}, timeout: () => () => {} },
  inject: () => {},
  provide: () => {},
}

console.log(`[smoke] 隔离目录: ${smokeHome}`)
mod.apply(fakeCtx)
await new Promise(r => setTimeout(r, 10000))

for (const f of ['boot.log', 'snapshot.json', 'widget.lock', 'widget.log', 'build\\Widget.exe']) {
  console.log(`${f}:`, existsSync(join(dataDir, f)) ? '✅' : '❌')
}

// 本脚本拉起的进程（按临时 dataDir 路径匹配）
const smokePids = findSmokeWidgetPids()
console.log('Widget 进程:', smokePids.length > 0 ? `✅ 在跑 (pid ${smokePids.join(', ')})` : '❌ 没跑')

// 读本脚本自己的 lock，确认 pid 对得上
try {
  const lock = JSON.parse(readFileSync(join(dataDir, 'widget.lock'), 'utf8'))
  console.log('widget.lock pid:', lock.pid)
} catch { /* 没有就算了 */ }

// ── 自清理（process.on('exit') 已挂，这里显式调用一次让输出顺序清晰）──
console.log('[smoke] 清理中…')
cleanup()

process.exit(0)
