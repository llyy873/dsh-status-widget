// @impl v1-stub
// @fill 贴边隐藏（DetectEdge 返回 left/right + 6px 缩进 + 200ms 光标轮询）、右键菜单
// @why  v1 不做贴边隐藏。但接口完整（DetectEdge / ClampDrag），
//       且 ClampDrag **v1 就真实现**（窗口不能拖出屏幕）。
//       将来填实现时只改 DetectEdge，Widget.cs 的拖动逻辑不用动。

using System;
using System.Drawing;
using System.Windows.Forms;

namespace StatusWidget
{
    /// <summary>
    /// 交互辅助（贴边检测 / 拖动夹取）。
    ///
    /// v1 状态：
    ///   - `ClampDrag` **v1 就真实现**（窗口不能拖到屏幕外）
    ///   - `DetectEdge` 恒返回 null（不做贴边隐藏）
    ///   - `ShowContextMenu` 空实现（不做右键菜单）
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
        /// @impl v1-stub  现在恒返回 Side=None、ShouldHide=false
        /// @fill 将来实现贴边隐藏：检测窗口距哪条边 < EdgeThreshold，
        ///       返回吸附后的位置 + 是否隐藏（露出 PeekPixels 一条）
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
        /// 检测是否贴到屏幕边缘（**预留接口，v1 恒不吸附**）。
        ///
        /// @impl v1-stub
        /// @fill 将来实现：
        ///   1. 判断窗口四条边各自距工作区边缘是否 < threshold
        ///   2. 返回最近的边 + 吸附后位置
        ///   3. ShouldHide=true 时 VisiblePixels = PeekPixels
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
            // v1: 不吸附 —— 原样返回
            return new EdgeSnapResult
            {
                Side = EdgeSide.None,
                SuggestedPosition = new Point(x, y),
                ShouldHide = false,
                VisiblePixels = 0,
            };
        }

        /// <summary>
        /// 检测是否贴到屏幕左/右边缘（旧接口，保留兼容）。
        ///
        /// @impl v1-stub  恒返回 null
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
        /// 显示右键菜单。
        ///
        /// v1: 空实现（不做右键菜单）。
        /// @fill 弹 ContextMenuStrip，含「设置…」「隐藏」「退出」
        /// </summary>
        public static void ShowContextMenu(Form owner, Point at)
        {
            // v1: 不做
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
    }
}
