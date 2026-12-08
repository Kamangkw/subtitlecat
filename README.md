# subtitlecat

映匣 (Yingxia) 字幕來源腳本。

| 檔案 | 來源 | 需要 |
|---|---|---|
| `subtitlecat.js` | SubtitleCat | — |
| `thunder.js` | 迅雷字幕 (Thunder) | — |
| `subdl.js` | SubDL | API Key（subdl.com › 個人資料，免費 2000 次／日） |

## 導入

映匣 → 設定 → 字幕 → 字幕來源 → 新增腳本地址，貼 commit-pinned 的 raw 網址：

```
https://raw.githubusercontent.com/Kamangkw/subtitlecat/<commit-sha>/subdl.js
```

（用 commit SHA，不要用 `main`：GitHub raw 有 CDN 快取。）

需要 API Key 的來源，導入後在該來源的設定頁填入。
