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
2. Bump the scraper's `versionName` and the top-level `versionName` in `manifest.json` using canonical `X.Y` strings (e.g. `"4.1"` → `"4.2"` for fixes or domain changes, `"5.0"` for major rewrites; minor is an integer so `"4.10"` is newer than `"4.9"`, and leading zeros like `"4.05"` are not allowed). Also increment the integer `version` fields when shipping script changes so older Anigen builds (<= v1.6.7) pick up the update too.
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
  async getStreamLink(animeId, episodeNumber, episodeId, audio) {
    // audio is optional. HiAnime defaults to 'sub' and falls back to it if 'dub' fails.
    // Return: { url, referer?, userAgent?, subtitle?, subtitles?, malId?,
    //           audio?, availableAudio?, defaultAudio?, skips? } | null
  },
};
```

- `audio` is the resolved stream's audio type (`'sub'` or `'dub'`).
- `availableAudio` is a JSON-encoded array of audio types with eligible servers, ordered sub then dub.
- `defaultAudio` is the embedded player's default audio identifier.
- `skips` is a JSON-encoded array of embedded skip intervals with `type` (`'op'` for intro or `'ed'` for outro), `start` and `end` in seconds.

### Host bridge (`host.*`)

Anigen exposes a `host` global to every scraper script:

| Helper | Description |
| --- | --- |
| `await host.httpGet(url, headers?)` | HTTP GET -> `{ status, body, headers, url }` |
| `await host.httpPost(url, body, headers?)` | HTTP POST -> `{ status, body, headers, url }` |
| `host.htmlSelect(markup, selector)` | CSS query -> `[{ text, html, attrs }]` |
| `host.htmlSelectOne(markup, selector)` | First CSS match -> `{ text, html, attrs } \| null` |
| `host.htmlExtract(markup, selector, fields, options?)` | Single-pass CSS extraction (`attr`, `firstAttr`, `text`, `html`, `all`, `trim`) with optional filtering/numeric sort |
| `host.xorBase64Utf8(blob, key)` | Base64-decode, repeating-key XOR, and UTF-8 decode in host code |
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
