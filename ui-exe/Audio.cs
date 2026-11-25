// @impl v1-full
// @fill 三档音量用「内存 WAV + SoundPlayer」实现（振幅 = volume），失败退 Beep
// @why  Console.Beep 无法控音量（它绕过音频混音器）。
//       要真实音量又不引入外部文件，只能自己生成 PCM WAV 到内存流。
//       接口不变：PlaySound(slot, config)，调用方（Widget.cs）一行不用动。

using System;
using System.IO;
using System.Media;
using System.Threading;

namespace StatusWidget
{
    /// <summary>
    /// 声音播放。
    ///
    /// 播放策略（按优先级）：
    ///   ① 有音频文件（config.Audio != null）→ 播文件（等 audio.js 实现后启用）
    ///   ② 无文件但 volume &gt; 0 → **内存生成 WAV** + SoundPlayer（支持音量）
    ///   ③ WAV 失败 → 退回 Console.Beep（无音量，但不哑）
    ///
    /// ⚠ Console.Beep 只出现在本文件的 PlayBeepFallback 里一处。
    /// ⚠ 播放放后台线程（SoundPlayer.PlaySync / Beep 都是同步阻塞）。
    /// </summary>
    public static class Audio
    {
        /// <summary>是否静音（由 powermode 决定）。</summary>
        public static bool Silent = false;

        /// <summary>采样率（Hz）</summary>
        private const int SampleRate = 44100;

        /// <summary>
        /// 播放某个槽位的声音。
        ///
        /// ⚠ 三档音量独立（blocked / done / error 各有 volume）。
        /// </summary>
        /// <param name="slot">blocked / approval / question / done / error</param>
        /// <param name="a">外观配置（含 beep 序列 + 三档音量）</param>
        public static void PlaySound(string slot, Appearance a)
        {
            if (a == null || !a.SoundEnabled) return;
            if (Silent) return;

            int[] beep = null;
            double volume = 0.6;

            switch (slot)
            {
                case "blocked":
                case "approval":
                case "question":
                    beep = a.BeepBlocked;
                    volume = a.VolumeBlocked;
                    break;
                case "done":
                    beep = a.BeepDone;
                    volume = a.VolumeDone;
                    break;
                case "error":
                    beep = a.BeepError;
                    volume = a.VolumeError;
                    break;
                default:
                    return;
            }

            if (beep == null || beep.Length < 2) return;

            // 音量 0（或极小）→ 静音
            if (volume <= 0.02) return;

            int[] copy = (int[])beep.Clone();
            double vol = Math.Max(0.02, Math.Min(1.0, volume));

            // 放后台线程（SoundPlayer.PlaySync 同步阻塞）
            var thread = new Thread(() => PlaySequence(copy, vol));
            thread.IsBackground = true;
            thread.Start();
        }

        /// <summary>
        /// 按 [频率, 时长, 频率, 时长, ...] 播放，带音量。
        ///
        /// ⚠ 优先内存 WAV（有音量）；失败退 Beep（无音量）。
        /// </summary>
        private static void PlaySequence(int[] pairs, double volume)
        {
            try
            {
                byte[] wav = BuildWav(pairs, volume);
                if (wav != null)
                {
                    using (var ms = new MemoryStream(wav))
                    using (var player = new SoundPlayer(ms))
                    {
                        player.PlaySync();
                    }
                    return;
                }
            }
            catch
            {
                // WAV 路径失败 → 退 Beep
            }

            PlayBeepFallback(pairs);
        }

