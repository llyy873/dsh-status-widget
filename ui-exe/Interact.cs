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

        /// <summary>
        /// 检测是否贴到屏幕左/右边缘。
        ///
        /// v1: 恒返回 null。
        /// @fill 靠近左/右边缘 threshold 内时返回 "left"/"right"
        /// </summary>
        /// <param name="x">窗口左边界</param>
        /// <param name="y">窗口上边界</param>
        /// <param name="width">窗口宽</param>
        /// <param name="workArea">工作区</param>
        /// <returns>"left" / "right" / null</returns>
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
