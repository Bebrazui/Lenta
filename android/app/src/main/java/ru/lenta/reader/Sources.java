package ru.lenta.reader;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/** Persists the user's source list (replaces sources.json). */
public final class Sources {

    private static final String PREFS = "news_reader_sources";
    private static final String KEY = "sources_json";

    private final SharedPreferences prefs;

    public Sources(Context context) {
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private JSONArray readStored() {
        String raw = prefs.getString(KEY, null);
        if (raw == null || raw.trim().isEmpty()) {
            return Catalog.defaultStored();
        }
        try {
            JSONArray arr = new JSONArray(raw);
            return arr;
        } catch (Exception e) {
            return Catalog.defaultStored();
        }
    }

    private void writeStored(JSONArray arr) {
        prefs.edit().putString(KEY, arr.toString()).apply();
    }

    /** Catalog sources merged with the user's overrides, plus custom sources. */
    public JSONArray configured() {
        JSONArray stored = readStored();
        Map<String, JSONObject> byId = new HashMap<String, JSONObject>();
        for (int i = 0; i < stored.length(); i++) {
            JSONObject o = stored.optJSONObject(i);
            if (o == null) {
                continue;
            }
            String id = o.optString("id", "");
            if (!id.isEmpty()) {
                byId.put(id, o);
            }
        }

        JSONArray out = new JSONArray();
        for (String[] row : Catalog.SOURCES) {
            JSONObject base = Catalog.sourceJson(row);
            JSONObject saved = byId.get(row[0]);
            boolean enabled = saved != null && saved.optBoolean("enabled", true);
            try {
                base.put("enabled", enabled);
            } catch (Exception ignored) {
            }
            out.put(base);
        }

        for (int i = 0; i < stored.length(); i++) {
            JSONObject o = stored.optJSONObject(i);
            if (o == null) {
                continue;
            }
            String id = o.optString("id", "");
            if (Catalog.findCatalogSource(id) != null) {
                continue;
            }
            if (!o.has("url")) {
                continue;
            }
            try {
                o.put("enabled", o.optBoolean("enabled", true));
            } catch (Exception ignored) {
            }
            out.put(o);
        }
        return out;
    }

    /** Stores catalog enable flags and all custom sources (mirrors persistSources). */
    public void persist(JSONArray sources) {
        JSONArray saved = new JSONArray();
        for (int i = 0; i < sources.length(); i++) {
            JSONObject o = sources.optJSONObject(i);
            if (o == null) {
                continue;
            }
            String id = o.optString("id", "");
            boolean isCatalog = Catalog.findCatalogSource(id) != null;
            if (isCatalog && !o.optBoolean("enabled", true)) {
                try {
                    o.put("enabled", false);
                } catch (Exception ignored) {
                }
                saved.put(o);
            } else if (!isCatalog) {
                saved.put(o);
            }
        }
        writeStored(saved);
    }
}
