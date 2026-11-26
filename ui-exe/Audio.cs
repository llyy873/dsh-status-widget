// @impl v1-full
// @fill 声音播放：wav 走 SoundPlayer+自缩放PCM，mp3/wma 走 WPF MediaPlayer（懒加载）
// @why  Console.Beep 无法控音量（绕过混音器）；SoundPlayer 也不支持音量，所以：
//         wav  -> 自己解析 WAV 头、按 volume 缩放 PCM 振幅（支持 8/16/24bit、32bit float）
//         mp3  -> WPF MediaPlayer（走 Media Foundation，本机唯一能解 mp3 的路径）
//
// ⚠ 音量是**感知曲线**（MapVolumeToAmplitude）：5%=-26dB、50%=-13.7dB、100%=0dB。
//   线性振幅会让滑块上半段太陡（用户反馈"5% 刚好，50% 炸耳朵"）。
// ⚠ WPF 播放必须：① STA 线程 + Dispatcher 消息泵  ② 事件驱动（不能在该线程 Wait）
//   ③ 单例复用 MediaPlayer（每次 new 会泄漏句柄）
// ⚠ 接口不变：PlaySound(slot, config)，Widget.cs 一行不用动。

using System;
using System.IO;
using System.Media;
using System.Runtime.InteropServices;
using System.Threading;

namespace StatusWidget
{
    /// <summary>
    /// 声音播放（三档音量独立：blocked / done / error）。
    ///
    /// 播放策略（按优先级）：
    ///   ① 有导入的音频文件 → 按扩展名分派：
    ///        .wav              → SoundPlayer + 自缩放 PCM（支持音量）
    ///        .mp3/.wma/.m4a    → WPF MediaPlayer（懒加载，支持音量）
    ///   ② 无文件但 volume > 0 → 内存合成 WAV + SoundPlayer（支持音量）
    ///   ③ 都失败 → 退回 Console.Beep（无音量，但不哑）
    ///
    /// ⚠ Console.Beep 只出现在本文件的 PlayBeepFallback 里一处。
    /// ⚠ 播放一律走**后台线程**（SoundPlayer.PlaySync / WPF 等待都是阻塞的；
    ///   若在 UI 线程播会卡住窗口动画）。
    /// ⚠ 静音由 Widget 的电源模式控制（Audio.Silent）：
    ///   video / suspended 会静音；**勿扰（dnd）不静音**（工具提示不是社交通知）。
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

            // ⚠ 感知刻度映射（用户反馈：5% 刚好，50% 炸耳朵）
            //   线性振幅下 5%=-26dB、50%=-6dB，差 20dB（响度差 4 倍），上半段太陡。
            //   改成 dB 插值：锚定 5%=-26dB（保持用户现有听感），100%=0dB，
            //   中间按 dB 均匀分布 → 50% 从 -6dB 降到 -13.7dB（轻一半，不再炸耳朵）。
            double vol = MapVolumeToAmplitude(volume);
            if (vol <= 0.001) return;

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

        // ════════════════════════════════════════════════════════════════
        //  MP3/WMA 播放（WPF MediaPlayer · 懒加载）
        //
        //  ⚠ 为什么用 WPF：本机没有独立 MP3 解码器（MCI rc=266 / WMP 卡 Transitioning
        //    / Media Foundation 转码 FailureReason=Unknown），但 WPF 的 MediaPlayer
        //    走 Media Foundation 的完整管线，实测能解码 mp3 且支持音量。
        //  ⚠ 代价：首次使用会加载 PresentationCore，进程内存 +17MB 且不释放。
        //    所以**懒加载**：只有真的播 mp3/wma 时才初始化，播 wav 完全不碰。
        //  ⚠ 线程要求：MediaPlayer 必须在 STA 线程 + 有 Dispatcher 消息泵，
        //    所以单独起一个常驻 STA 线程跑 Dispatcher。
        // ════════════════════════════════════════════════════════════════

        /// <summary>WPF 播放线程的 Dispatcher（懒创建，全局复用）。</summary>
        private static System.Windows.Threading.Dispatcher _wpfDispatcher = null;
        private static readonly object _wpfLock = new object();

