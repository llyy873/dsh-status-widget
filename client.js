/**
 * 桌面状态胶囊 · 网页半边。
 *
 * @impl v1-full
 * @fill 完整实现（跳转接线 + 设置页注册）
 * @why  v1 核心：网页半边
 *
 * ⚠ DSH 插件 client.js 必须用 __ModuleLoader__.load 包装：
 *   window.__ModuleLoader__.load({ id, factory: (require) => {...} })
 *   裸 ESM 加载不了。React 通过 require("react") 拿。
 */

window.__ModuleLoader__.load({
  id: 'dsh-status-widget',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports

    const React = require('react')
    const h = React.createElement

    /** 轮询间隔（400ms，比 exe 的 500ms 更敏感） */
    const PENDING_POLL_MS = 400
    /** 设置页 section id（必须自己独有的） */
    const SECTION_ID = 'status-widget'

    /**
     * 诊断上报（写回宿主 boot.log）。
     *
     * ⚠ 必须在**模块级**定义，不能放在 apply() 里：
     *   SettingsPage 和 apply 是**同级兄弟函数**（都在 factory 内），
     *   放在 apply 里时 SettingsPage 看不到它 → `report is not defined`
     *   → selectTheme 第一行就抛 ReferenceError → 「点了没反应」。
     *   （这个坑踩了两次：第一次是 theme-select 诊断零记录，第二次才抓到）
     */
    const report = (stage, detail) => {
      try {
        fetch('/dsh-status-widget/diag', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stage, detail, at: Date.now() }),
          keepalive: true,
        }).catch(() => {})
      } catch { /* ignore */ }
    }

    // 全局错误捕获（任何未捕获异常都上报）
    try {
      globalThis.addEventListener?.('error', (e) => {
        report('window-error', {
          msg: String(e?.message ?? ''),
          src: String(e?.filename ?? ''),
          line: e?.lineno ?? 0,
        })
      })
      globalThis.addEventListener?.('unhandledrejection', (e) => {
        report('unhandled-rejection', { msg: String(e?.reason?.message ?? e?.reason ?? '') })
      })
    } catch { /* ignore */ }

    /**
     * ⚠ Cordis 服务依赖（不是包名）。
     *
     * 对照 dsh-diy-layout（**唯一确认能注册 settings.section 的插件**）：
     *   const inject = ["slots", "locale"]
     *
     * ⚠ 之前我写了 ['slots', 'uiWorkspace']，但 uiWorkspace 是**硬依赖**：
     *   如果它在该插件加载时还没就绪，整个 apply 会被跳过 → 设置页不出现。
     *   跳转功能改用可选访问 `ctx.get('uiWorkspace')`，不再放进 inject。
     */
    const inject = ['slots', 'locale']

    const ZH = {
      title: '悬浮窗',
      loading: '加载中…',
      loadFailed: '加载失败',
      groupSize: '尺寸与行为',
      groupColor: '状态颜色',
      groupSound: '声音',
      groupAppearance: '外观',
      collapsedHeight: '收起态高度',
      collapsedMinWidth: '收起态最小宽度',
      collapsedMaxWidth: '收起态最大宽度',
      expandedWidth: '展开态宽度',
      fontSize: '字号',
      maxRows: '展开最大行数',
      expandAnimMs: '展开动画时长',
      flashTimes: '闪烁次数',
      flashScale: '闪烁缩放',
      doneLingerMin: '完成保留时长',
      edgeEnabled: '贴边隐藏',
      sizeHint: '收起态宽度在最小/最大之间按文案长度自适应。完成保留时长到期后，完成的会话转「空闲」并从胶囊消散。闪烁次数填 0 可关闭闪烁。',
      colorLight: '浅色主题',
      colorDark: '深色主题',
      colorHint: '圆点与文字用这里的颜色。深色主题目前仅在系统深色模式下生效（待实现）。',
      theme: '视觉主题',
      themeCustom: '自定义',
      resetAll: '恢复默认',
      resetHint: '把所有设置恢复成默认值',
      resetConfirm: '确定把所有设置恢复成默认值吗？',
      blocked: '需处理',
      running: '进行中',
      done: '完成',
      idle: '空闲',
      soundEnabled: '启用声音',
      soundBlocked: '等审批音量',
      soundDone: '完成音量',
      soundError: '报错音量',
      soundHint: '导入 wav/mp3/wma（≤2MB）替代默认提示音；0% 音量 = 该档静音。导入后立刻本地试听一次。',
      audioNone: '未导入（用默认音）',
      audioImport: '导入',
      audioDelete: '删除',
      volumeSuffix: '音量',
      cornerRadius: '圆角',
      dotSize: '状态点大小',
      fontFamily: '字体',
      backdrop: '背景',
      hint: '改动约 0.5 秒后悬浮窗生效。',
      rowUnit: '行',
      px: 'px',
      ms: 'ms',
      times: '次',
      pctOfBase: '%',
      minUnit: '分',
    }

    const EN = {
      title: 'Floating Widget',
      loading: 'Loading…',
      loadFailed: 'Load failed',
      groupSize: 'Size & Behavior',
      groupColor: 'State Colors',
      groupSound: 'Sound',
      groupAppearance: 'Appearance',
      collapsedHeight: 'Collapsed height',
      collapsedMinWidth: 'Collapsed min width',
      collapsedMaxWidth: 'Collapsed max width',
      expandedWidth: 'Expanded width',
      fontSize: 'Font size',
      maxRows: 'Max rows',
      expandAnimMs: 'Expand animation',
      flashTimes: 'Flash count',
      flashScale: 'Flash scale',
      doneLingerMin: 'Done display time',
      edgeEnabled: 'Edge hiding',
      sizeHint: 'Collapsed width auto-fits between min and max. Once the done display time passes, finished sessions turn idle and fade off the capsule. Set flash count to 0 to disable flashing.',
      colorLight: 'Light theme',
      colorDark: 'Dark theme',
      colorHint: 'Dots and text use these colors. The dark palette only applies in system dark mode (not implemented yet).',
      theme: 'Visual theme',
      themeCustom: 'Custom',
      resetAll: 'Restore defaults',
      resetHint: 'Reset every setting to its default value',
      resetConfirm: 'Reset all settings to their defaults?',
      blocked: 'Blocked',
      running: 'Running',
      done: 'Done',
      idle: 'Idle',
      soundEnabled: 'Enable sound',
      soundBlocked: 'Blocked volume',
      soundDone: 'Done volume',
      soundError: 'Error volume',
      soundHint: 'Import wav/mp3/wma (max 2MB) to replace the default tone; 0% mutes that slot. Imported files play once locally right after upload.',
      audioNone: 'Not imported (default tone)',
      audioImport: 'Import',
      audioDelete: 'Remove',
      volumeSuffix: ' volume',
      cornerRadius: 'Corner radius',
      dotSize: 'Dot size',
      fontFamily: 'Font family',
      backdrop: 'Backdrop',
      hint: 'Changes apply to the widget in about 0.5s.',
      rowUnit: 'rows',
      px: 'px',
      ms: 'ms',
      times: '×',
      pctOfBase: '%',
      minUnit: 'min',
    }

    /** 当前语言的字典 */
    let dict = ZH

    /**
     * 网页半边入口。
     * @param {object} ctx
     */
    function apply(ctx) {
      // ⚠ 关键修复：不能用 `ctx.console`
      //   Cordis 是严格依赖注入（cordis/lib/index.js L1254-1257）：
      //     访问**不在 inject 里**的属性 → 抛 `cannot get property "xxx" without inject`
      //     访问**在 inject 里但未就绪**的服务 → 抛 `cannot get required service ... in inactive context`
      //
      //   我之前的 `const console = ctx.console ?? globalThis.console` 会**直接抛错**，
      //   导致 apply 第一行就中断 → 设置页永远不注册。
      //   这就是「bundle 正常、apply 不执行」的真正原因。
      //
      //   修法：一律用浏览器全局 console，不碰 ctx 上的未声明属性。
      const console = globalThis.console
      report('apply-start', {})


      // ⚠ 启动日志：确认 client 半边真的被加载了
      //   （如果控制台看不到这行，说明 client.js 根本没加载，问题在 DSH 扫描层）
      console.info('[status-widget] client 半边已加载，开始 apply')
      try {
        window.__STATUS_WIDGET_LOADED__ = true
      } catch { /* ignore */ }

      // 尝试按 locale 切字典
      // ⚠ locale 在 inject 里，所以 ctx.locale 可访问；
      //   但仍用 ctx.get 保守（get 不触发 inject 检查）
      try {
        const locale = ctx.get?.('locale')
        if (locale && typeof locale.getLocale === 'function') {
          const snap = locale.getLocale()
          const id = String(snap?.id ?? snap?.locale ?? 'zh')
          if (id.toLowerCase().startsWith('en')) dict = EN
        }
      } catch { /* 拿不到就用中文 */ }

      // ══ ① 跳转接线 ══
      let ackInFlight = false

      const pollOnce = async () => {
        if (ackInFlight) return
        ackInFlight = true
        try {
          const res = await fetch('/dsh-status-widget/pending', { credentials: 'include' })
          if (res.status === 204 || !res.ok) return

          const cmd = await res.json()
          if (!cmd || !cmd.sessionId) return

          report('poll-got-cmd', { seq: cmd.seq, sid: String(cmd.sessionId).slice(-8) })

          // 切会话
          // ⚠ 不能用 `ctx.uiWorkspace`：它不在 inject 里，Cordis 会抛
          //   `cannot get property "uiWorkspace" without inject`
          //   只能用 ctx.get（get 不触发 inject 检查，拿不到返回 undefined）
          try {
            const uiWorkspace = ctx.get?.('uiWorkspace')
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
              uiWorkspace.openSession(cmd.sessionId)
              report('openSession-ok', { sid: String(cmd.sessionId).slice(-8) })
              console.info('[status-widget] 已跳转到', cmd.sessionId)
            } else {
              report('uiWorkspace-missing', { has: !!uiWorkspace })
              console.warn('[status-widget] uiWorkspace 不可用，只唤窗口不切会话')
            }
          } catch (error) {
            report('openSession-throw', { msg: String(error?.message ?? error) })
            console.warn('[status-widget] openSession 失败:', error)
          }

          // ack（无论切成功与否都要 ack）
          try {
            await fetch('/dsh-status-widget/ack', {
              method: 'POST',
              credentials: 'include',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ seq: cmd.seq }),
            })
            report('ack-ok', { seq: cmd.seq })
          } catch (error) {
            report('ack-fail', { msg: String(error?.message ?? error) })
            console.warn('[status-widget] ack 失败:', error)
          }
        } catch {
          // 网络失败静默（下一轮再试）
        } finally {
          ackInFlight = false
        }
      }

      // 定时器：优先用官方 ctx.timer，降级到原生 setInterval
      const timer = ctx.get?.('timer')
      if (timer && typeof timer.interval === 'function') {
        ctx.effect(() => timer.interval(pollOnce, PENDING_POLL_MS))
      } else {
        const handle = setInterval(pollOnce, PENDING_POLL_MS)
        ctx.effect(() => () => clearInterval(handle))
      }

      // ══ ② 设置页注册（A+B 双保险）══
      //
      // 官方权威写法（references/practices.md L36）：
      //   ctx.slots.inject(ownerKey, () => ctx.slots.register(...))
      //
      // ⚠ 为什么用 ctx.slots 而不是 ctx.get('slots')：
      //   4 个能工作的插件（dsh-diy-layout / dsh-mcp-connector / dsh-windows-mcp /
      //   dsh-archive-manager）**全部**用 ctx.slots。官方文档也只写 ctx.slots。
      //
      // ⚠ A+B 双保险：
      //   A = ctx.slots.inject(...)  —— 等 slot 声明后才注册（官方推荐，diy-layout 用法）
      //   B = ctx.slots.register(...) 直接注册 + try/catch —— 立即注册（archive-manager 用法）
      //   如果 A 的回调 2 秒内没触发（slot 没声明），退回 B。
      //
      // ⚠ 每个能力独立 try/catch：一个失败不影响另一个。
      try {
        registerSettings(ctx, console)
      } catch (error) {
        console.error('[status-widget] 设置页注册失败（不影响胶囊本体）', error)
      }
    }

    /**
     * 设置页的错误边界。
     *
     * ⚠ 为什么需要：DSH 设置页里组件抛错时**只显示空白**，错误被 React 吞掉，
     *   看不到任何信息。这个边界把错误变成可见的红色文字，方便排查。
     *
     * ⚠ 用 class 而不是函数组件：React 的错误边界只支持 class。
     */
    class SettingsBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null, info: null }
      }

      static getDerivedStateFromError(error) {
        return { error }
      }

      componentDidCatch(error, info) {
        // 同时打控制台，方便 F12 看
        // eslint-disable-next-line no-console
        console.error('[status-widget] 设置页渲染抛错:', error, info)
        this.setState({ info: String(info?.componentStack ?? '') })
      }

      render() {
        if (this.state.error) {
          return h(
            'div',
            { style: { padding: 24, color: '#c00', fontFamily: 'monospace', fontSize: 12 } },
            h('div', { style: { fontWeight: 600, marginBottom: 8 } }, '设置页渲染失败'),
            h('div', null, String(this.state.error?.message ?? this.state.error)),
            this.state.info
              ? h('pre', { style: { marginTop: 12, whiteSpace: 'pre-wrap', opacity: 0.7 } }, this.state.info)
              : null,
          )
        }
        return this.props.children
      }
    }

    /**
     * 设置页的包装组件（**模块级单例**）。
     *
     * ⚠ 为什么必须是模块级常量而不是每次 `withBoundary(ctx)` 新建函数：
     *   React 按「组件函数引用」识别组件类型。如果每次 register 都返回一个新函数，
     *   React 会把它当成**不同组件** → 卸载重挂 → hook 顺序错乱
     *   → React error #310（Rendered more hooks than during the previous render）。
     *
     *   所以组件函数只创建一次；ctx 通过模块级变量传入（apply 时赋值）。
     */
    let settingsCtx = null

    function SettingsSectionEntry(props = {}) {
      return h(SettingsBoundary, null, h(SettingsPage, { ...props, ctx: settingsCtx }))
    }

    /**
     * 注册设置页到 `settings.section`（A+B 双保险）。
     *
     * @param {object} ctx Cordis 上下文
     * @param {object} console 日志器
     */
    function registerSettings(ctx, console) {
      const slots = ctx.slots
      if (slots === undefined || typeof slots.register !== 'function') {
        console.error('[status-widget] ctx.slots 不可用，设置页不会出现')
        return
      }

      // ⚠ 把 ctx 存到模块级变量，供模块级组件 SettingsSectionEntry 使用
      //   （组件函数不能每次新建，否则 React 会重挂 → error #310）
      settingsCtx = ctx

      // ── A：官方推荐写法，等 slot 声明 ──
      let injectedA = false
      try {
        slots.inject('settings.section', () => {
          injectedA = true
          console.info('[status-widget] A 策略：settings.section 已声明，开始注册')
          return slots.register(
            {
              name: 'settings.section',
              id: SECTION_ID,
              order: 17,
              label: () => dict.title,
            },
            SettingsSectionEntry,
          )
        })
      } catch (error) {
        console.warn('[status-widget] A 策略抛错，稍后走 B', error)
      }

      // ── B：2 秒后 A 没触发，直接注册 ──
      window.setTimeout(() => {
        if (injectedA) return
        try {
          const off = slots.register(
            {
              name: 'settings.section',
              id: SECTION_ID,
              order: 17,
              label: () => dict.title,
            },
            SettingsSectionEntry,
          )
          console.info('[status-widget] B 策略：直接注册成功（A 未触发）')
          // 注册成功才需要清理函数
          if (typeof ctx.effect === 'function' && typeof off === 'function') {
            ctx.effect(() => off)
          }
        } catch (error) {
          console.error('[status-widget] B 策略也失败，设置页无法注册', error)
        }
      }, 2000)
    }

    /**
     * 侧栏图标（内联 SVG，不 require 任何 UI 包）。
     *
     * 形状：一个胶囊 + 状态点，呼应悬浮窗本体。
     */
    function SettingsIcon({ size = 16, active = false }) {
      const color = active ? 'currentColor' : 'currentColor'
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          fill: 'none',
          xmlns: 'http://www.w3.org/2000/svg',
          'aria-hidden': 'true',
          style: { opacity: active ? 1 : 0.75 },
        },
        // 胶囊外框
        h('rect', {
          x: 1.5, y: 5, width: 13, height: 6, rx: 3,
          stroke: color, strokeWidth: 1.5, fill: 'none',
        }),
        // 状态点
        h('circle', { cx: 4.5, cy: 8, r: 1.3, fill: color }),
        // 文字条
        h('rect', {
          x: 7.5, y: 7.2, width: 4.5, height: 1.6, rx: 0.8,
          fill: color, opacity: 0.5,
        }),
      )
    }

    // ══ 设置页组件 ═══════════════════════════════════════


    // ══════════════════════════════════════════════════════════════
    //  [1] 设置页主体
    //  SettingsPage（React 组件）+ SettingsIcon + registerSettings
    // ══════════════════════════════════════════════════════════════
    function SettingsPage(props) {
      const ctx = props.ctx
      const [settings, setSettings] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState(null)
      // 主题预设（从 GET /themes 拉，用于「选主题=写入预设值」）
      const [themePresets, setThemePresets] = React.useState(null)
      // 三档音频文件名（从 GET /audio 拉）
      const [audioFiles, setAudioFiles] = React.useState(null)

      // 读主题预设 + 当前音频文件（各一次）
      React.useEffect(() => {
        let cancelled = false
        void (async () => {
          try {
            const res = await fetch('/dsh-status-widget/themes', { credentials: 'include' })
            if (res.ok) {
              const value = await res.json()
              if (!cancelled) setThemePresets(value ?? null)
            }
          } catch { /* 拿不到就退回只改 theme 名 */ }
          try {
            const res2 = await fetch('/dsh-status-widget/audio', { credentials: 'include' })
            if (res2.ok) {
              const value2 = await res2.json()
              if (!cancelled) setAudioFiles(value2 ?? null)
            }
          } catch { /* 忽略 */ }
        })()
        return () => { cancelled = true }
      }, [])

      /** 音频导入/删除后更新本地状态。 */
      const setAudioFile = React.useCallback((slot, name) => {
        setAudioFiles(prev => ({ ...(prev ?? {}), [slot]: name }))
      }, [])

      // 读设置
      React.useEffect(() => {
        let cancelled = false
        void (async () => {
          try {
            const res = await fetch('/dsh-status-widget/settings', { credentials: 'include' })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const value = await res.json()
            if (!cancelled) { setSettings(value); setLoading(false) }
          } catch (err) {
            if (!cancelled) { setError(String(err)); setLoading(false) }
          }
        })()
        return () => { cancelled = true }
      }, [])

      // 字段级 patch（不整份覆盖）
      const patch = React.useCallback(async (partial) => {
        setSettings(prev => deepMerge(prev ?? {}, partial))
        try {
          await fetch('/dsh-status-widget/settings', {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(partial),
          })
        } catch (err) {
          console.warn('[status-widget] 保存失败:', err)
        }
      }, [])

      /**
       * 恢复全部默认值（DELETE /settings → 宿主写 DEFAULT_SETTINGS）。
       */
      const resetAll = React.useCallback(async () => {
        if (!globalThis.confirm?.(dict.resetConfirm)) return
        try {
          const res = await fetch('/dsh-status-widget/settings', {
            method: 'DELETE',
            credentials: 'include',
          })
          if (res.ok) {
            const value = await res.json()
            setSettings(value ?? {})
          } else {
            console.warn('[status-widget] 恢复默认失败:', res.status)
          }
        } catch (err) {
          console.warn('[status-widget] 恢复默认失败:', err)
        }
      }, [])

      if (loading) {
        return h('div', { style: { padding: 32, opacity: 0.6 } }, dict.loading)
      }
      if (error) {
        return h('div', { style: { padding: 32, color: '#c00' } }, `${dict.loadFailed}: ${error}`)
      }

      const s = settings ?? {}
      const collapsed = s.collapsed ?? {}
      const expanded = s.expanded ?? {}
      const appearance = s.appearance ?? {}
      const colorsLight = s.colors?.light ?? {}
      const colorsDark = s.colors?.dark ?? {}
      const sound = s.sound ?? {}
      const flashCfg = s.flash ?? {}
      const edgeCfg = s.edge ?? {}
      const doneLingerMin = Math.round((s.doneLingerMs ?? 120000) / 60000)

      /**
       * 改外观单项：同时判断主题是否该变「自定义」。
       *
       * ⚠ 文档 §58：选主题后手改任一项 → 下拉框变「自定义」。
       *   改回预设值时保持原主题。
       *
       * ⚠ client.js 是 __ModuleLoader__ 包装，不能 import lib/core/theme.js，
       *   所以预设从 GET /themes 拉，判断逻辑在本地（很简单，不值得重复太多）。
       */
      const setAppearance = (patchAppearance) => {
        const curTheme = s.theme ?? 'macos'
        const preset = themePresets?.[curTheme]
        let nextTheme = 'custom'

        if (preset && preset.appearance) {
          let same = true
          for (const key of Object.keys(patchAppearance)) {
            if (patchAppearance[key] !== preset.appearance[key]) { same = false; break }
          }
          if (same) nextTheme = curTheme
        }

        patch({ appearance: patchAppearance, theme: nextTheme })
      }

      /**
       * 选主题：**服务端一步到位**（POST /theme，服务端算 patch 并写盘）。
       *
       * ⚠ 之前是 client 拉预设自己拼 patch，一旦拉取或本地逻辑出问题就「点了没反应」。
       *   现在只需传名字，服务端应用预设并返回完整 settings。
       */
      const selectTheme = async (name) => {
        report('theme-select', { name })
        try {
          const res = await fetch('/dsh-status-widget/theme', {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name }),
          })
          if (res.ok) {
            const value = await res.json()
            if (value && typeof value === 'object') setSettings(value)
            report('theme-ok', { name })
            return
          }
          const body = await res.json().catch(() => ({}))
          report('theme-fail', { name, status: res.status, msg: body?.message ?? '' })
        } catch (error) {
          report('theme-throw', { name, msg: String(error?.message ?? error) })
        }

        // 兜底：直接改 theme 名（外观不变但至少名字对）
        patch({ theme: name })
      }

      return h('div', {
        style: {
          // ⚠ main 面板没有内边距，自己加
          padding: '24px 28px',
          maxWidth: 760,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        },
      },

        // ── 组 1：尺寸与行为 ──
        group(dict.groupSize, [
          stepper(dict.collapsedHeight, collapsed.height ?? 32, 24, 48, dict.px,
            v => patch({ collapsed: { height: v } })),
          stepper(dict.collapsedMinWidth, collapsed.minWidth ?? 120, 100, 240, dict.px,
            v => patch({ collapsed: { minWidth: v } })),
          stepper(dict.collapsedMaxWidth, collapsed.maxWidth ?? 260, 160, 400, dict.px,
            v => patch({ collapsed: { maxWidth: v } })),
          stepper(dict.expandedWidth, expanded.width ?? 320, 240, 800, dict.px,
            v => patch({ expanded: { width: v } })),
          stepper(dict.maxRows, expanded.maxRows ?? 5, 1, 20, dict.rowUnit,
            v => patch({ expanded: { maxRows: v } })),
          stepper(dict.fontSize, s.fontSize ?? 15, 10, 22, dict.px,
            v => patch({ fontSize: v })),
          stepper(dict.expandAnimMs, expanded.animMs ?? 200, 0, 500, dict.ms,
            v => patch({ expanded: { animMs: v } })),
          stepper(dict.flashTimes, flashCfg.times ?? 10, 0, 30, dict.times,
            v => patch({ flash: { times: v } })),
          stepper(dict.flashScale, Math.round((flashCfg.scale ?? 1.04) * 100), 100, 110, dict.pctOfBase,
            v => patch({ flash: { scale: v / 100 } })),
          stepper(dict.doneLingerMin, doneLingerMin, 1, 60, dict.minUnit,
            v => patch({ doneLingerMs: v * 60000 })),
          toggle(dict.edgeEnabled, edgeCfg.enabled !== false,
            v => patch({ edge: { enabled: v } })),
          hint(dict.sizeHint),
        ]),

        // ── 组 2：状态颜色（浅色 + 深色）──
        group(dict.groupColor, [
          h('div', { style: SUBHEAD }, dict.colorLight),
          colorRow(dict.blocked, colorsLight.blocked ?? '#E8A33D', v => patch({ colors: { light: { blocked: v } } })),
          colorRow(dict.running, colorsLight.running ?? '#2EA043', v => patch({ colors: { light: { running: v } } })),
          colorRow(dict.done, colorsLight.done ?? '#D93F36', v => patch({ colors: { light: { done: v } } })),
          colorRow(dict.idle, colorsLight.idle ?? '#B8B8B8', v => patch({ colors: { light: { idle: v } } })),
          h('div', { style: SUBHEAD }, dict.colorDark),
          colorRow(dict.blocked, colorsDark.blocked ?? '#F0B44A', v => patch({ colors: { dark: { blocked: v } } })),
          colorRow(dict.running, colorsDark.running ?? '#3FB950', v => patch({ colors: { dark: { running: v } } })),
          colorRow(dict.done, colorsDark.done ?? '#F0655B', v => patch({ colors: { dark: { done: v } } })),
          colorRow(dict.idle, colorsDark.idle ?? '#6E6E6E', v => patch({ colors: { dark: { idle: v } } })),
          hint(dict.colorHint),
        ]),

        // ── 组 3：声音 ──
        group(dict.groupSound, [
          toggle(dict.soundEnabled, sound.enabled !== false, v => patch({ sound: { enabled: v } })),

          // 每档：音频文件（导入/删除）+ 音量
          audioRow(dict.soundBlocked, 'blocked', audioFiles?.blocked ?? sound.blocked?.audio ?? null, v => setAudioFile('blocked', v)),
          volumeRow(dict.soundBlocked + dict.volumeSuffix, sound.blocked?.volume ?? 0.6,
            v => patch({ sound: { blocked: { volume: v } } }), sound.enabled === false),

          audioRow(dict.soundDone, 'done', audioFiles?.done ?? sound.done?.audio ?? null, v => setAudioFile('done', v)),
          volumeRow(dict.soundDone + dict.volumeSuffix, sound.done?.volume ?? 0.6,
            v => patch({ sound: { done: { volume: v } } }), sound.enabled === false),

          audioRow(dict.soundError, 'error', audioFiles?.error ?? sound.error?.audio ?? null, v => setAudioFile('error', v)),
          volumeRow(dict.soundError + dict.volumeSuffix, sound.error?.volume ?? 0.6,
            v => patch({ sound: { error: { volume: v } } }), sound.enabled === false),

          hint(dict.soundHint),
        ]),

        // ── 组 4：外观 ──
        group(dict.groupAppearance, [
          selectRow(dict.theme, s.theme ?? 'macos',
            [
              ['macos', 'macOS'],
              ['default', 'Default'],
              ['minimal', 'Minimal'],
              ['custom', dict.themeCustom],
            ],
            v => selectTheme(v)),
          // ⚠ 下拉框在某些面板里不好操作，另给一排按钮（点了立刻应用）
          themeButtons(selectTheme),
          textRow(dict.fontFamily, appearance.fontFamily ?? 'Segoe UI',
            v => setAppearance({ fontFamily: v })),
          stepper(dict.cornerRadius, appearance.cornerRadius ?? 16, 0, 24, dict.px,
            v => setAppearance({ cornerRadius: v })),
          stepper(dict.dotSize, appearance.dotSize ?? 6, 4, 12, dict.px,
            v => setAppearance({ dotSize: v })),
          selectRow(dict.backdrop, appearance.backdrop ?? 'acrylic',
            [['acrylic', 'Acrylic'], ['mica', 'Mica'], ['solid', 'Solid']],
            v => setAppearance({ backdrop: v })),
          hint(dict.hint),
        ]),

        // ── 恢复默认 ──
        h('div', { style: { padding: '18px 0 8px', display: 'flex', alignItems: 'center', gap: 12 } },
          h('button', {
            type: 'button',
            onClick: resetAll,
            style: {
              padding: '7px 16px',
              fontSize: 13,
              borderRadius: 8,
              border: '1px solid var(--dsw-alias-border-l2, #ddd)',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
            },
          }, dict.resetAll),
          h('span', { style: { fontSize: 12, opacity: 0.55 } }, dict.resetHint),
        ),
      )
    }

    // ══ 控件（抄官方样式，行内 style 避免 CSS 注入）════════

    const ROW = {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '14px 0',
      borderBottom: '0.5px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08))',
    }
    const ROW_TEXT = { flex: 1, minWidth: 0, fontSize: 14, color: 'var(--dsw-alias-label-primary, #222)' }
    /** 分组内的小标题（如「浅色」「深色」） */
    const SUBHEAD = {
      padding: '14px 0 6px',
      fontSize: 12,
      fontWeight: 600,
      letterSpacing: 0.3,
      opacity: 0.55,
      color: 'var(--dsw-alias-label-primary, #222)',
    }
    const GROUP = { display: 'flex', flexDirection: 'column', padding: '8px 0 16px' }
    const GROUP_TITLE = {
      margin: '0 0 4px',
      fontSize: 14,
      fontWeight: 600,
      color: 'var(--dsw-alias-label-primary, #222)',
    }
    const BTN = {
      width: 26,
      height: 26,
      border: 'none',
      borderRadius: 6,
      background: 'var(--dsw-alias-bg-layer-1, #f2f2f2)',
      color: 'var(--dsw-alias-label-primary, #222)',
      cursor: 'pointer',
      fontSize: 15,
      lineHeight: 1,
    }
    const VALUE = {
      minWidth: 32,
      textAlign: 'center',
      fontSize: 14,
      fontVariantNumeric: 'tabular-nums',
      color: 'var(--dsw-alias-label-primary, #222)',
    }
    const INPUT = {
      height: 30,
      padding: '0 8px',
      border: '1px solid var(--dsw-alias-border-l2, #ddd)',
      borderRadius: 6,
      background: 'var(--dsw-alias-bg-layer-1, #fff)',
      color: 'var(--dsw-alias-label-primary, #222)',
      fontSize: 13,
      boxSizing: 'border-box',
    }


    // ══════════════════════════════════════════════════════════════
    //  [2] 设置页 · 布局工具
    //  group / hint / stepper（拼装设置页的小工具）
    // ══════════════════════════════════════════════════════════════
    function group(title, children) {
      return h('section', { style: GROUP, key: title },
        h('h3', { style: GROUP_TITLE }, title),
        ...children,
      )
    }

    function hint(text) {
      return h('p', {
        key: text,
        style: { margin: '6px 0 0', fontSize: 12, lineHeight: '18px', opacity: 0.6 },
      }, text)
    }

    /**
     * 数字步进器（− 数字 +）。
     *
     * ⚠ 长按连续调整：单击 ±1，按住 400ms 后每 80ms 连续 ±1，
     *   避免"字号从 10 调到 22 要点 12 次"。
     * ⚠ 用 React 组件（内部有 useState/useRef/timer），不能是普通函数。
     */
    function Stepper({ label, value, min, max, unit, onChange }) {
      const holdRef = React.useRef(null)
      const repeatRef = React.useRef(null)

      const stop = React.useCallback(() => {
        if (holdRef.current) { clearTimeout(holdRef.current); holdRef.current = null }
        if (repeatRef.current) { clearInterval(repeatRef.current); repeatRef.current = null }
      }, [])

      React.useEffect(() => stop, [stop])

      const step = (dir) => {
        const next = Math.max(min, Math.min(max, value + dir))
        if (next !== value) onChange(next)
      }

      const startHold = (dir) => {
        step(dir)
        holdRef.current = setTimeout(() => {
          repeatRef.current = setInterval(() => step(dir), 80)
        }, 400)
      }

      return h('div', { style: ROW, key: label },
        h('div', { style: ROW_TEXT }, label),
        h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
          h('button', {
            type: 'button',
            style: { ...BTN, opacity: value <= min ? 0.35 : 1 },
            disabled: value <= min,
            onMouseDown: () => startHold(-1),
            onMouseUp: stop,
            onMouseLeave: stop,
            onClick: () => {},   // 按下已处理，避免重复
          }, '−'),
          h('span', { style: VALUE }, String(value)),
          h('button', {
            type: 'button',
            style: { ...BTN, opacity: value >= max ? 0.35 : 1 },
            disabled: value >= max,
            onMouseDown: () => startHold(1),
            onMouseUp: stop,
            onMouseLeave: stop,
            onClick: () => {},
          }, '+'),
          h('span', { style: { fontSize: 12, opacity: 0.6, minWidth: 16 } }, unit),
        ),
      )
    }

    /** 生成步进器元素（供 group 用）。 */
    function stepper(label, value, min, max, unit, onChange) {
      return h(Stepper, { key: label, label, value, min, max, unit, onChange })
    }

    /**
     * 颜色行（**React 组件**）。
     *
     * ⚠ 必须是独立组件，不能是「返回元素的普通函数」：
     *   它内部用了 useState + useEffect。如果它作为普通函数被 SettingsPage 调用，
     *   这些 hook 就挂到 SettingsPage 上，被调用 4 次 → 8 个 hook 混入父组件，
     *   渲染路径一变（loading → 内容）就触发 React error #310
     *   （Rendered more hooks than during the previous render）。
     *
     *   做成组件后，hook 属于组件自己，数量恒定。
     */
    function ColorRow({ label, value, onChange }) {
      const [draft, setDraft] = React.useState(value)
      React.useEffect(() => { setDraft(value) }, [value])

      const commit = (v) => {
        if (/^#[0-9a-fA-F]{6}$/.test(v)) onChange(v.toUpperCase())
        else setDraft(value)
      }

      return h('div', { style: ROW },
        h('div', { style: ROW_TEXT }, label),
        h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
          h('input', {
            type: 'color',
            value,
            onChange: e => onChange(e.target.value.toUpperCase()),
            style: { width: 32, height: 30, padding: 2, border: '1px solid var(--dsw-alias-border-l2, #ddd)', borderRadius: 6, cursor: 'pointer', background: 'transparent' },
          }),
          h('input', {
            type: 'text',
            value: draft,
            maxLength: 7,
            spellCheck: false,
            onChange: e => setDraft(e.target.value),
            onBlur: e => commit(e.target.value),
            onKeyDown: e => {
              // IME 保护：中文输入中不提交
              if (e.nativeEvent?.isComposing) return
              if (e.key === 'Enter') { e.currentTarget?.blur?.() }
            },
            style: { width: 78, height: 30, padding: '0 8px', fontFamily: 'monospace', fontSize: 12, border: '1px solid var(--dsw-alias-border-l2, #ddd)', borderRadius: 6, background: 'transparent', color: 'inherit' },
          }),
        ),
      )
    }

    /** 生成颜色行的元素（供 group 用）。 */
    function colorRow(label, value, onChange) {
      return h(ColorRow, { key: label, label, value, onChange })
    }

    /**
     * 音量行（**React 组件**）。
     *
     * ⚠ 必须是独立组件（同 ColorRow）：它内部用 useState/useRef/useEffect，
     *   作为普通函数调用会把 hook 挂到 SettingsPage 上 → React #310。
     *
     * ⚠ 拖滑杆时只更新本地显示，停手 400ms 才提交（patch 无防抖，
     *   不防抖会每像素发一次 POST）。
     */

    // ══════════════════════════════════════════════════════════════
    //  [3] 设置页 · 音量与颜色行
    //  VolumeRow / ColorRow（React 组件 + 轻量包装）
    // ══════════════════════════════════════════════════════════════
    function VolumeRow({ label, value, onChange, muted }) {
      const [local, setLocal] = React.useState(value)
      const timerRef = React.useRef(null)

      React.useEffect(() => { setLocal(value) }, [value])

      // 卸载时清定时器
      React.useEffect(() => () => {
        if (timerRef.current) clearTimeout(timerRef.current)
      }, [])

      const pct = Math.round((Number(local) || 0) * 100)

      const handle = (next) => {
        setLocal(next)
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => { onChange(next) }, 400)
      }

      return h('div', { style: { ...ROW, opacity: muted ? 0.45 : 1 } },
        h('div', { style: ROW_TEXT }, label),
        h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 190 } },
          h('input', {
            type: 'range',
            min: 0,
            max: 100,
            step: 5,
            value: pct,
            disabled: !!muted,
            onChange: e => handle(Number(e.target.value) / 100),
            style: { flex: 1, minWidth: 120, accentColor: 'var(--dsw-alias-brand-primary, #111)' },
          }),
          h('span', { style: { ...VALUE, minWidth: 42, textAlign: 'right' } }, pct === 0 ? '静音' : pct + '%'),
        ),
      )
    }

    /** 生成音量行的元素（供 group 用）。 */
    function volumeRow(label, value, onChange, muted) {
      return h(VolumeRow, { key: label, label, value, onChange, muted })
    }

    /**
     * 音频行（**React 组件**）：文件名 + 导入/试听/删除。
     *
     * ⚠ 独立组件（同 ColorRow/VolumeRow）：内部用 useState/useRef → 必须
     *   通过 h(AudioRow, props) 调用，不能当普通函数调（否则 React #310）。
     *
     * 上传协议（不用 multipart，省解析）：
     *   POST /audio?slot=done, header x-filename, body = 原始二进制
     */

    // ══════════════════════════════════════════════════════════════
    //  [4] 设置页 · 音频行
    //  AudioRow：导入/删除/试听 + 音量（含 React 组件 + 包装）
    // ══════════════════════════════════════════════════════════════
    function AudioRow({ label, slot, currentName, onChanged, dict }) {
      const [busy, setBusy] = React.useState(false)
      const [err, setErr] = React.useState(null)
      const [localName, setLocalName] = React.useState(currentName ?? null)
      const inputRef = React.useRef(null)
      const audioRef = React.useRef(null)

      React.useEffect(() => { setLocalName(currentName ?? null) }, [currentName])

      const upload = async (file) => {
        if (!file) return
        setBusy(true)
        setErr(null)
        try {
          // ⚠ HTTP header 只能是 ISO-8859-1，中文文件名直接放会抛
          //   "String contains non ISO-8859-1 code point"
          //   所以用 encodeURIComponent 编码，服务端 decodeURIComponent 还原。
          const encodedName = encodeURIComponent(file.name)

          const res = await fetch(`/dsh-status-widget/audio?slot=${slot}`, {
            method: 'POST',
            credentials: 'include',
            headers: {
              'x-filename': encodedName,
              'content-type': 'application/octet-stream',
            },
            body: file,
          })
          const body = await res.json().catch(() => ({}))
          if (!res.ok) {
            setErr(body?.message ?? `HTTP ${res.status}`)
            return
          }
          setLocalName(body.filename ?? null)
          onChanged?.(body.filename ?? null)
          // 本地试听（不依赖服务端拉流）
          try {
            if (audioRef.current) { audioRef.current.pause() }
            const url = URL.createObjectURL(file)
            const au = new Audio(url)
            audioRef.current = au
            au.volume = 0.6
            void au.play().catch(() => {})
            au.onended = () => URL.revokeObjectURL(url)
          } catch { /* 试听失败不影响导入 */ }
        } catch (e) {
          setErr(String(e?.message ?? e))
        } finally {
          setBusy(false)
        }
      }

      const remove = async () => {
        setBusy(true)
        setErr(null)
        try {
          const res = await fetch(`/dsh-status-widget/audio?slot=${slot}`, {
            method: 'DELETE',
            credentials: 'include',
          })
          if (!res.ok) {
            const body = await res.json().catch(() => ({}))
            setErr(body?.message ?? `HTTP ${res.status}`)
            return
          }
          setLocalName(null)
          onChanged?.(null)
        } catch (e) {
          setErr(String(e?.message ?? e))
        } finally {
          setBusy(false)
        }
      }

      const btnStyle = {
        padding: '4px 10px',
        fontSize: 12,
        borderRadius: 6,
        border: '1px solid var(--dsw-alias-border-l2, #ddd)',
        background: 'transparent',
        color: 'inherit',
        cursor: busy ? 'default' : 'pointer',
        opacity: busy ? 0.5 : 1,
      }

      return h('div', { style: { ...ROW, flexDirection: 'column', alignItems: 'stretch', gap: 6 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('div', { style: ROW_TEXT }, label),
          h('span', { style: { fontSize: 12, opacity: 0.65, marginRight: 6 } },
            localName ?? dict.audioNone),
          h('input', {
            type: 'file',
            accept: '.wav,.mp3,.wma,audio/*',
            ref: inputRef,
            style: { display: 'none' },
            onChange: e => {
              const f = e.target.files?.[0]
              e.target.value = ''
              void upload(f)
            },
          }),
          h('button', { type: 'button', style: btnStyle, disabled: busy,
            onClick: () => inputRef.current?.click?.() }, dict.audioImport),
          localName
            ? h('button', { type: 'button', style: btnStyle, disabled: busy, onClick: remove }, dict.audioDelete)
            : null,
        ),
        err ? h('div', { style: { fontSize: 12, color: '#c00' } }, err) : null,
      )
    }

    /** 生成音频行的元素。 */
    function audioRow(label, slot, currentName, onChanged) {
      return h(AudioRow, { key: slot, label, slot, currentName, onChanged, dict })
    }

    /**
     * 主题快捷按钮组（一排，点了立刻应用）。
     *
     * ⚠ 不依赖 <select>：某些环境里受控 select 的事件不可靠，
     *   用按钮更直接（用户反馈「下拉框切换不了」）。
     *
     * ⚠ 做成**独立组件**（内部 useState）：点击后立刻显示「已点击 xxx」，
     *   这样能一眼看出事件是否被接收（比看日志快）。
     */

    // ══════════════════════════════════════════════════════════════
    //  [5] 设置页 · 主题按钮
    //  ThemeButtons（深色/浅色/跟随系统）
    // ══════════════════════════════════════════════════════════════
    function ThemeButtons(props) {
      const { onSelect } = props
      const [last, setLast] = React.useState(null)

      const themes = [
        ['macos', 'macOS'],
        ['default', 'Default'],
        ['minimal', 'Minimal'],
      ]
      const btnStyle = {
        padding: '6px 14px',
        fontSize: 13,
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2, #ddd)',
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'inherit',
        cursor: 'pointer',
      }

      return h('div', { style: { ...ROW, flexDirection: 'column', alignItems: 'stretch', gap: 6 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('div', { style: ROW_TEXT }, '一键套用'),
          h('div', { style: { display: 'inline-flex', gap: 8 } },
            themes.map(([v, label]) => h('button', {
              key: v,
              type: 'button',
              style: btnStyle,
              onClick: () => {
                setLast(v)
                onSelect(v)
              },
            }, label)),
          ),
        ),
        last
          ? h('div', { style: { fontSize: 12, opacity: 0.6 } }, `已点击：${last}`)
          : null,
      )
    }

    function themeButtons(onSelect) {
      return h(ThemeButtons, { key: 'themeButtons', onSelect })
    }

    function toggle(label, checked, onChange) {
      return h('div', { style: ROW, key: label },
        h('div', { style: ROW_TEXT }, label),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          onClick: () => onChange(!checked),
          style: {
            position: 'relative',
            width: 44,
            height: 24,
            padding: 0,
            border: 'none',
            borderRadius: 12,
            cursor: 'pointer',
            background: checked ? 'var(--dsw-alias-brand-primary, #4a6cf7)' : 'var(--dsw-alias-bg-layer-2, #ddd)',
            transition: 'background .15s',
          },
        }, h('span', {
          style: {
            position: 'absolute',
            top: 3,
            left: checked ? 23 : 3,
            width: 18,
            height: 18,
            borderRadius: '50%',
            background: '#fff',
            transition: 'left .15s',
            boxShadow: '0 1px 3px rgba(0,0,0,.2)',
          },
        })),
      )
    }

    function textRow(label, value, onChange) {
      return h('div', { style: ROW, key: label },
        h('div', { style: ROW_TEXT }, label),
        h('input', {
          type: 'text',
          key: value,              // 外部值变了重置
          defaultValue: value,     // 非受控
          spellCheck: false,
          autoComplete: 'off',
          maxLength: 200,
          onBlur: e => onChange(e.currentTarget.value),
          onKeyDown: e => {
            // IME 保护（中文输入法打拼音时回车不能误提交）
            if (e.nativeEvent?.isComposing || e.nativeEvent?.keyCode === 229) return
            if (e.key === 'Enter') e.currentTarget.blur()
          },
          style: { ...INPUT, width: 200 },
        }),
      )
    }

    function selectRow(label, value, options, onChange) {
      return h('div', { style: ROW, key: label },
        h('div', { style: ROW_TEXT }, label),
        h('select', {
          value,
          onChange: e => onChange(e.target.value),
          style: { ...INPUT, cursor: 'pointer' },
        }, options.map(([v, text]) => h('option', { key: v, value: v }, text))),
      )
    }

    /** 深合并（乐观更新用） */

    // ══════════════════════════════════════════════════════════════
    //  [6] 工具函数
    //  deepMerge / toggle / textRow / selectRow
    // ══════════════════════════════════════════════════════════════
    function deepMerge(base, partial) {
      const out = { ...base }
      for (const [k, v] of Object.entries(partial ?? {})) {
        if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') {
          out[k] = deepMerge(out[k], v)
        } else {
          out[k] = v
        }
      }
      return out
    }

    module.exports = { name: 'dsh-status-widget', apply, inject }
    return module.exports
  },
})
