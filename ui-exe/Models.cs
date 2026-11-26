// @impl v1-full
// @fill 数据模型 + snapshot.json 解析（host 写、exe 读的契约层）
// @why  v1 核心：界面读 snapshot.json 的模型层
//
// ⚠ snapshot 结构变更时必须同步改 ReadSnapshot()，并更新 tests/core.schema.test.mjs

using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Web.Script.Serialization;

namespace StatusWidget
{
    /// <summary>单个会话的快照视图。</summary>
    public sealed class SessionView
    {
        public string Id;
        public string Title;
        public string WorkspaceName;
        public string State;
        public long? StartedAt;
        public long? LastTurnMs;
        public bool Truncated;
        public string BlockedKind;
        public long? BlockedSince;
        /// <summary>是否收藏（DSH 左侧栏星标，同步自 workspaceRegistry.pinSession）。</summary>
        public bool Pinned;

        public bool IsBlocked { get { return State == "blocked"; } }
        public bool IsRunning { get { return State == "running"; } }
        public bool IsDone { get { return State == "done"; } }
    }

    /// <summary>收起态的一个状态段（并行显示，不合并）。</summary>
    public sealed class StatusSegment
    {
        /// <summary>状态键：blocked / running / done / idle</summary>
        public string Key = "idle";

        /// <summary>标签文本，如「进行中 1」「完成 3」</summary>
        public string Label = "";

        /// <summary>计时文本（如 "21:15"），null 表示不显示</summary>
        public string Timer = null;

        /// <summary>颜色键（决定圆点颜色）</summary>
        public string ColorKey = "idle";

        /// <summary>该状态的数量（多状态并存时收起态只显示数字，如「2」）。</summary>
        public int Count = 0;
    }

    /// <summary>收起态文案（宿主算好的，界面直接显示）。</summary>
    public sealed class CollapsedText
    {
        public string Text = "空闲";
        public string ColorKey = "idle";
        public long? TimerMs;

        /// <summary>
        /// 多状态段（**并行显示**）。
        ///
        /// ⚠ 用户要求：每个状态独立成块并排显示，不用 `·` 串成一串。
        ///   例：`● 需处理 2   ● 进行中 1 21:15   ● 完成 3`
        ///
        /// ⚠ 为空时（旧快照）退回用 Text 单段显示。
        /// </summary>
        public List<StatusSegment> Segments = new List<StatusSegment>();
    }

    /// <summary>一份完整快照。</summary>
    public sealed class Snapshot
    {
        public int V = 2;
        public long At;
        public int Running;
        public int Blocked;
        public int Done;
        public int Idle;
        public int Total;
        public List<SessionView> Sessions = new List<SessionView>();
        public CollapsedText Collapsed = new CollapsedText();

        /// <summary>空快照（读不到文件时用）。</summary>
        public static Snapshot Empty()
        {
            return new Snapshot();
        }
    }

    /// <summary>外观设置（settings.json 的相关部分）。</summary>
    public sealed class Appearance
    {
        public int CollapsedHeight = 32;
        public int CollapsedMinWidth = 120;
        public int CollapsedMaxWidth = 260;
        public int ExpandedWidth = 320;
        public int ExpandedMaxRows = 5;
        /// <summary>展开/收起尺寸动画时长（毫秒，0=瞬间）</summary>
        public int ExpandAnimMs = 200;
        public int FontSize = 15;
        public int CornerRadius = 16;
        public int DotSize = 6;
        public string Backdrop = "acrylic";
        public string FontFamily = "Segoe UI";
        public bool FlashEnabled = true;
        public int FlashTimes = 10;
        public int FlashOnMs = 500;
        public int FlashOffMs = 500;
        /// <summary>闪烁缩放（⚠ 已废弃：改用连续正弦脉冲，此字段保留仅为兼容旧配置）。</summary>
        public double FlashScale = 1.04;
        public bool SoundEnabled = true;
        public int PollMs = 500;
        public long StaleMs = 15000;
        public long DoneLingerMs = 300000;

        // 颜色（浅色主题）
        public string ColorBlocked = "#E8A33D";
        public string ColorRunning = "#2EA043";
        public string ColorDone = "#D93F36";
        public string ColorIdle = "#B8B8B8";

