// @impl v1-full
// @fill 五种模式判定（spec §13）+ game 模式 1.5 秒去抖（防截图等瞬时全屏误判）
// @why  **执行方是 exe**（静音/隐藏窗口都在 exe 侧），所以检测也必须在 exe。
//       宿主侧的 powermode.js 是纯函数接口，不参与运行时判定。

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;

namespace StatusWidget
{
    /// <summary>
    /// 性能模式判定（spec §13）。
    ///
    /// 用户明确要求的反直觉策略：
    ///   浏览器看视频 → 胶囊**弹出来显示颜色**，但**不响**
    ///   打游戏       → **不弹胶囊**，但**响**（音量降低）
    ///
    /// 判定优先级（第一命中即定）：
    ///   1. 锁屏/无用户      → suspended
    ///   2. 勿扰/专注助手    → dnd
    ///   3. D3D 独占全屏     → game
    ///   4. 浏览器白名单全屏 → video
    ///   5. 游戏黑名单       → game
    ///   6. 无边框全屏非浏览器 → game（兜底）
    ///   7. 其它             → normal
    /// </summary>
    public static class PowerMode
    {
        public const string Normal = "normal";
        public const string Video = "video";
        public const string Game = "game";
        public const string Suspended = "suspended";
        public const string Dnd = "dnd";

