// HiAnime scraper for Anigen (ported from ani-cli 5.1.5).
//
// Runs inside Anigen's JS scraper engine using the `host` bridge:
//   host.httpGet(url, headers)
//   host.httpPost(url, body, headers)
//   host.htmlSelect(markup, selector)
//   host.htmlSelectOne(markup, selector)
//   host.htmlExtract(markup, selector, fields, options?)
//   host.xorBase64Utf8(blob, key)
//   host.base64Decode / base64Encode / base64DecodeBytes / base64EncodeBytes
//   host.utf8Encode / utf8Decode / md5 / sha256 / hmacSha256
//   host.urlEncode / parseUrl

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BASE_URL = 'https://hianime.fm';
const SEARCH_URL = '{base}/search?keyword={query}';
const EPISODES_URL = '{base}/api/theme/episode/list/{id}';
const SERVERS_URL = '{base}/api/theme/episode/servers?episodeId={episodeId}';

const SELECTORS = {
  searchItem: '#main-content .flw-item',
  searchTitle: '.film-name a',
  searchPoster: 'img.film-poster-img',
  searchEpisodes: '.tick-sub, .tick-dub, .tick-eps',
  searchType: '.fd-infor .fdi-item',
  searchJapaneseTitleAttr: 'data-jname',
  episodeItem: '.ep-item',
  serverItem: '.server-item',
};

const SERVER_NAMES = ['ZokoAnime', 'ZokoStream'];
const EMBED_BLOB_PATTERN = /window\.__P="([^"]*)"/;
const EMBED_XOR_KEY = 'otaku-embed-v1';

function buildUrl(template, params) {
  let url = template.replace('{base}', BASE_URL);
  if (params) {
    for (const key of Object.keys(params)) {
      url = url.replace('{' + key + '}', host.urlEncode(String(params[key])));
    }
  }
  return url;
}

async function fetchText(url, referer) {
  const headers = { 'User-Agent': USER_AGENT };
  if (referer) headers['Referer'] = referer;
  const res = await host.httpGet(url, headers);
  const body = res.body || '';
  if (
    /<title>\s*(just a moment|attention required!\s*\|\s*cloudflare)/i.test(body)
  ) {
    throw new Error('Blocked by Cloudflare');
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error('HTTP ' + res.status + ' from ' + url);
  }
  return body;
}

async function fetchHtmlFragment(url) {
  const data = JSON.parse(await fetchText(url));
  return typeof data.html === 'string' ? data.html : '';
}

function trimIncompleteUtf8Tail(buf) {
  const len = buf.length;
  if (len === 0) return { safe: buf, rest: [] };
  // Walk back up to 3 continuation bytes (10xxxxxx) to find the last lead byte.
  let lead = len - 1;
  let cont = 0;
  while (lead >= 0 && cont < 3 && (buf[lead] & 0xc0) === 0x80) {
    lead--;
    cont++;
  }
  if (lead < 0) return { safe: buf, rest: [] };
  const b = buf[lead];
  let expected = 1;
  if ((b & 0x80) === 0) expected = 1;
  else if ((b & 0xe0) === 0xc0) expected = 2;
  else if ((b & 0xf0) === 0xe0) expected = 3;
  else if ((b & 0xf8) === 0xf0) expected = 4;

  const have = len - lead;
  if (have < expected) {
    return { safe: buf.slice(0, lead), rest: buf.slice(lead) };
  }
  return { safe: buf, rest: [] };
}

function deobfuscate(blob) {
  if (typeof host.xorBase64Utf8 === 'function') {
    return host.xorBase64Utf8(String(blob || ''), EMBED_XOR_KEY);
  }
  // Decode and XOR in <= 4500-byte chunks so byte arrays stay well below
  // js_interpreter's 10,000-element sparse-array threshold.
  const clean = String(blob || '').replace(/\s+/g, '');
  const key = host.utf8Encode(EMBED_XOR_KEY);
  const keyLen = key.length;
  const CHUNK_CHARS = 6000; // multiple of 4 -> 4500 decoded bytes per chunk

  let out = '';
  let pending = [];
  let offset = 0;

  for (let pos = 0; pos < clean.length; pos += CHUNK_CHARS) {
    const isLast = pos + CHUNK_CHARS >= clean.length;
    const bytes = host.base64DecodeBytes(clean.slice(pos, pos + CHUNK_CHARS));
    const buf = pending.slice();
    for (let i = 0; i < bytes.length; i++) {
      buf.push(bytes[i] ^ key[(offset + i) % keyLen]);
    }
    offset += bytes.length;

    if (isLast) {
      if (buf.length > 0) out += host.utf8Decode(buf);
      pending = [];
    } else {
      const split = trimIncompleteUtf8Tail(buf);
      if (split.safe.length > 0) out += host.utf8Decode(split.safe);
      pending = split.rest;
    }
  }
  return out;
}

