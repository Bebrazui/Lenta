package ru.lenta.reader;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.Charset;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Safe HTTP fetching with redirect handling, size limits and charset detection. */
public final class Fetcher {

    public static final long MAX_TEXT_BYTES = 4L * 1024 * 1024;
    public static final long MAX_IMAGE_BYTES = 8L * 1024 * 1024;

    private static final Pattern CHARSET_HEADER = Pattern.compile("charset\\s*=\\s*[\"']?([a-zA-Z0-9_-]+)", Pattern.CASE_INSENSITIVE);

    public static final class Result {
        public final String url;
        public final String contentType;
        public final byte[] body;

        Result(String url, String contentType, byte[] body) {
            this.url = url;
            this.contentType = contentType;
            this.body = body;
        }
    }

    private Fetcher() {
    }

    public static Result fetch(String rawUrl, long maxBytes, String accept, int timeoutMs) throws Exception {
        String current = assertSafeRemoteUrl(rawUrl);
        for (int redirects = 0; redirects < 4; redirects++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent",
                    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36");
            conn.setRequestProperty("Accept", accept);
            conn.setRequestProperty("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");
            conn.connect();

            int status = conn.getResponseCode();
            if (status >= 300 && status < 400) {
                String location = conn.getHeaderField("location");
                conn.disconnect();
                if (location == null || location.isEmpty()) {
                    throw new Exception("HTTP " + status);
                }
                current = assertSafeRemoteUrl(new URL(new URL(current), location).toString());
                continue;
            }
            if (status < 200 || status >= 300) {
                conn.disconnect();
                throw new Exception("HTTP " + status);
            }

            String contentType = conn.getContentType();
            if (contentType == null) {
                contentType = "";
            }
            byte[] body = readLimited(conn, maxBytes);
            conn.disconnect();
            return new Result(current, contentType, body);
        }
        throw new Exception("Слишком много перенаправлений");
    }

    private static byte[] readLimited(HttpURLConnection conn, long maxBytes) throws Exception {
        InputStream in = conn.getInputStream();
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            long total = 0;
            int read;
            while ((read = in.read(chunk)) != -1) {
                total += read;
                if (total > maxBytes) {
                    throw new Exception("Ответ превышает допустимый размер");
                }
                out.write(chunk, 0, read);
            }
            return out.toByteArray();
        } finally {
            try {
                in.close();
            } catch (Exception ignored) {
            }
        }
    }

    public static String assertSafeRemoteUrl(String rawUrl) throws Exception {
        if (!Parsers.isSafePublicUrl(rawUrl)) {
            throw new Exception("Запрещённый или некорректный адрес");
        }
        URL u = new URL(rawUrl);
        String host = u.getHost();
        InetAddress[] records = InetAddress.getAllByName(host);
        if (records == null || records.length == 0) {
            throw new Exception("Не удалось определить адрес хоста");
        }
        for (InetAddress rec : records) {
            if (Parsers.isPrivateIp(rec.getHostAddress())) {
                throw new Exception("Доступ к локальным адресам запрещён");
            }
        }
        return u.toString();
    }

    public static String decodeResponseText(byte[] buffer, String contentType) {
        String charset = null;
        if (contentType != null) {
            Matcher m = CHARSET_HEADER.matcher(contentType);
            if (m.find()) {
                charset = m.group(1);
            }
        }
        if (charset == null) {
            String headLatin = new String(buffer, 0, Math.min(buffer.length, 512), Charset.forName("ISO-8859-1"));
            Matcher xml = Pattern.compile("<\\?xml[^>]+encoding\\s*=\\s*[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(headLatin);
            if (xml.find()) {
                charset = xml.group(1);
            }
            if (charset == null) {
                Matcher meta = Pattern.compile("<meta[^>]+charset\\s*=\\s*[\"']?([a-zA-Z0-9_-]+)", Pattern.CASE_INSENSITIVE).matcher(headLatin);
                if (meta.find()) {
                    charset = meta.group(1);
                }
            }
        }
        if (charset == null) {
            charset = "utf-8";
        }
        charset = charset.trim().toLowerCase(Locale.ROOT);
        if (charset.equals("cp1251") || charset.equals("cp-1251")) {
            charset = "windows-1251";
        }
        if (charset.equals("utf8")) {
            charset = "utf-8";
        }
        try {
            if (!Charset.isSupported(charset)) {
                return new String(buffer, Charset.forName("UTF-8"));
            }
            return new String(buffer, Charset.forName(charset));
        } catch (Exception e) {
            return new String(buffer, Charset.forName("UTF-8"));
        }
    }
}
