// @impl v1-full
// @fill 纯绘制：胶囊 + 展开列表 + 状态段 + 图元（8 个分区，全部 static 无状态）
// @why  v1 核心：性能机制 2（指纹防重绘）—— 文案没变就不重画
//
// ⚠ 本文件**只画不判**：所有状态判定在 Widget.cs / lib/core，这里只接收参数。
// ⚠ Draw 与 Measure 必须成对维护（如 DrawStatusSegments <-> MeasureStatusSegments）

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

        // ════════════════════════════════════════════════════════════════
        //  [1] 指纹 · 重绘控制
        //  Render.NeedsRepaint 指纹防重绘（性能机制 2）
        // ════════════════════════════════════════════════════════════════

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

        // ════════════════════════════════════════════════════════════════
        //  [2] 状态段（胶囊/顶部栏共用）
        //  状态点 + 标签 + 计时器；Draw 与 Measure 必须成对维护
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 画多状态段（**并行显示，不合并**）。
        ///
        /// 效果：`● 需处理 2   ● 进行中 1 21:15   ● 完成 3`
        ///
        /// ⚠ 每段独立：圆点 + 标签 + （可选）计时，段间留 14px。
        /// ⚠ 返回结束时的 x 坐标。
        /// </summary>
        public static int DrawStatusSegments(Graphics g, int x, Rectangle bounds, Theme theme, Appearance a,
            List<StatusSegment> segments, int limitRight, float flashPulse = 0f)
        {
            // ⚠ 圆点/箭头要圆润：确保抗锯齿（调用方可能没设）
            g.SmoothingMode = SmoothingMode.AntiAlias;

            if (segments == null || segments.Count == 0) return x;

            int dot = Math.Max(5, Math.Min(16, a.DotSize + 2));
            int centerY = bounds.Y + bounds.Height / 2;

            // ⚠ 用户规则：**多个状态同时存在时，收起态只显示「状态点 + 数量」，不显示时间**；
            //   只有一个状态时才显示时间。这样宽度可控、也不会互相挤压。
            bool multi = segments.Count > 1;

            using (var textBrush = new SolidBrush(theme.PrimaryTextColor))
            using (var timerBrush = new SolidBrush(theme.SecondaryTextColor))
            using (var format = new StringFormat
            {
                LineAlignment = StringAlignment.Center,
                FormatFlags = StringFormatFlags.NoWrap,
                Trimming = StringTrimming.EllipsisCharacter,
            })
            {
                for (int i = 0; i < segments.Count; i++)
                {
                    StatusSegment seg = segments[i];
                    if (x >= limitRight) break;

                    // 段间分隔（多状态时间隔小一点，省宽度）
                    if (i > 0) x += multi ? 10 : 14;

                    // ① 圆点（⚠ 连续闪烁：pulse 0..1 驱动尺寸/光晕平滑变化）
                    float p = flashPulse < 0f ? 0f : (flashPulse > 1f ? 1f : flashPulse);
                    int grow = (int)Math.Round(4.0 * p);            // 最多放大 4px
                    int drawDot = dot + grow;
                    int dotY = centerY - drawDot / 2;
                    Color dotColor = theme.ColorFor(seg.ColorKey ?? seg.Key);
                    if (p > 0.02f)
                    {
                        // 光晕随 pulse 平滑增强（最大 110 alpha、外扩 6px）
                        int haloA = (int)Math.Round(110 * p);
                        int haloOut = (int)Math.Round(6 * p);
                        using (var haloBrush = new SolidBrush(Color.FromArgb(haloA, dotColor)))
                        {
                            g.FillEllipse(haloBrush, x - haloOut, dotY - haloOut, drawDot + haloOut * 2, drawDot + haloOut * 2);
                        }
                    }
                    using (var dotBrush = new SolidBrush(dotColor))
                    {
                        g.FillEllipse(dotBrush, x - grow / 2, dotY, drawDot, drawDot);
                    }
                    x += dot + 6;

                    // ② 标签（多状态时用 seg.Count 只显示数字；否则用 seg.Label）
                    string labelText = multi ? FormatSegCount(seg) : (seg.Label ?? "");
                    SizeF labelSize = g.MeasureString(labelText, theme.TextFont);
                    int labelW = (int)Math.Ceiling(labelSize.Width);
                    if (x + labelW > limitRight) labelW = Math.Max(0, limitRight - x);
                    if (labelW > 0)
                    {
                        g.DrawString(labelText, theme.TextFont, textBrush,
                            new Rectangle(x, bounds.Y, labelW + 2, bounds.Height), format);
                    }
                    x += labelW;

                    // ③ 计时（**仅单状态**时显示）
                    if (!multi && !string.IsNullOrEmpty(seg.Timer))
                    {
                        x += 6;
                        SizeF timerSize = g.MeasureString(seg.Timer, theme.TimerFont);
                        int timerW = (int)Math.Ceiling(timerSize.Width);
                        if (x + timerW > limitRight) timerW = Math.Max(0, limitRight - x);
                        if (timerW > 0)
                        {
                            g.DrawString(seg.Timer, theme.TimerFont, timerBrush,
                                new Rectangle(x, bounds.Y, timerW + 2, bounds.Height), format);
                        }
                        x += timerW;
                    }
                }
            }

            return x;
        }

        /// <summary>多状态时每段显示的文本：只取「数量」（如「2」），取不到就用原 label 的数字尾部。</summary>
        public static string FormatSegCountPublic(StatusSegment seg) { return FormatSegCount(seg); }
        private static string FormatSegCount(StatusSegment seg)
        {
            if (seg.Count > 0) return seg.Count.ToString();
            // 兜底：从 label 末尾抽数字（如「完成 2」→「2」）
            string lab = seg.Label ?? "";
            int end = lab.Length - 1;
            while (end >= 0 && !char.IsDigit(lab[end])) end--;
            if (end < 0) return lab;
            int start = end;
            while (start - 1 >= 0 && char.IsDigit(lab[start - 1])) start--;
            return lab.Substring(start, end - start + 1);
        }

        /// <summary>测量多状态段的总宽度（收起态自适应宽度用）。</summary>
        public static int MeasureStatusSegments(Graphics g, Theme theme, Appearance a, List<StatusSegment> segments)
        {
            if (segments == null || segments.Count == 0) return 0;

            int dot = Math.Max(5, Math.Min(16, a.DotSize + 2));
            int total = 0;
            // ⚠ 和 DrawStatusSegments 保持同一规则：
            //   多状态 → 只算「状态点 + 数字」，不算时间；单状态 → 标签 + 时间
            bool multi = segments.Count > 1;

            for (int i = 0; i < segments.Count; i++)
            {
                StatusSegment seg = segments[i];
                if (i > 0) total += multi ? 10 : 14;
                total += dot + 6;

                string labelText = multi ? FormatSegCount(seg) : (seg.Label ?? "");
                SizeF labelSize = g.MeasureString(labelText, theme.TextFont);
                total += (int)Math.Ceiling(labelSize.Width);

                if (!multi && !string.IsNullOrEmpty(seg.Timer))
                {
                    total += 6;
                    SizeF timerSize = g.MeasureString(seg.Timer, theme.TimerFont);
                    total += (int)Math.Ceiling(timerSize.Width);
                }
            }

            return total;
        }

        // ════════════════════════════════════════════════════════════════
        //  [3] 收起态（胶囊）
        //  鲸鱼 + 状态段 + 徽标；翻转动画在此处理
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 画收起态胶囊。
        /// </summary>
        public static void DrawCollapsed(Graphics g, Rectangle bounds, Theme theme, Snapshot snap, Appearance a,
            int badgeCount = 0, float logoFlipT = 0f, Color logoColor = default(Color), float flashPulse = 0f)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

            // 翻转进度夹取（0=图案在左，1=图案在右）
            float t = logoFlipT < 0f ? 0f : (logoFlipT > 1f ? 1f : logoFlipT);

            CollapsedText collapsed = (snap == null || snap.Collapsed == null)
                ? new CollapsedText { Text = "空闲", ColorKey = "idle" }
                : snap.Collapsed;
            Color stateColor = theme.ColorFor(collapsed.ColorKey);

            // 背景：⚠ 填充**整个矩形**，圆角交给 DWM 窗口圆角裁剪。
            //   这样圆角边缘只有 DWM 一层，不会出现「自绘圆角填充 vs 窗口底色」的抗锯齿细边。
            g.FillRectangle(theme.BackgroundBrush, bounds);
            // ── DSH 鲸鱼图案（翻转动画：从左滑到右）──
            // ⚠ 鲸鱼尺寸用**配置的收起态高度**，不跟动画中的 bounds.Height：
            //   否则收起动画里窗口从 147 缩到 38，logoSize 从 min(147,64)=64 变到 38，
            //   视觉上就是「鲸鱼先放大再缩小」（用户反馈）。
            int logoSize = Math.Min(Math.Min(a.CollapsedHeight, bounds.Height), 64);
            if (logoSize < 8) logoSize = Math.Min(bounds.Height, 64);
            int logoLeftX = bounds.X;
            int logoRightX = bounds.Right - logoSize;
            int logoX = (int)Math.Round(logoLeftX + (logoRightX - logoLeftX) * t);
            // ⚠ 绘制高度也用 logoSize（不是 bounds.Height），保证鲸鱼尺寸恒定
            int logoY = bounds.Y + (bounds.Height - logoSize) / 2;
            Rectangle logoRect = new Rectangle(logoX, logoY, logoSize, logoSize);
            // 翻转中途淡化：t=0/1 时 alpha=1，t=0.5 时 0.4（减少和文字硬重叠）
            float logoAlpha = 0.4f + 0.6f * (float)Math.Abs(2.0 * t - 1.0);
            DrawLogo(g, logoRect, theme, logoAlpha, logoColor);

            // 状态文字区（随图案位置插值，避免重叠）
            // 图案在左：文字 [logoSize+4, Right-6]；图案在右：文字 [10, Right-logoSize-4]
            int textLeft = (int)Math.Round((bounds.X + logoSize + 4) * (1 - t) + (bounds.X + 10) * t);
            int textRight = (int)Math.Round((bounds.Right - 6) * (1 - t) + (bounds.Right - logoSize - 4) * t);

            // ⚠ 徽标占了右侧空间，状态段要少画一点（翻转时徽标要和图案错开）
            bool badgeOnRight = t > 0.5f;
            int badgeW = badgeCount > 0 ? MeasureBadge(g, theme, badgeCount) + 4 : 0;
            if (!badgeOnRight) textRight -= badgeW;

            // ⚠ 多状态并行显示：有 segments 就用它，否则退回旧单段文本
            if (collapsed.Segments != null && collapsed.Segments.Count > 0)
            {
                DrawStatusSegments(g, textLeft, bounds, theme, a, collapsed.Segments, textRight, flashPulse);
                if (badgeCount > 0) DrawBadge(g, bounds, badgeCount, theme, badgeOnRight);
                return;
            }

            // ── 旧单段兜底 ──
            int dot = Math.Max(5, Math.Min(16, a.DotSize + 2));
            int dotX = textLeft;
            int dotY = bounds.Y + (bounds.Height - dot) / 2;
            using (var dotBrush = new SolidBrush(stateColor))
            {
                g.FillEllipse(dotBrush, dotX, dotY, dot, dot);
            }

            string text = collapsed.Text ?? "空闲";
            int textX = dotX + dot + 8;
            int textW = textRight - textX;
            var rect = new Rectangle(textX, bounds.Y, Math.Max(10, textW), bounds.Height);

            using (var textBrush = new SolidBrush(theme.PrimaryTextColor))
            using (var format = new StringFormat
            {
                LineAlignment = StringAlignment.Center,
                Trimming = StringTrimming.EllipsisCharacter,
                FormatFlags = StringFormatFlags.NoWrap,
            })
            {
                g.DrawString(text, theme.TextFont, textBrush, rect, format);
            }

            if (badgeCount > 0) DrawBadge(g, bounds, badgeCount, theme, badgeOnRight);
        }

        // ════════════════════════════════════════════════════════════════
        //  [4] 基础图元
        //  鲸鱼、文件夹图标、徽标 —— 被多处复用的绘制单元
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 画 DSH 鲸鱼图案（占满给定矩形，固定深灰边框，圆角 5px）。
        ///
        /// ⚠ Logo.Get() 是懒加载 + 缓存，这里不 new Image。
        /// </summary>
        private static void DrawLogo(Graphics g, Rectangle rect, Theme theme, float alpha = 1f, Color color = default(Color))
        {
            // 按 color 选蓝色/灰色图（图本身已是目标色，不需要运行时染色）
            bool blue = color.A > 0 && ((int)color.B > (int)color.R + 20);
            Image img = Logo.Get(blue);
            if (img != null)
            {
                var oldMode = g.InterpolationMode;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                try
                {
                    float a = alpha < 0f ? 0f : (alpha > 1f ? 1f : alpha);
                    if (a >= 0.999f)
                    {
                        g.DrawImage(img, rect);
                    }
                    else
                    {
                        var cm = new System.Drawing.Imaging.ColorMatrix();
                        cm.Matrix33 = a;   // alpha 缩放（翻转淡化 / 透明度）
                        using (var ia = new System.Drawing.Imaging.ImageAttributes())
                        {
                            ia.SetColorMatrix(cm);
                            g.DrawImage(img, rect, 0, 0, img.Width, img.Height, GraphicsUnit.Pixel, ia);
                        }
                    }
                }
                catch { }
                g.InterpolationMode = oldMode;
            }
            else
            {
                // 兜底：画个椭圆占位（图标资源异常时不留空白）
                using (var b = new SolidBrush(color.A > 0 ? color : Color.FromArgb(46, 50, 58)))
                {
                    var inner = new Rectangle(
                        rect.X + rect.Width / 6, rect.Y + rect.Height / 6,
                        rect.Width * 2 / 3, rect.Height * 2 / 3);
                    g.FillEllipse(b, inner);
                }
            }
            // ⚠ 用户要求「不要多余方框」：去白底后只留鲸鱼剪影，不画任何边框。
        }

        /// <summary>
        /// 画文件夹图标（描边风格，模仿 DSH 左侧栏）。
        ///
        /// 折叠态：闭合文件夹（主体 + 左上标签）
        /// 展开态：**打开的文件夹**（后板 + 前板下移，中间露出「文件」）—— 对齐 DSH 左侧栏展开样式
        /// </summary>
        private static void DrawFolderIcon(Graphics g, int x, int y, int w, int h, Color color, bool isOpen)
        {
            try
            {
                using (var pen = new Pen(color, 1.4f))
                {
                    if (!isOpen)
                    {
                        // ── 折叠：闭合文件夹 ──
                        int bodyTop = y + 3;
                        int bodyH = h - 3;
                        using (GraphicsPath body = Theme.RoundedRect(new Rectangle(x, bodyTop, w, bodyH), 2))
                        {
                            g.DrawPath(pen, body);
                        }
                        // 左上标签
                        int tabW = (int)Math.Round(w * 0.45);
                        g.DrawLine(pen, x + 1, bodyTop, x + 1, y + 1);
                        g.DrawLine(pen, x + 1, y + 1, x + tabW, y + 1);
                        g.DrawLine(pen, x + tabW, y + 1, x + tabW + 2, bodyTop);
                    }
                    else
                    {
                        // ── 展开：打开的文件夹 ──
                        // ① 后板（上半，稍微斜切的梯形感用矩形近似）
                        int backTop = y + 2;
                        int backH = (int)Math.Round(h * 0.42);
                        using (GraphicsPath back = Theme.RoundedRect(new Rectangle(x, backTop, w, backH), 2))
                        {
                            g.DrawPath(pen, back);
                        }
                        // 后板左上标签
                        int tabW = (int)Math.Round(w * 0.45);
                        g.DrawLine(pen, x + 1, backTop, x + 1, y);
                        g.DrawLine(pen, x + 1, y, x + tabW, y);
                        g.DrawLine(pen, x + tabW, y, x + tabW + 2, backTop);

                        // ② 前板（下半，略窄，表现"打开"）
                        int frontTop = backTop + backH - 1;
                        int frontH = h - (frontTop - y);
                        if (frontH > 2)
                        {
                            int inset = 1;
                            using (GraphicsPath front = Theme.RoundedRect(new Rectangle(x + inset, frontTop, w - inset * 2, frontH), 2))
                            {
                                g.DrawPath(pen, front);
                            }
                        }
                    }
                }
            }
            catch { }
        }

        /// <summary>
        /// 量「+N」徽标的宽高（DrawBadge 绘制前调用，保证不重叠状态段）。
        /// </summary>
        private static int MeasureBadge(Graphics g, Theme theme, int count)
        {
            string text = "+" + count;
            return (int)Math.Ceiling(g.MeasureString(text, theme.TimerFont).Width) + 12;
        }

        /// <summary>
        /// 画完成徽标「+N」（验收 7：收起态在胶囊右上角，展开态在卡片右上角）。
        /// </summary>
        private static void DrawBadge(Graphics g, Rectangle bounds, int count, Theme theme, bool logoOnRight = false)
        {
            string text = "+" + count;
            int h = Math.Min(18, bounds.Height - 6);
            int w = MeasureBadge(g, theme, count);
            // ⚠ 翻转时图案占最右 32px，徽标要画在图案左侧，否则重叠
            int logoW = logoOnRight ? Math.Min(bounds.Height, 64) : 0;
            int x = bounds.Right - w - 6 - logoW;
            int y = bounds.Y + (bounds.Height - h) / 2;
            var rect = new Rectangle(x, y, w, h);

            using (GraphicsPath path = Theme.RoundedRect(rect, h / 2))
            using (var brush = new SolidBrush(Color.FromArgb(235, 70, 70, 70)))
            {
                g.FillPath(brush, path);
            }

            using (var textBrush = new SolidBrush(Color.White))
            using (var format = new StringFormat
            {
                Alignment = StringAlignment.Center,
                LineAlignment = StringAlignment.Center,
                FormatFlags = StringFormatFlags.NoWrap,
            })
            {
                g.DrawString(text, theme.TimerFont, textBrush, rect, format);
            }
        }

        // ════════════════════════════════════════════════════════════════
        //  [5] 展开态
        //  顶部状态栏 + 手风琴列表；空状态、筛选在此分派
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 画展开态（**手风琴式**：工作区一行，点开的会话直接在其下方展开）。
        ///
        /// 布局：
        ///   ├─ 插件制作  2 ›      ← 未展开
        ///   ├─ 默认工作区 1 ⌄      ← 已展开，会话显示在下面
        ///   │   ├─ ● DSH 状态组件规格文档  02:13
        ///   │   └─ ● 规范与两个插件需求     01:05
        ///   └─ ...
        /// </summary>
        public static void DrawExpanded(Graphics g, Rectangle bounds, Theme theme, Snapshot snap, Appearance a,
            int hoverIndex, List<string> openWorkspaces, int scrollOffset, HashSet<string> stateFilter,
            int badgeCount = 0, HashSet<string> recentlyDoneIds = null, bool flashOn = false, int headerHeight = 0, Color logoColor = default(Color))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

            // 背景：⚠ 填充**整个矩形**，圆角交给 DWM 窗口圆角裁剪。
            //   这样圆角边缘只有 DWM 一层，不会出现「自绘圆角填充 vs 窗口底色」的抗锯齿细边。
            g.FillRectangle(theme.BackgroundBrush, bounds);
            // ── 顶部状态行（和收起态一样的多状态并行显示）──
            // headerH：优先用外部传入的「收起态物理客户高」，视觉上和胶囊等高；否则回退常量
            int headerH = headerHeight > 0 ? headerHeight : StatusHeaderHeight;
            Rectangle headerRect = new Rectangle(bounds.X, bounds.Y, bounds.Width, headerH);
            // 是否全部工作区展开（决定箭头方向：⌃ 全部展开 / ⌄ 可展开）
            bool allWsExpanded = false;
            if (snap != null && snap.Sessions != null && snap.Sessions.Count > 0)
            {
                HashSet<string> wsSet = new HashSet<string>();
                foreach (SessionView sv in snap.Sessions)
                {
                    wsSet.Add(string.IsNullOrWhiteSpace(sv.WorkspaceName) ? "__other__" : sv.WorkspaceName);
                }
                allWsExpanded = wsSet.Count > 0;
                foreach (string w in wsSet)
                {
                    if (openWorkspaces == null || !openWorkspaces.Contains(w)) { allWsExpanded = false; break; }
                }
            }
            DrawStatusHeader(g, headerRect, theme, snap, a, stateFilter, allWsExpanded, logoColor);

            // 完成徽标（展开态在卡片右上角 = 状态行右上角）
            if (badgeCount > 0) DrawBadge(g, headerRect, badgeCount, theme);

            // 状态行下方的分隔线
            using (var linePen = new Pen(Color.FromArgb(28, 28, 28, 28)))
            {
                g.DrawLine(linePen, bounds.X + 8, bounds.Y + headerH, bounds.Right - 8, bounds.Y + headerH);
            }

            // 列表区（状态行以下）
            Rectangle listRect = new Rectangle(
                bounds.X,
                bounds.Y + headerH,
                bounds.Width,
                Math.Max(0, bounds.Height - headerH));

            // 空状态判断：① 完全没会话 ② 有筛选但筛选后无匹配会话
            // ⚠ 之前只判断 ①，导致筛选无结果时列表区一片空白（用户不知道发生了什么）
            bool hasFilter = stateFilter != null && stateFilter.Count > 0;
            bool noneAfterFilter = false;
            if (snap != null && snap.Sessions != null && snap.Sessions.Count > 0 && hasFilter)
            {
                noneAfterFilter = true;
                foreach (SessionView sv in snap.Sessions)
                {
                    if (sv != null && stateFilter.Contains(sv.State)) { noneAfterFilter = false; break; }
                }
            }

            if (snap == null || snap.Sessions == null || snap.Sessions.Count == 0 || noneAfterFilter)
            {
                DrawEmpty(g, listRect, theme, hasFilter);
                return;
            }

            DrawAccordion(g, listRect, theme, snap, a, hoverIndex, openWorkspaces, scrollOffset, stateFilter, recentlyDoneIds, flashOn);
        }

        /// <summary>展开态顶部状态行的高度。</summary>
        public const int StatusHeaderHeight = 32;

        // ════════════════════════════════════════════════════════════════
        //  [6] 展开态 · 顶部状态栏
        //  和胶囊等高的状态行（含箭头按钮）
        // ════════════════════════════════════════════════════════════════

        /// <summary>
        /// 画展开态顶部状态行。
        ///
        /// ⚠ 用户要求：展开后也能看到状态（完成 / 进行中 / 需处理），放在最顶部。
        /// ⚠ 可点击 → 收起胶囊（由 Widget 处理命中）。
        /// </summary>
        private static void DrawStatusHeader(Graphics g, Rectangle bounds, Theme theme, Snapshot snap, Appearance a,
            HashSet<string> stateFilter, bool allExpanded, Color logoColor = default(Color))
        {
            // ⚠ 圆点/箭头要圆润：确保抗锯齿（调用方可能没设）
            g.SmoothingMode = SmoothingMode.AntiAlias;

            int centerY = bounds.Y + bounds.Height / 2;

            // ── 最左侧 DSH 鲸鱼图案（展开态也画，用户要求 E1）──
            int logoSize = Math.Min(bounds.Height, 64);
            Rectangle logoRect = new Rectangle(bounds.X, bounds.Y, logoSize, bounds.Height);
            DrawLogo(g, logoRect, theme, 1f, logoColor);

            // ── 展开/折叠全部按钮 [⌄/⌃]（图案之后，左移贴紧图案、图标放大）──
            // ⚠ 用户要求：箭头左移到鲸鱼和状态栏中间，图标做大
            const int ArrowSize = 26;          // 按钮边长（原 22 → 26）
            int btnLeft = bounds.X + logoSize + 3;
            Rectangle btnRect = new Rectangle(btnLeft, bounds.Y + (bounds.Height - ArrowSize) / 2, ArrowSize, ArrowSize);
            // ⚠ 按钮要有明确的「块」感：淡底 + 淡边框，让用户看得出这是独立按钮
            //   （用户反馈：鲸鱼/箭头/状态之间分界不清，容易误触）
            using (var btnBrush = new SolidBrush(Color.FromArgb(26, 20, 20, 20)))
            using (GraphicsPath btnPath = Theme.RoundedRect(btnRect, 4))
            {
                g.FillPath(btnBrush, btnPath);
                using (var btnPen = new Pen(Color.FromArgb(28, 0, 0, 0), 1f))
                {
                    g.DrawPath(btnPen, btnPath);
                }
            }
            using (var arrowPen = new Pen(theme.SecondaryTextColor, 2.0f))
            {
                int acx = btnRect.X + btnRect.Width / 2;
                int acy = btnRect.Y + btnRect.Height / 2;
                if (allExpanded)
                {
                    // ⌄ 朝下：**当前全部展开**（用户定：图1 图标配图2 全展开状态）
                    g.DrawLine(arrowPen, acx - 7, acy - 4, acx, acy + 4);
                    g.DrawLine(arrowPen, acx, acy + 4, acx + 7, acy - 4);
                }
                else
                {
                    // ⌃ 朝上：**当前折叠**（用户定：图3 图标配图4 折叠状态）
                    g.DrawLine(arrowPen, acx - 7, acy + 4, acx, acy - 4);
                    g.DrawLine(arrowPen, acx, acy - 4, acx + 7, acy + 4);
                }
            }

            // 状态段起点（图案 + 按钮之后）
            int contentLeft = btnRect.Right + 10;

            CollapsedText collapsed = (snap == null || snap.Collapsed == null)
                ? new CollapsedText { Text = "空闲", ColorKey = "idle" }
                : snap.Collapsed;

            int dot = Math.Max(5, Math.Min(16, a.DotSize + 2));

            // 旧单段兜底
            if (collapsed.Segments == null || collapsed.Segments.Count == 0)
            {
                int dotX = contentLeft;
                using (var dotBrush = new SolidBrush(theme.ColorFor(collapsed.ColorKey)))
                {
                    g.FillEllipse(dotBrush, dotX, centerY - dot / 2, dot, dot);
                }
                using (var textBrush = new SolidBrush(theme.PrimaryTextColor))
                using (var format = new StringFormat
                {
                    LineAlignment = StringAlignment.Center,
                    Trimming = StringTrimming.EllipsisCharacter,
                    FormatFlags = StringFormatFlags.NoWrap,
                })
                {
                    g.DrawString(collapsed.Text ?? "空闲", theme.TextFont, textBrush,
                        new Rectangle(dotX + dot + 8, bounds.Y, bounds.Width - dot - 46, bounds.Height), format);
                }
                return;
            }

            // ── 状态筛选按钮（每段可点）──
            int x = contentLeft;
            int limitRight = bounds.Right - 10;

            // ⚠ 和收起态同一规则：**多状态时只显示「点 + 数量」，不显示时间**
            bool multiSeg = collapsed.Segments.Count > 1;

            using (var timerBrush = new SolidBrush(theme.SecondaryTextColor))
            using (var format = new StringFormat
            {
                LineAlignment = StringAlignment.Center,
                FormatFlags = StringFormatFlags.NoWrap,
                Trimming = StringTrimming.EllipsisCharacter,
            })
            {
                for (int i = 0; i < collapsed.Segments.Count; i++)
                {
                    StatusSegment seg = collapsed.Segments[i];
                    if (x >= limitRight) break;
                    if (i > 0) x += multiSeg ? 8 : 10;

                    int segStart = x;
                    string segText = multiSeg ? FormatSegCount(seg) : (seg.Label ?? "");
                    int labelW = (int)Math.Ceiling(g.MeasureString(segText, theme.TextFont).Width);
                    int timerW = (multiSeg || string.IsNullOrEmpty(seg.Timer))
                        ? 0 : (6 + (int)Math.Ceiling(g.MeasureString(seg.Timer, theme.TimerFont).Width));
                    int segW = dot + 6 + labelW + timerW;

                    bool selected = stateFilter != null && stateFilter.Contains(seg.Key);
                    if (selected)
                    {
                        Rectangle hl = new Rectangle(segStart - 4, bounds.Y + 5, segW + 8, bounds.Height - 10);
                        Color baseColor = theme.ColorFor(seg.ColorKey ?? seg.Key);
                        using (var hlBrush = new SolidBrush(Color.FromArgb(40, baseColor)))
                        {
                            g.FillRectangle(hlBrush, hl);
                        }
                        using (var hlPen = new Pen(Color.FromArgb(120, baseColor), 1f))
                        {
                            g.DrawRectangle(hlPen, hl);
                        }
                    }

                    using (var dotBrush = new SolidBrush(theme.ColorFor(seg.ColorKey ?? seg.Key)))
                    {
                        g.FillEllipse(dotBrush, x, centerY - dot / 2, dot, dot);
                    }
                    x += dot + 6;

                    Color labelColor = selected ? theme.PrimaryTextColor : theme.SecondaryTextColor;
                    using (var lBrush = new SolidBrush(labelColor))
                    {
                        g.DrawString(segText, theme.TextFont, lBrush,
                            new Rectangle(x, bounds.Y, labelW + 2, bounds.Height), format);
                    }
                    x += labelW;

                    // 计时紧跟 label（⚠ 右对齐到 bounds.Right 在 125% DPI 下会被裁，先流式保证可见）
                    if (timerW > 0)
                    {
                        x += 6;
                        g.DrawString(seg.Timer, theme.TimerFont, timerBrush,
                            new Rectangle(x, bounds.Y, timerW + 2, bounds.Height), format);
                        x += timerW - 6;
                    }
                }

            }
        }

        /// <summary>
        /// 按状态筛选会话（空筛选 = 全部）。
        /// </summary>
        private static List<SessionView> FilterSessions(List<SessionView> all, HashSet<string> stateFilter)
        {
            if (stateFilter == null || stateFilter.Count == 0) return all;
            var result = new List<SessionView>();
            if (all == null) return result;
            foreach (var s in all)
            {
                if (s != null && stateFilter.Contains(s.State ?? "idle")) result.Add(s);
            }
            return result;
        }

        /// <summary>
        /// 空列表提示（没有会话时显示）。
        ///
        /// ⚠ 之前只画「空闲」两个字，用户不知道是"没会话"还是"筛选没结果"（BUG-B）。
        ///   现在区分两种情况并给明确文案。
        /// </summary>
        private static void DrawEmpty(Graphics g, Rectangle bounds, Theme theme, bool filtered = false)
        {
            string text = filtered ? "没有匹配的会话" : "暂无会话";
            using (var brush = new SolidBrush(theme.SecondaryTextColor))
            using (var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.DrawString(text, theme.TextFont, brush, bounds, format);
            }
        }

        // ════════════════════════════════════════════════════════════════
        //  [7] 展开态 · 手风琴列表
        //  工作区分组 + 会话行（星标/状态点/标题/时长）
        // ════════════════════════════════════════════════════════════════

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
        private static void DrawAccordion(Graphics g, Rectangle bounds, Theme theme, Snapshot snap, Appearance a,
            int hoverIndex, List<string> openWorkspaces, int scrollOffset, HashSet<string> stateFilter,
            HashSet<string> recentlyDoneIds = null, bool flashOn = false)
        {
            // ⚠ 圆点/箭头要圆润：确保抗锯齿（调用方可能没设）
            g.SmoothingMode = SmoothingMode.AntiAlias;

            // ⚠ 行高必须和 Widget.RowHeight 用**同一公式**（fontSize × 2.4）：
            //   否则绘制和命中测试错位 → 点不准（历史上踩过）。
            int fs = a != null ? a.FontSize : 12;
            if (fs < 8) fs = 8;
            if (fs > 22) fs = 22;
            int rowHeight = (int)Math.Round(fs * 2.4);
            // 行内边距也随字号微调（字号大时留白多一点，避免拥挤）
            int padding = Math.Max(8, (int)Math.Round(fs * 0.7));
            // 会话行缩进（随字号同比）
            int sessionIndent = Math.Max(18, (int)Math.Round(fs * 1.5));

            // 收集工作区 → 会话列表（保持首次出现顺序 = 左侧栏顺序）
            var order = new List<string>();
            var buckets = new Dictionary<string, List<SessionView>>();
            foreach (SessionView s in snap.Sessions)
            {
                string ws = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (!buckets.ContainsKey(ws))
                {
                    buckets[ws] = new List<SessionView>();
                    order.Add(ws);
                }
                buckets[ws].Add(s);
            }

            int y = bounds.Y + padding;
            int flat = 0;       // 可见行的扁平索引（从 0 开始，含滚出部分）
            int drawnRows = 0;
            int visibleRows = Math.Max(1, (bounds.Height - padding * 2) / rowHeight);

            foreach (string ws in order)
            {
                List<SessionView> allSessions = buckets[ws];
                List<SessionView> sessions = FilterSessions(allSessions, stateFilter);
                bool isOpen = openWorkspaces != null && openWorkspaces.Contains(ws);

                // ── 工作区行 ──
                if (flat >= scrollOffset)
                {
                    // ⚠ 工作区行也要受可见行数限制：工作区多时否则会画到窗口外
                    //   （被 Region 裁掉看不到，但白费 GDI 绘制）
                    if (drawnRows >= visibleRows) { flat += 1; continue; }

                    var wsRect = new Rectangle(bounds.X + padding, y, bounds.Width - padding * 2, rowHeight);
                    int visibleIndex = flat - scrollOffset;

                    if (visibleIndex == hoverIndex)
                    {
                        using (GraphicsPath hp = Theme.RoundedRect(wsRect, 6))
                        {
                            g.FillPath(theme.RowHoverBrush, hp);
                        }
                    }

                    // 文件夹图标（和 DSH 左侧栏一致：描边风格）
                    // 已展开用橙色，未展开用灰色
                    Color iconColor = isOpen ? Color.FromArgb(232, 163, 61) : Color.FromArgb(150, 150, 160);
                    DrawFolderIcon(g, wsRect.X + 6, wsRect.Y + (wsRect.Height - 12) / 2, 13, 12, iconColor, isOpen);

                    // 工作区名
                    string display = ws == "__other__" ? "其它" : ws;
                    int textX = wsRect.X + 24;
                    int textW = wsRect.Width - 24 - 52;
                    if (textW > 20)
                    {
                        using (var brush = new SolidBrush(theme.PrimaryTextColor))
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

                    // 右侧：会话数 + 展开箭头（已展开用橙色）
                    string meta = sessions.Count + (isOpen ? "  ⌄" : "  ›");
                    using (var brush = new SolidBrush(isOpen ? Color.FromArgb(232, 163, 61) : Color.FromArgb(120, 120, 120)))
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
                    drawnRows += 1;
                }
                flat += 1;

                if (!isOpen) continue;

                // ── 会话行（缩进）──
                foreach (SessionView s in sessions)
                {
                    if (flat >= scrollOffset)
                    {
                        if (drawnRows >= visibleRows) { flat += 1; continue; }

                        var rowRect = new Rectangle(
                            bounds.X + padding + sessionIndent,
                            y,
                            bounds.Width - padding * 2 - sessionIndent,
                            rowHeight);

                        int visibleIndex = flat - scrollOffset;

                        // ⚠ 刚完成的会话行闪（展开态只闪这一行；收起态由 Widget 闪状态点）
                        if (flashOn && recentlyDoneIds != null && recentlyDoneIds.Contains(s.Id))
                        {
                            Color doneColor = theme.ColorFor("done");
                            using (GraphicsPath fp = Theme.RoundedRect(rowRect, 6))
                            using (var fb = new SolidBrush(Color.FromArgb(70, doneColor)))
                            {
                                g.FillPath(fb, fp);
                            }
                        }

                        if (visibleIndex == hoverIndex)
                        {
                            using (GraphicsPath hp = Theme.RoundedRect(rowRect, 6))
                            {
                                g.FillPath(theme.RowHoverBrush, hp);
                            }
                        }

                        // 收藏星标（金色 ★）：画在**状态点左边**
                        // ⚠ 用户多次反馈「星标被遮住」：根因是绘制矩形太窄，而放大后的
                        //   星形字形实际更宽，DrawString 会裁掉超出部分。
                        //   所以：槽位随字号缩放 + 用 MeasureString 实测宽度给足矩形。
                        int starSlotW = Math.Max(19, (int)Math.Round(fs * 1.6));
                        if (s.Pinned)
                        {
                            using (var starBrush = new SolidBrush(Color.FromArgb(0xF5, 0xB5, 0x2E)))
                            using (var sf = new StringFormat { LineAlignment = StringAlignment.Center })
                            using (var starFont = new Font(theme.TitleFont.FontFamily, theme.TitleFont.Size * 1.0f, FontStyle.Regular))
                            {
                                // ⚠ 宽度按实测给足（防裁切），但**高度固定为行高**（不撑高行）
                                SizeF starSz = g.MeasureString("★", starFont);
                                float sw = Math.Max(starSlotW, starSz.Width + 2);
                                g.DrawString("★", starFont, starBrush,
                                    new RectangleF(rowRect.X - 3, rowRect.Y, sw, rowRect.Height), sf);
                            }
                        }

                        // 状态点（固定列，保证对齐）
                        // ⚠ 会话行状态点比状态栏的小一号（视觉层级），但上限从 11 提到 14，
                        //   否则字号放大后圆点显得太小、和文字不协调。
                        int dot = Math.Max(6, Math.Min(14, a.DotSize - 1));
                        int dotX = rowRect.X + 4 + starSlotW;
                        int dotY = rowRect.Y + (rowRect.Height - dot) / 2;
                        using (var brush = new SolidBrush(theme.ColorFor(s.State)))
                        {
                            g.FillEllipse(brush, dotX, dotY, dot, dot);
                        }

                        // 标题
                        string title = string.IsNullOrWhiteSpace(s.Title) ? "未命名会话" : s.Title;
                        int stextX = dotX + dot + 7;

                        // ⚠ 右侧时长区宽度**按实测计算**（原来硬编码 62/58/54，
                        //   字号放大后时长文字会溢出或标题被截断）。
                        string duration = FormatDuration(s, snap.At);
                        int durW = 0;
                        if (!string.IsNullOrEmpty(duration))
                        {
                            using (var mf = new Font(theme.TimerFont.FontFamily, theme.TimerFont.Size, FontStyle.Regular))
                            {
                                durW = (int)Math.Ceiling(g.MeasureString(duration, mf).Width) + 6;
                            }
                        }
                        int durReserve = Math.Max(58, durW);   // 右侧预留宽度

                        int stextW = rowRect.Width - (stextX - rowRect.X) - durReserve - 6;
                        if (stextW > 20)
                        {
                            using (var brush = new SolidBrush(theme.PrimaryTextColor))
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

                        // 时长（右对齐，宽度用上面算出的 durReserve）
                        if (!string.IsNullOrEmpty(duration))
                        {
                            using (var brush = new SolidBrush(theme.SecondaryTextColor))
                            using (var format = new StringFormat
                            {
                                Alignment = StringAlignment.Far,
                                LineAlignment = StringAlignment.Center,
                            })
                            {
                                g.DrawString(duration, theme.TimerFont, brush,
                                    new Rectangle(rowRect.Right - durReserve, rowRect.Y, durReserve, rowRect.Height), format);
                            }
                        }
                        y += rowHeight;
                        drawnRows += 1;
                    }
                    flat += 1;
                }
            }
        }

        /// <summary>
        /// 计算手风琴的总行数（用于滚动范围）。
        /// </summary>
        public static int CountTotalRows(Snapshot snap, List<string> openWorkspaces)
        {
            if (snap == null) return 0;

            var order = new List<string>();
            var buckets = new Dictionary<string, List<SessionView>>();
            foreach (SessionView s in snap.Sessions)
            {
                string ws = string.IsNullOrWhiteSpace(s.WorkspaceName) ? "__other__" : s.WorkspaceName;
                if (!buckets.ContainsKey(ws))
                {
                    buckets[ws] = new List<SessionView>();
                    order.Add(ws);
                }
                buckets[ws].Add(s);
            }

            int rows = order.Count;
            foreach (string ws in order)
            {
                if (openWorkspaces != null && openWorkspaces.Contains(ws))
                {
                    rows += buckets[ws].Count;
                }
            }
            return rows;
        }

        // ════════════════════════════════════════════════════════════════
        //  [8] 工具函数
        //  纯函数：格式化时长、数行数等
        // ════════════════════════════════════════════════════════════════

        /// <summary>格式化时长（与 lib/core/format.js 一致）。</summary>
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