async function resolveEmbed(embedUrl) {
  const embed = host.parseUrl(embedUrl);
  const referer = embed.origin + '/';

  const page = await fetchText(embedUrl);
  const match = EMBED_BLOB_PATTERN.exec(page);
  if (!match || !match[1]) return null;

  const player = JSON.parse(deobfuscate(match[1]));
  const src = player && typeof player.src === 'string' ? player.src : null;
  if (!src || src.indexOf('.m3u8') === -1) return null;

  const result = {
    url: src,
    referer: referer,
    userAgent: USER_AGENT,
  };

  const malMatch = /\/mal\/(\d+)\//.exec(embed.path || '');
  if (malMatch && malMatch[1]) {
    result.malId = malMatch[1];
  }

  if (typeof player.default_audio === 'string' && player.default_audio.length > 0) {
    result.defaultAudio = String(player.default_audio);
  }

  const skip = player.skip;
  if (skip && typeof skip === 'object') {
    const skips = [];
    for (const key of ['intro', 'outro']) {
      const segment = skip[key];
      if (
        segment &&
        Number.isFinite(segment.start) &&
        Number.isFinite(segment.end) &&
        segment.end > segment.start
      ) {
        skips.push({
          type: key === 'intro' ? 'op' : 'ed',
          start: segment.start,
          end: segment.end,
        });
      }
    }
    if (skips.length > 0) result.skips = JSON.stringify(skips);
  }

  if (Array.isArray(player.subtitles)) {
    const tracks = [];
    for (const s of player.subtitles) {
      if (s && typeof s.src === 'string') {
        tracks.push({
          src: s.src,
          label: String(s.label || s.lang || s.language || ''),
          default: s.default === true,
        });
      }
    }
    if (tracks.length > 0) {
      let chosen = tracks[0];
      for (const t of tracks) {
        if (t.default) {
          chosen = t;
          break;
        }
      }
      result.subtitle = chosen.src;
      result.subtitles = JSON.stringify(tracks);
    }
  }

  return result;
}

function extractSlugFromHref(href) {
  let path = String(href);
  const q = path.indexOf('?');
  if (q !== -1) path = path.slice(0, q);
  const h = path.indexOf('#');
  if (h !== -1) path = path.slice(0, h);
  const proto = path.indexOf('//');
  if (proto !== -1 && (proto === 0 || path.charCodeAt(proto - 1) === 58)) {
    const slash = path.indexOf('/', proto + 2);
    if (slash === -1) return '';
    path = path.slice(slash);
  }
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  if (end === 0) return '';
  const lastSlash = path.lastIndexOf('/', end - 1);
  return path.slice(lastSlash + 1, end);
}

async function search(query) {
  const page = await fetchText(buildUrl(SEARCH_URL, { query: query }));

  if (typeof host.htmlExtract === 'function') {
    const extracted = host.htmlExtract(page, SELECTORS.searchItem, {
      titleAttr: { selector: SELECTORS.searchTitle, attr: 'title' },
      titleText: { selector: SELECTORS.searchTitle, text: true, trim: true },
      href: { selector: SELECTORS.searchTitle, attr: 'href' },
      jname: {
        selector: SELECTORS.searchTitle,
        attr: SELECTORS.searchJapaneseTitleAttr,
        trim: true,
      },
      thumbnail: {
        selector: SELECTORS.searchPoster,
        firstAttr: ['data-src', 'src'],
      },
      ticks: {
        selector: SELECTORS.searchEpisodes,
        all: true,
        text: true,
        trim: true,
      },
      type: { selector: SELECTORS.searchType, text: true, trim: true },
    });

    const results = [];
    for (const item of extracted) {
      if (!item.href) continue;
      const slug = extractSlugFromHref(item.href);
      if (!slug) continue;

      let maxEpisodes = null;
      const ticks = item.ticks || [];
      for (const tick of ticks) {
        const n = parseInt(tick, 10);
        if (!isNaN(n) && (maxEpisodes === null || n > maxEpisodes)) {
          maxEpisodes = n;
        }
      }

      results.push({
        title: item.titleAttr || item.titleText || '',
        url: slug,
        thumbnail: item.thumbnail || null,
        japaneseTitle: item.jname || null,
        episodes: maxEpisodes,
        type: item.type || null,
      });
    }
    return results;
  }

  const items = host.htmlSelect(page, SELECTORS.searchItem);

  const results = [];
  for (const item of items) {
    const link = host.htmlSelectOne(item.html, SELECTORS.searchTitle);
    const href = link && link.attrs ? link.attrs.href : null;
    if (!link || !href) continue;

    const parsedHref = host.parseUrl(href);
    const segments = (parsedHref.pathSegments || []).filter((s) => s.length > 0);
    const slug = segments.length > 0 ? segments[segments.length - 1] : '';
    if (!slug) continue;

    const poster = host.htmlSelectOne(item.html, SELECTORS.searchPoster);
    const thumbnail =
      poster && poster.attrs
        ? poster.attrs['data-src'] || poster.attrs.src || null
        : null;

    const ticks = host.htmlSelect(item.html, SELECTORS.searchEpisodes);
    let maxEpisodes = null;
    for (const tick of ticks) {
      const n = parseInt((tick.text || '').trim(), 10);
      if (!isNaN(n) && (maxEpisodes === null || n > maxEpisodes)) {
        maxEpisodes = n;
      }
    }

    const typeEl = host.htmlSelectOne(item.html, SELECTORS.searchType);
    const type = typeEl ? (typeEl.text || '').trim() : '';

    const japanese =
      link.attrs && link.attrs[SELECTORS.searchJapaneseTitleAttr]
        ? String(link.attrs[SELECTORS.searchJapaneseTitleAttr]).trim()
        : '';

    results.push({
      title: (link.attrs && link.attrs.title) || (link.text || '').trim(),
      url: slug,
      thumbnail: thumbnail,
      japaneseTitle: japanese || null,
      episodes: maxEpisodes,
      type: type || null,
    });
  }

  return results;
}

