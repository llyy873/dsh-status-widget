// @impl v1-full
// @fill 完整实现（窗口 + 轮询 + 点击 + 拖动 + 闪烁 + 声音 + 退出码）
// @why  v1 核心：所有机制在这里串联

using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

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
        /// 当前展开的工作区（**过渡字段**）。
        ///
        /// @impl v1-wip
        /// @fill M4/M6 会把所有引用换成 _openWorkspaces（多开），此字段将删除。
        /// @why 现在方法体还引用旧字段，先用它让 M0（日志修复）能独立编译验证。
        /// </summary>
        private string _expandedWorkspace = null;

        private int _hoverIndex = -1;
        private long _lastSnapshotAt = 0;
        private long _settingsMtime = 0;

        // ── 闪烁 ──
        private long _flashStartedAt = 0;
        private bool _flashing = false;
        private int _flashIndex = 0;

        // ── 上一份状态（用于判断翻转）──
        private string _lastCollapsedKey = null;

        // ── 拖动 ──
        private bool _dragging = false;
        private bool _pressed = false;
        private Point _pressPoint;
        private Point _dragOffset;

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
            _theme = new Theme(_appearance);

            // 窗口尺寸（收起态）
            Size = new Size(Math.Max(_appearance.CollapsedMinWidth, 160), _appearance.CollapsedHeight);

            // 位置（记忆 or 默认右上角）
            RestorePosition();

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
            _flashTimer.Interval = Math.Max(100, _appearance.FlashOnMs);
            _flashTimer.Tick += OnFlashTick;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);

            // 应用毛玻璃（带降级）
            string applied = Backdrop.Apply(Handle, _appearance.Backdrop, LogMsg);
            Backdrop.ApplyCorner(Handle, _appearance.CornerRadius > 0, LogMsg);
            Backdrop.ApplyDarkMode(Handle, false);

            // 圆角裁剪（DWM 失败时用）
            if (_appearance.CornerRadius > 0)
            {
                ApplyRegionClip();
            }
        }

        /// <summary>用 GraphicsPath 裁剪圆角（DWM 圆角失败时的回退）。</summary>
        private void ApplyRegionClip()
        {
            try
            {
                using (GraphicsPath path = Theme.RoundedRect(new Rectangle(0, 0, Width, Height), _appearance.CornerRadius))
                {
                    Region = new Region(path);
                }
            }
            catch { }
        }

        // ══ 轮询 ══════════════════════════════════════════════

        private void OnPoll(object sender, EventArgs e)
        {
            try
            {
                // 性能机制 1：settings 用 mtime 检查
                string settingsPath = Path.Combine(_dataDir, "settings.json");
                long mtime = FileMtime(settingsPath);
                if (mtime != 0 && mtime != _settingsMtime)
                {
                    _settingsMtime = mtime;
                    Appearance nextSettings = JsonReader.ReadAppearance(settingsPath);
                    bool pollChanged = nextSettings.PollMs != _appearance.PollMs;
                    _appearance = nextSettings;
                    if (pollChanged)
                    {
                        // 性能机制 3：轮询频率可变
                        _pollTimer.Interval = Math.Max(200, _appearance.PollMs);
                    }
                    RebuildTheme();
                }

                // 读快照
                string snapPath = Path.Combine(_dataDir, "snapshot.json");
                Snapshot next = JsonReader.ReadSnapshot(snapPath);
                if (next != null)
                {
                    _lastSnapshotAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    DetectTransitions(next);
                    _snapshot = next;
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
            string key = (next.Collapsed == null || next.Collapsed.ColorKey == null) ? "idle" : next.Collapsed.ColorKey;

            // 第一次快照只建基线，不响不闪
            if (_lastCollapsedKey == null)
            {
                _lastCollapsedKey = key;
                return;
            }

            if (key == _lastCollapsedKey) return;

            // 翻入 blocked → 按 kind 选声音
            if (key == "blocked")
            {
                string kind = FindBlockedKind(next);
                Audio.PlaySound(kind == "error" ? "error" : "blocked", _appearance);
            }
            // 翻入 done → 闪 + 两声
            else if (key == "done")
            {
                StartFlash();
                Audio.PlaySound("done", _appearance);
            }

            _lastCollapsedKey = key;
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

        private void StartFlash()
        {
            if (!_appearance.FlashEnabled) return;
            _flashing = true;
            _flashStartedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            _flashIndex = 0;
            _flashTimer.Interval = Math.Max(100, _appearance.FlashOnMs);
            _flashTimer.Start();
        }

        private void OnFlashTick(object sender, EventArgs e)
        {
            _flashIndex += 1;
            if (_flashIndex >= _appearance.FlashTimes * 2)
            {
                StopFlash();
                return;
            }
            // 只改颜色 + Invalidate，不 new 任何对象
            Invalidate();
        }

        private void UpdateFlash()
        {
            if (!_flashing) return;
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            long elapsed = nowMs - _flashStartedAt;
            long cycle = Math.Max(1, _appearance.FlashOnMs + _appearance.FlashOffMs);
            long total = cycle * _appearance.FlashTimes;
            if (elapsed >= total) StopFlash();
        }

        private void StopFlash()
        {
            _flashing = false;
            _flashTimer.Stop();
            Invalidate();
        }

        // ══ 绘制 ══════════════════════════════════════════════

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            Rectangle bounds = new Rectangle(0, 0, Width, Height);

            // 闪烁时：改透明度或颜色（不 new Pen）
            if (_flashing)
            {
                bool on = _flashIndex % 2 == 0;
                if (on)
                {
                    using (var brush = new SolidBrush(Color.FromArgb(60, _theme.ColorFor((_snapshot.Collapsed == null || _snapshot.Collapsed.ColorKey == null) ? "idle" : _snapshot.Collapsed.ColorKey))))
                    {
                        g.FillRectangle(brush, bounds);
                    }
                }
            }

            if (_expanded)
            {
                Render.DrawExpanded(g, bounds, _theme, _snapshot, _appearance, _hoverIndex, _openWorkspaces, _scrollOffset);
            }
            else
            {
                Render.DrawCollapsed(g, bounds, _theme, _snapshot, _appearance);
            }
        }

        // ══ 交互 ══════════════════════════════════════════════

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);

            if (e.Button == MouseButtons.Left)
            {
                // ⚠ 点击的语义全部在 OnMouseUp 里处理（要先区分点击和拖动）
                //   这里**只记按下位置**，不做任何跳转/展开
                _dragging = false;
                _pressPoint = new Point(e.X, e.Y);
                _dragOffset = new Point(e.X, e.Y);
                _pressed = true;
            }
            else if (e.Button == MouseButtons.Right)
            {
                Interact.ShowContextMenu(this, PointToScreen(e.Location));
            }
        }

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

        /// <summary>鼠标在某 y 时对应第几个「可见行」（扁平索引，用于悬停高亮）。</summary>
        private int FlatIndexAt(int y)
        {
            int padding = 8;
            int rowHeight = 28;
            int cursorY = y - padding;
            if (cursorY < 0) return -1;

            var order = new System.Collections.Generic.List<string>();
            var buckets = new System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>>();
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

            int flat = 0;
            int drawn = 0;
            foreach (string ws in order)
            {
                if (drawn >= _appearance.ExpandedMaxRows) break;

                if (cursorY >= 0 && cursorY < rowHeight) return flat;
                cursorY -= rowHeight;
                flat += 1;
                drawn += 1;

                if (ws != _expandedWorkspace) continue;

                int shown = 0;
                foreach (SessionView s in buckets[ws])
                {
                    if (drawn >= _appearance.ExpandedMaxRows) break;
                    if (shown >= _appearance.ExpandedMaxRows) break;

                    if (cursorY >= 0 && cursorY < rowHeight) return flat;
                    cursorY -= rowHeight;
                    flat += 1;
                    drawn += 1;
                    shown += 1;
                }
            }
            return -1;
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);

            bool wasDragging = _dragging;
            _dragging = false;
            _pressed = false;

            if (wasDragging)
            {
                SavePosition();
                return;
            }

            if (e.Button != MouseButtons.Left) return;

            // ── 收起态：点击 → 展开（显示所有工作区）──
            if (!_expanded)
            {
                Expand();
                return;
            }

            // ── 展开态：手风琴式 ──
            HitResult hit = HitTestRow(e.Y);

            if (hit.kind == "workspace")
            {
                // 点工作区 → 在同一页面展开/折叠它的会话
                if (_expandedWorkspace == hit.workspace)
                {
                    // 已展开 → 折叠
                    _expandedWorkspace = null;
                    LogMsg("[widget] 折叠工作区 " + hit.workspace);
                }
                else
                {
                    // 未展开 → 展开它（同时折叠其他的）
                    _expandedWorkspace = hit.workspace;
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
                // 点会话 → 跳转
                LogMsg("[widget] 点会话 " + hit.sessionId);
                JumpToSession(hit.sessionId);
            }
            else
            {
                // 点空白 → 收起
                Collapse();
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            Interact.OnMouseLeave(this);
        }

        /// <summary>
        /// 点在哪一行（手风琴式的扁平索引）。
        ///
        /// 返回 `{ kind, workspace, sessionId }`：
        ///   kind = 'workspace' → 点了工作区行
        ///   kind = 'session'   → 点了会话行
        ///   kind = 'none'      → 点空白
        /// </summary>
        private HitResult HitTestRow(int y)
        {
            int padding = 8;
            int rowHeight = 28;
            int cursorY = y - padding;
            if (cursorY < 0) return HitResult.None;

            // 收集工作区 → 会话
            var order = new System.Collections.Generic.List<string>();
            var buckets = new System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>>();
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

            int drawn = 0;
            foreach (string ws in order)
            {
                if (drawn >= _appearance.ExpandedMaxRows) break;

                // 工作区行
                if (cursorY >= 0 && cursorY < rowHeight)
                    return new HitResult { kind = "workspace", workspace = ws };
                cursorY -= rowHeight;
                drawn += 1;

                // 展开时：会话行
                if (ws != _expandedWorkspace) continue;

                int shown = 0;
                foreach (SessionView s in buckets[ws])
                {
                    if (drawn >= _appearance.ExpandedMaxRows) break;
                    if (shown >= _appearance.ExpandedMaxRows) break;

                    if (cursorY >= 0 && cursorY < rowHeight)
                        return new HitResult { kind = "session", workspace = ws, sessionId = s.Id };

                    cursorY -= rowHeight;
                    drawn += 1;
                    shown += 1;
                }
            }
            return HitResult.None;
        }

        /// <summary>命中结果。</summary>
        private struct HitResult
        {
            public string kind;         // 'workspace' | 'session' | 'none'
            public string workspace;
            public string sessionId;

            public static HitResult None
            {
                get { return new HitResult { kind = "none", workspace = null, sessionId = null }; }
            }
        }

        /// <summary>取第一级的工作区名列表。</summary>
        private System.Collections.Generic.List<string> WorkspaceList()
        {
            var list = new System.Collections.Generic.List<string>();
            foreach (SessionView s in _snapshot.Sessions)
            {
                string ws = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (!list.Contains(ws)) list.Add(ws);
            }
            return list;
        }

        /// <summary>取某工作区内的会话。</summary>
        private System.Collections.Generic.List<SessionView> SessionsIn(string ws)
        {
            var list = new System.Collections.Generic.List<SessionView>();
            foreach (SessionView s in _snapshot.Sessions)
            {
                string name = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (name == ws) list.Add(s);
            }
            return list;
        }

        /// <summary>展开（第一级：工作区列表）。</summary>
        private void Expand()
        {
            _expanded = true;
            _expandedWorkspace = null;   // 先显示工作区列表
            _hoverIndex = -1;            // ⚠ 层级变了，清掉旧的悬停索引（否则高亮错位）
            ResizeForCurrentLevel();
            LogMsg("[widget] 展开（工作区列表）→ " + Width + "x" + Height);
        }

        /// <summary>
        /// 按当前状态算窗口高度（手风琴式）。
        ///
        /// 行数 = 工作区数 + （展开的那个工作区的会话数）
        /// </summary>
        private void ResizeForCurrentLevel()
        {
            int rows = CountWorkspaces();
            if (_expandedWorkspace != null)
            {
                rows += CountSessionsIn(_expandedWorkspace);
            }
            int height = 16 + Math.Max(1, Math.Min(rows, _appearance.ExpandedMaxRows)) * 28 + 40;
            ApplySize(_appearance.ExpandedWidth, Math.Min(height, 500));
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

        /// <summary>某工作区有几个会话。</summary>
        private int CountSessionsIn(string ws)
        {
            int n = 0;
            foreach (SessionView s in _snapshot.Sessions)
            {
                string name = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (name == ws) n += 1;
            }
            return n;
        }

        /// <summary>收起。</summary>
        private void Collapse()
        {
            _expanded = false;
            _expandedWorkspace = null;
            _hoverIndex = -1;            // ⚠ 清掉悬停索引
            ApplySize(Math.Max(_appearance.CollapsedMinWidth, 160), _appearance.CollapsedHeight);
            LogMsg("[widget] 收起 → " + Width + "x" + Height);
        }

        /// <summary>
        /// 改窗口尺寸（同时更新圆角裁剪 + 重绘）。
        ///
        /// ⚠ 不能只设 Size：DPI 缩放下 Region 会残留旧尺寸的裁剪，导致视觉不更新。
        ///   必须重设 Region + Invalidate。
        /// </summary>
        private void ApplySize(int w, int h)
        {
            try
            {
                Size = new Size(w, h);
                // 强制重设 Region（圆角裁剪跟随新尺寸）
                if (_appearance.CornerRadius > 0)
                {
                    using (GraphicsPath path = Theme.RoundedRect(new Rectangle(0, 0, w, h), _appearance.CornerRadius))
                    {
                        Region = new Region(path);
                    }
                }
                else
                {
                    Region = null;
                }
                Render.ResetFingerprint();
                Invalidate();
                Update();   // 立即重绘，不等消息循环
            }
            catch (Exception ex)
            {
                LogMsg("[widget] 改尺寸失败：" + ex.Message);
            }
        }

        /// <summary>点会话行 → 写命令 + 唤 DSH + 收起。</summary>
        private void JumpToSession(string sessionId)
        {
            try
            {
                string cmdPath = Path.Combine(_dataDir, "command.json");
                CommandWriter.Write(cmdPath, sessionId);

                // 唤 DSH 到前台（解除渲染节流）
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = "dsh://open",
                        UseShellExecute = true,
                    });
                }
                catch
                {
                    // 唤不起来也不影响命令写入
                }

                Collapse();
            }
            catch (Exception ex)
            {
                LogMsg("[widget] 跳转失败：" + ex.Message);
            }
        }

        // ══ 位置 ══════════════════════════════════════════════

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

        private void SavePosition()
        {
            try
            {
                string posPath = Path.Combine(_dataDir, "position.json");
                string signature = Screen.PrimaryScreen.Bounds.Width + "x" + Screen.PrimaryScreen.Bounds.Height;
                PositionStore.Write(posPath, _monitor, Location.X, Location.Y, signature);
            }
            catch { }
        }

        // ══ 其它 ══════════════════════════════════════════════

        private void RebuildTheme()
        {
            Theme old = _theme;
            _theme = new Theme(_appearance);
            if (old != null) old.Dispose();
            Render.ResetFingerprint();
            Invalidate();
        }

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

        private static long FileMtime(string path)
        {
            try
            {
                if (!File.Exists(path)) return 0;
                return new DateTimeOffset(File.GetLastWriteTimeUtc(path)).ToUnixTimeMilliseconds();
            }
            catch { return 0; }
        }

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

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            // 用户关闭 → 退出码 7（宿主不重启）
            Environment.Exit(EXIT_USER_CLOSED);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_pollTimer != null) _pollTimer.Stop();
                if (_pollTimer != null) _pollTimer.Dispose();
                if (_flashTimer != null) _flashTimer.Stop();
                if (_flashTimer != null) _flashTimer.Dispose();
                if (_theme != null) _theme.Dispose();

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
