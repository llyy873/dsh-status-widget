// @impl v1-full
// @fill 完整实现（store 的 all/dispose/MAX_RECORDS + cooldown 纯函数）
// @why  v1 核心测试：验收 50（内存防线）+ 21（去抖）

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createStore, agentIdOf, MAX_RECORDS } from '../lib/state/store.js'
import {
  createCountdown,
  debounceGate,
  flashPhase,
  createDebouncer,
} from '../lib/state/cooldown.js'

const NOW = 1_790_000_000_000

// ══ store 内存防线 ════════════════════════════════════════

test('ST-1 MAX_RECORDS 是 50（不是 200）', () => {
  assert.equal(MAX_RECORDS, 50, '验收 50：硬上限必须是 50')
})

test('ST-2 超过 50 条淘汰最旧', () => {
  const store = createStore({ now: () => NOW })
  for (let i = 0; i < 60; i += 1) {
    store.agentStatus({ id: `s${i}` }, 'running')
  }
  assert.equal(store.size, MAX_RECORDS)
  assert.equal(store.all().length, MAX_RECORDS)
})

test('ST-3 all() 返回全部记录', () => {
  const store = createStore({ now: () => NOW })
  store.agentStatus({ id: 's1' }, 'running')
  store.agentStatus({ id: 's2' }, 'idle')
  assert.equal(store.all().length, 2)
})

test('ST-4 dispose 立即删', () => {
  const store = createStore({ now: () => NOW })
  store.agentStatus({ id: 's1' }, 'running')
  assert.equal(store.size, 1)
  const ok = store.dispose('s1')
  assert.equal(ok, true)
  assert.equal(store.size, 0)
})

test('ST-5 dispose 不存在的返回 false（不崩）', () => {
  const store = createStore({ now: () => NOW })
  assert.equal(store.dispose('nope'), false)
  assert.equal(store.dispose(null), false)
  assert.equal(store.dispose(''), false)
})

test('ST-6 clear 清空', () => {
  const store = createStore({ now: () => NOW })
  store.agentStatus({ id: 's1' }, 'running')
  store.clear()
  assert.equal(store.size, 0)
})

test('ST-7 all() 返回的是浅拷贝（改数组不影响内部）', () => {
  const store = createStore({ now: () => NOW })
  store.agentStatus({ id: 's1' }, 'running')
  const arr = store.all()
  arr.push({ fake: true })
  assert.equal(store.all().length, 1, '外部改数组不能影响 store')
})

test('ST-8 agentIdOf 兼容两种形状', () => {
  assert.equal(agentIdOf({ agent: { id: 'a' } }), 'a')
  assert.equal(agentIdOf({ id: 'b' }), 'b')
  assert.equal(agentIdOf({}), null)
  assert.equal(agentIdOf(null), null)
  assert.equal(agentIdOf({ id: '' }), null)
})

// ══ cooldown：倒计时 ═════════════════════════════════════

test('CD-1 倒计时激活与到期', () => {
  let expired = false
  const cd = createCountdown({ durationMs: 3000, onExpire: () => { expired = true } })

  assert.equal(cd.isActive(NOW), false)
  cd.start(NOW)
  assert.equal(cd.isActive(NOW + 1000), true)
  assert.equal(cd.isActive(NOW + 3000), false)
  assert.equal(expired, false, 'isActive 不触发到期')

  assert.equal(cd.checkExpired(NOW + 3000), true)
  assert.equal(expired, true)
})

test('CD-2 剩余时间计算', () => {
  const cd = createCountdown({ durationMs: 3000 })
  cd.start(NOW)
  assert.equal(cd.remainingMs(NOW), 3000)
  assert.equal(cd.remainingMs(NOW + 1000), 2000)
  assert.equal(cd.remainingMs(NOW + 5000), 0)
})

test('CD-3 到期只触发一次', () => {
  let count = 0
  const cd = createCountdown({ durationMs: 1000, onExpire: () => { count += 1 } })
  cd.start(NOW)
  assert.equal(cd.checkExpired(NOW + 1000), true)
  assert.equal(cd.checkExpired(NOW + 2000), false, '第二次不该再触发')
  assert.equal(count, 1)
})

