// @impl v1-full
// @fill 完整实现（调色板 + 画笔复用 + 字体复用）
// @why  v1 核心：内存防线 3（GDI 对象复用，不每次 new）

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace StatusWidget
{
    /// <summary>
    /// 调色板与 GDI 对象管理。
    ///
    /// ⚠ 内存防线 3（框架级）：**所有 GDI 对象在构造时建好，Dispose 时释放**。
    ///   绝不每次 OnPaint 里 new Pen/Brush/Font —— 那是 GDI 泄漏的最常见原因。
    ///   闪烁只改 Pen.Color，不 new。
    /// </summary>
    public sealed class Theme : IDisposable
    {
        private readonly Appearance _appearance;

        // ── 复用对象（各 1 个）──
        public Pen BorderPen { get; private set; }
        public SolidBrush BackgroundBrush { get; private set; }
        public SolidBrush RowHoverBrush { get; private set; }
        public SolidBrush DotBrush { get; private set; }
        public Font TextFont { get; private set; }
        public Font TimerFont { get; private set; }
        public Font TitleFont { get; private set; }
        public Font GroupFont { get; private set; }

        private readonly Dictionary<string, Color> _colors = new Dictionary<string, Color>();

        public Theme(Appearance appearance) : this(appearance, false) { }

        /// <summary>
        /// 构造调色板。
        ///
        /// @param appearance 外观配置
        /// @param isDark 是否深色模式（用 colors.dark.* + 深色背景/文字）
        /// </summary>
        public Theme(Appearance appearance, bool isDark)
        {
            _appearance = appearance ?? new Appearance();
            IsDark = isDark;

            // 解析颜色（深色模式用 dark 一套）
            if (isDark)
            {
                _colors["blocked"] = ParseColor(_appearance.ColorBlockedDark, Color.FromArgb(240, 180, 74));
                _colors["running"] = ParseColor(_appearance.ColorRunningDark, Color.FromArgb(63, 185, 80));
                _colors["done"] = ParseColor(_appearance.ColorDoneDark, Color.FromArgb(240, 101, 91));
                _colors["idle"] = ParseColor(_appearance.ColorIdleDark, Color.FromArgb(110, 110, 110));
            }
            else
            {
                _colors["blocked"] = ParseColor(_appearance.ColorBlocked, Color.FromArgb(232, 163, 61));
                _colors["running"] = ParseColor(_appearance.ColorRunning, Color.FromArgb(46, 160, 67));
                _colors["done"] = ParseColor(_appearance.ColorDone, Color.FromArgb(217, 63, 54));
                _colors["idle"] = ParseColor(_appearance.ColorIdle, Color.FromArgb(184, 184, 184));
            }

            // 建对象（只在这里 new）
            // ⚠ 深色模式：背景更深、边框更亮、文字更亮
            BorderPen = new Pen(isDark ? Color.FromArgb(80, 80, 82) : _colors["idle"], 1f);
            BackgroundBrush = new SolidBrush(isDark
                ? Color.FromArgb(38, 38, 40)
                : Color.FromArgb(250, 250, 250));
            RowHoverBrush = new SolidBrush(isDark
                ? Color.FromArgb(56, 56, 58)
                : Color.FromArgb(240, 240, 240));
            DotBrush = new SolidBrush(_colors["idle"]);

            // 字体（三种字重复用）
            //
            // ⚠ 层级关系（用户反馈"工作区和会话的字太小"）：
            //   GroupFont（工作区）= size，Bold  —— 原来是 size-2，太小
            //   TitleFont（会话）  = size      —— 原来是 size-1，偏小
            //   TextFont/TimerFont = size      —— 状态栏，基准
            //   层级靠**粗细和颜色**区分，不靠字号缩小（缩字号会让内容显得很弱）。
            string family = ResolveFontFamily(_appearance.FontFamily);
            int size = Math.Max(8, Math.Min(22, _appearance.FontSize));
            TextFont = new Font(family, size, FontStyle.Regular, GraphicsUnit.Pixel);
            TimerFont = new Font(family, size, FontStyle.Regular, GraphicsUnit.Pixel);
            TitleFont = new Font(family, size, FontStyle.Regular, GraphicsUnit.Pixel);
            GroupFont = new Font(family, size, FontStyle.Bold, GraphicsUnit.Pixel);

            // 文字色（深色用浅色字）
            PrimaryTextColor = isDark ? Color.FromArgb(232, 232, 234) : Color.FromArgb(40, 40, 40);
            SecondaryTextColor = isDark ? Color.FromArgb(160, 160, 164) : Color.FromArgb(110, 110, 110);
        }

        /// <summary>当前是否深色模式</summary>
        public bool IsDark { get; private set; }

        /// <summary>
        /// 读系统是否处于深色模式。
        ///
        /// 注册表：HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize\AppsUseLightTheme
        ///   1 = 浅色，0 = 深色
        ///
        /// ⚠ 读不到一律当浅色（不崩）。
        /// </summary>
        public static bool IsSystemDark()
        {
            try
            {
                using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(
                    @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                {
                    if (key == null) return false;
                    object v = key.GetValue("AppsUseLightTheme");
                    if (v == null) return false;
                    return Convert.ToInt32(v) == 0;
                }
            }
            catch
            {
                return false;
            }
        }

        /// <summary>主文字色（深色模式下是浅色字）</summary>
        public Color PrimaryTextColor { get; private set; }

        /// <summary>次要文字色（计时、说明）</summary>
        public Color SecondaryTextColor { get; private set; }

        /// <summary>按 colorKey 取颜色。</summary>
        public Color ColorFor(string colorKey)
        {
            Color c;
            return _colors.TryGetValue(colorKey ?? "idle", out c) ? c : _colors["idle"];
        }

        /// <summary>
        /// 更新状态色（改 Pen 和 Brush 的 Color，**不 new**）。
        ///
        /// ⚠ 这是「闪烁只改颜色」的实现，验收 27 要求 GDI 不涨。
        /// </summary>
        public void SetStateColor(string colorKey)
        {
            Color c = ColorFor(colorKey);
            BorderPen.Color = c;
            DotBrush.Color = c;
        }

        /// <summary>字体回退：找不到就用 Segoe UI。</summary>
        private static string ResolveFontFamily(string requested)
        {
            string name = string.IsNullOrWhiteSpace(requested) ? "Segoe UI" : requested.Trim();
            try
            {
                using (var test = new FontFamily(name))
                {
                    return name;
                }
            }
            catch
            {
                return "Segoe UI";
            }
        }

        /// <summary>解析 #RRGGBB。</summary>
        public static Color ParseColor(string hex, Color fallback)
        {
            if (string.IsNullOrWhiteSpace(hex)) return fallback;
            string s = hex.Trim();
            if (s.StartsWith("#")) s = s.Substring(1);
            if (s.Length != 6) return fallback;
            try
            {
                int r = Convert.ToInt32(s.Substring(0, 2), 16);
                int g = Convert.ToInt32(s.Substring(2, 2), 16);
                int b = Convert.ToInt32(s.Substring(4, 2), 16);
                return Color.FromArgb(r, g, b);
            }
            catch
            {
                return fallback;
            }
        }

        /// <summary>造圆角路径（每次重绘创建，调用方必须 using 包裹）。</summary>
        public static GraphicsPath RoundedRect(Rectangle bounds, int radius)
        {
            var path = new GraphicsPath();
            int r = Math.Max(0, Math.Min(radius, Math.Min(bounds.Width, bounds.Height) / 2));
            if (r == 0)
            {
                path.AddRectangle(bounds);
                return path;
            }
            int d = r * 2;
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        public void Dispose()
        {
            if (BorderPen != null) BorderPen.Dispose();
            if (BackgroundBrush != null) BackgroundBrush.Dispose();
            if (RowHoverBrush != null) RowHoverBrush.Dispose();
            if (DotBrush != null) DotBrush.Dispose();
            if (TextFont != null) TextFont.Dispose();
            if (TimerFont != null) TimerFont.Dispose();
            if (TitleFont != null) TitleFont.Dispose();
            if (GroupFont != null) GroupFont.Dispose();

            BorderPen = null;
            BackgroundBrush = null;
            RowHoverBrush = null;
            DotBrush = null;
            TextFont = null;
            TimerFont = null;
            TitleFont = null;
            GroupFont = null;
        }
    }
}
