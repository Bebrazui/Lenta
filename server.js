'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const dns = require('node:dns').promises;

const {
  parseRssOrAtom,
  parseTelegramHtml,
  parseRedditJson,
  extractReadableArticle,
  normalizeSourceInput,
  isPrivateIp,
  isSafePublicUrl,
} = require('./parsers');
const { TOPICS, CATALOG_SOURCES } = require('./catalog');

const PORT = Number(process.env.PORT) || 3030;
const HOST = process.env.HOST || '0.0.0.0';
const DIST_OTA_DIR = path.join(__dirname, 'dist', 'ota');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SOURCES_FILE = process.env.SOURCES_PATH || path.join(__dirname, 'sources.json');

const SOURCE_CACHE_TTL_MS = 3 * 60 * 1000;
const ARTICLE_CACHE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;
const INITIAL_FEED_WAIT_MS = 1800;
const MAX_FEED_EMPTY_WAIT_MS = 3600;
const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_SOURCES_PER_REQUEST = 30;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.apk': 'application/vnd.android.package-archive',
};

const sourceCache = new Map();
const articleCache = new Map();
const imageCache = new Map();
const deadImageHosts = new Map();
const deadFeedHosts = new Map();
const IMAGE_CACHE_TTL_MS = 20 * 60 * 1000;
const DEAD_HOST_TTL_MS = 5 * 60 * 1000;
const DEAD_FEED_HOST_TTL_MS = 3 * 60 * 1000;

async function assertSafeRemoteUrl(rawUrl) {
  if (!isSafePublicUrl(rawUrl)) {
    throw new Error('Запрещённый или некорректный адрес');
  }
  const u = new URL(rawUrl);
  const records = await dns.lookup(u.hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Не удалось определить адрес хоста');
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error('Доступ к локальным адресам запрещён');
    }
  }
  return u.toString();
}

async function readLimitedBuffer(response, maxBytes) {
  const reader = response.body && response.body.getReader ? response.body.getReader() : null;
  if (!reader) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('Ответ превышает допустимый размер');
    return buf;
  }
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Ответ превышает допустимый размер');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function decodeResponseText(buffer, contentType = '') {
  const headerCharset = String(contentType).match(/charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i)?.[1];
  const headLatin = buffer.subarray(0, 512).toString('latin1');
  const xmlCharset = headLatin.match(/<\?xml[^>]+encoding\s*=\s*["']([^"']+)["']/i)?.[1];
  const metaCharset = headLatin.match(/<meta[^>]+charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i)?.[1];
  let charset = (headerCharset || xmlCharset || metaCharset || 'utf-8').trim().toLowerCase();
  if (charset === 'cp1251' || charset === 'cp-1251') charset = 'windows-1251';
  if (charset === 'utf8') charset = 'utf-8';
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return buffer.toString('utf8');
  }
}

