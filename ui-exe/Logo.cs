// @impl v1-full
// @fill DSH 鲸鱼剪影（64x64 PNG，**透明底**，base64 内嵌）
// @why  从 D:\deep harness\resources\icon.png 去白底得到纯鲸鱼剪影，
//       嵌入源码让 exe 自包含。透明底可融入胶囊，不再有"多余方框"。

using System;
using System.Drawing;
using System.IO;

namespace StatusWidget
{
    /// <summary>DSH 鲸鱼剪影（懒加载 + 缓存，只加载一次）。</summary>
    public static class Logo
    {
        private static Image _image = null;
        private static bool _tried = false;

        private const string Base64 =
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

        /// <summary>取图案（首次解码，之后返回缓存）。失败返回 null。</summary>
        public static Image Get()
        {
            if (_tried) return _image;
            _tried = true;
            try
            {
                byte[] bytes = Convert.FromBase64String(Base64);
                using (var ms = new MemoryStream(bytes))
                {
                    _image = Image.FromStream(ms);
                }
            }
            catch { _image = null; }
            return _image;
        }
    }
}
