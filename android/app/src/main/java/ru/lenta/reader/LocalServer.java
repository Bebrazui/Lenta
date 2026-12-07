package ru.lenta.reader;

import android.content.res.AssetManager;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Minimal HTTP server bound to 127.0.0.1 that serves the bundled web app and the JSON API. */
public final class LocalServer {

    private static final Map<String, String> MIME_TYPES = new HashMap<String, String>();

    static {
        MIME_TYPES.put(".html", "text/html; charset=utf-8");
        MIME_TYPES.put(".css", "text/css; charset=utf-8");
        MIME_TYPES.put(".js", "application/javascript; charset=utf-8");
        MIME_TYPES.put(".json", "application/json; charset=utf-8");
        MIME_TYPES.put(".webmanifest", "application/manifest+json; charset=utf-8");
        MIME_TYPES.put(".svg", "image/svg+xml");
        MIME_TYPES.put(".png", "image/png");
        MIME_TYPES.put(".jpg", "image/jpeg");
        MIME_TYPES.put(".jpeg", "image/jpeg");
        MIME_TYPES.put(".webp", "image/webp");
        MIME_TYPES.put(".ico", "image/x-icon");
        MIME_TYPES.put(".txt", "text/plain; charset=utf-8");
    }

    private final AssetManager assets;
    private final Api api;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private ServerSocket serverSocket;
    private Thread acceptThread;

    public LocalServer(AssetManager assets, Api api) {
        this.assets = assets;
        this.api = api;
    }

    public synchronized void start() throws Exception {
        if (serverSocket != null) {
            return;
        }
        serverSocket = new ServerSocket(0, 32, java.net.InetAddress.getByName("127.0.0.1"));
        acceptThread = new Thread(new Runnable() {
            @Override
            public void run() {
                acceptLoop();
            }
        }, "lenta-http");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    public int getPort() {
        ServerSocket s = serverSocket;
        return s == null ? 0 : s.getLocalPort();
    }

    public String getBaseUrl() {
        return "http://127.0.0.1:" + getPort() + "/";
    }

    private void acceptLoop() {
        while (serverSocket != null && !serverSocket.isClosed()) {
            try {
                final Socket socket = serverSocket.accept();
                pool.execute(new Runnable() {
                    @Override
                    public void run() {
                        handleConnection(socket);
                    }
                });
            } catch (Exception e) {
                if (serverSocket == null || serverSocket.isClosed()) {
                    return;
                }
            }
        }
    }

    private void handleConnection(Socket socket) {
        try {
            socket.setSoTimeout(30000);
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                socket.close();
                return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                socket.close();
                return;
            }
            String method = parts[0].toUpperCase(Locale.ROOT);
            String target = parts[1];

            Map<String, String> headers = new LinkedHashMap<String, String>();
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    headers.put(line.substring(0, idx).trim().toLowerCase(Locale.ROOT), line.substring(idx + 1).trim());
                }
            }

            byte[] body = new byte[0];
            String lengthHeader = headers.get("content-length");
            if (lengthHeader != null) {
                try {
                    int length = Integer.parseInt(lengthHeader);
                    if (length > 0) {
                        if (length > 128 * 1024) {
                            length = 128 * 1024;
                        }
                        body = readExactly(in, length);
                    }
                } catch (NumberFormatException ignored) {
                }
            }

            String path = target;
            Map<String, String> query = new HashMap<String, String>();
            int qIdx = target.indexOf('?');
            if (qIdx >= 0) {
                path = target.substring(0, qIdx);
                for (String pair : target.substring(qIdx + 1).split("&")) {
                    if (pair.isEmpty()) {
                        continue;
                    }
                    int eq = pair.indexOf('=');
                    String key = eq >= 0 ? pair.substring(0, eq) : pair;
                    String value = eq >= 0 ? pair.substring(eq + 1) : "";
                    query.put(decode(key), decode(value));
                }
            }
            path = decode(path);

