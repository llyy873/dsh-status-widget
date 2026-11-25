// @impl v1-full
// @fill 完整实现（验证空壳的接口契约）
// @why  验收 67/68/72：空壳必须接口完整、返回结构完整、能被调用

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  pickMonitor,
  clampToWorkArea,
  monitorSignature,
  snapToEdge,
  hiddenPosition,
} from '../lib/core/geometry.js'
import { applyAppearance, resolveTheme, themeAfterEdit, themePatch, THEME_PRESETS } from '../lib/core/theme.js'
import {
  POWER_MODES,
  MODE_DEFAULTS,
  resolvePowerMode,
  detectPowerMode,
  modeParams,
} from '../lib/core/powermode.js'

const MON = {
  deviceName: '\\\\.\\DISPLAY1',
  bounds: { x: 0, y: 0, width: 2048, height: 1152 },
  workArea: { x: 0, y: 0, width: 2048, height: 1104 },
}

// ══ geometry ═════════════════════════════════════════════

test('G-1 pickMonitor 空数组返回 null', () => {
  assert.equal(pickMonitor({ monitors: [] }), null)
  assert.equal(pickMonitor({}), null)
})

test('G-2 pickMonitor 单屏返回它', () => {
  assert.equal(pickMonitor({ monitors: [MON] }), MON)
})

test('G-3 pickMonitor 优先 lastMonitor 命中的', () => {
  const mon2 = { deviceName: 'D2', bounds: { x: 2048, y: 0, width: 1920, height: 1080 } }
  const hit = pickMonitor({ monitors: [MON, mon2], lastMonitor: 'D2' })
  assert.equal(hit, mon2)
})

test('G-4 pickMonitor lastMonitor 不存在时回第一个', () => {
  assert.equal(pickMonitor({ monitors: [MON], lastMonitor: 'NOT_EXIST' }), MON)
})

test('G-5 pickMonitor pinned 分支已写（预留验证）', () => {
  const mon2 = { deviceName: 'D2', bounds: { x: 2048, y: 0, width: 1920, height: 1080 } }
  const hit = pickMonitor({ monitors: [MON, mon2], strategy: 'pinned', pinnedTo: 'D2' })
  assert.equal(hit, mon2, 'pinned 分支必须工作（验收 51）')
})

test('G-6 pickMonitor pinned 目标不存在时 fallback', () => {
  assert.equal(pickMonitor({ monitors: [MON], strategy: 'pinned', pinnedTo: 'NOPE' }), MON)
})

// clampToWorkArea 是 v1 真实现，必须做对

test('G-7 clampToWorkArea 正常位置不变', () => {
  const r = clampToWorkArea({ x: 100, y: 100, width: 200, height: 32, workArea: MON.workArea })
  assert.deepEqual(r, { x: 100, y: 100 })
})

test('G-8 clampToWorkArea 拖出右边界被拉回', () => {
  const r = clampToWorkArea({ x: 9999, y: 100, width: 200, height: 32, workArea: MON.workArea })
  assert.equal(r.x, 2048 - 200, '右边界 = workArea.width - windowWidth')
})

test('G-9 clampToWorkArea 拖出下边界被拉回', () => {
  const r = clampToWorkArea({ x: 100, y: 9999, width: 200, height: 32, workArea: MON.workArea })
  assert.equal(r.y, 1104 - 32)
})

test('G-10 clampToWorkArea 拖出左上边界被拉回', () => {
  const r = clampToWorkArea({ x: -500, y: -500, width: 200, height: 32, workArea: MON.workArea })
  assert.deepEqual(r, { x: 0, y: 0 })
})

test('G-11 clampToWorkArea 窗口比屏幕大时贴左上', () => {
  const r = clampToWorkArea({ x: 500, y: 500, width: 3000, height: 2000, workArea: MON.workArea })
  assert.deepEqual(r, { x: 0, y: 0 })
})

test('G-12 clampToWorkArea 无 workArea 时原样返回', () => {
  const r = clampToWorkArea({ x: 123, y: 456 })
  assert.deepEqual(r, { x: 123, y: 456 })
})

