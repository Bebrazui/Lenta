package ru.lenta.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URI;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class FeedParser {
    private static final Map<String, String> ENTITIES = new HashMap<>();
    static {
        ENTITIES.put("amp", "&");
        ENTITIES.put("lt", "<");
        ENTITIES.put("gt", ">");
        ENTITIES.put("quot", "\"");
        ENTITIES.put("apos", "'");
        ENTITIES.put("nbsp", " ");
        ENTITIES.put("mdash", "—");
        ENTITIES.put("ndash", "–");
        ENTITIES.put("laquo", "«");
        ENTITIES.put("raquo", "»");
        ENTITIES.put("hellip", "…");
        ENTITIES.put("copy", "©");
        ENTITIES.put("reg", "®");
        ENTITIES.put("trade", "™");
        ENTITIES.put("times", "×");
        ENTITIES.put("deg", "°");
        ENTITIES.put("bull", "•");
        ENTITIES.put("lsquo", "‘");
        ENTITIES.put("rsquo", "’");
        ENTITIES.put("ldquo", "“");
        ENTITIES.put("rdquo", "”");
    }

    private static final Pattern ENTITY_PATTERN = Pattern.compile("&(#x?[0-9a-fA-F]+|[a-zA-Z]+);");
    private static final Pattern CHARSET_HEADER = Pattern.compile("charset\\s*=\\s*[\"']?([a-zA-Z0-9_-]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern XML_ENCODING = Pattern.compile("<\\?xml[^>]+encoding\\s*=\\s*[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE);
    private static final Pattern META_CHARSET = Pattern.compile("<meta[^>]+charset\\s*=\\s*[\"']?([a-zA-Z0-9_-]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern CDATA_PATTERN = Pattern.compile("<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>");
    private static final Pattern IMG_TAG_PATTERN = Pattern.compile("<img\\b[^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern MEDIA_TAG_PATTERN = Pattern.compile("<(?:media:content|media:thumbnail|enclosure)\\b[^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern LINK_TAG_PATTERN = Pattern.compile("<link\\b[^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern TG_PHOTO_BG = Pattern.compile("(?:tgme_widget_message_photo_wrap|tgme_widget_message_video_thumb|link_preview_image)[^>]*style=\"[^\"]*background-image:\\s*url\\(['\"]?([^'\")]+)['\"]?\\)", Pattern.CASE_INSENSITIVE);

    private FeedParser() {}

    public static String decodeBytes(byte[] bytes, String contentType) {
        if (bytes == null || bytes.length == 0) return "";
        String charset = null;
        if (contentType != null) {
            Matcher m = CHARSET_HEADER.matcher(contentType);
            if (m.find()) charset = m.group(1);
        }
        String head = new String(bytes, 0, Math.min(bytes.length, 512), StandardCharsets.ISO_8859_1);
        if (charset == null) {
            Matcher m = XML_ENCODING.matcher(head);
            if (m.find()) charset = m.group(1);
        }
        if (charset == null) {
            Matcher m = META_CHARSET.matcher(head);
            if (m.find()) charset = m.group(1);
        }
        if (charset == null) charset = "utf-8";
        charset = charset.trim().toLowerCase(Locale.ROOT);
        if ("cp1251".equals(charset) || "cp-1251".equals(charset)) charset = "windows-1251";
        if ("utf8".equals(charset)) charset = "utf-8";
        try {
            return new String(bytes, Charset.forName(charset));
        } catch (Exception e) {
            return new String(bytes, StandardCharsets.UTF_8);
        }
    }

    public static String decodeHtmlEntities(String text) {
        if (text == null || text.isEmpty()) return "";
        Matcher m = ENTITY_PATTERN.matcher(text);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String entity = m.group(1);
            String replacement = m.group(0);
            if (entity.startsWith("#")) {
                try {
                    boolean isHex = entity.length() > 1 && (entity.charAt(1) == 'x' || entity.charAt(1) == 'X');
                    int code = Integer.parseInt(entity.substring(isHex ? 2 : 1), isHex ? 16 : 10);
                    if (code > 0 && code <= 0x10FFFF) {
                        replacement = new String(Character.toChars(code));
                    }
                } catch (Exception ignored) {}
            } else {
                String val = ENTITIES.get(entity.toLowerCase(Locale.ROOT));
                if (val != null) replacement = val;
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(replacement));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static String unwrapCdata(String text) {
        if (text == null) return "";
        return CDATA_PATTERN.matcher(text).replaceAll("$1").trim();
    }

    private static String getTagContent(String xml, String... tags) {
        for (String tag : tags) {
            String escaped = Pattern.quote(tag);
            Pattern p = Pattern.compile("<" + escaped + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + escaped + ">", Pattern.CASE_INSENSITIVE);
            Matcher m = p.matcher(xml);
            if (m.find()) {
                return decodeHtmlEntities(unwrapCdata(m.group(1)));
            }
        }
        return "";
    }

    private static String getAttr(String tag, String attrName) {
        Pattern p = Pattern.compile("\\b" + Pattern.quote(attrName) + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", Pattern.CASE_INSENSITIVE);
        Matcher m = p.matcher(tag);
        if (!m.find()) return "";
        String val = m.group(1) != null ? m.group(1) : (m.group(2) != null ? m.group(2) : m.group(3));
        return decodeHtmlEntities(val != null ? val : "");
    }

    public static String resolveUrl(String raw, String baseUrl) {
        if (raw == null) return "";
        String cleaned = decodeHtmlEntities(raw).trim();
        if (cleaned.isEmpty() || cleaned.startsWith("data:") || cleaned.startsWith("javascript:")) return "";
        try {
            URI base = (baseUrl != null && !baseUrl.isEmpty()) ? URI.create(baseUrl) : null;
            URI resolved = base != null ? base.resolve(cleaned) : URI.create(cleaned);
            String scheme = resolved.getScheme();
            if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) return "";
            return resolved.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static final Pattern AVATAR_URL_PATTERN = Pattern.compile("(?i)/avatars?/|/userpics?/|/user_pics?/|gravatar\\.com/avatar|avatars\\.githubusercontent\\.com|avatars\\.redd\\.it|t\\.me/i/userpic|/badges?/|/icons?/|favicon|/s2/favicons|/emoji|/reactions?/|(?:^|[/_?&=.-])(?:avatar|userpic|profile[-_]?pic)(?:[/_?&=.-]|$)");
    private static final Pattern AVATAR_ATTR_PATTERN = Pattern.compile("(?i)(?:avatar|userpic|user-pic|user_pic|author-img|author_img|profile-img|tm-user-info|badge|emoji|sticker|favicon|karma)");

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

    private static boolean isLikelyAvatarOrUiImage(String tag, String url) {
        if (url != null && AVATAR_URL_PATTERN.matcher(url).find()) {
            return true;
        }
        if (tag != null && !tag.isEmpty()) {
            String meta = getAttr(tag, "class") + " " + getAttr(tag, "id") + " " + getAttr(tag, "alt");
            if (AVATAR_ATTR_PATTERN.matcher(meta).find()) {
                return true;
            }
            String wStr = getAttr(tag, "width").trim();
            String hStr = getAttr(tag, "height").trim();
            try {
                if (wStr.matches("\\d+") && Integer.parseInt(wStr) <= 96) return true;
                if (hStr.matches("\\d+") && Integer.parseInt(hStr) <= 96) return true;
            } catch (Exception ignored) {}
        }
        return false;
    }

    private static String getImgSrcFromTag(String tag, String baseUrl) {
        String src = getAttr(tag, "src");
        if (src.isEmpty()) src = getAttr(tag, "data-src");
        if (src.isEmpty()) src = getAttr(tag, "data-original");
        return resolveUrl(src, baseUrl);
    }

    private static String extractAvatarFromHtml(String html, String baseUrl) {
        if (html == null || html.isEmpty()) return "";
        Matcher m = IMG_TAG_PATTERN.matcher(html);
        while (m.find()) {
            String tag = m.group();
            String resolved = getImgSrcFromTag(tag, baseUrl);
            if (resolved.isEmpty() || isTrackerOrTinyImage(resolved)) continue;
            String cls = getAttr(tag, "class") + " " + getAttr(tag, "alt") + " " + getAttr(tag, "id");
            boolean isAvatarUrl = Pattern.compile("(?i)/avatars?/|/userpics?/|gravatar\\.com/avatar|avatars\\.githubusercontent\\.com|avatars\\.redd\\.it|t\\.me/i/userpic").matcher(resolved).find();
            boolean isAvatarTag = Pattern.compile("(?i)(?:avatar|userpic|user-pic|user_pic|tm-user-info|author|profile)").matcher(cls).find();
            if (isAvatarUrl || isAvatarTag) return resolved;
        }
        return "";
    }

    private static List<String> extractImagesFromHtml(String html, String baseUrl) {
        List<String> found = new ArrayList<>();
        if (html == null || html.isEmpty()) return found;
        Matcher m = IMG_TAG_PATTERN.matcher(html);
        while (m.find()) {
            String tag = m.group();
            String resolved = getImgSrcFromTag(tag, baseUrl);
            if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !isLikelyAvatarOrUiImage(tag, resolved) && !found.contains(resolved)) {
                found.add(resolved);
            }
        }
        return found;
    }

    private static List<String> extractFeedImages(String blockXml, String htmlBody, String baseUrl) {
        List<String> images = new ArrayList<>();
        Matcher m = MEDIA_TAG_PATTERN.matcher(blockXml);
        while (m.find()) {
            String tag = m.group();
            String type = getAttr(tag, "type").toLowerCase(Locale.ROOT);
            String medium = getAttr(tag, "medium").toLowerCase(Locale.ROOT);
            String url = getAttr(tag, "url");
            if (url.isEmpty()) continue;
            boolean looksLikeImage = type.startsWith("image/")
                    || "image".equals(medium)
                    || url.matches("(?i).*\\.(jpe?g|png|webp|avif|gif)(\\?.*)?$")
                    || tag.toLowerCase(Locale.ROOT).startsWith("<media:thumbnail");
            if (looksLikeImage) {
                String resolved = resolveUrl(url, baseUrl);
                if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !isLikelyAvatarOrUiImage(tag, resolved) && !images.contains(resolved)) {
                    images.add(resolved);
                }
            }
        }
        for (String img : extractImagesFromHtml(htmlBody, baseUrl)) {
            if (!images.contains(img)) images.add(img);
        }
        return images;
    }

    public static String stripMarkdown(String text) {
        if (text == null || text.isEmpty()) return "";
        return text
                .replaceAll("!\\[([^\\]]*)\\]\\((https?://[^)\\s]+)\\)", "")
                .replaceAll("```[\\s\\S]*?```", "")
                .replaceAll("\\[([^\\]]+)\\]\\((https?://[^)\\s]+)\\)", "$1")
                .replaceAll("(\\*\\*|__)([^\\n]+?)\\1", "$2")
                .replaceAll("(^|[\\s(])\\*([^*\\n]+?)\\*(?=[\\s.,!?:;)]|$)", "$1$2")
                .replaceAll("`([^`\\n]+)`", "$1")
                .replaceAll("(?m)^#{1,6}\\s+", "")
                .replaceAll("(?m)^>\\s+", "")
                .replaceAll("(?m)^[-*]\\s+", "")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private static String htmlInlineToMarkdown(String html, String baseUrl) {
        if (html == null || html.isEmpty()) return "";
        String out = html
                .replaceAll("(?is)<script[\\s\\S]*?</script>", "")
                .replaceAll("(?is)<style[\\s\\S]*?</style>", "")
                .replaceAll("(?is)<tg-emoji\\b[^>]*>[\\s\\S]*?</tg-emoji>", "")
                .replaceAll("(?i)<br\\s*/?>", "\n");

        // Links
        Pattern linkPat = Pattern.compile("(?is)<a\\b([^>]*)>([\\s\\S]*?)</a>");
        Matcher lm = linkPat.matcher(out);
        StringBuffer lsb = new StringBuffer();
        while (lm.find()) {
            String attrs = lm.group(1);
            String inner = lm.group(2);
            String href = resolveUrl(getAttr("<a " + attrs + ">", "href"), baseUrl);
            String label = decodeHtmlEntities(inner.replaceAll("<[^>]+>", "")).replaceAll("\\s+", " ").trim();
            String rep = label;
            if (!href.isEmpty() && !label.isEmpty() && !label.equals(href)) {
                rep = "[" + label + "](" + href + ")";
            }
            lm.appendReplacement(lsb, Matcher.quoteReplacement(rep));
        }
        lm.appendTail(lsb);
        out = lsb.toString();

        // Inline code
        out = replaceTagFormatted(out, "code", "`", "`");
        out = replaceTagFormatted(out, "strong", "**", "**");
        out = replaceTagFormatted(out, "b", "**", "**");
        out = replaceTagFormatted(out, "em", "*", "*");
        out = replaceTagFormatted(out, "i", "*", "*");

        out = decodeHtmlEntities(out.replaceAll("<[^>]+>", " "))
                .replace('\u00a0', ' ')
                .replaceAll("[ \\t]+\\n", "\n")
                .replaceAll("\\n[ \\t]+", "\n")
                .replaceAll("[ \\t]{2,}", " ")
                .replaceAll("\\s+([,.;:!?])", "$1");
        return out.trim();
    }

    private static String replaceTagFormatted(String html, String tag, String prefix, String suffix) {
        Pattern p = Pattern.compile("(?is)<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + ">");
        Matcher m = p.matcher(html);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String inner = decodeHtmlEntities(m.group(1).replaceAll("<[^>]+>", "")).replaceAll("\\s+", " ").trim();
            String rep = inner.isEmpty() ? "" : prefix + inner + suffix;
            m.appendReplacement(sb, Matcher.quoteReplacement(rep));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static String formatMarkdownImage(String url, String altRaw) {
        String safeUrl = url == null ? "" : url.replace("(", "%28").replace(")", "%29").replace(" ", "%20");
        String safeAlt = altRaw == null ? "" : altRaw.replaceAll("[\\r\\n\\[\\]]+", " ").replaceAll("\\s+", " ").trim();
        return "![" + safeAlt + "](" + safeUrl + ")";
    }

    public static List<String> htmlToParagraphs(String html, String baseUrl) {
        List<String> result = new ArrayList<>();
        if (html == null || html.isEmpty()) return result;

        List<String> codeBlocks = new ArrayList<>();
        List<String> imgBlocks = new ArrayList<>();
        String work = html
                .replaceAll("(?is)<script[\\s\\S]*?</script>", "")
                .replaceAll("(?is)<style[\\s\\S]*?</style>", "")
                .replaceAll("(?is)<tg-emoji\\b[^>]*>[\\s\\S]*?</tg-emoji>", "");

        Pattern prePat = Pattern.compile("(?is)<pre\\b[^>]*>([\\s\\S]*?)</pre>");
        Matcher pm = prePat.matcher(work);
        StringBuffer psb = new StringBuffer();
        while (pm.find()) {
            String code = decodeHtmlEntities(pm.group(1).replaceAll("(?i)<br\\s*/?>", "\n").replaceAll("<[^>]+>", ""))
                    .replace('\u00a0', ' ')
                    .trim();
            String rep = "";
            if (!code.isEmpty()) {
                rep = "\n@@CODE_BLOCK_" + codeBlocks.size() + "@@\n";
                codeBlocks.add("```\n" + code + "\n```");
            }
            pm.appendReplacement(psb, Matcher.quoteReplacement(rep));
        }
        pm.appendTail(psb);
        work = psb.toString();

        Pattern figPat = Pattern.compile("(?is)<figure\\b[^>]*>([\\s\\S]*?)</figure>");
        Matcher fm = figPat.matcher(work);
        StringBuffer fsb = new StringBuffer();
        while (fm.find()) {
            String inner = fm.group(1);
            Matcher im = IMG_TAG_PATTERN.matcher(inner);
            String rep = inner;
            if (im.find()) {
                String tag = im.group();
                String resolved = getImgSrcFromTag(tag, baseUrl);
                if (resolved.isEmpty() || isTrackerOrTinyImage(resolved) || isLikelyAvatarOrUiImage(tag, resolved)) {
                    rep = "";
                } else {
                    Matcher capM = Pattern.compile("(?is)<figcaption\\b[^>]*>([\\s\\S]*?)</figcaption>").matcher(inner);
                    String caption = capM.find() ? cleanTitle(capM.group(1)) : cleanTitle(getAttr(tag, "alt"));
                    rep = "\n@@IMG_BLOCK_" + imgBlocks.size() + "@@\n";
                    imgBlocks.add(formatMarkdownImage(resolved, caption));
                }
            }
            fm.appendReplacement(fsb, Matcher.quoteReplacement(rep));
        }
        fm.appendTail(fsb);
        work = fsb.toString();

        Matcher im = IMG_TAG_PATTERN.matcher(work);
        StringBuffer isb = new StringBuffer();
        while (im.find()) {
            String tag = im.group();
            String resolved = getImgSrcFromTag(tag, baseUrl);
            String rep = "";
            if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !isLikelyAvatarOrUiImage(tag, resolved)) {
                rep = "\n@@IMG_BLOCK_" + imgBlocks.size() + "@@\n";
                imgBlocks.add(formatMarkdownImage(resolved, cleanTitle(getAttr(tag, "alt"))));
            }
            im.appendReplacement(isb, Matcher.quoteReplacement(rep));
        }
        im.appendTail(isb);
        work = isb.toString();

        work = replaceBlockTag(work, "h1", "## ", baseUrl);
        work = replaceBlockTag(work, "h2", "## ", baseUrl);
        work = replaceBlockTag(work, "h3", "### ", baseUrl);
        work = replaceBlockTag(work, "h4", "### ", baseUrl);
        work = replaceBlockTag(work, "blockquote", "> ", baseUrl);
        work = replaceBlockTag(work, "li", "- ", baseUrl);
        work = work.replaceAll("(?i)<br\\s*/?>", "\n")
                .replaceAll("(?i)</(?:p|div|figcaption|tr)>", "\n");

        for (String rawLine : work.split("\\n+")) {
            String trimmed = rawLine.trim();
            if (trimmed.isEmpty()) continue;
            if (trimmed.startsWith("@@CODE_BLOCK_") && trimmed.endsWith("@@")) {
                try {
                    int idx = Integer.parseInt(trimmed.substring(13, trimmed.length() - 2));
                    if (idx >= 0 && idx < codeBlocks.size()) result.add(codeBlocks.get(idx));
                } catch (Exception ignored) {}
                continue;
            }
            if (trimmed.startsWith("@@IMG_BLOCK_") && trimmed.endsWith("@@")) {
                try {
                    int idx = Integer.parseInt(trimmed.substring(12, trimmed.length() - 2));
                    if (idx >= 0 && idx < imgBlocks.size()) result.add(imgBlocks.get(idx));
                } catch (Exception ignored) {}
                continue;
            }
            if (trimmed.startsWith("## ") || trimmed.startsWith("### ") || trimmed.startsWith("> ") || trimmed.startsWith("- ")) {
                if (trimmed.length() > 3) result.add(trimmed);
                continue;
            }
            String md = htmlInlineToMarkdown(trimmed, baseUrl);
            if (!md.isEmpty()) result.add(md);
        }
        return result;
    }

    private static String replaceBlockTag(String html, String tag, String mdPrefix, String baseUrl) {
        Pattern p = Pattern.compile("(?is)<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + ">");
        Matcher m = p.matcher(html);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String md = htmlInlineToMarkdown(m.group(1), baseUrl);
            String rep = md.isEmpty() ? "" : "\n" + mdPrefix + md + "\n";
            m.appendReplacement(sb, Matcher.quoteReplacement(rep));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static String cleanTitle(String raw) {
        return decodeHtmlEntities(unwrapCdata(raw))
                .replaceAll("<[^>]+>", " ")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private static long parseTimestamp(String raw) {
        if (raw == null || raw.trim().isEmpty()) return 0L;
        String s = raw.trim();
        try {
            return Instant.parse(s).toEpochMilli();
        } catch (Exception ignored) {}
        try {
            return ZonedDateTime.parse(s, DateTimeFormatter.ISO_DATE_TIME).toInstant().toEpochMilli();
        } catch (Exception ignored) {}
        try {
            return ZonedDateTime.parse(s, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli();
        } catch (Exception ignored) {}
        String[] patterns = {
                "EEE, dd MMM yyyy HH:mm:ss Z",
                "EEE, d MMM yyyy HH:mm:ss Z",
                "EEE, dd MMM yyyy HH:mm:ss z",
                "yyyy-MM-dd'T'HH:mm:ssXXX",
                "yyyy-MM-dd HH:mm:ss"
        };
        for (String pat : patterns) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat(pat, Locale.ENGLISH);
                return sdf.parse(s).getTime();
            } catch (Exception ignored) {}
        }
        return 0L;
    }

    private static String parseAtomLink(String blockXml, String baseUrl) {
        Matcher m = LINK_TAG_PATTERN.matcher(blockXml);
        String fallback = "";
        while (m.find()) {
            String tag = m.group();
            String href = getAttr(tag, "href");
            if (href.isEmpty()) continue;
            String rel = getAttr(tag, "rel").toLowerCase(Locale.ROOT);
            String type = getAttr(tag, "type").toLowerCase(Locale.ROOT);
            if ((rel.isEmpty() || "alternate".equals(rel)) && (type.isEmpty() || type.contains("html"))) {
                return resolveUrl(href, baseUrl);
            }
            if (fallback.isEmpty()) fallback = resolveUrl(href, baseUrl);
        }
        return fallback;
    }

    public static List<JSONObject> parseRssOrAtom(String xml, JSONObject source) {
        List<JSONObject> items = new ArrayList<>();
        if (xml == null || xml.isEmpty()) return items;

        boolean isAtom = Pattern.compile("<feed\\b[^>]*>", Pattern.CASE_INSENSITIVE).matcher(xml).find()
                && Pattern.compile("<entry[\\s>]", Pattern.CASE_INSENSITIVE).matcher(xml).find();

        String sourceId = source.optString("id", "");
        String sourceUrl = source.optString("url", "");
        String headerPart = xml.split("(?i)<(?:item|entry)[\\s>]")[0];
        String feedTitle = cleanTitle(getTagContent(headerPart, "title"));
        String sourceName = source.optString("name", "");
        if (sourceName.isEmpty()) sourceName = !feedTitle.isEmpty() ? feedTitle : sourceUrl;

        String feedImageXml = getTagContent(headerPart, "image");
        String rawFeedAvatar = getTagContent(feedImageXml, "url");
        if (rawFeedAvatar.isEmpty()) rawFeedAvatar = getTagContent(headerPart, "icon", "logo");
        if (rawFeedAvatar.isEmpty()) {
            Matcher itunesM = Pattern.compile("(?is)<itunes:image\\b[^>]*>").matcher(headerPart);
            if (itunesM.find()) rawFeedAvatar = getAttr(itunesM.group(), "href");
        }
        String feedAvatarResolved = resolveUrl(rawFeedAvatar, sourceUrl);
        String sourceAvatar = (!feedAvatarResolved.isEmpty() && !isTrackerOrTinyImage(feedAvatarResolved)) ? feedAvatarResolved : "";

        Pattern itemPat = Pattern.compile(isAtom ? "(?is)<entry(?:\\s[^>]*)?>([\\s\\S]*?)</entry>" : "(?is)<item(?:\\s[^>]*)?>([\\s\\S]*?)</item>");
        Matcher m = itemPat.matcher(xml);
        while (m.find()) {
            String block = m.group(0);
            String title = cleanTitle(getTagContent(block, "title"));
            String link = isAtom ? parseAtomLink(block, sourceUrl) : resolveUrl(getTagContent(block, "link", "guid"), sourceUrl);
            if (link.isEmpty() && !isAtom) link = parseAtomLink(block, sourceUrl);

            String bodyHtml = isAtom ? getTagContent(block, "content", "summary") : getTagContent(block, "content:encoded", "description", "summary");
            String summaryHtml = getTagContent(block, "description", "summary");

            List<String> paragraphs = htmlToParagraphs(!bodyHtml.isEmpty() ? bodyHtml : summaryHtml, !link.isEmpty() ? link : sourceUrl);
            List<String> summaryParagraphs = htmlToParagraphs(summaryHtml, !link.isEmpty() ? link : sourceUrl);
            String snippetSource = stripMarkdown(!summaryParagraphs.isEmpty() ? String.join(" ", summaryParagraphs) : String.join(" ", paragraphs));
            String summary = snippetSource.length() > 220 ? snippetSource.substring(0, 217).trim() + "…" : snippetSource;

            String combinedHtml = bodyHtml + "\n" + summaryHtml;
            String baseForImages = !link.isEmpty() ? link : sourceUrl;
            List<String> images = extractFeedImages(block, combinedHtml, baseForImages);
            String authorAvatar = extractAvatarFromHtml(combinedHtml, baseForImages);
            long publishedAt = parseTimestamp(getTagContent(block, "pubDate", "published", "updated", "dc:date", "date"));
            if (publishedAt == 0L) publishedAt = System.currentTimeMillis();
            String author = cleanTitle(getTagContent(block, "dc:creator", "author")).replaceAll("<[^>]+>", "").trim();

            if (title.isEmpty() && paragraphs.isEmpty()) continue;

            try {
                JSONObject item = new JSONObject();
                item.put("id", sourceId + ":" + (!link.isEmpty() ? link : title) + ":" + publishedAt);
                item.put("title", !title.isEmpty() ? title : stripMarkdown(paragraphs.get(0)));
                item.put("summary", summary.equals(title) ? "" : summary);
                item.put("paragraphs", new JSONArray(paragraphs));
                item.put("link", link);
                item.put("image", images.isEmpty() ? "" : images.get(0));
                item.put("images", new JSONArray(images));
                item.put("publishedAt", publishedAt);
                item.put("author", author);
                item.put("authorAvatar", authorAvatar);
                item.put("sourceAvatar", sourceAvatar);
                item.put("sourceId", sourceId);
                item.put("sourceName", sourceName);
                item.put("sourceKind", "rss");
                items.add(item);
            } catch (Exception ignored) {}
        }
        return items;
    }

    public static List<JSONObject> parseTelegramHtml(String html, JSONObject source) {
        List<JSONObject> items = new ArrayList<>();
        if (html == null || html.isEmpty()) return items;

        String detectedName = "";
        Matcher om = Pattern.compile("(?is)<div class=\"tgme_channel_info_header_title\"[^>]*>\\s*<span[^>]*>([\\s\\S]*?)</span>").matcher(html);
        if (!om.find()) {
            om = Pattern.compile("(?is)<a class=\"tgme_widget_message_owner_name\"[^>]*>\\s*<span[^>]*>([\\s\\S]*?)</span>").matcher(html);
            if (om.find()) detectedName = cleanTitle(om.group(1));
        } else {
            detectedName = cleanTitle(om.group(1));
        }

        String sourceId = source.optString("id", "");
        String handle = source.optString("handle", "telegram");
        String sourceName = source.optString("name", "");
        if (sourceName.isEmpty()) sourceName = !detectedName.isEmpty() ? detectedName : "@" + handle;

        String sourceAvatar = "";
        Matcher avm = Pattern.compile("(?is)<i[^>]*class=\"[^\"]*tgme_page_photo_image[^\"]*\"[^>]*>\\s*<img\\b([^>]*)>|<img\\b([^>]*class=\"[^\"]*tgme_page_photo_image[^\"]*\"[^>]*)>|<i[^>]*class=\"[^\"]*tgme_widget_message_user_photo[^\"]*\"[^>]*>\\s*<img\\b([^>]*)>").matcher(html);
        if (avm.find()) {
            String attrs = avm.group(1) != null ? avm.group(1) : (avm.group(2) != null ? avm.group(2) : avm.group(3));
            String resolvedAv = getImgSrcFromTag("<img " + attrs + ">", "https://t.me");
            if (!resolvedAv.isEmpty() && !isTrackerOrTinyImage(resolvedAv)) sourceAvatar = resolvedAv;
        }

        String[] chunks = html.split("<div class=\"tgme_widget_message_wrap");
        Pattern postPat = Pattern.compile("data-post=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);
        Pattern timePat = Pattern.compile("<time\\b[^>]*datetime=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);
        Pattern msgAvPat = Pattern.compile("(?is)<i[^>]*class=\"[^\"]*tgme_widget_message_user_photo[^\"]*\"[^>]*>\\s*<img\\b([^>]*)>");

        for (int i = 1; i < chunks.length; i++) {
            String chunk = chunks[i];
            Matcher pm = postPat.matcher(chunk);
            if (!pm.find()) continue;
            String postSlug = pm.group(1);
            String link = "https://t.me/" + postSlug;

            Matcher tm = timePat.matcher(chunk);
            long publishedAt = tm.find() ? parseTimestamp(tm.group(1)) : 0L;
            if (publishedAt == 0L) continue;

            String itemAvatar = sourceAvatar;
            Matcher mav = msgAvPat.matcher(chunk);
            if (mav.find()) {
                String resolvedMsgAv = getImgSrcFromTag("<img " + mav.group(1) + ">", "https://t.me");
                if (!resolvedMsgAv.isEmpty() && !isTrackerOrTinyImage(resolvedMsgAv)) itemAvatar = resolvedMsgAv;
            }

            List<String> images = new ArrayList<>();
            Matcher bgm = TG_PHOTO_BG.matcher(chunk);
            while (bgm.find()) {
                String resolved = resolveUrl(bgm.group(1), "https://t.me");
                if (!resolved.isEmpty() && !images.contains(resolved)) images.add(resolved);
            }

            String textHtml = extractTelegramTextHtml(chunk);
            List<String> paragraphs = htmlToParagraphs(textHtml, "https://t.me");
            if (paragraphs.isEmpty() && images.isEmpty()) continue;

            String title = "Пост " + sourceName;
            List<String> body = new ArrayList<>();
            if (!paragraphs.isEmpty()) {
                String firstPlain = stripMarkdown(paragraphs.get(0));
                if (firstPlain.length() <= 130 && paragraphs.size() > 1) {
                    title = firstPlain;
                    body = paragraphs.subList(1, paragraphs.size());
                } else {
                    Matcher sm = Pattern.compile("^(.{15,120}?[.!?])(?:\\s+|$)").matcher(firstPlain);
                    if (sm.find()) {
                        title = sm.group(1).trim();
                        String rem = firstPlain.substring(sm.end()).trim();
                        if (!rem.isEmpty()) body.add(rem);
                        if (paragraphs.size() > 1) body.addAll(paragraphs.subList(1, paragraphs.size()));
                    } else if (firstPlain.length() > 130) {
                        String slice = firstPlain.substring(0, 118);
                        int cutAt = slice.lastIndexOf(' ');
                        int splitPos = cutAt > 40 ? cutAt : 118;
                        title = firstPlain.substring(0, splitPos).trim() + "…";
                        String rest = firstPlain.substring(splitPos).trim();
                        if (!rest.isEmpty()) body.add("…" + rest);
                        if (paragraphs.size() > 1) body.addAll(paragraphs.subList(1, paragraphs.size()));
                    } else {
                        title = firstPlain;
                    }
                }
            }

            String summaryText = stripMarkdown(String.join(" ", body));
            String summary = summaryText.length() > 220 ? summaryText.substring(0, 217).trim() + "…" : summaryText;

            try {
                JSONObject item = new JSONObject();
                item.put("id", sourceId + ":" + postSlug);
                item.put("title", title);
                item.put("summary", summary);
                item.put("paragraphs", new JSONArray(paragraphs));
                item.put("link", link);
                item.put("image", images.isEmpty() ? "" : images.get(0));
                item.put("images", new JSONArray(images));
                item.put("publishedAt", publishedAt);
                item.put("author", sourceName);
                item.put("authorAvatar", itemAvatar);
                item.put("sourceAvatar", itemAvatar);
                item.put("sourceId", sourceId);
                item.put("sourceName", sourceName);
                item.put("sourceKind", "telegram");
                items.add(item);
            } catch (Exception ignored) {}
        }
        return items;
    }

    private static String extractTelegramTextHtml(String chunk) {
        String marker = "class=\"tgme_widget_message_text";
        int idx = chunk.indexOf(marker);
        if (idx == -1) return "";
        int openEnd = chunk.indexOf('>', idx);
        if (openEnd == -1) return "";
        String rest = chunk.substring(openEnd + 1);
        String[] stops = {
                "<div class=\"media_not_supported_cont",
                "<div class=\"tgme_widget_message_reactions",
                "<div class=\"tgme_widget_message_footer",
                "<a class=\"tgme_widget_message_link_preview"
        };
        int endPos = rest.length();
        for (String stop : stops) {
            int pos = rest.indexOf(stop);
            if (pos != -1 && pos < endPos) endPos = pos;
        }
        return rest.substring(0, endPos);
    }

    public static JSONObject extractReadableArticle(String html, String pageUrl) {
        JSONObject result = new JSONObject();
        try {
            Matcher ogTitle = Pattern.compile("<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
            Matcher titleTag = Pattern.compile("<title[^>]*>([\\s\\S]*?)</title>", Pattern.CASE_INSENSITIVE).matcher(html);
            Matcher ogImage = Pattern.compile("<meta[^>]+property=[\"']og:image[\"'][^>]+content=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(html);
            String articleTitle = cleanTitle(ogTitle.find() ? ogTitle.group(1) : (titleTag.find() ? titleTag.group(1) : ""));

            String stripped = html.replaceAll("(?is)<(script|style|noscript|svg|nav|header|footer|aside|form)\\b[\\s\\S]*?</\\1>", "");
            Matcher artMatch = Pattern.compile("(?is)<article\\b[^>]*>([\\s\\S]*?)</article>").matcher(stripped);
            String targetHtml = stripped;
            if (artMatch.find()) {
                targetHtml = artMatch.group(1);
            } else {
                Matcher mainMatch = Pattern.compile("(?is)<main\\b[^>]*>([\\s\\S]*?)</main>").matcher(stripped);
                if (mainMatch.find()) targetHtml = mainMatch.group(1);
            }

            String authorAvatar = extractAvatarFromHtml(targetHtml, pageUrl);
            if (authorAvatar.isEmpty()) authorAvatar = extractAvatarFromHtml(stripped, pageUrl);

            Set<String> seenParagraphs = new LinkedHashSet<>();
            List<String> inlineImages = new ArrayList<>();
            Pattern blockPat = Pattern.compile("(?is)<figure\\b[^>]*>([\\s\\S]*?)</figure>|<(pre|p|h1|h2|h3|h4|blockquote|li)\\b[^>]*>([\\s\\S]*?)</\\2>|<img\\b[^>]*>");
            Matcher bm = blockPat.matcher(targetHtml);
            while (bm.find() && seenParagraphs.size() < 140) {
                if (bm.group(1) != null) {
                    String figInner = bm.group(1);
                    Matcher im = IMG_TAG_PATTERN.matcher(figInner);
                    if (im.find()) {
                        String imgTag = im.group();
                        String resolved = getImgSrcFromTag(imgTag, pageUrl);
                        if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !isLikelyAvatarOrUiImage(imgTag, resolved) && !resolved.equals(authorAvatar)) {
                            if (!inlineImages.contains(resolved)) inlineImages.add(resolved);
                            Matcher capM = Pattern.compile("(?is)<figcaption\\b[^>]*>([\\s\\S]*?)</figcaption>").matcher(figInner);
                            String caption = capM.find() ? cleanTitle(capM.group(1)) : cleanTitle(getAttr(imgTag, "alt"));
                            seenParagraphs.add(formatMarkdownImage(resolved, caption));
                        }
                    }
                    continue;
                }

                if (bm.group(2) == null) {
                    String imgTag = bm.group(0);
                    String resolved = getImgSrcFromTag(imgTag, pageUrl);
                    if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !isLikelyAvatarOrUiImage(imgTag, resolved) && !resolved.equals(authorAvatar)) {
                        if (!inlineImages.contains(resolved)) inlineImages.add(resolved);
                        seenParagraphs.add(formatMarkdownImage(resolved, cleanTitle(getAttr(imgTag, "alt"))));
                    }
                    continue;
                }

                String tag = bm.group(2).toLowerCase(Locale.ROOT);
                String inner = bm.group(3);
                if ("p".equals(tag)) {
                    Matcher nestedImg = IMG_TAG_PATTERN.matcher(inner);
                    while (nestedImg.find()) {
                        String imgTag = nestedImg.group();
                        String resolved = getImgSrcFromTag(imgTag, pageUrl);
                        if (!resolved.isEmpty() && !isTrackerOrTinyImage(resolved) && !isLikelyAvatarOrUiImage(imgTag, resolved) && !resolved.equals(authorAvatar)) {
                            if (!inlineImages.contains(resolved)) inlineImages.add(resolved);
                            seenParagraphs.add(formatMarkdownImage(resolved, cleanTitle(getAttr(imgTag, "alt"))));
                        }
                    }
                }

                String formatted = "";
                if ("pre".equals(tag)) {
                    String code = decodeHtmlEntities(inner.replaceAll("(?i)<br\\s*/?>", "\n").replaceAll("<[^>]+>", "")).replace('\u00a0', ' ').trim();
                    if (code.length() >= 4) formatted = "```\n" + code + "\n```";
                } else {
                    String line = htmlInlineToMarkdown(inner, pageUrl);
                    if ("h1".equals(tag) || "h2".equals(tag)) {
                        String plainHeading = stripMarkdown(line);
                        if (line.length() >= 3 && !plainHeading.equals(articleTitle)) formatted = "## " + line;
                    } else if ("h3".equals(tag) || "h4".equals(tag)) {
                        if (line.length() >= 3) formatted = "### " + line;
                    } else if ("blockquote".equals(tag)) {
                        if (line.length() >= 10) formatted = "> " + line;
                    } else if ("li".equals(tag)) {
                        if (line.length() >= 8) formatted = "- " + line;
                    } else if (line.length() >= 25) {
                        formatted = line;
                    }
                }
                if (!formatted.isEmpty()) seenParagraphs.add(formatted);
            }

            List<String> images = new ArrayList<>();
            if (ogImage.find()) {
                String resolvedOg = resolveUrl(ogImage.group(1), pageUrl);
                if (!resolvedOg.isEmpty() && !isTrackerOrTinyImage(resolvedOg) && !isLikelyAvatarOrUiImage("", resolvedOg)) {
                    images.add(resolvedOg);
                }
            }
            for (String img : inlineImages) {
                if (!images.contains(img) && images.size() < 20) images.add(img);
            }

            result.put("title", articleTitle);
            result.put("authorAvatar", authorAvatar);
            result.put("paragraphs", new JSONArray(seenParagraphs));
            result.put("images", new JSONArray(images));
        } catch (Exception ignored) {}
        return result;
    }

    public static List<JSONObject> parseRedditJson(String jsonText, JSONObject source) {
        List<JSONObject> items = new ArrayList<>();
        if (jsonText == null || jsonText.isEmpty()) return items;
        try {
            JSONObject payload = new JSONObject(jsonText);
            JSONObject dataObj = payload.optJSONObject("data");
            JSONArray children = dataObj != null ? dataObj.optJSONArray("children") : payload.optJSONArray("data");
            if (children == null) return items;

            String sourceId = source.optString("id", "");
            String sourceUrl = source.optString("url", "");
            String customName = source.optString("name", "");

            for (int i = 0; i < children.length(); i++) {
                JSONObject entry = children.optJSONObject(i);
                JSONObject nested = entry != null ? entry.optJSONObject("data") : null;
                JSONObject d = nested != null ? nested : entry;
                if (d == null || d.optBoolean("stickied", false)) continue;

                String title = cleanTitle(d.optString("title", ""));
                String permalink = d.optString("permalink", "");
                String link = !permalink.isEmpty() ? "https://www.reddit.com" + permalink : resolveUrl(d.optString("url", ""), sourceUrl);
                String rawSelf = d.optString("selftext", "").trim();
                String selftext = ("[removed]".equals(rawSelf) || "[deleted]".equals(rawSelf)) ? "" : rawSelf;
                List<String> paragraphs = new ArrayList<>();
                if (!selftext.isEmpty()) {
                    for (String p : selftext.split("\\n{2,}")) {
                        String tp = p.trim();
                        if (!tp.isEmpty()) paragraphs.add(tp);
                    }
                }

                List<String> images = new ArrayList<>();
                JSONObject preview = d.optJSONObject("preview");
                JSONArray pImgs = preview != null ? preview.optJSONArray("images") : null;
                if (pImgs != null && pImgs.length() > 0) {
                    JSONObject srcObj = pImgs.getJSONObject(0).optJSONObject("source");
                    String prevUrl = srcObj != null ? resolveUrl(decodeHtmlEntities(srcObj.optString("url", "")), sourceUrl) : "";
                    if (!prevUrl.isEmpty() && !isLikelyAvatarOrUiImage("", prevUrl)) images.add(prevUrl);
                }
                String rawPostUrl = d.optString("url", "");
                if (rawPostUrl.matches("(?i).*\\.(jpe?g|png|webp|gif)(\\?.*)?$")) {
                    String direct = resolveUrl(rawPostUrl, sourceUrl);
                    if (!direct.isEmpty() && !isLikelyAvatarOrUiImage("", direct) && !images.contains(direct)) images.add(direct);
                }
                if (d.optBoolean("is_gallery", false)) {
                    JSONObject meta = d.optJSONObject("media_metadata");
                    if (meta != null) {
                        JSONArray names = meta.names();
                        if (names != null) {
                            for (int j = 0; j < names.length(); j++) {
                                JSONObject mObj = meta.optJSONObject(names.optString(j));
                                JSONObject sObj = mObj != null ? mObj.optJSONObject("s") : null;
                                String gUrl = sObj != null ? resolveUrl(decodeHtmlEntities(sObj.optString("u", "")), sourceUrl) : "";
                                if (!gUrl.isEmpty() && !images.contains(gUrl)) images.add(gUrl);
                            }
                        }
                    }
                }

                JSONObject srDetail = d.optJSONObject("sr_detail");
                String rawSrIcon = srDetail != null ? srDetail.optString("community_icon", "") : "";
                if (rawSrIcon.isEmpty() && srDetail != null) rawSrIcon = srDetail.optString("icon_img", "");
                String sourceAvatar = !rawSrIcon.isEmpty() ? resolveUrl(decodeHtmlEntities(rawSrIcon), sourceUrl) : "";

                String snippet = stripMarkdown(String.join(" ", paragraphs));
                String summary = snippet.length() > 220 ? snippet.substring(0, 217).trim() + "…" : snippet;
                long createdUtc = d.optLong("created_utc", 0L);
                long publishedAt = createdUtc > 0 ? createdUtc * 1000L : System.currentTimeMillis();
                String author = d.optString("author", "");
                String sourceName = !customName.isEmpty() ? customName : d.optString("subreddit_name_prefixed", "Reddit");

                JSONObject item = new JSONObject();
                item.put("id", sourceId + ":" + d.optString("id", link));
                item.put("title", !title.isEmpty() ? title : "Пост Reddit");
                item.put("summary", summary);
                item.put("paragraphs", new JSONArray(paragraphs));
                item.put("link", link);
                item.put("image", images.isEmpty() ? "" : images.get(0));
                item.put("images", new JSONArray(images));
                item.put("publishedAt", publishedAt);
                item.put("author", !author.isEmpty() ? "u/" + author : "");
                item.put("authorAvatar", "");
                item.put("sourceAvatar", sourceAvatar);
                item.put("sourceId", sourceId);
                item.put("sourceName", sourceName);
                item.put("sourceKind", "rss");
                items.add(item);
            }
        } catch (Exception ignored) {}
        return items;
    }

    public static JSONObject normalizeSourceInput(String rawInput, String customName) throws Exception {
        String raw = rawInput == null ? "" : rawInput.trim();
        if (raw.isEmpty()) throw new Exception("Укажите ссылку на RSS или имя Telegram-канала");

        Matcher tgHandle = Pattern.compile("^@([a-zA-Z0-9_]{4,})$").matcher(raw);
        Matcher tgUrl = Pattern.compile("^(?:https?://)?(?:t\\.me|telegram\\.me)/(?:s/)?([a-zA-Z0-9_]{4,})(?:/.*)?$", Pattern.CASE_INSENSITIVE).matcher(raw);
        if (tgHandle.matches() || tgUrl.matches()) {
            String handle = (tgHandle.matches() ? tgHandle.group(1) : tgUrl.group(1)).toLowerCase(Locale.ROOT);
            JSONObject obj = new JSONObject();
            obj.put("id", "tg_" + handle);
            obj.put("name", customName != null ? customName.trim() : "");
            obj.put("kind", "telegram");
            obj.put("handle", handle);
            obj.put("url", "https://t.me/s/" + handle);
            obj.put("enabled", true);
            return obj;
        }

        Matcher redditSub = Pattern.compile("^(?:/?r/|(?:https?://)?(?:www\\.|old\\.|new\\.|sh\\.)?reddit\\.com/r/)([a-zA-Z0-9_]{2,})(?:/(?:hot|new|top|rising)?(?:/?\\.(?:rss|json))?|\\.(?:rss|json)|/)?(?:\\?.*)?$", Pattern.CASE_INSENSITIVE).matcher(raw);
        if (redditSub.matches()) {
            String sub = redditSub.group(1);
            JSONObject obj = new JSONObject();
            obj.put("id", "reddit_" + sub.toLowerCase(Locale.ROOT));
            String cleanName = customName != null ? customName.trim() : "";
            obj.put("name", cleanName.isEmpty() ? "r/" + sub : cleanName);
            obj.put("kind", "rss");
            obj.put("url", "https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=" + sub + "&limit=35&sort=desc");
            obj.put("enabled", true);
            return obj;
        }

        String candidate = raw.matches("(?i)^https?://.*") ? raw : "https://" + raw;
        URI uri = URI.create(candidate);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (host == null || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
            throw new Exception("Некорректный адрес RSS или Telegram-канала");
        }
        String lowerHost = host.toLowerCase(Locale.ROOT);
        if ("localhost".equals(lowerHost) || "127.0.0.1".equals(lowerHost) || lowerHost.endsWith(".local")) {
            throw new Exception("Разрешены только публичные HTTP и HTTPS адреса");
        }

        JSONObject obj = new JSONObject();
        obj.put("id", "rss_" + Math.abs(uri.toString().hashCode()));
        obj.put("name", customName != null ? customName.trim() : "");
        obj.put("kind", "rss");
        obj.put("url", uri.toString());
        obj.put("enabled", true);
        return obj;
    }
}
