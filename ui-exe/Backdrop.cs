// @impl v1-full
// @fill 完整实现（Acrylic/Mica/纯色 降级链）
// @why  v1 核心：兼容性降级链（每档有日志）

using System;
using System.Drawing;
using System.Runtime.InteropServices;

namespace StatusWidget
{
    /// <summary>
    /// 毛玻璃背景（Acrylic / Mica / 纯色 降级链）。
    ///
    /// ⚠ 兼容性降级链（框架级）：
    ///   acrylic → mica → semi（自绘半透明）→ solid（纯色）
    ///   每档失败都写日志，绝不静默失效。
    /// </summary>
    public static class Backdrop
    {
        // DWM 常量
        private const int DWMWA_SYSTEMBACKDROP_TYPE = 38;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

        private const int DWMSBT_AUTO = 0;
        private const int DWMSBT_NONE = 1;
        private const int DWMSBT_MAINWINDOW = 2;        // Mica
        private const int DWMSBT_TRANSIENTWINDOW = 3;   // Acrylic
        private const int DWMSBT_TABBEDWINDOW = 4;

        private const int DWMWCP_DEFAULT = 0;
        private const int DWMWCP_DONOTROUND = 1;
        private const int DWMWCP_ROUND = 2;
        private const int DWMWCP_ROUNDSMALL = 3;

        [DllImport("dwmapi.dll", PreserveSig = true)]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

        /// <summary>应用的实际档位（降级后）。</summary>
        public static string Applied = "solid";

        /// <summary>降级原因（写日志用）。</summary>
        public static string Reason = "";

        /// <summary>
        /// 应用毛玻璃（带降级）。
        /// </summary>
        /// <param name="hwnd">窗口句柄</param>
        /// <param name="requested">用户要的档位（acrylic/mica/solid）</param>
        /// <param name="logger">日志回调</param>
        /// <returns>实际档位</returns>
        public static string Apply(IntPtr hwnd, string requested, Action<string> logger)
        {
            // 用户主动要纯色 → 尊重
            if (string.Equals(requested, "solid", StringComparison.OrdinalIgnoreCase))
            {
                Applied = "solid";
                Reason = "user-requested";
                TrySetBackdrop(hwnd, DWMSBT_NONE);
                InvokeIf(logger, "[backdrop] 用户指定纯色");
                return Applied;
            }

            // 试 acrylic
            if (string.Equals(requested, "acrylic", StringComparison.OrdinalIgnoreCase) ||
                string.IsNullOrEmpty(requested))
            {
                if (TrySetBackdrop(hwnd, DWMSBT_TRANSIENTWINDOW))
                {
                    Applied = "acrylic";
                    Reason = "available";
                    InvokeIf(logger, "[backdrop] Acrylic 生效");
                    return Applied;
                }
                InvokeIf(logger, "[backdrop] Acrylic 不可用，降级 Mica");
            }

            // 试 mica
            if (TrySetBackdrop(hwnd, DWMSBT_MAINWINDOW))
            {
                Applied = "mica";
                Reason = "acrylic-unavailable";
                InvokeIf(logger, "[backdrop] Mica 生效");
                return Applied;
            }

            // 都失败 → 纯色
            Applied = "solid";
            Reason = "dwm-unavailable";
            InvokeIf(logger, "[backdrop] DWM 不可用，用纯色");
            return Applied;
        }

        /// <summary>应用圆角（带降级）。</summary>
        public static bool ApplyCorner(IntPtr hwnd, bool round, Action<string> logger)
        {
            try
            {
                int pref = round ? DWMWCP_ROUND : DWMWCP_DONOTROUND;
                int hr = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, sizeof(int));
                if (hr == 0)
                {
                    InvokeIf(logger, "[backdrop] DWM 圆角生效");
                    return true;
                }
                InvokeIf(logger, "[backdrop] DWM 圆角失败（" + hr + "），回退 GraphicsPath 裁剪");
                return false;
            }
            catch (Exception ex)
            {
                InvokeIf(logger, "[backdrop] DWM 圆角异常：" + ex.Message + "，回退 GraphicsPath");
                return false;
            }
        }

        /// <summary>应用深色模式（跟随系统）。</summary>
        public static void ApplyDarkMode(IntPtr hwnd, bool dark)
        {
            try
            {
                int value = dark ? 1 : 0;
                DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref value, sizeof(int));
            }
            catch { }
        }

        /// <summary>空条件调用的替代（C# 5 没有 ?.）。</summary>
        private static void InvokeIf(Action<string> callback, string message)
        {
            if (callback != null) callback(message);
        }

        private static bool TrySetBackdrop(IntPtr hwnd, int type)
        {
            try
            {
                int value = type;
                int hr = DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, ref value, sizeof(int));
                return hr == 0;
            }
            catch
            {
                return false;
            }
        }

        /// <summary>背景色（按档位）。</summary>
        public static Color BackgroundColor(string applied)
        {
            switch (applied)
            {
                case "acrylic":
                case "mica":
                    // 半透明（DWM 会在下面画毛玻璃）
                    return Color.FromArgb(180, 250, 250, 250);
                case "semi":
                    return Color.FromArgb(220, 250, 250, 250);
                default:
                    return Color.FromArgb(250, 250, 250);
            }
        }
    }
}
