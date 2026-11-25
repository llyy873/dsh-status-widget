// @impl v1-full
// @fill 完整实现（指纹防重绘 + 绘制胶囊与列表）
// @why  v1 核心：性能机制 2（文案没变不重绘）

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace StatusWidget
{
    /// <summary>
    /// 绘制层。
    ///
    /// ⚠ 性能机制 2（框架级）：`NeedsRepaint` 用「内容指纹」判断要不要重绘。
    ///   500ms 一次 tick，如果文案没变（比如一直「空闲」）就不 Invalidate。
    ///   效果：空闲时重绘从 2 次/秒降到 0。
    /// </summary>
    public static class Render
    {
        private static string _lastFingerprint = "";

        /// <summary>
        /// 内容指纹变了才需要重绘。
        ///
        /// ⚠ 这是性能机制，不是可选优化（验收 35）。
        /// </summary>
        public static bool NeedsRepaint(Snapshot snap, CollapsedText collapsed)
        {
            if (snap == null) return false;

            // 指纹 = 文案 + 颜色 + 各状态计数 + 秒级计时
            long seconds = (collapsed != null && collapsed.TimerMs.HasValue) ? collapsed.TimerMs.Value / 1000 : 0;
            string fp = (collapsed == null ? "" : collapsed.Text) + "|"
                + (collapsed == null ? "" : collapsed.ColorKey) + "|"
                + snap.Running + "|" + snap.Blocked + "|" + snap.Done + "|"
                + snap.Sessions.Count + "|" + seconds;

            if (fp == _lastFingerprint) return false;
            _lastFingerprint = fp;
            return true;
        }

        /// <summary>重置指纹（强制下次重绘）。</summary>
        public static void ResetFingerprint()
        {
            _lastFingerprint = "";
        }


        /// <summary>
        /// 画收起态胶囊。
        /// </summary>
        public static void DrawCollapsed(Graphics g, Rectangle bounds, Theme theme, Snapshot snap, Appearance a)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

            CollapsedText collapsed = (snap == null || snap.Collapsed == null)
                ? new CollapsedText { Text = "空闲", ColorKey = "idle" }
                : snap.Collapsed;
            Color stateColor = theme.ColorFor(collapsed.ColorKey);

            // 背景 + 圆角
            using (GraphicsPath path = Theme.RoundedRect(bounds, a.CornerRadius))
            {
                g.FillPath(theme.BackgroundBrush, path);
                theme.SetStateColor(collapsed.ColorKey);
                g.DrawPath(theme.BorderPen, path);
            }

            int dot = Math.Max(4, Math.Min(12, a.DotSize));
            int dotX = bounds.X + 10;
            int dotY = bounds.Y + (bounds.Height - dot) / 2;
            using (var dotBrush = new SolidBrush(stateColor))
            {
                g.FillEllipse(dotBrush, dotX, dotY, dot, dot);
            }

            string text = collapsed.Text ?? "空闲";
            int textX = dotX + dot + 8;
            int textW = bounds.Width - (textX - bounds.X) - 10;
            var rect = new Rectangle(textX, bounds.Y, textW, bounds.Height);

            using (var textBrush = new SolidBrush(Color.FromArgb(40, 40, 40)))
            using (var format = new StringFormat
            {
                LineAlignment = StringAlignment.Center,
                Trimming = StringTrimming.EllipsisCharacter,
                FormatFlags = StringFormatFlags.NoWrap,
            })
            {
                g.DrawString(text, theme.TextFont, textBrush, rect, format);
            }
        }

        /// <summary>画「空闲」占位。</summary>
        /// <summary>
        /// 画展开态（手风琴式：工作区一行，点开的会话直接在其下方展开）。
        /// </summary>
        public static void DrawExpanded(Graphics g, Rectangle bounds, Theme theme, Snapshot snap, Appearance a,
            int hoverIndex, string expandedWorkspace)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

            // 背景 + 圆角
            using (GraphicsPath path = Theme.RoundedRect(bounds, a.CornerRadius))
            {
                g.FillPath(theme.BackgroundBrush, path);
                g.DrawPath(theme.BorderPen, path);
            }

            if (snap == null || snap.Sessions.Count == 0)
            {
                DrawEmpty(g, bounds, theme);
                return;
            }

            DrawAccordion(g, bounds, theme, snap, a, hoverIndex, expandedWorkspace);
        }

        private static void DrawEmpty(Graphics g, Rectangle bounds, Theme theme)
        {
            using (var brush = new SolidBrush(Color.FromArgb(140, 140, 140)))
            using (var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.DrawString("空闲", theme.TextFont, brush, bounds, format);
            }
        }

        /// <summary>
        /// 手风琴式列表：工作区行 + （展开时）其下的会话行。
        ///
        /// ⚠ hoverIndex 是「可见行」的扁平索引，从 0 开始按绘制顺序递增。
        /// </summary>
        /// <summary>
        /// 画手风琴列表（**多开**：可同时展开多个工作区）。
        ///
        /// 布局：
        ///   ├─ default-workspace  8 ⌄   ← 已展开（橙色标识）
        ///   │   ├─ ● DSH 插件开发流程与规划   14小时
        ///   │   └─ ● Magpie 的用途           16小时
        ///   ├─ 插件制作           2 ⌄   ← 也展开
        ///   │   ├─ ● DSH 状态组件规格文档
        ///   │   └─ ● dsh 插件规范与两个插件需求
        ///   └─ cs饰品             2 ›   ← 未展开
        ///
        /// ⚠ 顺序固定按宿主给的顺序（左侧栏顺序），不按打开顺序重排。
        /// ⚠ hoverIndex 是「可见行」的扁平索引（含滚动偏移）。
        /// ⚠ scrollOffset 是已滚过的行数（向上滚出视口的行）。
        /// </summary>
        /// <summary>
        /// 画手风琴列表（单开：同一时刻只展开一个工作区）。
        /// </summary>
        private static void DrawAccordion(Graphics g, Rectangle bounds, Theme theme, Snapshot snap, Appearance a,
            int hoverIndex, string expandedWorkspace)
        {
            const int rowHeight = 28;
            const int padding = 8;
            const int sessionIndent = 18;

            var order = new System.Collections.Generic.List<string>();
            var buckets = new System.Collections.Generic.Dictionary<string, System.Collections.Generic.List<SessionView>>();
            foreach (SessionView s in snap.Sessions)
            {
                string ws = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (!buckets.ContainsKey(ws))
                {
                    buckets[ws] = new System.Collections.Generic.List<SessionView>();
                    order.Add(ws);
                }
                buckets[ws].Add(s);
            }

            int y = bounds.Y + padding;
            int flat = 0;
            int drawnRows = 0;

            foreach (string ws in order)
            {
                if (drawnRows >= a.ExpandedMaxRows) break;

                System.Collections.Generic.List<SessionView> sessions = buckets[ws];
                bool isOpen = (ws == expandedWorkspace);

                var wsRect = new Rectangle(bounds.X + padding, y, bounds.Width - padding * 2, rowHeight);

                if (flat == hoverIndex)
                {
                    using (GraphicsPath hp = Theme.RoundedRect(wsRect, 6))
                    {
                        g.FillPath(theme.RowHoverBrush, hp);
                    }
                }

                using (var brush = new SolidBrush(Color.FromArgb(150, 150, 160)))
                {
                    g.FillRectangle(brush, wsRect.X + 6, wsRect.Y + 9, 10, 10);
                }

                string display = ws == "__other__" ? "其它" : ws;
                int textX = wsRect.X + 24;
                int textW = wsRect.Width - 24 - 52;
                if (textW > 20)
                {
                    using (var brush = new SolidBrush(Color.FromArgb(40, 40, 40)))
                    using (var format = new StringFormat
                    {
                        LineAlignment = StringAlignment.Center,
                        Trimming = StringTrimming.EllipsisCharacter,
                        FormatFlags = StringFormatFlags.NoWrap,
                    })
                    {
                        g.DrawString(display, theme.GroupFont, brush,
                            new Rectangle(textX, wsRect.Y, textW, wsRect.Height), format);
                    }
                }

                string meta = sessions.Count + (isOpen ? "  ⌄" : "  ›");
                using (var brush = new SolidBrush(Color.FromArgb(120, 120, 120)))
                using (var format = new StringFormat
                {
                    Alignment = StringAlignment.Far,
                    LineAlignment = StringAlignment.Center,
                })
                {
                    g.DrawString(meta, theme.TimerFont, brush,
                        new Rectangle(wsRect.Right - 48, wsRect.Y, 42, wsRect.Height), format);
                }

                y += rowHeight;
                flat += 1;
                drawnRows += 1;

                if (!isOpen) continue;

                foreach (SessionView s in sessions)
                {
                    if (drawnRows >= a.ExpandedMaxRows) break;

                    var rowRect = new Rectangle(
                        bounds.X + padding + sessionIndent,
                        y,
                        bounds.Width - padding * 2 - sessionIndent,
                        rowHeight);

                    if (flat == hoverIndex)
                    {
                        using (GraphicsPath hp = Theme.RoundedRect(rowRect, 6))
                        {
                            g.FillPath(theme.RowHoverBrush, hp);
                        }
                    }

                    int dot = Math.Max(4, Math.Min(9, a.DotSize - 3));
                    int dotX = rowRect.X + 4;
                    int dotY = rowRect.Y + (rowRect.Height - dot) / 2;
                    using (var brush = new SolidBrush(theme.ColorFor(s.State)))
                    {
                        g.FillEllipse(brush, dotX, dotY, dot, dot);
                    }

                    string title = string.IsNullOrWhiteSpace(s.Title) ? "未命名会话" : s.Title;
                    int stextX = dotX + dot + 7;
                    int stextW = rowRect.Width - (stextX - rowRect.X) - 62;
                    if (stextW > 20)
                    {
                        using (var brush = new SolidBrush(Color.FromArgb(55, 55, 55)))
                        using (var format = new StringFormat
                        {
                            LineAlignment = StringAlignment.Center,
                            Trimming = StringTrimming.EllipsisCharacter,
                            FormatFlags = StringFormatFlags.NoWrap,
                        })
                        {
                            g.DrawString(title, theme.TitleFont, brush,
                                new Rectangle(stextX, rowRect.Y, stextW, rowRect.Height), format);
                        }
                    }

                    string duration = FormatDuration(s, snap.At);
                    if (!string.IsNullOrEmpty(duration))
                    {
                        using (var brush = new SolidBrush(Color.FromArgb(125, 125, 125)))
                        using (var format = new StringFormat
                        {
                            Alignment = StringAlignment.Far,
                            LineAlignment = StringAlignment.Center,
                        })
                        {
                            g.DrawString(duration, theme.TimerFont, brush,
                                new Rectangle(rowRect.Right - 58, rowRect.Y, 54, rowRect.Height), format);
                        }
                    }

                    y += rowHeight;
                    flat += 1;
                    drawnRows += 1;
                }
            }
        }

        public static string FormatDuration(SessionView s, long now)
        {
            if (s == null) return "";

            if (s.IsRunning || s.IsBlocked)
            {
                if (!s.StartedAt.HasValue) return "";
                long ms = Math.Max(0, now - s.StartedAt.Value);
                long totalSec = ms / 1000;
                if (totalSec >= 99 * 60 + 59) return "99:59";
                long m = totalSec / 60;
                long sec = totalSec % 60;
                return m.ToString("00") + ":" + sec.ToString("00");
            }

            if (s.LastTurnMs.HasValue)
            {
                long totalSec = Math.Max(0, s.LastTurnMs.Value) / 1000;
                if (totalSec >= 99 * 60 + 59) return "99m59s";
                if (totalSec < 60) return totalSec + "s";
                long m = totalSec / 60;
                long sec = totalSec % 60;
                return sec == 0 ? (m + "m") : (m + "m" + sec + "s");
            }

            return "";
        }
    }
}
