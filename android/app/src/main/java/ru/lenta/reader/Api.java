package ru.lenta.reader;

import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URI;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Implements the JSON API used by the bundled web app. */
public final class Api {

    private static final long SOURCE_CACHE_TTL_MS = 3 * 60 * 1000;
    private static final long ARTICLE_CACHE_TTL_MS = 15 * 60 * 1000;
    private static final long IMAGE_CACHE_TTL_MS = 20 * 60 * 1000;
    private static final long DEAD_HOST_TTL_MS = 5 * 60 * 1000;
    private static final int MAX_SOURCES_PER_REQUEST = 30;

    public static final class Response {
        public final int status;
        public final String contentType;
        public final byte[] body;

        Response(int status, String contentType, byte[] body) {
            this.status = status;
            this.contentType = contentType;
            this.body = body;
        }
    }

    private static final class CacheEntry {
        final long ts;
        final Object value;

        CacheEntry(long ts, Object value) {
            this.ts = ts;
            this.value = value;
        }
    }

    private final Sources store;
    private final ExecutorService pool = Executors.newFixedThreadPool(8);
    private final Map<String, CacheEntry> sourceCache = new ConcurrentHashMap<String, CacheEntry>();
    private final Map<String, CacheEntry> articleCache = new ConcurrentHashMap<String, CacheEntry>();
    private final Map<String, CacheEntry> imageCache = new ConcurrentHashMap<String, CacheEntry>();
    private final Map<String, CacheEntry> iconCache = new ConcurrentHashMap<String, CacheEntry>();
    private final Map<String, Long> deadImageHosts = new ConcurrentHashMap<String, Long>();

    public Api(Context context) {
        this.store = new Sources(context);
    }

    // ------------------------------------------------------------- responses

    private static Response json(int status, Object data) {
        try {
            String body = data instanceof JSONObject ? data.toString() : ((JSONArray) data).toString();
            return new Response(status, "application/json; charset=utf-8", body.getBytes("UTF-8"));
        } catch (Exception e) {
            return new Response(500, "application/json; charset=utf-8", "{}".getBytes());
        }
    }

    private static Response error(int status, String message) {
        try {
            JSONObject o = new JSONObject();
            o.put("error", message);
            return json(status, o);
        } catch (Exception e) {
            return new Response(status, "application/json; charset=utf-8", "{}".getBytes());
        }
    }

    // --------------------------------------------------------------- routing

