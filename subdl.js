// SubDL 字幕 — 映匣 (Yingxia) 外部字幕源
// 站点: https://subdl.com
// API: https://api.subdl.com/api/v1/subtitles（要 API Key，免费 2000 次/日）
// 下载: https://dl.subdl.com + 结果里的 url（zip，映匣会自动解压）
// 导入：映匣 → 设置 → 字幕 → 字幕来源 → 添加脚本地址；之后在来源设置里填 API Key。

const api = 'https://api.subdl.com/api/v1/subtitles';
const dl = 'https://dl.subdl.com';

// SubDL 只收 ISO 639-1 两字母；zh-Hans / zh-Hant / zh 都当 ZH。
function apiLanguage(tag) {
    const s = String(tag || '').toLowerCase();
    if (!s) return '';
    if (s.indexOf('zh') === 0) return 'ZH';
    if (s.indexOf('en') === 0) return 'EN';
    if (s.indexOf('ja') === 0) return 'JA';
    if (s.indexOf('ko') === 0) return 'KO';
    return s.split('-')[0].toUpperCase();
}

// API 回来的 language 是两位码；lang 是 SubDL 自己的分类名。
function bcp47(code, lang, release) {
    const c = String(code || '').toUpperCase();
    const tail = String(lang || '') + ' ' + String(release || '');
    if (c === 'ZH') {
        // 只有档名带明确繁体标记才判繁中，否则一律简中（SubDL 中文多为简体）。
        if (/cht|繁|traditional|\btc\b|big5/i.test(tail)) return 'zh-Hant';
        return 'zh-Hans';
    }
    if (c === 'EN') return 'en';
    if (c === 'JA') return 'ja';
    if (c === 'KO') return 'ko';
    return c ? c.toLowerCase() : '';
}

function clean(text) {
    return String(text == null ? '' : text)
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ').trim();
}

const subtitleSource = {
    manifest: {
        schema: 1,
        id: 'subdl',
        name: 'SubDL',
        version: '1.0.0',
        minimumHost: 1,
        domains: ['api.subdl.com', 'dl.subdl.com'],
        languages: ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko'],
        homepage: 'https://subdl.com',
        credentials: [
            { key: 'apiKey', title: 'API Key', secret: true, required: true,
              note: 'subdl.com › 个人资料 › API Key' },
        ],
    },

    async search(hint, context) {
        const key = String(context?.credentials?.apiKey || '').trim();
        if (!key) throw new SubtitleError('authRequired', 'SubDL 需要 API Key（subdl.com › 个人资料）');

        const title = clean(hint?.title);
        const file = clean(hint?.fileName).replace(/\.[a-z0-9]{1,5}$/i, '');
        if (!title && !file) return [];

        const isTV = Number.isFinite(Number(hint?.season)) && Number.isFinite(Number(hint?.episode))
            && hint.season !== null && hint.episode !== null;
        const type = isTV ? 'tv' : 'movie';

        // 用家的语言偏好决定要问哪几种；最多两个请求。
        const wanted = [];
        for (const tag of [].concat(hint?.languages || [])) {
            const code = apiLanguage(tag);
            if (code && wanted.indexOf(code) === -1) wanted.push(code);
        }
        if (!wanted.length) wanted.push('ZH', 'EN');
        const asks = wanted.slice(0, 2);

        const request = async (params) => {
            const pairs = ['api_key=' + encodeURIComponent(key)];
            for (const name of Object.keys(params)) {
                const value = params[name];
                if (value == null || value === '') continue;
                pairs.push(encodeURIComponent(name) + '=' + encodeURIComponent(String(value)));
            }
            const url = api + '?' + pairs.join('&');
            const response = await $http.get(url, { timeout: 12000 });
            if (response.status === 403 || response.status === 401) {
                throw new SubtitleError('authRequired', 'SubDL 不接受这个 API Key');
            }
            if (response.status === 429) throw new SubtitleError('rateLimited', 'SubDL 限流，请稍后再试', 60);
            if (response.status === 404) return [];
            if (!response.ok && response.status !== 200) throw SubtitleError.from(response, 'SubDL 搜索');
            let data;
            try { data = response.json(); } catch (e) { throw new SubtitleError('failed', 'SubDL 回应不是 JSON'); }
            if (!data || data.status === false) {
                const message = clean(data?.error || data?.message || '');
                if (/not_authorized|unauthor/i.test(message)) throw new SubtitleError('authRequired', 'SubDL 不接受这个 API Key');
                return [];
            }
            return Array.isArray(data.subtitles) ? data.subtitles : [];
        };

        const base = { type };
        if (isTV) {
            base.season_number = Number(hint.season);
            base.episode_number = Number(hint.episode);
        }

        // 每个语言先问档名（对版本最准）；该语言回空就问片名（中文名的片用中文档名问会回空）。
        const answers = [];
        for (const language of asks) {
            const byFile = file ? await request(Object.assign({ file_name: file, languages: language }, base)) : [];
            answers.push(byFile);
            if (byFile.length === 0 && title) {
                answers.push(await request(Object.assign({ film_name: title, languages: language }, base)));
            }
        }

        const out = [];
        const seen = {};
        for (const list of answers) {
            for (const item of list) {
                if (!item || typeof item.url !== 'string' || !item.url) continue;
                if (seen[item.url]) continue;
                seen[item.url] = true;
                const release = clean(item.release_name) || clean(item.name) || 'SubDL';
                const season = Number(item.season) > 0 ? Number(item.season) : undefined;
                const episode = Number(item.episode) > 0 ? Number(item.episode) : undefined;
                out.push({
                    id: clean(item.subtitlePage) || item.url,
                    title: release,
                    language: bcp47(item.language, item.lang, release),
                    // 下载是 zip，解压后是 srt/ass，交给映匣判断。
                    season: season,
                    episode: episode,
                    hearingImpaired: item.hi === true,
                    token: JSON.stringify({ url: item.url, name: release }),
                });
                if (out.length >= 40) break;
            }
            if (out.length >= 40) break;
        }

        // 中文字幕优先，然后英文。
        const rank = (c) => (c.language === 'zh-Hans' || c.language === 'zh-Hant' ? 0 : c.language === 'en' ? 1 : 2);
        out.sort((a, b) => rank(a) - rank(b));
        return out;
    },

    async resolve(candidate, context) {
        let info = null;
        try { info = candidate?.token ? JSON.parse(candidate.token) : null; } catch (e) { info = null; }
        const path = info?.url;
        if (!path) throw new SubtitleError('downloadFailed', 'SubDL 没有给出下载地址');
        return {
            url: path.indexOf('http') === 0 ? path : dl + path,
            name: info.name || 'subdl.zip',
        };
    },
};
