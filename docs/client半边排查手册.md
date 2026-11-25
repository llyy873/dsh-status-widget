# DSH 插件 client 半边排查手册

> 来源：2026-11-25 dsh-status-widget 排查「设置页不出现」踩的 8 轮坑。
> **下次遇到「client 侧代码不生效」，按这个顺序查，别猜。**

---

## 一、先分清是「没加载」还是「加载了但没注册」

**这两种情况的修法完全不同。**

| 症状 | 含义 | 查什么 |
| --- | --- | --- |
| 控制台看不到 `console.info` 的启动日志 | **client.js 没加载** | DSH 扫描层 |
| 看得到启动日志，但 slot 没出现 | **加载了，注册失败** | `ctx.get('slots')` / slot 名 / 注册参数 |

**第一步永远是：在 `apply` 第一行加日志。**

```js
function apply(ctx) {
  console.info('[my-plugin] client 半边已加载')   // ← 这行必须有
  // ...
}
```

**看不到这行 → 别再改注册代码了，去查加载。**

---

## 二、验证 client.js 是否被 DSH 扫到

### 最精准的方法：`clientModules.clientPath(id)`

在宿主侧（`lib/host.js` 的 apply 里）：

```js
const cm = ctx.get?.('clientModules')
if (cm && typeof cm.graph === 'function') {
  const graph = cm.graph()
  const path = cm.clientPath('my-plugin-package-name')

  await fs.writeFile(`${dataDir}\\boot-graph.json`, JSON.stringify({
    totalEntries: graph.entries.length,
    entryIds: graph.entries.map(e => e.id),
    clientPath: path ?? null,
    verdict: path ? '✅ 扫到了' : '❌ 没扫到（client.js 不会加载）',
  }, null, 2), 'utf8')
}
```

**`clientPath` 返回 `undefined` = 没扫到。**

### 检查清单（按顺序，每项都要确认）

| # | 检查项 | 怎么查 |
| --- | --- | --- |
| 1 | `package.json` 有 `dsh.client.platform === 'web'` | 读文件 |
| 2 | `package.json` 的 `exports["./client"]` 存在且是字符串 | 读文件 |
| 3 | 包能被 `createRequire(profileDir).resolve('pkg/package.json')` 解析 | node 跑一次 |
| 4 | `cordis.patch.yml` 有 `- insert: - id: xxx / name: 'pkg'` | 读文件 |
| 5 | profile 的 `package.json` 的 `dsh.profile.bundles` 里有这个包 | 读文件 |
| 6 | `clientModules.clientPath(pkg)` 返回路径 | 上面的诊断 |

**6 项全过 → client.js 一定会加载。**

---

## 三、注册 slot 的正确写法（抄已验证的插件）

### `settings.section`（设置页）

**⚠ 没有任何现成插件能证明这个 slot 可用**（试了 8 轮都不出现）。

### `sidebar.panellist`（侧栏入口）—— **推荐，已确认可用**

抄 `dsh-requirement-gate`：

```js
const slots = ctx.get?.('slots') ?? ctx.slots      // ⚠ 两个都试
if (slots === undefined) {
  console.error('[my-plugin] 拿不到 slots 服务')
  return
}

let injected = false
slots.inject('sidebar.panellist', () => {
  injected = true
  return [
    // ① 侧栏图标按钮
    slots.register(
      { name: 'sidebar.panellist', id: 'my-plugin', order: 56, label: () => '标题' },
      (owner = {}) => h(Icon, { size: owner.size ?? 16 }),
    ),
    // ② 点开后的面板
    slots.register(
      { name: 'main', key: 'my-plugin' },
      (props = {}) => h(Page, { ...props, ctx }),
    ),
  ]
})

// 静默失败检测（requirement-gate 的教训）
window.setTimeout(() => {
  if (!injected) console.error('[my-plugin] 静默失败：注入回调 2 秒内没执行')
}, 2000)
```

### 三个关键点（缺一不可）

| # | 要点 | 错法 | 后果 |
| --- | --- | --- | --- |
| **1** | 用 `ctx.get('slots') ?? ctx.slots` | 只用 `ctx.slots` | 拿不到就静默 return |
| **2** | 包在 `slots.inject(key, cb)` 里 | 直接 `slots.register` | slot 没准备好，注册失效 |
| **3** | `cb` **返回** register 结果（或数组） | 不 return | 无法清理，可能失效 |

---

## 四、client.js 的模块格式（必须）

**DSH 的 client.js 不是普通 ESM，必须用 `__ModuleLoader__.load` 包装：**

```js
window.__ModuleLoader__.load({
  id: 'my-plugin',                       // 包名
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')       // ⚠ 只能 require，不能 import
    const h = React.createElement

    function apply(ctx) { /* ... */ }

    module.exports = {
      name: 'my-plugin',
      apply,
      inject: ['slots', 'uiWorkspace'],   // ⚠ 必须导出 inject
    }
    return module.exports
  },
})
```

**三个必须**：