    public Response handle(String method, String path, Map<String, String> query, String body) {
        try {
            if ("GET".equals(method) && path.equals("/api/catalog")) {
                JSONObject out = new JSONObject();
                out.put("topics", Catalog.topicsJson());
                out.put("sources", Catalog.sourcesJson());
                return json(200, out);
            }
            if ("GET".equals(method) && path.equals("/api/sources")) {
                JSONObject out = new JSONObject();
                out.put("sources", store.configured());
                return json(200, out);
            }
            if ("GET".equals(method) && path.equals("/api/feed")) {
                boolean refresh = "1".equals(query.get("refresh"));
                String topicsParam = query.get("topics");
                Set<String> selectedTopics = null;
                if (topicsParam != null && !topicsParam.trim().isEmpty()) {
                    selectedTopics = new java.util.HashSet<String>();
                    for (String t : topicsParam.split(",")) {
                        if (Catalog.isKnownTopic(t)) {
                            selectedTopics.add(t);
                        }
                    }
                }
                JSONArray sources = store.configured();
                JSONArray filtered = new JSONArray();
                for (int i = 0; i < sources.length(); i++) {
                    JSONObject s = sources.optJSONObject(i);
                    if (s == null || !s.optBoolean("enabled", true)) {
                        continue;
                    }
                    String topic = s.optString("topic", "");
                    if (selectedTopics != null && !topic.isEmpty() && !topic.equals("custom") && !selectedTopics.contains(topic)) {
                        continue;
                    }
                    filtered.put(s);
                }
                JSONObject data = buildFeed(filtered, refresh);
                data.put("sources", filtered);
                return json(200, data);
            }
            if ("POST".equals(method) && path.equals("/api/feed")) {
                JSONObject req = parseBody(body);
                JSONArray clientSources = sanitizeClientSources(req.optJSONArray("sources"));
                boolean refresh = req.optBoolean("refresh", false);
                JSONArray sources = req.has("sources") ? clientSources : store.configured();
                JSONObject data = buildFeed(sources, refresh);
                data.put("sources", sources);
                return json(200, data);
            }
            if ("POST".equals(method) && path.equals("/api/sources")) {
                JSONObject req = parseBody(body);
                JSONObject source;
                String sourceId = req.optString("sourceId", "");
                if (!sourceId.isEmpty()) {
                    source = Catalog.findCatalogSource(sourceId);
                    if (source == null) {
                        return error(400, "Unknown catalog source");
                    }
                } else {
                    source = Parsers.normalizeSourceInput(
                            req.optString("input", req.optString("url", "")),
                            req.optString("name", ""));
                    source.put("id", "custom_" + java.util.UUID.randomUUID().toString());
                }
                String topic = req.optString("topic", "");
                source.put("topic", Catalog.isKnownTopic(topic) ? topic : (source.optString("topic", "custom").isEmpty() ? "custom" : source.optString("topic", "custom")));

                JSONArray configured = store.configured();
                JSONObject duplicate = null;
                for (int i = 0; i < configured.length(); i++) {
                    JSONObject entry = configured.optJSONObject(i);
                    if (entry != null && entry.optString("url", "").equals(source.optString("url", ""))) {
                        duplicate = entry;
                        break;
                    }
                }
                if (duplicate != null) {
                    duplicate.put("enabled", true);
                    store.persist(configured);
                    JSONArray preview = fetchSingleSource(duplicate, true);
                    JSONObject out = new JSONObject();
                    out.put("sources", configured);
                    out.put("previewCount", preview.length());
                    out.put("source", duplicate);
                    return json(200, out);
                }
                source.put("enabled", true);
                JSONArray preview = fetchSingleSource(source, true);
                if (source.optString("name", "").isEmpty() && preview.length() > 0) {
                    source.put("name", preview.optJSONObject(0).optString("sourceName", ""));
                }
                if (source.optString("name", "").isEmpty()) {
                    String handle = source.optString("handle", "");
                    source.put("name", !handle.isEmpty() ? "@" + handle : new URI(source.optString("url", "http://localhost")).getHost());
                }
                configured.put(source);
                store.persist(configured);
                JSONObject out = new JSONObject();
                out.put("sources", configured);
                out.put("previewCount", preview.length());
                out.put("source", source);
                return json(200, out);
            }
            if (path.startsWith("/api/sources/") && path.length() > "/api/sources/".length()) {
                String sourceId = path.substring("/api/sources/".length());
                if (sourceId.contains("/")) {
                    return error(404, "Маршрут не найден");
                }
                String decodedId;
                try {
                    decodedId = java.net.URLDecoder.decode(sourceId, "UTF-8");
                } catch (Exception e) {
                    decodedId = sourceId;
                }
                JSONArray configured = store.configured();
                int index = -1;
                for (int i = 0; i < configured.length(); i++) {
                    JSONObject entry = configured.optJSONObject(i);
                    if (entry != null && decodedId.equals(entry.optString("id", ""))) {
                        index = i;
                        break;
                    }
                }
                if (index < 0) {
                    return error(404, "Source not found");
                }
                if ("PATCH".equals(method)) {
                    JSONObject req = parseBody(body);
                    JSONObject entry = configured.optJSONObject(index);
                    if (req.has("enabled") && req.get("enabled") instanceof Boolean) {
                        entry.put("enabled", req.getBoolean("enabled"));
                    }
                    String topic = req.optString("topic", "");
                    if (Catalog.isKnownTopic(topic)) {
                        entry.put("topic", topic);
                    }
                    store.persist(configured);
                } else if ("DELETE".equals(method)) {
                    configured.remove(index);
                    store.persist(configured);
                } else {
                    return error(405, "Method not allowed");
                }
                JSONObject out = new JSONObject();
                out.put("sources", configured);
                return json(200, out);
            }
            if ("POST".equals(method) && path.equals("/api/sources/probe")) {
                JSONObject req = parseBody(body);
                JSONObject normalized = Parsers.normalizeSourceInput(
                        req.optString("input", req.optString("url", "")),
                        req.optString("name", ""));
                normalized.put("topic", req.optString("topic", "custom").trim());
                JSONArray testItems = fetchSingleSource(normalized, true);
                if (normalized.optString("name", "").isEmpty() && testItems.length() > 0) {
                    normalized.put("name", testItems.optJSONObject(0).optString("sourceName", ""));
                }
                if (normalized.optString("name", "").isEmpty()) {
                    String handle = normalized.optString("handle", "");
                    normalized.put("name", !handle.isEmpty() ? "@" + handle : new URI(normalized.optString("url", "http://localhost")).getHost());
                }
                JSONObject out = new JSONObject();
                out.put("source", normalized);
                out.put("previewCount", testItems.length());
                return json(200, out);
            }
            if ("GET".equals(method) && path.equals("/api/article")) {
                String targetUrl = query.get("url");
                if (targetUrl == null || targetUrl.isEmpty()) {
                    return error(400, "Некорректный адрес");
                }
                CacheEntry cached = articleCache.get(targetUrl);
                if (cached != null && System.currentTimeMillis() - cached.ts < ARTICLE_CACHE_TTL_MS) {
                    return json(200, cached.value);
                }
                Fetcher.Result res = Fetcher.fetch(targetUrl, Fetcher.MAX_TEXT_BYTES,
                        "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", 7000);
                JSONObject parsed = Parsers.extractReadableArticle(Fetcher.decodeResponseText(res.body, res.contentType), res.url);
                articleCache.put(targetUrl, new CacheEntry(System.currentTimeMillis(), parsed));
                return json(200, parsed);
            }
            if ("GET".equals(method) && path.equals("/api/source-icon")) {
                String targetUrl = query.get("url");
                if (targetUrl == null || targetUrl.isEmpty()) {
                    return error(400, "Некорректный адрес");
                }
                Fetcher.Result icon = fetchSourceIcon(targetUrl);
                return new Response(200, icon.contentType, icon.body);
            }
            if ("GET".equals(method) && path.equals("/api/image")) {
                String targetUrl = query.get("url");
                if (targetUrl == null || targetUrl.isEmpty()) {
                    return error(400, "Некорректный адрес");
                }
                CacheEntry cached = imageCache.get(targetUrl);
                if (cached != null && System.currentTimeMillis() - cached.ts < IMAGE_CACHE_TTL_MS) {
                    ImageEntry entry = (ImageEntry) cached.value;
                    return new Response(200, entry.contentType, entry.buffer);
                }
                String host = "";
                try {
                    host = new URI(targetUrl).getHost();
                } catch (Exception ignored) {
                }
                if (host == null) {
                    host = "";
                }
                host = host.toLowerCase(Locale.ROOT);
                Long deadUntil = deadImageHosts.get(host);
                if (deadUntil != null && System.currentTimeMillis() < deadUntil) {
                    return new Response(502, "text/plain; charset=utf-8", "Host unreachable".getBytes("UTF-8"));
                }
                Fetcher.Result res;
                try {
                    res = Fetcher.fetch(targetUrl, Fetcher.MAX_IMAGE_BYTES,
                            "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", 3200);
                } catch (Exception e) {
                    String msg = e.getMessage() == null ? "" : e.getMessage().toLowerCase(Locale.ROOT);
                    if (!host.isEmpty() && (msg.contains("timeout") || msg.contains("abort") || msg.contains("unknownhost")
                            || msg.contains("connection refused") || msg.contains("failed"))) {
                        deadImageHosts.put(host, System.currentTimeMillis() + DEAD_HOST_TTL_MS);
                    }
                    throw e;
                }
                String imageType = res.contentType.split(";")[0].trim().toLowerCase(Locale.ROOT);
                if (!imageType.equals("image/jpeg") && !imageType.equals("image/pjpeg") && !imageType.equals("image/jfif")
                        && !imageType.equals("image/png") && !imageType.equals("image/webp") && !imageType.equals("image/avif")
                        && !imageType.equals("image/gif") && !imageType.equals("image/bmp")) {
                    return new Response(415, "text/plain; charset=utf-8", "Unsupported media type".getBytes("UTF-8"));
                }
                if (res.body.length <= 1500 * 1024) {
                    imageCache.put(targetUrl, new CacheEntry(System.currentTimeMillis(), new ImageEntry(res.body, imageType)));
                }
                return new Response(200, imageType, res.body);
            }
            return error(404, "Маршрут не найден");
        } catch (Exception e) {
            String message = e.getMessage();
            return error(400, message == null || message.isEmpty() ? "Ошибка сервера" : message);
        }
    }

