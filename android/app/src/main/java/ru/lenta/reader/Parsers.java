package ru.lenta.reader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Port of parsers.js — RSS/Atom, Telegram HTML, Reddit JSON and article extraction. */
public final class Parsers {

    private static final Map<String, String> NAMED_ENTITIES = new HashMap<String, String>();

    static {
        NAMED_ENTITIES.put("amp", "&");
        NAMED_ENTITIES.put("lt", "<");
        NAMED_ENTITIES.put("gt", ">");
        NAMED_ENTITIES.put("quot", "\"");
        NAMED_ENTITIES.put("apos", "'");
        NAMED_ENTITIES.put("nbsp", " ");
        NAMED_ENTITIES.put("mdash", "—");
        NAMED_ENTITIES.put("ndash", "–");
        NAMED_ENTITIES.put("laquo", "«");
        NAMED_ENTITIES.put("raquo", "»");
        NAMED_ENTITIES.put("hellip", "…");
        NAMED_ENTITIES.put("copy", "©");
        NAMED_ENTITIES.put("reg", "®");
        NAMED_ENTITIES.put("trade", "™");
        NAMED_ENTITIES.put("times", "×");
        NAMED_ENTITIES.put("deg", "°");
        NAMED_ENTITIES.put("bull", "•");
        NAMED_ENTITIES.put("lsquo", "‘");
        NAMED_ENTITIES.put("rsquo", "’");
        NAMED_ENTITIES.put("ldquo", "“");
        NAMED_ENTITIES.put("rdquo", "”");
    }

    private Parsers() {
    }

    // ---------------------------------------------------------------- helpers

    private interface Replacer {
        String replace(String match, Matcher m);
    }

