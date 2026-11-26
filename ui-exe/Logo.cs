// @impl v1-full
// @fill DSH 鲸鱼图案（64x64 PNG，透明底）—— 灰色版 + 蓝色版，按任务状态切换
// @why  图案是品牌标识，必须和 DSH 左侧栏一致；内嵌 base64 避免外部文件依赖。
using System;
using System.Drawing;
using System.IO;

namespace StatusWidget
{
    /// <summary>
    /// DSH 鲸鱼图案提供者（懒加载 + 缓存）。
    ///
    /// ⚠ 两版图都内嵌 base64，首次取用时解码并缓存；解码失败返回 null（调用方跳过绘制）。
    /// ⚠ 不实现 IDisposable：Image 要活到进程结束，提前释放会导致绘制崩溃。
    /// </summary>
    public static class Logo
    {
        private static Image _gray = null;
        private static Image _blue = null;
        private static bool _triedGray, _triedBlue;

        private const string GrayBase64 =
            "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMA" +
            "AA7DAcdvqGQAAAxaSURBVHhe7Zt7jFx1FcdR8EUQFAEjJGBEQWh3Zu77/frd92OeO7uzu9Nuy25okbKRRwyiJBtiokEjBIxBCIkS" +
            "I0aUmEggIZo0UWyMlRDkH0MoBI1EIhBp05RH4Zjzm7ll5na3zOwW6INvcjK78/vd373nc8/vnHNvt6ec8qFG1kf69tHjwPJrPSo6" +
            "XpxezdYMYtDxNS/yAWvNPuDkU8c96BjWWP4grZEnH0caCcJIk45jvat/OIgRcCIrj/DDtOrACagVb/QRQ+ME02E3O98bJ5OGbvhh" +
            "RE4CDW0D/OVDAMPjJ7yGfP4QwIcAjnEA3aWlM7tXXvuF4vfr0AcPoN2evyBrdIMg63Sana1T3e6Vqzrop1MP+snU7uL369B7BwAA" +
            "Tm23F8+em1u4qNPZ/sVsdvacu++++2M4lrbnLzBItkO1452qFe23/TrEtVnIGnP72psXlOJaqJmZxc8bbu2g5Tfebs9vv6A4vkYd" +
            "XQBB0PqqZkc3yrr3iKi5z/AKeUVUyeuS6r4hKOR/gkqelTR3Ny+TfaIegKB61FQrBhI2X240OpcU18xF4snYcGugOVUwvMYf2+3F" +
            "LxfnrKb2pm1Rt7t0ZvH7os9rBuC68SWy4d/Py86bgkKAk2xgBBMqggllwYAKbwAjWMCKNrCSAxXBgjKP4xawkg2qlYDlpo8U1x2U" +
            "n7QXdVIDXvFAsVIwSG0/idp3bNu27azi3EFF9dnvTs5th1ZnsVMcK/q8JgCaGSzwsr0PnS5xGpRYldoE0zf8mdWolajpPeN0CoER" +
            "beAVFzQ7/g9ujeL6ufxkcpPuVIGTPWBlDwQtANNvguHWd7fb130K50xNbTvLS6dDndRmDL+53Qqaj7ppB5LWPLSmtybFNYs+jw1A" +
            "UOwbBcWGMqfBxooCGysy/ZxgcnsXEJxOo4QRLRA1Hwwn2xOmLa94HlTUmNV7AFxgqXnAKR6oNm6J2lWak83JVvpv1c5AsTLQnBqY" +
            "XhOccBLC6uzBuYWrLyquWfR5LACq7lwpyDaUGHRc6hsC6NshCAMgVoRgDEHQnRScoPHN4vkWFhY+rTvpS6IeUgiMRICRchD+Pl4N" +
            "gVNCYGUfeDUAyYhBJ1UIsllIGpseL67X19oAmG48wYrGmyW273w5B1CAsGo09CAcAkG3g0Eh8AoBw62C7dfuLJ7XDVu3m14dOKUX" +
            "BYzoQEV0gKFA0CgMQEianYEdNKHW3gKtzhWLxbX6WhsAUbZ2sYIOE4y8og1DGD0aehBM4GSHQnDD5r2D58WyarrVfylWAqyMEUAo" +
            "BHQecwOv+iAZEWhOBpZXh7S5Gaqt7q4HHnhgNb/GB2C7YV1UbKiwClQ4BSq8Sq3M9Y0mQQUm0Oj2GC0aEEIZtwNNjBaFoDsZmE7y" +
            "o8Hz+8lURXPS/4paSAEgCIwIUQtoNTFIFUjYgqy1GWrt+acWduw4f/D4gsYHIKrWHwTFAk7UQZBNQBhovGwBJ5mAkcHwGlQoEKUH" +
            "YxDECtFAqwdv9CKgnw/YHALJwHSzIQhe2vqKYkS7sYfgZEIrguak4MVtSOpzkNRn36hPz9+1tLRi7R/UeAC8LLtQkM03edkE1XTB" +
            "dmNw3ARsNwHH633qdgiS5hyCkUfHkSCUaTXohT8r9ZynAESbQlBtXDe777rreuUOpZjhnZIe0L4AGynbr78a12bvb3W2Xt/tXnXp" +
            "8JWvqvEAWE44qxguKDoBww52RWlzpj7ZUWuTM1JSnayHSeNmEmQPW278iuUmoBo+8JJJIwIh9PqDd0Dgz/hdhdeBEQzaQClmSB2S" +
            "NJ/+jhCwWZKNEGQjeNIksb+8vPxxXiHPY/+AUYD73U8m/1S83hE0HgDNcG9VDAKmE4IfZtuL47muuGLp3KTa2kr8dJflxiDrLrC0" +
            "I1wBQh8AJ5ogquQ1w4l/aXnZvaod7VHtmEYARgNGB1YINFYiz2ADhWAQlBM0wItbfy5exwgaD4Cs2ffLqgOmE4AfVm8pjq+kKG02" +
            "LRL93XAiGg0VToPyQF7AT2ykeNkG1fQfB4DT8Dh8cHKC6l2ak1BHaWvNm70WWrQOtdGS7oMbtSDOpn9VPPcIGg+AZpCHRcUEzfSA" +
            "eNF9xfHVtLS09AkSVL9vOCFg8/QOhOFtwMv2WxZJ9rhB9Xdbtmz5DB5rkfQO1YpoBGCSHOwgMTpwawTJFMTVmZuK5x1B4wFQDech" +
            "QTZA1mwwbH/s53IvrE5rdnAA22esEr0KIdNPBMAK5t4wrRsmid8I4uZ8fpxqho8JqtsHgPkEc0ZvSyCcIG1DY7IbDJ9tJI0HQFbM" +
            "n/KSAbykg2aS/Zs2bTqvOOfd5EWZrlnBXiybtGeglQAhYBRobwmy/Q/VDA5aXqbnx4Rh+1JBJgfwqRLvPhoCEBUXTJKCHzf37dix" +
            "43PDZxpJ4wFQNOcWXtRpA4TbwI/SqeKcUeT4NVO1/DdY0aBboYS5oCJDiVMBv5N1D0wS3zB4jKg4P+QkpxcBGC2SBZLugRs2IM7a" +
            "vx+cO4bGA2A63rQg6VBmRJAUCwzT+21xzqhygnhetQK8672t0IeA5ZIRsMmyX1d192vN5qbznLB2qaA6v8a7jgAwEjiaNAMIsymo" +
            "tua2FdcfUeMBiBqNizlRfavMCMBwMiia/XqrNbfSY+ZIMkl4j6J7tGPsPUNIvUhgMCdowEkWhvreCq8fRKdpyeS0Xvir/fBPmq8u" +
            "Li6eXVx7RI0HAMVL+hMMJ0GpwoOsWuCQ4MfFOaNqeXn5k5rhPy3IFo2CjX0IOYg8QfZa5qFqgSUTwrQNcbV9W3HdMTQ+AM1wbhIk" +
            "DUplHiqsBJJqvpamrS8V542qIKmrquHRbrHE9gBsKIvU6GN2/1E77xewoZI0F2wvhSBp7cWXpcU1x9D4AGq12vmCpB0oV3golTla" +
            "EWTderQ4bxzZJPwBQqAJkek5PAiBbgtWAYbXQVAc0MwAoqwNaaNzTXGtMTU+AJRuOrdjMkQAGAm95ojcWJw3qOXl5dO63e6KT2c4" +
            "ppvuE5LqQJnFZIh3vgcAjSZHVgWOVggCXtSAMGs+XFxnDVobgDRNPyvJ+os0F5Q5wGgQZQN0y5stzs1lkeBa0wlfNJ3gJ1k2dWFx" +
            "PGk0LtNMdz/2GYMQ0DAXYKLE5wXTicANa0/nneI6tTYAKEKChqKaUGZwK7CAlYEXtbdNx10ozkUZlr9V1hzAhCeq9ssWia8qzrHd" +
            "eFIxPGAFbJXfgdADoNJ3DroTPddodC4uHrtGrR0ASjfJ9xTVohFAIVR4hACK5ty6c+dO+lCTK8uy0xlOfqrEiHSfIwhFdx+Mova5" +
            "g/MsEl2LEOh7BFaCElYCBMDKIKoO2F789cH569T6AKB0k/wMIVQYoZ8TOOAEBURJ+6th+GRwLsur30EAGyZY2Fjm6VslSbGfdZzE" +
            "HJxn2uH1kkZoV8jwmPxUWiUwB0gqOWCS6C9h3LgK/x1g8Lg1aP0AUKbt3qPqNjCcCOUKB6USS4EwrAhlVnyywsk/r3Digxsm2L2X" +
            "b2Dgsg0VuHyChQ0lDiqcDJygH1RN79uzs7Pn5GsSkjiK4e1RdBckFV+7WQgLcBvh+wgvqkNcnXyh1pzuDl/NWDo6AFA2CW5ECNgj" +
            "0GiocDBRZmnDVKoIMFER4PIJBi7f+I4hgAlMooxI3y9KivWSZpCHTBLcFsbVb7lB9hjxkn+advAa8TMgfgpukIEX1iBMm9Bod6HW" +
            "mF4uXssYOnoAUFGUWabtPakZDgii2ouAQzA42FjiYGO59/NEGcHw1HlsqzlRA0m1wLB88MM6JNVJ8KPqL66++uozGp3OxVm9PRdm" +
            "rZvTrHVnUpu8vdqauaE+2XUBYD1/1nd0AaDwfZ0fZdeZtvucYRJQNYtGBeYFlpf7pgArKMCLKmA/IWEfYRBw3Ai8MIUgqv6tXp+u" +
            "Ftd+D3T0AeRaXl4+PUyqsw4Jf2PZ7gum5YLleGA5ft8CsN0QHDcEmwRA/Pj5IK7dn70/jud67wAManl5+YzJyRkmSaot30+2Z1nj" +
            "G16QXhPHtfm03go7nc2X4YNR8bj3Qe8PgGNYJz0AbNYO/aEk/jDUvZ0EGgKA5WToixNc+Q0fKqO4BU6WKMC/WDtsyyMNHDjRowAd" +
            "Rz9XbKLQ+VUHTwDl/q16k/P/OPHxI006ToX+oF/o3xFv8CCEw/bJcapBf47ofK4cAoZLnjBGOvAY0rp9wMl5ucAFkCB+4u/HuhWv" +
            "F/0Yy/lB5SDyMpmf4Fi1/BrzO35Ex/8PnDwJA8XWVaUAAAAASUVORK5CYII=";