        /// <summary>
        /// 把 [频率, 时长, ...] 序列生成为一段 16-bit PCM mono WAV。
        ///
        /// @returns WAV 字节；序列非法返回 null
        /// </summary>
        private static byte[] BuildWav(int[] pairs, double volume)
        {
            if (pairs == null || pairs.Length < 2) return null;

            // ① 算总时长
            int totalMs = 0;
            for (int i = 0; i + 1 < pairs.Length; i += 2)
            {
                if (pairs[i] > 0 && pairs[i + 1] > 0) totalMs += pairs[i + 1];
            }
            if (totalMs <= 0) return null;
            if (totalMs > 5000) totalMs = 5000;   // 防御：最长 5 秒

            int samplesPerMs = SampleRate / 1000;
            int totalSamples = totalMs * samplesPerMs;

            // ② 生成 PCM
            var pcm = new byte[totalSamples * 2];
            int sampleIndex = 0;
            double amp = Math.Max(0.0, Math.Min(1.0, volume)) * 0.9;   // 留 10% 余量防削波

            for (int i = 0; i + 1 < pairs.Length; i += 2)
            {
                int freq = pairs[i];
                int ms = pairs[i + 1];
                if (freq <= 0 || ms <= 0) continue;

                int count = ms * samplesPerMs;
                double step = 2.0 * Math.PI * freq / SampleRate;
                double phase = 0.0;

                // 淡入淡出 8ms，避免爆音
                int fadeSamples = Math.Min(count / 4, 8 * samplesPerMs);

                for (int n = 0; n < count; n++)
                {
                    if (sampleIndex >= totalSamples) break;

                    double envelope = 1.0;
                    if (fadeSamples > 0)
                    {
                        if (n < fadeSamples) envelope = (double)n / fadeSamples;
                        else if (n > count - fadeSamples) envelope = (double)(count - n) / fadeSamples;
                    }

                    double v = Math.Sin(phase) * amp * envelope;
                    phase += step;
                    if (phase > 2.0 * Math.PI) phase -= 2.0 * Math.PI;

                    short s = (short)(v * 32767);
                    pcm[sampleIndex * 2] = (byte)(s & 0xFF);
                    pcm[sampleIndex * 2 + 1] = (byte)((s >> 8) & 0xFF);
                    sampleIndex++;
                }
            }

            // ③ 加 44 字节 WAV 头
            int dataSize = sampleIndex * 2;
            var wav = new byte[44 + dataSize];
            int p = 0;

            WriteAscii(wav, ref p, "RIFF");
            WriteInt32(wav, ref p, 36 + dataSize);
            WriteAscii(wav, ref p, "WAVE");
            WriteAscii(wav, ref p, "fmt ");
            WriteInt32(wav, ref p, 16);
            WriteInt16(wav, ref p, 1);                    // PCM
            WriteInt16(wav, ref p, 1);                    // mono
            WriteInt32(wav, ref p, SampleRate);
            WriteInt32(wav, ref p, SampleRate * 2);       // byte rate
            WriteInt16(wav, ref p, 2);                    // block align
            WriteInt16(wav, ref p, 16);                   // bits
            WriteAscii(wav, ref p, "data");
            WriteInt32(wav, ref p, dataSize);

            Buffer.BlockCopy(pcm, 0, wav, 44, dataSize);
            return wav;
        }

        private static void WriteAscii(byte[] buf, ref int p, string s)
        {
            for (int i = 0; i < s.Length; i++) buf[p++] = (byte)s[i];
        }

        private static void WriteInt32(byte[] buf, ref int p, int v)
        {
            buf[p++] = (byte)(v & 0xFF);
            buf[p++] = (byte)((v >> 8) & 0xFF);
            buf[p++] = (byte)((v >> 16) & 0xFF);
            buf[p++] = (byte)((v >> 24) & 0xFF);
        }

        private static void WriteInt16(byte[] buf, ref int p, int v)
        {
            buf[p++] = (byte)(v & 0xFF);
            buf[p++] = (byte)((v >> 8) & 0xFF);
        }

        /// <summary>
        /// 兜底：按 [频率, 时长, ...] 用 Console.Beep 播放（**无音量**）。
        ///
        /// ⚠ 这是唯一出现 Console.Beep 的地方。
        /// </summary>
        private static void PlayBeepFallback(int[] pairs)
        {
            try
            {
                for (int i = 0; i + 1 < pairs.Length; i += 2)
                {
                    int freq = pairs[i];
                    int ms = pairs[i + 1];
                    if (freq <= 0 || ms <= 0) continue;
                    Console.Beep(freq, ms);
                }
            }
            catch
            {
                // 无音频设备 → 静默忽略，不崩
            }
        }
    }
}