    private static String replaceAll(Pattern pattern, String input, Replacer replacer) {
        if (input == null || input.isEmpty()) {
            return input == null ? "" : input;
        }
        Matcher m = pattern.matcher(input);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String out;
            try {
                out = replacer.replace(m.group(0), m);
            } catch (Exception e) {
                out = m.group(0);
            }
            if (out == null) {
                out = "";
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(out));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    public static String decodeHtmlEntities(String text) {
        if (text == null || text.isEmpty()) {
            return "";
        }
        return replaceAll(Pattern.compile("&(#x?[0-9a-fA-F]+|[a-zA-Z]+);"), text, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                String entity = m.group(1);
                if (entity.startsWith("#")) {
                    boolean isHex = entity.length() > 1 && (entity.charAt(1) == 'x' || entity.charAt(1) == 'X');
                    try {
                        int code = Integer.parseInt(isHex ? entity.substring(2) : entity.substring(1), isHex ? 16 : 10);
                        if (code > 0 && code <= 0x10ffff) {
                            return new String(Character.toChars(code));
                        }
                    } catch (NumberFormatException ignored) {
                    }
                    return full;
                }
                String lower = entity.toLowerCase(Locale.ROOT);
                if (NAMED_ENTITIES.containsKey(lower)) {
                    return NAMED_ENTITIES.get(lower);
                }
                return full;
            }
        });
    }

    public static String unwrapCdata(String text) {
        if (text == null || text.isEmpty()) {
            return "";
        }
        String out = replaceAll(Pattern.compile("<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>"), text, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return m.group(1);
            }
        });
        return out.trim();
    }

    public static String getTagContent(String xml, String[] tagNames) {
        if (xml == null) {
            return "";
        }
        for (String tag : tagNames) {
            String escaped = Pattern.quote(tag);
            Pattern re = Pattern.compile("<" + escaped + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + escaped + ">", Pattern.CASE_INSENSITIVE);
            Matcher m = re.matcher(xml);
            if (m.find()) {
                return decodeHtmlEntities(unwrapCdata(m.group(1)));
            }
        }
        return "";
    }

    public static String getAttr(String tagString, String attrName) {
        if (tagString == null) {
            return "";
        }
        Pattern re = Pattern.compile("\\b" + Pattern.quote(attrName) + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", Pattern.CASE_INSENSITIVE);
        Matcher m = re.matcher(tagString);
        if (m.find()) {
            String v = m.group(1);
            if (v == null) {
                v = m.group(2);
            }
            if (v == null) {
                v = m.group(3);
            }
            return decodeHtmlEntities(v == null ? "" : v);
        }
        return "";
    }

    public static String resolveUrl(String raw, String baseUrl) {
        if (raw == null) {
            return "";
        }
        String cleaned = decodeHtmlEntities(raw).trim();
        if (cleaned.isEmpty() || cleaned.startsWith("data:") || cleaned.startsWith("javascript:")) {
            return "";
        }
        try {
            URL url;
            if (baseUrl != null && !baseUrl.isEmpty()) {
                url = new URL(new URL(baseUrl), cleaned);
            } else {
                url = new URL(cleaned);
            }
            String protocol = url.getProtocol();
            if (!protocol.equals("http") && !protocol.equals("https")) {
                return "";
            }
            return url.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static boolean isTrackerOrTinyImage(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        return lower.contains("mc.yandex.ru")
                || lower.contains("google-analytics.com")
                || lower.contains("doubleclick.net")
                || lower.contains("feeds.feedburner.com")
                || lower.contains("/pixel.")
                || lower.contains("1x1.")
                || lower.endsWith(".svg");
    }

    public static List<String> extractImagesFromHtml(String html, String baseUrl) {
        List<String> found = new ArrayList<String>();
        if (html == null || html.isEmpty()) {
            return found;
        }
        Matcher m = Pattern.compile("<img\\b[^>]*>", Pattern.CASE_INSENSITIVE).matcher(html);
        while (m.find()) {
            String tag = m.group(0);
            String src = getAttr(tag, "src");
            if (src.isEmpty()) {
                src = getAttr(tag, "data-src");
            }
            if (src.isEmpty()) {
                src = getAttr(tag, "data-original");
            }
            String resolved = resolveUrl(src, baseUrl);
            if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !found.contains(resolved)) {
                found.add(resolved);
            }
        }
        return found;
    }

    public static List<String> extractFeedImages(String blockXml, String htmlBody, String baseUrl) {
        final List<String> images = new ArrayList<String>();
        Matcher m = Pattern.compile("<(?:media:content|media:thumbnail|enclosure)\\b[^>]*>", Pattern.CASE_INSENSITIVE).matcher(blockXml == null ? "" : blockXml);
        while (m.find()) {
            String tag = m.group(0);
            String type = getAttr(tag, "type").toLowerCase(Locale.ROOT);
            String medium = getAttr(tag, "medium").toLowerCase(Locale.ROOT);
            String url = getAttr(tag, "url");
            if (url.isEmpty()) {
                continue;
            }
            boolean looksLikeImage = type.startsWith("image/")
                    || medium.equals("image")
                    || url.matches("(?i).*\\.(jpe?g|png|webp|avif|gif)(\\?.*)?$")
                    || tag.toLowerCase(Locale.ROOT).startsWith("<media:thumbnail");
            if (!looksLikeImage) {
                continue;
            }
            String resolved = resolveUrl(url, baseUrl);
            if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !images.contains(resolved)) {
                images.add(resolved);
            }
        }
        for (String imgUrl : extractImagesFromHtml(htmlBody, baseUrl)) {
            if (!images.contains(imgUrl)) {
                images.add(imgUrl);
            }
        }
        return images;
    }

    public static String stripMarkdown(String text) {
        if (text == null || text.isEmpty()) {
            return "";
        }
        String out = replaceAll(Pattern.compile("```[\\s\\S]*?```"), text, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return full.replaceAll("(?i)```[a-z0-9_-]*\\n?", "").trim();
            }
        });
        out = replaceAll(Pattern.compile("\\[([^\\]]+)\\]\\((https?://[^)\\s]+)\\)", Pattern.CASE_INSENSITIVE), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return m.group(1);
            }
        });
        out = replaceAll(Pattern.compile("(\\*\\*|__)([^\\n]+?)\\1"), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return m.group(2);
            }
        });
        out = replaceAll(Pattern.compile("(^|[\\s(])\\*([^*\\n]+?)\\*(?=[\\s.,!?:;)]|$)"), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return m.group(1) + m.group(2);
            }
        });
        out = replaceAll(Pattern.compile("`([^`\\n]+)`"), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return m.group(1);
            }
        });
        out = out.replaceAll("(?m)^#{1,6}\\s+", "");
        out = out.replaceAll("(?m)^>\\s+", "");
        out = out.replaceAll("(?m)^[-*]\\s+", "");
        out = out.replaceAll("\\s+", " ").trim();
        return out;
    }

    public static String htmlInlineToMarkdown(String html, String baseUrl) {
        if (html == null || html.isEmpty()) {
            return "";
        }
        String out = html.replaceAll("(?i)<script[\\s\\S]*?</script>", "")
                .replaceAll("(?i)<style[\\s\\S]*?</style>", "")
                .replaceAll("(?i)<tg-emoji\\b[^>]*>[\\s\\S]*?</tg-emoji>", "")
                .replaceAll("(?i)<br\\s*/?>", "\n");

        out = replaceAll(Pattern.compile("<a\\b([^>]*)>([\\s\\S]*?)</a>", Pattern.CASE_INSENSITIVE), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                String href = resolveUrl(getAttr("<a " + m.group(1) + ">", "href"), baseUrl);
                String label = decodeHtmlEntities(m.group(2).replaceAll("<[^>]+>", "")).replaceAll("\\s+", " ").trim();
                if (href.isEmpty() || label.isEmpty()) {
                    return label;
                }
                if (label.equals(href)) {
                    return href;
                }
                return "[" + label + "](" + href + ")";
            }
        });

        out = replaceAll(Pattern.compile("<code\\b[^>]*>([\\s\\S]*?)</code>", Pattern.CASE_INSENSITIVE), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                String code = decodeHtmlEntities(m.group(1).replaceAll("<[^>]+>", "")).replaceAll("\\s+", " ").trim();
                return code.isEmpty() ? "" : "`" + code + "`";
            }
        });

        out = replaceAll(Pattern.compile("<(strong|b)\\b[^>]*>([\\s\\S]*?)</\\1>", Pattern.CASE_INSENSITIVE), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                String val = m.group(2).replaceAll("<[^>]+>", "").trim();
                return val.isEmpty() ? "" : "**" + val + "**";
            }
        });

        out = replaceAll(Pattern.compile("<(em|i)\\b[^>]*>([\\s\\S]*?)</\\1>", Pattern.CASE_INSENSITIVE), out, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                String val = m.group(2).replaceAll("<[^>]+>", "").trim();
                return val.isEmpty() ? "" : "*" + val + "*";
            }
        });

        out = decodeHtmlEntities(out.replaceAll("<[^>]+>", " "))
                .replace("\u00a0", " ")
                .replaceAll("[ \\t]+\n", "\n")
                .replaceAll("\n[ \\t]+", "\n")
                .replaceAll("[ \\t]{2,}", " ")
                .replaceAll("\\s+([,.;:!?])", "$1");

        return out.trim();
    }

    public static List<String> htmlToParagraphs(String html, String baseUrl) {
        List<String> lines = new ArrayList<String>();
        if (html == null || html.isEmpty()) {
            return lines;
        }
        final List<String> codeBlocks = new ArrayList<String>();
        String work = html.replaceAll("(?i)<script[\\s\\S]*?</script>", "")
                .replaceAll("(?i)<style[\\s\\S]*?</style>", "")
                .replaceAll("(?i)<tg-emoji\\b[^>]*>[\\s\\S]*?</tg-emoji>", "");

        work = replaceAll(Pattern.compile("<pre\\b[^>]*>([\\s\\S]*?)</pre>", Pattern.CASE_INSENSITIVE), work, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                String code = decodeHtmlEntities(m.group(1).replaceAll("(?i)<br\\s*/?>", "\n").replaceAll("<[^>]+>", ""))
                        .replace("\u00a0", " ")
                        .trim();
                if (code.isEmpty()) {
                    return "";
                }
                int index = codeBlocks.size();
                codeBlocks.add("```\n" + code + "\n```");
                return "\n@@CODE_BLOCK_" + index + "@@\n";
            }
        });

        work = replaceAll(Pattern.compile("<h([1-2])\\b[^>]*>([\\s\\S]*?)</h\\1>", Pattern.CASE_INSENSITIVE), work, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return "\n## " + htmlInlineToMarkdown(m.group(2), baseUrl) + "\n";
            }
        });
        work = replaceAll(Pattern.compile("<h([3-6])\\b[^>]*>([\\s\\S]*?)</h\\1>", Pattern.CASE_INSENSITIVE), work, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return "\n### " + htmlInlineToMarkdown(m.group(2), baseUrl) + "\n";
            }
        });
        work = replaceAll(Pattern.compile("<blockquote\\b[^>]*>([\\s\\S]*?)</blockquote>", Pattern.CASE_INSENSITIVE), work, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return "\n> " + htmlInlineToMarkdown(m.group(1), baseUrl) + "\n";
            }
        });
        work = replaceAll(Pattern.compile("<li\\b[^>]*>([\\s\\S]*?)</li>", Pattern.CASE_INSENSITIVE), work, new Replacer() {
            @Override
            public String replace(String full, Matcher m) {
                return "\n- " + htmlInlineToMarkdown(m.group(1), baseUrl) + "\n";
            }
        });
        work = work.replaceAll("(?i)<br\\s*/?>", "\n")
                .replaceAll("(?i)</(?:p|div|figcaption|tr)>", "\n");

        String[] split = work.split("\\n+");
        for (String rawLine : split) {
            String trimmed = rawLine.trim();
            Matcher cb = Pattern.compile("^@@CODE_BLOCK_(\\d+)@@$").matcher(trimmed);
            if (cb.matches()) {
                int idx = Integer.parseInt(cb.group(1));
                String block = idx < codeBlocks.size() ? codeBlocks.get(idx) : "";
                if (!block.isEmpty()) {
                    lines.add(block);
                }
                continue;
            }
            if (trimmed.matches("^(?:##|###|>|-)\\s.*")) {
                lines.add(trimmed);
                continue;
            }
            String converted = htmlInlineToMarkdown(trimmed, baseUrl);
            if (!converted.isEmpty()) {
                lines.add(converted);
            }
        }
        return lines;
    }

    public static String cleanTitle(String raw) {
        if (raw == null) {
            return "";
        }
        return decodeHtmlEntities(unwrapCdata(raw)).replaceAll("<[^>]+>", " ").replaceAll("\\s+", " ").trim();
    }

    private static final String[] DATE_PATTERNS = {
        "EEE, dd MMM yyyy HH:mm:ss zzz",
        "EEE, dd MMM yyyy HH:mm:ss Z",
        "EEE, dd MMM yyyy HH:mm:ss",
        "EEE, d MMM yyyy HH:mm:ss zzz",
        "EEE, d MMM yyyy HH:mm:ss",
        "dd MMM yyyy HH:mm:ss zzz",
        "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
        "yyyy-MM-dd'T'HH:mm:ssXXX",
        "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
        "yyyy-MM-dd'T'HH:mm:ss'Z'",
        "yyyy-MM-dd'T'HH:mm:ss.SSS",
        "yyyy-MM-dd'T'HH:mm:ss",
        "yyyy-MM-dd HH:mm:ss",
        "yyyy-MM-dd",
    };

    public static long parseTimestamp(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return 0L;
        }
        String value = raw.trim();
        for (String pattern : DATE_PATTERNS) {
            try {
                SimpleDateFormat fmt = new SimpleDateFormat(pattern, Locale.US);
                fmt.setLenient(false);
                java.util.Date d = fmt.parse(value);
                if (d != null) {
                    return d.getTime();
                }
            } catch (Exception ignored) {
            }
        }
        return 0L;
    }

    private static String parseAtomLink(String blockXml, String baseUrl) {
        Matcher m = Pattern.compile("<link\\b[^>]*>", Pattern.CASE_INSENSITIVE).matcher(blockXml);
        String fallback = "";
        while (m.find()) {
            String tag = m.group(0);
            String href = getAttr(tag, "href");
            if (href.isEmpty()) {
                continue;
            }
            String rel = getAttr(tag, "rel").toLowerCase(Locale.ROOT);
            String type = getAttr(tag, "type").toLowerCase(Locale.ROOT);
            if ((rel.isEmpty() || rel.equals("alternate")) && (type.isEmpty() || type.contains("html"))) {
                return resolveUrl(href, baseUrl);
            }
            if (fallback.isEmpty()) {
                fallback = resolveUrl(href, baseUrl);
            }
        }
        return fallback;
    }

    // ------------------------------------------------------------------ feeds

    public static JSONArray parseRssOrAtom(String xml, JSONObject source) {
        JSONArray items = new JSONArray();
        String sourceId = source.optString("id", "");
        String sourceName = source.optString("name", "");
        String sourceUrl = source.optString("url", "");
        boolean isAtom = Pattern.compile("<feed\\b[^>]*>", Pattern.CASE_INSENSITIVE).matcher(xml).find()
                && Pattern.compile("<entry[\\s>]", Pattern.CASE_INSENSITIVE).matcher(xml).find();

        Pattern itemRe = isAtom
                ? Pattern.compile("<entry(?:\\s[^>]*)?>([\\s\\S]*?)</entry>", Pattern.CASE_INSENSITIVE)
                : Pattern.compile("<item(?:\\s[^>]*)?>([\\s\\S]*?)</item>", Pattern.CASE_INSENSITIVE);

        int headEnd = xml.indexOf("<item");
        int headEnd2 = xml.indexOf("<entry");
        if (headEnd2 >= 0 && (headEnd < 0 || headEnd2 < headEnd)) {
            headEnd = headEnd2;
        }
        String head = headEnd > 0 ? xml.substring(0, headEnd) : xml;
        String feedTitle = cleanTitle(getTagContent(head, new String[]{"title"}));
        if (sourceName.isEmpty()) {
            sourceName = !feedTitle.isEmpty() ? feedTitle : sourceUrl;
        }

        Matcher m = itemRe.matcher(xml);
        while (m.find()) {
            String block = m.group(0);
            String title = cleanTitle(getTagContent(block, new String[]{"title"}));
            String link;
            if (isAtom) {
                link = parseAtomLink(block, sourceUrl);
            } else {
                link = resolveUrl(getTagContent(block, new String[]{"link", "guid"}), sourceUrl);
                if (link.isEmpty()) {
                    link = parseAtomLink(block, sourceUrl);
                }
            }

            String bodyHtml = isAtom
                    ? getTagContent(block, new String[]{"content", "summary"})
                    : getTagContent(block, new String[]{"content:encoded", "description", "summary"});
            String summaryHtml = getTagContent(block, new String[]{"description", "summary"});

            String base = link.isEmpty() ? sourceUrl : link;
            List<String> paragraphs = htmlToParagraphs(!bodyHtml.isEmpty() ? bodyHtml : summaryHtml, base);
            List<String> summaryParagraphs = htmlToParagraphs(summaryHtml, base);
            String snippetSource = stripMarkdown(!summaryParagraphs.isEmpty()
                    ? String.join(" ", summaryParagraphs)
                    : String.join(" ", paragraphs));
            String summary = snippetSource.length() > 220
                    ? snippetSource.substring(0, 217).trim() + "…"
                    : snippetSource;

            List<String> images = extractFeedImages(block, bodyHtml + "\n" + summaryHtml, base);
            String dateRaw = getTagContent(block, new String[]{"pubDate", "published", "updated", "dc:date", "date"});
            long publishedAt = parseTimestamp(dateRaw);
            if (publishedAt == 0L) {
                publishedAt = System.currentTimeMillis();
            }
            String author = cleanTitle(getTagContent(block, new String[]{"dc:creator", "author"}))
                    .replaceAll("<[^>]+>", "").trim();

            if (title.isEmpty() && paragraphs.isEmpty()) {
                continue;
            }

            JSONObject item = new JSONObject();
            try {
                item.put("id", sourceId + ":" + (link.isEmpty() ? title : link) + ":" + publishedAt);
                item.put("title", !title.isEmpty() ? title : paragraphs.get(0).substring(0, Math.min(100, paragraphs.get(0).length())));
                item.put("summary", summary.equals(title) ? "" : summary);
                item.put("paragraphs", new JSONArray(paragraphs));
                item.put("link", link);
                item.put("image", images.isEmpty() ? "" : images.get(0));
                item.put("images", new JSONArray(images));
                item.put("publishedAt", publishedAt);
                item.put("author", author);
                item.put("sourceId", sourceId);
                item.put("sourceName", sourceName);
                item.put("sourceKind", "rss");
            } catch (Exception ignored) {
            }
            items.put(item);
        }
        return items;
    }

    // --------------------------------------------------------------- telegram

    private static String extractTelegramTextHtml(String chunk) {
        String marker = "class=\"tgme_widget_message_text";
        int idx = chunk.indexOf(marker);
        if (idx == -1) {
            return "";
        }
        int openEnd = chunk.indexOf('>', idx);
        if (openEnd == -1) {
            return "";
        }
        String rest = chunk.substring(openEnd + 1);
        String[] stopMarkers = {
            "<div class=\"media_not_supported_cont",
            "<div class=\"tgme_widget_message_reactions",
            "<div class=\"tgme_widget_message_footer",
            "<a class=\"tgme_widget_message_link_preview",
        };
        int endPos = rest.length();
        for (String stop : stopMarkers) {
            int pos = rest.indexOf(stop);
            if (pos != -1 && pos < endPos) {
                endPos = pos;
            }
        }
        return rest.substring(0, endPos);
    }

    private static String[] deriveTitleAndBody(List<String> paragraphs) {
        if (paragraphs.isEmpty()) {
            return new String[]{"", ""};
        }
        String firstPlain = stripMarkdown(paragraphs.get(0));
        if (firstPlain.length() <= 130 && paragraphs.size() > 1) {
            return new String[]{firstPlain, String.join("\n", paragraphs.subList(1, paragraphs.size()))};
        }
        Matcher sentence = Pattern.compile("^(.{15,120}?[.!?])(?:\\s+|$)").matcher(firstPlain);
        if (sentence.find()) {
            String title = sentence.group(1).trim();
            String remainder = firstPlain.substring(sentence.end()).trim();
            String body = remainder.isEmpty()
                    ? String.join("\n", paragraphs.subList(1, paragraphs.size()))
                    : remainder + "\n" + String.join("\n", paragraphs.subList(1, paragraphs.size()));
            return new String[]{title, body};
        }
        if (firstPlain.length() > 130) {
            String slice = firstPlain.substring(0, 118);
            int cutAt = slice.lastIndexOf(' ');
            int splitPos = cutAt > 40 ? cutAt : 118;
            String title = firstPlain.substring(0, splitPos).trim() + "…";
            String rest = firstPlain.substring(splitPos).trim();
            String body = rest.isEmpty()
                    ? String.join("\n", paragraphs.subList(1, paragraphs.size()))
                    : "…" + rest + "\n" + String.join("\n", paragraphs.subList(1, paragraphs.size()));
            return new String[]{title, body};
        }
        return new String[]{firstPlain, ""};
    }

    public static JSONArray parseTelegramHtml(String html, JSONObject source) {
        JSONArray items = new JSONArray();
        String sourceId = source.optString("id", "");
        String handle = source.optString("handle", "");

        String detectedName = "";
        Matcher m1 = Pattern.compile("<div class=\"tgme_channel_info_header_title\"[^>]*>\\s*<span[^>]*>([\\s\\S]*?)</span>", Pattern.CASE_INSENSITIVE).matcher(html);
        if (m1.find()) {
            detectedName = cleanTitle(m1.group(1));
        } else {
            Matcher m2 = Pattern.compile("<a class=\"tgme_widget_message_owner_name\"[^>]*>\\s*<span[^>]*>([\\s\\S]*?)</span>", Pattern.CASE_INSENSITIVE).matcher(html);
            if (m2.find()) {
                detectedName = cleanTitle(m2.group(1));
            }
        }
        String sourceName = source.optString("name", "");
        if (sourceName.isEmpty()) {
            sourceName = !detectedName.isEmpty() ? detectedName : "@" + (handle.isEmpty() ? "telegram" : handle);
        }

        String[] chunks = html.split("<div class=\"tgme_widget_message_wrap", -1);
        for (int i = 1; i < chunks.length; i++) {
            String chunk = chunks[i];
            Matcher postMatch = Pattern.compile("data-post=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE).matcher(chunk);
            if (!postMatch.find()) {
                continue;
            }
            String postSlug = postMatch.group(1);
            String link = "https://t.me/" + postSlug;

            Matcher timeMatch = Pattern.compile("<time\\b[^>]*datetime=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE).matcher(chunk);
            long publishedAt = timeMatch.find() ? parseTimestamp(timeMatch.group(1)) : 0L;
            if (publishedAt == 0L) {
                continue;
            }

            List<String> images = new ArrayList<String>();
            Matcher bg = Pattern.compile("(?:tgme_widget_message_photo_wrap|tgme_widget_message_video_thumb|link_preview_image)[^>]*style=\"[^\"]*background-image:\\s*url\\(['\"]?([^'\")]+)['\"]?\\)", Pattern.CASE_INSENSITIVE).matcher(chunk);
            while (bg.find()) {
                String resolved = resolveUrl(bg.group(1), "https://t.me");
                if (!resolved.isEmpty() && !images.contains(resolved)) {
                    images.add(resolved);
                }
            }

            String textHtml = extractTelegramTextHtml(chunk);
            List<String> paragraphs = htmlToParagraphs(textHtml, "https://t.me");
            if (paragraphs.isEmpty() && images.isEmpty()) {
                continue;
            }

            String[] tb = deriveTitleAndBody(paragraphs);
            String title = tb[0];
            String bodyText = tb[1];
            List<String> body = bodyText.isEmpty()
                    ? new ArrayList<String>()
                    : new ArrayList<String>(Arrays.asList(bodyText.split("\n")));
            String summaryText = stripMarkdown(String.join(" ", body));
            String summary = summaryText.length() > 220 ? summaryText.substring(0, 217).trim() + "…" : summaryText;

            JSONObject item = new JSONObject();
            try {
                item.put("id", sourceId + ":" + postSlug);
                item.put("title", !title.isEmpty() ? title : "Пост " + sourceName);
                item.put("summary", summary);
                item.put("paragraphs", new JSONArray(paragraphs));
                item.put("link", link);
                item.put("image", images.isEmpty() ? "" : images.get(0));
                item.put("images", new JSONArray(images));
                item.put("publishedAt", publishedAt);
                item.put("author", sourceName);
                item.put("sourceId", sourceId);
                item.put("sourceName", sourceName);
                item.put("sourceKind", "telegram");
            } catch (Exception ignored) {
            }
            items.put(item);
        }
        return items;
    }

    // --------------------------------------------------------------- articles

    public static JSONObject extractReadableArticle(String html, String pageUrl) {
        JSONObject result = new JSONObject();
        String ogTitle = "";
        String titleTag = "";
        String ogImage = "";

        Matcher m = Pattern.compile("<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
        if (m.find()) {
            ogTitle = m.group(1);
        }
        m = Pattern.compile("<title[^>]*>([\\s\\S]*?)</title>", Pattern.CASE_INSENSITIVE).matcher(html);
        if (m.find()) {
            titleTag = m.group(1);
        }
        m = Pattern.compile("<meta[^>]+property=[\"']og:image[\"'][^>]+content=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
        if (m.find()) {
            ogImage = m.group(1);
        }

        String stripped = html.replaceAll("(?i)<(script|style|noscript|svg|nav|header|footer|aside|form)\\b[\\s\\S]*?</\\1>", "");

        String targetHtml = stripped;
        Matcher article = Pattern.compile("<article\\b[^>]*>([\\s\\S]*?)</article>", Pattern.CASE_INSENSITIVE).matcher(stripped);
        if (article.find()) {
            targetHtml = article.group(1);
        } else {
            Matcher main = Pattern.compile("<main\\b[^>]*>([\\s\\S]*?)</main>", Pattern.CASE_INSENSITIVE).matcher(stripped);
            if (main.find()) {
                targetHtml = main.group(1);
            }
        }

        List<String> paragraphs = new ArrayList<String>();
        Matcher blockRe = Pattern.compile("<(pre|p|h1|h2|h3|h4|blockquote|li)\\b[^>]*>([\\s\\S]*?)</\\1>", Pattern.CASE_INSENSITIVE).matcher(targetHtml);
        while (blockRe.find()) {
            String tag = blockRe.group(1).toLowerCase(Locale.ROOT);
            String inner = blockRe.group(2);
            String formatted = "";
            if (tag.equals("pre")) {
                String code = decodeHtmlEntities(inner.replaceAll("(?i)<br\\s*/?>", "\n").replaceAll("<[^>]+>", ""))
                        .replace("\u00a0", " ")
                        .trim();
                if (code.length() >= 4) {
                    formatted = "```\n" + code + "\n```";
                }
            } else {
                String line = htmlInlineToMarkdown(inner, pageUrl);
                if (tag.equals("h1") || tag.equals("h2")) {
                    if (line.length() >= 3) {
                        formatted = "## " + line;
                    }
                } else if (tag.equals("h3") || tag.equals("h4")) {
                    if (line.length() >= 3) {
                        formatted = "### " + line;
                    }
                } else if (tag.equals("blockquote")) {
                    if (line.length() >= 10) {
                        formatted = "> " + line;
                    }
                } else if (tag.equals("li")) {
                    if (line.length() >= 8) {
                        formatted = "- " + line;
                    }
                } else if (line.length() >= 25) {
                    formatted = line;
                }
            }
            if (!formatted.isEmpty() && !paragraphs.contains(formatted)) {
                paragraphs.add(formatted);
            }
        }

        List<String> images = new ArrayList<String>();
        if (!ogImage.isEmpty()) {
            String resolvedOg = resolveUrl(ogImage, pageUrl);
            if (!resolvedOg.isEmpty()) {
                images.add(resolvedOg);
            }
        }
        for (String imgUrl : extractImagesFromHtml(targetHtml, pageUrl)) {
            if (!images.contains(imgUrl)) {
                images.add(imgUrl);
            }
        }

        try {
            result.put("title", cleanTitle(!ogTitle.isEmpty() ? ogTitle : titleTag));
            List<String> limited = paragraphs.size() > 120 ? paragraphs.subList(0, 120) : paragraphs;
            List<String> limitedImages = images.size() > 16 ? images.subList(0, 16) : images;
            result.put("paragraphs", new JSONArray(limited));
            result.put("images", new JSONArray(limitedImages));
        } catch (Exception ignored) {
        }
        return result;
    }

    // ---------------------------------------------------------------- reddit

    public static JSONArray parseRedditJson(String jsonText, JSONObject source) {
        JSONArray items = new JSONArray();
        JSONObject payload;
        try {
            payload = new JSONObject(jsonText);
        } catch (Exception e) {
            return items;
        }
        JSONObject data = payload.optJSONObject("data");
        if (data == null) {
            return items;
        }
        JSONArray children = data.optJSONArray("children");
        if (children == null) {
            return items;
        }

        String sourceId = source.optString("id", "");
        String sourceName = source.optString("name", "");
        String sourceUrl = source.optString("url", "");

        for (int i = 0; i < children.length(); i++) {
            JSONObject entry = children.optJSONObject(i);
            if (entry == null) {
                continue;
            }
            JSONObject d = entry.optJSONObject("data");
            if (d == null || d.optBoolean("stickied", false)) {
                continue;
            }
            String title = cleanTitle(d.optString("title", ""));
            String permalink = d.optString("permalink", "");
            String link = !permalink.isEmpty() ? "https://www.reddit.com" + permalink : resolveUrl(d.optString("url", ""), sourceUrl);
            String selftext = d.optString("selftext", "").trim();
            List<String> paragraphs = new ArrayList<String>();
            if (!selftext.isEmpty()) {
                for (String p : selftext.split("\\n{2,}")) {
                    String t = p.trim();
                    if (!t.isEmpty()) {
                        paragraphs.add(t);
                    }
                }
            }
            List<String> images = new ArrayList<String>();
            JSONObject preview = d.optJSONObject("preview");
            if (preview != null) {
                JSONArray imgs = preview.optJSONArray("images");
                if (imgs != null && imgs.length() > 0) {
                    JSONObject first = imgs.optJSONObject(0);
                    if (first != null) {
                        JSONObject src = first.optJSONObject("source");
                        if (src != null) {
                            String previewUrl = src.optString("url", "");
                            if (!previewUrl.isEmpty()) {
                                images.add(decodeHtmlEntities(previewUrl));
                            }
                        }
                    }
                }
            }
            String rawUrl = d.optString("url", "");
            if (rawUrl.matches("(?i).*\\.(jpe?g|png|webp|gif)(\\?.*)?$")) {
                String direct = resolveUrl(rawUrl, sourceUrl);
                if (!direct.isEmpty() && !images.contains(direct)) {
                    images.add(direct);
                }
            }
            String snippet = stripMarkdown(String.join(" ", paragraphs));
            String summary = snippet.length() > 220 ? snippet.substring(0, 217).trim() + "…" : snippet;

            JSONObject item = new JSONObject();
            try {
                item.put("id", sourceId + ":" + (d.optString("id", "").isEmpty() ? link : d.optString("id", "")));
                item.put("title", title.isEmpty() ? "Пост Reddit" : title);
                item.put("summary", summary);
                item.put("paragraphs", new JSONArray(paragraphs));
                item.put("link", link);
                item.put("image", images.isEmpty() ? "" : images.get(0));
                item.put("images", new JSONArray(images));
                item.put("publishedAt", d.has("created_utc") ? (long) (d.optDouble("created_utc", 0) * 1000) : System.currentTimeMillis());
                String author = d.optString("author", "");
                item.put("author", author.isEmpty() ? "" : "u/" + author);
                item.put("sourceId", sourceId);
                item.put("sourceName", !sourceName.isEmpty() ? sourceName : d.optString("subreddit_name_prefixed", "Reddit"));
                item.put("sourceKind", "rss");
            } catch (Exception ignored) {
            }
            items.put(item);
        }
        return items;
    }

    // -------------------------------------------------------------- sources

    public static JSONObject normalizeSourceInput(String rawInput, String customName) throws Exception {
        String raw = rawInput == null ? "" : rawInput.trim();
        if (raw.isEmpty()) {
            throw new Exception("Укажите ссылку на RSS или имя Telegram-канала");
        }

        Matcher tgHandle = Pattern.compile("^@([a-zA-Z0-9_]{4,})$").matcher(raw);
        Matcher tgUrl = Pattern.compile("^(?:https?://)?(?:t\\.me|telegram\\.me)/(?:s/)?([a-zA-Z0-9_]{4,})(?:/.*)?$", Pattern.CASE_INSENSITIVE).matcher(raw);
        if (tgHandle.matches() || tgUrl.matches()) {
            String handle = (tgHandle.matches() ? tgHandle.group(1) : tgUrl.group(1)).toLowerCase(Locale.ROOT);
            JSONObject source = new JSONObject();
            try {
                source.put("id", "tg_" + handle);
                source.put("name", customName == null ? "" : customName.trim());
                source.put("kind", "telegram");
                source.put("handle", handle);
                source.put("url", "https://t.me/s/" + handle);
                source.put("enabled", true);
            } catch (Exception ignored) {
            }
            return source;
        }

        URL parsedUrl;
        try {
            parsedUrl = new URL(raw.matches("(?i)^https?://.*") ? raw : "https://" + raw);
        } catch (Exception e) {
            throw new Exception("Некорректный адрес RSS или Telegram-канала");
        }
        if (!isSafePublicUrl(parsedUrl.toString())) {
            throw new Exception("Разрешены только публичные HTTP и HTTPS адреса");
        }

        String idSlug = parsedUrl.getHost().toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "").replaceAll("[^a-z0-9]+", "_");
        int hash = 0;
        for (char ch : parsedUrl.toString().toCharArray()) {
            hash = (hash * 31 + ch) | 0;
        }
        String hash36 = Integer.toString(Math.abs(hash), 36);

        JSONObject source = new JSONObject();
        try {
            source.put("id", "rss_" + idSlug + "_" + hash36);
            source.put("name", customName == null ? "" : customName.trim());
            source.put("kind", "rss");
            source.put("url", parsedUrl.toString());
            source.put("enabled", true);
        } catch (Exception ignored) {
        }
        return source;
    }

    // ------------------------------------------------------------------ IPs

    public static boolean isPrivateIp(String ip) {
        if (ip == null || ip.isEmpty()) {
            return true;
        }
        String value = ip.trim();
        if (value.contains(":")) {
            String norm = value.toLowerCase(Locale.ROOT);
            if (norm.equals("::1") || norm.equals("::")) {
                return true;
            }
            if (norm.startsWith("fc") || norm.startsWith("fd") || norm.startsWith("fe80:")) {
                return true;
            }
            if (norm.startsWith("::ffff:")) {
                return isPrivateIp(norm.substring(7));
            }
            return false;
        }
        String[] parts = value.split("\\.");
        if (parts.length != 4) {
            return true;
        }
        int[] p = new int[4];
        for (int i = 0; i < 4; i++) {
            try {
                p[i] = Integer.parseInt(parts[i]);
            } catch (NumberFormatException e) {
                return true;
            }
            if (p[i] < 0 || p[i] > 255) {
                return true;
            }
        }
        if (p[0] == 10 || p[0] == 127 || p[0] == 0) {
            return true;
        }
        if (p[0] == 169 && p[1] == 254) {
            return true;
        }
        if (p[0] == 172 && p[1] >= 16 && p[1] <= 31) {
            return true;
        }
        if (p[0] == 192 && p[1] == 168) {
            return true;
        }
        if (p[0] == 100 && p[1] >= 64 && p[1] <= 127) {
            return true;
        }
        return false;
    }

    public static boolean isSafePublicUrl(String rawUrl) {
        try {
            URL u = new URL(rawUrl);
            String protocol = u.getProtocol();
            if (!protocol.equals("http") && !protocol.equals("https")) {
                return false;
            }
            String host = u.getHost().toLowerCase(Locale.ROOT);
            if (host.equals("localhost")
                    || host.endsWith(".local")
                    || host.endsWith(".internal")
                    || host.equals("[::1]")
                    || host.equals("::1")) {
                return false;
            }
            if (host.matches("^\\d{1,3}(\\.\\d{1,3}){3}$") && isPrivateIp(host)) {
                return false;
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Utility used by the API layer to de-duplicate feed items. */
    public static Set<String> newKeySet() {
        return new HashSet<String>();
    }
}