| 项 | 说明 |
| --- | --- |
| `window.__ModuleLoader__.load({id, factory})` | 裸 ESM 加载不了 |
| `require('react')` | 不能 `import` |
| `exports.inject = [...]` | 缺了 slot 注册不生效 |

---

## 五、本地验证 client.js（不用起 DSH）

**写一个模拟脚本，5 秒验证模块格式和注册逻辑：**

```js
// tests/_verify-client.mjs
import { readFileSync } from 'node:fs'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const loaded = []

globalThis.window = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h),
  __ModuleLoader__: { load: ({ id, factory }) => loaded.push({ id, factory }) },
}

eval(code)   // 执行 client.js

const fakeReact = {
  createElement: (...a) => ({ type: a[0], props: a[1] }),
  useState: (i) => [i, () => {}],
  useEffect: () => {},
  useCallback: (f) => f,
}

const mod = loaded[0].factory((n) => n === 'react' ? fakeReact : (() => { throw new Error(n) })())
console.log('导出:', Object.keys(mod))

const registered = []
mod.apply({
  console: console,
  get: (n) => n === 'slots' ? {
    inject: (k, cb) => { registered.push(['inject', k]); cb() },
    register: (o, c) => { registered.push(['register', o.name, o.id]); return () => {} },
  } : undefined,
  effect: (fn) => fn(),
})
console.log('slots 调用:', registered)
```

**能跑通 → 代码没问题，问题在 DSH 加载层。**

---

## 六、诊断链路（client → host）

**如果用户不方便开 F12，让 client 把自检写回宿主：**

```js
// client.js
const report = (stage, detail) => {
  fetch('/my-plugin/diag', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ stage, detail }),
    keepalive: true,
  }).catch(() => {})
}

// 每个关键分支都报
report('apply-start', { hasGet: typeof ctx.get })
report('slots-ok', { hasInject: typeof slots.inject })
report('register-called', {})
report('inject-callback-fired', {})
report('slots-missing', {})
report('inject-timeout', {})
```

```js
// host.js 加一条路由
{
  method: 'POST',
  path: '/my-plugin/diag',
  handler: async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const info = JSON.parse(body || '{}')
    writeDiag(dataDir, `[client] ${info.stage} ${JSON.stringify(info.detail ?? {})}`)
    res.statusCode = 200
    res.end('ok')
  },
}
```

**这样 `boot.log` 里能看到 client 侧执行到哪一步。**

---

## 七、`cordis.patch.yml` 的正确格式

```yaml
- insert:
    - id: my-plugin            # 短名（requirement-gate 用短名）
      name: 'my-plugin-pkg'    # 包名
```

**⚠ 不要加 `config: {}`** —— 加了可能让 entry 变成 `absent`（虽然 `absent` 本身不影响 client 加载，但没必要）。

**⚠ `absent` 不是错误**：`dsh-whale-widget`、`dshmarket` 都是 `absent` 但工作正常。

---

## 八、诊断输出示例（下次对照）

### 成功的样子

```
boot.log:
  apply-start
  fs-ready
  settings-loaded
  boot-graph: 40 个 entry，我的 1 个，clientPath=C:\...\client.js
  boot-graph 结论: ✅ 扫描到了（client.js 会被加载）
  [client] apply-start {"hasGet":true}
  [client] slots-ok {"hasInject":true}
  [client] register-called {}
  [client] inject-callback-fired {}          ← 关键
```

### 失败的样子（按症状定位）

| boot.log 停在哪 | 含义 | 修法 |
| --- | --- | --- |
| 只有 `apply-start` | host 初始化早期失败 | 看堆栈（外层 catch 会写） |
| `boot-graph 结论: ❌ 没扫到` | **client.js 不会加载** | 查第二节 6 项 |
| 有 `[client] apply-start` 但没 `slots-ok` | `ctx.get('slots')` 失败 | 换 `sidebar.panellist` 或查服务名 |
| 有 `register-called` 但没 `inject-callback-fired` | slot 没准备好 | 换 slot 名（`sidebar.panellist`） |
| 有 `inject-callback-fired` 但页面没出现 | 组件渲染抛错 | 看 F12 的 React 报错 |

---

## 九、别再犯的错

| # | 错误 | 教训 |
| --- | --- | --- |
| 1 | **连着重启 6 次** | `unlag_refresh` 就能换 client 代码。**只有改 host patch 才需要重启** |
| 2 | **猜了 8 轮不验证** | **第一步就加 `clientPath` 诊断**，5 分钟定位 |
| 3 | 只看 batch 数量判断 | batch 是**多个插件打包**的，`3 script` 可能含几十个插件 |
| 4 | 以为 `absent` 是错误 | 多个正常插件都是 `absent` |
| 5 | 以为 `ctx.slots` 一定有 | 用 `ctx.get('slots') ?? ctx.slots` 两个都试 |
| 6 | 以为 `settings.section` 可用 | **没有现成插件证明它可用**，优先 `sidebar.panellist` |

---

## 十、一句话总结

**「client 侧不生效」只有两种可能：没加载，或加载了但注册失败。**
**用 `clientPath` 区分，用 `report` 定位，别猜。**