        private const string BlueBase64 =
            "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMA" +
            "AA7DAcdvqGQAAAW+SURBVHhe7Vt96J5TGJ4xRhhjlimTr/GHuvwlmsnXfJR8NTMkbbGJ8rE0w52WImQyiaRYQrKlaKtFKV8JS/hH" +
            "8nEhIh/5SL4/ul/34bz3737f53nP877z/t79rrpav+fc55z7vs45z3Ofc95NmjSBeoBwG+PkccCWrz6GIoyjoDuxTAgXeFkj/zOK" +
            "Y7CK2/ZUaYjRUzymVj3jcYRaItQyGseojM8KJ/vno4Q0w/3zzgUjiHCgu06NEcOYwU5ro81qxNE24GMU2QrQtgzsjwkBvNEooy3m" +
            "CQEmBBh+ASDcFcK9/fNSDIUAEO4D4XwIF0K4oFuAEK6H8DX/vBQDFcDamw7hbAj3g3BPCKdYmQZ9GYTPQfgjhH8Zf4DwSN+WAsKZ" +
            "EP4O4Z9a35eXoO8CQHgIhCsg3AjhexB+A+EvEP4K4bcQfqAjaIGmoBO/hvBg32YChKdkts9DeKC36QQIT9blEzzvjwDqOISPQvhb" +
            "EFhdbvTt5oBwibPXmXMXhNO8bQ4Ibzb7hUFZcwEgXNxhRHvl592mNoQXBHWUOqN2NJtpEJ4E4bkQLoVwU2Z3atBmMwFsunuHmvB9" +
            "CE/w/SggnBvYJy6D8DwIPw3KlPrumB20WS4AhBcHHfWL1wb97QLhV4GtsmoGbvbtKYoFgPCwhuu9DtcE/d4Z2NXhEt+WookALwed" +
            "DIIPuH71s/pJYNeN6msYV5EAEJ4edDJI3u36B4RfBnYR34ZwVl4/R6kAzwYdDZpehIPs7e/tEjXvuDf69ufoWQAI990Ca78T16bP" +
            "nfmyxpV/Z7nI1RDOafc8RokAi7IOdW3p9/YoCI+wpXEDhBssA/QB9INvQngihNtD+JEre8H7W4USAW7NOlzqyxMgnAHhRQUvy58h" +
            "fExffpYT+PJETbP9s5e8H1UoEUCnWOpwlS+PAOGZEL4VOBxxM4TbWb0pto69TSc+7vuuQokAOr1Th2t9eSdAuAOEtwVOe/5hI/8U" +
            "hLtZXc33vV3Elb7fKpQI8HTWYc/7cgjPgfCnwPnE7yE82t7iF2b1XgxsPee391aNEgEezDrU3dhe3qYKltNroD4Apc6Adyx3n5vV" +
            "mVMhnKbCe7T3VI0SAVa5jhd4mzqAcJ6Nsg8k53JX547AJvGZ3LYuSgTQKZx3/KS3qQud4kEgOfUg5VKdZTYDnghsEi/x7ddBiQAH" +
            "2DTNnRyzzawLCO8PgvHU5aJLwj9P1ARoum+7DnoWQAHhG86Be7xNXUA4FcJ3g6B64Wrfbl2UCrDSOaDJy/7eri4sk/RB1aXOjpm+" +
            "zbooFWBW8Ebe5O16AYS3B8HV4eW+rV5QJICiw8HECm+XQzO8TrszK/NLq4obfDu9ookAu0P4ReDUIm+bAOGVVuc+3VUG5Ye6O4Ju" +
            "1PdGK1NsgmIBFBCeETimlxaLva3CNkfJTu8AlgU2Zwdten6oXyNftwSNBFBAeEvgoFJ3ja1NTWa7k53Q5HZ61TXD2elM8e3lvCK3" +
            "b4LGAiggfChwUvkqhMc525sCO70tmufs9FDD2yXqC/gVOwrveilShb4IoKhIaPQQ42Eb7U57AE10rtf7w6zNYyvOBJSfQXh+uzf1" +
            "0TcBFH26JNFzf91xrobwOtsFfmy5hrdNvNH7Uhd9FUAB4TE24t7JUj4C4c6WguvNjx656VmgfoaXQ3h8k5/19V0AhZ3XXWVvax9Q" +
            "Xb4O4Wm+7X5jIAIk2FtfD1HX2Vr1QXrqIaceuQ088ISBCpDDpvHhEJ5lt7bXaBprW2K9zdUkaKqvN2hsMQGGFRMC/LMH+feHkvpT" +
            "2bbsbdThBdAfS//3YMSRBrztM2rLYKuYBXbx0r7kbRZowUjPAhtojXNsEmVTIy4cAWTxxYOc/acizehio3EKC17j0vg6D7ATYSQ+" +
            "jXk8XYNPyETQ6dJ6YdSqOERoHIM1kD4X2oAqqP/q38NO729v/3U2RyZE6zOZdTCsTD62Rrwq8L8BVCf422bmmWoAAAAASUVORK5C" +
            "YII=";

