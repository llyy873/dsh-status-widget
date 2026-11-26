// @impl v1-full
// @fill 三档音量用「内存 WAV + SoundPlayer」实现（振幅 = volume），失败退 Beep
// @why  Console.Beep 无法控音量（它绕过音频混音器）。
//       要真实音量又不引入外部文件，只能自己生成 PCM WAV 到内存流。
//       接口不变：PlaySound(slot, config)，调用方（Widget.cs）一行不用动。

using System;
using System.IO;
using System.Media;
using System.Runtime.InteropServices;
using System.Threading;

namespace StatusWidget
{
    /// <summary>
    /// 声音播放。
    ///
    /// 播放策略（按优先级）：
///   ① 有导入的音频文件 → 播文件（**只支持 wav**，用 SoundPlayer）
    ///   ② 无文件但 volume &gt; 0 → 内存生成 WAV + SoundPlayer（支持音量）
    ///   ③ WAV 失败 → 退回 Console.Beep（无音量，但不哑）
    ///
    /// ⚠ Console.Beep 只出现在本文件的 PlayBeepFallback 里一处。
    /// ⚠ 播放放后台线程（SoundPlayer.PlaySync / Beep 都是同步阻塞）。
    /// </summary>
    public static class Audio
    {
        /// <summary>是否静音（由 powermode 决定）。</summary>
        public static bool Silent = false;

        /// <summary>
        /// 音量缩放（由 powermode 决定；game 模式降到 0.35，其它 1.0）。
        ///
        /// ⚠ 乘在各档音量上，不改变用户配置。
        /// </summary>
        public static double VolumeScale = 1.0;

        /// <summary>声音文件所在目录（由 Widget 在启动时设）</summary>
        public static string SoundsDir = null;


        /// <summary>采样率（Hz）</summary>
        private const int SampleRate = 44100;


        /// <summary>
        /// 播放某个槽位的声音。
        ///
        /// ⚠ 三档音量独立（blocked / done / error 各有 volume）。
        /// </summary>
        /// <param name="slot">blocked / approval / question / done / error</param>
        /// <param name="a">外观配置（含 beep 序列 + 三档音量 + 音频文件名）</param>
        public static void PlaySound(string slot, Appearance a)
        {
            if (a == null || !a.SoundEnabled) return;
            if (Silent) return;

            int[] beep = null;
            double volume = 0.6;
            string audioFile = null;

            switch (slot)
            {
                case "blocked":
                case "approval":
                case "question":
                    beep = a.BeepBlocked;
                    volume = a.VolumeBlocked;
                    audioFile = a.AudioBlocked;
                    break;
                case "done":
                    beep = a.BeepDone;
                    volume = a.VolumeDone;
                    audioFile = a.AudioDone;
                    break;
                case "error":
                    beep = a.BeepError;
                    volume = a.VolumeError;
                    audioFile = a.AudioError;
                    break;
                default:
                    return;
            }

            // 音量 0（或极小）→ 静音
            if (volume <= 0.02) return;

            // game 等模式降音量（不改变用户配置）
            double scale = Math.Max(0, Math.Min(1, VolumeScale));
            if (scale <= 0.02) return;
            volume *= scale;

            double vol = Math.Max(0.02, Math.Min(1.0, volume));
            int[] copy = beep == null ? null : (int[])beep.Clone();
            string file = audioFile;

            // ⚠ 一律走**后台线程**：SoundPlayer.PlaySync 会阻塞调用线程，
            //   若在 UI 线程播会卡住窗口 0.5s+（动画卡顿）。
            var thread = new Thread(() =>
            {
                try
                {
                    if (!string.IsNullOrEmpty(file) && PlayAudioFile(file, vol)) return;
                    if (copy != null && copy.Length >= 2) PlaySequence(copy, vol);
                }
                catch { }
            });
            try { thread.SetApartmentState(System.Threading.ApartmentState.STA); } catch { }
            thread.IsBackground = true;
            thread.Start();
        }

        /// <summary>
        /// 播放导入的音频文件。
        ///
/// ⚠ **只支持 wav**（本机无 mp3/wma 解码器，实测 MCI/WMP/MF 全失败）。
        /// ⚠ 文件不存在返回 false（退回默认提示音）。
        /// </summary>
        /// <summary>
        /// 播放导入的音频文件。
        ///
        /// ⚠ **只支持 WAV**：实测本机没有 MP3 解码器——
        ///   · MCI: open type mpegvideo → rc=266 (MCIERR_INVALID_DEVICE_NAME)
        ///   · WMP COM: playState 卡在 9 (Transitioning)，声音不出
        ///   · Media Foundation 转码: PrepareFileTranscodeAsync → FailureReason=Unknown
        ///   而 WAV 用 SoundPlayer 播放**完全可靠**（实测通过）。
        ///   所以 mp3/wma 直接返回 false，由调用方退回默认提示音。
        /// </summary>
        private static bool PlayAudioFile(string fileName, double volume)
        {
            try
            {
                string dir = string.IsNullOrEmpty(SoundsDir) ? "." : SoundsDir;
                string full = Path.Combine(dir, fileName);
                if (!File.Exists(full)) { Diag("文件不存在: " + full); return false; }

                string ext = Path.GetExtension(full).ToLowerInvariant();

                if (ext == ".wav")
                {
                    // SoundPlayer 不支持音量，按原音量播（可靠）
                    using (var player = new SoundPlayer(full))
                    {
                        player.PlaySync();
                    }
                    Diag("wav 播放完成: " + fileName);
                    return true;
                }

                // mp3 / wma：本机无解码器，明确失败（调用方退回 beep）
                Diag("跳过 " + ext + "（本机无该格式解码器，只支持 wav）: " + fileName);
                return false;
            }
            catch (Exception ex)
            {
                Diag("播放异常: " + ex.Message);
                return false;
            }
        }

        /// <summary>诊断日志（写 dataDir\audio-diag.log，排查音频问题）。</summary>
        private static void Diag(string msg)
        {
            try
            {
                string dir = string.IsNullOrEmpty(SoundsDir) ? "." : System.IO.Path.GetDirectoryName(SoundsDir);
                System.IO.File.AppendAllText(System.IO.Path.Combine(dir ?? ".", "audio-diag.log"),
                    DateTime.Now.ToString("HH:mm:ss.fff") + " " + msg + "\r\n");
            }
            catch { }
        }

        /// <summary>
        /// 播放 [频率, 时长, 频率, 时长...] 序列（内存合成 WAV，支持音量）。
        ///
        /// ⚠ 这是「没有导入音频文件」时的默认提示音路径，不需要消息泵。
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

        /// <summary>写 ASCII 字符（WAV 头用，4 字节定长）。</summary>
        private static void WriteAscii(byte[] buf, ref int p, string s)
        {
            for (int i = 0; i < s.Length; i++) buf[p++] = (byte)s[i];
        }

        /// <summary>写 32 位整数（小端，WAV 头用）。</summary>
        private static void WriteInt32(byte[] buf, ref int p, int v)
        {
            buf[p++] = (byte)(v & 0xFF);
            buf[p++] = (byte)((v >> 8) & 0xFF);
            buf[p++] = (byte)((v >> 16) & 0xFF);
            buf[p++] = (byte)((v >> 24) & 0xFF);
        }

        /// <summary>写 16 位整数（小端，WAV 头用）。</summary>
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
