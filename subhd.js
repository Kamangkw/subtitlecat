const subtitleSource = {
  manifest: {
    schema: 1,
    id: "thunder",
    name: "Thunder 迅雷",
    version: "1.1.0",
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
      r = await $http.get(url, { headers: this.headers, timeout: 20000 });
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

    if (/繁|繁体|繁體|\bcht\b|\btc\b|\bbig5\b|\bhant\b|\bhk\b|zh[ ._-]?(?:tw|hk)/i.test(s)) {
      return "zh-TW";
    }

    if (/简|簡|简体|簡體|\bchs\b|\bsc\b|\bhans\b|zh[ ._-]?(?:cn|sg)/i.test(s)) {
      return "zh-Hans";
    }

    if (/\bchi\b/i.test(s)) return "zh-Hans";

    if (/\beng\b|\benglish\b|\besub\b|\ben\b/i.test(s)) return "en";

    return "";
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
  // 這時看 name / simple_name 檔名尾綴上的標記。陣列說中文就以陣列為準(中英雙語檔會同時含 en 字樣);
  // 陣列只說英語但檔名有明確中文標記(chs/cht/繁体…)時,以檔名的中文標記為準。
  langCode: function (langs, name, simpleName) {
    const arrMark = this.markLang([].concat(langs || []).join(" "));
    const nameMark = this.markLang(this.langSuffix(name) + " " + this.langSuffix(simpleName));

    if (arrMark === "zh-TW" || arrMark === "zh-Hans") return arrMark;
    if (nameMark === "zh-TW" || nameMark === "zh-Hans") return nameMark;
    if (arrMark) return arrMark;
    if (nameMark) return nameMark;

    return "zh";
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

  relevant: function (name, tokens, year) {
    const lower = name.toLowerCase();
    const noSpace = lower.replace(/\s+/g, "");

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i].toLowerCase();
      if (lower.indexOf(t) === -1 && noSpace.indexOf(t.replace(/\s+/g, "")) === -1) {
        return false;
      }
    }

    if (year !== null && year !== undefined) {
      const found = name.match(/\b(?:19|20)\d{2}\b/g) || [];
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

  // 主副標題用 SxxExx / 第N集;寬鬆的 E02 / EP02 只在前者都不中時才用,且要有字詞邊界。
  matchesEpisode: function (name, season, episode) {
    const s = String(season);
    const e = String(episode);
    const text = String(name == null ? "" : name);
    if (!text) return false;

    const strict = [
      new RegExp("\\bS0*" + s + "[ ._-]*E0*" + e + "(?!\\d)", "i"),
      new RegExp("第\\s*0*" + e + "\\s*[集期话話]", "i")
    ];

    for (let i = 0; i < strict.length; i++) {
      if (strict[i].test(text)) return true;
    }

    const loose = new RegExp("\\bEP?(?:[ ._-])?0*" + e + "(?!\\d)", "i");
    return loose.test(text);
  },

  // 從檔名抽出英文/羅馬字片名(只用檔名本身有的字,不自行幻想別名)。
  // 集數碼(S01E01 / 1x02)同畫質/來源標籤都算片名結束。
  englishFromFileName: function (fileName, title) {
    const raw = this.clean(fileName);
    if (!raw || !/[A-Za-z]/.test(raw)) return "";

    const stem = raw.replace(/\.[A-Za-z0-9]{1,5}$/, "");
    const parts = stem.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim().split(" ");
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

  // 一個 query 的完整流程:請求 -> 格式/相關度/集數過濾 -> 去重 -> 排序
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
    const tokens = opts.tokens || [];
    const year = opts.year === null || opts.year === undefined ? null : opts.year;
    const hasEp = !!opts.hasEp;
    const season = opts.season;
    const episode = opts.episode;

    const results = [];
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

      // 相關度:片名每個字詞都要出現在檔名裡
      if (tokens.length && !this.relevant(name, tokens, year)) continue;

      // 集數:有 season + episode 時,檔名必須帶對應集數
      if (hasEp && !this.matchesEpisode(name, season, episode)) continue;

      if (seen[link]) continue;
      seen[link] = true;

      results.push({
        id: String(link),
        title: name,
        language: this.langCode(it.languages, name, it.simple_name),
        format: ext,
        forced: false,
        hearingImpaired: false,
        season: hasEp ? season : null,
        episode: hasEp ? episode : null,
        url: String(link)
      });
    }

    return results;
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

    let results = [];
    let firstError = null;

    try {
      results = await this.runQuery(query, opts);
    } catch (e) {
      firstError = e;
    }

    // 中文片名在這個 API 常常搜不到(或只回無關的東西):
    // 結果太少或全部被過濾掉時,用檔名裡的英文名再搜一次。最多 2 個 query,不自行幻想別名。
    const english = this.englishFromFileName(hint.fileName, title);
    const needFallback =
      !!english &&
      (firstError !== null || results.length < this.MIN_RESULTS_BEFORE_FALLBACK);

    if (needFallback) {
      const altOpts = {
        tokens: this.tokensOf(english),
        year: year,
        hasEp: hasEp,
        season: season,
        episode: episode
      };

      try {
        const alt = await this.runQuery(
          this.buildQuery(english, hasEp ? season : null, hasEp ? episode : null),
          altOpts
        );
        if (alt.length) results = this.mergeResults(alt, results);
      } catch (e) {
        if (!firstError) firstError = e;
      }
    }

    if (!results.length) {
      if (firstError) throw firstError;
      throw new SubtitleError(
        "noResults",
        "迅雷 找不到「" + title + "」的字幕" +
          (english ? "(已再用檔名英文名「" + english + "」搜尋)" : "")
      );
    }

    // 中文字幕優先,同分保持原順序(原順序是 API 的相關度)
    const order = results.map(function (r, i) {
      return { r: r, i: i };
    });

    order.sort(function (a, b) {
      return rank(a.r) - rank(b.r) || a.i - b.i;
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