async function safeFetch(rawUrl, { maxBytes = MAX_TEXT_BYTES, accept = '*/*', timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  let currentUrl = await assertSafeRemoteUrl(rawUrl);
  for (let redirects = 0; redirects < 4; redirects++) {
    const res = await fetch(currentUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
        Accept: accept,
        'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`HTTP ${res.status}`);
      currentUrl = await assertSafeRemoteUrl(new URL(location, currentUrl).toString());
      continue;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const buffer = await readLimitedBuffer(res, maxBytes);
    return {
      url: currentUrl,
      contentType: res.headers.get('content-type') || '',
      buffer,
    };
  }
  throw new Error('Слишком много перенаправлений');
}

const sourceIconCache = new Map();
const IMAGE_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/svg+xml']);

function findIconHref(html) {
  const links = [...html.matchAll(/<link\b([^>]+)>/gi)];
  const icons = [];
  for (const [, attributes] of links) {
    const rel = attributes.match(/\brel\s*=\s*(["'])(.*?)\1/i)?.[2] || '';
    const href = attributes.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (href && /(?:^|\s)(?:shortcut\s+)?icon(?:\s|$)/i.test(rel)) icons.push(href.replace(/&amp;/g, '&'));
  }
  return icons[0] || '/favicon.ico';
}

async function fetchSourceIcon(rawUrl) {
  const pageUrl = await assertSafeRemoteUrl(rawUrl);
  const cacheKey = new URL(pageUrl).origin;
  const cached = sourceIconCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 60 * 60 * 1000) return cached;

  const candidates = [];
  try {
    const page = await safeFetch(pageUrl, { maxBytes: 512 * 1024, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' });
    candidates.push(new URL(findIconHref(page.buffer.toString('utf8')), page.url).toString());
  } catch { /* try conventional favicon path */ }
  candidates.push(new URL('/favicon.ico', pageUrl).toString());

  for (const candidate of [...new Set(candidates)]) {
    try {
      const icon = await safeFetch(candidate, { maxBytes: 512 * 1024, accept: 'image/avif,image/webp,image/png,image/jpeg,image/svg+xml,image/*;q=0.8' });
      const contentType = icon.contentType.split(';')[0].trim().toLowerCase();
      if (!IMAGE_CONTENT_TYPES.has(contentType)) continue;
      const result = { ts: Date.now(), buffer: icon.buffer, contentType };
      sourceIconCache.set(cacheKey, result);
      return result;
    } catch { /* try the next discovered candidate */ }
  }
  throw new Error('Иконка не найдена');
}

async function fetchSingleSource(source, forceRefresh = false) {
  const cacheKey = `${source.kind}:${source.url}`;
  const cached = sourceCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < SOURCE_CACHE_TTL_MS) {
    return cached.items.map((item) => ({
      ...item,
      sourceId: source.id,
      sourceName: source.name || item.sourceName,
      topic: source.topic || 'custom',
    }));
  }

  let host = '';
  try { host = new URL(source.url).hostname.toLowerCase(); } catch {}
  if (!forceRefresh && host) {
    const deadUntil = deadFeedHosts.get(host);
    if (deadUntil && Date.now() < deadUntil) {
      throw new Error('Хост временно недоступен');
    }
  }

  let fetched;
  try {
    fetched = await safeFetch(source.url, {
      maxBytes: MAX_TEXT_BYTES,
      accept: 'application/rss+xml, application/atom+xml, application/xml, application/json, text/html;q=0.9, */*;q=0.8',
      timeoutMs: FETCH_TIMEOUT_MS,
    });
  } catch (err) {
    if (host) deadFeedHosts.set(host, Date.now() + DEAD_FEED_HOST_TTL_MS);
    throw err;
  }
  if (host) deadFeedHosts.delete(host);
  const { buffer, contentType } = fetched;
  const text = decodeResponseText(buffer, contentType);
  let parsed;
  if (source.kind === 'telegram') {
    parsed = parseTelegramHtml(text, source);
  } else if (contentType.toLowerCase().includes('application/json') || text.trimStart().startsWith('{')) {
    parsed = parseRedditJson(text, source);
  } else {
    parsed = parseRssOrAtom(text, source);
  }

  sourceCache.set(cacheKey, { fetchedAt: Date.now(), items: parsed });
  if (sourceCache.size > 120) {
    const oldest = sourceCache.keys().next().value;
    sourceCache.delete(oldest);
  }

  return parsed.map((item) => ({
    ...item,
    topic: source.topic || 'custom',
  }));
}

function readStoredSources() {
  try {
    const value = JSON.parse(fs.readFileSync(SOURCES_FILE, 'utf8'));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function getConfiguredSources() {
  const stored = readStoredSources();
  const byId = new Map(stored.filter((s) => s && typeof s.id === 'string').map((s) => [s.id, s]));
  const catalog = CATALOG_SOURCES.map((source) => {
    const saved = byId.get(source.id);
    const enabled = saved ? saved.enabled !== false : Boolean(source.defaultEnabled);
    const topic = saved && isKnownTopic(saved.topic) ? saved.topic : source.topic;
    const name = saved && typeof saved.name === 'string' && saved.name.trim() ? saved.name.trim() : source.name;
    return { ...source, enabled, topic, name };
  });
  const knownIds = new Set(CATALOG_SOURCES.map((s) => s.id));
  const custom = stored
    .filter((source) => source && !knownIds.has(source.id) && typeof source.url === 'string')
    .map((source) => ({ ...source, enabled: source.enabled !== false }));
  return [...catalog, ...custom];
}

function persistSources(sources) {
  const byId = new Map(CATALOG_SOURCES.map((s) => [s.id, s]));
  const saved = sources.filter((s) => {
    const cat = byId.get(s.id);
    if (!cat) return true;
    return cat.defaultEnabled || s.enabled !== false || s.topic !== cat.topic || s.name !== cat.name;
  });
  const temp = SOURCES_FILE + '.' + process.pid + '.tmp';
  fs.mkdirSync(path.dirname(SOURCES_FILE), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify(saved, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, SOURCES_FILE);
}

function isKnownTopic(topic) {
  return TOPICS.some((entry) => entry.id === topic);
}
function sanitizeClientSources(rawSources) {
  if (!Array.isArray(rawSources)) return [];
  const valid = [];
  for (const item of rawSources.slice(0, MAX_SOURCES_PER_REQUEST)) {
    if (!item || typeof item.url !== 'string') continue;
    if (!isSafePublicUrl(item.url)) continue;
    valid.push({
      id: String(item.id || item.url).slice(0, 80),
      name: typeof item.name === 'string' ? item.name.trim().slice(0, 60) : '',
      kind: item.kind === 'telegram' ? 'telegram' : 'rss',
      handle: typeof item.handle === 'string' ? item.handle.trim().slice(0, 60) : '',
      topic: typeof item.topic === 'string' ? item.topic.trim().slice(0, 32) : 'custom',
      url: item.url,
      enabled: item.enabled !== false,
    });
  }
  return valid;
}

async function buildFeedForSources(sources, forceRefresh = false) {
  const active = sources.filter((s) => s.enabled !== false);
  if (forceRefresh) deadFeedHosts.clear();
  if (active.length === 0) {
    return { items: [], errors: [], updatedAt: Date.now() };
  }

  const settled = new Array(active.length).fill(null);
  let doneCount = 0;
  let itemCount = 0;

  await new Promise((resolve) => {
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      clearTimeout(initialTimer);
      clearTimeout(maxTimer);
      resolve();
    };
    const initialTimer = setTimeout(() => {
      if (itemCount > 0) finish();
    }, INITIAL_FEED_WAIT_MS);
    const maxTimer = setTimeout(finish, MAX_FEED_EMPTY_WAIT_MS);

    active.forEach((src, idx) => {
      fetchSingleSource(src, forceRefresh)
        .then((items) => {
          settled[idx] = { status: 'fulfilled', value: items };
          itemCount += items.length;
        })
        .catch((err) => {
          settled[idx] = { status: 'rejected', reason: err };
        })
        .finally(() => {
          doneCount++;
          if (doneCount >= active.length) finish();
        });
    });
  });

  const allItems = [];
  const errors = [];

  settled.forEach((result, idx) => {
    if (!result) return;
    const src = active[idx];
    if (result.status === 'fulfilled') {
      allItems.push(...result.value);
    } else {
      errors.push({
        sourceId: src.id,
        sourceName: src.name || src.handle || src.url,
        message: result.reason ? result.reason.message : 'Ошибка загрузки',
      });
    }
  });

  const seen = new Set();
  const uniqueItems = [];
  allItems.sort((a, b) => b.publishedAt - a.publishedAt);
  for (const item of allItems) {
    let key = item.link || item.id;
    if (item.link) {
      try {
        const u = new URL(item.link);
        for (const p of [...u.searchParams.keys()]) {
          if (p.startsWith('utm_') || p === 'from') u.searchParams.delete(p);
        }
        key = `${u.origin}${u.pathname.replace(/\/$/, '')}${u.search}`;
      } catch { /* keep raw link */ }
    }
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueItems.push(item);
  }

  return {
    items: uniqueItems.slice(0, 250),
    errors,
    partial: doneCount < active.length,
    updatedAt: Date.now(),
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return Promise.reject(new Error('Content-Type must be application/json'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 128 * 1024) {
        reject(new Error('Слишком большой запрос'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveDirectoryFile(baseDir, reqPath, res, noCacheAll = false) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400);
    res.end('Bad path');
    return;
  }
  const relativePath = decodedPath.replace(/^[/\\]+/, '');
  const fullPath = path.resolve(baseDir, relativePath);
  const relative = path.relative(baseDir, fullPath);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': noCacheAll || ['.html', '.js', '.css', '.webmanifest', '.json'].includes(ext) ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(fullPath).pipe(res);
}

function serveStatic(reqPath, res) {
  if (reqPath.startsWith('/ota/')) {
    serveDirectoryFile(DIST_OTA_DIR, reqPath.slice('/ota/'.length), res, true);
    return;
  }
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  serveDirectoryFile(PUBLIC_DIR, cleanPath, res, false);
}

async function handleApi(req, res, urlObj) {
  const { pathname, searchParams } = urlObj;

  if (req.method === 'GET' && pathname === '/api/catalog') {
    sendJson(res, 200, { topics: TOPICS, sources: CATALOG_SOURCES });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/sources') {
    sendJson(res, 200, { sources: getConfiguredSources() });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/feed') {
    const refresh = searchParams.get('refresh') === '1';
    const topicParam = searchParams.get('topics');
    const selectedTopics = topicParam === null ? null : new Set(topicParam.split(',').filter(isKnownTopic));
    const sources = getConfiguredSources().filter((source) =>
      source.enabled !== false && (!selectedTopics || !source.topic || source.topic === 'custom' || selectedTopics.has(source.topic))
    );
    const data = await buildFeedForSources(sources, refresh);
    sendJson(res, 200, { ...data, sources });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/feed') {
    const body = await readJsonBody(req);
    const clientSources = sanitizeClientSources(body.sources);
    const refresh = body.refresh === true;
    const sources = Array.isArray(body.sources) ? clientSources : getConfiguredSources();
    const data = await buildFeedForSources(sources, refresh);
    sendJson(res, 200, { ...data, sources });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/sources') {
    const body = await readJsonBody(req);
    let source;
    if (typeof body.sourceId === 'string') {
      source = CATALOG_SOURCES.find((entry) => entry.id === body.sourceId);
      if (!source) throw new Error('Unknown catalog source');
      source = { ...source };
    } else {
      source = normalizeSourceInput(body.input || body.url, body.name);
      source.id = 'custom_' + randomUUID();
    }
    source.topic = isKnownTopic(body.topic) ? body.topic : (source.topic || 'custom');
    const configured = getConfiguredSources();
    const duplicate = configured.find((entry) => entry.url === source.url);
    if (duplicate) {
      duplicate.enabled = true;
      persistSources(configured);
      const preview = await fetchSingleSource(duplicate, true);
      sendJson(res, 200, { sources: configured, previewCount: preview.length, source: duplicate });
      return;
    }
    source.enabled = true;
    const preview = await fetchSingleSource(source, true);
    if (!source.name && preview.length) source.name = preview[0].sourceName;
    if (!source.name) source.name = source.handle ? '@' + source.handle : new URL(source.url).hostname;
    configured.push(source);
    persistSources(configured);
    sendJson(res, 200, { sources: configured, previewCount: preview.length, source });
    return;
  }

  const sourceMatch = pathname.match(/^\/api\/sources\/([^/]+)$/);
  if (sourceMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
    const sourceId = decodeURIComponent(sourceMatch[1]);
    const configured = getConfiguredSources();
    const index = configured.findIndex((entry) => entry.id === sourceId);
    if (index < 0) {
      sendJson(res, 404, { error: 'Source not found' });
      return;
    }
    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      if (typeof body.enabled === 'boolean') configured[index].enabled = body.enabled;
      if (isKnownTopic(body.topic) || body.topic === 'custom') configured[index].topic = body.topic;
      if (typeof body.name === 'string' && body.name.trim()) configured[index].name = body.name.trim().slice(0, 60);
      persistSources(configured);
    } else {
      configured.splice(index, 1);
      persistSources(configured);
    }
    sendJson(res, 200, { sources: configured });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/sources/probe') {
    const body = await readJsonBody(req);
    const normalized = normalizeSourceInput(body.input || body.url, body.name);
    normalized.topic = typeof body.topic === 'string' ? body.topic.trim() : 'custom';
    const testItems = await fetchSingleSource(normalized, true);
    if (!normalized.name && testItems.length > 0) {
      normalized.name = testItems[0].sourceName;
    }
    if (!normalized.name) {
      normalized.name = normalized.handle ? `@${normalized.handle}` : new URL(normalized.url).hostname;
    }
    sendJson(res, 200, { source: normalized, previewCount: testItems.length });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/article') {
    const targetUrl = searchParams.get('url') || '';
    const cached = articleCache.get(targetUrl);
    if (cached && Date.now() - cached.ts < ARTICLE_CACHE_TTL_MS) {
      sendJson(res, 200, cached.data);
      return;
    }
    const { buffer, url, contentType } = await safeFetch(targetUrl, {
      maxBytes: MAX_TEXT_BYTES,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    });
    const parsed = extractReadableArticle(decodeResponseText(buffer, contentType), url);
    articleCache.set(targetUrl, { ts: Date.now(), data: parsed });
    if (articleCache.size > 100) {
      const oldestKey = articleCache.keys().next().value;
      articleCache.delete(oldestKey);
    }
    sendJson(res, 200, parsed);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/source-icon') {
    const targetUrl = searchParams.get('url') || '';
    const { buffer, contentType } = await fetchSourceIcon(targetUrl);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buffer);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/image') {
    const targetUrl = searchParams.get('url') || '';
    const cachedImg = imageCache.get(targetUrl);
    if (cachedImg && Date.now() - cachedImg.ts < IMAGE_CACHE_TTL_MS) {
      res.writeHead(200, {
        'Content-Type': cachedImg.contentType,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(cachedImg.buffer);
      return;
    }

    let imgHost = '';
    try { imgHost = new URL(targetUrl).hostname.toLowerCase(); } catch { /* validated below */ }
    const deadUntil = imgHost ? deadImageHosts.get(imgHost) : 0;
    if (deadUntil && Date.now() < deadUntil) {
      res.writeHead(502);
      res.end('Host unreachable');
      return;
    }

    let buffer;
    let contentType;
    try {
      ({ buffer, contentType } = await safeFetch(targetUrl, {
        maxBytes: MAX_IMAGE_BYTES,
        accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
        timeoutMs: 3200,
      }));
    } catch (err) {
      if (imgHost && /timeout|abort|enotfound|econnrefused|fetch failed/i.test(err.message || '')) {
        deadImageHosts.set(imgHost, Date.now() + DEAD_HOST_TTL_MS);
      }
      throw err;
    }

    const imageType = contentType.split(';')[0].trim().toLowerCase();
    const allowedImageTypes = new Set(['image/jpeg', 'image/pjpeg', 'image/jfif', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp']);
    if (!allowedImageTypes.has(imageType)) {
      res.writeHead(415);
      res.end('Unsupported media type');
      return;
    }

    if (buffer.length <= 1500 * 1024) {
      imageCache.set(targetUrl, { ts: Date.now(), buffer, contentType: imageType });
      if (imageCache.size > 120) {
        const oldest = imageCache.keys().next().value;
        imageCache.delete(oldest);
      }
    }

    res.writeHead(200, {
      'Content-Type': imageType,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buffer);
    return;
  }

  sendJson(res, 404, { error: 'Маршрут не найден' });
}

function isSameOriginMutation(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase();
  } catch {
    return false;
  }
}
function createAppServer() {
  return http.createServer(async (req, res) => {
    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !isSameOriginMutation(req)) {
        sendJson(res, 403, { error: 'Cross-origin mutation rejected' });
        return;
      }
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (urlObj.pathname.startsWith('/api/')) {
        await handleApi(req, res, urlObj);
        return;
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        serveStatic(urlObj.pathname, res);
        return;
      }
      res.writeHead(405);
      res.end('Method not allowed');
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 400, { error: err.message || 'Ошибка сервера' });
      } else {
        res.end();
      }
    }
  });
}

function getLocalLanUrls(port) {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return urls;
}

if (require.main === module) {
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    console.log(`Лента новостей запущена: http://localhost:${PORT}`);
    const lan = getLocalLanUrls(PORT);
    for (const u of lan) {
      console.log(`Открыть с телефона в локальной сети: ${u}`);
    }
  });
}

module.exports = {
  createAppServer,
};