        /// <summary>
        /// 确保 WPF 播放线程已启动，返回其 Dispatcher（失败返回 null）。
        ///
        /// ⚠ 只创建一次；线程是后台线程，进程退出自动结束。
        /// </summary>
        private static System.Windows.Threading.Dispatcher EnsureWpfThread()
        {
            lock (_wpfLock)
            {
                if (_wpfDispatcher != null) return _wpfDispatcher;
                var ready = new ManualResetEventSlim(false);
                var t = new Thread(() =>
                {
                    try
                    {
                        _wpfDispatcher = System.Windows.Threading.Dispatcher.CurrentDispatcher;
                        ready.Set();
                        System.Windows.Threading.Dispatcher.Run();
                    }
                    catch (Exception ex)
                    {
                        Diag("WPF 线程异常: " + ex.Message);
                        ready.Set();
                    }
                });
                t.IsBackground = true;
                t.SetApartmentState(ApartmentState.STA);
                t.Name = "dsh-audio-wpf";
                t.Start();
                ready.Wait(3000);
                return _wpfDispatcher;
            }
        }

        /// <summary>
        /// 优雅关闭 WPF 播放线程（进程退出前调用）。
        ///
        /// ⚠ 线程是 IsBackground=true，不关也能退出；
        ///   但显式关闭能确保 MediaPlayer 的 COM 资源被释放。
        /// </summary>
        public static void Shutdown()
        {
            try
            {
                lock (_wpfLock)
                {
                    if (_wpfTcs != null) { try { _wpfTcs.TrySetResult(false); } catch { } _wpfTcs = null; }
                    if (_wpfPlayer != null)
                    {
                        try { _wpfPlayer.Stop(); } catch { }
                        try { _wpfPlayer.Close(); } catch { }
                        _wpfPlayer = null;
                    }
                    if (_wpfDispatcher != null)
                    {
                        try { _wpfDispatcher.BeginInvokeShutdown(System.Windows.Threading.DispatcherPriority.Background); } catch { }
                        _wpfDispatcher = null;
                    }
                }
            }
            catch { }
        }

        /// <summary>全局 MediaPlayer（复用，避免每次新建 COM 对象）。</summary>
        private static System.Windows.Media.MediaPlayer _wpfPlayer = null;

        /// <summary>当前播放的完成信号（新播放会取消旧的）。</summary>
        private static System.Threading.Tasks.TaskCompletionSource<bool> _wpfTcs = null;
        private static EventHandler _wpfOpenedH = null;
        private static EventHandler _wpfEndedH = null;

