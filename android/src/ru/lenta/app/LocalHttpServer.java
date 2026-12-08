package ru.lenta.app;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class LocalHttpServer {
    private static final long SOURCE_CACHE_TTL_MS = 3 * 60 * 1000L;
    private static final long DEAD_HOST_TTL_MS = 5 * 60 * 1000L;
    private static final long DEAD_FEED_HOST_TTL_MS = 3 * 60 * 1000L;
    private static final long INITIAL_FEED_WAIT_MS = 1800L;
    private static final long MAX_FEED_EMPTY_WAIT_MS = 3600L;
    private static final long MAX_IMAGE_CACHE_BYTES = 64L * 1024L * 1024L;
    private static final int MAX_IMAGE_CACHE_FILES = 450;
    private static final long MAX_ARTICLE_CACHE_BYTES = 16L * 1024L * 1024L;
    private static final int MAX_ARTICLE_CACHE_FILES = 200;
    private static final String USER_AGENT = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36";

    private final Context context;
    private final ExecutorService serverPool = Executors.newCachedThreadPool();
    private final ExecutorService fetchPool = Executors.newFixedThreadPool(16);
    private final Map<String, CachedFeed> memoryFeedCache = new ConcurrentHashMap<>();
    private final Map<String, Long> deadImageHosts = new ConcurrentHashMap<>();
    private final Map<String, Long> deadFeedHosts = new ConcurrentHashMap<>();
    private final AtomicInteger cacheWriteCounter = new AtomicInteger(0);
    private volatile long lastCacheTrimAt = 0L;
    private final File sourcesFile;
    private final File lastFeedFile;
    private final File imagesDir;
    private final File articlesDir;
    private final File otaDir;
    private final File otaWwwDir;
    private final File otaStagingDir;
    private final File otaConfigFile;
    private final File otaApkFile;
    private final Runnable apkInstallerCallback;
    private final Runnable clearWebCacheCallback;

    private ServerSocket serverSocket;
    private volatile boolean running;
    private int port;

    private JSONArray catalogTopics = new JSONArray();
    private JSONArray catalogSources = new JSONArray();
    private volatile boolean pendingWebReload = false;
    private volatile boolean apkAvailable = false;
    private volatile long latestApkVersionCode = 0;
    private volatile String latestApkVersionName = "";
    private volatile String pendingApkUrl = "";
    private volatile String pendingApkSha256 = "";

    private static final Set<String> ALLOWED_OTA_FILES = new HashSet<>();
    static {
        ALLOWED_OTA_FILES.add("index.html");
        ALLOWED_OTA_FILES.add("styles.css");
        ALLOWED_OTA_FILES.add("app.js");
        ALLOWED_OTA_FILES.add("icon.svg");
        ALLOWED_OTA_FILES.add("manifest.webmanifest");
        ALLOWED_OTA_FILES.add("catalog.json");
        ALLOWED_OTA_FILES.add("fonts/arimo-cyrillic.woff2");
        ALLOWED_OTA_FILES.add("fonts/arimo-cyrillic-ext.woff2");
        ALLOWED_OTA_FILES.add("fonts/arimo-latin.woff2");
        ALLOWED_OTA_FILES.add("fonts/arimo-latin-ext.woff2");
        ALLOWED_OTA_FILES.add("fonts/unbounded-cyrillic.woff2");
        ALLOWED_OTA_FILES.add("fonts/unbounded-latin.woff2");
    }

    private static final class CachedFeed {
        final long fetchedAt;
        final List<JSONObject> items;
        CachedFeed(long fetchedAt, List<JSONObject> items) {
            this.fetchedAt = fetchedAt;
            this.items = items;
        }
    }

    private static final class FetchResult {
        final String finalUrl;
        final String contentType;
        final byte[] body;
        FetchResult(String finalUrl, String contentType, byte[] body) {
            this.finalUrl = finalUrl;
            this.contentType = contentType;
            this.body = body;
        }
    }

    public LocalHttpServer(Context context, Runnable apkInstallerCallback, Runnable clearWebCacheCallback) {
        this.context = context.getApplicationContext();
        this.apkInstallerCallback = apkInstallerCallback;
        this.clearWebCacheCallback = clearWebCacheCallback;
        File filesDir = this.context.getFilesDir();
        File cacheDir = this.context.getCacheDir();
        this.sourcesFile = new File(filesDir, "sources.json");
        this.lastFeedFile = new File(filesDir, "last_feed.json");
        this.imagesDir = new File(cacheDir, "images");
        this.articlesDir = new File(cacheDir, "articles");
        this.otaDir = new File(filesDir, "ota");
        this.otaWwwDir = new File(this.otaDir, "www");
        this.otaStagingDir = new File(this.otaDir, "staging");
        this.otaConfigFile = new File(this.otaDir, "config.json");
        this.otaApkFile = new File(this.otaDir, "update.apk");
        this.imagesDir.mkdirs();
        this.articlesDir.mkdirs();
        this.otaDir.mkdirs();
        this.otaWwwDir.mkdirs();
        cleanupStaleWebOta();
        loadCatalogFromAssets();
        this.serverPool.execute(this::trimAllCaches);
    }

    private byte[] readBundledOrOtaAsset(String fileName) throws Exception {
        File otaFile = new File(otaWwwDir, fileName);
        if (otaFile.exists() && otaFile.isFile()) {
            try (FileInputStream fis = new FileInputStream(otaFile)) {
                return readAllBytes(fis, 2 * 1024 * 1024);
            }
        }
        try (InputStream is = context.getAssets().open("www/" + fileName)) {
            return readAllBytes(is, 2 * 1024 * 1024);
        }
    }

    private void loadCatalogFromAssets() {
        try {
            byte[] bytes = readBundledOrOtaAsset("catalog.json");
            JSONObject obj = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            catalogTopics = obj.optJSONArray("topics");
            catalogSources = obj.optJSONArray("sources");
            if (catalogTopics == null) catalogTopics = new JSONArray();
            if (catalogSources == null) catalogSources = new JSONArray();
        } catch (Exception ignored) {}
    }

    public synchronized int start() throws Exception {
        if (running) return port;
        serverSocket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;
        Thread acceptThread = new Thread(() -> {
            while (running) {
                try {
                    Socket client = serverSocket.accept();
                    serverPool.execute(() -> handleClient(client));
                } catch (Exception ignored) {
                    if (!running) break;
                }
            }
        }, "lenta-http-accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
        return port;
    }

    public synchronized void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (Exception ignored) {}
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(15000);
            InputStream in = s.getInputStream();
            OutputStream out = s.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];

            int contentLength = 0;
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                    String val = line.substring(colon + 1).trim();
                    if ("content-length".equals(name)) {
                        try { contentLength = Integer.parseInt(val); } catch (Exception ignored) {}
                    }
                }
            }

            byte[] reqBody = new byte[0];
            if (contentLength > 0 && contentLength <= 256 * 1024) {
                reqBody = new byte[contentLength];
                int read = 0;
                while (read < contentLength) {
                    int n = in.read(reqBody, read, contentLength - read);
                    if (n < 0) break;
                    read += n;
                }
            }

            int qIdx = rawTarget.indexOf('?');
            String path = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;
            String query = qIdx >= 0 ? rawTarget.substring(qIdx + 1) : "";
            Map<String, String> params = parseQuery(query);

            if (path.startsWith("/api/")) {
                handleApi(method, path, params, reqBody, out);
            } else {
                serveAsset(path, out);
            }
        } catch (Exception ignored) {}
    }

    private void handleApi(String method, String path, Map<String, String> params, byte[] reqBody, OutputStream out) throws Exception {
        try {
            if ("GET".equals(method) && "/api/catalog".equals(path)) {
                JSONObject res = new JSONObject();
                res.put("topics", catalogTopics);
                res.put("sources", catalogSources);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("GET".equals(method) && "/api/sources".equals(path)) {
                JSONObject res = new JSONObject();
                res.put("sources", getConfiguredSources());
                sendJson(out, 200, res.toString());
                return;
            }

            if ("GET".equals(method) && "/api/feed".equals(path)) {
                boolean refresh = "1".equals(params.get("refresh"));
                String topicsParam = params.get("topics");
                Set<String> selectedTopics = null;
                if (topicsParam != null) {
                    selectedTopics = new HashSet<>();
                    for (String t : topicsParam.split(",")) {
                        if (!t.trim().isEmpty()) selectedTopics.add(t.trim());
                    }
                }
                JSONArray configured = getConfiguredSources();
                List<JSONObject> active = new ArrayList<>();
                for (int i = 0; i < configured.length(); i++) {
                    JSONObject src = configured.getJSONObject(i);
                    if (!src.optBoolean("enabled", true)) continue;
                    String topic = src.optString("topic", "custom");
                    if (selectedTopics != null && !"custom".equals(topic) && !topic.isEmpty() && !selectedTopics.contains(topic)) {
                        continue;
                    }
                    active.add(src);
                }
                JSONObject feedData = buildFeedForSources(active, refresh);
                feedData.put("sources", configured);
                sendJson(out, 200, feedData.toString());
                return;
            }

            if ("POST".equals(method) && "/api/sources".equals(path)) {
                JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                String input = body.optString("input", body.optString("url", ""));
                String name = body.optString("name", "");
                String topic = body.optString("topic", "custom");
                JSONObject source = FeedParser.normalizeSourceInput(input, name);
                source.put("id", "custom_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
                source.put("topic", topic.isEmpty() ? "custom" : topic);

                JSONArray configured = getConfiguredSources();
                for (int i = 0; i < configured.length(); i++) {
                    JSONObject existing = configured.getJSONObject(i);
                    if (source.getString("url").equals(existing.optString("url"))) {
                        existing.put("enabled", true);
                        persistSources(configured);
                        List<JSONObject> preview = fetchSingleSource(existing, true);
                        JSONObject res = new JSONObject();
                        res.put("sources", configured);
                        res.put("previewCount", preview.size());
                        res.put("source", existing);
                        sendJson(out, 200, res.toString());
                        return;
                    }
                }
                List<JSONObject> preview = fetchSingleSource(source, true);
                if (source.optString("name", "").isEmpty() && !preview.isEmpty()) {
                    source.put("name", preview.get(0).optString("sourceName", ""));
                }
                if (source.optString("name", "").isEmpty()) {
                    String handle = source.optString("handle", "");
                    source.put("name", !handle.isEmpty() ? "@" + handle : URI.create(source.getString("url")).getHost());
                }
                configured.put(source);
                persistSources(configured);
                JSONObject res = new JSONObject();
                res.put("sources", configured);
                res.put("previewCount", preview.size());
                res.put("source", source);
                sendJson(out, 200, res.toString());
                return;
            }

            if (path.startsWith("/api/sources/") && ("PATCH".equals(method) || "DELETE".equals(method))) {
                String sourceId = URLDecoder.decode(path.substring("/api/sources/".length()), "UTF-8");
                JSONArray configured = getConfiguredSources();
                int idx = -1;
                for (int i = 0; i < configured.length(); i++) {
                    if (sourceId.equals(configured.getJSONObject(i).optString("id"))) {
                        idx = i;
                        break;
                    }
                }
                if (idx < 0) {
                    sendJson(out, 404, "{\"error\":\"Источник не найден\"}");
                    return;
                }
                if ("PATCH".equals(method)) {
                    JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                    if (body.has("enabled")) configured.getJSONObject(idx).put("enabled", body.getBoolean("enabled"));
                    if (body.has("topic")) configured.getJSONObject(idx).put("topic", body.getString("topic"));
                    if (body.has("name")) {
                        String newName = body.optString("name", "").trim();
                        if (!newName.isEmpty()) {
                            configured.getJSONObject(idx).put("name", newName.length() > 60 ? newName.substring(0, 60) : newName);
                        }
                    }
                } else {
                    configured.remove(idx);
                }
                persistSources(configured);
                JSONObject res = new JSONObject();
                res.put("sources", configured);
                sendJson(out, 200, res.toString());
                return;
            }

            if ("GET".equals(method) && "/api/article".equals(path)) {
                String targetUrl = params.getOrDefault("url", "");
                if (targetUrl.isEmpty()) {
                    sendJson(out, 400, "{\"error\":\"Не указан адрес\"}");
                    return;
                }
                String key = sha256(targetUrl);
                File cachedFile = new File(articlesDir, key + ".json");
                if (cachedFile.exists()) {
                    try (FileInputStream fis = new FileInputStream(cachedFile)) {
                        touchCacheFile(cachedFile);
                        byte[] bytes = readAllBytes(fis, 2 * 1024 * 1024);
                        sendJson(out, 200, new String(bytes, StandardCharsets.UTF_8));
                        return;
                    } catch (Exception ignored) {}
                }
                FetchResult res = httpFetch(targetUrl, 3 * 1024 * 1024, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", 4500, 6500);
                String html = FeedParser.decodeBytes(res.body, res.contentType);
                JSONObject parsed = FeedParser.extractReadableArticle(html, res.finalUrl);
                String json = parsed.toString();
                writeFileQuiet(cachedFile, json.getBytes(StandardCharsets.UTF_8));
                scheduleCacheTrimIfNeeded();
                sendJson(out, 200, json);
                return;
            }

            if ("GET".equals(method) && "/api/image".equals(path)) {
                String targetUrl = params.getOrDefault("url", "");
                serveCachedBinary(targetUrl, "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", 3500, out);
                return;
            }

            if ("GET".equals(method) && "/api/source-icon".equals(path)) {
                String targetUrl = params.getOrDefault("url", "");
                if (targetUrl.isEmpty()) {
                    sendStatus(out, 404, "Not found");
                    return;
                }
                String origin = URI.create(targetUrl).getScheme() + "://" + URI.create(targetUrl).getAuthority();
                String iconUrl = origin + "/favicon.ico";
                serveCachedBinary(iconUrl, "image/png,image/x-icon,image/*;q=0.8", 2500, out);
                return;
            }

            if ("GET".equals(method) && "/api/cache/stats".equals(path)) {
                sendJson(out, 200, buildCacheStatsJson().toString());
                return;
            }

            if ("POST".equals(method) && "/api/cache/clear".equals(path)) {
                clearMediaCaches();
                sendJson(out, 200, buildCacheStatsJson().toString());
                return;
            }

            if ("GET".equals(method) && "/api/ota/status".equals(path)) {
                sendJson(out, 200, buildOtaStatusJson().toString());
                return;
            }

            if ("POST".equals(method) && "/api/ota/config".equals(path)) {
                JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                String otaUrl = validateOtaUrl(body.optString("otaUrl", ""));
                JSONObject cfg = readOtaConfig();
                cfg.put("otaUrl", otaUrl);
                cfg.put("otaUrlCleared", otaUrl.isEmpty());
                cfg.put("lastError", "");
                writeFileQuiet(otaConfigFile, cfg.toString(2).getBytes(StandardCharsets.UTF_8));
                sendJson(out, 200, buildOtaStatusJson().toString());
                return;
            }

            if ("POST".equals(method) && "/api/ota/check".equals(path)) {
                JSONObject checkRes = performOtaCheck();
                sendJson(out, 200, checkRes.toString());
                return;
            }

            if ("POST".equals(method) && "/api/ota/ack".equals(path)) {
                pendingWebReload = false;
                sendJson(out, 200, buildOtaStatusJson().toString());
                return;
            }

            if ("POST".equals(method) && "/api/ota/install-apk".equals(path)) {
                performApkDownloadAndInstall();
                sendJson(out, 200, "{\"started\":true}");
                return;
            }

            sendJson(out, 404, "{\"error\":\"Маршрут не найден\"}");
        } catch (Exception err) {
            String msg = err.getMessage() != null ? err.getMessage() : "Ошибка";
            JSONObject errObj = new JSONObject();
            errObj.put("error", msg);
            sendJson(out, 400, errObj.toString());
        }
    }

    private void serveCachedBinary(String targetUrl, String accept, int timeoutMs, OutputStream out) throws Exception {
        if (targetUrl == null || targetUrl.isEmpty()) {
            sendStatus(out, 400, "Bad URL");
            return;
        }
        String key = sha256(targetUrl);
        File binFile = new File(imagesDir, key + ".bin");
        File typeFile = new File(imagesDir, key + ".type");

        if (binFile.exists() && typeFile.exists()) {
            try (FileInputStream fis = new FileInputStream(binFile);
                 FileInputStream tis = new FileInputStream(typeFile)) {
                touchCacheFile(binFile);
                byte[] buf = readAllBytes(fis, 6 * 1024 * 1024);
                String ctype = new String(readAllBytes(tis, 256), StandardCharsets.UTF_8).trim();
                sendBytes(out, 200, ctype.isEmpty() ? "image/jpeg" : ctype, buf, "no-store");
                return;
            } catch (Exception ignored) {}
        }

        String host = "";
        try { host = URI.create(targetUrl).getHost().toLowerCase(Locale.ROOT); } catch (Exception ignored) {}
        Long deadUntil = deadImageHosts.get(host);
        if (deadUntil != null && System.currentTimeMillis() < deadUntil) {
            sendStatus(out, 502, "Host unreachable");
            return;
        }

        FetchResult res;
        try {
            res = httpFetch(targetUrl, 6 * 1024 * 1024, accept, timeoutMs, timeoutMs);
        } catch (Exception e) {
            if (!host.isEmpty()) {
                deadImageHosts.put(host, System.currentTimeMillis() + DEAD_HOST_TTL_MS);
            }
            sendStatus(out, 502, "Fetch failed");
            return;
        }

        String contentType = res.contentType.split(";")[0].trim().toLowerCase(Locale.ROOT);
        if (!contentType.startsWith("image/")) {
            sendStatus(out, 415, "Unsupported media type");
            return;
        }
        if (res.body.length <= 2 * 1024 * 1024) {
            writeFileQuiet(binFile, res.body);
            writeFileQuiet(typeFile, contentType.getBytes(StandardCharsets.UTF_8));
            scheduleCacheTrimIfNeeded();
        }
        sendBytes(out, 200, contentType, res.body, "no-store");
    }

    private synchronized JSONArray getConfiguredSources() {
        Map<String, JSONObject> byId = new HashMap<>();
        List<JSONObject> custom = new ArrayList<>();
        boolean hasStoredFile = sourcesFile.exists();

        if (hasStoredFile) {
            try (FileInputStream fis = new FileInputStream(sourcesFile)) {
                JSONArray stored = new JSONArray(new String(readAllBytes(fis, 1024 * 1024), StandardCharsets.UTF_8));
                Set<String> knownIds = new HashSet<>();
                for (int i = 0; i < catalogSources.length(); i++) {
                    knownIds.add(catalogSources.getJSONObject(i).optString("id"));
                }
                for (int i = 0; i < stored.length(); i++) {
                    JSONObject s = stored.optJSONObject(i);
                    if (s == null) continue;
                    String id = s.optString("id");
                    if (knownIds.contains(id)) byId.put(id, s);
                    else custom.add(s);
                }
            } catch (Exception ignored) {}
        }

        JSONArray merged = new JSONArray();
        for (int i = 0; i < catalogSources.length(); i++) {
            try {
                JSONObject cat = new JSONObject(catalogSources.getJSONObject(i).toString());
                JSONObject saved = byId.get(cat.optString("id"));
                boolean defaultEn = cat.optBoolean("defaultEnabled", false);
                boolean enabled = hasStoredFile ? (saved != null ? saved.optBoolean("enabled", true) : defaultEn) : true;
                cat.put("enabled", enabled);
                if (saved != null) {
                    if (!saved.optString("topic", "").isEmpty()) cat.put("topic", saved.optString("topic"));
                    if (!saved.optString("name", "").trim().isEmpty()) cat.put("name", saved.optString("name").trim());
                }
                merged.put(cat);
            } catch (Exception ignored) {}
        }
        for (JSONObject c : custom) merged.put(c);
        if (!hasStoredFile) persistSources(merged);
        return merged;
    }

    private synchronized void persistSources(JSONArray sources) {
        try {
            JSONArray toSave = new JSONArray();
            for (int i = 0; i < sources.length(); i++) {
                JSONObject s = sources.getJSONObject(i);
                if (s.optBoolean("enabled", true) || s.optBoolean("defaultEnabled", false) || s.optString("id").startsWith("custom_")) {
                    toSave.put(s);
                }
            }
            writeFileQuiet(sourcesFile, toSave.toString(2).getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
    }

    private JSONObject buildFeedForSources(List<JSONObject> active, boolean forceRefresh) throws Exception {
        if (forceRefresh) {
            deadFeedHosts.clear();
        }
        List<Future<List<JSONObject>>> futures = new ArrayList<>(active.size());
        for (JSONObject src : active) {
            futures.add(fetchPool.submit(() -> fetchSingleSource(src, forceRefresh)));
        }

        long startedAt = System.currentTimeMillis();
        long initialDeadline = startedAt + INITIAL_FEED_WAIT_MS;
        long maxDeadline = startedAt + MAX_FEED_EMPTY_WAIT_MS;

        boolean[] collected = new boolean[active.size()];
        List<JSONObject> allItems = new ArrayList<>();
        JSONArray errors = new JSONArray();
        int doneCount = 0;

        while (doneCount < active.size()) {
            for (int i = 0; i < active.size(); i++) {
                if (collected[i] || !futures.get(i).isDone()) continue;
                collected[i] = true;
                doneCount++;
                JSONObject src = active.get(i);
                try {
                    allItems.addAll(futures.get(i).get());
                } catch (Exception e) {
                    JSONObject err = new JSONObject();
                    err.put("sourceId", src.optString("id"));
                    err.put("sourceName", src.optString("name", src.optString("url")));
                    Throwable cause = e.getCause() != null ? e.getCause() : e;
                    err.put("message", cause.getMessage() != null ? cause.getMessage() : "Ошибка загрузки");
                    errors.put(err);
                }
            }
            if (doneCount >= active.size()) break;
            long now = System.currentTimeMillis();
            if ((now >= initialDeadline && !allItems.isEmpty()) || now >= maxDeadline) {
                break;
            }
            try { Thread.sleep(35L); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
        }

        boolean hasPending = doneCount < active.size();

        // Если сеть полностью недоступна и ничего не загрузилось — отдаём последний сохранённый фид с диска
        if (allItems.isEmpty() && !hasPending && !active.isEmpty() && lastFeedFile.exists()) {
            try (FileInputStream fis = new FileInputStream(lastFeedFile)) {
                JSONObject saved = new JSONObject(new String(readAllBytes(fis, 4 * 1024 * 1024), StandardCharsets.UTF_8));
                saved.put("offlineFallback", true);
                return saved;
            } catch (Exception ignored) {}
        }

        JSONObject result = assembleFeedResult(allItems, errors);
        if (hasPending) {
            result.put("partial", true);
            List<JSONObject> activeSnapshot = new ArrayList<>(active);
            serverPool.execute(() -> finishRemainingFeedFutures(activeSnapshot, futures));
        } else if (result.optJSONArray("items") != null && result.optJSONArray("items").length() > 0) {
            writeFileQuiet(lastFeedFile, result.toString().getBytes(StandardCharsets.UTF_8));
        }
        return result;
    }

    private void finishRemainingFeedFutures(List<JSONObject> active, List<Future<List<JSONObject>>> futures) {
        List<JSONObject> allItems = new ArrayList<>();
        JSONArray errors = new JSONArray();
        for (int i = 0; i < active.size(); i++) {
            JSONObject src = active.get(i);
            try {
                allItems.addAll(futures.get(i).get());
            } catch (Exception e) {
                try {
                    JSONObject err = new JSONObject();
                    err.put("sourceId", src.optString("id"));
                    err.put("sourceName", src.optString("name", src.optString("url")));
                    Throwable cause = e.getCause() != null ? e.getCause() : e;
                    err.put("message", cause.getMessage() != null ? cause.getMessage() : "Ошибка загрузки");
                    errors.put(err);
                } catch (Exception ignored) {}
            }
        }
        if (!allItems.isEmpty()) {
            try {
                JSONObject full = assembleFeedResult(allItems, errors);
                writeFileQuiet(lastFeedFile, full.toString().getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {}
        }
    }

    private static JSONObject assembleFeedResult(List<JSONObject> allItems, JSONArray errors) throws Exception {
        Collections.sort(allItems, (a, b) -> Long.compare(b.optLong("publishedAt", 0L), a.optLong("publishedAt", 0L)));

        Set<String> seen = new HashSet<>();
        JSONArray uniqueItems = new JSONArray();
        for (JSONObject item : allItems) {
            String link = item.optString("link", "");
            String key = canonicalDedupeKey(link, item.optString("id", ""));
            if (seen.contains(key)) continue;
            seen.add(key);
            uniqueItems.put(item);
            if (uniqueItems.length() >= 250) break;
        }

        JSONObject result = new JSONObject();
        result.put("items", uniqueItems);
        result.put("errors", errors);
        result.put("updatedAt", System.currentTimeMillis());
        return result;
    }

    private static String canonicalDedupeKey(String link, String id) {
        if (link == null || link.isEmpty()) return id;
        try {
            URI u = URI.create(link);
            String q = u.getRawQuery();
            StringBuilder cleanQ = new StringBuilder();
            if (q != null && !q.isEmpty()) {
                for (String pair : q.split("&")) {
                    if (pair.startsWith("utm_") || pair.startsWith("from=")) continue;
                    if (cleanQ.length() > 0) cleanQ.append('&');
                    cleanQ.append(pair);
                }
            }
            String path = u.getRawPath() != null ? u.getRawPath().replaceAll("/$", "") : "";
            return u.getScheme() + "://" + u.getAuthority() + path + (cleanQ.length() > 0 ? "?" + cleanQ : "");
        } catch (Exception e) {
            return link;
        }
    }

    private List<JSONObject> fetchSingleSource(JSONObject source, boolean forceRefresh) throws Exception {
        String kind = source.optString("kind", "rss");
        String url = source.optString("url", "");
        String cacheKey = kind + ":" + url;
        CachedFeed cached = memoryFeedCache.get(cacheKey);
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.fetchedAt < SOURCE_CACHE_TTL_MS) {
            return cloneWithSourceMeta(cached.items, source);
        }

        String host = "";
        try { host = URI.create(url).getHost().toLowerCase(Locale.ROOT); } catch (Exception ignored) {}
        if (!forceRefresh && !host.isEmpty()) {
            Long deadUntil = deadFeedHosts.get(host);
            if (deadUntil != null && System.currentTimeMillis() < deadUntil) {
                throw new Exception("Хост временно недоступен");
            }
        }

        FetchResult res;
        try {
            res = httpFetch(url, 3 * 1024 * 1024, "application/rss+xml, application/atom+xml, application/xml, application/json, text/html;q=0.9, */*;q=0.8", 3000, 4000);
        } catch (Exception e) {
            if (!host.isEmpty()) {
                deadFeedHosts.put(host, System.currentTimeMillis() + DEAD_FEED_HOST_TTL_MS);
            }
            throw e;
        }
        String text = FeedParser.decodeBytes(res.body, res.contentType);
        List<JSONObject> parsed;
        if ("telegram".equals(kind)) {
            parsed = FeedParser.parseTelegramHtml(text, source);
        } else if (res.contentType.toLowerCase(Locale.ROOT).contains("application/json")
                || url.contains("reddit.com")
                || text.trim().startsWith("{")) {
            parsed = FeedParser.parseRedditJson(text, source);
        } else {
            parsed = FeedParser.parseRssOrAtom(text, source);
        }
        if (!host.isEmpty()) deadFeedHosts.remove(host);
        memoryFeedCache.put(cacheKey, new CachedFeed(System.currentTimeMillis(), parsed));
        return cloneWithSourceMeta(parsed, source);
    }

    private static List<JSONObject> cloneWithSourceMeta(List<JSONObject> items, JSONObject source) {
        List<JSONObject> out = new ArrayList<>(items.size());
        String topic = source.optString("topic", "custom");
        String id = source.optString("id", "");
        String name = source.optString("name", "");
        for (JSONObject item : items) {
            try {
                JSONObject copy = new JSONObject(item.toString());
                copy.put("topic", topic);
                if (!id.isEmpty()) copy.put("sourceId", id);
                if (!name.isEmpty()) copy.put("sourceName", name);
                out.add(copy);
            } catch (Exception ignored) {}
        }
        return out;
    }

    private FetchResult httpFetch(String rawUrl, int maxBytes, String accept, int timeoutMs) throws Exception {
        return httpFetch(rawUrl, maxBytes, accept, timeoutMs, timeoutMs);
    }

    private FetchResult httpFetch(String rawUrl, int maxBytes, String accept, int connectTimeoutMs, int readTimeoutMs) throws Exception {
        String current = rawUrl;
        for (int i = 0; i < 4; i++) {
            HttpURLConnection conn = (HttpURLConnection) URI.create(current).toURL().openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept", accept);
            conn.setRequestProperty("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("Pragma", "no-cache");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new Exception("HTTP " + code);
                current = URI.create(current).resolve(loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new Exception("HTTP " + code);
            }
            String contentType = conn.getContentType() != null ? conn.getContentType() : "";
            byte[] data;
            try (InputStream is = conn.getInputStream()) {
                data = readAllBytes(is, maxBytes);
            } finally {
                conn.disconnect();
            }
            return new FetchResult(current, contentType, data);
        }
        throw new Exception("Слишком много перенаправлений");
    }

    private void serveAsset(String reqPath, OutputStream out) throws Exception {
        String clean = "/".equals(reqPath) ? "/index.html" : reqPath;
        if (clean.contains("..")) {
            sendStatus(out, 403, "Forbidden");
            return;
        }
        String name = clean.startsWith("/") ? clean.substring(1) : clean;
        try {
            byte[] data = readBundledOrOtaAsset(name);
            if ("index.html".equals(name)) {
                pendingWebReload = false;
            }
            String cacheHeader = name.endsWith(".woff2") ? "no-cache" : "no-store, must-revalidate";
            sendBytes(out, 200, guessMime(clean), data, cacheHeader);
        } catch (Exception e) {
            sendStatus(out, 404, "Not found");
        }
    }

    private JSONObject readBuiltinOtaMeta() {
        try (InputStream is = context.getAssets().open("www/ota-meta.json")) {
            byte[] bytes = readAllBytes(is, 64 * 1024);
            return new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private long getBuiltinWebVersion() {
        return readBuiltinOtaMeta().optLong("webVersion", 1L);
    }

    private long getApkVersionCode() {
        try {
            PackageInfo pi = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return pi.getLongVersionCode();
            return pi.versionCode;
        } catch (Exception e) {
            return 1L;
        }
    }

    private String getApkVersionName() {
        try {
            PackageInfo pi = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : "1.0";
        } catch (Exception e) {
            return "1.0";
        }
    }

    private JSONObject readOtaConfig() {
        if (otaConfigFile.exists()) {
            try (FileInputStream fis = new FileInputStream(otaConfigFile)) {
                JSONObject saved = new JSONObject(new String(readAllBytes(fis, 64 * 1024), StandardCharsets.UTF_8));
                if (!saved.optBoolean("otaUrlCleared", false) && saved.optString("otaUrl", "").trim().isEmpty()) {
                    saved.put("otaUrl", readBuiltinOtaMeta().optString("defaultOtaUrl", ""));
                }
                return saved;
            } catch (Exception ignored) {}
        }
        JSONObject def = new JSONObject();
        try {
            def.put("otaUrl", readBuiltinOtaMeta().optString("defaultOtaUrl", ""));
            def.put("webVersion", getBuiltinWebVersion());
            def.put("lastCheckAt", 0L);
            def.put("lastError", "");
        } catch (Exception ignored) {}
        return def;
    }

    private void cleanupStaleWebOta() {
        try {
            JSONObject cfg = readOtaConfig();
            long builtinWeb = getBuiltinWebVersion();
            long savedWeb = cfg.optLong("webVersion", 0L);
            if (savedWeb <= builtinWeb) {
                deleteDirRecursive(otaWwwDir);
                otaWwwDir.mkdirs();
                cfg.put("webVersion", builtinWeb);
                writeFileQuiet(otaConfigFile, cfg.toString(2).getBytes(StandardCharsets.UTF_8));
            }
            if (otaApkFile.exists()) {
                PackageInfo pi = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
                if (pi != null && pi.lastUpdateTime > otaApkFile.lastModified()) {
                    otaApkFile.delete();
                }
            }
        } catch (Exception ignored) {}
    }

    private static void touchCacheFile(File file) {
        long now = System.currentTimeMillis();
        if (now - file.lastModified() > 60L * 60L * 1000L) {
            file.setLastModified(now);
        }
    }

    private void scheduleCacheTrimIfNeeded() {
        int count = cacheWriteCounter.incrementAndGet();
        long now = System.currentTimeMillis();
        if (count >= 16 || now - lastCacheTrimAt > 30_000L) {
            cacheWriteCounter.set(0);
            lastCacheTrimAt = now;
            serverPool.execute(this::trimAllCaches);
        }
    }

    private synchronized void trimAllCaches() {
        trimDirToLimit(imagesDir, MAX_IMAGE_CACHE_BYTES, MAX_IMAGE_CACHE_FILES, true);
        trimDirToLimit(articlesDir, MAX_ARTICLE_CACHE_BYTES, MAX_ARTICLE_CACHE_FILES, false);
    }

    private static void trimDirToLimit(File dir, long maxBytes, int maxFiles, boolean imagePairs) {
        if (dir == null || !dir.exists()) return;
        File[] raw = dir.listFiles();
        if (raw == null || raw.length == 0) return;

        List<File> primary = new ArrayList<>();
        long totalBytes = 0L;
        for (File f : raw) {
            if (!f.isFile()) continue;
            totalBytes += f.length();
            if (imagePairs) {
                String n = f.getName();
                if (n.endsWith(".bin")) {
                    primary.add(f);
                } else if (n.endsWith(".type")) {
                    File bin = new File(dir, n.substring(0, n.length() - 5) + ".bin");
                    if (!bin.exists()) {
                        totalBytes -= f.length();
                        f.delete();
                    }
                }
            } else {
                primary.add(f);
            }
        }

        if (totalBytes <= maxBytes && primary.size() <= maxFiles) return;
        Collections.sort(primary, Comparator.comparingLong(File::lastModified));
        int remaining = primary.size();
        for (File f : primary) {
            if (totalBytes <= maxBytes && remaining <= maxFiles) break;
            long len = f.length();
            if (f.delete()) {
                totalBytes -= len;
                remaining--;
            }
            if (imagePairs) {
                String n = f.getName();
                File typeFile = new File(dir, n.substring(0, n.length() - 4) + ".type");
                if (typeFile.exists()) {
                    long tLen = typeFile.length();
                    if (typeFile.delete()) totalBytes -= tLen;
                }
            }
        }
    }

    private static long[] measureDirStats(File dir, String suffixFilter) {
        long bytes = 0L;
        long count = 0L;
        if (dir != null && dir.exists()) {
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (!f.isFile()) continue;
                    bytes += f.length();
                    if (suffixFilter == null || f.getName().endsWith(suffixFilter)) {
                        count++;
                    }
                }
            }
        }
        return new long[] { bytes, count };
    }

    private JSONObject buildCacheStatsJson() throws Exception {
        long[] img = measureDirStats(imagesDir, ".bin");
        long[] art = measureDirStats(articlesDir, ".json");
        JSONObject out = new JSONObject();
        out.put("imagesBytes", img[0]);
        out.put("imageCount", img[1]);
        out.put("articlesBytes", art[0]);
        out.put("articleCount", art[1]);
        out.put("maxImageMb", MAX_IMAGE_CACHE_BYTES / (1024L * 1024L));
        out.put("maxArticleMb", MAX_ARTICLE_CACHE_BYTES / (1024L * 1024L));
        return out;
    }

    private synchronized void clearMediaCaches() {
        deleteDirRecursive(imagesDir);
        deleteDirRecursive(articlesDir);
        imagesDir.mkdirs();
        articlesDir.mkdirs();
        deadImageHosts.clear();
        deadFeedHosts.clear();
        if (clearWebCacheCallback != null) {
            clearWebCacheCallback.run();
        }
    }

    private static String validateOtaUrl(String raw) throws Exception {
        String trimmed = raw == null ? "" : raw.trim();
        if (trimmed.isEmpty()) return "";
        URI uri = URI.create(trimmed);
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
        String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
        if (host.isEmpty()) throw new Exception("Укажите корректный адрес манифеста");
        boolean isLocal = host.startsWith("192.168.") || host.startsWith("10.") || "127.0.0.1".equals(host);
        if (!"https".equals(scheme) && !(isLocal && "http".equals(scheme))) {
            throw new Exception("Вне домашней сети поддерживается только HTTPS");
        }
        return uri.toString();
    }

    private JSONObject buildOtaStatusJson() throws Exception {
        JSONObject cfg = readOtaConfig();
        JSONObject out = new JSONObject();
        out.put("supported", true);
        out.put("apkVersionCode", getApkVersionCode());
        out.put("apkVersionName", getApkVersionName());
        out.put("webVersion", Math.max(getBuiltinWebVersion(), cfg.optLong("webVersion", 1L)));
        out.put("otaUrl", cfg.optString("otaUrl", ""));
        out.put("lastCheckAt", cfg.optLong("lastCheckAt", 0L));
        out.put("lastError", cfg.optString("lastError", ""));
        out.put("pendingReload", pendingWebReload);
        out.put("apkAvailable", apkAvailable);
        out.put("latestApkVersionCode", latestApkVersionCode);
        out.put("latestApkVersionName", latestApkVersionName);
        return out;
    }

    private synchronized JSONObject performOtaCheck() throws Exception {
        JSONObject cfg = readOtaConfig();
        String otaUrl = validateOtaUrl(cfg.optString("otaUrl", ""));
        if (otaUrl.isEmpty()) {
            throw new Exception("Укажите HTTPS-адрес манифеста обновлений");
        }
        try {
            String fetchManifestUrl = otaUrl + (otaUrl.contains("?") ? "&" : "?") + "_ota=" + (System.currentTimeMillis() / 1000L);
            FetchResult res = httpFetch(fetchManifestUrl, 512 * 1024, "application/json, */*;q=0.5", 7000);
            JSONObject manifest = new JSONObject(new String(res.body, StandardCharsets.UTF_8));
            URI baseUri = URI.create(res.finalUrl);

            long currentWeb = Math.max(getBuiltinWebVersion(), cfg.optLong("webVersion", 1L));
            long remoteWeb = manifest.optLong("webVersion", 0L);
            boolean updatedWeb = false;

            if (remoteWeb > currentWeb && manifest.has("files")) {
                JSONObject files = manifest.getJSONObject("files");
                deleteDirRecursive(otaStagingDir);
                otaStagingDir.mkdirs();

                for (String name : ALLOWED_OTA_FILES) {
                    if (!files.has(name)) continue;
                    JSONObject entry = files.getJSONObject(name);
                    String relUrl = entry.getString("url");
                    String expectedSha = entry.getString("sha256").toLowerCase(Locale.ROOT);
                    String resolvedUrl = validateOtaUrl(baseUri.resolve(relUrl).toString());
                    FetchResult fileRes = httpFetch(resolvedUrl, 2 * 1024 * 1024, "*/*", 8000);
                    String actualSha = sha256Bytes(fileRes.body);
                    if (!actualSha.equals(expectedSha)) {
                        throw new Exception("Ошибка проверки контрольной суммы: " + name);
                    }
                    File stagedFile = new File(otaStagingDir, name);
                    if (stagedFile.getParentFile() != null) stagedFile.getParentFile().mkdirs();
                    writeFileQuiet(stagedFile, fileRes.body);
                }

                for (String name : ALLOWED_OTA_FILES) {
                    File staged = new File(otaStagingDir, name);
                    if (staged.exists()) {
                        try (FileInputStream fis = new FileInputStream(staged)) {
                            byte[] data = readAllBytes(fis, 2 * 1024 * 1024);
                            File destFile = new File(otaWwwDir, name);
                            if (destFile.getParentFile() != null) destFile.getParentFile().mkdirs();
                            writeFileQuiet(destFile, data);
                        }
                    }
                }
                deleteDirRecursive(otaStagingDir);
                cfg.put("webVersion", remoteWeb);
                pendingWebReload = true;
                updatedWeb = true;
                loadCatalogFromAssets();
                if (clearWebCacheCallback != null) {
                    clearWebCacheCallback.run();
                }
            }

            long currentApk = getApkVersionCode();
            long remoteApk = manifest.optLong("apkVersionCode", 0L);
            if (remoteApk > currentApk && manifest.has("apkUrl") && manifest.has("apkSha256")) {
                apkAvailable = true;
                latestApkVersionCode = remoteApk;
                latestApkVersionName = manifest.optString("apkVersionName", String.valueOf(remoteApk));
                pendingApkUrl = validateOtaUrl(baseUri.resolve(manifest.getString("apkUrl")).toString());
                pendingApkSha256 = manifest.getString("apkSha256").toLowerCase(Locale.ROOT);
            } else {
                apkAvailable = false;
            }

            cfg.put("lastCheckAt", System.currentTimeMillis());
            cfg.put("lastError", "");
            writeFileQuiet(otaConfigFile, cfg.toString(2).getBytes(StandardCharsets.UTF_8));

            JSONObject status = buildOtaStatusJson();
            status.put("updatedWeb", updatedWeb);
            return status;
        } catch (Exception err) {
            cfg.put("lastCheckAt", System.currentTimeMillis());
            cfg.put("lastError", err.getMessage() != null ? err.getMessage() : "Ошибка проверки");
            writeFileQuiet(otaConfigFile, cfg.toString(2).getBytes(StandardCharsets.UTF_8));
            throw err;
        }
    }

    private synchronized void performApkDownloadAndInstall() throws Exception {
        if (!apkAvailable || pendingApkUrl.isEmpty() || pendingApkSha256.isEmpty()) {
            throw new Exception("Нет доступного APK-обновления");
        }
        FetchResult res = httpFetch(pendingApkUrl, 30 * 1024 * 1024, "application/vnd.android.package-archive, */*;q=0.5", 20000);
        String actualSha = sha256Bytes(res.body);
        if (!actualSha.equals(pendingApkSha256)) {
            throw new Exception("Контрольная сумма APK не совпала");
        }
        writeFileQuiet(otaApkFile, res.body);
        if (apkInstallerCallback != null) {
            apkInstallerCallback.run();
        }
    }

    private static String sha256Bytes(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(data);
            StringBuilder sb = new StringBuilder();
            for (byte b : dig) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static void deleteDirRecursive(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File c : children) {
                if (c.isDirectory()) deleteDirRecursive(c);
                else c.delete();
            }
        }
        dir.delete();
    }

    private static String guessMime(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".webmanifest")) return "application/manifest+json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private static void sendJson(OutputStream out, int status, String json) throws Exception {
        sendBytes(out, status, "application/json; charset=utf-8", json.getBytes(StandardCharsets.UTF_8), "no-store");
    }

    private static void sendStatus(OutputStream out, int status, String text) throws Exception {
        sendBytes(out, status, "text/plain; charset=utf-8", text.getBytes(StandardCharsets.UTF_8), "no-store");
    }

    private static void sendBytes(OutputStream out, int status, String contentType, byte[] body, String cacheControl) throws Exception {
        String header = "HTTP/1.1 " + status + " OK\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cache-Control: " + cacheControl + "\r\n"
                + "X-Content-Type-Options: nosniff\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    private static byte[] readAllBytes(InputStream is, int maxBytes) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = is.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) throw new Exception("Ответ превышает допустимый размер");
            bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') bos.write(b);
        }
        if (b == -1 && bos.size() == 0) return null;
        return bos.toString("UTF-8");
    }

    private static Map<String, String> parseQuery(String query) {
        Map<String, String> map = new HashMap<>();
        if (query == null || query.isEmpty()) return map;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                try {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                } catch (Exception ignored) {}
            }
        }
        return map;
    }

    private static String sha256(String s) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : dig) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf(s.hashCode());
        }
    }

    private static void writeFileQuiet(File file, byte[] bytes) {
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(bytes);
        } catch (Exception ignored) {}
    }
}