        /// <summary>
        /// 取鲸鱼图案（blue=true 蓝色版 / false 灰色版）。
        ///
        /// ⚠ 首次调用才解码 base64（懒加载），之后返回缓存实例。
        /// ⚠ 返回 null 表示解码失败，调用方必须判空后跳过绘制。
        /// </summary>
        public static Image Get(bool blue)
        {
            if (blue)
            {
                if (_triedBlue) return _blue != null ? _blue : Get(false);
                _triedBlue = true;
                _blue = Decode(BlueBase64);
                return _blue != null ? _blue : Get(false);
            }
            if (_triedGray) return _gray;
            _triedGray = true;
            _gray = Decode(GrayBase64);
            return _gray;
        }
        /// <summary>取灰色版鲸鱼（等价 Get(false)）。</summary>
        public static Image Get() { return Get(false); }
        /// <summary>
        /// 把 base64 PNG 解码成 Image（失败返回 null）。
        ///
        /// ⚠ 用 MemoryStream 构造后必须 Clone 成 Bitmap，否则流被释放时图像会失效。
        /// </summary>
        private static Image Decode(string b64)
        {
            try
            {
                byte[] bytes = Convert.FromBase64String(b64);
                using (var ms = new MemoryStream(bytes))
                using (var img = Image.FromStream(ms))
                {
                    // ⚠ 必须 Clone：Image.FromStream 要求流在 Image 生命周期内保持打开，
                    //   这里 using 会释放 ms，直接用会让 Image 失效（未定义行为）。
                    return new Bitmap(img);
                }
            }
            catch { return null; }
        }
    }
}
