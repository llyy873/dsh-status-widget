import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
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
mod.apply(fakeCtx)
await new Promise(r => setTimeout(r, 10000))
const dd = `${process.env.USERPROFILE}\\.dsh\\dsh-status-widget`
for (const f of ['boot.log','snapshot.json','widget.lock','widget.log','build\\Widget.exe']) {
  console.log(`${f}:`, existsSync(`${dd}\\${f}`) ? '✅' : '❌')
}
try {
  const out = execSync('tasklist /FI "IMAGENAME eq Widget.exe" /NH', { encoding: 'utf8' })
  console.log('Widget 进程:', out.includes('Widget.exe') ? '✅ 在跑' : '❌ 没跑')
} catch {}
process.exit(0)
