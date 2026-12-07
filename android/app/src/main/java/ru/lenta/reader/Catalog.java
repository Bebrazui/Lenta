package ru.lenta.reader;

import org.json.JSONArray;
import org.json.JSONObject;

/** Built-in topic list and source catalog (mirrors catalog.js). */
public final class Catalog {

    public static final String[][] TOPICS = {
        {"ai", "ИИ и нейросети"},
        {"electronics", "Электроника и железо"},
        {"dev", "Разработка и IT"},
        {"soft", "Софт и безопасность"},
        {"science", "Наука"},
        {"world", "Мир и экономика"},
        {"games", "Игры и медиа"},
    };

    // id, name, kind, topic, url, handle
    public static final String[][] SOURCES = {
        {"neurohive", "Neurohive", "rss", "ai", "https://neurohive.io/ru/feed/", ""},
        {"habr_ai", "Хабр ИИ", "rss", "ai", "https://habr.com/ru/rss/hub/artificial_intelligence/all/?fl=ru", ""},
        {"tg_neurohive", "Neurohive Telegram", "telegram", "ai", "https://t.me/s/neurohive", "neurohive"},
        {"habr_electronics", "Хабр Электроника", "rss", "electronics", "https://habr.com/ru/rss/hub/electronics/all/?fl=ru", ""},
        {"3dnews", "3DNews", "rss", "electronics", "https://3dnews.ru/news/rss/", ""},
        {"tg_rozetked", "Rozetked", "telegram", "electronics", "https://t.me/s/rozetked", "rozetked"},
        {"habr", "Хабр", "rss", "dev", "https://habr.com/ru/rss/articles/?fl=ru", ""},
        {"tproger", "Tproger", "rss", "dev", "https://tproger.ru/feed/", ""},
        {"tg_skillbox", "Skillbox Media", "telegram", "dev", "https://t.me/s/skillboxmedia", "skillboxmedia"},
        {"theverge", "The Verge", "rss", "dev", "https://www.theverge.com/rss/index.xml", ""},
        {"comss", "Comss", "rss", "soft", "https://www.comss.ru/rss.php", ""},
        {"nplus1", "N+1", "rss", "science", "https://nplus1.ru/rss", ""},
        {"tg_rbc_news", "РБК", "telegram", "world", "https://t.me/s/rbc_news", "rbc_news"},
        {"tg_tass_agency", "ТАСС", "telegram", "world", "https://t.me/s/tass_agency", "tass_agency"},
        {"meduza", "Meduza", "rss", "world", "https://meduza.io/rss/all", ""},
        {"bbc", "BBC World", "rss", "world", "https://feeds.bbci.co.uk/news/world/rss.xml", ""},
        {"dtf", "DTF", "rss", "games", "https://dtf.ru/rss/all", ""},
    };

    private Catalog() {
    }

    public static boolean isKnownTopic(String topic) {
        if (topic == null) {
            return false;
        }
        for (String[] t : TOPICS) {
            if (t[0].equals(topic)) {
                return true;
            }
        }
        return false;
    }

    public static JSONArray topicsJson() {
        JSONArray out = new JSONArray();
        for (String[] t : TOPICS) {
            JSONObject o = new JSONObject();
            try {
                o.put("id", t[0]);
                o.put("label", t[1]);
            } catch (Exception ignored) {
            }
            out.put(o);
        }
        return out;
    }

    public static JSONObject sourceJson(String[] row) {
        JSONObject o = new JSONObject();
        try {
            o.put("id", row[0]);
            o.put("name", row[1]);
            o.put("kind", row[2]);
            o.put("topic", row[3]);
            o.put("url", row[4]);
            if (!row[5].isEmpty()) {
                o.put("handle", row[5]);
            }
        } catch (Exception ignored) {
        }
        return o;
    }

    public static JSONArray sourcesJson() {
        JSONArray out = new JSONArray();
        for (String[] row : SOURCES) {
            out.put(sourceJson(row));
        }
        return out;
    }

    public static JSONObject findCatalogSource(String id) {
        for (String[] row : SOURCES) {
            if (row[0].equals(id)) {
                return sourceJson(row);
            }
        }
        return null;
    }

    /** Default stored state, equivalent to the shipped sources.json. */
    public static JSONArray defaultStored() {
        JSONArray out = new JSONArray();
        for (String[] row : SOURCES) {
            JSONObject o = sourceJson(row);
            try {
                o.put("enabled", true);
            } catch (Exception ignored) {
            }
            out.put(o);
        }
        JSONObject custom = new JSONObject();
        try {
            custom.put("id", "tg_clucai");
            custom.put("name", "ИИнтеллигенция • Нейросети");
            custom.put("kind", "telegram");
            custom.put("handle", "clucai");
            custom.put("topic", "ai");
            custom.put("url", "https://t.me/s/clucai");
            custom.put("enabled", true);
        } catch (Exception ignored) {
        }
        out.put(custom);
        return out;
    }
}
