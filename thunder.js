const subtitleSource = {
  manifest: {
    schema: 1,
    id: "thunder",
    name: "Thunder 迅雷",
    version: "1.5.0",
    minimumHost: 1,
    domains: [
      "api-shoulei-ssl.xunlei.com",
      "subtitle.v.geilijiasu.com",
      "subtitle.kankan.xunlei.com"
    ],
    languages: ["zh-Hans", "zh-TW", "zh", "en"],
    credentials: []
  },

  // 介面:https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=<query>
  // 回傳 { code: 0, data: [ { url, ext, name, simple_name, languages, ... } ] },
  // url 本身就是字幕檔(HTTP 200),不需要再解析詳情頁。
  api: "https://api-shoulei-ssl.xunlei.com/oracle/subtitle",

  headers: {
    "User-Agent":
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    "Accept": "application/json, text/plain, */*"
  },

  SUB_EXT: /^(srt|ass|ssa|vtt|sub)$/i,

  // 結果少於這個數目就值得再用檔名裡的英文名試一次(最多 2 個 query)
  MIN_RESULTS_BEFORE_FALLBACK: 3,

  // 去重後最少要保留這麼多條,否則退回較寬鬆的去重。
  MIN_DEDUPE_RESULTS: 5,

  MAX_RESULTS: 40,

  // 檔名裡代表畫質/來源/編碼的詞:遇到就代表片名已經結束
  RELEASE_TAG:
    /^(?:\d{3,4}[pi]|4k|uhd|hd|web|webrip|web-dl|webdl|bluray|blu-ray|bdrip|brrip|bdremux|hdtv|dvdrip|remux|x264|x265|h264|h265|hevc|avc|10bit|8bit|hdr|hdr10|dolby|dv|sdr|aac|ac3|ddp|dts|truehd|atmos|flac|amzn|nf|hmax|dsnp|repack|proper|mkv|mp4)$/i,

  clean: function (s) {
    return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  },

  toInt: function (v) {
    if (v === null || v === undefined || v === "") return null;
    const n = parseInt(String(v), 10);
    return isNaN(n) || n < 0 ? null : n;
  },

  pad2: function (v) {
    const n = this.toInt(v);
    if (n === null) return "";
    return n < 10 ? "0" + n : String(n);
  },

  isError: function (e) {
    return typeof SubtitleError === "function" && e instanceof SubtitleError;
  },

  // 把 HTTP 回應轉成合適的 SubtitleError。優先使用 prelude 的 SubtitleError.from,
  // 沒有就用 status 自行對應 kind。
  httpError: function (r, message) {
    const status = r && typeof r.status === "number" ? r.status : 0;

    if (typeof SubtitleError === "function" && typeof SubtitleError.from === "function") {
      try {
        const e = SubtitleError.from(r, message);
        if (this.isError(e)) return e;
      } catch (ignored) {}
    }

    let kind = "failed";
    if (status === 401 || status === 403) kind = "authRequired";
    else if (status === 404 || status === 410) kind = "noResults";
    else if (status === 429) kind = "rateLimited";
    else if (status === 408 || status === 504) kind = "timeout";

    return new SubtitleError(kind, message + "(HTTP " + status + ")");
  },

  // $http 回應只有 { status, ok, headers, text, url, json() }。
  // 一律讀 r.text(字串)再自己 JSON.parse,不再碰 r.data / r.body。
  getJSON: async function (url) {
    let r;

    try {
      r = await $http.get(url, { headers: this.headers, timeout: 4500 });
    } catch (e) {
      // prelude 已經用 SubtitleError 分類(例如 timeout / rateLimited)就照傳,唔好降級成 failed
      if (this.isError(e)) throw e;
      throw new SubtitleError("failed", "迅雷 API 請求失敗:" + (this.clean(e && e.message ? e.message : e)).slice(0, 100));
    }

    const status = r && typeof r.status === "number" ? r.status : 0;

    if (status >= 400) {
      throw this.httpError(r, "迅雷 API 回應 HTTP " + status);
    }

    const text = typeof r.text === "string" ? r.text : (typeof r === "string" ? r : "");

    if (!this.clean(text)) {
      throw new SubtitleError("failed", "迅雷 API 回傳空白內容(HTTP " + status + ")");
    }

    try {
      return JSON.parse(text);
    } catch (e) {
      throw new SubtitleError(
        "failed",
        "迅雷 API 回應不是 JSON | 開頭:" + this.clean(text).slice(0, 100)
      );
    }
  },

  // 語言標記:先中文(繁優先於簡),再英文;chi 有歧義,排在英文之前但只在沒有更明確標記時才用。
  // 只在檔名裡找:標記多是 .chs / .cht / 简体 / hant 這類附在片名後的尾綴,
  // 若連片名一起看,"The English Patient" 這類英文片名會被誤判成 en。
  markLang: function (text) {
    const s = String(text == null ? "" : text);
    if (!s) return "";

    // 已知的非中文語言:韓/日/希臘/俄… 明確標記就要當「唔係中文」,唔可以跌落 zh。
    if (/韩语|韓語|日语|日語|korean|japanese|greek|俄语|俄語|russian|法语|法語|french|德语|德語|german|泰语|泰語|thai|西班牙语|西班牙語|spanish|其他|未知语言|未知語言|unknown|other/i.test(s)) {
      return "";
    }

    if (/繁|繁体|繁體|\bcht\b|\btc\b|\bbig5\b|\bhant\b|\bhk\b|zh[ ._-]?(?:tw|hk)/i.test(s)) {
      return "zh-TW";
    }

    if (/简|簡|简体|簡體|\bchs\b|\bsc\b|\bhans\b|zh[ ._-]?(?:cn|sg)/i.test(s)) {
      return "zh-Hans";
    }

    if (/\bchi\b/i.test(s)) return "zh-Hans";

    // 中英/雙語:仍然係中文字幕,但唔算純簡或純繁。
    if (/中英|双英|雙英|双语|雙語|双字|雙字/i.test(s)) return "zh";

    if (/英语|英文|\beng\b|\benglish\b|\besub\b|\ben\b/i.test(s)) return "en";

    return "";
  },

  // simple_name 的格式是 `語言[格式]片名(年份)`:語言在開頭。
  // 只取開頭那段語言前綴來判斷,避免把中文片名本身當成語言標記。
  simpleNameLangPrefix: function (simpleName) {
    const t = this.clean(simpleName);
    if (!t) return "";

    const m = t.match(/^([^\[\]【】()（）]{1,16}?)\s*[\[【]([^\]】]{0,16})[\]】]/);
    if (!m) return "";

    return this.clean(m[1] + " " + m[2]);
  },

  // 檔名尾綴(去掉副檔名後最後一兩個詞),只在這裡找語言標記。
  // 錯誤的方向是安全的:找唔到就留空,最後會 fallback 到中文字幕的籠統 "zh"。
  langSuffix: function (fileName) {
    const stem = this.clean(fileName)
      .replace(/\.[A-Za-z0-9]{1,5}$/, "")
      .replace(/[._\-+&()\[\]【】]+/g, " ")
      .trim();

    if (!stem) return "";

    const parts = stem.split(/\s+/);
    return parts.slice(Math.max(0, parts.length - 2)).join(" ");
  },

  // languages 陣列是主要證據,但實測很多時是 [""] 或語種標錯;
  // 這時看 name / simple_name 上的標記。陣列說中文(簡/繁)就以陣列為準;
  // 檔名有明確中文標記(chs/cht/繁体…)時優先過陣列的 en/未知。
  // 回傳值只會是 zh-TW / zh-Hans / zh / en 其中一個;真係完全未知時,
  // 中文片名用籠統 "zh",純英文檔名用 "en"。
  langCode: function (langs, name, simpleName) {
    const arrMark = this.markLang([].concat(langs || []).join(" "));
    const nameMark = this.markLang(
      this.langSuffix(name) + " " +
      this.langSuffix(simpleName) + " " +
      this.simpleNameLangPrefix(simpleName)
    );

    // 檔名的明確中文標記優先(陣列說英语但檔名 .chs → 以中文為準)。
    if (nameMark === "zh-TW" || nameMark === "zh-Hans") return nameMark;
    if (arrMark === "zh-TW" || arrMark === "zh-Hans") return arrMark;

    if (arrMark === "zh") return "zh";     // 中英/雙語
    if (nameMark === "zh") return "zh";

    if (arrMark === "en") return "en";
    if (nameMark === "en") return "en";

    // 真係未知:有中文片名就當中文,否則純英文字幕。
    if (/[㐀-鿿]/.test(String(name == null ? "" : name))) return "zh";
    return "en";
  },

  // ---- 短名 ----
  // app 只會顯示 candidate.title,下面一行是「語言 · 來源 · 格式」,
  // 所以由 thunder.js 自己把原始的長檔名整理成「片名 年份 集數 語言」。
  // 原始 name 仍然保留喺 entry.rawName,相關度/集數/排序照舊用原始 name 判斷。

  // 技術詞/來源/音軌:見到就代表片名已經結束,亦唔會出現在短名。
  // (max / dv / hd 這類太似片名的單字唔列入,佢哋多數排在年份之後,一樣會被略過。)
  TECH_WORD:
    /^(?:\d{3,4}[pi]|4k|uhd|web|webrip|web-?dl|webdl|blu-?ray|bluray|bdrip|brrip|bdremux|hdtv|dvdrip|remux|x26[45]|h\.?26[45]|hevc|avc|10bits?|8bits?|hdr10|hdr|dolby|sdr|aac|ac3|ddp\d*|dd5|dts|truehd|atmos|flac|amzn|nf|hmax|dsnp|repack|proper|internal|mkv|mp4|ts|hdcam|cam|hd-?rip|hdrip|rip|dl)$/i,

  // 單一語言標記詞(檔名尾綴常見)。
  isLangWord: function (w) {
    return /^(?:chs|cht|chi|eng|english|en|zh(?:[-_](?:cn|sg|tw|hk|hans|hant))?|hans|hant|sc|tc|简|简中|简体|简英双语|简英雙語|繁体|繁體|繁中|繁体中文|繁體中文|繁英双语|繁英雙語|繁|中字|中英|双语|雙語|双字|雙字|国语|國語|粤语|粵語|subs?|sdh|cc)$/i.test(
      String(w == null ? "" : w)
    );
  },

  // 明確的中文/雙語語言標記:片名之後見到就代表片名已經結束;開頭見到就當前綴略過。
  // 中文標記亦可以出現在片名中間(「奥本海默【简英双语】Oppenheimer」),唔會切斷片名。
  STRONG_LANG_WORD:
    /^(?:chs|cht|chi|sc|tc|hans|hant|zh(?:[-_](?:cn|sg|tw|hk|hans|hant))?|简|簡|简中|简體|简体|简英双语|简英雙語|繁英双语|繁英雙語|简英|繁中|繁體|繁体|繁|繁英|中字|中英|双语|雙語|双字|雙字|国语|國語|粤语|粵語|中英双字|中英雙字)$/i,

  // 語言標記裡面出現 CJK 字(简英双语、中英双字、外挂中英字幕):可以出現在片名中間。
  isCjkLangToken: function (p) {
    return /[㐀-鿿]/.test(String(p == null ? "" : p)) && this.isLangWord(p.split(/[-&+]+/)[0]);
  },

  // 拼音/ady 這類是 ad 廣告詞,唔當片名。
  AD_WORD:
    /^(?:pinyin|piny|ady|ad|ads|plug|广告|廣告|推广|推廣|字幕組|字幕组|字幕社|字幕屋)f?$/i,

  isAdWord: function (w) {
    const t = String(w == null ? "" : w).replace(/[^A-Za-z㐀-鿿]/g, "");
    return !!t && this.AD_WORD.test(t);
  },

  // 廣告/字幕組文字:只可以在「括號片段內」或者「片名主體之後」抽走。
  // 片名主體(年份之前的第一段)一個字都唔可以郁 —— 否則「翻译官」「美剧人生」這類真片名
  // 會被廣告詞 strip 食爛(「翻译官」→「官」、「美剧人生」→「人生」)。
  AD_TEXT_RE:
    /pinyin|zoom|(?:中英)?(?:双字|雙字|中字)|字幕组|字幕組|字幕社|字幕屋|超越官翻[！!]?|特效字幕|全特效|臻享|精翻|自研|翻译AI大模型|大模型翻译|大模型|美剧|表现|翻译|字幕|推荐|推薦|首发|首發/gi,

  stripAdText: function (s) {
    const text = String(s == null ? "" : s);

    // 1) 括號片段內一律可以抽廣告詞(【SubCN字幕组 超越官翻！】、[Pinyin])。
    let out = text.replace(
      /([\[【(（])([^\]】)）]{0,120})([\]】)）])/g,
      function (m, open, inner, close) {
        const cleaned = inner.replace(this.AD_TEXT_RE, " ");
        return open + cleaned + close;
      }.bind(this)
    );

    // 2) 片名主體之後(年份或畫質 token 之後)才抽廣告詞。
    //    先切出片名主體:由開頭到第一個年份/畫質/集數 token 為止。
    //    token 之間的分隔符可能是空白、. 或 _:用捕獲式 split 保留分隔符,
    //    咁 head 就可以原樣拼返(唔會整爛 www.xxx.com 這種前綴)。
    const segs = out.split(/([._\s]+)/);
    let cut = segs.length;

    for (let i = 0; i < segs.length; i += 2) {
      const p = segs[i].replace(/^[\[【(（]/, "");
      if (!p) continue;
      if (this.isYearToken(p) || this.isEpisodeToken(p) || this.TECH_WORD.test(p)) {
        cut = i;
        break;
      }
    }

    const head = segs.slice(0, cut).join("");
    const tail = segs.slice(cut).join("");

    out = this.clean(head) + " " + this.clean(tail.replace(this.AD_TEXT_RE, " "));

    return this.clean(out.replace(/[！!。]+/g, " "));
  },

  isStrongLangToken: function (p) {
    const words = String(p == null ? "" : p)
      .split(/[-&+]+/)
      .filter(function (w) {
        return !!w;
      });
    if (!words.length) return false;
    for (let i = 0; i < words.length; i++) {
      if (this.STRONG_LANG_WORD.test(words[i])) return true;
    }
    return false;
  },

  isJunkWord: function (w) {
    const k = String(w == null ? "" : w)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    return !!this.JUNK_WORDS[k];
  },

  // 一個 token(可能帶 -)分類成 title / tech / lang / junk。
  // Eng-Subs、WEB-DL 這種用 - 連住嘅複合詞要逐段判斷。
  tokenKind: function (p) {
    const words = String(p == null ? "" : p)
      .split(/[-&+]+/)
      .filter(function (w) {
        return !!w;
      });

    if (!words.length) return "junk";

    let tech = 0;
    let lang = 0;
    let other = 0;

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      // 先判語言:cht/chs/eng 這些字同時在 JUNK_WORDS,唔可以先當垃圾,
      // 否則檔名開頭的 CHT-ENG 會被當成技術詞,連片名一齊被切走。
      if (this.isLangWord(w) || this.isAdWord(w)) lang++;
      else if (this.isJunkWord(w) || this.TECH_WORD.test(w)) tech++;
      else other++;
    }

    if (other > 0) return "title";
    if (lang > 0 && tech === 0) return "lang";
    if (tech > 0 && lang === 0) return "tech";
    return "tech";
  },

  // 迅雷 API 的隨機 session id:大小寫+數字混雜,7 個字以上(VP7HE / funDLSxUFTJA1)。
  // 純大寫的片名(OPPENHEIMER)或者普通英文字都唔會有大小寫混雜。
  isSessionId: function (p) {
    const t = String(p == null ? "" : p);
    if (!/^[A-Za-z0-9]{7,}$/.test(t)) return false;
    if (!(/[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t))) return false;
    return !/^(?:[A-Z][a-z]+)+$/.test(t);
  },

  // 「似 id」的 token:英數混合含有數字,4 個字以上(VP7HE、LGkj6g5jilCiZhniMXA1)。
  // 單獨一個唔夠證據去刪(Se7en 這種真片名),連續兩個先當係迅雷的 session id。
  isIdLike: function (p) {
    const t = String(p == null ? "" : p);
    if (!/^[A-Za-z0-9]{4,}$/.test(t)) return false;
    if (!/[A-Za-z]/.test(t)) return false; // 純數字(年份)唔算 id
    // 全大寫加數字(VP7HE、N4B1L):真片名極少這樣寫,而技術詞(HEVC、H264)已另行判斷。
    if (/^[A-Z0-9]+$/.test(t)) return true;
    if (/\d/.test(t)) return true;
    // 冇母音又大小寫夾雜的短串(HVzHhb)同樣唔似真字。
    return /[a-z]/.test(t) && /[A-Z]/.test(t) && !/[aeiouy]/i.test(t);
  },

  // 年份 token:4 位數字開頭(2023、2023-zh-CN)。
  isYearToken: function (p) {
    return !!(p && /^(?:19|20)\d{2}(?:\b|$)/.test(p));
  },

  // 集數 token:S01E01 / S01E01E02 / S01E01-E03 / S01 / E01 / EP02 / 1x02 / 第2集 / [02] / 01 尾綴。
  isEpisodeToken: function (p) {
    return !!(
      p &&
      /^(?:S\d{1,2}[ ._-]?E\d{1,3}(?:[ ._-]?(?:E|-E?)\d{1,3})*|S\d{1,2}|E\d{1,3}|EP?[ ._-]?\d{1,3}|\d{1,2}x\d{1,3}|第[0-9一二三四五六七八九十百]{1,4}[集期话話]|\[\d{1,2}\]|\d{1,3}-\d{1,3})$/i.test(p)
    );
  },

  // 檔名裡有冇「明確的 season 標記」(S02 / Season 2 / 2x01)。
  explicitSeason: function (name) {
    const t = String(name == null ? "" : name);

    let m = t.match(/\bS(\d{1,2})(?:[ ._-]?E\d{1,3}|\b)/i);
    if (m) return this.toInt(m[1]);

    m = t.match(/\bSeason[ ._-]?(\d{1,2})\b/i);
    if (m) return this.toInt(m[1]);

    m = t.match(/\b(\d{1,2})x\d{1,3}\b/i);
    if (m) return this.toInt(m[1]);

    return null;
  },

  // 由 SxxExx / SxxExxExx / SxxExx-Eyy / Sxx.Eyy / Exx 抽出集數。
  // 回傳 { season, episodes:[...], loose:bool } 或 null。
  parseEpisode: function (name) {
    const t = String(name == null ? "" : name);
    if (!t) return null;

    // S01E01E02 / S01E01-E03 / S01E01.E02
    let m = t.match(/\bS(\d{1,2})[ ._-]?E(\d{1,3})((?:[ ._-]?(?:E|-E?)\d{1,3})*)/i);
    if (m) {
      const season = this.toInt(m[1]);
      const eps = [this.toInt(m[2])];
      const rest = m[3] || "";
      const re = /(?:E|-E?)(\d{1,3})/gi;
      let mm;
      while ((mm = re.exec(rest))) eps.push(this.toInt(mm[1]));

      // 範圍 S01E01-E03:中間有 -
      if (/^\s*-/.test(rest) && eps.length === 2 && eps[0] !== null && eps[1] !== null) {
        const lo = Math.min(eps[0], eps[1]);
        const hi = Math.max(eps[0], eps[1]);
        const range = [];
        for (let x = lo; x <= hi && x - lo < 20; x++) range.push(x);
        return { season: season, episodes: range, loose: false };
      }

      return { season: season, episodes: eps, loose: false };
    }

    // S02.EP01 / S02-EP01
    m = t.match(/\bS(\d{1,2})[ ._-]*EP?[ ._-]?0*(\d{1,3})(?!\d)/i);
    if (m) return { season: this.toInt(m[1]), episodes: [this.toInt(m[2])], loose: false };

    // Season 2 Episode 01 / Season.2.E01
    m = t.match(/\bSeason[ ._-]?(\d{1,2})[ ._-]*(?:Episode|Ep?)[ ._-]?(\d{1,3})\b/i);
    if (m) return { season: this.toInt(m[1]), episodes: [this.toInt(m[2])], loose: false };

    // 1x02
    m = t.match(/\b(\d{1,2})x(\d{1,3})\b/i);
    if (m) return { season: this.toInt(m[1]), episodes: [this.toInt(m[2])], loose: false };

    // 第2集
    m = t.match(/第\s*(\d{1,3})\s*[集期话話]/);
    if (m) return { season: null, episodes: [this.toInt(m[1])], loose: false };

    // 第N集(中文數字)
    m = t.match(/第\s*([一二三四五六七八九十]+)\s*[集期话話]/);
    if (m) return { season: null, episodes: [this.cnNum(m[1])], loose: false };

    // [02]
    m = t.match(/\[(\d{1,2})\]/);
    if (m) return { season: null, episodes: [this.toInt(m[1])], loose: false };

    // 尾綴:三体-01 / 三体01 / 绝命毒师1-01(最後一段 1-01 當 season-episode)。
    // 只看去掉副檔名的 stem,避免把 5.1 / 2.0 這類音軌版本號當集數。
    const stem = this.clean(t.replace(/\.[A-Za-z0-9]{1,5}$/, ""));

    m = stem.match(/(?:^|[-_\s㐀-鿿])(\d{1,2})-(\d{1,3})$/);
    if (m) return { season: this.toInt(m[1]), episodes: [this.toInt(m[2])], loose: false };

    // 三体-01 / 三体01:數字前面要係 - _ 空白 或中文字(唔可以係 . ,否則會撞 5.1)。
    // 只認 2 位以上(01 / 001)的尾綴數字:單一個位數(流浪地球1)多數係片名本身,
    // 唔可以當集數,否則電影會被誤判成 E01。
    m = stem.match(/(?:^|[-_\s㐀-鿿])0*(\d{2,3})$/);
    if (m) {
      const n = this.toInt(m[1]);
      // 避免把 2160 / 1080 這類畫質當集數
      if (n !== null && n > 0 && n < 200) return { season: null, episodes: [n], loose: true };
    }

    // 寬鬆的 E02 / EP02
    m = t.match(/\bEP?(?:[ ._-])?0*(\d{1,3})(?!\d)/i);
    if (m) return { season: null, episodes: [this.toInt(m[1])], loose: true };

    return null;
  },

  cnNum: function (s) {
    const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    const t = String(s == null ? "" : s);
    if (!t) return null;
    if (t === "十") return 10;
    if (t[0] === "十") return 10 + (map[t[1]] || 0);
    if (t.indexOf("十") > 0) {
      const tens = map[t[0]] || 0;
      const ones = t[2] ? map[t[2]] || 0 : 0;
      return tens * 10 + ones;
    }
    return map[t] || null;
  },

  // 主副標題用 SxxExx / 第N集;寬鬆的 E02 / EP02 / 尾綴數字只在前者都不中時才用。
  // 檔名有明確 season 標記(S02 / Season 2 / 2x01)時,season 一定要相符,
  // 唔可以跌落 loose 分支放行錯季字幕。
  matchesEpisode: function (name, season, episode) {
    const s = this.toInt(season);
    const e = this.toInt(episode);
    const text = String(name == null ? "" : name);
    if (!text || s === null || e === null) return false;

    const parsed = this.parseEpisode(text);
    if (!parsed) return false;

    // 明確 season 標記:一定要相符
    const explicit = this.explicitSeason(text);

    if (parsed.season !== null) {
      return parsed.season === s && parsed.episodes.indexOf(e) !== -1;
    }

    // 明確 season 標記(S02 / Season 2 / 2x01)但 parseEpisode 冇抓到 season:
    // 代表檔名有 season 資訊但集數格式唔標準,唔可以跌落 loose 放行。
    if (explicit !== null) return explicit === s && parsed.episodes.indexOf(e) !== -1;

    // 冇 season 資訊:只要集數相符即可。
    return parsed.episodes.indexOf(e) !== -1;
  },

  // 結果名有冇任何一種集數標記(SxxExx、1x02、EP02、第2集、[02]、尾綴 -01)。
  // 同 matchesEpisode 唔同:呢個只問「有冇」,唔問「對唔對」。
  // 用途係分辨「劇集結果」同「完全冇集數的電影結果」,唔可以太寬鬆,
  // 否則電影檔名會被誤判成錯集而剔走。[02] 只認 1-2 位數字,避免 [720] / [1080] 這類畫質。
  EPISODE_MARK:
    /\bS\d{1,2}[ ._-]*E\d{1,3}(?:[ ._-]?(?:E|-E?)\d{1,3})*\b|\bSeason[ ._-]?\d{1,2}\b|\b\d{1,2}x\d{1,3}\b|\bEP?(?:[ ._-])?\d{1,3}(?!\d)|第\s*[0-9一二三四五六七八九十]+\s*[集期话話]|\[\d{1,2}\]/i,

  hasEpisodeMark: function (name) {
    const t = String(name == null ? "" : name);
    if (!t) return false;
    if (this.EPISODE_MARK.test(t)) return true;

    // 尾綴集數:三体-01 / 三体01 / 绝命毒师1-01。
    // 先剝走副檔名同技術詞(5.1 / 7.1 / 2160p),避免音軌/畫質被當集數。
    const stem = this.clean(
      t.replace(/\.[A-Za-z0-9]{1,5}$/, "")
        .replace(/\b(?:DTS|TrueHD|AAC|DD|AC3|DDP|Atmos|MA)[ ._-]*\d(?:[ ._-]\d)?\b/gi, " ")
        .replace(/\b\d{3,4}[pi]\b/gi, " ")
    );

    return (
      /(?:^|[-_\s㐀-鿿])\d{1,2}-\d{1,3}$/.test(stem) ||
      /(?:^|[-_\s㐀-鿿])0*\d{2,3}$/.test(stem)
    );
  },

  // 網站/壓製組前綴,睇落似就唔要:[zmk.pw]、【YTS】、@someone、www.xxx.com。
  looksLikeSite: function (s) {
    const t = this.clean(s);
    if (!t) return false;

    if (/\.(?:com|net|org|pw|gg|bz|tv|cc|me|info|xyz|top|vip|cn|io|la|ws)\b/i.test(t)) {
      return true;
    }
    if (/^www\b/i.test(t)) return true;

    const words = t.split(/[^A-Za-z0-9]+/).filter(function (w) {
      return !!w;
    });
    if (!words.length) return false;

    for (let i = 0; i < words.length; i++) {
      if (!this.isJunkWord(words[i])) return false;
    }
    return true;
  },

  // 一段文字有冇「真片名字」:中文字,或者非語言/非技術的英文字。
  // 用嚟決定一個 [] 標記係壓製組/廣告(【SubCN字幕组 超越官翻！】、CHS-ENG)
  // 定係真片名的一部分(【繁】Oppenheimer 這種標記反而冇真片名)。
  hasTitleWord: function (s) {
    const words = String(s == null ? "" : s).split(/[^A-Za-z0-9㐀-鿿]+/);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w) continue;
      if (/[㐀-鿿]/.test(w)) {
        if (!this.isJunkWord(w) && !this.STRONG_LANG_WORD.test(w)) return true;
        continue;
      }
      if (this.isLangWord(w) || this.isJunkWord(w) || this.TECH_WORD.test(w)) continue;
      if (w.length >= 2) return true;
    }
    return false;
  },

  // 壓製組/字幕組標記(【SubCN字幕组】、[IAMX版]):係組名,唔係片名。
  GROUP_TAG:
    /字幕|字幕组|字幕組|组|組|官翻|版|压制|壓制|发布|發佈|^(?:sub|team|group|cn|tw|hk|bt|pt)[a-z0-9]*$/i,

  looksLikeGroupTag: function (s) {
    return this.GROUP_TAG.test(this.clean(s));
  },

  stripPrefixJunk: function (s) {
    let out = this.clean(s);

    for (let guard = 0; guard < 10; guard++) {
      // 開頭連續的隨機 session id(VP7HE_HVzHhb_funDLSxUFTJA1_…):迅雷 API 的前綴雜訊。
      // 可能分成幾個 token(VP7HE / HVzHhb / …),逐個去。
      let m = out.match(/^[A-Za-z0-9]{6,}[ ._-]+(?=[^ ])/);
      if (m && this.isSessionId(m[0].replace(/[ ._-]+$/, ""))) {
        out = out.slice(m[0].length);
        continue;
      }

      m = out.match(/^[\[【(（]([^\]】)）]{0,80})[\]】)）]\s*([-_]?\s*)?/);
      if (m && (this.looksLikeSite(m[1]) || this.looksLikeGroupTag(m[1]))) {
        out = out.slice(m[0].length);
        continue;
      }

      m = out.match(/^@[A-Za-z0-9_.\-]{1,50}\s+([-_]?\s*)?/);
      if (m) {
        out = out.slice(m[0].length);
        continue;
      }

      m = out.match(/^(?:https?:\/\/)?(?:www\.)?[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+\.(?:com|net|org|pw|gg|bz|tv|cc|me|info|xyz|top|vip|cn|io|la|ws)\s*[-_ ]*/i);
      if (m) {
        out = out.slice(m[0].length);
        continue;
      }

      break;
    }

    return this.clean(out);
  },

  // URL 編碼:連續 decode 最多 2 次(應對 double-encoded);解唔到就用原名。
  decodeName: function (raw) {
    let out = String(raw == null ? "" : raw);

    for (let i = 0; i < 2; i++) {
      if (!/%[0-9A-Fa-f]{2}/.test(out)) break;

      const before = out;
      try {
        out = decodeURIComponent(out);
      } catch (e) {
        out = before;
        break;
      }

      if (out === before) break;
    }

    return out;
  },

  // 由檔名尾綴判斷顯示用的中文語言標籤:繁體優先。只在 langCode 給唔到明確答案時用,
  // entry.language 同排序仍然用 langCode 的結果。
  displayLangFromTail: function (tail) {
    const s = String(tail == null ? "" : tail);
    if (/繁|繁体|繁體|繁体字|\bcht\b|\btc\b|\bbig5\b|\bhant\b|\bhk\b|zh[ ._-]?(?:tw|hk)/i.test(s)) return "繁";
    if (/简|簡|简体|簡體|\bchs\b|\bsc\b|\bhans\b|zh[ ._-]?(?:cn|sg)|\bzh(?![a-z])/i.test(s)) return "简";
    return "";
  },

  // parts[i..] 有冇另一個 4 位年份 token(用嚟判斷開頭 1917/2012 係片名)。
  hasLaterYear: function (parts, from) {
    for (let i = from; i < parts.length; i++) {
      if (/^(?:19|20)\d{2}$/.test(parts[i])) return true;
      // 見到畫質/技術詞就代表年份已經過咗,唔再搵。
      if (this.TECH_WORD.test(parts[i])) return false;
    }
    return false;
  },

  // 顯示用短名。languages / name / simpleName 只用嚟決定語言標籤(沿用 langCode)。
  displayTitle: function (name, languages, simpleName) {
    const raw = String(name == null ? "" : name);
    const decoded = this.decodeName(raw);

    // 1) 去副檔名  2) 去網站/壓製組前綴、廣告字幕組字句  3) . 和 _ 變空格
    // 4) 去拆開成幾個 token 的 session id  5) 去重複下載的 (1) 尾綴
    const stem = this.clean(decoded.replace(/\s*\.(?:srt|ass|ssa|vtt|sub)\s*$/i, ""));
    const base = this.clean(
      this.stripPrefixJunk(this.stripAdText(stem))
        .replace(/[._]+/g, " ")
        .replace(/[【】\[\]()（）{}<>]/g, " ")
        .replace(/(?: |^)[A-Za-z0-9]{6,}(?=[ ])/g, function (m, offset, all) {
          const word = m.trim();
          return this.isSessionId(word) ? " " : m;
        }.bind(this))
        .replace(/[ ]\d{1,2}$/, " ")
    );

    const fallback = this.clean(base).slice(0, 60);

    if (!base) {
      const justDecoded = this.clean(decoded).slice(0, 60);
      return justDecoded || raw.slice(0, 60);
    }

    const parts = base.split(/\s+/).filter(function (p) {
      return !!p;
    });

    // [02] 這種方括號集數:上面已經把 [] 變成空格,所以先記住原始 stem 裡的方括號集數,
    // 冇其他集數標記時就用它,保證 displayTitle 保留集數。
    let bracketEp = "";
    const bm = this.clean(decoded).match(/\[(\d{1,2})\]/);
    if (bm) bracketEp = "E" + this.pad2(bm[1]);

    // 連續 2 個以上 id-like token 才算 session id(避免誤刪 Se7en 這種真片名)。
    const idIdx = {};
    for (let i = 0; i < parts.length; i++) {
      if (!this.isIdLike(parts[i])) continue;
      const prev = i > 0 && this.isIdLike(parts[i - 1]);
      const next = i + 1 < parts.length && this.isIdLike(parts[i + 1]);
      // 開頭全大寫+數字(VP7HE)幾乎一定係迅雷的 session id 前綴;Se7en 有細楷,唔會被誤刪。
      const leadingId = i === 0 && /^[A-Z0-9]+$/.test(parts[i]);
      if (prev || next || leadingId || this.isSessionId(parts[i])) idIdx[i] = true;
    }

    const titleWords = [];
    let year = "";
    let ep = "";
    let ended = false;

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];

      if (this.isYearToken(p)) {
        // 片名本身含 4 位數字(1917 / 2012):第一個 token 就係 19xx/20xx,
        // 而且後面仲有另一個年份時,第一個當片名保留,第二個才是年份。
        const looksLikeTitleYear =
          i === 0 && /^(?:19|20)\d{2}$/.test(p) && this.hasLaterYear(parts, i + 1);

        if (looksLikeTitleYear) {
          titleWords.push(p);
          continue;
        }

        if (!year) year = p.slice(0, 4);
        ended = true;
        continue;
      }

      if (this.isEpisodeToken(p)) {
        if (!ep) {
          // S01 + E01 分開兩個 token 時合併。
          const s = p.match(/^S(\d{1,2})$/i);
          const nxt = parts[i + 1];
          const em = nxt && nxt.match(/^E(\d{1,3})$/i);

          if (s && em) {
            ep = "S" + this.pad2(s[1]) + "E" + this.pad2(em[1]);
            i++;
          } else if (/^S\d{1,2}[ ._-]?E\d{1,3}(?:[ ._-]?(?:E|-E?)\d{1,3})*$/i.test(p)) {
            // S01E01 / S01E01E02 / S01E01-E03:保留多集/範圍,唔好只取第一集。
            const m = p.match(/^S(\d{1,2})[ ._-]?(E.*)$/i);
            ep = "S" + this.pad2(m[1]) + m[2].replace(/[ ._]+/g, "").toUpperCase();
          } else if (/^S\d{1,2}$/i.test(p)) {
            ep = p.toUpperCase();
          } else if (/^\d{1,2}x\d{1,3}$/i.test(p)) {
            ep = p;
          } else if (/^EP?[ ._-]?\d{1,3}$/i.test(p)) {
            const m = p.match(/^EP?[ ._-]?(\d{1,3})$/i);
            ep = "EP" + this.pad2(m[1]);
          } else {
            ep = p;
          }
        }
        ended = true;
        continue;
      }

      // 孤立數字:只刪「年份之前、且位於片名第一個詞之前」的重複下載雜訊
      // (「1 Oppenheimer…」、「(1)」)。片名內部的數字(Toy Story 2、John Wick 4)
      // 要保留 —— 否則續集編號會被當雜訊刪走。
      if (/^\d{1,2}$/.test(p)) {
        if (!year && !titleWords.length) continue;
        if (ended) continue;
        titleWords.push(p);
        continue;
      }

      // 途中的 session id(冇喺 stripPrefixJunk 處理到的位置)。
      if (idIdx[i]) continue;

      // 未出現年份/集數之前的簡體/繁體標記(「[IAMX版]」「【简英双语】」)是標記,唔係片名。
      if (/^[简簡繁]$/.test(p) || /[版组組]$/.test(p)) continue;

      const kind = this.tokenKind(p);

      if (kind === "tech") {
        ended = true;
        continue;
      }

      if (kind === "lang") {
        // 語言標記通常係尾綴;但片名本身可能含英文詞(The English Patient)。
        // 未有年份/畫質/明確中文標記之前,普通英文字(English、Chinese)保留做片名;
        // 明確中文標記(chs/繁体/中字…)或者片名已結束之後就一律當語言標記略過。
        const strong = this.isStrongLangToken(p);

        if (!ended && !strong && !this.isJunkWord(p)) {
          titleWords.push(p);
          continue;
        }

        // 夾喺片名中間的中文語言標記(<片名>【简英双语】<英文片名>):略過,唔切斷片名。
        if (this.isCjkLangToken(p) || this.isStrongLangToken(p)) continue;

        // 排喺片名最前面嘅語言標記(CHT-ENG.xxx、简体.xxx)係前綴,略過但唔當片名已結束;
        // 片名之後出現嘅先係真正的尾綴。
        if (!ended && !titleWords.length) continue;

        ended = true;
        continue;
      }

      if (kind === "junk") continue;

      if (!ended) {
        const w = p.replace(/^[~+|\\/,;:'"!?@#$%^*=<]+|[~+|\\/,;:'"!?@#$%^*=>]+$/g, "");
        if (w) titleWords.push(w);
      }
    }

    // 去標題尾部的壓製組/站名:Movie-GROUP(全大寫或數字尾綴)、JUNK 字、
    // 以及 append 喺片名後、冇空格的中文附註(「SAMARITAN中英字幕」)。
    let guard = 0;
    while (titleWords.length > 1 && guard++ < 4) {
      const last = titleWords[titleWords.length - 1];
      const g = last.match(/^.+-(.+)$/);

      if (this.isJunkWord(last) || (g && /^[A-Z0-9]{2,}$/.test(g[1]))) {
        titleWords.pop();
        continue;
      }

      if (/[㐀-鿿]/.test(last)) {
        const trimmed = last.replace(
          /(?:中英字幕|中文字幕|英文外挂|外挂中英字幕|外挂字幕|内嵌字幕|简英双语|简英雙語|简中|繁中|中字|中英|双语|雙語|\d{1,3}[pP]|字幕)+$|中英字幕.*$/,
          ""
        );

        if (trimmed !== last) {
          if (trimmed) titleWords[titleWords.length - 1] = trimmed;
          else titleWords.pop();
          continue;
        }
      }

      break;
    }

    while (titleWords.length > 1 && this.isJunkWord(titleWords[0])) titleWords.shift();

    // [02] 集數:上面 [] 已變成空格,可能被當成片名尾部的孤立數字。收回做集數。
    if (bracketEp) {
      const last = titleWords[titleWords.length - 1];
      if (last && /^\d{1,2}$/.test(last) && "E" + this.pad2(last) === bracketEp) titleWords.pop();
      if (!ep) ep = bracketEp;
    }

    // 其他尾綴集數(三体-01、第1集)如果上面冇抽到,用 parseEpisode 補返,
    // 保證 displayTitle 保留集數。
    if (!ep) {
      const pe = this.parseEpisode(decoded);
      if (pe && pe.episodes.length && pe.episodes[0] !== null) {
        const n = pe.episodes[0];
        ep = pe.season !== null ? "S" + this.pad2(pe.season) + "E" + this.pad2(n) : "E" + this.pad2(n);
      }
    }

    // 尾綴集數(三体-01、绝命毒师1-01)如果留在片名尾,會同後面顯示的集數重複。
    // 只有當尾段數字同 parseEpisode 抽到的集數一致時才剝走,唔會誤傷片名。
    if (ep && titleWords.length >= 1) {
      const last = titleWords[titleWords.length - 1];
      const tm = last.match(/^(.*?)[-_.]?(\d{1,2})[-_.](\d{1,3})$/);
      if (tm && tm[1]) {
        const s2 = this.toInt(tm[2]);
        const e2 = this.toInt(tm[3]);
        if ((s2 === null || ep.indexOf("S" + this.pad2(s2)) !== -1) && ep.indexOf("E" + this.pad2(e2)) !== -1) {
          titleWords[titleWords.length - 1] = tm[1];
        }
      } else {
        const nm = last.match(/^(.*?[^\d])[-_.]?0*(\d{2,3})$/);
        if (nm && nm[1] && ep.indexOf("E" + this.pad2(nm[2])) !== -1) {
          titleWords[titleWords.length - 1] = nm[1].replace(/[-_.]+$/, "");
        }
      }
    }

    const titleText = this.clean(titleWords.join(" "));

    if (!titleText) return fallback;

    const tail = this.langSuffix(name) + " " + this.langSuffix(simpleName);

    // langCode 的「en」也可能是中英雙語檔(例如尾綴 .zh-en);只回籠統「zh」時,
    // 檔名尾可能有 chs/繁体 這類明確標記。兩者都只在顯示層調整,
    // entry.language 同排序仍然用 langCode 的原結果。
    let code = this.langCode(languages, name, simpleName);
    if (code === "zh" || code === "en") {
      const shown = this.displayLangFromTail(tail);
      if (shown === "繁") code = "zh-TW";
      else if (shown === "简") code = "zh-Hans";
    }

    let langLabel = "";
    if (code === "zh-Hans") langLabel = "简";
    else if (code === "zh-TW") langLabel = "繁";
    else if (code === "en") langLabel = "EN";

    return this.clean([titleText, year, ep, langLabel].filter(function (x) {
      return !!x;
    }).join(" ")).slice(0, 100);
  },

  buildQuery: function (title, season, episode) {
    let q = this.clean(title);

    if (season !== null && season !== undefined && episode !== null && episode !== undefined) {
      q += " S" + this.pad2(season) + "E" + this.pad2(episode);
    }

    return q;
  },

  // 只用長度 > 1 的字詞;中文片名照原字保留,用 substring 比對。
  tokensOf: function (title) {
    return this.clean(title)
      .split(/\s+/)
      .filter(function (t) {
        return t.length > 1;
      });
  },

  // simple_name 是 `語言[格式]片名(年份)` 格式:相關度只睇片名部分,
  // 唔可以連「简体[SRT]」這種前綴一起比對。剝掉開頭的 `語言[格式]`。
  stripSimpleNamePrefix: function (simpleName) {
    const t = this.clean(simpleName);
    if (!t) return "";
    return this.clean(t.replace(/^[^\[\]【】()（）]{1,16}?\s*[\[【][^\]】]{0,16}[\]】]\s*/, ""));
  },

  relevant: function (name, tokens, year, alias) {
    if (!tokens || !tokens.length) return true;

    const cands = [String(name == null ? "" : name)];
    const dec = this.decodeName(name);
    if (dec !== cands[0]) cands.push(dec);

    if (alias) {
      const simple = this.stripSimpleNamePrefix(alias);
      if (simple) cands.push(simple);
    }

    let hit = false;

    for (let c = 0; c < cands.length && !hit; c++) {
      const lower = cands[c].toLowerCase();
      const noSpace = lower.replace(/\s+/g, "");
      let all = true;

      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i].toLowerCase();
        if (lower.indexOf(t) === -1 && noSpace.indexOf(t.replace(/\s+/g, "")) === -1) {
          all = false;
          break;
        }
      }

      if (all) hit = true;
    }

    // 英文 tokens 對中文檔名:API 自己回的 simple_name 帶中文片名,
    // 而檔名本身又含這個中文片名(「[DBD-Raws][奥本海默]…」)時,同一套片無疑。
    // simple_name 冇 `語言[格式]` 前綴(即只係原始檔名)時唔用,避免自己同自己比對。
    const simpleTitle = alias ? this.stripSimpleNamePrefix(alias) : "";

    if (!hit && simpleTitle && simpleTitle !== this.clean(name)) {
      const aliasTitle = this.clean(
        simpleTitle
          .replace(/[（(]\s*(?:19|20)\d{2}\s*[)）]\s*$/, "")
          .replace(/[\[\]【】()（）]/g, " ")
      );

      if (aliasTitle.length >= 2) {
        const plainName = String(name == null ? "" : name).replace(/[._\-+\[\]【】()（）]/g, "").toLowerCase();
        const plainAlias = aliasTitle.replace(/\s+/g, "").toLowerCase();
        if (plainName.indexOf(plainAlias) !== -1) hit = true;
      }
    }

    if (!hit) return false;

    if (year !== null && year !== undefined) {
      let found = String(name == null ? "" : name).match(/\b(?:19|20)\d{2}\b/g) || [];
      if (!found.length && alias) {
        found = this.stripSimpleNamePrefix(alias).match(/\b(?:19|20)\d{2}\b/g) || [];
      }
      if (found.length) {
        let ok = false;
        for (let i = 0; i < found.length; i++) {
          if (Math.abs(parseInt(found[i], 10) - year) <= 1) {
            ok = true;
            break;
          }
        }
        if (!ok) return false;
      }
    }

    return true;
  },

  // 從一段名字(本地檔名,或 API 回的 name / simple_name)抽出英文/羅馬字片名。
  // 只用字串本身有的字,不自行幻想別名;年份、集數碼(S01E01 / 1x02)、
  // 畫質/來源標籤都算片名結束。API 偶爾回 URI 編碼過的名字,先解回原文。
  englishFromName: function (name, title) {
    let raw = this.clean(name);
    if (!raw) return "";

    if (/%[0-9A-Fa-f]{2}/.test(raw)) {
      const before = raw;
      try {
        raw = decodeURIComponent(raw);
      } catch (e) {
        raw = before;
      }
      // 解不掉的殘留 %XX 直接當分隔符,至少保住英文部分
      raw = raw.replace(/%[0-9A-Fa-f]{2}/g, " ");
    }

    if (!/[A-Za-z]/.test(raw)) return "";

    const stem = raw
      .replace(/\.[A-Za-z0-9]{1,5}$/, "") // 副檔名
      .replace(/\[[^\]]*\]|【[^】]*】/g, " ") // [zmk.pw] / [YTS.GG - YTS.BZ] 這類站名/壓制組
      .replace(/[._]+/g, " ")
      .replace(/[(){}<>~+&|\\/,;:'"!?@#$%^*=]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!stem) return "";

    const parts = stem.split(" ");
    const out = [];

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;

      if (/^(?:19|20)\d{2}$/.test(p)) break;
      if (/^S\d{1,2}(?:E\d{1,3})?$/i.test(p)) break;
      if (/^\d{1,2}x\d{1,3}$/i.test(p)) break;
      if (this.RELEASE_TAG.test(p)) break;
      if (/[぀-ヿ㐀-鿿가-힯]/.test(p)) continue;
      if (!/[A-Za-z]/.test(p)) continue;

      out.push(p);
    }

    const q = this.clean(out.join(" "));
    if (!q || !/[A-Za-z]{3,}/.test(q)) return "";

    const norm = function (x) {
      return String(x || "").replace(/\s+/g, "").toLowerCase();
    };

    if (norm(q) === norm(title)) return "";

    return q;
  },

  englishFromFileName: function (fileName, title) {
    return this.englishFromName(fileName, title);
  },

  // 亂名/站名清單:這些字不算是片名的一部分。
  JUNK_WORDS: {
    yts: 1, yify: 1, gg: 1, bz: 1, www: 1, com: 1, net: 1, org: 1, pw: 1,
    zmk: 1, chs: 1, cht: 1, chi: 1, eng: 1, sub: 1, subs: 1, srt: 1, ass: 1,
    track: 1, tmdbid: 1, proper: 1, repack: 1
  },

  // 由 API 回傳的英文名抽候選 query 時,要比數字體檔名更嚴格:
  // 至少 2 個字詞(或者一個 ≥5 字母的單字,例如 Oppenheimer),
  // 其中至少 2 個是有意義的字,避免抽出 "YTS GG" 這種垃圾 query。
  usableEnglish: function (q) {
    const words = this.clean(q).split(/\s+/).filter(function (w) {
      return !!w;
    });
    if (!words.length) return false;

    const alpha = this.clean(q).replace(/[^A-Za-z]/g, "");
    if (alpha.length < 3) return false;

    const first = words[0].replace(/[^A-Za-z]/g, "");
    if (first.length < 2) return false;

    let real = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i].toLowerCase().replace(/[^a-z]/g, "");
      if (w && w.length >= 2 && !this.JUNK_WORDS[w]) real++;
    }

    if (words.length >= 2) return real >= 2;
    return alpha.length >= 5 && real === 1;
  },

  // 從 API 自己回的原始 list 抽一個英文 query(即所謂第三條退搜路徑)。
  // 中文片名常常只搜回英文檔名(languages 也是空),舊版要求中文每個字詞都出現在
  // 檔名裡,結果全被剔走。這裡改為信任 API:它回了什麼英文名,就用那個名字再搜。
  // 逐條看 name / simple_name,取第一條合格的;同一個名字不重複用。
  englishFromList: function (list, title) {
    if (!Array.isArray(list)) return "";

    const seen = {};

    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it) continue;

      const names = [it.name, it.simple_name];

      for (let j = 0; j < names.length; j++) {
        const cand = this.englishFromName(names[j], title);
        if (!cand) continue;
        if (!this.usableEnglish(cand)) continue;

        const norm = cand.replace(/\s+/g, "").toLowerCase();
        if (seen[norm]) continue;
        seen[norm] = true;

        return cand;
      }
    }

    return "";
  },

  // 由 API 的原始 list 套用 格式/相關度/集數 過濾 -> 去重 -> 集數正確在前。
  // 抽出來獨立成一個 sync function:同一份 list 可以用唔同 tokens 再過濾一次,
  // 唔需要為第二次過濾再打一次網絡(query 預算係硬上限 2)。
  //
  // opts.relaxEpisode(預設 false):
  //   正常劇集搜尋時,冇集數標記的結果要剔(唔可以混入電影字幕)。
  //   只有「帶集數的第一條 query 失敗、改用去集數 query」時才放寬:
  //   冇任何集數標記的結果保留(當它是電影字幕),但排在「集數正確」的結果之後。
  filterList: function (list, opts) {
    const tokens = (opts && opts.tokens) || [];
    const year = !opts || opts.year === null || opts.year === undefined ? null : opts.year;
    const hasEp = !!(opts && opts.hasEp);
    const relax = !!(opts && opts.relaxEpisode);
    const season = opts ? opts.season : null;
    const episode = opts ? opts.episode : null;

    const results = [];   // 集數正確(或者冇集數要求)
    const relaxed = [];   // relaxEpisode 模式下,完全冇集數標記的結果(排在 results 之後)
    const seen = {};

    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it) continue;

      const link = it.url || it.surl;
      if (!link) continue;

      const ext = String(
        it.ext || (String(link).match(/\.(\w{2,4})(?:\?|$)/) || [])[1] || "srt"
      ).toLowerCase();

      if (!this.SUB_EXT.test(ext)) continue;

      const name = this.clean(it.name || it.extra_name || "");
      if (!name) continue;

      // 相關度:片名每個字詞都要出現在 name / decodeName(name) / simple_name 任何一個。
      if (tokens.length && !this.relevant(name, tokens, year, it.simple_name)) continue;

      // 集數:有 season + episode 時,檔名要帶對應集數。
      // relaxEpisode 模式下,完全冇集數標記的結果當電影字幕保留,但排在後面。
      let isRelaxed = false;

      if (hasEp) {
        if (this.matchesEpisode(name, season, episode)) {
          // 集數正確,正常保留
        } else if (relax && !this.hasEpisodeMark(name)) {
          isRelaxed = true;
        } else {
          continue;
        }
      }

      // 去重:normalize(rawName) + ext + language。同一個字幕重複上架很多,
      // 但唔可以令結果少過 MIN_RESULTS;太薄時退回「只對完全相同 rawName 去重」。
      const language = this.langCode(it.languages, name, it.simple_name);
      const normKey = this.clean(name).toLowerCase() + "|" + ext + "|" + language;
      const rawKey = this.clean(name).toLowerCase();

      const entry = {
        id: String(link),
        title: this.displayTitle(name, it.languages, it.simple_name),
        rawName: name,
        language: language,
        format: ext,
        forced: false,
        hearingImpaired: false,
        // relax 保留的「冇集數標記」結果唔應該帶住 hint 的 season/episode。
        season: hasEp && !isRelaxed ? season : null,
        episode: hasEp && !isRelaxed ? episode : null,
        url: String(link),
        _normKey: normKey,
        _rawKey: rawKey
      };

      if (isRelaxed) relaxed.push(entry);
      else results.push(entry);
    }

    const all = results.concat(relaxed);

    const dedupe = function (keyFn) {
      const out = [];
      const s = {};
      for (let i = 0; i < all.length; i++) {
        const k = keyFn(all[i]);
        if (s[k]) continue;
        s[k] = true;
        out.push(all[i]);
      }
      return out;
    };

    let kept = dedupe(function (e) {
      return e._normKey;
    });

    // 唔可以令去重後結果少過 5 條:太薄就只對完全相同 rawName 去重。
    if (kept.length < this.MIN_DEDUPE_RESULTS) {
      const loose = dedupe(function (e) {
        return e._rawKey;
      });
      if (loose.length > kept.length) kept = loose;
    }

    for (let i = 0; i < kept.length; i++) {
      delete kept[i]._normKey;
      delete kept[i]._rawKey;
    }

    return kept;
  },

  // 一個 query 的完整流程:請求 -> filterList。
  // 同時回傳 API 的原始 list:退搜要由它抽英文名,重用同一次回應,不重複打網絡。
  runQuery: async function (query, opts) {
    const url = this.api + "?name=" + encodeURIComponent(query);
    const json = await this.getJSON(url);

    if (!json || !Array.isArray(json.data)) {
      throw new SubtitleError(
        "failed",
        "迅雷 API 回應格式不符(找不到 data 陣列)| code=" +
          (json && json.code) + " | 開頭:" +
          this.clean(JSON.stringify(json) || "").slice(0, 100)
      );
    }

    const list = json.data;

    return { results: this.filterList(list, opts), list: list };
  },

  mergeResults: function (primary, secondary) {
    const out = [];
    const seen = {};

    const add = function (r) {
      if (!r || !r.url || seen[r.url]) return;
      seen[r.url] = true;
      out.push(r);
    };

    for (let i = 0; i < primary.length; i++) add(primary[i]);
    for (let i = 0; i < secondary.length; i++) add(secondary[i]);

    return out;
  },

  search: async function (hint, context) {
    hint = hint || {};

    const title = this.clean(hint.title);
    if (!title) return [];

    const season = this.toInt(hint.season);
    const episode = this.toInt(hint.episode);
    const hasEp = season !== null && episode !== null;
    const year = this.toInt(hint.year);

    const opts = {
      tokens: this.tokensOf(title),
      year: year,
      hasEp: hasEp,
      season: season,
      episode: episode
    };

    const query = this.buildQuery(title, hasEp ? season : null, hasEp ? episode : null);

    // 總 query 數硬上限(中文片名 + 最多一個英文退搜)。prelude 每次 call 有時間預算,
    // TV 上慢,所以寧可少打一次也不超支。
    const MAX_QUERIES = 2;
    // 內部 deadline:第一個 query 已經用掉大半時間,就唔再開第二個 query。
    const DEADLINE_MS = 3500;
    const startedAt = Date.now();
    let queries = 0;
    let results = [];
    let firstError = null;
    let firstList = null;

    queries++;
    try {
      const first = await this.runQuery(query, opts);
      results = first.results;
      firstList = first.list;
    } catch (e) {
      firstError = e;
    }

    // 認證/限流/封鎖/不相容:打第二次都唔會好,直接拋出,唔浪費時間。
    if (firstError && this.isError(firstError)) {
      const kind = firstError.kind;
      if (
        kind === "authRequired" ||
        kind === "authExpired" ||
        kind === "rateLimited" ||
        kind === "blocked" ||
        kind === "incompatible"
      ) {
        throw firstError;
      }
    }

    // 只在第一個 query timeout/failed/noResults,或者成功但結果太少時才退搜。
    let thin = false;
    if (firstError) {
      thin = !this.isError(firstError) || ["timeout", "failed", "noResults"].indexOf(firstError.kind) !== -1;
    } else {
      thin = results.length < this.MIN_RESULTS_BEFORE_FALLBACK;
    }

    const pastDeadline = function () {
      return Date.now() - startedAt >= DEADLINE_MS;
    };

    let usedQuery = "";

    if (thin && queries < MAX_QUERIES && !pastDeadline()) {
      if (hasEp) {
        // 電影被帶上集數時(hint 有 season/episode,但實際上是電影):
        // 打 `name=<片名> SxxExx` 迅雷幾乎冇料到,而且集數過濾會把電影字幕全剔走。
        // 第二條 query 用同一個片名、去掉集數,並放寬集數過濾 —— 冇集數標記的結果當電影字幕保留。
        // 集數退搜優先於英文退搜:TV 冇 fileName,只有這條路救得到。
        const movieOpts = {
          tokens: this.tokensOf(title),
          year: year,
          hasEp: hasEp,
          season: season,
          episode: episode,
          relaxEpisode: true
        };

        queries++;
        try {
          // 同一個片名、去掉集數(唔帶 SxxExx)。
          const alt = await this.runQuery(title, movieOpts);
          let altResults = alt.results;

          // 迅雷對中文片名回的多是英文檔名。TV 的 hint 冇 fileName,
          // 中文 tokens 會把這些結果全部剔走 —— 用同一份已拿到的 list 換成英文 tokens
          // 再過濾一次,唔需要第三個請求(query 仍然係 2)。
          let english = this.englishFromFileName(hint.fileName, title);
          if (!english) english = this.englishFromList(alt.list, title);

          if (english) {
            usedQuery = english;

            const extra = this.filterList(alt.list, {
              tokens: this.tokensOf(english),
              year: year,
              hasEp: hasEp,
              season: season,
              episode: episode,
              relaxEpisode: true
            });

            altResults = this.mergeResults(extra, altResults);
          }

          if (altResults.length) results = this.mergeResults(altResults, results);
        } catch (e) {
          if (!firstError) firstError = e;
        }
      } else {
        // 第一條退搜:檔名裡的英文名(手機/桌面 hint 才有 fileName)。
        let english = this.englishFromFileName(hint.fileName, title);

        // 第三條退搜路徑:TV 的 hint 沒有 fileName,而中文片名又被相關度過濾剔光。
        // 這時改用 API 自己回的原始 list 抽英文名 —— API 明明回了 32 條英文檔名。
        if (!english) english = this.englishFromList(firstList, title);

        if (english) {
          const altOpts = {
            tokens: this.tokensOf(english),
            year: year,
            hasEp: hasEp,
            season: season,
            episode: episode
          };

          queries++;
          try {
            const alt = await this.runQuery(
              this.buildQuery(english, hasEp ? season : null, hasEp ? episode : null),
              altOpts
            );
            usedQuery = english;
            if (alt.results.length) results = this.mergeResults(alt.results, results);
          } catch (e) {
            if (!firstError) firstError = e;
          }
        }
      }
    }

    if (!results.length) {
      if (firstError) throw firstError;
      throw new SubtitleError(
        "noResults",
        "迅雷 找不到「" + title + "」的字幕" +
          (usedQuery ? "(已再用「" + usedQuery + "」搜尋)" : "")
      );
    }

    // 排序:集數正確的結果一定排在有「冇集數標記的放寬結果」之前;
    // 同組內中文字幕優先,同分保持原順序(原順序是 API 的相關度 + 退搜的優先次序)。
    const order = results.map(function (r, i) {
      return { r: r, i: i };
    });

    const self = this;

    const epOk = function (c) {
      if (!hasEp) return 0;
      // 用原始檔名判斷集數:title 已經換成短名,唔可以攞嚟做過濾/排序的依據。
      return self.matchesEpisode(c.rawName || c.title, season, episode) ? 0 : 1;
    };

    order.sort(function (a, b) {
      return epOk(a.r) - epOk(b.r) || rank(a.r) - rank(b.r) || a.i - b.i;
    });

    function rank(c) {
      if (c.language === "zh-Hans") return 0;
      if (c.language === "zh-TW") return 1;
      if (c.language === "zh") return 2;
      return 3;
    }

    return order.slice(0, this.MAX_RESULTS).map(function (x) {
      return x.r;
    });
  },

  // 迅雷的結果本身就是直接的字幕檔連結,不需要再解析詳情頁
  resolve: async function (candidate, context) {
    const url = candidate.url || candidate.id;
    if (!url) throw new Error("缺少字幕下載網址");

    return {
      url: url,
      name: candidate.title || "Thunder",
      format: candidate.format || "srt"
    };
  }
};