        /// <summary>
        /// 用 WPF MediaPlayer 播放 mp3/wma/m4a（支持音量）。
        ///
        /// ⚠ **事件驱动，不阻塞 Dispatcher**：
        ///   MediaEnded/MediaFailed 事件需要 Dispatcher 线程分发，
        ///   如果在该线程上 Wait() 就会死锁 → 必然等满超时（旧实现实测 15217ms）。
        ///   所以这里用 TaskCompletionSource + 事件回调，调用方在线程池等结果。
        ///
        /// ⚠ **单例播放器**：新播放先 Stop 旧的，避免并发排队（旧实现每次 new，
        ///   两个声音同时触发时第二个要等第一个超时）。
        /// </summary>
        private static bool PlayWithWpf(string fullPath, double volume)
        {
            try
            {
                System.Windows.Threading.Dispatcher d = EnsureWpfThread();
                if (d == null) { Diag("WPF 线程启动失败"); return false; }

                var tcs = new System.Threading.Tasks.TaskCompletionSource<bool>();

                d.BeginInvoke(new Action(() =>
                {
                    try
                    {
                        // ⚠ 单例复用：只在首次创建 MediaPlayer（旧实现每次 new → 每次泄漏 ~8 句柄）
                        if (_wpfPlayer == null)
                        {
                            _wpfPlayer = new System.Windows.Media.MediaPlayer();
                        }
                        System.Windows.Media.MediaPlayer player = _wpfPlayer;

                        // 取消上一次等待（新播放打断旧的）
                        if (_wpfTcs != null) { try { _wpfTcs.TrySetResult(false); } catch { } }
                        _wpfTcs = tcs;

                        // 停掉上一次 + 解绑旧事件（防订阅累积）
                        try { player.Stop(); } catch { }
                        try { player.Close(); } catch { }
                        if (_wpfOpenedH != null) { try { player.MediaOpened -= _wpfOpenedH; } catch { } }
                        if (_wpfEndedH != null) { try { player.MediaEnded -= _wpfEndedH; } catch { } }

                        player.Volume = Math.Max(0.0, Math.Min(1.0, volume));

                        bool settled = false;
                        Action<bool> settle = (okFlag) =>
                        {
                            if (settled) return;
                            settled = true;
                            try { tcs.TrySetResult(okFlag); } catch { }
                        };

                        _wpfOpenedH = (s2, e2) =>
                        {
                            try { player.Play(); }
                            catch (Exception ex) { Diag("WPF Play 异常: " + ex.Message); settle(false); }
                        };
                        _wpfEndedH = (s2, e2) => { settle(true); };

                        player.MediaOpened += _wpfOpenedH;
                        player.MediaEnded += _wpfEndedH;

                        // MediaFailed 每次重新挂（不解绑，因为类型不好声明；数量有限）
                        player.MediaFailed += (s2, e2) =>
                        {
                            string m = e2.ErrorException != null ? e2.ErrorException.Message : "?";
                            Diag("WPF MediaFailed: " + m);
                            settle(false);
                        };

                        player.Open(new Uri(fullPath));
                    }
                    catch (Exception ex)
                    {
                        Diag("WPF 播放异常: " + ex.Message);
                        try { tcs.TrySetResult(false); } catch { }
                    }
                }));

                bool done = tcs.Task.Wait(20000);
                if (!done)
                {
                    Diag("WPF 播放超时 20s: " + fullPath);
                    return false;
                }
                return tcs.Task.Result;
            }
            catch (Exception ex)
            {
                Diag("WPF 调用异常: " + ex.Message);
                return false;
            }
        }


