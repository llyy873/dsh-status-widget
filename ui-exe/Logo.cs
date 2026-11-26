// @impl v1-full
// @fill DSH 鲸鱼 logo（64x64 PNG，base64 内嵌，exe 自包含）
// @why  不放外部文件：exe 编译到 dataDir\build，插件 assets 在另一处，
//       路径对不上；嵌进源码最省事，也方便单文件分发。

using System;
using System.Drawing;
using System.IO;

namespace StatusWidget
{
    /// <summary>DSH 鲸鱼图案（懒加载 + 缓存，只加载一次）。</summary>
    public static class Logo
    {
        private static Image _image = null;
        private static bool _tried = false;

        /// <summary>base64 编码的 64x64 PNG</summary>
        private const string Base64 =
            "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMA" +
            "AA7DAcdvqGQAABKrSURBVHhe7Zt7dJT1mcftnnb/3Hat7u45e6wQSSaZ+30mk8nkShJEEItWFisiLV4RRVlEV8R6oYu11At1aT2u" +
            "YllbQFQQFLUaBVFZEBEVJQUDIReSzP3+zkzy3fM87/tOJm9mhkxAa8/Z55zveSfJvJfn83ue5/f8fjM555z/t5LsO52dnT/o7u7+" +
            "4eHDh79d6u7+IT0bPaPyoc/Ijh079n1BEOal0+k/pdPpz1Pp9ICQSvmTgiAqOR4lWQnpOEqJPL+T3lua6HlS9GyHU6nUxrggXEPP" +
            "rvSnJEulUrdkMpku/I1aOp05GUsmb1X6dVqjEM9kMq+NXChdUClZqfEqBSGfhOJKTkCyCYLwek9Pz3lKP/NaV1fXuel0+iCdmMlk" +
            "xjicT1kI4waRB8DXBEFIpRlCMpk6RAOr9Fdp3xEE4c3TjXohlQbhmwVBFosn3ypaJGOx2KJSRj6fvq3RIEdCKBRZrPSbraOj4x/S" +
            "6XT/REdfqdIgfDMghgEkksLg/v37x84O0Wj0mjMdfaXOWjScBoTS0WIiC4RC1yr9P0cQhBfO1ugrVRqEIiDyOF8qCLJoPPHiKOdX" +
            "rlz53VQqdeTrAiCrNBCprwUEWTwhdJDPWQDvv//+ualUyvt1AyCVBkEEMQbAGUAgSyQF3969e0emxAMHDpwvCELgmwAg668FQiqE" +
            "wQ8++OCfswB27dpFAPzfJADSWSuSeRwvBEECENiz5+A//dUBsDKkTEEIgpBGWprDhzJD7NCZgPhWAMi14eFhDA0N8et8ENLpDOKJ" +
            "JNY9tR7d3b3IZIbOKBrIvjYA47Wenl68tHUH7ntgNW5YtBRXX3sTfvP4Olq0cB+SC4Ls7fb38K+T9dj0wlb+mRyZaFqQJc8WALo5" +
            "PbBsJ092o/3d3djw/CasffIprHn0STy+9ndY/4c/4q2338XO19/CHctWwOVpQ7nahip9NXTmWrROvwLv7flw5Lo5dYHs3vtXo6zS" +
            "hjlXX49wOMq/o8ig9JAh5APBNswOn30AdEP5/dteeRU/u24RHDVNqFBbMLnCgEkVBj6WVRhZFVobytVWlFWaoTXVwGyvh9XVBKPV" +
            "gx2vvsHXomuOuo9UH+YvvAU6iwdaswdzrr4Ob7/zHoaHhtm5kWhIMTRyfGiYMh14dsNGPPLoOgnWWQZAduDjT3DFnGswaYoOZSoD" +
            "NAYn9OYaURaSm2WQjvzaWguD1QOjrQ5mRz3DaH9nd14AFF1JQcDceddDY6qF1TWVj1UGN26+dTm8Xh/XBNmGhob5nEAwhLXrnoHO" +
            "1oi519yERDIpFdSzBIDshS0vQ623Y3K5HjpTNXQml3SUX0sy12QlwpFBeGCyiwAunzMfx0+IG0/Ke1GBXHjT7VAbXDA7m2B2NsNS" +
            "3YxJFRbcvuxePufQp4fxiwcfwbwFi/DTaxdh2qVzYXQ0wepuw533PMQRkZsWEwYgh/2mzS9icrkWlVoLO6w1OiXJABQgzCMgciEY" +
            "bR6YHQ1cC9wN0/HKjtf5+lwIpbwm++XDj6JC64TF2QSTQ5TR3gBX/XSsWv0YLNVTMbnSxpGhMXn4Z0/zLNhq2vD0+udFpykFzgSA" +
            "/DAf7t0HlcaMSo0FOnLa4IDWSJIhOKEdFwQxRUQIYiRU6p144smn+D408vI9d+/5ADpLLY+8xdkIk0OUwdaIcq0TemsDzM6p7Ljd" +
            "3YaahktQ1zwLja2z8fnhIzzVjooAQQjsOVgiAHqgUCiMtumzUKaisCdnHQxBxwAUEEZFQ25KKEGIdcFkr+O6QLPDqtW/yULg+6fS" +
            "PF2qdE5YXc0wOxo5AkgUDWJakPOtHBX1U2fB6mrB/at+LTovNU8y0JIByCeuffJ3uGCSCgZzNfRKZZ3NhXD6aCBRkRRrQh3XhVwI" +
            "lA7kxLFjnWhsmYVKnROWakqDRgZBaWFztcDpmQZ34yXsvK2mFVfNvxGn+gcYYm7fMCEAdBGquHVNbVDrrDBZa2C2uWG2izLZamC0" +
            "1sBoccFgdjGQwrVBEQ3SLGGkKOCZQZwdyjU2rH7kMTESpF7j088O4+KZc6AzuWF2NjIIu7sFrrppcNdPZwi2mhbcuHgZTnR1i84m" +
            "c5smEQAt/A6WAoBsy4tbcVGFDlanB2ZbDQwmMfT1Jic7b3F4WGZbLQMyWAiEODMUigZKAXaezrFRBHhgttdJEiGsWr2G7y/bsa86" +
            "4aprg8Higc3VDFf9NFR7pqF52mwsvHEJNm3ZilgsDmoFqAHKdX4EQGosAPo0phiAO/79LlSojbA6atF68SzccPOtWLrsbtxy61L8" +
            "5N/mwdPQyuGvMdg5Oix2TwEQIxAIAI28mQshhb84+haSvZ5BTKmy4OZbl6Gnt4+f45NDn3HxpFRxuFsYwu+ffg4nuk4iHo/ze+SG" +
            "SOl8UQD08RKfLHVUueEfjUYxc9YVUOssaGqZji++PMK/l4tUMBjCkSMdeOnlV7D0znvgaWhDVTZVajk1lNFArw2WGphstbDY6xhG" +
            "tWcqjHYP1AYnLI6GHAhmuBum4Zn1z+OuFQ+gQmOD1dmI6tpWWKub8M6777Fj9CxyM1VoqV0YQEIEkFsx5dE/caILNbVN0BltmD5z" +
            "Nvz+QHaayn2fbEePfYU1j65FbUMrKrXWbFooI4EjwObmhuqxtevg9fmwd99HWHz7najSO6RUENNCY6zGZJWJp0qOEgLgaYOztoWn" +
            "STJl5I4CcToAcQkANwxS0yBX/88+PwyzzQWj2Ym6hhZ0dh7Pe8PcqYZBHP0KS5Yu52ig4iimRG4KuDgK6PXy/7gP23fs5BUh2cO/" +
            "fgwqnZ3rAtUIg6U220pTqtDIO2tb0TztMp4h8j3PGAjSQOUFEIsn/LS+SCQFLh4yCLKPDx6CweKE0eKEyVqNvXv3Fb8h992iI2Qb" +
            "nt8Ii6OWmyYxEsTpUk4DioA5Vy3AgoU3Y/Fty3jaI7t7xf24qMrMEHgtwUVTBGCvaWbNnbcQkUhkXNv5RQFEYwk/rSviCYEhyCDo" +
            "UT77/AuYrDRaTlRqjNjw/J/4QuSo8iajQYykx+733kdN3VSo9TYRgtQzEIzyKhOWLV+Bhx95DJdfOU+MouFhBAJBXDzjClRqbdnF" +
            "FBdNez2c7qmcCvesfEh6FsVKsoAYQKoAgDQDSLISEghabR0/cRIudwO0eitUGiPPCOO/KUWSGA37PzqAak8zQ+DCKEGgmaJKZ8Ok" +
            "KVqOAvnaZK/tfBOVGhv3DJwCVDSd9XB5WhnE5i0vj2swZEnXHgsgEo3705lh+gCRJYOgVAiGIpgxczZUVQboDDY0Nk/Ldlm5M0Yx" +
            "yRDa39mVTQE+civtlBoosSbseFVcFJHR1NbYMoOjQJ41bC4qgC1oar2U859SRnm/QioIIByJ+1PpYURjCUQlCKISvM5etHgJyqZU" +
            "wmh2oKJSj80vvMgXI8fGFwni3Ez29H+vx5RKA4+8zjyypqCfqY+g2rBi5YN46un1+Pn1t2SLptFKnWcdnO5m7hWWLL17ZL0wThUE" +
            "EIrE/EJqCJFoAhGCIIGgI9lTTz+LC8sqYDDZUKk2YO5V86XZQm46RqbE04keetHi2zFFpedUyF1YUVTQa0qHC8rUKKswiDMGj74b" +
            "tuoG1NS1wupswBtvviU7NOYehVQQQCAc8ydTQwhH46MhxBJIpYfwyaefw2CyQ6szM4SKKh1PW2RUK3KnzmL5KOd218mT3DDR2oIW" +
            "V9Qb0Ojz8jpniS2PPoU/9QTVtc2wVddzrYjHE+Oq/rkqCMAfivoTwhBCkTjCpBwQdEym0vjZwhs4DfQGK1RqPWZcOhuhcIT33HjW" +
            "UPQQhUDIqfDSy9tQUWUUV5dSFBCEXBBykaTRt1c3wOVpgd3ViHd3id1fKaNfFIAvFPXHk2kEw3GGwCCipAQDyQyLFXmKSgOdwQKD" +
            "0YpJF1XigVWrs1EgQsgBkdNLkOXu9MgPQ+sJWmRxKvCoiwBkCDRT0N+szjq4PFM5Eh5c9asJOV8cQCDqjyUyCIRjCLJyQEgw4okU" +
            "Fvz8eo4CAqDTmzFFpcXGzWJB5Okz20hRWqSRSCSxcfMWvLbzjewWugyBqnd//wBvslRqzDBSl0gQZADSapP6BoergSPhp/MX8tpD" +
            "bsWVDp5OeQG8umvX+V5/xB9NpOEPxRAIyRByQIRjoBpx4OAhmCwOqLVG6A0WqDUGqLUmbNsufqmMAMggaIqkXSRXbRMumKzCVVcv" +
            "wL79H/H7yAECRbb3f/fBaK2G1mCDwSztMMkAzNUc/lQgW9ou5eXwREe/KIBBX8QfiafgD0bhD0UZQi6IUDiOQCjKqfDMsxtwEdcC" +
            "SgULKtV61jPrN/ANMtxPJBgEjfKdd63AjyarUFauQZXWgjWPPpEthnJ/QLvMtNzWGkcg8H4DT5N21Da04csjHdlzzjqAAV/YH46l" +
            "4AtE4SMIDEKEMDoixEj4xf2rMLmsAnqjCIEiYXKZCncsXY7ePv6qEbfRZMePd8Fqd3EbXaU187ba3KsX4CtpUSXDeObZP2AKfb6g" +
            "t3I6EAgSRUNTyww8t+GP2XPk85QOnk7SeWMB9HsJgABvIAKvBGEMiDAdowhFaHZI4u57VqLsIpUUCWJN+NGFU+Cpa8La367Dvo8+" +
            "xrHO43h523aYLU5UVOqg1pmhNVhxYVklHK567Hydv5WXNYoE2nGi0bc4aGPFDatD3FxRaUy88bLivgdx6NPPxjg3HuUH8Oqu8/sH" +
            "Q/5QVMCgPwIvqQgIShGCEI0LWP2rNVBV6aDRGmE02RiEqlKLCy4sg6pKz51jWXkVv6ZaQdLozNAZraio0vM0uOSO5fjzn9vRefw4" +
            "EokEQ6nxNEGlNnEKWO00Bdah2t3IxZCW17Sw6u7uYYeUThZTQQCnBkP+YCSJAV+YITAIhhAZnRZBsT7QkQokpcPmLVvh9jSivELN" +
            "TRKBoNQgKFQbZKc1OvGo1VMUWKCn95nsKK/U826Tp74FrRdfipZpM7H87nux/rn/wU2LlmDW7DmY2jYTjVOnY9oll+HKudfgid+u" +
            "472/s9IIEYC+gZA/EE6i3xdmCAM+EUJBEKERIEJ6GF8cOcqrRKPZxhFAkUCzhdFsZygGIzlrEwGZ7TBZnDBbq2F1uOFweWBzuqHR" +
            "WXiUH1/7X4jGYtLDpjHo9XLuH+n4C3+EFgqFZEdKrgMFAfQOBPz+cAKnvGH0kwqCiI6JCF8ggkhMQCyRxu49H2LZ8nvQ0NgCrc6I" +
            "Ko2eR1xvtLLjRoJisYtgjDZuqkxmB1ovnon7H/pPHP6Cv6zG3SJ9qEkVnzpNeZOEjnJDpXRuPMoLgBqhnv5gwBdK4NRgCKe8JAUI" +
            "CUIhEHKtIAjUUR75SydeeHErHnjwl1h4/U24/CdzMWPmj3HJjB/jstlX4qp51/KCaPXDa7D1lR2850A7UunMEOJx6iPEpbjcTU5k" +
            "tPOJ4QqKL0nt3Lnz3J7+gNcbSqBvIIQ+giCBYAheORoKgMiJBhkGtdBUHxKpIa4Vp/p96Oruw4mTvejtG4AvEOLlNu1CkRLJFC+8" +
            "aIEzalcqt7U+zRpjPJIiYPTX5OpWrvxuzyn/kWA0jd6BIHolCMVAZCEUAkE1QqoTVDTFtYU4fdLiSl5jyIsucl65GSPvSnFrXcJi" +
            "q5gkAB3XXXfd97IAyLr6fFuSGUgAZClBKOvDWBDKQik3UnnXGNJiS7kHURQErzEmnhZSCoz+qixZ54m++alhJYDxglCmRWEQ2dZa" +
            "gjB+EKM3aycKgiwUCi1Q+n/OSy+1/6CnPzAQiAh5AOQBka9QjgGhmDHygZAiQk6H0kEo06IwCCn8B3fv3v2PSv/5vyi+Otm3mL5x" +
            "M9ZxpUbXhzEgChRKZUeZLyJGbcZItWFiIEY7Ly/FQ6HQbbk+5xr94u+6T/neorf29AfyOD5aE50xxoDIVx8Uu1IyiCyEEkGQJZPJ" +
            "dvIxn/Nk/Mv9+/ef1+8LHyIISofzS1kfxoJQFsqSQORLixJmDPnzwFQq9WlHR8f5ub7mM/7Drl0Hzh/wh98gCMVrQjEQyvowFoSy" +
            "oywZxJi0GA1CNvpHsKNHj8qdX0HnZcu+oWcgcJs/lDgp0GeGaSAYTcEbTMAbjBdRAtRRkvykcBK0xghEkqDFVjAigFadJFp+0x5E" +
            "hBRPIUpKpLmblDvKeDKDhCAqSUplQNv3Qpo+lBFFH+iQcr4yyJZOp7tjsdiSHJ9O67xs2Tdu3Ljz3D5v4NoBX2TzKV/ki96BoLe3" +
            "Pxjo6fcXEf09GKD39Q4EA32kwVDglKR+LynMGvCJGvRFAoP+SMAryReMigpFA35JwXCMFSJFYoFwJM6KROOBaCweiMUT3lg88WVC" +
            "EDZHo9EF9I8g+XwqxZQnfW/btvbztm/f/i+bNpUo+Rw65hFd80zU3t5OOk+tPufvFc+s9GFCRhc5Kxf6hmzcz/t/E0S/1ex69s4A" +
            "AAAASUVORK5CYII=";

        /// <summary>取图案（首次调用解码，之后返回缓存）。失败返回 null。</summary>
        public static Image Get()
        {
            if (_tried) return _image;
            _tried = true;
            try
            {
                byte[] bytes = Convert.FromBase64String(Base64);
                using (var ms = new MemoryStream(bytes))
                {
                    // ⚠ 必须复制一份：MemoryStream 释放后 Image 会失效
                    _image = Image.FromStream(ms);
                }
            }
            catch { _image = null; }
            return _image;
        }
    }
}