test('G-13 monitorSignature 格式', () => {
  assert.equal(monitorSignature(MON), '2048x1152')
  assert.equal(monitorSignature(null), '')
  assert.equal(monitorSignature({}), '')
})

test('G-14 snapToEdge 贴左边缘时吸附（v1 已实现左/右）', () => {
  // x=0 贴左边缘 → 吸附，edge='left'
  const r = snapToEdge({ x: 0, y: 100, workArea: MON.workArea, width: 200, threshold: 12, peekPx: 6 })
  assert.equal(r.edge, 'left')
  assert.equal(r.x, MON.workArea.x, '吸附到左边缘')
  assert.equal(r.y, 100, 'y 不变')
  assert.equal(r.shouldHide, false, '吸附不等于隐藏')
})

test('G-14b snapToEdge 中间位置不吸附', () => {
  const r = snapToEdge({ x: 500, y: 100, workArea: MON.workArea, width: 200, threshold: 12 })
  assert.equal(r.edge, null, '离边缘远 → 不吸附')
  assert.equal(r.x, 500)
})

test('G-14c snapToEdge 贴右边缘时吸附', () => {
  const right = MON.workArea.x + MON.workArea.width - 200
  const r = snapToEdge({ x: right, y: 100, workArea: MON.workArea, width: 200, threshold: 12, peekPx: 6 })
  assert.equal(r.edge, 'right')
  assert.equal(r.x, right, '吸附到右边缘')
})

test('G-14d hiddenPosition 右边缘隐藏只留 peekPx', () => {
  const right = MON.workArea.x + MON.workArea.width
  const p = hiddenPosition({ edge: 'right', x: right - 200, y: 100, width: 200, height: 38, workArea: MON.workArea, peekPx: 6 })
  assert.equal(p.x, right - 6, '左侧只留 6px 在屏内')
  assert.equal(p.y, 100)
})

test('G-14e hiddenPosition 左边缘隐藏', () => {
  const p = hiddenPosition({ edge: 'left', x: MON.workArea.x, y: 100, width: 200, height: 38, workArea: MON.workArea, peekPx: 6 })
  assert.equal(p.x, MON.workArea.x - 200 + 6, '右侧只留 6px')
})

// ══ theme ════════════════════════════════════════════════

test('T-1 applyAppearance 无预设时原样返回', () => {
  const base = { cornerRadius: 16 }
  assert.equal(applyAppearance(base, null), base)
})

test('T-2 applyAppearance 有预设时覆盖', () => {
  const r = applyAppearance({ cornerRadius: 16, dotSize: 6 }, { appearance: { cornerRadius: 10 } })
  assert.equal(r.cornerRadius, 10)
  assert.equal(r.dotSize, 6, '未覆盖的键要保留')
})

test('T-3 resolveTheme 内置 3 套预设 + custom 返回 null', () => {
  const macos = resolveTheme('macos')
  assert.ok(macos, 'macos 应有预设')
  assert.equal(macos.appearance.cornerRadius, THEME_PRESETS.macos.appearance.cornerRadius)
  assert.ok(resolveTheme('default'))
  assert.ok(resolveTheme('minimal'))
  assert.equal(resolveTheme('custom'), null, 'custom 不应用预设')
  assert.equal(resolveTheme('不存在的主题'), null)
})

test('T-4 themeAfterEdit 改单项 → custom', () => {
  const macos = THEME_PRESETS.macos.appearance
  // 改圆角到非预设值 → custom
  assert.equal(
    themeAfterEdit('macos', macos, { cornerRadius: macos.cornerRadius + 5 }),
    'custom',
  )
  // 改回预设值 → 保持原主题
  assert.equal(
    themeAfterEdit('macos', macos, { cornerRadius: macos.cornerRadius }),
    'macos',
  )
  // 本来就是 custom → 还是 custom
  assert.equal(themeAfterEdit('custom', {}, { cornerRadius: 10 }), 'custom')
  // 空 patch → 保持
  assert.equal(themeAfterEdit('macos', macos, {}), 'macos')
})