        /// <summary>
        /// 播放导入的音频文件（**支持音量**）。
        ///
        /// ⚠ wav → SoundPlayer + 自己缩放 PCM（支持音量）；mp3/wma/m4a → WPF MediaPlayer。
        /// ⚠ 音量是**感知曲线**（MapVolumeToAmplitude），5% = -26dB，50% = -13.7dB。
        ///   读 WAV → 定位 data chunk → 把每个采样乘以 volume → 内存流播放。
        ///   最终听到的音量 = 插件 volume × 系统音量（是相对百分比，不改系统音量）。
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
                    byte[] raw = File.ReadAllBytes(full);
                    byte[] scaled = ScaleWavVolume(raw, volume);
                    if (scaled == null)
                    {
                        // 缩放失败（格式不认识）→ 原样播，至少能出声
                        Diag("wav 音量缩放失败，按原音量播: " + fileName);
                        using (var p0 = new SoundPlayer(full)) { p0.PlaySync(); }
                        return true;
                    }
                    using (var ms = new MemoryStream(scaled))
                    using (var player = new SoundPlayer(ms))
                    {
                        player.PlaySync();
                    }
                    Diag("wav 播放完成（音量 " + Math.Round(volume * 100) + "%）: " + fileName);
                    return true;
                }

                // mp3 / wma / m4a 等 → WPF MediaPlayer（走 Media Foundation，支持音量）
                // ⚠ 懒加载：第一次播这些格式才会加载 WPF（+17MB），播 wav 不碰。
                if (ext == ".mp3" || ext == ".wma" || ext == ".m4a" || ext == ".aac" || ext == ".flac")
                {
                    bool ok = PlayWithWpf(full, volume);
                    Diag((ok ? "wpf 播放完成" : "wpf 播放失败") + "（音量 " + Math.Round(volume * 100) + "%）: " + fileName);
                    return ok;
                }

                Diag("不支持的格式: " + ext + ": " + fileName);
                return false;
            }
            catch (Exception ex)
            {
                Diag("播放异常: " + ex.Message);
                return false;
            }
        }

        /// <summary>
        /// 按比例缩放 WAV 的 PCM 振幅（实现音量控制）。
        ///
        /// 支持：PCM 16bit（最常见）、PCM 8bit、PCM 24bit、PCM 32bit float。
        /// 不支持：压缩格式（ADPCM 等）→ 返回 null 让调用方原样播。
        ///
        /// ⚠ 只改 data chunk 里的采样，不动头部（头部含格式信息，改了会播不出来）。
        /// </summary>
        private static byte[] ScaleWavVolume(byte[] wav, double volume)
        {
            try
            {
                if (wav == null || wav.Length < 44) return null;
                // 校验 RIFF/WAVE
                if (wav[0] != (byte)'R' || wav[1] != (byte)'I' || wav[2] != (byte)'F' || wav[3] != (byte)'F') return null;
                if (wav[8] != (byte)'W' || wav[9] != (byte)'A' || wav[10] != (byte)'V' || wav[11] != (byte)'E') return null;

                // 解析 fmt chunk 拿 bitDepth / format
                int pos = 12;
                int bitDepth = 16;
                int audioFormat = 1;   // 1=PCM, 3=IEEE float
                int dataOffset = -1;
                int dataSize = 0;

                while (pos + 8 <= wav.Length)
                {
                    string chunkId = "" + (char)wav[pos] + (char)wav[pos + 1] + (char)wav[pos + 2] + (char)wav[pos + 3];
                    int chunkSize = wav[pos + 4] | (wav[pos + 5] << 8) | (wav[pos + 6] << 16) | (wav[pos + 7] << 24);
                    if (chunkSize < 0 || pos + 8 + chunkSize > wav.Length) break;

                    if (chunkId == "fmt ")
                    {
                        if (chunkSize >= 16)
                        {
                            audioFormat = wav[pos + 8] | (wav[pos + 9] << 8);
                            bitDepth = wav[pos + 22] | (wav[pos + 23] << 8);
                        }
                    }
                    else if (chunkId == "data")
                    {
                        dataOffset = pos + 8;
                        dataSize = chunkSize;
                        break;
                    }
                    pos += 8 + chunkSize + (chunkSize % 2);   // chunk 按 2 字节对齐
                }

                if (dataOffset < 0 || dataSize <= 0) return null;
                // 只处理未压缩 PCM / float
                if (audioFormat != 1 && audioFormat != 3) return null;

                double v = Math.Max(0.0, Math.Min(1.0, volume));
                if (v >= 0.999) return wav;   // 100% 不用处理

                byte[] result = (byte[])wav.Clone();
                int end = Math.Min(wav.Length, dataOffset + dataSize);

                if (bitDepth == 16)
                {
                    for (int i = dataOffset; i + 1 < end; i += 2)
                    {
                        short s = (short)(wav[i] | (wav[i + 1] << 8));
                        int ns = (int)Math.Round(s * v);
                        if (ns > 32767) ns = 32767;
                        if (ns < -32768) ns = -32768;
                        result[i] = (byte)(ns & 0xFF);
                        result[i + 1] = (byte)((ns >> 8) & 0xFF);
                    }
                }
                else if (bitDepth == 8)
                {
                    // 8bit PCM 是无符号（0..255，中心 128）
                    for (int i = dataOffset; i < end; i++)
                    {
                        int s = wav[i] - 128;
                        int ns = (int)Math.Round(s * v) + 128;
                        if (ns > 255) ns = 255;
                        if (ns < 0) ns = 0;
                        result[i] = (byte)ns;
                    }
                }
                else if (bitDepth == 24)
                {
                    for (int i = dataOffset; i + 2 < end; i += 3)
                    {
                        int s = wav[i] | (wav[i + 1] << 8) | (wav[i + 2] << 16);
                        if ((s & 0x800000) != 0) s |= unchecked((int)0xFF000000);   // 符号扩展
                        int ns = (int)Math.Round(s * v);
                        result[i] = (byte)(ns & 0xFF);
                        result[i + 1] = (byte)((ns >> 8) & 0xFF);
                        result[i + 2] = (byte)((ns >> 16) & 0xFF);
                    }
                }
                else if (bitDepth == 32 && audioFormat == 3)
                {
                    for (int i = dataOffset; i + 3 < end; i += 4)
                    {
                        float f = BitConverter.ToSingle(wav, i);
                        float nf = f * (float)v;
                        byte[] nb = BitConverter.GetBytes(nf);
                        result[i] = nb[0]; result[i + 1] = nb[1]; result[i + 2] = nb[2]; result[i + 3] = nb[3];
                    }
                }
                else
                {
                    return null;   // 不认识的位深 → 原样播
                }

                return result;
            }
            catch
            {
                return null;
            }
        }

        // ════════════════════════════════════════════════════════════════
        //  音量刻度映射
        //
        //  ⚠ 为什么需要映射：滑块百分比 ≠ 听感百分比。
        //   人耳对响度的感知是**对数**的（dB），不是线性的。
        //   线性振幅下：5% = -26dB，50% = -6dB —— 差 20dB，响度差 4 倍，
        //   所以用户觉得「5% 刚好，50% 炸耳朵」（上半段太陡）。
        //
        //  曲线（dB 插值）：
        //    滑块   5% →  -26.0 dB（振幅 5.0%）   ← 锚点，保持用户现有听感
        //    滑块  10% →  -24.6 dB（振幅 5.9%）
        //    滑块  25% →  -20.5 dB（振幅 9.4%）
        //    滑块  50% →  -13.7 dB（振幅 20.7%）  ← 原来 -6dB，现在轻一半
        //    滑块  75% →   -6.8 dB（振幅 45.5%）
        //    滑块 100% →    0.0 dB（振幅 100%）
        // ════════════════════════════════════════════════════════════════

        /// <summary>锚点：滑块这个百分比时，振幅等于多少（保持用户现有听感）。</summary>
        private const double VolumeAnchorSlider = 0.05;

        /// <summary>锚点对应的振幅（0.05 = -26dB）。</summary>
        private const double VolumeAnchorAmp = 0.05;

        /// <summary>
        /// 把滑块百分比映射成实际振幅（感知曲线）。
        ///
        /// ⚠ 公式：
        ///   s ≤ 锚点(0.05)  → 线性到锚点振幅（保证 0% 附近可静音）
        ///   s > 锚点        → 从锚点 dB 到 0dB 做**线性 dB 插值**
        ///
        /// 这样 5% 的听感完全不变（用户已验证刚好），但上半段被压平，
        /// 50% 不再是 -6dB 而是 -13.7dB，不会炸耳朵。
        /// </summary>
        private static double MapVolumeToAmplitude(double slider)
        {
            double s = Math.Max(0.0, Math.Min(1.0, slider));
            if (s <= 0.0) return 0.0;

            // 锚点以下：线性（让 0~5% 平滑过渡到静音）
            if (s <= VolumeAnchorSlider)
            {
                return VolumeAnchorAmp * (s / VolumeAnchorSlider);
            }

            // 锚点以上：dB 线性插值（-26dB → 0dB）
            double anchorDb = 20.0 * Math.Log10(VolumeAnchorAmp);   // -26.02 dB
            double t = (s - VolumeAnchorSlider) / (1.0 - VolumeAnchorSlider);   // 0..1
            double db = anchorDb * (1.0 - t);                       // -26dB → 0dB
            double amp = Math.Pow(10.0, db / 20.0);
            return Math.Max(0.0, Math.Min(1.0, amp));
        }

        // ── 备选曲线（方案2：标准 dB 曲线，0..100% 均匀分布听觉范围）──
        // ⚠ 未启用。若将来想改成「滑块全程均匀」，把 MapVolumeToAmplitude 的
        //   函数体换成 MapVolumeToAmplitude_StandardDb 的实现即可。
        //   注意：这会让 5% 从 -26dB 变成 -38dB（更轻），用户需重新适应刻度。
        //
        // private static double MapVolumeToAmplitude_StandardDb(double slider)
        // {
        //     double s = Math.Max(0.0, Math.Min(1.0, slider));
        //     if (s <= 0.0) return 0.0;
        //     double db = -40.0 + 40.0 * s;          // -40dB → 0dB
        //     return Math.Max(0.0, Math.Min(1.0, Math.Pow(10.0, db / 20.0)));
        // }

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