    private static final class ImageEntry {
        final byte[] buffer;
        final String contentType;

        ImageEntry(byte[] buffer, String contentType) {
            this.buffer = buffer;
            this.contentType = contentType;
        }
    }

    private static JSONObject parseBody(String body) {
        if (body == null || body.trim().isEmpty()) {
            return new JSONObject();
        }
        try {
            return new JSONObject(body);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private JSONArray sanitizeClientSources(JSONArray raw) {
        JSONArray valid = new JSONArray();
        if (raw == null) {
            return valid;
        }
        int limit = Math.min(raw.length(), MAX_SOURCES_PER_REQUEST);
        for (int i = 0; i < limit; i++) {
            JSONObject item = raw.optJSONObject(i);
            if (item == null) {
                continue;
            }
            String url = item.optString("url", "");
            if (url.isEmpty() || !Parsers.isSafePublicUrl(url)) {
                continue;
            }
            JSONObject out = new JSONObject();
            try {
                String id = item.optString("id", "");
                out.put("id", (id.isEmpty() ? url : id).length() > 80 ? (id.isEmpty() ? url : id).substring(0, 80) : (id.isEmpty() ? url : id));
                out.put("name", item.optString("name", "").trim().length() > 60 ? item.optString("name", "").trim().substring(0, 60) : item.optString("name", "").trim());
                out.put("kind", "telegram".equals(item.optString("kind", "")) ? "telegram" : "rss");
                out.put("handle", item.optString("handle", "").trim().length() > 60 ? item.optString("handle", "").trim().substring(0, 60) : item.optString("handle", "").trim());
                String topic = item.optString("topic", "custom").trim();
                out.put("topic", topic.length() > 32 ? topic.substring(0, 32) : topic);
                out.put("url", url);
                out.put("enabled", item.optBoolean("enabled", true));
            } catch (Exception ignored) {
            }
            valid.put(out);
        }
        return valid;
    }

    // ------------------------------------------------------------ feed build

    private JSONArray fetchSingleSource(JSONObject source, boolean forceRefresh) throws Exception {
        String kind = source.optString("kind", "rss");
        String url = source.optString("url", "");
        String cacheKey = kind + ":" + url;
        CacheEntry cached = sourceCache.get(cacheKey);
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.ts < SOURCE_CACHE_TTL_MS) {
            JSONArray items = (JSONArray) cached.value;
            JSONArray out = new JSONArray();
            for (int i = 0; i < items.length(); i++) {
                JSONObject copy = items.optJSONObject(i);
                if (copy == null) {
                    continue;
                }
                try {
                    copy.put("sourceId", source.optString("id", ""));
                    if (!source.optString("name", "").isEmpty()) {
                        copy.put("sourceName", source.optString("name"));
                    }
                    copy.put("topic", source.optString("topic", "").isEmpty() ? "custom" : source.optString("topic", "custom"));
                } catch (Exception ignored) {
                }
                out.put(copy);
            }
            return out;
        }

        Fetcher.Result res = Fetcher.fetch(url, Fetcher.MAX_TEXT_BYTES,
                "application/rss+xml, application/atom+xml, application/xml, application/json, text/html;q=0.9, */*;q=0.8",
                7000);
        String text = Fetcher.decodeResponseText(res.body, res.contentType);
        JSONArray parsed;
        if ("telegram".equals(kind)) {
            parsed = Parsers.parseTelegramHtml(text, source);
        } else if (res.contentType.toLowerCase(Locale.ROOT).contains("application/json") || text.trim().startsWith("{")) {
            parsed = Parsers.parseRedditJson(text, source);
        } else {
            parsed = Parsers.parseRssOrAtom(text, source);
        }
        sourceCache.put(cacheKey, new CacheEntry(System.currentTimeMillis(), parsed));

        JSONArray out = new JSONArray();
        for (int i = 0; i < parsed.length(); i++) {
            JSONObject copy = parsed.optJSONObject(i);
            if (copy == null) {
                continue;
            }
            try {
                copy.put("topic", source.optString("topic", "").isEmpty() ? "custom" : source.optString("topic", "custom"));
            } catch (Exception ignored) {
            }
            out.put(copy);
        }
        return out;
    }

    private JSONObject buildFeed(final JSONArray sources, boolean forceRefresh) throws Exception {
        final List<JSONObject> active = new ArrayList<JSONObject>();
        for (int i = 0; i < sources.length(); i++) {
            JSONObject s = sources.optJSONObject(i);
            if (s != null && s.optBoolean("enabled", true)) {
                active.add(s);
            }
        }

        List<Future<JSONArray>> futures = new ArrayList<Future<JSONArray>>();
        for (final JSONObject src : active) {
            futures.add(pool.submit(new java.util.concurrent.Callable<JSONArray>() {
                @Override
                public JSONArray call() throws Exception {
                    return fetchSingleSource(src, forceRefresh);
                }
            }));
        }

        List<JSONObject> allItems = new ArrayList<JSONObject>();
        JSONArray errors = new JSONArray();
        for (int i = 0; i < futures.size(); i++) {
            JSONObject src = active.get(i);
            try {
                JSONArray items = futures.get(i).get();
                for (int j = 0; j < items.length(); j++) {
                    JSONObject item = items.optJSONObject(j);
                    if (item != null) {
                        allItems.add(item);
                    }
                }
            } catch (Exception e) {
                Throwable cause = e.getCause() == null ? e : e.getCause();
                String message = cause.getMessage();
                JSONObject err = new JSONObject();
                try {
                    err.put("sourceId", src.optString("id", ""));
                    String name = src.optString("name", "");
                    if (name.isEmpty()) {
                        name = src.optString("handle", "");
                    }
                    if (name.isEmpty()) {
                        name = src.optString("url", "");
                    }
                    err.put("sourceName", name);
                    err.put("message", message == null || message.isEmpty() ? "Ошибка загрузки" : message);
                    Log.w("LentaApi", "source error " + err.optString("sourceName") + ": " + err.optString("message"));
                } catch (Exception ignored) {
                }
                errors.put(err);
            }
        }

        Collections.sort(allItems, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                long ta = a.optLong("publishedAt", 0);
                long tb = b.optLong("publishedAt", 0);
                return Long.compare(tb, ta);
            }
        });