async function getEpisodes(animeId) {
  const parts = String(animeId).split('-');
  const numericId = parts[parts.length - 1];
  const html = await fetchHtmlFragment(buildUrl(EPISODES_URL, { id: numericId }));

  if (typeof host.htmlExtract === 'function') {
    return host.htmlExtract(
      html,
      SELECTORS.episodeItem,
      {
        number: { attr: 'data-number', trim: true },
        url: { attr: 'data-id', trim: true },
        href: { attr: 'href' },
      },
      {
        requireNonEmpty: ['number', 'url'],
        filterContains: { field: 'href', value: '/watch/' + animeId + '?' },
        sortNumeric: 'number',
        omit: ['href'],
      },
    );
  }

  const items = host.htmlSelect(html, SELECTORS.episodeItem);
  const episodes = [];
  let needsSort = false;
  let prevNum = null;
  for (const item of items) {
    const attrs = item.attrs || {};
    const number = attrs['data-number'];
    const id = attrs['data-id'];
    const href = attrs.href || '';
    // Numeric ids are shared with other slugs, so make sure the episode links
    // back to this show (same check as ani-cli)
    if (!number || !id || href.indexOf('/watch/' + animeId + '?') === -1) {
      continue;
    }
    const parsed = parseFloat(number);
    if (!isNaN(parsed)) {
      if (prevNum !== null && parsed < prevNum) needsSort = true;
      prevNum = parsed;
    }
    episodes.push({ number: String(number), url: String(id) });
  }

  if (needsSort) {
    episodes.sort((a, b) => {
      const x = parseFloat(a.number);
      const y = parseFloat(b.number);
      if (!isNaN(x) && !isNaN(y)) return x - y;
      return 0;
    });
  }

  return episodes;
}

async function getStreamLink(animeId, episodeNumber, episodeId, audio) {
  let epId = episodeId || null;
  if (!epId) {
    const episodes = await getEpisodes(animeId);
    const target = String(episodeNumber);
    for (const ep of episodes) {
      if (ep.number === target) {
        epId = ep.url;
        break;
      }
    }
  }
  if (!epId) return null;

  const html = await fetchHtmlFragment(
    buildUrl(SERVERS_URL, { episodeId: epId }),
  );
  const allServers =
    typeof host.htmlExtract === 'function'
      ? host.htmlExtract(html, SELECTORS.serverItem, {
          type: { attr: 'data-type' },
          name: { attr: 'data-server-name' },
          hash: { attr: 'data-hash' },
        })
      : host.htmlSelect(html, SELECTORS.serverItem).map((server) => {
          const attrs = server.attrs || {};
          return {
            type: attrs['data-type'],
            name: attrs['data-server-name'],
            hash: attrs['data-hash'],
          };
        });
  const servers = allServers.filter((server) => {
    const hash = server.hash;
    return (
      SERVER_NAMES.indexOf(server.name) !== -1 &&
      typeof hash === 'string' &&
      hash.trim().length > 0
    );
  });
  const availableAudio = ['sub', 'dub'].filter((type) =>
    servers.some((server) => server.type === type),
  );
  const lookupOrder = audio === 'dub' ? ['dub', 'sub'] : ['sub', 'dub'];

  for (const type of lookupOrder) {
    const serversForType = servers.filter((server) => server.type === type);
    for (const name of SERVER_NAMES) {
      for (const server of serversForType) {
        if (server.name !== name) continue;
        try {
          const embedUrl = host.base64Decode(server.hash);
          const result = await resolveEmbed(embedUrl);
          if (result) {
            result.audio = type;
            if (availableAudio.length > 0) {
              result.availableAudio = JSON.stringify(availableAudio);
            }
            return result;
          }
        } catch (_) {
          // Try the next server
          continue;
        }
      }
    }
  }

  return null;
}

const scraper = {
  search,
  getEpisodes,
  getStreamLink,
};

globalThis.scraper = scraper;
if (typeof module !== 'undefined' && module.exports) {
  module.exports = scraper;
}
