// @impl v1-full
// @fill 完整实现（字体复用 + 缺失回退）
// @why  v1 核心：内存防线 3（字体不每次 new）

using System;
using System.Collections.Generic;
using System.Drawing;

namespace StatusWidget
{
    /// <summary>
    /// 字体管理（三种字重复用 + 缺失回退）。
    ///
    /// ⚠ 内存防线 3：字体在 Theme 构造时建好，不每次绘制 new。
    ///   本文件只提供「检查字体是否存在」和「回退链」的工具。
    /// </summary>
    public static class Fonts
    {
        private static readonly Dictionary<string, bool> _cache = new Dictionary<string, bool>();

        /// <summary>系统里有没有这个字体族。</summary>
        public static bool Exists(string familyName)
        {
            if (string.IsNullOrWhiteSpace(familyName)) return false;
            if (_cache.ContainsKey(familyName)) return _cache[familyName];

            bool ok = false;
            try
            {
                using (var family = new FontFamily(familyName))
                {
                    ok = true;
                }
            }
            catch
            {
                ok = false;
            }
            _cache[familyName] = ok;
            return ok;
        }

        /// <summary>
        /// 按优先级取第一个存在的字体。
        /// </summary>
        public static string FirstAvailable(params string[] candidates)
        {
            if (candidates == null) return "Segoe UI";
            foreach (string c in candidates)
            {
                if (Exists(c)) return c;
            }
            return "Segoe UI";
        }

        /// <summary>
        /// 解析用户配的字体（带回退链）。
        ///
        /// 回退链：用户配的 → Segoe UI → 系统默认
        /// </summary>
        public static string Resolve(string requested)
        {
            if (Exists(requested)) return requested;
            return FirstAvailable("Segoe UI", "Microsoft YaHei", "Arial");
        }
    }
}
