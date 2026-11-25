// @impl v1-stub
// @fill 换 MediaPlayer 播音频文件（支持音量）；现在用 Beep
// @why  v1 用 [console]::Beep（简单、无依赖）。但接口已抽象成 PlaySound(slot, config)，
//       将来换 MediaPlayer 只改这个类，调用方（Widget.cs）一行不用动。

using System;
using System.Threading;

namespace StatusWidget
{
    /// <summary>
    /// 声音播放。
    ///
    /// v1 状态：用 `Console.Beep`（音高 + 时长）。
    ///
    /// ⚠ 预留 2（框架级）：接口已抽象。
    ///   - v1: 按 config.BeepPairs 播放（音高, 时长, 音高, 时长...）
    ///   - 将来: if (config.Audio != null) 用 MediaPlayer 播文件，否则 Beep
    ///   - **Console.Beep 只出现在本文件的 PlayBeep 里一处**（验收 54）
    ///
    /// ⚠ Beep 是**同步阻塞**的（两声约 370ms），所以放后台线程。
    /// </summary>
    public static class Audio
    {
        /// <summary>是否静音（由 powermode 决定）。</summary>
        public static bool Silent = false;

        /// <summary>
        /// 播放某个槽位的声音。
        ///
        /// @fill 加 MediaPlayer 分支（支持音量），现在只有 Beep
        /// </summary>
        /// <param name="slot">blocked / done / error</param>
        /// <param name="a">外观配置（含 beep 序列）</param>
        public static void PlaySound(string slot, Appearance a)
        {
            if (a == null || !a.SoundEnabled) return;
            if (Silent) return;

            int[] beep = null;
            switch (slot)
            {
                case "blocked":
                case "approval":
                case "question":
                    beep = a.BeepBlocked;
                    break;
                case "done":
                    beep = a.BeepDone;
                    break;
                case "error":
                    beep = a.BeepError;
                    break;
                default:
                    return;
            }

            if (beep == null || beep.Length < 2) return;

            int[] copy = (int[])beep.Clone();

            // 放后台线程（Beep 是同步阻塞）
            var thread = new Thread(() => PlayBeepSequence(copy));
            thread.IsBackground = true;
            thread.Start();
        }

        /// <summary>
        /// 按 [频率, 时长, 频率, 时长, ...] 播放。
        ///
        /// ⚠ 这是唯一出现 Console.Beep 的地方（验收 54）。
        /// </summary>
        private static void PlayBeepSequence(int[] pairs)
        {
            try
            {
                for (int i = 0; i + 1 < pairs.Length; i += 2)
                {
                    int freq = pairs[i];
                    int ms = pairs[i + 1];
                    if (freq <= 0 || ms <= 0) continue;
                    Console.Beep(freq, ms);   // ← 唯一出现处
                }
            }
            catch
            {
                // Beep 失败（无音频设备）静默忽略，不崩
            }
        }
    }
}