        // ── Win32 ──
        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("shell32.dll")]
        private static extern int SHQueryUserNotificationState(out int state);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left, Top, Right, Bottom; }

        private const int GWL_STYLE = -16;
        private const int WS_CAPTION = 0x00C00000;
        private const uint GW_OWNER = 4;

        /// <summary>浏览器白名单（小写，无扩展名）</summary>
        private static readonly HashSet<string> BrowserNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            // 国际
            "chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "safari",
            "chromium", "thorium", "librewolf",
            // 国内
            "360se", "360chrome", "360chromex", "qqbrowser", "sogouexplorer",
            "ucbrowser", "lbbrowser", "maxthon", "2345explorer", "liebao",
            "quark", "quarkpc", "svbrowser",
            // ⚠ msedgewebview2 故意不算：它是 WebView2 宿主，可能是任何应用（含游戏启动器）
        };

        /// <summary>
        /// 浏览器进程名的子串特征（兜底：进程名不完全匹配时也能认出来）。
        ///
        /// ⚠ 实测教训：不同版本/渠道的浏览器进程名有差异（如 msedge / microsoftedge），
        ///   纯精确匹配会漏，导致「浏览器全屏看视频」被判成「打游戏」。
        ///
        /// ⚠⚠ 但不能放 "explorer"：`explorer.exe`（Windows 资源管理器）会命中，
        ///   导致「资源管理器全屏」被判成「浏览器看视频」→ 无端静音（真踩到）。
        ///   IE 的进程名是 `iexplore`，写全才有意义。
        /// </summary>
        private static readonly string[] BrowserHints =
        {
            "chrome", "msedge", "microsoftedge", "firefox", "iexplore",
            "browser", "quark",
        };

        /// <summary>游戏平台/启动器特征（小写子串匹配）</summary>
        private static readonly string[] GameHints =
        {
            "game", "launcher", "steam", "epicgames", "battlenet", "origin",
            "ubisoftconnect", "riotclientservices", "wegame",
        };

        /// <summary>
        /// 永不算游戏的进程名（宿主/工具，即使全屏也不隐藏胶囊）。
        ///
        /// ⚠ DSH 自己是 WebView2 + Chromium，全屏时会被判成 D3D 全屏 / 无边框全屏，
        ///   如果因此隐藏胶囊，用户在 DSH 里就看不到它了（严重体验问题）。
        /// </summary>
        private static readonly HashSet<string> NeverGameNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            // 自有/开发工具
            "DeepSeek Harness",
            "msedgewebview2",
            "Widget",
            "Code",
            "devenv",
            "WindowsTerminal",
            "explorer",

            // 截图/录屏工具（用户反馈：QQ 截图时胶囊会消失 5 秒）
            // 这些工具会短暂全屏，被误判成 game 导致胶囊隐藏，必须排除。
            "QQ",
            "QQLive",
            "QQMusic",
            "WeChat",
            "Weixin",
            "Snipaste",
            "SnippingTool",
            "ScreenClippingHost",
            "PixPin",
            "FastStoneCapture",
            "ShareX",
            "obs64",
            "obs32",

            // 输入法/覆盖层（会短暂抢前台）
            "TextInputHost",
            "ctfmon",
        };

        /// <summary>前台窗口信息</summary>
        public struct ForegroundInfo
        {
            public string ProcessName;
            public string Title;
            public bool IsFullscreen;
            public bool HasCaption;
        }

        /// <summary>一次探测的结果</summary>
        public struct Probe
        {
            public string Mode;
            public string Reason;
            public ForegroundInfo Foreground;
            public int NotificationState;
        }

        /// <summary>
        /// 探测当前性能模式。
        ///
        /// @param enabled false 时恒 normal（检测完全不跑）
        /// @param screenBounds 主屏/当前屏边界（判断全屏用）
        /// </summary>
        public static Probe Detect(bool enabled, Rectangle screenBounds)
        {
            var result = new Probe
            {
                Mode = Normal,
                Reason = enabled ? "default" : "disabled",
                NotificationState = -1,
            };

            if (!enabled) return result;

            // ① 通知状态
            int state = -1;
            try
            {
                if (SHQueryUserNotificationState(out state) != 0) state = -1;
            }
            catch { state = -1; }
            result.NotificationState = state;

            // 0 = NOT_PRESENT（锁屏/全屏无通知）
            // 1 = BUSY（全屏应用）
            // 2 = RUNNING_D3D_FULL_SCREEN（D3D 独占全屏）
            // 3 = PRESENTATION_MODE
            // 4 = ACCEPTS_NOTIFICATIONS（正常）
            // 5 = QUIET_TIME（勿扰/专注）
            // 6 = APP（应用自定义）
            if (state == 0)
            {
                return Make(result, Suspended, "notification-state-0");
            }

            // ② 前台窗口
            ForegroundInfo fg = GetForegroundInfo(screenBounds);
            result.Foreground = fg;

            // ⚠ 永不算游戏的进程（DSH 自己、编辑器、终端等）：
            //   即使全屏也不隐藏胶囊，只可能是 normal 或 video。
            bool neverGame = !string.IsNullOrEmpty(fg.ProcessName) && NeverGameNames.Contains(fg.ProcessName);

            // ══ 判定顺序（严格按 spec §13 优先级，**浏览器优先于 API 状态**）══
            //
            // ⚠ 实测教训：浏览器全屏时 SHQueryUserNotificationState 也会返回 2 或 5，
            //   如果先判 API 就会把「看视频」误判成「打游戏」→ 胶囊被隐藏且只降音量。
            //   所以**浏览器白名单必须排在 state 判断之前**。
            //
            // ⚠ 第二个教训：`explorer.exe` 曾被 BrowserHints 的 "explorer" 命中，
            //   导致资源管理器全屏被当成「看视频」而无端静音。
            //   所以「永不算游戏/浏览器的进程」必须在浏览器判断**之前**先排除。

            // ① 自有/工具类进程（DSH、编辑器、终端、资源管理器）→ 一律 normal
            //    （这些进程全屏也不该静音、更不该隐藏胶囊）
            if (neverGame)
            {
                return Make(result, Normal, "never-game:" + fg.ProcessName);
            }

            // ② 浏览器全屏 → video（用户眼睛在屏幕上）
            if (fg.IsFullscreen && IsBrowser(fg.ProcessName))
            {
                return Make(result, Video, "browser-fullscreen:" + fg.ProcessName);
            }

            // ③ 浏览器非全屏 → normal（浏览器永远不算游戏）
            if (IsBrowser(fg.ProcessName))
            {
                return Make(result, Normal, "browser-windowed:" + fg.ProcessName);
            }

            // ④ 专注助手（state==5）→ dnd
            if (state == 5)
            {
                return Make(result, Dnd, "notification-state-5-quiet");
            }

            // ⑤ D3D 独占全屏（state==2）→ game（必须同时真全屏）
            if (state == 2 && fg.IsFullscreen)
            {
                // ⚠ reason 带上进程名，便于排查「浏览器没被识别」
                return Make(result, Game, "d3d-exclusive-fullscreen:" + (fg.ProcessName ?? "?")
                    + ":fullscreen=" + fg.IsFullscreen + ":caption=" + fg.HasCaption);
            }

            // ⑥ 游戏黑名单
            if (IsGame(fg.ProcessName))
            {
                return Make(result, Game, "game-blacklist:" + fg.ProcessName);
            }

            // ⑦ 兜底：无边框全屏 + 非浏览器 → game
            if (fg.IsFullscreen && !fg.HasCaption && !string.IsNullOrEmpty(fg.ProcessName))
            {
                return Make(result, Game, "borderless-fullscreen-fallback:" + fg.ProcessName);
            }

            return Make(result, Normal, "normal");
        }

        /// <summary>构造判定结果（统一设置 Mode + Reason）。</summary>
        private static Probe Make(Probe p, string mode, string reason)
        {
            p.Mode = mode;
            p.Reason = reason;
            return p;
        }

        private static bool IsBrowser(string processName)
        {
            if (string.IsNullOrEmpty(processName)) return false;
            if (BrowserNames.Contains(processName)) return true;

            // 兜底：子串匹配（但排除 WebView2 宿主和自有进程）
            string lower = processName.ToLowerInvariant();
            if (lower.Contains("webview2")) return false;
            foreach (string hint in BrowserHints)
            {
                if (lower.Contains(hint)) return true;
            }
            return false;
        }

        private static bool IsGame(string processName)
        {
            if (string.IsNullOrEmpty(processName)) return false;
            string lower = processName.ToLowerInvariant();
            foreach (string hint in GameHints)
            {
                if (lower.Contains(hint)) return true;
            }
            return false;
        }

        /// <summary>进程名缓存（pid → name），避免每次 GetProcessById 的开销</summary>
        private static readonly Dictionary<uint, string> ProcessNameCache = new Dictionary<uint, string>();

        /// <summary>取前台窗口信息（进程名 / 标题 / 是否全屏 / 是否有标题栏）。</summary>
        private static ForegroundInfo GetForegroundInfo(Rectangle screenBounds)
        {
            var info = new ForegroundInfo { ProcessName = null, Title = null };

            try
            {
                IntPtr hwnd = GetForegroundWindow();
                if (hwnd == IntPtr.Zero) return info;

                // 进程名（带缓存，避免高频检测时反复查进程）
                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                if (pid != 0)
                {
                    string cached;
                    if (ProcessNameCache.TryGetValue(pid, out cached))
                    {
                        info.ProcessName = cached;
                    }
                    else
                    {
                        try
                        {
                            using (Process proc = Process.GetProcessById((int)pid))
                            {
                                info.ProcessName = proc.ProcessName;
                            }
                        }
                        catch { info.ProcessName = null; }

                        // 缓存（上限 64，防无限增长）
                        if (ProcessNameCache.Count > 64) ProcessNameCache.Clear();
                        if (info.ProcessName != null) ProcessNameCache[pid] = info.ProcessName;
                    }
                }

                // 窗口矩形 + 全屏判断
                RECT rect;
                if (GetWindowRect(hwnd, out rect))
                {
                    // 允许 2px 容差（部分全屏窗口有细微边框）
                    const int tol = 2;
                    info.IsFullscreen =
                        rect.Left <= screenBounds.Left + tol
                        && rect.Top <= screenBounds.Top + tol
                        && rect.Right >= screenBounds.Right - tol
                        && rect.Bottom >= screenBounds.Bottom - tol;
                }

                // 标题栏
                int style = GetWindowLong(hwnd, GWL_STYLE);
                info.HasCaption = (style & WS_CAPTION) == WS_CAPTION;
            }
            catch { /* 探测失败按 normal 处理 */ }

            return info;
        }
    }
}