test('CD-4 重新 start 会重置', () => {
  const cd = createCountdown({ durationMs: 3000 })
  cd.start(NOW)
  assert.equal(cd.isActive(NOW + 2000), true)
  cd.start(NOW + 2000)  // 重置
  assert.equal(cd.isActive(NOW + 4000), true, '重置后应继续有效')
})

// ══ cooldown：去抖门（验收 21）════════════════════════════

test('CD-5 首次事件总是通过', () => {
  const r = debounceGate({ lastAt: null, now: NOW, windowMs: 5000 })
  assert.equal(r.shouldFire, true)
  assert.equal(r.nextAt, NOW)
})

test('CD-6 窗口内不重复触发（5 秒去抖）', () => {
  const first = debounceGate({ lastAt: null, now: NOW, windowMs: 5000 })
  assert.equal(first.shouldFire, true)

  const within = debounceGate({ lastAt: first.nextAt, now: NOW + 2000, windowMs: 5000 })
  assert.equal(within.shouldFire, false, '2 秒内不该重复弹')
  assert.equal(within.nextAt, NOW, 'nextAt 保持不变')
})

test('CD-7 超过窗口可以再触发', () => {
  const r = debounceGate({ lastAt: NOW, now: NOW + 6000, windowMs: 5000 })
  assert.equal(r.shouldFire, true)
})

// ══ cooldown：闪烁序列 ═══════════════════════════════════

test('CD-8 闪烁相位：亮→暗→亮', () => {
  const base = { times: 2, onMs: 500, offMs: 500, startedAt: NOW }

  assert.equal(flashPhase({ ...base, now: NOW + 100 }).phase, 'on')
  assert.equal(flashPhase({ ...base, now: NOW + 600 }).phase, 'off')
  assert.equal(flashPhase({ ...base, now: NOW + 1100 }).phase, 'on')
  assert.equal(flashPhase({ ...base, now: NOW + 1600 }).phase, 'off')
})

test('CD-9 闪烁结束 → done', () => {
  const r = flashPhase({ times: 2, onMs: 500, offMs: 500, startedAt: NOW, now: NOW + 2000 })
  assert.equal(r.phase, 'done')
  assert.equal(r.remaining, 0)
})

test('CD-10 times=0 → 直接 idle', () => {
  assert.equal(flashPhase({ times: 0, onMs: 500, offMs: 500, startedAt: NOW, now: NOW }).phase, 'idle')
})

test('CD-11 未开始 → idle', () => {
  assert.equal(flashPhase({ times: 10, onMs: 500, offMs: 500, startedAt: null, now: NOW }).phase, 'idle')
})

test('CD-12 10 次闪烁总时长 10 秒', () => {
  const r = flashPhase({ times: 10, onMs: 500, offMs: 500, startedAt: NOW, now: NOW + 9999 })
  assert.notEqual(r.phase, 'done', '9.999 秒还没完')
  const done = flashPhase({ times: 10, onMs: 500, offMs: 500, startedAt: NOW, now: NOW + 10000 })
  assert.equal(done.phase, 'done', '10 秒整应该完成')
})

// ══ cooldown：官方 timer 封装 ════════════════════════════

test('CD-13 无 timer 时降级为直接调用（不崩）', () => {
  let called = 0
  const d = createDebouncer({ timer: null, callback: () => { called += 1 }, delayMs: 100 })
  d.trigger()
  assert.equal(called, 1, '降级为立即调用')
  d.dispose()
})

test('CD-14 有 timer 时调官方 debounce', () => {
  let debounced = 0
  const fakeTimer = {
    debounce: (cb, ms) => {
      debounced += 1
      assert.equal(ms, 200)
      const fn = () => cb()
      fn.dispose = () => {}
      return fn
    },
  }
  const d = createDebouncer({ timer: fakeTimer, callback: () => {}, delayMs: 200 })
  assert.equal(debounced, 1)
  d.dispose()
})