        // 颜色（深色主题，系统深色模式时用）
        public string ColorBlockedDark = "#F0B44A";
        public string ColorRunningDark = "#3FB950";
        public string ColorDoneDark = "#F0655B";
        public string ColorIdleDark = "#6E6E6E";

        // 声音 beep 序列
        public int[] BeepBlocked = new int[] { 880, 120 };
        public int[] BeepDone = new int[] { 988, 100, 1319, 120 };
        public int[] BeepError = new int[] { 392, 110, 330, 130 };

        /// <summary>三档音量（0~1，独立；0 = 该档静音）</summary>
        public double VolumeBlocked = 0.6;
        public double VolumeDone = 0.6;
        public double VolumeError = 0.6;

        /// <summary>
        /// 三档音频文件名（如 "done.mp3"；null = 用默认提示音）。
        ///
        /// ⚠ 文件放在 {dataDir}\sounds\{slot}.{ext}
        /// </summary>
        public string AudioBlocked = null;
        public string AudioDone = null;
        public string AudioError = null;

        // ── 贴边隐藏（settings.edge）──
        public bool EdgeEnabled = true;
        public int EdgeThreshold = 12;
        public int EdgePeekPx = 6;
        public int EdgeHideDelayMs = 600;
        public int EdgeAnimMs = 180;
        public bool EdgePopOutOnEvent = true;
        public int EdgePopOutCooldownMs = 5000;

        // ── 内存看门狗（settings.memory，设置页不显示）──
        public double MemBaselinePrivateMB = 30;
        public int MemBaselineHandles = 400;
        public int MemBaselineGdi = 60;
        public double MemMultiplier = 1.8;
        public int MemCheckMs = 60000;
        public int MemWarmupMs = 120000;

        // ── 全屏场景（settings.fullscreen，设置页不显示）──
        public bool FullscreenEnabled = true;
        public int FullscreenDebounceMs = 2000;
        public int FullscreenCheckMs = 2000;
        public double GameVolumeScale = 0.35;

        public string ColorFor(string colorKey)
        {
            switch (colorKey)
            {
                case "blocked": return ColorBlocked;
                case "running": return ColorRunning;
                case "done": return ColorDone;
                default: return ColorIdle;
            }
        }
    }

    /// <summary>JSON 读取器（容错：任何失败都返回默认值，不抛异常）。</summary>
    public static class JsonReader
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        static JsonReader()
        {
            // 大文件保护（默认 2MB 够用）
            Serializer.MaxJsonLength = 4 * 1024 * 1024;
        }