        Set<String> seen = new java.util.HashSet<String>();
        JSONArray unique = new JSONArray();
        for (JSONObject item : allItems) {
            String link = item.optString("link", "");
            String key = !link.isEmpty() ? link : item.optString("id", "");
            if (!link.isEmpty()) {
                try {
                    URI u = new URI(link);
                    String query = u.getRawQuery();
                    if (query != null && !query.isEmpty()) {
                        List<String> kept = new ArrayList<String>();
                        for (String part : query.split("&")) {
                            if (part.isEmpty()) {
                                continue;
                            }
                            String name = part.contains("=") ? part.substring(0, part.indexOf('=')) : part;
                            if (name.startsWith("utm_") || name.equals("from")) {
                                continue;
                            }
                            kept.add(part);
                        }
                        StringBuilder sb = new StringBuilder();
                        sb.append(u.getScheme()).append("://").append(u.getHost());
                        if (u.getPort() > 0) {
                            sb.append(':').append(u.getPort());
                        }
                        sb.append(u.getPath() == null ? "" : u.getPath().replaceFirst("/$", ""));
                        if (!kept.isEmpty()) {
                            sb.append('?').append(String.join("&", kept));
                        }
                        key = sb.toString();
                    } else {
                        String path = u.getPath() == null ? "" : u.getPath().replaceFirst("/$", "");
                        key = u.getScheme() + "://" + u.getHost() + path;
                    }
                } catch (Exception ignored) {
                }
            }
            if (seen.contains(key)) {
                continue;
            }
            seen.add(key);
            unique.put(item);
            if (unique.length() >= 250) {
                break;
            }
        }

