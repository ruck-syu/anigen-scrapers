# Anigen Scrapers

Remote JavaScript scrapers for [Anigen](https://github.com/ruck-syu/Anigen).

Anigen fetches `manifest.json` and the active scraper script from this repository at runtime, so domain changes, selector fixes, new stream extractors, or entirely new sources can ship without releasing a new app binary.

## Structure

```text
manifest.json         # Scraper index and version metadata
scrapers/
  hianime.js          # HiAnime scraper (ported from ani-cli)
scripts/
  validate.mjs        # Offline manifest + syntax + export validator
```

## Updating a scraper

1. Edit the script under `scrapers/` (for example `scrapers/hianime.js`).
2. Bump the scraper's `version` and the top-level `version` in `manifest.json` using `X.Y` format (e.g. `"1.3"` → `"1.4"` for fixes/domains, `"2.0"` for major rewrites or new providers).
3. Validate locally:
   ```bash
   node scripts/validate.mjs
   ```
4. Push to `main`. Users pick up the update automatically on next launch (or immediately via **Settings → Source → Scraper → Refresh**).

## Scraper contract

Each scraper script runs in Anigen's embedded JavaScript runtime and must export an object on `globalThis.scraper` (and optionally `module.exports`) with three async functions:

```js
globalThis.scraper = {
  async search(query) {
    // Return: [{ title, url, thumbnail?, japaneseTitle?, episodes?, type? }]
  },
  async getEpisodes(animeId) {
    // Return: [{ number, url }]
  },
  async getStreamLink(animeId, episodeNumber, episodeId) {
    // Return: { url, referer?, userAgent?, subtitle?, subtitles?, malId? } | null
  },
};
```

### Host bridge (`host.*`)

Anigen exposes a `host` global to every scraper script:

| Helper | Description |
| --- | --- |
| `await host.httpGet(url, headers?)` | HTTP GET -> `{ status, body, headers, url }` |
| `await host.httpPost(url, body, headers?)` | HTTP POST -> `{ status, body, headers, url }` |
| `host.htmlSelect(markup, selector)` | CSS query -> `[{ text, html, attrs }]` |
| `host.htmlSelectOne(markup, selector)` | First CSS match -> `{ text, html, attrs } \| null` |
| `host.base64Decode(str)` / `host.base64Encode(str)` | UTF-8 base64 string helpers |
| `host.base64DecodeBytes(str)` / `host.base64EncodeBytes(bytes)` | Byte array base64 helpers |
| `host.utf8Encode(str)` / `host.utf8Decode(bytes)` | UTF-8 byte array helpers |
| `host.md5(str)` / `host.sha256(str)` / `host.hmacSha256(key, data)` | Hex digest helpers |
| `host.urlEncode(str)` | Query-component URL encoding |
| `host.parseUrl(url)` | `{ scheme, host, port, path, pathSegments, query, queryParameters, origin }` |

## Using a custom scraper repo in Anigen

Open **Settings → Source → Scraper repository** in Anigen and paste either:
- `owner/repo` (or `owner/repo@branch`)
- `https://github.com/owner/repo`
- A direct URL to any compatible `manifest.json`