        /// <summary>读快照。失败返回 null（调用方沿用上次）。</summary>
        public static Snapshot ReadSnapshot(string path)
        {
            try
            {
                if (!File.Exists(path)) return null;
                string json = File.ReadAllText(path);
                var root = Serializer.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null) return null;

                var snap = new Snapshot();
                snap.V = GetInt(root, "v", 2);
                snap.At = GetLong(root, "at", 0);
                snap.Total = GetInt(root, "total", 0);

                Dictionary<string, object> summary = GetDict(root, "summary");
                if (summary != null)
                {
                    snap.Running = GetInt(summary, "running", 0);
                    snap.Blocked = GetInt(summary, "blocked", 0);
                    snap.Done = GetInt(summary, "done", 0);
                    snap.Idle = GetInt(summary, "idle", 0);
                }

                Dictionary<string, object> collapsed = GetDict(root, "collapsed");
                if (collapsed != null)
                {
                    snap.Collapsed.Text = GetString(collapsed, "text", "空闲");
                    snap.Collapsed.ColorKey = GetString(collapsed, "colorKey", "idle");
                    snap.Collapsed.TimerMs = GetNullableLong(collapsed, "timerMs");

                    // 多状态段（并行显示）
                    object segsRaw;
                    if (collapsed.TryGetValue("segments", out segsRaw))
                    {
                        var segList = segsRaw as IEnumerable;
                        if (segList != null)
                        {
                            foreach (object item in segList)
                            {
                                var sd = item as Dictionary<string, object>;
                                if (sd == null) continue;
                                var seg = new StatusSegment();
                                seg.Key = GetString(sd, "key", "idle");
                                seg.Label = GetString(sd, "label", "");
                                seg.Timer = GetString(sd, "timer", null);
                                seg.ColorKey = GetString(sd, "colorKey", seg.Key);
                                seg.Count = GetInt(sd, "count", 0);
                                if (seg.Count <= 0) seg.Count = ExtractTrailingNumber(seg.Label);
                                if (seg.Label != "") snap.Collapsed.Segments.Add(seg);
                            }
                        }
                    }
                }

                object sessionsRaw;
                if (root.TryGetValue("sessions", out sessionsRaw))
                {
                    var list = sessionsRaw as IEnumerable;
                    if (list != null)
                    {
                        foreach (object item in list)
                        {
                            var d = item as Dictionary<string, object>;
                            if (d == null) continue;
                            var view = new SessionView();
                            view.Id = GetString(d, "id", "");
                            if (view.Id == "") continue;
                            view.Title = GetString(d, "title", "");
                            view.State = GetString(d, "state", "idle");
                            view.StartedAt = GetNullableLong(d, "startedAt");
                            view.LastTurnMs = GetNullableLong(d, "lastTurnMs");
                            view.Truncated = GetBool(d, "truncated", false);
                            view.Pinned = GetBool(d, "pinned", false);

                            Dictionary<string, object> ws = GetDict(d, "workspace");
                            if (ws != null) view.WorkspaceName = GetString(ws, "name", null);

                            Dictionary<string, object> blocked = GetDict(d, "blocked");
                            if (blocked != null)
                            {
                                view.BlockedKind = GetString(blocked, "kind", "approval");
                                view.BlockedSince = GetNullableLong(blocked, "since");
                            }

                            snap.Sessions.Add(view);
                        }
                    }
                }

                return snap;
            }
            catch
            {
                return null;
            }
        }

        /// <summary>读设置。失败返回默认值。</summary>
        public static Appearance ReadAppearance(string path)
        {
            var a = new Appearance();
            try
            {
                if (!File.Exists(path)) return a;
                string json = File.ReadAllText(path);
                var root = Serializer.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null) return a;

                a.PollMs = GetInt(root, "pollMs", a.PollMs);
                a.StaleMs = GetLong(root, "staleMs", a.StaleMs);
                a.DoneLingerMs = GetLong(root, "doneLingerMs", a.DoneLingerMs);
                a.FontSize = GetInt(root, "fontSize", a.FontSize);

                Dictionary<string, object> collapsed = GetDict(root, "collapsed");
                if (collapsed != null)
                {
                    a.CollapsedHeight = GetInt(collapsed, "height", a.CollapsedHeight);
                    a.CollapsedMinWidth = GetInt(collapsed, "minWidth", a.CollapsedMinWidth);
                    a.CollapsedMaxWidth = GetInt(collapsed, "maxWidth", a.CollapsedMaxWidth);
                }

                Dictionary<string, object> expanded = GetDict(root, "expanded");
                if (expanded != null)
                {
                    a.ExpandedWidth = GetInt(expanded, "width", a.ExpandedWidth);
                    a.ExpandedMaxRows = GetInt(expanded, "maxRows", a.ExpandedMaxRows);
                    a.ExpandAnimMs = GetInt(expanded, "animMs", a.ExpandAnimMs);
                }

                Dictionary<string, object> appearance = GetDict(root, "appearance");
                if (appearance != null)
                {
                    a.CornerRadius = GetInt(appearance, "cornerRadius", a.CornerRadius);
                    a.DotSize = GetInt(appearance, "dotSize", a.DotSize);
                    a.Backdrop = GetString(appearance, "backdrop", a.Backdrop);
                    a.FontFamily = GetString(appearance, "fontFamily", a.FontFamily);
                }

                Dictionary<string, object> flash = GetDict(root, "flash");
                if (flash != null)
                {
                    a.FlashEnabled = GetBool(flash, "enabled", a.FlashEnabled);
                    a.FlashTimes = GetInt(flash, "times", a.FlashTimes);
                    a.FlashOnMs = GetInt(flash, "onMs", a.FlashOnMs);
                    a.FlashOffMs = GetInt(flash, "offMs", a.FlashOffMs);
                    a.FlashScale = GetDouble(flash, "scale", a.FlashScale);
                }

                Dictionary<string, object> sound = GetDict(root, "sound");
                if (sound != null)
                {
                    a.SoundEnabled = GetBool(sound, "enabled", a.SoundEnabled);
                    a.BeepBlocked = GetBeep(sound, "blocked", a.BeepBlocked);
                    a.BeepDone = GetBeep(sound, "done", a.BeepDone);
                    a.BeepError = GetBeep(sound, "error", a.BeepError);
                    // 三档音量独立
                    a.VolumeBlocked = GetSlotVolume(sound, "blocked", a.VolumeBlocked);
                    a.VolumeDone = GetSlotVolume(sound, "done", a.VolumeDone);
                    a.VolumeError = GetSlotVolume(sound, "error", a.VolumeError);
                    // 三档音频文件名（null = 用默认提示音）
                    a.AudioBlocked = GetSlotAudio(sound, "blocked", a.AudioBlocked);
                    a.AudioDone = GetSlotAudio(sound, "done", a.AudioDone);
                    a.AudioError = GetSlotAudio(sound, "error", a.AudioError);
                }

                // 贴边隐藏（settings.edge）
                Dictionary<string, object> edge = GetDict(root, "edge");
                if (edge != null)
                {
                    a.EdgeEnabled = GetBool(edge, "enabled", a.EdgeEnabled);
                    a.EdgeThreshold = GetInt(edge, "threshold", a.EdgeThreshold);
                    a.EdgePeekPx = GetInt(edge, "peekPx", a.EdgePeekPx);
                    a.EdgeHideDelayMs = GetInt(edge, "hideDelayMs", a.EdgeHideDelayMs);
                    a.EdgeAnimMs = GetInt(edge, "animMs", a.EdgeAnimMs);
                    a.EdgePopOutOnEvent = GetBool(edge, "popOutOnEvent", a.EdgePopOutOnEvent);
                    a.EdgePopOutCooldownMs = GetInt(edge, "popOutCooldownMs", a.EdgePopOutCooldownMs);
                }

                // 内存看门狗（settings.memory）
                Dictionary<string, object> memory = GetDict(root, "memory");
                if (memory != null)
                {
                    a.MemBaselinePrivateMB = GetDouble(memory, "baselinePrivateMB", a.MemBaselinePrivateMB);
                    a.MemBaselineHandles = GetInt(memory, "baselineHandles", a.MemBaselineHandles);
                    a.MemBaselineGdi = GetInt(memory, "baselineGdi", a.MemBaselineGdi);
                    a.MemMultiplier = GetDouble(memory, "baselineMultiplier", a.MemMultiplier);
                    a.MemCheckMs = GetInt(memory, "checkMs", a.MemCheckMs);
                    a.MemWarmupMs = GetInt(memory, "warmupMs", a.MemWarmupMs);
                }

                // 全屏场景（settings.fullscreen）
                Dictionary<string, object> fullscreen = GetDict(root, "fullscreen");
                if (fullscreen != null)
                {
                    a.FullscreenEnabled = GetBool(fullscreen, "enabled", a.FullscreenEnabled);
                    a.FullscreenDebounceMs = GetInt(fullscreen, "debounceMs", a.FullscreenDebounceMs);
                    a.FullscreenCheckMs = GetInt(fullscreen, "checkMs", a.FullscreenCheckMs);
                    a.GameVolumeScale = GetDouble(fullscreen, "gameVolumeScale", a.GameVolumeScale);
                }

                Dictionary<string, object> colors = GetDict(root, "colors");
                if (colors != null)
                {
                    Dictionary<string, object> light = GetDict(colors, "light");
                    if (light != null)
                    {
                        a.ColorBlocked = GetString(light, "blocked", a.ColorBlocked);
                        a.ColorRunning = GetString(light, "running", a.ColorRunning);
                        a.ColorDone = GetString(light, "done", a.ColorDone);
                        a.ColorIdle = GetString(light, "idle", a.ColorIdle);
                    }

                    Dictionary<string, object> dark = GetDict(colors, "dark");
                    if (dark != null)
                    {
                        a.ColorBlockedDark = GetString(dark, "blocked", a.ColorBlockedDark);
                        a.ColorRunningDark = GetString(dark, "running", a.ColorRunningDark);
                        a.ColorDoneDark = GetString(dark, "done", a.ColorDoneDark);
                        a.ColorIdleDark = GetString(dark, "idle", a.ColorIdleDark);
                    }
                }
            }
            catch
            {
                // 读失败用默认值
            }
            return a;
        }

        // ── 取值辅助（全部容错）──

        private static Dictionary<string, object> GetDict(Dictionary<string, object> d, string name)
        {
            if (d == null) return null;
            object v;
            if (!d.TryGetValue(name, out v)) return null;
            return v as Dictionary<string, object>;
        }

        /// <summary>从「完成 2」这类 label 末尾抽数字（兜底，宿主没给 count 时用）。</summary>
        private static int ExtractTrailingNumber(string label)
        {
            if (string.IsNullOrEmpty(label)) return 0;
            int end = label.Length - 1;
            while (end >= 0 && !char.IsDigit(label[end])) end--;
            if (end < 0) return 0;
            int start = end;
            while (start - 1 >= 0 && char.IsDigit(label[start - 1])) start--;
            int v;
            if (int.TryParse(label.Substring(start, end - start + 1), out v)) return v;
            return 0;
        }

        private static int GetInt(Dictionary<string, object> d, string name, int fallback)        {
            object v;
            if (d == null || !d.TryGetValue(name, out v) || v == null) return fallback;
            try
            {
                if (v is int) return (int)v;
                if (v is long) return (int)(long)v;
                if (v is double) return (int)(double)v;
                if (v is decimal) return (int)(decimal)v;
                int parsed;
                if (int.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), out parsed)) return parsed;
            }
            catch { }
            return fallback;
        }

        private static long GetLong(Dictionary<string, object> d, string name, long fallback)
        {
            object v;
            if (d == null || !d.TryGetValue(name, out v) || v == null) return fallback;
            try
            {
                if (v is long) return (long)v;
                if (v is int) return (int)v;
                if (v is double) return (long)(double)v;
                long parsed;
                if (long.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), out parsed)) return parsed;
            }
            catch { }
            return fallback;
        }

        private static long? GetNullableLong(Dictionary<string, object> d, string name)
        {
            object v;
            if (d == null || !d.TryGetValue(name, out v) || v == null) return null;
            try
            {
                if (v is long) return (long)v;
                if (v is int) return (long)(int)v;
                if (v is double) return (long)(double)v;
                long parsed;
                if (long.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), out parsed)) return parsed;
            }
            catch { }
            return null;
        }

        private static double GetDouble(Dictionary<string, object> d, string name, double fallback)
        {
            object v;
            if (d == null || !d.TryGetValue(name, out v) || v == null) return fallback;
            try
            {
                if (v is double) return (double)v;
                if (v is int) return (int)v;
                if (v is long) return (long)v;
                double parsed;
                if (double.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), out parsed)) return parsed;
            }
            catch { }
            return fallback;
        }

        private static bool GetBool(Dictionary<string, object> d, string name, bool fallback)
        {
            object v;
            if (d == null || !d.TryGetValue(name, out v) || v == null) return fallback;
            if (v is bool) return (bool)v;
            return fallback;
        }

        private static string GetString(Dictionary<string, object> d, string name, string fallback)
        {
            object v;
            if (d == null || !d.TryGetValue(name, out v) || v == null) return fallback;
            string s = v as string;
            return s ?? fallback;
        }

        private static int[] GetBeep(Dictionary<string, object> sound, string slot, int[] fallback)
        {
            Dictionary<string, object> s = GetDict(sound, slot);
            if (s == null) return fallback;
            object beepRaw;
            if (!s.TryGetValue("beep", out beepRaw) || beepRaw == null) return fallback;
            var list = beepRaw as IEnumerable;
            if (list == null) return fallback;

            var result = new List<int>();
            foreach (object item in list)
            {
                try
                {
                    if (item is int) result.Add((int)item);
                    else if (item is long) result.Add((int)(long)item);
                    else if (item is double) result.Add((int)(double)item);
                }
                catch { }
            }
            return result.Count >= 2 ? result.ToArray() : fallback;
        }

        /// <summary>读某个声音槽位的 volume（0~1，夹取）。</summary>
        private static double GetSlotVolume(Dictionary<string, object> sound, string slot, double fallback)
        {
            Dictionary<string, object> s = GetDict(sound, slot);
            if (s == null) return fallback;
            double v = GetDouble(s, "volume", fallback);
            if (v < 0) return 0;
            if (v > 1) return 1;
            return v;
        }

        /// <summary>读某个声音槽位的音频文件名（null = 用默认提示音）。</summary>
        private static string GetSlotAudio(Dictionary<string, object> sound, string slot, string fallback)
        {
            Dictionary<string, object> s = GetDict(sound, slot);
            if (s == null) return fallback;
            string name = GetString(s, "audio", fallback);
            return string.IsNullOrWhiteSpace(name) ? null : name;
        }
    }

    /// <summary>位置读写（v2 结构，兼容 v1）。</summary>
    public static class PositionStore
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        /// <summary>读某台显示器的位置。</summary>
        public static int[] Read(string path, string monitor)
        {
            try
            {
                if (!File.Exists(path)) return null;
                string json = File.ReadAllText(path);
                var root = Serializer.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null) return null;

                // v2: monitors[deviceName] = { x, y }
                object monitorsRaw;
                if (root.TryGetValue("monitors", out monitorsRaw))
                {
                    var monitors = monitorsRaw as Dictionary<string, object>;
                    if (monitors != null && monitors.ContainsKey(monitor))
                    {
                        var pos = monitors[monitor] as Dictionary<string, object>;
                        if (pos != null)
                        {
                            int x = 0, y = 0;
                            object xv, yv;
                            if (pos.TryGetValue("x", out xv) && xv != null) x = Convert.ToInt32(xv);
                            if (pos.TryGetValue("y", out yv) && yv != null) y = Convert.ToInt32(yv);
                            return new int[] { x, y };
                        }
                    }
                }

                // v1 兼容: { x, y }
                object x1, y1;
                if (root.TryGetValue("x", out x1) && root.TryGetValue("y", out y1) && x1 != null && y1 != null)
                {
                    return new int[] { Convert.ToInt32(x1), Convert.ToInt32(y1) };
                }
            }
            catch { }
            return null;
        }

        /// <summary>写位置（v2 结构）。</summary>
        public static void Write(string path, string monitor, int x, int y, string signature)
        {
            try
            {
                string dir = Path.GetDirectoryName(path);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);

                string json = "{\n"
                    + "  \"v\": 2,\n"
                    + "  \"monitors\": {\n"
                    + "    \"" + EscapeJson(monitor) + "\": { \"x\": " + x + ", \"y\": " + y + ", \"edge\": null }\n"
                    + "  },\n"
                    + "  \"lastMonitor\": \"" + EscapeJson(monitor) + "\",\n"
                    + "  \"monitorSignature\": \"" + EscapeJson(signature ?? "") + "\"\n"
                    + "}\n";

                string tmp = path + ".tmp";
                File.WriteAllText(tmp, json);
                if (File.Exists(path)) File.Delete(path);
                File.Move(tmp, path);
            }
            catch { }
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }
    }

    /// <summary>命令写入（点行跳转）。</summary>
    public static class CommandWriter
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();
        private static long _lastSeq = 0;

        /// <summary>写一条跳转命令（seq 自增）。</summary>
        public static void Write(string path, string sessionId)
        {
            try
            {
                string dir = Path.GetDirectoryName(path);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);

                long seq = Math.Max(_lastSeq, ReadSeq(path)) + 1;
                _lastSeq = seq;

                string json = "{\"v\":1,\"seq\":" + seq + ",\"sessionId\":\"" + EscapeJson(sessionId)
                    + "\",\"at\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "}";

                string tmp = path + ".tmp";
                File.WriteAllText(tmp, json);
                if (File.Exists(path)) File.Delete(path);
                File.Move(tmp, path);
            }
            catch { }
        }

        private static long ReadSeq(string path)
        {
            try
            {
                if (!File.Exists(path)) return 0;
                string json = File.ReadAllText(path);
                var root = Serializer.DeserializeObject(json) as Dictionary<string, object>;
                if (root == null) return 0;
                object seq;
                if (root.TryGetValue("seq", out seq) && seq != null) return Convert.ToInt64(seq);
            }
            catch { }
            return 0;
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }
    }
}