        JSONObject out = new JSONObject();
        try {
            out.put("items", unique);
            out.put("errors", errors);
            out.put("updatedAt", System.currentTimeMillis());
        } catch (Exception ignored) {
        }
        return out;
    }

    // ------------------------------------------------------------ source icon

    private Fetcher.Result fetchSourceIcon(String rawUrl) throws Exception {
        String pageUrl = Fetcher.assertSafeRemoteUrl(rawUrl);
        String cacheKey = new URI(pageUrl).getScheme() + "://" + new URI(pageUrl).getHost();
        CacheEntry cached = iconCache.get(cacheKey);
        if (cached != null && System.currentTimeMillis() - cached.ts < 60 * 60 * 1000) {
            return (Fetcher.Result) cached.value;
        }

        List<String> candidates = new ArrayList<String>();
        try {
            Fetcher.Result page = Fetcher.fetch(pageUrl, 512 * 1024, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", 7000);
            String html = new String(page.body, java.nio.charset.Charset.forName("UTF-8"));
            String href = findIconHref(html);
            if (!href.isEmpty()) {
                candidates.add(new URL(new URL(page.url), href).toString());
            }
        } catch (Exception ignored) {
        }
        candidates.add(new URL(new URL(pageUrl), "/favicon.ico").toString());

        Set<String> unique = new java.util.LinkedHashSet<String>(candidates);
        for (String candidate : unique) {
            try {
                Fetcher.Result icon = Fetcher.fetch(candidate, 512 * 1024,
                        "image/avif,image/webp,image/png,image/jpeg,image/svg+xml,image/*;q=0.8", 7000);
                String contentType = icon.contentType.split(";")[0].trim().toLowerCase(Locale.ROOT);
                if (!contentType.startsWith("image/")) {
                    continue;
                }
                Fetcher.Result result = new Fetcher.Result(candidate, contentType, icon.body);
                iconCache.put(cacheKey, new CacheEntry(System.currentTimeMillis(), result));
                return result;
            } catch (Exception ignored) {
            }
        }
        throw new Exception("Иконка не найдена");
    }

    private static String findIconHref(String html) {
        Matcher m = Pattern.compile("<link\\b([^>]+)>", Pattern.CASE_INSENSITIVE).matcher(html);
        while (m.find()) {
            String attributes = m.group(1);
            String rel = getAttrValue(attributes, "rel");
            String href = getAttrValue(attributes, "href");
            if (!href.isEmpty() && rel.matches("(?i).*(^|\\s)(shortcut\\s+)?icon(\\s|$).*")) {
                return href.replace("&amp;", "&");
            }
        }
        return "";
    }

    private static String getAttrValue(String attributes, String name) {
        Matcher m = Pattern.compile("\\b" + Pattern.quote(name) + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", Pattern.CASE_INSENSITIVE).matcher(attributes);
        if (!m.find()) {
            return "";
        }
        String v = m.group(1);
        if (v == null) {
            v = m.group(2);
        }
        if (v == null) {
            v = m.group(3);
        }
        return v == null ? "" : v;
    }
}