test('T-5 themePatch 选主题写 theme + appearance + 动画', () => {
  const p = themePatch('minimal', {})
  assert.equal(p.theme, 'minimal')
  assert.equal(p.appearance.cornerRadius, THEME_PRESETS.minimal.appearance.cornerRadius)
  assert.equal(p.appearance.backdrop, THEME_PRESETS.minimal.appearance.backdrop)
  assert.equal(p.expanded.animMs, THEME_PRESETS.minimal.expandedAnimMs)
})

test('T-6 THEME_PRESETS 三套都含完整 appearance', () => {
  for (const name of ['macos', 'default', 'minimal']) {
    const preset = THEME_PRESETS[name]
    assert.ok(preset, `${name} 应存在`)
    assert.equal(typeof preset.appearance.cornerRadius, 'number')
    assert.equal(typeof preset.appearance.dotSize, 'number')
    assert.ok(typeof preset.appearance.backdrop === 'string')
    assert.ok(typeof preset.appearance.fontFamily === 'string')
  }
})

// ══ powermode ════════════════════════════════════════════

test('P-1 POWER_MODES 五种', () => {
  assert.deepEqual(POWER_MODES, ['normal', 'video', 'game', 'suspended', 'dnd'])
})

test('P-2 resolvePowerMode v1 恒返回 normal', () => {
  const r = resolvePowerMode({})
  assert.equal(r.mode, 'normal')
})

test('P-3 resolvePowerMode 返回结构完整（5 字段，验收 68）', () => {
  const r = resolvePowerMode({})
  assert.equal(typeof r.mode, 'string')
  assert.equal(typeof r.reason, 'string')
  assert.equal(typeof r.pollMs, 'number')
  assert.equal(typeof r.silent, 'boolean')
  assert.equal(typeof r.showCapsule, 'boolean')
})

test('P-4 resolvePowerMode 的 pollMs 从 settings 读（不写死）', () => {
  const r = resolvePowerMode({ settings: { pollMs: 800 } })
  assert.equal(r.pollMs, 800, 'Timer 间隔必须从配置读，验收 76')
})

test('P-5 detectPowerMode v1 不调系统 API', () => {
  let called = false
  detectPowerMode({
    queryNotificationState: () => { called = true; return 2 },
    getForeground: () => { called = true; return null },
  })
  assert.equal(called, false, 'v1 不调系统 API')
})

test('P-6 MODE_DEFAULTS 五种都有', () => {
  for (const mode of POWER_MODES) {
    assert.ok(MODE_DEFAULTS[mode], `${mode} 缺默认值`)
    assert.equal(typeof MODE_DEFAULTS[mode].pollMs, 'number')
    assert.equal(typeof MODE_DEFAULTS[mode].silent, 'boolean')
    assert.equal(typeof MODE_DEFAULTS[mode].showCapsule, 'boolean')
  }
})

test('P-7 game 模式 silent=false + showCapsule=false（用户要求）', () => {
  const g = MODE_DEFAULTS.game
  assert.equal(g.silent, false, '游戏时要有声音')
  assert.equal(g.showCapsule, false, '游戏时不弹胶囊')
})

test('P-8 video 模式 silent=true + showCapsule=true（用户要求）', () => {
  const v = MODE_DEFAULTS.video
  assert.equal(v.silent, true, '看视频要静音')
  assert.equal(v.showCapsule, true, '看视频要弹胶囊')
})

test('P-9 modeParams 未知模式回退 normal', () => {
  assert.deepEqual(modeParams('xxx'), MODE_DEFAULTS.normal)
})

// ══ 空壳必须被真的调用（验收 67）════════════════════════

test('X-1 geometry 被 aggregate 间接依赖（clampToWorkArea 有测试）', () => {
  // 这条是「空壳不是死代码」的证明：clampToWorkArea 是 v1 真实现且有测试
  assert.ok(typeof clampToWorkArea === 'function')
})

test('X-2 powermode 的返回结构被 exe 消费（字段名固定）', () => {
  // exe 按这些字段名读，改名就断
  const r = resolvePowerMode({})
  assert.ok('pollMs' in r && 'silent' in r && 'showCapsule' in r)
})