            Log.i("LentaHttp", method + " " + target);
            Api.Response response;
            if (path.startsWith("/api/")) {
                if (!("GET".equals(method) || "HEAD".equals(method) || "OPTIONS".equals(method))) {
                    String origin = headers.get("origin");
                    String host = headers.get("host");
                    if (origin != null && host != null) {
                        String originHost = "";
                        try {
                            originHost = new java.net.URI(origin).getHost();
                        } catch (Exception ignored) {
                        }
                        String hostOnly = host.contains(":") ? host.substring(0, host.indexOf(':')) : host;
                        if (originHost != null && !originHost.isEmpty() && !originHost.equalsIgnoreCase(hostOnly)) {
                            response = new Api.Response(403, "application/json; charset=utf-8",
                                    "{\"error\":\"Cross-origin mutation rejected\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
                            writeResponse(out, response, "GET");
                            socket.close();
                            return;
                        }
                    }
                }
                response = api.handle(method, path, query, new String(body, java.nio.charset.StandardCharsets.UTF_8));
            } else if ("GET".equals(method) || "HEAD".equals(method)) {
                response = serveStatic(path);
            } else {
                response = new Api.Response(405, "text/plain; charset=utf-8", "Method not allowed".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            }
            writeResponse(out, response, method);
        } catch (Exception ignored) {
        } finally {
            try {
                socket.close();
            } catch (Exception ignored) {
            }
        }
    }

    private Api.Response serveStatic(String requestPath) {
        String cleanPath = "/".equals(requestPath) ? "/index.html" : requestPath;
        String relative = cleanPath.startsWith("/") ? cleanPath.substring(1) : cleanPath;
        if (relative.contains("..")) {
            return new Api.Response(403, "text/plain; charset=utf-8", "Forbidden".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        byte[] data;
        try {
            InputStream in = assets.open("www/" + relative);
            try {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] chunk = new byte[16384];
                int read;
                while ((read = in.read(chunk)) != -1) {
                    bos.write(chunk, 0, read);
                }
                data = bos.toByteArray();
            } finally {
                in.close();
            }
        } catch (Exception e) {
            return new Api.Response(404, "text/plain; charset=utf-8", "Not found".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        int dot = relative.lastIndexOf('.');
        String ext = dot >= 0 ? relative.substring(dot).toLowerCase(Locale.ROOT) : "";
        String mime = MIME_TYPES.containsKey(ext) ? MIME_TYPES.get(ext) : "application/octet-stream";
        return new Api.Response(200, mime, data);
    }

    private static void writeResponse(OutputStream out, Api.Response response, String method) throws Exception {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(response.status).append(' ').append(statusText(response.status)).append("\r\n");
        sb.append("Content-Type: ").append(response.contentType).append("\r\n");
        sb.append("Content-Length: ").append(response.body.length).append("\r\n");
        sb.append("Cache-Control: ").append(response.contentType.startsWith("text/html")
                || response.contentType.contains("javascript") || response.contentType.contains("text/css")
                ? "no-cache" : "public, max-age=3600").append("\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("X-Content-Type-Options: nosniff\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        if (!"HEAD".equals(method)) {
            out.write(response.body);
        }
        out.flush();
    }

    private static String statusText(int status) {
        switch (status) {
            case 200:
                return "OK";
            case 400:
                return "Bad Request";
            case 403:
                return "Forbidden";
            case 404:
                return "Not Found";
            case 405:
                return "Method Not Allowed";
            case 415:
                return "Unsupported Media Type";
            case 500:
                return "Internal Server Error";
            case 502:
                return "Bad Gateway";
            default:
                return "OK";
        }
    }

    private static String decode(String value) {
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }

    private static String readLine(InputStream in) throws Exception {
        StringBuilder sb = new StringBuilder();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') {
                int len = sb.length();
                if (len > 0 && sb.charAt(len - 1) == '\r') {
                    sb.setLength(len - 1);
                }
                return sb.toString();
            }
            sb.append((char) c);
        }
        return sb.length() == 0 ? null : sb.toString();
    }

    private static byte[] readExactly(InputStream in, int length) throws Exception {
        byte[] buffer = new byte[length];
        int offset = 0;
        while (offset < length) {
            int read = in.read(buffer, offset, length - offset);
            if (read == -1) {
                break;
            }
            offset += read;
        }
        return buffer;
    }
}
