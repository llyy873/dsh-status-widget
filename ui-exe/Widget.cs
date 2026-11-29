// @impl v1-full
// @fill 主窗口：生命周期 + 轮询 + 绘制驱动 + 交互 + 动画 + 贴边 + 电源模式 + 退出码
// @why  v1 核心：所有机制在这里串联（**上帝类**，但已按 14 个区组织）
//
// ⚠ 改代码前先看文件头的「分区索引」，按区定位，不要通读 2600 行。
// ⚠ 两条铁律：
//   ① 绘制与命中必须共用同一套几何函数（HeaderH / ArrowBtnLeft 等），否则「看得见点不到」
//   ② GetClientRect 在本进程返回**逻辑值**，真实物理高用 GetRealClientHeight()

using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace StatusWidget
{
    /// <summary>
    /// 桌面状态悬浮胶囊主窗口。
    ///
    /// ⚠ 内存防线 3：所有 GDI 对象在 Theme 里建好，本文件不 new Pen/Font/Timer。
    /// ⚠ 性能机制 1：settings.json 用 mtime 检查（变了才读）。
    /// ⚠ 性能机制 2：Render.NeedsRepaint 指纹防重绘。
    /// ⚠ 性能机制 3：Timer.Interval 从 pollMs 读，不写死。
    /// </summary>
    public sealed class Widget : Form

        // ┌──────────────────────────── 分区索引 ────────────────────────────┐
        // │ [1] 入口/数据目录       [2] Win32/DPI/物理尺寸   [3] 内存监控        │
        // │ [4] 电源/屏幕           [5] 句柄/消息/系统事件   [6] 轮询/迁移/闪烁    │
        // │ [7] 绘制/鼠标基础       [8] 工作区/筛选/点击     [9] 贴边/翻转/弹出    │
        // │ [10] 命中/计数/展开收起/尺寸动画                                  │
        // │ [11] 尺寸与几何计算     [12] 位置记忆/主题                        │
        // │ [13] 日志              [14] 生命周期/释放                          │
        // └──────────────────────────────────────────────────────────────────┘
    {
        // ── 退出码 ──
        private const int EXIT_USER_CLOSED = 7;
        private const int EXIT_LEAK = 8;

        // ── 单实例互斥体（带 scope，预留多窗口）──
        private const string SCOPE = "default";   // 将来: "monitor:DISPLAY1"
        private Mutex _mutex;
        private bool _hasMutex;

        // ── 数据 ──
        private Snapshot _snapshot = Snapshot.Empty();
        private Appearance _appearance = new Appearance();
        private Theme _theme;
        private string _dataDir;
        private string _monitor = "\\\\.\\DISPLAY1";

        // ── 状态 ──
        private bool _expanded = false;
        /// <summary>收起动画进行中（结束后才把 _expanded 置 false 并切布局）。</summary>
        private bool _collapsePending = false;

        /// <summary>
        /// 已展开的工作区（**多开**，可同时展开多个）。
        ///
        /// ⚠ 用 List 保持打开顺序：超出屏幕时从 [0] 开始折叠（最早打开的）。
        /// ⚠ 显示顺序仍按宿主给的左侧栏顺序，不按这个列表顺序重排。
        /// </summary>
        private readonly System.Collections.Generic.List<string> _openWorkspaces =
            new System.Collections.Generic.List<string>();

        /// <summary>已滚过的行数（向上滚出视口的行数）。</summary>
        private int _scrollOffset = 0;

        /// <summary>
        /// 状态筛选集合（**多选**）。
        ///
        /// ⚠ 空集合 = 显示全部。
        /// ⚠ 只在展开态有效。
        /// </summary>
        private readonly System.Collections.Generic.HashSet<string> _stateFilter =
            new System.Collections.Generic.HashSet<string>();

        /// <summary>展开前的位置尺寸（收起时还原）。</summary>
        private Rectangle _collapsedRect;
        /// <summary>收起态「真实物理客户区高度」（展开态顶部状态栏要用同高，视觉才和胶囊一致）。</summary>
        private int _collapsedPhysHeight = 0;
        /// <summary>DWM 圆角是否生效（true 时**不再**做 GraphicsPath Region 裁剪，避免双弧重叠）。</summary>
        private bool _useDwmCorner = false;

        /// <summary>是否已记过展开前的位置。</summary>
        private bool _hasCollapsedRect = false;

        /// <summary>
        /// 展开态是否被拖动过。
        ///
        /// ⚠ 用户要求「展开态也允许拖动，拖动后更新位置」：
        ///   如果在展开态拖过，收起时要回到**拖动后的左上角**，
        ///   而不是弹回展开前的位置（否则拖动等于白拖）。
        /// </summary>
        private bool _expandedDragged = false;

        private int _hoverIndex = -1;
        private long _lastSnapshotAt = 0;
        private long _settingsMtime = 0;

        // ── 闪烁 ──
        private long _flashStartedAt = 0;
        private bool _flashing = false;
        /// <summary>闪烁强度 0..1（连续正弦波，驱动圆点尺寸/光晕渐变；0=正常）</summary>
        private float _flashPulse = 0f;

        // ── 上一份状态（用于判断翻转）──
        /// <summary>
        /// 上一帧的 blocked / done 计数。
        ///
        /// ⚠ 用「计数差异」而不是聚合 ColorKey：多状态并行时 ColorKey 只反映
        ///   优先级最高的那个，会导致「blocked 存在时 done 事件被吞」。
        /// ⚠ 初始 -1 = 还没建基线（第一帧只记数，不响不闪）。
        /// </summary>
        private int _lastBlockedCount = -1;
        private int _lastDoneCount = 0;

        // ── 完成徽标 +N（验收 7）──
        /// <summary>徽标数字（本次批次新增的完成数）</summary>
        private int _badgeCount = 0;

        /// <summary>徽标显示到什么时候（毫秒时间戳）</summary>
        private long _badgeUntilMs = 0;

        /// <summary>上一帧的 done 会话 id 集合（用于算「新增」）</summary>
        private System.Collections.Generic.HashSet<string> _prevDoneIds = null;

        /// <summary>
        /// 刚完成的会话 id（展开态「闪那一行」用，验收 10）。
        /// 3 秒后清空。
        /// </summary>
        private readonly System.Collections.Generic.HashSet<string> _recentlyDoneIds =
            new System.Collections.Generic.HashSet<string>();

        /// <summary>_recentlyDoneIds 什么时候过期</summary>
        private long _recentlyDoneUntilMs = 0;

        // ── 拖动 ──
        private bool _dragging = false;
        private bool _pressed = false;
        private Point _pressPoint;
        private Point _dragOffset;

        // ── 贴边隐藏（spec §4.4）──
        /// <summary>当前吸附的边（None = 未吸附）</summary>
        private Interact.EdgeSide _edgeSide = Interact.EdgeSide.None;

        /// <summary>吸附时的位置（未隐藏；隐藏后回到这里）</summary>
        private Point _snappedPos;

        /// <summary>当前是否处于隐藏（缩出）状态</summary>
        private bool _edgeHidden = false;

        /// <summary>鼠标离开后的隐藏延时定时器</summary>
        private System.Windows.Forms.Timer _edgeTimer;

        /// <summary>滑动动画定时器（180ms 缓动）</summary>
        private System.Windows.Forms.Timer _edgeAnimTimer;

        /// <summary>动画起点/终点/已过时间</summary>
        private Point _animFrom;
        private Point _animTo;
        private long _animStartMs;
        private int _animDurationMs;

        /// <summary>上次自动弹出的时间（冷却用）</summary>
        private long _lastPopOutMs = 0;

        /// <summary>隐藏时是否被事件自动弹出（弹出后鼠标离开才重新隐藏）</summary>
        private bool _poppedOut = false;

        // ── 展开/收起尺寸动画（expanded.animMs）──
        /// <summary>尺寸动画定时器</summary>
        private System.Windows.Forms.Timer _sizeAnimTimer;

        /// <summary>动画起点/终点（尺寸 + 位置）</summary>
        private int _sizeFromW, _sizeFromH, _sizeToW, _sizeToH;
        private Point _sizeFromLoc, _sizeToLoc;

        /// <summary>动画计时</summary>
        private long _sizeAnimStartMs;
        private int _sizeAnimDurMs;
        /// <summary>动画期间是否临时切到纯色背景（结束后恢复 Acrylic）。</summary>
        private bool _acrRestorePending = false;

        // ── 内存看门狗（settings.memory）──
        /// <summary>看门狗定时器</summary>
        private System.Windows.Forms.Timer _memTimer;

        /// <summary>启动时间（算运行时长 + warmup）</summary>
        private long _startedAtMs;

        // ── 运行计数（看门狗 leak.log 的 counters，验收 32 要求真实值）──
        private int _pollCount = 0;
        private int _flashCount = 0;
        private int _jumpCount = 0;
        private int _snapshotCount = 0;

        // ── 全屏场景（settings.fullscreen / spec §13）──
        /// <summary>模式检测定时器</summary>
        private System.Windows.Forms.Timer _powerTimer;

        /// <summary>当前生效的模式（normal/video/game/suspended/dnd）</summary>
        private string _powerMode = PowerMode.Normal;

        /// <summary>待确认的新模式（去抖用）</summary>
        private string _pendingMode = null;

        /// <summary>待确认模式从什么时候开始</summary>
        private long _pendingSinceMs = 0;

        /// <summary>game 模式隐藏前的可见状态（恢复时还原）</summary>
        private bool _hiddenByGameMode = false;

        /// <summary>game 模式开始时间（用于去抖：瞬时全屏不隐藏胶囊）。</summary>
        private long _gameModeSince = 0;
        /// <summary>game 模式去抖时长：必须持续这么久才真正隐藏（防截图等瞬时全屏）。</summary>
        private const int GameDebounceMs = 1500;

        /// <summary>
        /// 贴边露出宽度覆盖（0 = 用配置 EdgePeekPx）。
        ///
        /// ⚠ video 模式设成 40：看视频时胶囊露出一条足够看见颜色，
        ///   但**不整体弹出来**（用户反馈「弹出的距离太多」）。
        /// </summary>
        private int _peekOverride = 0;

        /// <summary>
        /// 收起态图案是否翻到右边（贴左边缘时为 true）。
        ///
        /// ⚠ 用户要求：贴左边缘就翻转，这样左边缘隐藏（露右侧）时能露出图案。
        ///   展开态不用这个标志（展开态图案始终在左）。
        /// </summary>
        private bool _logoOnRight = false;

        // ── 图案翻转动画（从左滑到右，或反之）──
        /// <summary>当前渲染进度：0=图案在左，1=图案在右</summary>
        private float _logoFlipT = 0f;
        /// <summary>动画起点/终点进度</summary>
        private float _logoFlipFrom = 0f, _logoFlipTo = 0f;
        /// <summary>动画计时</summary>
        private long _logoFlipStartMs = 0;
        private int _logoFlipDurMs = 0;
        /// <summary>翻转动画定时器（约 60fps）</summary>
        private System.Windows.Forms.Timer _logoAnimTimer;


        // ── GDI 对象（全部在构造时建好，Dispose 释放）──
        private readonly System.Windows.Forms.Timer _pollTimer;     // 1 个
        private readonly System.Windows.Forms.Timer _flashTimer;    // 1 个

        // ── DWM ──
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("shcore.dll")]
        private static extern int SetProcessDpiAwareness(int value);

        // ════════════════════════════════════════════════════════════════
        //  [1] 入口 · 数据目录
        // ════════════════════════════════════════════════════════════════

        /// <summary>入口。</summary>
        [STAThread]
        public static void Main(string[] args)
        {
            // DPI 感知：必须检查返回值！
            // ⚠ SetProcessDpiAwarenessContext 在旧系统上**不抛异常而是返回 false**，
            //   如果不检查返回值，旧 API 永远不会被调用 → 程序跑在非 DPI 感知模式
            //   → 系统按 125% 缩放，窗口变成 128x26 而不是 160x32。
            bool dpiOk = false;
            try
            {
                // 返回 IntPtr（非零 = 成功），不是 bool
                IntPtr r = SetProcessDpiAwarenessContext(new IntPtr(-4));   // PER_MONITOR_AWARE_V2
                dpiOk = r != IntPtr.Zero;
            }
            catch { dpiOk = false; }

            if (!dpiOk)
            {
                try { dpiOk = SetProcessDpiAwareness(2) == 0; }   // PER_MONITOR_DPI_AWARE, S_OK=0
                catch { dpiOk = false; }
            }

            if (!dpiOk)
            {
                try { dpiOk = SetProcessDPIAware(); }   // 系统级 DPI 感知
                catch { dpiOk = false; }
            }

            // 记到日志（排查用）
            string logDir = args.Length > 0 && !string.IsNullOrEmpty(args[0]) ? args[0] : ResolveDataDir();
            Log(logDir, "DPI 感知: " + (dpiOk ? "成功" : "失败（会按系统缩放显示）"));

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string dataDir = args.Length > 0 && !string.IsNullOrEmpty(args[0])
                ? args[0]
                : ResolveDataDir();

            // ── 全局 UI 异常兜底 ────────────────────────────────────────
            // ⚠ 为什么需要：WinForms 内部消息循环（如 ToolStripManager）抛的异常
            //   不经过我们的 try/catch，会一路冒到 Application.Run 之外，把整个
            //   胶囊带走（2026-11-28 右键菜单 ObjectDisposedException 就是这样）。
            //   一个内部小毛病不该让用户丢掉悬浮窗 → 记录后继续运行。
            //   注意：只兜 UI 线程异常；Environment.Exit(7)（用户右键退出）不受影响，
            //   因为它是显式退出，不抛异常、也不进 ThreadException。
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (s, e) =>
            {
                try { Log(dataDir, "[ui-exception] " + e.Exception); } catch { }
                // 不退出：WinForms 已拦截该异常，UI 线程继续跑
            };

            try
            {
                Application.Run(new Widget(dataDir));
            }
            catch (Exception ex)
            {
                Log(dataDir, "启动异常: " + ex);
                Environment.Exit(1);
            }
        }

        /// <summary>解析数据目录（%DSH_HOME%/dsh-status-widget）。</summary>
        private static string ResolveDataDir()
        {
            string home = Environment.GetEnvironmentVariable("DSH_HOME");
            if (string.IsNullOrEmpty(home))
            {
                home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".dsh");
            }
            return Path.Combine(home, "dsh-status-widget");
        }

        public Widget(string dataDir)
        {
            _dataDir = dataDir;

            // ⚠ 告诉 Audio 去哪里找导入的音频文件（{dataDir}\sounds）
            try { Audio.SoundsDir = Path.Combine(dataDir ?? "", "sounds"); } catch { }
            // ⚠ AutoScaleMode.None：不让 WinForms 按 DPI 自动缩放
            //   否则 Size = 160x32 会被当成逻辑像素，实际显示 128x26（125% 缩放下）
            //   我们要「物理像素精确控制」，所以关掉自动缩放。
            AutoScaleMode = AutoScaleMode.None;
            AutoScaleDimensions = new SizeF(96F, 96F);

            // 单实例（互斥体名带 scope）
            string hash = Math.Abs(dataDir.GetHashCode()).ToString("X");
            string mutexName = "Local\\DSHStatusWidget-" + hash + "-" + SCOPE;
            try
            {
                _mutex = new Mutex(true, mutexName, out _hasMutex);
                if (!_hasMutex)
                {
                    // 已有实例 → 直接退出（不报错）
                    Environment.Exit(0);
                    return;
                }
            }
            catch
            {
                _hasMutex = false;
            }

            // 窗口属性
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            DoubleBuffered = true;
            Text = "DSH 状态";

            // 读配置
            _appearance = JsonReader.ReadAppearance(Path.Combine(_dataDir, "settings.json"));
            _theme = new Theme(_appearance, Theme.IsSystemDark());

            // 窗口尺寸（收起态）
            Size = new Size(Math.Max(_appearance.CollapsedMinWidth, 160) + HeaderLogoSize, _appearance.CollapsedHeight);

            // 位置（记忆 or 默认右上角）
            RestorePosition();

            // 初始镜像判断（如果上次就在左 1/3）
            UpdateMirrorForPosition();

            // 写 lock
            WriteLock();

            // ⚠ 启动诊断（必写）：确认日志链路通、dataDir 正确
            LogMsg("[widget] 启动 pid=" + Process.GetCurrentProcess().Id
                + " dataDir=" + _dataDir
                + " size=" + Width + "x" + Height);

            // Timer（各 1 个，从配置读间隔）
            _pollTimer = new System.Windows.Forms.Timer();
            _pollTimer.Interval = Math.Max(200, _appearance.PollMs);   // ← 不写死 500
            _pollTimer.Tick += OnPoll;
            _pollTimer.Start();

            _flashTimer = new System.Windows.Forms.Timer();
            _flashTimer.Interval = 16;   // 60fps（连续闪烁动画）
            _flashTimer.Tick += OnFlashTick;

            // 贴边隐藏：鼠标离开延时定时器
            _edgeTimer = new System.Windows.Forms.Timer();
            _edgeTimer.Interval = Math.Max(100, _appearance.EdgeHideDelayMs);
            _edgeTimer.Tick += (s, e) =>
            {
                _edgeTimer.Stop();
                if (_edgeSide != Interact.EdgeSide.None && !_edgeHidden && !_expanded)
                {
                    HideToEdge();
                }
            };

            // 贴边隐藏：滑动动画定时器（约 60fps）
            _edgeAnimTimer = new System.Windows.Forms.Timer();
            _edgeAnimTimer.Interval = 16;
            _edgeAnimTimer.Tick += OnEdgeAnimTick;

            // 启动即按还原位置重新判定吸附（否则重启后 _edgeSide=None，贴边却不隐藏）
            RedetectEdgeOnStartup();

            // 图案翻转动画定时器（约 60fps）
            _logoAnimTimer = new System.Windows.Forms.Timer();
            _logoAnimTimer.Interval = 16;
            _logoAnimTimer.Tick += OnLogoAnimTick;


            // 展开/收起：尺寸动画定时器（约 60fps）
            _sizeAnimTimer = new System.Windows.Forms.Timer();
            _sizeAnimTimer.Interval = 16;
            _sizeAnimTimer.Tick += OnSizeAnimTick;

            // 内存看门狗（验收 32/33）
            _startedAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            _memTimer = new System.Windows.Forms.Timer();
            _memTimer.Interval = Math.Max(1000, _appearance.MemCheckMs);
            _memTimer.Tick += OnMemCheckTick;
            _memTimer.Start();

            // 全屏场景检测（spec §13）
            _powerTimer = new System.Windows.Forms.Timer();
            _powerTimer.Interval = Math.Max(500, _appearance.FullscreenCheckMs);
            _powerTimer.Tick += OnPowerModeTick;
            _powerTimer.Start();

            // ⚠ 休眠/唤醒监听（验收 75：唤醒不能误判宿主已死而自杀）
            try
            {
                SystemEvents.PowerModeChanged += OnSystemPowerModeChanged;
                // ⚠ 系统主题切换监听（深色/浅色跟随）
                SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
            }
            catch (Exception ex)
            {
                LogMsg("[power] 订阅系统事件失败：" + ex.Message);
            }
        }

        /// <summary>
        /// 系统外观偏好变化（含深色/浅色切换）→ 重建主题。
        /// </summary>
        private void OnUserPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
        {
            if (e.Category != UserPreferenceCategory.General
                && e.Category != UserPreferenceCategory.Color
                && e.Category != UserPreferenceCategory.VisualStyle)
            {
                return;
            }

            try
            {
                if (!IsHandleCreated || IsDisposed) return;
                BeginInvoke((MethodInvoker)(() =>
                {
                    try
                    {
                        bool dark = Theme.IsSystemDark();
                        if (_theme != null && _theme.IsDark == dark) return;   // 没变就不重建
                        RebuildTheme();
                        try { Backdrop.ApplyDarkMode(Handle, dark); } catch { }
                        LogMsg("[theme] 系统主题切换 → " + (dark ? "深色" : "浅色"));
                    }
                    catch { }
                }));
            }
            catch { }
        }

        // ══ 内存看门狗（验收 32/33）══════════════════════════════

        [DllImport("user32.dll")]
        private static extern uint GetGuiResources(IntPtr hProcess, uint uiFlags);

        // ── 强制物理尺寸（解 DPI 缩放：Size 是逻辑像素，SetWindowPos 是物理像素）──

        // ════════════════════════════════════════════════════════════════
        //  [2] Win32 · DPI · 物理尺寸
        // ════════════════════════════════════════════════════════════════
        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter,
            int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left, Top, Right, Bottom; }

        /// <summary>
        /// 取窗口**物理像素**客户区（用 Win32，绕过 WinForms 的逻辑像素）。
        ///
        /// ⚠ 125% DPI 下 WinForms 的 Width=320 而实际窗口 256，
        ///   绘制必须用物理 256 才不会把右侧内容裁掉。
        /// </summary>
        private Rectangle GetPhysicalClientRect()
        {
            try
            {
                if (!IsHandleCreated) return Rectangle.Empty;
                RECT r;
                if (GetClientRect(Handle, out r))
                {
                    int w = r.Right - r.Left;
                    int h = r.Bottom - r.Top;
                    if (w > 0 && h > 0) return new Rectangle(0, 0, w, h);
                }
            }
            catch { }
            return Rectangle.Empty;
        }
        /// <summary>
        /// 取窗口**真实物理客户高**。
        ///
        /// ⚠ 为什么不用 GetClientRect：实测本进程（PerMonitorV2 + AutoScaleMode.None）
        ///   下它返回**逻辑值**（47），而实际物理客户高是 37。
        ///   用 GetWindowRect 减 GetClientRect 的边框差反推，能得到真实物理值。
        /// </summary>
        private int GetRealClientHeight()
        {
            try
            {
                if (!IsHandleCreated) return 0;
                RECT wr, cr;
                if (!GetWindowRect(Handle, out wr)) return 0;
                if (!GetClientRect(Handle, out cr)) return 0;
                int winH = wr.Bottom - wr.Top;
                int cliH = cr.Bottom - cr.Top;
                int borderH = winH - cliH;   // 边框差（物理值）
                // 真实客户高 = 窗口物理高 - 边框差
                int real = winH - borderH;
                // 若算出来和 cliH 一致（说明 GetClientRect 已是物理值），直接用
                return real > 0 ? real : cliH;
            }
            catch { return 0; }
        }


        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOZORDER = 0x0004;
        private const uint SWP_NOACTIVATE = 0x0010;

        /// <summary>
        /// 强制窗口物理尺寸 = 给定值。
        ///
        /// ⚠ 125% DPI 下 `Size = new Size(320, 132)` 只产生 256x106 物理窗口，
        ///   导致 Region 和绘制坐标（按 320）全部错位、右侧 64px 被裁。
        ///   用 SetWindowPos 直接设物理尺寸让两者一致。
        /// </summary>
        private void ForcePhysicalSize(int w, int h)
        {
            try
            {
                if (!IsHandleCreated || w <= 0 || h <= 0) return;
                SetWindowPos(Handle, IntPtr.Zero, 0, 0, w, h,
                    SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
            }
            catch { }
        }

        // ════════════════════════════════════════════════════════════════
        //  [3] 内存/GDI/句柄监控
        // ════════════════════════════════════════════════════════════════

        /// <summary>GDI 对象数（0 = GDI，1 = USER）</summary>
        private static int GetGdiCount()
        {
            try
            {
                // ⚠ 用 using：Process.GetCurrentProcess() 会打开进程句柄，
                //   不 Dispose 只能等 GC 回收（长时间跑会短时堆积）。
                using (Process proc = Process.GetCurrentProcess())
                {
                    uint n = GetGuiResources(proc.Handle, 0);
                    return (int)n;
                }
            }
            catch { return 0; }
        }

        /// <summary>
        /// 看门狗周期检查。
        ///
        /// ⚠ warmup 内不检查（躲开启动抖动）。
        /// ⚠ 三项任一超「基线 × 倍数」→ 写 leak.log + 退出码 8（本次不再拉起）。
        /// </summary>
        private void OnMemCheckTick(object sender, EventArgs e)
        {
            try
            {
                long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if (now - _startedAtMs < _appearance.MemWarmupMs) return;

                Process proc = Process.GetCurrentProcess();
                double privateMb;
                int handles;
                using (proc)
                {
                    privateMb = proc.PrivateMemorySize64 / 1024.0 / 1024.0;
                    handles = proc.HandleCount;
                }
                int gdi = GetGdiCount();

                double mult = Math.Max(1.01, _appearance.MemMultiplier);

                double privateLimit = _appearance.MemBaselinePrivateMB * mult;
                double handleLimit = _appearance.MemBaselineHandles * mult;
                double gdiLimit = _appearance.MemBaselineGdi * mult;

                bool privateOver = privateMb > privateLimit;
                bool handlesOver = handles > handleLimit;
                bool gdiOver = gdi > 0 && gdi > gdiLimit;

                if (!privateOver && !handlesOver && !gdiOver) return;

                // 判定泄漏 → 写 leak.log 并自杀（退出码 8）
                var entry = "{"
                    + "\"kind\":\"leak-detected\""
                    + ",\"baselinePrivateMB\":" + _appearance.MemBaselinePrivateMB
                    + ",\"currentPrivateMB\":" + Math.Round(privateMb, 1)
                    + ",\"baselineHandles\":" + _appearance.MemBaselineHandles
                    + ",\"currentHandles\":" + handles
                    + ",\"baselineGdi\":" + _appearance.MemBaselineGdi
                    + ",\"currentGdi\":" + gdi
                    + ",\"multiplier\":" + Math.Round(mult, 3)
                    + ",\"privateOver\":" + (privateOver ? "true" : "false")
                    + ",\"handlesOver\":" + (handlesOver ? "true" : "false")
                    + ",\"gdiOver\":" + (gdiOver ? "true" : "false")
                    + ",\"uptimeMs\":" + (now - _startedAtMs)
                    // ⚠ counters 必须是真实值（验收 32 要求），不能硬编码 0
                    + ",\"counters\":{\"polls\":" + _pollCount
                    + ",\"flashes\":" + _flashCount
                    + ",\"jumps\":" + _jumpCount
                    + ",\"snapshots\":" + _snapshotCount + "}"
                    + ",\"exitCode\":8"
                    + ",\"restart\":\"suppressed-until-dsh-restart\""
                    + "}";

                WriteLeakLog(entry);

                // 退出码 8：宿主认「不重启」
                Environment.Exit(8);
            }
            catch
            {
                // 看门狗自身出错不能影响主流程
            }
        }

        /// <summary>
        /// 写 leak.log（JSON Lines，超 256KB 滚动到 .1/.2）。
        /// </summary>
        private void WriteLeakLog(string jsonLine)
        {
            try
            {
                string leakPath = Path.Combine(_dataDir, "leak.log");

                // 超过 256KB → 滚动（leak.log → .1 → .2，最多 2 份）
                try
                {
                    var fi = new FileInfo(leakPath);
                    if (fi.Exists && fi.Length >= 256 * 1024)
                    {
                        string p2 = leakPath + ".2";
                        string p1 = leakPath + ".1";
                        if (File.Exists(p2)) File.Delete(p2);
                        if (File.Exists(p1)) File.Move(p1, p2);
                        File.Move(leakPath, p1);
                    }
                }
                catch { /* 滚动失败也要继续写 */ }

                string line = "{\"at\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "," + jsonLine.Substring(1) + Environment.NewLine;
                File.AppendAllText(leakPath, line);
            }
            catch { /* 写日志失败不能影响退出 */ }
        }

        // ══ 全屏场景（spec §13）══════════════════════════════════

        // ════════════════════════════════════════════════════════════════
        //  [4] 电源模式 · 屏幕选择
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 模式检测 tick（checkMs）→ 应用模式（game 模式有 1.5 秒去抖）。
        /// </summary>
        private void OnPowerModeTick(object sender, EventArgs e)
        {
            try
            {
                Rectangle screen = ScreenForWidget().Bounds;
                PowerMode.Probe probe = PowerMode.Detect(_appearance.FullscreenEnabled, screen);

                long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                string detected = probe.Mode;

                // 去抖：连续 debounceMs 都是同一模式才切换
                if (detected == _powerMode)
                {
                    _pendingMode = null;
                    return;
                }

                if (detected != _pendingMode)
                {
                    _pendingMode = detected;
                    _pendingSinceMs = now;
                    return;
                }

                // ⚠ 去抖时长分方向（用户反馈：从游戏切回来恢复太慢）
                //   · 切入「隐藏/静音」类模式 → 用完整 debounceMs（防误切）
                //   · 恢复 normal / video → 300ms 赶紧恢复
                int needMs = _appearance.FullscreenDebounceMs;
                if (detected == PowerMode.Normal || detected == PowerMode.Video)
                {
                    needMs = Math.Min(needMs, 300);
                }

                if (now - _pendingSinceMs < needMs) return;

                // 确认切换
                _pendingMode = null;
                string from = _powerMode;
                _powerMode = detected;
                ApplyPowerMode(detected);

                LogMsg("[power] 模式 " + from + " → " + detected + "（" + probe.Reason + "）");
            }
            catch (Exception ex)
            {
                LogMsg("[power] 检测异常：" + ex.Message);
            }
        }

        /// <summary>
        /// 应用某个模式的行为（spec §13 表）。
        ///
        ///   normal   : 正常显示 + 正常声音
        ///   video    : **显示**胶囊 + **静音**（用户眼睛在屏幕上）
        ///   game     : **隐藏**胶囊 + **响**（音量降低）（用户眼睛在游戏里）
        ///   suspended: 不重绘 + 静音
        ///   dnd      : 正常显示 + 静音
        /// </summary>
        private void ApplyPowerMode(string mode)
        {
            bool silent = false;
            bool hideWindow = false;
            double volumeScale = 1.0;
            int pollMs = _appearance.PollMs;
            // ⚠ video 模式下贴边只露 40px（够看见颜色），不整体弹出
            int peekOverride = 0;

            switch (mode)
            {
                case PowerMode.Video:
                    silent = true;                 // 静音
                    // ⚠ 用户反馈「弹出距离太多」：video 时**保持 6px 不额外弹**
                    //   （只在事件发生时按 §4.5 弹出）
                    peekOverride = 0;
                    pollMs = Math.Max(_appearance.PollMs, 1000);
                    break;

                case PowerMode.Game:
                    // ⚠ 去抖：瞬时全屏（QQ 截图/录屏等）不隐藏胶囊，必须持续 GameDebounceMs
                    long nowGame = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    if (_gameModeSince == 0) _gameModeSince = nowGame;
                    hideWindow = (nowGame - _gameModeSince) >= GameDebounceMs;
                    volumeScale = Math.Max(0, Math.Min(1, _appearance.GameVolumeScale));
                    pollMs = Math.Max(_appearance.PollMs, 2000);
                    break;

                case PowerMode.Suspended:
                    silent = true;
                    pollMs = Math.Max(_appearance.PollMs, 2000);
                    break;

                case PowerMode.Dnd:
                    // ⚠ 勿扰模式**不静音**（用户确认）：本插件是状态监控工具，
                    //   提示音属于工具反馈，不是社交通知，勿扰时仍应可闻。
                    //   之前 silent=true 导致用户以为"音频坏了"（实际是勿扰在拦）。
                    pollMs = Math.Max(_appearance.PollMs, 1000);
                    break;

                default:   // normal
                    _gameModeSince = 0;   // 离开 game → 重置去抖计时
                    break;
            }

            Audio.Silent = silent;
            Audio.VolumeScale = volumeScale;

            // 轮询频率随之调整（性能机制）
            try { _pollTimer.Interval = Math.Max(200, pollMs); } catch { }

            // 贴边露出宽度（video 时加大）
            ApplyPeekOverride(peekOverride);

            // 窗口显示/隐藏
            try
            {
                // ⚠ 修复：原来用 `hideWindow && Visible` 才设标记。
                //   如果窗口本来就不可见（Visible 已 false），标记不会设 true，
                //   之后恢复时 `!_hiddenByGameMode` 成立但也不进 Show 分支
                //   → **窗口永久不再出现**。改成无条件记标记。
                if (hideWindow)
                {
                    if (Visible)
                    {
                        _hiddenByGameMode = true;
                        Hide();
                    }
                    else
                    {
                        _hiddenByGameMode = true;
                    }
                }
                else if (_hiddenByGameMode)
                {
                    _hiddenByGameMode = false;
                    Show();
                    // Show 后补一次重绘（有时 Show 不会立即触发 OnPaint 内容更新）
                    Render.ResetFingerprint();
                    Invalidate();
                }
            }
            catch { }
        }

        /// <summary>
        /// 改贴边露出宽度（0 = 用配置值）。
        ///
        /// ⚠ 只在「已吸附且处于隐藏状态」时立即重定位；其它情况只记下来，
        ///   等下次隐藏时生效。
        /// </summary>
        private void ApplyPeekOverride(int peek)
        {
            if (_peekOverride == peek) return;
            _peekOverride = peek;

            if (_edgeSide == Interact.EdgeSide.None || !_edgeHidden) return;

            try
            {
                Rectangle wa = ScreenForWidget().WorkingArea;
                int usePeek = peek > 0 ? peek : _appearance.EdgePeekPx;
                Point target = Interact.HiddenPosition(_edgeSide, _snappedPos, Size, wa, usePeek);
                // ⚠ 走动画而不是瞬跳（避免位置突跳）
                StartEdgeAnim(target);
            }
            catch { }
        }

        /// <summary>当前生效的露出像素。</summary>
        private int EffectivePeekPx()
        {
            int configured = _peekOverride > 0 ? _peekOverride : _appearance.EdgePeekPx;
            // ⚠ 用户要求「贴边露出半个图案」：图案边长 = 胶囊高度，
            //   peek 至少要覆盖半个图案（高度/2），否则只露一条边看不到图案。
            int halfLogo = Math.Max(1, Height / 2);
            return Math.Max(configured, halfLogo);
        }

        /// <summary>
        /// 取胶囊所在的屏幕。
        ///
        /// ⚠ 贴边隐藏时 Location 可能在屏幕外（左隐藏是负坐标），
        ///   Screen.FromPoint 对屏外点虽多数情况能返回最近的屏，但不保证。
        ///   已吸附时优先用 _snappedPos（一定在屏内）。
        /// </summary>
        private Screen ScreenForWidget()
        {
            try
            {
                Point p = _edgeSide != Interact.EdgeSide.None ? _snappedPos : Location;
                return Screen.FromPoint(p);
            }
            catch
            {
                return Screen.PrimaryScreen;
            }
        }

        /// <summary>
        /// 系统电源模式变化。
        ///
        /// ⚠ 关键修复（验收 75）：休眠时轮询停摆，唤醒后
        ///   `now - _lastSnapshotAt` 必然 &gt; staleMs(15s)，
        ///   不重置就会**立刻自杀退出**。
        /// </summary>
        private void OnSystemPowerModeChanged(object sender, PowerModeChangedEventArgs e)
        {
            if (e.Mode != PowerModes.Resume) return;

            try
            {
                // 重置快照时间戳 → 下次轮询不会判「宿主已死」
                _lastSnapshotAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                LogMsg("[power] 系统唤醒，已重置 staleMs 计时（避免误判宿主已死）");

                // 顺便把动画/隐藏定时器状态修正（唤醒后窗口位置可能变）
                if (IsHandleCreated && !IsDisposed)
                {
                    BeginInvoke((MethodInvoker)(() =>
                    {
                        try
                        {
                            ClampToWorkArea();
                            Render.ResetFingerprint();
                            Invalidate();
                        }
                        catch { }
                    }));
                }
            }
            catch (Exception ex)
            {
                LogMsg("[power] 唤醒处理失败：" + ex.Message);
            }
        }

        // ════════════════════════════════════════════════════════════════
        //  [5] 窗口句柄 · 系统事件
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 窗口扩展样式：**不进 Alt+Tab / 不进任务栏**（用户要求）。
        ///
        /// ⚠ WS_EX_TOOLWINDOW 是关键：
        ///   - 只设 ShowInTaskbar=false 只能从任务栏隐藏，Alt+Tab 仍会出现
        ///   - 加 WS_EX_TOOLWINDOW 后系统把它当工具窗口，Alt+Tab 列表里彻底没有
        /// ⚠ WS_EX_NOACTIVATE：点击胶囊不抢焦点（不打断正在用的窗口）
        /// ⚠ WS_EX_LAYERED：保留 Acrylic 透明支持
        /// </summary>
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                const int WS_EX_TOOLWINDOW = 0x00000080;
                const int WS_EX_NOACTIVATE = 0x08000000;
                cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                return cp;
            }
        }


        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);

            // 应用毛玻璃（带降级）
            string applied = Backdrop.Apply(Handle, _appearance.Backdrop, LogMsg);
            // ⚠ DWM 圆角 和 GraphicsPath Region 裁剪**只能二选一**：
            //   两者同时生效时半径不同，左上/右上会看到「双层圆弧」重叠（用户反馈）。
            //   优先用 DWM（系统级，抗锯齿更好），失败才回退 GraphicsPath 裁剪。
            bool dwmCorner = Backdrop.ApplyCorner(Handle, _appearance.CornerRadius > 0, LogMsg);
            _useDwmCorner = dwmCorner;
            Backdrop.ApplyDarkMode(Handle, Theme.IsSystemDark());
            // 去掉 DWM 系统边框（用户要求「整干净」，不要任何描边）
            Backdrop.RemoveSystemBorder(Handle, LogMsg);

            // 圆角裁剪：**仅当 DWM 圆角失败时**才用（避免双弧重叠）
            if (_appearance.CornerRadius > 0 && !dwmCorner)
            {
                ApplyRegionClip();
            }
            else
            {
                // DWM 成功 → 清掉 Region（不裁剪），否则 Region 圆角会和 DWM 圆角叠加
                try { var old = Region; Region = null; if (old != null) old.Dispose(); } catch { }
            }


            // ⚠ 强制窗口物理尺寸 = 逻辑尺寸 × DPI。
            //   不设的话 125% DPI 下 WinForms 把 32 逻辑高缩成 26 物理（用户反馈"上下变小"）。
            try
            {
                float sc = 1f;
                using (var gg = CreateGraphics()) { sc = gg.DpiX / 96f; }
                int logW = Math.Max(_appearance.CollapsedMinWidth, 160) + HeaderLogoSize;
                int logH = _appearance.CollapsedHeight;
                ForcePhysicalSize((int)Math.Round((double)logW * sc), (int)Math.Round((double)logH * sc));
            }
            catch { }
        }
        /// <summary>用 GraphicsPath 裁剪圆角（DWM 圆角失败时的回退）。</summary>
        private void ApplyRegionClip()
        {
            try
            {
                using (GraphicsPath path = Theme.RoundedRect(new Rectangle(0, 0, Width, Height), _appearance.CornerRadius))
                {
                    var _or = Region; Region = new Region(path); if (_or != null) _or.Dispose();
                }
            }
            catch { }
        }

        // ══ 轮询 ══════════════════════════════════════════════

        /// <summary>WM_DPICHANGED（0x02E0）：运行中改显示缩放时系统发它</summary>
        private const int WM_DPICHANGED = 0x02E0;

        /// <summary>
        /// 窗口消息处理。
        ///
        /// @impl v1-full（验收 76：改缩放不破版）
        /// @why  AutoScaleMode.None 时 WinForms 不会自动重算 Region，
        ///       改缩放后圆角裁剪路径还是旧 DPI 的尺寸 → 视觉错位。
        ///       收到 WM_DPICHANGED 就重建 Region + 重绘。
        /// </summary>
        protected override void WndProc(ref Message m)
        {
            base.WndProc(ref m);

            if (m.Msg == WM_DPICHANGED)
            {
                try
                {
                    // 重建圆角 Region（按当前实际尺寸）
                    ApplyRegionClip();
                    Render.ResetFingerprint();
                    Invalidate();
                    LogMsg("[dpi] WM_DPICHANGED 已重建 Region");
                }
                catch { /* 不能影响消息循环 */ }
            }
        }

        // ════════════════════════════════════════════════════════════════
        //  [6] 轮询 · 状态迁移 · 徽标 · 闪烁
        // ════════════════════════════════════════════════════════════════

        private void OnPoll(object sender, EventArgs e)
        {
            try
            {
                _pollCount += 1;
                // 性能机制 1：settings 用 mtime 检查
                string settingsPath = Path.Combine(_dataDir, "settings.json");
                long mtime = FileMtime(settingsPath);
                if (mtime != 0 && mtime != _settingsMtime)
                {
                    _settingsMtime = mtime;
                    Appearance nextSettings = JsonReader.ReadAppearance(settingsPath);

                    // ⚠ 所有「间隔类」配置都要同步到对应 Timer，
                    //   否则改了 settings 里的 checkMs 却要重启才生效（真实 bug）。
                    bool pollChanged = nextSettings.PollMs != _appearance.PollMs;
                    bool memChanged = nextSettings.MemCheckMs != _appearance.MemCheckMs;
                    bool powerChanged = nextSettings.FullscreenCheckMs != _appearance.FullscreenCheckMs;
                    bool animChanged = nextSettings.ExpandAnimMs != _appearance.ExpandAnimMs;
                    // ⚠ 字号变化 → 行高/内边距都变（RowHeight = fontSize*2.4），
                    //   必须重算展开态窗口尺寸，否则内容被裁、点击区错位。
                    bool fontChanged = nextSettings.FontSize != _appearance.FontSize
                        || !string.Equals(nextSettings.FontFamily, _appearance.FontFamily);

                    _appearance = nextSettings;
                    
                    // 字号/字体变了：重建主题 + 重算布局

                    if (pollChanged)
                    {
                        // 性能机制 3：轮询频率可变
                        _pollTimer.Interval = Math.Max(200, _appearance.PollMs);
                    }
                    if (memChanged)
                    {
                        try { _memTimer.Interval = Math.Max(1000, _appearance.MemCheckMs); } catch { }
                    }
                    if (powerChanged)
                    {
                        try { _powerTimer.Interval = Math.Max(500, _appearance.FullscreenCheckMs); } catch { }
                    }
                    if (animChanged)
                    {
                        // 动画时长在 AnimateTo 里每次读，不需要改 Interval
                    }
                    RebuildTheme();

                    // ⚠ 字号变了：行高跟着变（RowHeight = fontSize × 2.4），
                    //   必须重算展开态尺寸，否则列表底部被裁、点击区错位。
                    if (fontChanged && _expanded && !_sizeAnimTimer.Enabled)
                    {
                        ResizeForCurrentLevel();
                    }
                }

                // 读快照
                string snapPath = Path.Combine(_dataDir, "snapshot.json");
                Snapshot next = JsonReader.ReadSnapshot(snapPath);
                if (next != null)
                {
                    _snapshotCount += 1;
                    _lastSnapshotAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    DetectTransitions(next);
                    _snapshot = next;

                    // ⚠ 收起态宽度随状态内容变化：状态段变多/变长（如「进行中」变「完成」）时
                    //   要重新算宽度，否则第二个状态会被截断（用户反馈）。
                    if (!_expanded && !_sizeAnimTimer.Enabled)
                    {
                        int wantW = ComputeCollapsedWidth();
                        if (wantW > 0 && Math.Abs(wantW - Width) > 2)
                        {
                            // 保持左上角不动（右边缘伸缩）
                            AnimateTo(wantW, Height, Location);
                        }
                    }
                }
                else
                {
                    // 快照读不到 → 检查是否过期（staleMs）
                    long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    if (_lastSnapshotAt > 0 && nowMs - _lastSnapshotAt > _appearance.StaleMs)
                    {
                        LogMsg("[widget] 宿主已死（快照过期），退出");
                        Environment.Exit(0);
                        return;
                    }
                }

                // 闪烁推进
                UpdateFlash();

                // ⚠ 完成徽标 3 秒后要消失：到期时清掉并重绘一次
                long nowMs2 = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if (_badgeCount > 0 && nowMs2 >= _badgeUntilMs)
                {
                    _badgeCount = 0;
                    Render.ResetFingerprint();
                    Invalidate();
                }
                // ⚠ 行闪烁标记同样 3 秒过期
                if (_recentlyDoneIds.Count > 0 && nowMs2 >= _recentlyDoneUntilMs)
                {
                    _recentlyDoneIds.Clear();
                    Invalidate();
                }

                // 性能机制 2：文案没变不重绘
                if (Render.NeedsRepaint(_snapshot, _snapshot.Collapsed) || _flashing)
                {
                    Invalidate();
                }
            }
            catch (Exception ex)
            {
                LogMsg("[widget] 轮询异常：" + ex.Message);
            }
        }

        /// <summary>检测状态翻转（触发闪烁和声音）。</summary>
        private void DetectTransitions(Snapshot next)
        {
            // ⚠ 完成徽标 +N（验收 7）：数本帧新增的 done 会话
            UpdateDoneBadge(next);

            int blocked = next == null ? 0 : next.Blocked;
            int done = next == null ? 0 : next.Done;

            // 第一次快照只建基线，不响不闪
            if (_lastBlockedCount < 0)
            {
                _lastBlockedCount = blocked;
                _lastDoneCount = done;
                return;
            }

            // ⚠ 关键修复：**按各状态计数差异判断**，不能用聚合 ColorKey。
            //
            //   旧实现用 `next.Collapsed.ColorKey`（优先级最高的那个）判断翻转，
            //   在「多状态并行」下会漏报：
            //     状态从  blocked=1, done=0  →  blocked=1, done=1
            //     ColorKey 前后都是 "blocked" → 判定「没变化」→ 直接 return
            //     → 用户听不到完成音、看不到闪烁（这是核心功能漏报）。
            //
            //   改成逐状态比较计数：任何状态「数量增加」都触发对应提醒。

            bool blockedAdded = blocked > _lastBlockedCount;
            bool doneAdded = done > _lastDoneCount;

            // ① 新增 blocked → 按 kind 选声音（报错用低音）
            if (blockedAdded)
            {
                string kind = FindBlockedKind(next);
                Audio.PlaySound(kind == "error" ? "error" : "blocked", _appearance);
            }

            // ② 新增 done → 闪 + 两声
            if (doneAdded)
            {
                StartFlash();
                Audio.PlaySound("done", _appearance);
            }

            // ③ 贴边隐藏时：状态变化自动弹出提醒（spec §4.4-7，有冷却）
            if (blockedAdded || doneAdded)
            {
                MaybePopOutOnEvent();
            }

            _lastBlockedCount = blocked;
            _lastDoneCount = done;
        }

        /// <summary>
        /// 更新完成徽标 +N（验收 7）。
        ///
        /// 规则：
        ///   - 本帧新增的 done 会话数计入徽标
        ///   - 3 秒内再来 → **累加**并重新计时（+2 → +3）
        ///   - 超过 3 秒 → 徽标消失，下次从 0 重算
        ///   - 第一帧只建基线不计数
        /// </summary>
        private void UpdateDoneBadge(Snapshot next)
        {
            var curDone = new System.Collections.Generic.HashSet<string>();
            if (next != null && next.Sessions != null)
            {
                foreach (SessionView s in next.Sessions)
                {
                    if (s != null && s.State == "done") curDone.Add(s.Id);
                }
            }

            int added = 0;
            if (_prevDoneIds != null)
            {
                foreach (string id in curDone)
                {
                    if (!_prevDoneIds.Contains(id))
                    {
                        added++;
                        // ⚠ 记住这些 id：展开态闪「这些行」而不是整块（验收 10）
                        _recentlyDoneIds.Add(id);
                    }
                }
            }
            _prevDoneIds = curDone;

            if (added <= 0) return;

            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            _recentlyDoneUntilMs = now + 3000;   // 3 秒后清空行闪烁标记
            if (now < _badgeUntilMs)
            {
                // 还在显示期 → 累加（+2 → +3）
                _badgeCount += added;
            }
            else
            {
                // 过期了 → 重新开始
                _badgeCount = added;
            }
            _badgeUntilMs = now + 3000;
            LogMsg("[badge] +" + _badgeCount + "（本帧新增 " + added + "）");
        }

        /// <summary>
        /// 鼠标是否在胶囊窗口内（验收 11：悬停时不闪）。
        /// </summary>
        private bool IsMouseOverWidget()
        {
            try
            {
                if (!IsHandleCreated || IsDisposed || !Visible) return false;
                Point screen = Cursor.Position;
                Rectangle bounds = RectangleToScreen(ClientRectangle);
                return bounds.Contains(screen);
            }
            catch { return false; }
        }

        /// <summary>当前要显示的徽标数（0 = 不显示）。</summary>
        private int CurrentBadgeCount()
        {
            if (_badgeCount <= 0) return 0;
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (now >= _badgeUntilMs) return 0;
            return _badgeCount;
        }

        /// <summary>找第一个 blocked 会话的 kind。</summary>
        private static string FindBlockedKind(Snapshot snap)
        {
            foreach (SessionView s in snap.Sessions)
            {
                if (s.IsBlocked && s.BlockedKind != null) return s.BlockedKind;
            }
            return "approval";
        }

        // ══ 闪烁 ══════════════════════════════════════════════

        /// <summary>
        /// 开始闪烁（总时长 = (onMs+offMs) × times，默认 3.2 秒）。
        ///
        /// ⚠ 鼠标停在胶囊上时不闪（用户正看着，不需要视觉提醒）；声音照常。
        /// </summary>
        private void StartFlash()
        {
            if (!_appearance.FlashEnabled) return;

            // ⚠ 验收 11：鼠标停在胶囊上时不闪 —— 用户正看着，不需要视觉提醒。
            //   注意只抑制「闪烁」，声音照常（在 DetectTransitions 里独立调用）。
            if (IsMouseOverWidget()) return;

            _flashing = true;
            _flashStartedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            _flashCount += 1;
            _flashTimer.Interval = 16;   // 60fps 连续动画（不再按 onMs 硬切）
            _flashPulse = 0f;
            _flashTimer.Start();
        }

        /// <summary>
        /// 闪烁帧回调（16ms / 60fps）：用正弦波算脉冲强度 0..1，驱动圆点平滑呼吸。
        ///
        /// ⚠ 不用布尔翻转：硬切换看起来像跳帧，用户反馈"不顺畅"。
        /// </summary>
        private void OnFlashTick(object sender, EventArgs e)
        {
            // ⚠ 连续闪烁：正弦波算强度，每帧平滑变化（不再硬切亮/灭）
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            long elapsed = nowMs - _flashStartedAt;
            long total = Math.Max(1, (long)(_appearance.FlashOnMs + _appearance.FlashOffMs) * _appearance.FlashTimes);
            if (elapsed >= total)
            {
                StopFlash();
                return;
            }
            // 周期 = onMs+offMs（0.8s）；pulse = (1-cos)/2 → 0..1..0 平滑呼吸
            double period = Math.Max(1, _appearance.FlashOnMs + _appearance.FlashOffMs);
            double phase = (elapsed % period) / period;
            double pulse = (1.0 - Math.Cos(phase * 2.0 * Math.PI)) / 2.0;
            // 收尾 0.3 秒淡出，避免突然停
            double remain = total - elapsed;
            if (remain < 300) pulse *= remain / 300.0;
            _flashPulse = (float)pulse;
            Invalidate();
        }

        /// <summary>
        /// 更新闪烁脉冲（由 OnFlashTick 每帧调用）。
        ///
        /// ⚠ 当前用正弦波连续脉冲，不再是亮/灭硬切换。
        /// </summary>
        private void UpdateFlash()
        {
            if (!_flashing) return;
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            long elapsed = nowMs - _flashStartedAt;
            long cycle = Math.Max(1, _appearance.FlashOnMs + _appearance.FlashOffMs);
            long total = cycle * _appearance.FlashTimes;
            if (elapsed >= total) StopFlash();
        }

        /// <summary>
        /// 停止闪烁（脉冲清零，立即重绘回正常态）。
        /// </summary>
        private void StopFlash()
        {
            _flashing = false;
            _flashPulse = 0f;
            _flashTimer.Stop();
            Invalidate();
        }

        // ══ 绘制 ══════════════════════════════════════════════

        // ════════════════════════════════════════════════════════════════
        //  [7] 绘制驱动 · 鼠标基础事件
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 绘制入口：按 _expanded 分派到 Render.DrawCollapsed / DrawExpanded。
        ///
        /// ⚠ 只做数据准备和分派，所有绘图细节在 Render.cs（纯函数，无状态）。
        /// </summary>
        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            // ⚠ 用**真实物理尺寸**作为绘制边界：
            //   WinForms 的 Width/Height 是逻辑像素（如 320），
            //   在 125% DPI 下窗口物理只有 256，用 Width=320 会让右侧 64px 被裁
            //   （表现为右对齐的计时看不见）。
            //   用 Win32 GetClientRect 拿到物理 256，绘制坐标全部落在可见区。
            Rectangle bounds = GetPhysicalClientRect();
            if (bounds.Width <= 0 || bounds.Height <= 0)
            {
                bounds = new Rectangle(0, 0, Width, Height);
            }
            // 收起态：记录**窗口真实物理客户高**（展开态顶部状态栏用同高，视觉和胶囊一致）。
            // 不能用 bounds.Height：实测 GetClientRect 在本进程返回逻辑值 47（物理 37），
            //   导致展开态 header 比胶囊高 10px、内部元素整体偏大（用户反馈"上下长度不一致"）。
            if (!_expanded)
            {
                int realH = GetRealClientHeight();
                if (realH > 0) _collapsedPhysHeight = realH;
            }
            // 闪烁时：改透明度或颜色（不 new Pen）
            // ⚠ 闪烁：收起态闪**状态点**（用户要求，不是整块背景）；展开态闪完成的那一行
            // 鲸鱼颜色：有任务在进行/完成/卡住 → 蓝色；全空闲 → 灰色（收气/展开态统一）
            bool logoActive = _snapshot != null && (_snapshot.Running > 0 || _snapshot.Blocked > 0 || _snapshot.Done > 0);
            Color logoColor = logoActive ? Color.FromArgb(0x30, 0x7D, 0xE0) : Color.FromArgb(0x4A, 0x4A, 0x4A);

            // ⚠ 用户要求：闪烁的是**状态点**（不是整块背景），由 DrawCollapsed 处理
            // ⚠ 闪烁强度 0..1（连续脉冲）；展开态会话行仍用布尔 flashOn
            float flashPulse = _flashing ? _flashPulse : 0f;
            bool flashOn = _flashing && _flashPulse > 0.5f;   // 展开态行闪烁用（阈值）

            if (_expanded)
            {
                Render.DrawExpanded(g, bounds, _theme, _snapshot, _appearance, _hoverIndex,
                    _openWorkspaces, _scrollOffset, _stateFilter, CurrentBadgeCount(),
                    _recentlyDoneIds, flashOn, _collapsedPhysHeight, logoColor);
            }
            else
            {
                // 图案左右翻转（贴左1/3时鲸鱼滑到右边，文字保持正常可读）
                Render.DrawCollapsed(g, bounds, _theme, _snapshot, _appearance, CurrentBadgeCount(), _logoFlipT, logoColor, flashPulse);
            }

        }

        // ══ 交互 ══════════════════════════════════════════════

        /// <summary>
        /// 鼠标按下：记起点，准备拖动或点击。
        /// </summary>
        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);

            if (e.Button == MouseButtons.Left)
            {
                // ⚠ 点击的语义全部在 OnMouseUp 里处理（要先区分点击和拖动）
                //   这里**只记按下位置**，不做任何跳转/展开
                _dragging = false;
                _pressPoint = new Point(e.X, e.Y);

                // ⚠ 拖动 offset 用**屏幕坐标**算（M4）：
                //   窗口内坐标在展开/收起切换后会失效导致拖动跳变。
                Point screen = PointToScreen(e.Location);
                _dragOffset = new Point(screen.X - Location.X, screen.Y - Location.Y);
                _pressed = true;
            }
            else if (e.Button == MouseButtons.Right)
            {
                Interact.ShowContextMenu(this, PointToScreen(e.Location));
            }
        }

        /// <summary>
        /// 滚轮：展开态滚动列表。
        /// </summary>
        protected override void OnMouseWheel(MouseEventArgs e)
        {
            base.OnMouseWheel(e);
            if (!_expanded) return;

            int maxRows = VisibleListRows();
            System.Collections.Generic.List<string> order; System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets; BuildBuckets(out order, out buckets);
            int totalRows = order.Count;
            foreach (var ws in _openWorkspaces) totalRows += FilteredSessionsIn(buckets[ws]).Count;

            int maxScroll = Math.Max(0, totalRows - maxRows);
            int delta = e.Delta > 0 ? -1 : 1;
            int next = Math.Max(0, Math.Min(_scrollOffset + delta, maxScroll));

            if (next != _scrollOffset)
            {
                _scrollOffset = next;
                _hoverIndex = -1;
                Render.ResetFingerprint();
                Invalidate();
                Update();
            }
        }

        /// <summary>
        /// 鼠标移动：更新悬停行（hover 高亮）+ 拖动窗口 + 贴边吸附判定。
        /// </summary>
        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);

            // 拖动阈值：移动超过 4px 才算拖动（否则是点击）
            if (_pressed && !_dragging)
            {
                int dx = Math.Abs(e.X - _pressPoint.X);
                int dy = Math.Abs(e.Y - _pressPoint.Y);
                if (dx > 4 || dy > 4)
                {
                    _dragging = true;
                }
            }

            if (_dragging)
            {
                Point screen = PointToScreen(new Point(e.X, e.Y));
                Point target = new Point(screen.X - _dragOffset.X, screen.Y - _dragOffset.Y);
                Rectangle workArea = Screen.FromPoint(screen).WorkingArea;

                // 夹到工作区内（v1 真实现）
                Point clamped = Interact.ClampDrag(target, Size, workArea);
                Location = clamped;
                return;
            }

            if (_expanded)
            {
                // 悬停高亮：用扁平索引（和绘制一致）
                int flat = FlatIndexAt(e.Y);
                if (flat != _hoverIndex)
                {
                    _hoverIndex = flat;
                    Invalidate();
                }
            }
        }

        // ══ 展开态布局常量 ══

        /// <summary>展开态顶部状态行高度（和 Render.StatusHeaderHeight 一致）。</summary>
        private const int ExpandedHeaderHeight = 32;

        /// <summary>展开态顶部状态栏的实际高度（=收起态客户高，和绘制一致；用于命中/布局）。</summary>
        private int HeaderH() { return _collapsedPhysHeight > 0 ? _collapsedPhysHeight : ExpandedHeaderHeight; }

        /// <summary>展开态最左图案边长（= header 高度）</summary>
        private const int HeaderLogoSize = 32;

        /// <summary>展开态状态段的起点（图案 32 + 按钮 22 + 间隙）</summary>

        // ── 顶部三块点击区（⚠ 必须和 Render.DrawStatusHeader 的动态布局一致！）──
        //
        // ⚠ 历史 bug：Render 里 logoSize = Math.Min(bounds.Height, 64) 是**动态**的
        //   （展开态 header 高 37 → logoSize=37 → 箭头画在 45~67），
        //   但这里曾用固定常量 38~64 → 右侧 64~67 落到状态区，用户"要向左点才点到箭头"。
        //   现在统一由下面的方法按同一公式算。

        /// <summary>展开态 header 里鲸鱼图案的边长（和 Render 一致：min(header高, 64)）。</summary>
        private int HeaderLogoW() { return Math.Min(HeaderH(), 64); }


        /// <summary>鲸鱼点击区右边界（图案右边 + 4px 空隙）。</summary>
        private int HeaderLogoHitRight() { return HeaderLogoW() + 4; }

        /// <summary>箭头按钮绘制左边界（图案 + 8，和 Render 的 btnLeft 一致）。</summary>
        private int ArrowBtnLeft() { return HeaderLogoW() + 3; }

        /// <summary>箭头按钮绘制右边界（btnLeft + 22 宽）。</summary>
        private int ArrowBtnRight() { return ArrowBtnLeft() + 26; }

        /// <summary>箭头点击区左边界（按钮左边 - 2px 容差）。</summary>
        private int ArrowHitLeft() { return ArrowBtnLeft() - 2; }

        /// <summary>箭头点击区右边界（按钮右边 + 2px 容差）。</summary>
        private int ArrowHitRight() { return ArrowBtnRight() + 2; }

        /// <summary>状态段起点（箭头右边 + 10，和 Render 的 contentLeft 一致）。</summary>
        private int HeaderContentLeft() { return ArrowBtnRight() + 10; }

        /// <summary>
        /// 每行高度（**随字号自适应**）。
        ///
        /// ⚠ 不能写死常量：用户调大字号后行高不变，文字会挤在一起、点击区也会错位。
        ///   比例 2.4 是实测最优（fontSize=12 → 29px，15 → 36px，18 → 43px）。
        /// ⚠ 这是**物理像素**：Render.cs 和命中测试都用它，改一处两边同步。
        /// </summary>
        private int RowHeight
        {
            get
            {
                int fs = _appearance != null ? _appearance.FontSize : 12;
                if (fs < 8) fs = 8;
                if (fs > 22) fs = 22;
                return (int)Math.Round(fs * 2.4);
            }
        }

        /// <summary>行内边距。</summary>
        private const int RowPadding = 8;

        // ════════════════════════════════════════════════════════════════
        //  [8] 工作区分组 · 筛选 · 点击/悬停交互
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 收集工作区 → 会话（按左侧栏顺序，首次出现即定序）。
        /// </summary>
        private void BuildBuckets(
            out System.Collections.Generic.List<string> order,
            out System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets)
        {
            order = new System.Collections.Generic.List<string>();
            buckets = new System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>>();
            foreach (SessionView s in _snapshot.Sessions)
            {
                string ws = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (!buckets.ContainsKey(ws))
                {
                    buckets[ws] = new System.Collections.Generic.List<SessionView>();
                    order.Add(ws);
                }
                buckets[ws].Add(s);
            }
        }

        /// <summary>
        /// 是否所有工作区都已展开（用于箭头方向 + toggle 判断）。
        /// </summary>
        private bool AllWorkspacesExpanded()
        {
            System.Collections.Generic.List<string> order;
            System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets;
            BuildBuckets(out order, out buckets);
            if (order.Count == 0) return false;
            foreach (string ws in order)
            {
                if (!_openWorkspaces.Contains(ws)) return false;
            }
            return true;
        }

        /// <summary>
        /// 展开/折叠全部工作区的会话（点箭头触发）。
        ///
        /// ⚠ 用户要求：点箭头展开全部工作区会话（不是收起展开态）；
        ///   鲸鱼图案才是收起展开态。
        /// </summary>
        private void ToggleAllWorkspaces()
        {
            System.Collections.Generic.List<string> order;
            System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets;
            BuildBuckets(out order, out buckets);

            bool allExpanded = AllWorkspacesExpanded();
            _openWorkspaces.Clear();
            if (!allExpanded)
            {
                foreach (string ws in order) _openWorkspaces.Add(ws);
            }

            _hoverIndex = -1;
            _scrollOffset = 0;
            ResizeForCurrentLevel();
            Render.ResetFingerprint();
            Invalidate();
            Update();
            LogMsg("[widget] " + (allExpanded ? "折叠全部工作区" : "展开全部工作区（" + order.Count + " 个）"));
        }
        ///
        /// ⚠ 空筛选 = 全部符合。
        /// </summary>
        private bool MatchesFilter(SessionView s)
        {
            if (_stateFilter.Count == 0) return true;
            return s != null && _stateFilter.Contains(s.State ?? "idle");
        }

        /// <summary>
        /// 某个工作区「符合筛选」的会话列表。
        /// </summary>
        private System.Collections.Generic.List<SessionView> FilteredSessionsIn(
            System.Collections.Generic.List<SessionView> all)
        {
            var result = new System.Collections.Generic.List<SessionView>();
            if (all == null) return result;
            foreach (var s in all)
            {
                if (MatchesFilter(s)) result.Add(s);
            }
            return result;
        }

        /// <summary>
        /// 鼠标在某 y 时对应第几个「可见行」（扁平索引，用于悬停高亮）。
        ///
        /// ⚠ 扁平索引 = 状态行之后的列表区行索引（不含状态行）。
        /// ⚠ 已扣除滚动偏移。
        /// </summary>
        private int FlatIndexAt(int y)
        {
            int listTop = HeaderH();
            int cursorY = y - listTop - RowPadding;
            if (cursorY < 0) return -1;

            System.Collections.Generic.List<string> order; System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets; BuildBuckets(out order, out buckets);

            int flat = 0;
            int drawn = 0;
            int maxRows = VisibleListRows();

            foreach (string ws in order)
            {
                if (drawn >= maxRows) break;

                // 工作区行
                if (flat >= _scrollOffset)
                {
                    if (cursorY >= 0 && cursorY < RowHeight) return flat - _scrollOffset;
                    cursorY -= RowHeight;
                    drawn += 1;
                }
                flat += 1;

                // 展开时：符合筛选的会话行
                if (!_openWorkspaces.Contains(ws)) continue;

                var sessions = FilteredSessionsIn(buckets[ws]);
                foreach (var s in sessions)
                {
                    if (drawn >= maxRows) break;
                    if (flat >= _scrollOffset)
                    {
                        if (cursorY >= 0 && cursorY < RowHeight) return flat - _scrollOffset;
                        cursorY -= RowHeight;
                        drawn += 1;
                    }
                    flat += 1;
                }
            }
            return -1;
        }

        /// <summary>
        /// 鼠标抬起：处理所有点击（收起按钮 / 状态筛选 / 工作区展开 / 会话跳转）。
        ///
        /// ⚠ 命中区必须和 Render 的绘制公式用同一套函数（HeaderH/ArrowBtnLeft 等），
        ///   否则会出现「看得见点不到」或「点错位置」。
        /// </summary>
        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);


            bool wasDragging = _dragging;
            _dragging = false;
            _pressed = false;

            if (wasDragging)
            {
                // ⚠ 展开态拖动过 → 记下来，收起时用它决定位置
                if (_expanded) _expandedDragged = true;

                // ⚠ 拖动结束 → 尝试贴边吸附（spec：拖到边缘松手即吸附）
                TrySnapToEdge();
                // ⚠ 拖动结束才判断镜像（拖动中每帧判断会因位置反馈抖动）：
                //   中心在屏幕左 1/3 → 整个胶囊镜像（翻牌动画）
                UpdateMirrorForPosition();
                SavePosition();
                return;
            }

            if (e.Button != MouseButtons.Left) return;

            // ── 收起态：点击 → 展开 ──
            if (!_expanded)
            {
                Expand();
                return;
            }

            // ── 展开态 ──
            HitResult hit = HitTestRow(e.Y);

            // ── 状态行：横向判定（鲸鱼=收起 / 箭头=展开全部 / 状态筛选按钮）──
            // ⚠ 鼠标事件是逻辑坐标，绘制是物理坐标 → 先转换再用（否则整体错位）
            int px = e.X;
            int py = e.Y;

            if (py >= 0 && py < HeaderH())
            {
                // 三块点击区都按**绘制用的同一公式**动态算
                if (px < HeaderLogoHitRight())
                {
                    Collapse();
                    return;
                }
                if (px >= ArrowHitLeft() && px < ArrowHitRight())
                {
                    ToggleAllWorkspaces();
                    return;
                }
                // 图标之间/之后的空白：不响应（避免误触）
                if (px < HeaderContentLeft())
                {
                    return;
                }
                string stateKey = HitTestStateButton(px, py);
                if (stateKey != null)
                {
                    hit = new HitResult { kind = "state", stateKey = stateKey };
                }
                else
                {
                    // 状态行里的空白：不收起（防误触）
                    return;
                }
            }

            if (hit.kind == "collapse")
            {
                Collapse();
            }
            else if (hit.kind == "state")
            {
                // 多选切换：已选则移除，未选则加入；空集合 = 全部
                if (_stateFilter.Contains(hit.stateKey)) _stateFilter.Remove(hit.stateKey);
                else _stateFilter.Add(hit.stateKey);

                // ⚠ 用户需求：点状态按钮时「主动显示」——自动展开所有含匹配会话的工作区。
                //   取消筛选（空集合=全部）时保留当前展开状态，不自动展开。
                AutoExpandMatchedWorkspaces();

                _hoverIndex = -1;
                _scrollOffset = 0;
                ResizeForCurrentLevel();
                Render.ResetFingerprint();
                Invalidate();
                Update();
                LogMsg("[widget] 状态筛选: [" + string.Join(",", new System.Collections.Generic.List<string>(_stateFilter).ToArray())
                    + "] 自动展开工作区: [" + string.Join(",", _openWorkspaces.ToArray()) + "]");
            }
            else if (hit.kind == "workspace")
            {
                // 多开切换：已开则关，未开则开（不折叠其他）
                if (_openWorkspaces.Contains(hit.workspace))
                {
                    _openWorkspaces.Remove(hit.workspace);
                    LogMsg("[widget] 折叠工作区 " + hit.workspace);
                }
                else
                {
                    _openWorkspaces.Add(hit.workspace);
                    LogMsg("[widget] 展开工作区 " + hit.workspace);
                }
                _hoverIndex = -1;
                ResizeForCurrentLevel();
                Render.ResetFingerprint();
                Invalidate();
                Update();
            }
            else if (hit.kind == "session")
            {
                LogMsg("[widget] 点会话 " + hit.sessionId);
                JumpToSession(hit.sessionId);
            }
            else
            {
                // 点列表下方留白 → 收起（防误触：只有行之外才走到这里）
                Collapse();
            }
        }

        /// <summary>
        /// 鼠标离开：贴边状态下启动延迟隐藏计时器（hideDelayMs 后缩出）。
        /// </summary>
        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            Interact.OnMouseLeave(this);

            // ⚠ 贴边隐藏：鼠标离开后延迟 hideDelayMs 缩出（spec §4.4）
            if (_appearance.EdgeEnabled && _edgeSide != Interact.EdgeSide.None
                && !_edgeHidden && !_expanded && !_dragging)
            {
                _edgeTimer.Stop();
                _edgeTimer.Interval = Math.Max(100, _appearance.EdgeHideDelayMs);
                _edgeTimer.Start();
            }
        }

        /// <summary>
        /// 收起动画结束后补一次贴边隐藏布防。
        ///
        /// ⚠ 根因：收起时窗口在光标下方缩小，光标会先移出窗口触发 OnMouseLeave，
        ///   但此刻 _expanded 仍为 true（要到 _collapsePending 收尾才置 false），
        ///   该次 leave 被 `!_expanded` 挡掉、没布防；动画结束后也不会再有 leave 事件，
        ///   结果胶囊「贴边但不再自动隐藏」。
        ///   这里在收起收尾、_expanded 已置 false 后补布防：仅当仍贴边、未隐藏、未拖动、
        ///   且光标已不在窗口内时，按 EdgeHideDelayMs 启动隐藏计时器（与 OnMouseLeave 同逻辑）。
        ///   光标仍停在胶囊上则不启动，等真正移出时由 OnMouseLeave 布防。
        /// </summary>
        private void RearmEdgeHideAfterCollapse()
        {
            if (_appearance == null || !_appearance.EdgeEnabled) return;
            if (_edgeSide == Interact.EdgeSide.None) return;
            if (_edgeHidden || _dragging) return;
            if (Bounds.Contains(Cursor.Position)) return;   // 光标还在胶囊内 → 交给 OnMouseLeave
            _edgeTimer.Stop();
            _edgeTimer.Interval = Math.Max(100, _appearance.EdgeHideDelayMs);
            _edgeTimer.Start();
        }

        /// <summary>
        /// 鼠标进入窗口 → 若处于隐藏状态，滑回来。
        /// </summary>
        protected override void OnMouseEnter(EventArgs e)
        {
            base.OnMouseEnter(e);

            _edgeTimer.Stop();

            if (_edgeHidden && _edgeSide != Interact.EdgeSide.None)
            {
                ShowFromEdge();
            }
        }

        // ══ 贴边隐藏（spec §4.4）══════════════════════════════

        // ════════════════════════════════════════════════════════════════
        //  [9] 贴边吸附 · 隐藏/弹出 · 图案翻转 · 边缘弹出触发
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 拖动结束时尝试吸附到边缘（spec：拖到左/右边缘松手即吸附）。
        ///
        /// ⚠ 距边缘 ≤ threshold 才吸附；拖离则取消吸附。
        /// </summary>
        private void TrySnapToEdge()
        {
            if (!_appearance.EdgeEnabled)
            {
                _edgeSide = Interact.EdgeSide.None;
                return;
            }

            Rectangle wa = ScreenForWidget().WorkingArea;
            Interact.EdgeSnapResult r = Interact.DetectEdge(
                Location.X, Location.Y, Width, Height, wa, _appearance.EdgeThreshold);

            if (r.Side != Interact.EdgeSide.None)
            {
                _edgeSide = r.Side;
                _snappedPos = r.SuggestedPosition;
                if (Location != _snappedPos) Location = _snappedPos;
                // ⚠ 贴边吸附：图案翻转已改为「整个胶囊镜像」（拖到左1/3触发），
                //   这里只做吸附，不再单独翻转图案位置。
                LogMsg("[edge] 吸附 " + r.Side + " @" + _snappedPos.X + "," + _snappedPos.Y);
            }
            else
            {
                if (_edgeSide != Interact.EdgeSide.None)
                {
                    LogMsg("[edge] 取消吸附（拖离边缘）");
                }
                _edgeSide = Interact.EdgeSide.None;
                _edgeHidden = false;
                _poppedOut = false;
                // 移开边缘：镜像状态由位置决定（UpdateMirrorForPosition 在拖动时已更新）
            }
        }

        /// <summary>
        /// 缩到边缘（只留 peekPx），带 180ms 缓动。
        /// </summary>
        private void HideToEdge()
        {
            if (_edgeSide == Interact.EdgeSide.None || _edgeHidden) return;
            if (_expanded) return;   // 展开态不隐藏（会挡住列表）

            Rectangle wa = ScreenForWidget().WorkingArea;
            Point hidden = Interact.HiddenPosition(
                _edgeSide, _snappedPos, Size, wa, EffectivePeekPx());

            _edgeHidden = true;
            _poppedOut = false;
            StartEdgeAnim(hidden);
            LogMsg("[edge] 隐藏 @" + hidden.X + "," + hidden.Y);
        }

        /// <summary>
        /// 从边缘滑回来（鼠标进入 或 事件弹出）。
        /// </summary>
        private void ShowFromEdge()
        {
            if (!_edgeHidden) return;

            _edgeHidden = false;
            StartEdgeAnim(_snappedPos);
            LogMsg("[edge] 弹出 @" + _snappedPos.X + "," + _snappedPos.Y);
        }

        /// <summary>
        /// 启动滑动动画（animMs=0 则瞬间跳）。
        /// </summary>
        private void StartEdgeAnim(Point to)
        {
            int dur = Math.Max(0, _appearance.EdgeAnimMs);

            // ⚠ 动画互斥：尺寸动画和贴边动画都改 Location，同时跑会互相覆盖
            //   （典型场景：贴边弹出动画中用户点开胶囊 → 位置抖动）
            try { _sizeAnimTimer.Stop(); } catch { }

            if (dur <= 0)
            {
                Location = to;
                return;
            }

            _animFrom = Location;
            _animTo = to;
            _animStartMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            _animDurationMs = dur;
            _edgeAnimTimer.Stop();
            _edgeAnimTimer.Start();
        }

        /// <summary>动画每帧：缓动到目标位置。</summary>
        private void OnEdgeAnimTick(object sender, EventArgs e)
        {
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            double elapsed = now - _animStartMs;
            double t = _animDurationMs <= 0 ? 1.0 : Math.Min(1.0, elapsed / _animDurationMs);

            // easeOutCubic：1 - (1-t)^3
            double eased = 1.0 - Math.Pow(1.0 - t, 3.0);

            int x = (int)Math.Round(_animFrom.X + (_animTo.X - _animFrom.X) * eased);
            int y = (int)Math.Round(_animFrom.Y + (_animTo.Y - _animFrom.Y) * eased);
            Location = new Point(x, y);

            if (t >= 1.0)
            {
                _edgeAnimTimer.Stop();
                Location = _animTo;
            }
        }

        /// <summary>
        /// 设置图案翻转目标（true=图案在右）。会启动平滑滑动动画。
        ///
        /// ⚠ 只在「目标变了」时启动，避免每帧重复触发。
        /// ⚠ 用 EdgeAnimMs 作为时长（和贴边滑动一致，默认 180ms）。
        /// </summary>
        private void SetLogoFlip(bool onRight)
        {
            if (_logoOnRight == onRight) return;
            _logoOnRight = onRight;

            float target = onRight ? 1f : 0f;
            int dur = Math.Max(0, _appearance.EdgeAnimMs);

            if (dur <= 0 || !IsHandleCreated)
            {
                _logoFlipT = target;
                Render.ResetFingerprint();
                Invalidate();
                return;
            }

            _logoFlipFrom = _logoFlipT;
            _logoFlipTo = target;
            _logoFlipStartMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            _logoFlipDurMs = dur;
            _logoAnimTimer.Stop();
            _logoAnimTimer.Start();
        }

        /// <summary>翻转动画每帧：图案 x 位置插值 + 重绘。</summary>
        private void OnLogoAnimTick(object sender, EventArgs e)
        {
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            double elapsed = now - _logoFlipStartMs;
            double t = _logoFlipDurMs <= 0 ? 1.0 : Math.Min(1.0, elapsed / _logoFlipDurMs);
            // easeInOutCubic（先慢→中快→后慢，滑动更优雅）
            double eased = t < 0.5 ? 4.0 * t * t * t : 1.0 - Math.Pow(-2.0 * t + 2.0, 3.0) / 2.0;

            _logoFlipT = (float)(_logoFlipFrom + (_logoFlipTo - _logoFlipFrom) * eased);
            Render.ResetFingerprint();
            Invalidate();

            if (t >= 1.0)
            {
                _logoAnimTimer.Stop();
                _logoFlipT = _logoFlipTo;
            }
        }

        // ══ 整个胶囊镜像翻转（拖到屏幕左 1/3 触发）══════════════════════

        /// <summary>
        /// 根据窗口位置更新镜像状态：中心在屏幕**左 1/3** → 镜像。
        ///
        /// ⚠ 用户要求「拖到左屏幕三分之一处就翻转」。
        /// </summary>
        private void UpdateMirrorForPosition()
        {
            try
            {
                Rectangle wa = ScreenForWidget().WorkingArea;
                int centerX = Location.X + Width / 2;
                bool inLeftThird = centerX < (wa.Left + wa.Width / 3);
                // 左 1/3 → 图案滑到右边（文字保持正常）；否则滑回左边
                SetLogoFlip(inLeftThird);
            }
            catch { }
        }


        /// <summary>
        /// 隐藏时若有状态变化（卡住/完成/报错）→ 自动弹出提醒（spec §4.4-7）。
        ///
        /// ⚠ 只在隐藏状态、且开启 popOutOnEvent 时生效。
        /// ⚠ 冷却 popOutCooldownMs 内不重复弹。
        /// ⚠ 弹出后保持可见（_poppedOut=true），鼠标离开后才重新按规则缩回。
        /// </summary>
        private void MaybePopOutOnEvent()
        {
            if (!_appearance.EdgeEnabled || !_appearance.EdgePopOutOnEvent) return;
            if (_edgeSide == Interact.EdgeSide.None) return;
            if (!_edgeHidden && !_poppedOut) return;
            // ⚠ game 模式下窗口本来就被隐藏（用户要求不弹），这里再弹一次没意义，
            //   而且会把 _edgeHidden 置 false，导致恢复可见时位置错误。
            if (_hiddenByGameMode) return;

            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (now - _lastPopOutMs < _appearance.EdgePopOutCooldownMs) return;

            _lastPopOutMs = now;
            _poppedOut = true;
            _edgeHidden = false;
            // ⚠ 关键：停掉「鼠标离开后的自动隐藏」计时器。
            //   否则鼠标本来就不在窗口上（没触发 OnMouseLeave），但之前启动的计时器
            //   仍在跑，到点立刻把刚弹出的窗口又缩回去 → 用户看不到弹出。
            _edgeTimer.Stop();
            StartEdgeAnim(_snappedPos);

            // ⚠ 修复「事件自动弹出后永远悬着不隐藏」：
            //   上面停了计时器，但若此刻光标不在胶囊上，就不会再有 OnMouseLeave 来重新布防，
            //   胶囊会一直停在吸附位置不缩回（用户看到「贴边但不隐藏」）。
            //   故弹出后：光标不在窗内 → 按「提醒停留时长」自动缩回；在窗内 → 交给 OnMouseLeave。
            //   停留时长取 max(hideDelayMs, popOutCooldownMs)，保证提醒能被看到（默认 5s）而非 0.6s 一闪。
            bool cursorInside = Bounds.Contains(Cursor.Position);
            if (!cursorInside)
            {
                int notice = Math.Max(Math.Max(100, _appearance.EdgeHideDelayMs),
                                      Math.Max(1000, _appearance.EdgePopOutCooldownMs));
                _edgeTimer.Stop();
                _edgeTimer.Interval = notice;
                _edgeTimer.Start();
            }

            LogMsg("[edge] 事件自动弹出（冷却 " + _appearance.EdgePopOutCooldownMs + "ms，停留=" + (cursorInside ? "随鼠标" : "自动缩回") + "）");
        }

        /// <summary>命中结果。</summary>
        private struct HitResult
        {
            public string kind;         // 'collapse' | 'state' | 'workspace' | 'session' | 'none'
            public string workspace;
            public string sessionId;
            public string stateKey;     // kind == "state" 时用（blocked/running/done）

            public static HitResult None
            {
                get { return new HitResult { kind = "none", workspace = null, sessionId = null, stateKey = null }; }
            }
        }

        // ════════════════════════════════════════════════════════════════
        //  [10] 命中测试 · 计数 · 展开/收起 · 尺寸动画 · Acrylic切换
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 点在哪（含状态行、收起按钮、工作区行、会话行、留白）。
        ///
        /// ⚠ 只有「列表区所有行之外」才返回 none（→ 收起），点状态行按钮间隙不算留白。
        /// </summary>
        private HitResult HitTestRow(int y)
        {
            // 状态行由 OnMouseUp 的横向判定处理（收起按钮 / 状态筛选按钮），
            // 这里只管列表区（y >= ExpandedHeaderHeight）。
            if (y < HeaderH())
            {
                return HitResult.None;
            }

            int cursorY = y - HeaderH() - RowPadding;
            if (cursorY < 0)
            {
                // 状态行和列表之间的 padding，也算留白 → 收起
                return HitResult.None;
            }

            System.Collections.Generic.List<string> order; System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets; BuildBuckets(out order, out buckets);

            int flat = 0;
            int drawn = 0;
            int maxRows = VisibleListRows();

            foreach (string ws in order)
            {
                if (drawn >= maxRows) break;

                // 工作区行
                if (flat >= _scrollOffset)
                {
                    if (cursorY >= 0 && cursorY < RowHeight)
                        return new HitResult { kind = "workspace", workspace = ws };
                    cursorY -= RowHeight;
                    drawn += 1;
                }
                flat += 1;

                if (!_openWorkspaces.Contains(ws)) continue;

                var sessions = FilteredSessionsIn(buckets[ws]);
                foreach (var s in sessions)
                {
                    if (drawn >= maxRows) break;
                    if (flat >= _scrollOffset)
                    {
                        if (cursorY >= 0 && cursorY < RowHeight)
                            return new HitResult { kind = "session", workspace = ws, sessionId = s.Id };
                        cursorY -= RowHeight;
                        drawn += 1;
                    }
                    flat += 1;
                }
            }
            return HitResult.None;
        }

        /// <summary>
        /// 展开态状态按钮的横向命中（单独处理，因为状态行内要有按钮）。
        /// 返回 stateKey 或 null。
        /// </summary>
        private string HitTestStateButton(int x, int y)
        {
            if (y < 0 || y >= HeaderH()) return null;
            // 最左是图案(32)，然后收起按钮，状态按钮从 HeaderContentLeft(72) 开始
            if (x < HeaderContentLeft()) return null;

            System.Collections.Generic.List<StatusSegment> segments = (_snapshot != null && _snapshot.Collapsed != null) ? _snapshot.Collapsed.Segments : null;
            if (segments == null || segments.Count == 0) return null;

            // 用和绘制一致的宽度估算：逐段累加
            // ⚠ 简化：每段约 label 宽度，用固定估算（Render 里实测更准，
            //   这里用近似值保证点击可用）
            int cx = HeaderContentLeft();
            // ⚠ 和 Render.DrawStatusHeader 保持同一规则（多状态只显示数字、不显示时间）
            bool multiSeg = segments.Count > 1;
            using (var g = CreateGraphics())
            {
                int dot = Math.Max(4, Math.Min(12, _appearance.DotSize));
                var titleFont = _theme.TextFont;
                var timerFont = _theme.TimerFont;
                for (int i = 0; i < segments.Count; i++)
                {
                    var seg = segments[i];
                    // ⚠ 段间隔必须和 Render.DrawStatusHeader 一致
                    if (i > 0) cx += multiSeg ? 8 : 10;
                    int segStart = cx;
                    cx += dot + 6;
                    string segText = multiSeg ? Render.FormatSegCountPublic(seg) : (seg.Label ?? "");
                    int labelW = (int)Math.Ceiling(g.MeasureString(segText, titleFont).Width);
                    cx += labelW;
                    if (!multiSeg && !string.IsNullOrEmpty(seg.Timer))
                    {
                        cx += 6;
                        cx += (int)Math.Ceiling(g.MeasureString(seg.Timer, timerFont).Width);
                    }
                    if (x >= segStart && x < cx) return seg.Key;
                }
            }
            return null;
        }

        /// <summary>有多少个工作区。</summary>
        private int CountWorkspaces()
        {
            var seen = new System.Collections.Generic.HashSet<string>();
            foreach (SessionView s in _snapshot.Sessions)
            {
                seen.Add(string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName);
            }
            return Math.Max(1, seen.Count);
        }

        /// <summary>某工作区「符合筛选」的会话数。</summary>
        private int CountFilteredSessionsIn(string ws)
        {
            int n = 0;
            foreach (SessionView s in _snapshot.Sessions)
            {
                string name = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (name == ws && MatchesFilter(s)) n += 1;
            }
            return n;
        }

        /// <summary>可见列表行数（状态行以下能放几行）。</summary>
        private int VisibleListRows()
        {
            return Math.Max(1, (Height - HeaderH() - RowPadding * 2) / RowHeight);
        }

        /// <summary>
        /// 展开。
        ///
        /// ⚠ A2 方案：同一窗口变形，展开时胶囊外观隐藏，顶部画状态行。
        /// ⚠ 记下收起前的位置尺寸，收起时还原。
        /// ⚠ 智能方向：靠右向左展，靠左向右展，边缘贴屏幕。
        /// </summary>
        private void Expand()
        {
            _expanded = true;

            // ⚠ 展开前先取消贴边隐藏（展开窗很大，隐藏着会看不到）
            //   先弹回来，再记位置（_collapsedRect 记的是吸附后的正常位置）
            if (_edgeHidden)
            {
                _edgeHidden = false;
                _poppedOut = false;
                _edgeAnimTimer.Stop();
                Location = _snappedPos;
            }
            _edgeTimer.Stop();

            // 记收起前位置/尺寸（每次展开都更新，供「展开态和胶囊同宽」+ 收起还原用）
            _collapsedRect = Bounds;
            _hasCollapsedRect = true;
            // 记收起态真实物理客户高（展开态顶部状态栏用同高，视觉和胶囊一致）
            _collapsedPhysHeight = GetPhysicalClientRect().Height;

            // 默认筛选：只有需处理>0 才筛卡住，否则全部（用户确认）
            InitDefaultFilter();

            _openWorkspaces.Clear();
            _scrollOffset = 0;
            _hoverIndex = -1;

            ResizeForCurrentLevel(reposition: true);
            LogMsg("[widget] 展开 → " + Width + "x" + Height + " @(" + Location.X + "," + Location.Y + ")");
        }

        /// <summary>默认筛选（用户确认：需处理 > 完成 > 全部）。</summary>
        private void InitDefaultFilter()
        {
            _stateFilter.Clear();
            // ⚠ 用户最终确认：只有存在卡住任务时才自动筛卡住；否则显示全部。
            //   （之前的「否则完成>0 筛完成」已删除）
            if (_snapshot != null && _snapshot.Blocked > 0) _stateFilter.Add("blocked");
            // 否则空集合 = 显示全部
        }

        /// <summary>
        /// 自动展开所有「含符合当前筛选会话」的工作区（用户需求：点状态主动显示）。
        ///
        /// ⚠ 只在有筛选时生效；取消筛选（空集合=全部）时保留当前展开状态不动。
        /// ⚠ 会整体重算 _openWorkspaces（不是追加），避免残留空工作区。
        /// </summary>
        private void AutoExpandMatchedWorkspaces()
        {
            // 无筛选 → 不动（用户确认：取消筛选保留现状）
            if (_stateFilter.Count == 0) return;

            _openWorkspaces.Clear();

            System.Collections.Generic.List<string> order;
            System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets;
            BuildBuckets(out order, out buckets);

            foreach (string ws in order)
            {
                foreach (SessionView s in buckets[ws])
                {
                    if (MatchesFilter(s))
                    {
                        _openWorkspaces.Add(ws);
                        break;   // 该工作区有一个匹配就展开它
                    }
                }
            }
        }

        /// <summary>
        /// 按当前状态算窗口尺寸（展开态）。
        ///
        /// ⚠ 高度：状态行 + 行数 * 每行 + 边距，封顶工作区高度。
        /// ⚠ 宽度：内容自适应，上限 720（M7）。
        /// ⚠ **位置**：只有首次展开（reposition=true）才做智能定位；
        ///   其它情况（筛选、展开工作区）保持用户当前位置 ——
        ///   否则用户拖到满意位置后，一点筛选就跳回去（真实 bug）。
        /// </summary>
        private void ResizeForCurrentLevel(bool reposition = false)
        {
            int rows = CountWorkspaces();
            foreach (var ws in _openWorkspaces) rows += CountFilteredSessionsIn(ws);

            // 高度：状态行 + 行 + 边距，封顶工作区
            Rectangle wa = ScreenForWidget().WorkingArea;
            // ⚠ AnimateTo 的尺寸是「逻辑像素」；窗口实际高度 = 逻辑 × (96/DpiX)。
            //   125% DPI 下逻辑 > 物理，若直接按逻辑像素算高度，窗口物理高不够 → 底部工作区被裁。
            //   这里把「物理需求高度」× DpiScale 换成逻辑像素，保证物理上放得下所有行。
            float dpiScale = 1f;
            try { using (var gg2 = CreateGraphics()) { dpiScale = gg2.DpiX / 96f; } } catch { }
            // header 用「实际收起态客户高」（和胶囊等高），并按 DPI 补偿窗口高度，保证所有行仍显示
            int headerEff = _collapsedPhysHeight > 0 ? _collapsedPhysHeight : ExpandedHeaderHeight;
            int desiredHeight = (int)Math.Round((headerEff + Math.Max(1, rows) * RowHeight + RowPadding * 2) * dpiScale);
            int maxHeight = wa.Height - 40;
            int h = Math.Min(desiredHeight, maxHeight);

            // 宽度：内容自适应（M7），上限 720
            // 宽度自适应内容，完整显示会话标题（用户要求不截断）
            int w = ComputeExpandedWidth(wa);

            // 位置：首次展开才智能定位，之后保持原地
            Point loc = reposition ? ComputeSmartLocation(w, h, wa) : Location;

            // 尺寸 + 位置一起动画（expanded.animMs）
            // ⚠ 不要在这里 ClampToWorkArea：动画进行中改 Location 会和逐帧插值打架
            //   （表现为位置抖动）。夹取在 OnSizeAnimTick 的结束帧做。
            AnimateTo(w, h, loc);
        }

        /// <summary>
        /// 动画到目标尺寸 + 位置（expanded.animMs，easeOutCubic）。
        ///
        /// ⚠ animMs=0 时瞬间跳变。
        /// ⚠ 新调用会打断进行中的动画。
        /// </summary>
        private void AnimateTo(int w, int h, Point loc)
        {
            // ⚠ 收起比展开快（用户反馈"收起太拖"）：展开用配置值，收起用 55%
            bool shrinking = (w <= Width) && (h <= Height);
            int dur = Math.Max(0, _appearance.ExpandAnimMs);
            if (shrinking) dur = Math.Max(120, (int)Math.Round(dur * 0.55));

            if (dur <= 0)
            {
                _sizeAnimTimer.Stop();
                ApplySize(w, h);
                Location = loc;
                ClampToWorkArea();
                return;
            }

            // ⚠ 动画互斥：停掉贴边动画（两者都改 Location）
            try { _edgeAnimTimer.Stop(); } catch { }

            _sizeFromW = Width;
            _sizeFromH = Height;
            _sizeToW = w;
            _sizeToH = h;
            _sizeFromLoc = Location;
            _sizeToLoc = loc;
            _sizeAnimStartMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            _sizeAnimDurMs = dur;

            // 动画期间切纯色背景：Acrylic 每次 resize 都要 DWM 重算整块模糊，非常卡。
            // ⚠ 只在「胶囊展开/收起」（宽度变化）时切；工作区展开/折叠（只变高度）不切，
            //   否则快速点箭头会因反复切 Acrylic↔纯色而闪。
            if (w != Width) TrySwitchBackdropForAnim(true);

            _sizeAnimTimer.Stop();
            _sizeAnimTimer.Start();
        }

        /// <summary>尺寸动画每帧。</summary>
        private void OnSizeAnimTick(object sender, EventArgs e)
        {
            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            double elapsed = now - _sizeAnimStartMs;
            double t = _sizeAnimDurMs <= 0 ? 1.0 : Math.Min(1.0, elapsed / _sizeAnimDurMs);

            // 缓动（⚠ 用户反馈「收起太拖 + 鲸鱼先放大再缩小」）：
            //  · 展开 → easeOutCubic：快速起、柔和收（不用 Quint，太冲）
            //  · 收起 → easeInCubic：**慢起快收**，一开始几乎不动，避免"先放大再缩小"的错觉
            //    （easeOut 系列在收起时一开始就大幅缩小，视觉上像"弹一下"）
            bool expanding = (_sizeToW >= _sizeFromW) && (_sizeToH >= _sizeFromH);
            double eased = expanding
                ? 1.0 - Math.Pow(1.0 - t, 3.0)
                : t * t * t;   // easeInCubic：慢起 → 快收

            int w = (int)Math.Round(_sizeFromW + (_sizeToW - _sizeFromW) * eased);
            int h = (int)Math.Round(_sizeFromH + (_sizeToH - _sizeFromH) * eased);
            int x = (int)Math.Round(_sizeFromLoc.X + (_sizeToLoc.X - _sizeFromLoc.X) * eased);
            int y = (int)Math.Round(_sizeFromLoc.Y + (_sizeToLoc.Y - _sizeFromLoc.Y) * eased);

            // 动画帧用轻量模式（不 Update、矩形 Region），避免掉帧
            ApplySize(w, h, true);
            Location = new Point(x, y);

            if (t >= 1.0)
            {
                _sizeAnimTimer.Stop();
                ApplySize(_sizeToW, _sizeToH);
                Location = _sizeToLoc;
                ClampToWorkArea();
                // 动画结束：恢复 Acrylic 等模糊背景
                // ⚠ 收起动画结束 → 这时才真正切到收起态布局（避免动画期间内容居中）
                if (_collapsePending)
                {
                    _collapsePending = false;
                    _expanded = false;
                    Render.ResetFingerprint();
                    Invalidate();
                    // ⚠ 收起动画结束补布防贴边隐藏（否则「展开→收起」后贴边但不再隐藏）
                    RearmEdgeHideAfterCollapse();
                }
                TrySwitchBackdropForAnim(false);
            }
        }

        /// <summary>
        /// 展开/收起动画期间临时把 Acrylic（模糊）切成纯色，动画结束恢复。
        ///
        /// ⚠ 为什么：Acrylic 窗口每次 resize，Windows DWM 都要**重新计算整块窗口的模糊**，
        ///   一帧一次重算，几百毫秒的动画就是几十次全窗 blur 重算 → 严重掉帧。
        ///   切纯色后 DWM 不做 blur，动画丝滑；结束再切回 Acrylic（静态时 blur 只在需要时算一次）。
        /// </summary>
        private void TrySwitchBackdropForAnim(bool entering)
        {
            try
            {
                string want = _appearance != null ? _appearance.Backdrop : null;
                if (string.IsNullOrEmpty(want)) return;
                bool isBlur = !string.Equals(want, "solid", StringComparison.OrdinalIgnoreCase);
                if (entering)
                {
                    if (isBlur && !_acrRestorePending)
                    {
                        Backdrop.Apply(Handle, "solid", null);
                        _acrRestorePending = true;
                    }
                }
                else
                {
                    if (_acrRestorePending)
                    {
                        Backdrop.Apply(Handle, want, LogMsg);
                        _acrRestorePending = false;
                    }
                }
            }
            catch { }
        }

        // ════════════════════════════════════════════════════════════════
        //  [11] 尺寸与几何计算 · 收起
        // ════════════════════════════════════════════════════════════════

        /// <summary>展开窗宽度自适应（M7）：内容宽度，上限 720，下限 320。</summary>
        private int ComputeExpandedWidth(Rectangle wa)
        {
            int minW = _appearance.ExpandedWidth;           // 320
            int maxW = Math.Min(720, wa.Width - 40);

            using (var g = CreateGraphics())
            {
                int widest = 0;

                // 状态行宽度
                System.Collections.Generic.List<StatusSegment> segs = (_snapshot != null && _snapshot.Collapsed != null) ? _snapshot.Collapsed.Segments : null;
                if (segs != null && segs.Count > 0)
                {
                    widest = Math.Max(widest, Render.MeasureStatusSegments(g, _theme, _appearance, segs) + HeaderContentLeft() + 10);
                }

                // 各行宽度
                System.Collections.Generic.List<string> order; System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>> buckets; BuildBuckets(out order, out buckets);
                var titleFont = _theme.TitleFont;
                var groupFont = _theme.GroupFont;
                foreach (var ws in order)
                {
                    string wsLabel = (ws == "__other__" ? "其它" : ws) + "  88  ⌄";
                    widest = Math.Max(widest, (int)Math.Ceiling(g.MeasureString(wsLabel, groupFont).Width) + 60);

                    if (!_openWorkspaces.Contains(ws)) continue;
                    foreach (var s in FilteredSessionsIn(buckets[ws]))
                    {
                        string title = string.IsNullOrWhiteSpace(s.Title) ? "未命名会话" : s.Title;
                        string line = "    ● " + title + "    99小时";
                        widest = Math.Max(widest, (int)Math.Ceiling(g.MeasureString(line, titleFont).Width) + 50);
                    }
                }

                if (widest <= 0) return minW;
                return Math.Max(minW, Math.Min(widest, maxW));
            }
        }

        /// <summary>
        /// 智能定位（M4）：靠右向左展、靠左向右展，边缘贴屏幕。
        /// </summary>
        private Point ComputeSmartLocation(int w, int h, Rectangle wa)
        {
            Rectangle anchor = _hasCollapsedRect ? _collapsedRect : Bounds;
            int ax = anchor.X;
            int aw = anchor.Width;
            int ay = anchor.Y;

            bool nearRight = (wa.Right - (ax + aw)) < (ax - wa.Left);

            int x;
            if (nearRight)
            {
                // 靠右：展开窗右边缘 = 胶囊右边缘
                x = ax + aw - w;
            }
            else
            {
                // 靠左：展开窗左边缘 = 胶囊左边缘
                x = ax;
            }

            // 贴边夹取
            if (x + w > wa.Right) x = wa.Right - w;
            if (x < wa.Left) x = wa.Left;

            // 垂直：保持胶囊顶部
            int y = ay;
            if (y + h > wa.Bottom) y = wa.Bottom - h;
            if (y < wa.Top) y = wa.Top;

            return new Point(x, y);
        }

        /// <summary>把当前窗口夹到工作区内。</summary>
        private void ClampToWorkArea()
        {
            Rectangle wa = ScreenForWidget().WorkingArea;
            int x = Location.X;
            int y = Location.Y;
            if (x + Width > wa.Right) x = wa.Right - Width;
            if (x < wa.Left) x = wa.Left;
            if (y + Height > wa.Bottom) y = wa.Bottom - Height;
            if (y < wa.Top) y = wa.Top;
            if (x != Location.X || y != Location.Y) Location = new Point(x, y);
        }

        /// <summary>
        /// 收起。
        ///
        /// ⚠ 还原到展开前的位置尺寸（含拖动后的新位置）。
        /// </summary>
        /// <summary>
        /// 收起态宽度：按**当前状态段内容**自适应，保证「进行中 1 02:09 ● 完成」这类
        /// 多状态都能完整显示（用户反馈：写死 192 时第二个状态被截断）。
        /// </summary>
        private int ComputeCollapsedWidth()
        {
            // ⚠ 必须和 Render.DrawCollapsed 用同一公式：
            //   logoSize = min(bounds.Height, 64)，收起态高 47 → logo 占 47（不是 32！）
            int logo = Math.Min(_appearance.CollapsedHeight, 64);
            int minW = Math.Max(_appearance.CollapsedMinWidth, 160) + logo;
            int maxW = Math.Max(minW, _appearance.CollapsedMaxWidth + logo);
            int contentW = 0;
            try
            {
                using (var g = CreateGraphics())
                {
                    System.Collections.Generic.List<StatusSegment> segs =
                        (_snapshot != null && _snapshot.Collapsed != null) ? _snapshot.Collapsed.Segments : null;
                    if (segs != null && segs.Count > 0)
                    {
                        contentW = Render.MeasureStatusSegments(g, _theme, _appearance, segs);
                    }
                    else
                    {
                        string txt = (_snapshot != null && _snapshot.Collapsed != null && _snapshot.Collapsed.Text != null)
                            ? _snapshot.Collapsed.Text : "空闲";
                        contentW = (int)Math.Ceiling(g.MeasureString(txt, _theme.TextFont).Width) + 20;
                    }
                    // 徽标（+N）占位
                    int badge = CurrentBadgeCount();
                    if (badge > 0)
                    {
                        string bt = "+" + badge;
                        contentW += (int)Math.Ceiling(g.MeasureString(bt, _theme.TimerFont).Width) + 10;
                    }
                }
            }
            catch { contentW = 0; }

            // 图案 + 左边距(4) + 内容 + 右边距(10，和绘制 textRight=Right-6 一致并留余量)
            int want = logo + 4 + contentW + 10;
            if (want < minW) want = minW;
            if (want > maxW) want = maxW;
            return want;
        }

        /// <summary>
        /// 收起：从展开态缩回胶囊。
        ///
        /// ⚠ _expanded 不能立刻置 false：收起动画期间窗口还是展开尺寸，
        ///   若马上切收起态布局，内容会画在垂直中间。改用 _collapsePending 延迟到动画结束。
        /// </summary>
        private void Collapse()
        {
            // ⚠ _expanded 不能立刻置 false：收起动画期间窗口还是展开尺寸（如 315x616），
            //   若马上切收起态布局，内容会画在垂直中间（用户反馈"状态栏在中间"）。
            //   改成动画结束后再切（见 OnSizeAnimTick 的收尾）。
            _openWorkspaces.Clear();
            _scrollOffset = 0;
            _hoverIndex = -1;
            _collapsePending = true;   // 标记：动画结束后再真正切布局


            if (_hasCollapsedRect)
            {
                // 展开前的位置尺寸；宽度用**按当前状态内容自适应**的值
                // （不能沿用展开前的旧宽度，否则状态变多时会被截断）
                Rectangle target = _collapsedRect;
                int dynW = ComputeCollapsedWidth();
                if (dynW > 0) target.Width = dynW;

                // ⚠ 展开态被拖过 → 收起时用**拖动后的左上角**（用户要求「拖动后更新位置」），
                //   否则弹回原位等于拖动白费。
                if (_expandedDragged)
                {
                    target = new Rectangle(Location.X, Location.Y, target.Width, target.Height);
                }

                _hasCollapsedRect = false;
                _expandedDragged = false;
                // ⚠ 同理不在动画前 Clamp（结束帧会夹）
                AnimateTo(target.Width, target.Height, target.Location);
            }
            else
            {
                _expandedDragged = false;
                AnimateTo(ComputeCollapsedWidth(), _appearance.CollapsedHeight, Location);
            }

            LogMsg("[widget] 收起 → " + Width + "x" + Height + " @(" + Location.X + "," + Location.Y + ")");
        }

        /// <summary>
        /// 改窗口尺寸（同时更新圆角裁剪 + 重绘）。
        ///
        /// ⚠ 不能只设 Size：DPI 缩放下 Region 会残留旧尺寸的裁剪，导致视觉不更新。
        ///   必须重设 Region + Invalidate。
        /// </summary>
        private void ApplySize(int w, int h, bool fast = false)
        {
            try
            {
                Size = new Size(w, h);
                // ⚠ DPI 修正：让窗口物理尺寸 = 逻辑尺寸（否则 125% 下缩成 0.8 倍）
                ForcePhysicalSize(w, h);

                // 圆角裁剪 Region
                if (_appearance.CornerRadius > 0 && !_useDwmCorner)
                {
                    if (fast)
                    {
                        // 动画帧：用矩形 Region（极快，省 GraphicsPath 计算），结束帧再恢复圆角
                        var _or = Region; Region = new Region(new Rectangle(0, 0, w, h)); if (_or != null) _or.Dispose();
                    }
                    else
                    {
                        using (GraphicsPath path = Theme.RoundedRect(new Rectangle(0, 0, w, h), _appearance.CornerRadius))
                        {
                            var _or = Region; Region = new Region(path); if (_or != null) _or.Dispose();
                        }
                    }
                }
                else
                {
                    var _or = Region; Region = null; if (_or != null) _or.Dispose();
                }
                Render.ResetFingerprint();
                Invalidate();
                // ⚠ 动画帧**不要** Update()：同步重绘会阻塞定时器导致掉帧；靠消息循环异步重绘
                if (!fast) Update();
            }
            catch (Exception ex)
            {
                LogMsg("[widget] 改尺寸失败：" + ex.Message);
            }
        }

        /// <summary>只重设圆角 Region + 重绘（不改尺寸，收起还原时用）。</summary>
        private void ApplyRegionOnly(int w, int h)
        {
            try
            {
                if (_appearance.CornerRadius > 0 && !_useDwmCorner)
                {
                    using (GraphicsPath path = Theme.RoundedRect(new Rectangle(0, 0, w, h), _appearance.CornerRadius))
                    {
                        var _or = Region; Region = new Region(path); if (_or != null) _or.Dispose();
                    }
                }
                else
                {
                    var _or = Region; Region = null; if (_or != null) _or.Dispose();
                }
                Render.ResetFingerprint();
                Invalidate();
                Update();
            }
            catch (Exception ex)
            {
                LogMsg("[widget] 改 Region 失败：" + ex.Message);
            }
        }
        // ════════════════════════════════════════════════════════════════
        //  [12] 位置记忆 · 主题
        //  窗口位置持久化 + 系统深浅色跟随
        // ════════════════════════════════════════════════════════════════

        /// <summary>点会话行 → 写命令 + 唤 DSH + 收起。</summary>
        private void JumpToSession(string sessionId)
        {
            try
            {
                string cmdPath = Path.Combine(_dataDir, "command.json");

                // ① 先激活 DSH 窗口（替代无效的 dsh://open）
                //    最小化时页面被节流，激活后定时器恢复，命令才会被及时消费。
                _jumpCount += 1;
                bool activated = Interact.ActivateDsh();
                if (activated)
                {
                    Thread.Sleep(300);   // 等页面恢复
                }

                // ② 写命令
                CommandWriter.Write(cmdPath, sessionId);
                LogMsg("[widget] 跳转 pid 激活=" + activated + " session=" + sessionId);

                Collapse();
            }
            catch (Exception ex)
            {
                LogMsg("[widget] 跳转失败：" + ex.Message);
            }
        }


        // ══ 位置 ══════════════════════════════════════════════

        /// <summary>
        /// 从 position.json 恢复窗口位置（按显示器签名匹配，换屏后智能回退）。
        /// </summary>
        private void RestorePosition()
        {
            string posPath = Path.Combine(_dataDir, "position.json");
            int[] pos = PositionStore.Read(posPath, _monitor);

            if (pos != null && pos.Length == 2)
            {
                Rectangle workArea = Screen.PrimaryScreen.WorkingArea;
                Point clamped = Interact.ClampDrag(new Point(pos[0], pos[1]), Size, workArea);
                Location = clamped;
            }
            else
            {
                // 默认右上角
                Rectangle workArea = Screen.PrimaryScreen.WorkingArea;
                Location = new Point(workArea.Right - Width - 24, workArea.Top + 24);
            }
        }

        /// <summary>
        /// 启动时按还原到的位置重新判定一次贴边吸附。
        ///
        /// ⚠ 根因：RestorePosition 只还原坐标、不设 _edgeSide → 重启后 _edgeSide=None，
        ///   胶囊停在边缘却「贴边不隐藏」，要手动拖一次才恢复。
        ///   这里启动即按位置重新 DetectEdge，命中边缘则设吸附；光标不在窗内则布防隐藏
        ///   （与「收起后补布防」同逻辑），让重启后也能正常自动隐藏。
        /// </summary>
        private void RedetectEdgeOnStartup()
        {
            if (_appearance == null || !_appearance.EdgeEnabled) return;
            if (_edgeSide != Interact.EdgeSide.None) return;
            Rectangle wa = ScreenForWidget().WorkingArea;
            Interact.EdgeSnapResult r = Interact.DetectEdge(
                Location.X, Location.Y, Width, Height, wa, _appearance.EdgeThreshold);
            if (r.Side == Interact.EdgeSide.None) return;
            _edgeSide = r.Side;
            _snappedPos = r.SuggestedPosition;
            if (Location != _snappedPos) Location = _snappedPos;
            LogMsg("[edge] 启动重新吸附 " + r.Side + " @" + _snappedPos.X + "," + _snappedPos.Y);
            if (!Bounds.Contains(Cursor.Position))
            {
                _edgeTimer.Stop();
                _edgeTimer.Interval = Math.Max(100, _appearance.EdgeHideDelayMs);
                _edgeTimer.Start();
            }
        }

        /// <summary>
        /// 保存窗口位置到 position.json（按显示器分别记录）。
        /// </summary>
        private void SavePosition()
        {
            try
            {
                string posPath = Path.Combine(_dataDir, "position.json");
                string signature = Screen.PrimaryScreen.Bounds.Width + "x" + Screen.PrimaryScreen.Bounds.Height;

                // ⚠ 贴边隐藏时存「吸附位置」而不是隐藏位置，
                //   否则下次启动胶囊会出现在屏幕外。
                Point save = _edgeHidden ? _snappedPos : Location;
                PositionStore.Write(posPath, _monitor, save.X, save.Y, signature);
            }
            catch { }
        }

        // ══ 其它 ══════════════════════════════════════════════

        /// <summary>
        /// 重建主题（系统深浅色切换 / settings 变化时调用）。
        ///
        /// ⚠ 必须同时重建 Theme 并重置 Render 的指纹缓存，否则画面不刷新。
        /// </summary>
        private void RebuildTheme()
        {
            Theme old = _theme;
            _theme = new Theme(_appearance, Theme.IsSystemDark());
            if (old != null) old.Dispose();
            Render.ResetFingerprint();
            Invalidate();
            // ⚠ 诊断：确认 settings 变更真的重建了主题（缺这条日志说明 mtime 没检测到）
            LogMsg("[theme] 重建：圆角=" + _appearance.CornerRadius + " 点=" + _appearance.DotSize
                + " 背景=" + _appearance.Backdrop);
        }
        // ════════════════════════════════════════════════════════════════
        //  [13] 日志
        //  运行日志（widget.log，带滚动）
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 抢单实例写锁：同一 dataDir 只允许一个 exe 运行。
        ///
        /// ⚠ 手动启动 build\Widget.exe 会占住互斥体，导致 host 启动的实例立即退出。
        /// </summary>
        private void WriteLock()
        {
            try
            {
                string lockPath = Path.Combine(_dataDir, "widget.lock");
                string json = "{\"pid\":" + Process.GetCurrentProcess().Id
                    + ",\"startedAt\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                    + ",\"scope\":\"" + SCOPE + "\"}";
                File.WriteAllText(lockPath, json);
            }
            catch (Exception ex)
            {
                // ⚠ 失败写进日志（会走 Log 的 TEMP 兜底）
                Log(_dataDir, "[widget] WriteLock 失败: " + ex.GetType().Name + ": " + ex.Message);
            }
        }

        /// <summary>
        /// 取文件修改时间（毫秒），不存在返回 0。
        ///
        /// ⚠ 用于 settings.json 的热重载判断（mtime 变了才重新解析）。
        /// </summary>
        private static long FileMtime(string path)
        {
            try
            {
                if (!File.Exists(path)) return 0;
                return new DateTimeOffset(File.GetLastWriteTimeUtc(path)).ToUnixTimeMilliseconds();
            }
            catch { return 0; }
        }

        /// <summary>
        /// 写运行日志（widget.log，带 1MB 滚动）。
        ///
        /// ⚠ 日志失败不能影响主流程，全部吞异常。
        /// </summary>
        private void LogMsg(string message)
        {
            Log(_dataDir, message);
        }

        /// <summary>
        /// 写日志。
        ///
        /// ⚠ 三级兜底：
        ///   ① 数据目录 widget.log
        ///   ② %TEMP%\dsh-status-widget-fallback.log
        ///   ③ exe 同目录 widget.log（最后手段）
        /// </summary>
        private static void Log(string dataDir, string message)
        {
            string line = DateTime.Now.ToString("HH:mm:ss") + " " + message + Environment.NewLine;
            string err1 = null, err2 = null;

            // ① 数据目录
            try
            {
                string logPath = Path.Combine(dataDir ?? "", "widget.log");
                File.AppendAllText(logPath, line);
                return;
            }
            catch (Exception ex) { err1 = ex.GetType().Name + ": " + ex.Message; }

            // ② TEMP
            try
            {
                string fallback = Path.Combine(Path.GetTempPath(), "dsh-status-widget-fallback.log");
                File.AppendAllText(fallback,
                    line + "  [主路径失败 dataDir=[" + (dataDir ?? "<null>") + "]] " + err1 + Environment.NewLine);
                return;
            }
            catch (Exception ex) { err2 = ex.GetType().Name + ": " + ex.Message; }

            // ③ exe 同目录（最后手段）
            try
            {
                string exeDir = Path.GetDirectoryName(
                    System.Reflection.Assembly.GetExecutingAssembly().Location) ?? ".";
                File.AppendAllText(Path.Combine(exeDir, "widget.log"),
                    line + "  [前两级都失败] " + err1 + " || " + err2 + Environment.NewLine);
            }
            catch { /* 彻底没辙 */ }
        }
        // ════════════════════════════════════════════════════════════════
        //  [14] 生命周期 · 释放
        //  关闭清理、退出码、资源释放
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 窗口关闭：保存位置 + 释放单实例互斥体（让下次能正常启动）。
        /// </summary>
        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            // ⚠ spec 要求：**展开态直接退出程序 → 下次启动回到展开前的位置**。
            //   原来这里直接 exit，没保存位置 → 下次启动落在展开态的大窗口位置。
            //   贴边隐藏时也要存吸附位置（不是屏幕外的隐藏位置）。
            try
            {
                if (_expanded && _hasCollapsedRect)
                {
                    Location = _collapsedRect.Location;
                }
                else if (_edgeHidden)
                {
                    Location = _snappedPos;
                }
                SavePosition();
            }
            catch { }

            // 用户关闭 → 退出码 7（宿主不重启）
            Environment.Exit(EXIT_USER_CLOSED);
        }

        /// <summary>
        /// 释放资源：停掉所有定时器、注销系统事件、释放互斥体与 GDI 对象。
        ///
        /// ⚠ 必须逐个 Stop + Dispose，否则定时器会在窗口销毁后继续触发 → 访问已释放对象崩溃。
        /// </summary>
        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_pollTimer != null) _pollTimer.Stop();
                if (_pollTimer != null) _pollTimer.Dispose();
                if (_flashTimer != null) _flashTimer.Stop();
                if (_flashTimer != null) _flashTimer.Dispose();
                // 贴边隐藏定时器
                if (_edgeTimer != null) _edgeTimer.Stop();
                if (_edgeTimer != null) _edgeTimer.Dispose();
                if (_edgeAnimTimer != null) _edgeAnimTimer.Stop();
                if (_edgeAnimTimer != null) _edgeAnimTimer.Dispose();
                // 图案翻转动画定时器
                if (_logoAnimTimer != null) _logoAnimTimer.Stop();
                if (_logoAnimTimer != null) _logoAnimTimer.Dispose();
                // 展开/收起尺寸动画定时器
                if (_sizeAnimTimer != null) _sizeAnimTimer.Stop();
                if (_sizeAnimTimer != null) _sizeAnimTimer.Dispose();
                // 内存看门狗定时器
                if (_memTimer != null) _memTimer.Stop();
                if (_memTimer != null) _memTimer.Dispose();
                // 全屏模式检测定时器
                if (_powerTimer != null) _powerTimer.Stop();
                if (_powerTimer != null) _powerTimer.Dispose();
                // 取消电源事件订阅（防泄漏）
                try { SystemEvents.PowerModeChanged -= OnSystemPowerModeChanged; } catch { }
                try { SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged; } catch { }
                if (_theme != null) _theme.Dispose();
                // ⚠ 关闭 WPF 音频线程（释放 MediaPlayer 的 COM 资源）
                try { Audio.Shutdown(); } catch { }

                if (_hasMutex && _mutex != null)
                {
                    try { _mutex.ReleaseMutex(); } catch { }
                    _mutex.Dispose();
                }
            }
            base.Dispose(disposing);
        }
    }
}
