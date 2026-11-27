// 模拟 DSH 的模块加载环境，验证 client.js 能否正确导出
import { readFileSync } from 'node:fs'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

// 模拟浏览器环境
const loaded = []
const fakeReact = {
  createElement: (...args) => ({ type: args[0], props: args[1] }),
  useState: (init) => [init, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  // ⚠ client.js 用 class 做错误边界（React 错误边界只支持 class），
  //   所以假 React 必须有 Component，否则 class extends undefined 直接崩。
  Component: class Component {
    constructor(props) {
      this.props = props
      this.state = {}
    }
    setState(next) {
      // 诊断不真渲染，只要不抛即可
      this.state = { ...this.state, ...(typeof next === 'object' ? next : {}) }
    }
  },
}

globalThis.window = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h),
  __ModuleLoader__: {
    load: ({ id, factory }) => {
      loaded.push({ id, factory })
    },
  },
}

// 执行 client.js
try {
  // eslint-disable-next-line no-eval
  eval(code)
  console.log('✅ client.js 执行成功')
  console.log('   注册的模块:', loaded.map(m => m.id).join(', ') || '(无)')

  if (loaded.length === 0) {
    console.error('❌ 没有调用 __ModuleLoader__.load')
    process.exit(1)
  }

  // 调 factory
  const { factory } = loaded[0]
  const require = (name) => {
    if (name === 'react') return fakeReact
    throw new Error(`未知模块: ${name}`)
  }

  const mod = factory(require)
  console.log('✅ factory 执行成功')
  console.log('   导出:', Object.keys(mod ?? {}).join(', ') || '(空)')

  if (typeof mod?.apply !== 'function') {
    console.error('❌ 缺 apply 函数')
    process.exit(1)
  }
  if (!Array.isArray(mod?.inject)) {
    console.error('❌ 缺 inject 数组')
    process.exit(1)
  }
  console.log('✅ apply 是函数，inject =', JSON.stringify(mod.inject))

  // 调 apply（假 ctx）
  const registered = []
  const fakeCtx = {
    console: { log: console.log, warn: console.warn, error: console.error, info: console.info },
    effect: (fn) => { const d = fn(); return () => d && d() },
    get: (name) => {
      if (name === 'timer') return { interval: () => () => {} }
      if (name === 'locale') return { getLocale: () => ({ id: 'zh-CN' }) }
      if (name === 'uiWorkspace') return { openSession: () => {} }
      return undefined
    },
    slots: {
      inject: (key, cb) => { registered.push({ type: 'inject', key }); const d = cb(); return d },
      register: (opts, comp) => { registered.push({ type: 'register', opts: { ...opts, label: undefined } }); return () => {} },
    },
  }

  mod.apply(fakeCtx)
  console.log('✅ apply 执行成功')
  console.log('   slots 调用:', JSON.stringify(registered, null, 2))
} catch (error) {
  console.error('❌ 执行失败:', error.message)
  console.error(error.stack)
  process.exit(1)
}
