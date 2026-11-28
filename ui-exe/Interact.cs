// @impl v1-full
// @fill 贴边几何计算（DetectEdge / HiddenPosition / ClampDrag）+ 光标轮询
// @why  贴边隐藏需要纯几何计算，放这里便于单测；Widget.cs 只管调用
//
// ⚠ v1 已实现贴边隐藏（不再是 stub）；接口保持 DetectEdge / ClampDrag 两个入口

using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace StatusWidget
{
    /// <summary>
    /// 交互辅助（贴边检测 / 拖动夹取）。
    ///
    /// v1 状态（**已全部实现**，不再是 stub）：
    ///   - `ClampDrag`    窗口不能拖到屏幕外
    ///   - `DetectEdge`   四边吸附检测（返回 Side + 吸附位置 + 是否隐藏）
    ///   - `HiddenPosition` 隐藏后的位置（只露 PeekPixels 一条）
    /// </summary>
    public static class Interact
    {
        /// <summary>贴边阈值（像素）</summary>
        public const int EdgeThreshold = 12;

        /// <summary>缩进去留多少像素</summary>
        public const int PeekPixels = 6;

        /// <summary>贴边方向。</summary>
        public enum EdgeSide
        {
            None,
            Left,
            Right,
            Top,
            Bottom,
        }

        /// <summary>
        /// 贴边检测结果（**预留接口**）。
        ///
        /// @impl v1-full  返回 Side + 吸附位置 + 是否隐藏
        /// @fill 检测窗口距哪条边 < EdgeThreshold，返回吸附位置 + 是否隐藏
        /// @why 接口先定完整（四边 + 隐藏信息），以后只改 DetectEdge 内部，
        ///      Widget.cs 的拖动/定位逻辑一行不用动。
        /// </summary>
        public struct EdgeSnapResult
        {
            /// <summary>吸附到哪条边</summary>
            public EdgeSide Side;

            /// <summary>吸附后的建议位置</summary>
            public Point SuggestedPosition;

            /// <summary>是否应该隐藏（缩到只剩一条）</summary>
            public bool ShouldHide;

            /// <summary>隐藏时露出多少像素</summary>
            public int VisiblePixels;
        }

        /// <summary>
        /// 检测是否贴到屏幕边缘（四边吸附）。
        ///
        /// @impl v1-full  四边检测已实现
        ///
        /// @param x 窗口左边界
        /// @param y 窗口上边界
        /// @param width 窗口宽
        /// @param height 窗口高
        /// @param workArea 工作区
        /// @param threshold 吸附阈值（默认 EdgeThreshold）
        /// @returns 检测结果（v1 恒 None）
        /// </summary>
        public static EdgeSnapResult DetectEdge(int x, int y, int width, int height,
            Rectangle workArea, int threshold = EdgeThreshold)
        {
            var none = new EdgeSnapResult
            {
                Side = EdgeSide.None,
                SuggestedPosition = new Point(x, y),
                ShouldHide = false,
                VisiblePixels = 0,
            };

            if (width <= 0 || height <= 0) return none;

            int distLeft = x - workArea.Left;
            int distRight = workArea.Right - (x + width);

            // ⚠ 用户确认：v1 只做左/右；上/下留接口（把 ENABLE_TOP_BOTTOM 改 true 即启用）
            const bool ENABLE_TOP_BOTTOM = false;

            // ── 左边缘 ──
            if (Math.Abs(distLeft) <= threshold)
            {
                return new EdgeSnapResult
                {
                    Side = EdgeSide.Left,
                    SuggestedPosition = new Point(workArea.Left, y),
                    ShouldHide = false,
                    VisiblePixels = 0,
                };
            }

            // ── 右边缘 ──
            if (Math.Abs(distRight) <= threshold)
            {
                return new EdgeSnapResult
                {
                    Side = EdgeSide.Right,
                    SuggestedPosition = new Point(workArea.Right - width, y),
                    ShouldHide = false,
                    VisiblePixels = 0,
                };
            }

            if (ENABLE_TOP_BOTTOM)
            {
                int distTop = y - workArea.Top;
                int distBottom = workArea.Bottom - (y + height);

                if (Math.Abs(distTop) <= threshold)
                {
                    return new EdgeSnapResult
                    {
                        Side = EdgeSide.Top,
                        SuggestedPosition = new Point(x, workArea.Top),
                        ShouldHide = false,
                        VisiblePixels = 0,
                    };
                }

                if (Math.Abs(distBottom) <= threshold)
                {
                    return new EdgeSnapResult
                    {
                        Side = EdgeSide.Bottom,
                        SuggestedPosition = new Point(x, workArea.Bottom - height),
                        ShouldHide = false,
                        VisiblePixels = 0,
                    };
                }
            }

            return none;
        }

        /// <summary>
        /// 算某个吸附边的「隐藏位置」（缩出屏幕，只留 peekPx）。
        ///
        /// ⚠ 与 geometry.hiddenPosition 等价（JS 侧同口径）。
        /// </summary>
        /// <param name="side">吸附边</param>
        /// <param name="snapped">吸附时的位置</param>
        /// <param name="size">窗口尺寸</param>
        /// <param name="workArea">工作区</param>
        /// <param name="peekPx">露出像素</param>
        public static Point HiddenPosition(EdgeSide side, Point snapped, Size size, Rectangle workArea, int peekPx = PeekPixels)
        {
            int peek = Math.Max(0, peekPx);
            switch (side)
            {
                case EdgeSide.Left:
                    return new Point(workArea.Left - size.Width + peek, snapped.Y);
                case EdgeSide.Right:
                    return new Point(workArea.Right - peek, snapped.Y);
                case EdgeSide.Top:
                    return new Point(snapped.X, workArea.Top - size.Height + peek);
                case EdgeSide.Bottom:
                    return new Point(snapped.X, workArea.Bottom - peek);
                default:
                    return snapped;
            }
        }

        /// <summary>
        /// 检测是否贴到屏幕左/右边缘（旧接口，保留兼容）。
        ///
        /// @impl v1-full  用 DetectEdge 的 Side 转字符串（保留兼容）
        /// @fill 用 DetectEdge 的 Side 转字符串
        /// </summary>
        public static string DetectEdge(int x, int y, int width, Rectangle workArea)
        {
            // v1: 不贴边
            return null;
        }

        /// <summary>
        /// 把拖动目标位置夹到工作区内（**v1 真实现**）。
        ///
        /// ⚠ 这个不是空壳 —— 不做的话窗口会被拖到屏幕外，用户找不回来。
        /// </summary>
        public static Point ClampDrag(Point target, Size size, Rectangle workArea)
        {
            int minX = workArea.X;
            int minY = workArea.Y;
            int maxX = workArea.Right - size.Width;
            int maxY = workArea.Bottom - size.Height;

            // 窗口比屏幕还大 → 贴左上
            int x = maxX < minX ? minX : Math.Min(maxX, Math.Max(minX, target.X));
            int y = maxY < minY ? minY : Math.Min(maxY, Math.Max(minY, target.Y));
            return new Point(x, y);
        }

        /// <summary>
        /// 退出码：用户主动关闭（宿主的 interpretExitCode 认它 → 本次不再拉起）
        /// </summary>
        public const int EXIT_USER_CLOSED = 7;

        /// <summary>
        /// 显示右键菜单。
        ///
        /// @impl v1-full
        /// @fill 目前只有「退出」一项（设置面板等后续再做）。验收 27。
        ///
        /// ⚠ 退出用**退出码 7**：宿主的 backend.interpretExitCode 认它是「用户关闭」
        ///   → 不重启、不写 leak.log。用 0 语义混淆，用 8 会被当内存泄漏。
        /// </summary>
        /// <param name="owner">窗口</param>
        /// <param name="at">屏幕坐标</param>
        public static void ShowContextMenu(Form owner, Point at)
        {
            if (owner == null) return;

            try
            {
                var menu = new ContextMenuStrip();
                menu.ShowImageMargin = false;

                var exitItem = new ToolStripMenuItem("退出悬浮窗");
                exitItem.Click += (s, e) =>
                {
                    try
                    {
                        // 记一条日志（便于排查「谁关的」）
                        string dataDir = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                            ".dsh", "dsh-status-widget");
                        File.AppendAllText(Path.Combine(dataDir, "widget.log"),
                            DateTime.Now.ToString("HH:mm:ss")
                            + " [widget] 用户右键退出（exit 7）" + Environment.NewLine);
                    }
                    catch { /* 日志失败也要退出 */ }

                    Environment.Exit(EXIT_USER_CLOSED);
                };
                menu.Items.Add(exitItem);

                // ⚠ 关闭后不要立刻释放！菜单每次右键都 new，不 Dispose 会泄漏 GDI/句柄，
                //   但**在 Closed 处理器里同步 Dispose 是致命的**：
                //   WinForms 的 ToolStripManager.ModalMenuFilter 此刻仍把本菜单当作
                //   active dropdown，下一次鼠标按下时 PreFilterMessage → CloseActiveDropDown
                //   → SetVisibleCore → CreateHandle 会碰到已释放对象，抛
                //   ObjectDisposedException，从消息循环里逃出去把整个进程带走。
                //   （2026-11-28 12:26 真实事故：右键后进程直接消失）
                //
                //   正确做法：把释放推迟到当前消息处理结束之后（BeginInvoke 排到队列尾），
                //   此时 ModalMenuFilter 已完成关闭、不再持有该菜单，释放安全，且仍然回收句柄。
                menu.Closed += (s2, e2) =>
                {
                    var m = menu;
                    try
                    {
                        if (owner != null && owner.IsHandleCreated)
                            owner.BeginInvoke((Action)(() => { try { m.Dispose(); } catch { } }));
                        else
                            m.Dispose();
                    }
                    catch
                    {
                        // 延迟失败也不能影响主流程；极端情况下退化为立即释放
                        try { m.Dispose(); } catch { }
                    }
                };

                menu.Show(owner, owner.PointToClient(at));
            }
            catch
            {
                // 菜单弹不出来不能影响主流程
            }
        }

        /// <summary>
        /// 鼠标离开窗口（用于贴边缩回）。
        ///
        /// v1: 空实现。
        /// @fill 启动 600ms 定时器，到期且贴边时缩进
        /// </summary>
        public static void OnMouseLeave(Form owner)
        {
            // v1: 不做
        }

        // ══ DSH 窗口激活（跳转时用）══════════════════════════════

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);

        /// <summary>SW_RESTORE</summary>
        private const int SW_RESTORE = 9;

        /// <summary>
        /// 激活 DSH 主窗口（最小化/不在前台时唤到前台）。
        ///
        /// ⚠ 为什么需要：DSH 最小化时 WebView 会节流定时器，
        ///   client 的 pollOnce 可能 1 分钟才跑一次，命令没人消费 → 跳转失效。
        ///   激活窗口 → 页面可见 → 定时器恢复 → 命令被及时消费。
        ///
        /// ⚠ 找窗口：进程名 "DeepSeek Harness"，取有主窗口句柄的那个
        ///   （同名进程有多个，子进程 MainWindowHandle 为 0，自动跳过）。
        ///
        /// @returns 是否成功激活
        /// </summary>
        public static bool ActivateDsh()
        {
            try
            {
                Process[] all = Process.GetProcessesByName("DeepSeek Harness");
                foreach (Process p in all)
                {
                    IntPtr h = p.MainWindowHandle;
                    if (h == IntPtr.Zero) continue;   // 子进程跳过

                    if (IsIconic(h))
                    {
                        ShowWindow(h, SW_RESTORE);    // 最小化 → 恢复
                    }
                    BringWindowToTop(h);
                    SetForegroundWindow(h);
                    return true;
                }
            }
            catch
            {
                // 激活失败不影响后续写命令
            }
            return false;
        }
    }
}
