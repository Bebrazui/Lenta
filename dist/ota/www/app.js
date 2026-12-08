'use strict';

const STORAGE_THEME = 'news_theme_v1';
const STORAGE_FONT_SIZE = 'news_reader_font_v1';
const STORAGE_BOOKMARKS = 'news_bookmarks_v1';
const STORAGE_READ = 'news_read_v1';
const STORAGE_HISTORY = 'news_history_v1';
const STORAGE_FEED_CACHE = 'news_feed_cache_v1';
const STORAGE_CATALOG_CACHE = 'news_catalog_cache_v1';
const STORAGE_SOURCES_CACHE = 'news_sources_cache_v1';
const STORAGE_OTA_AUTO = 'news_ota_auto_v1';
const STORAGE_PROFILE = 'news_profile_v1';
const STORAGE_RESERVE_CACHE = 'news_reserve_cache_v1';
const RESERVE_LIMIT = 20;
const AUTO_REFRESH_MS = 5 * 60 * 1000;

const consumedReserve = loadJsonStorage(STORAGE_RESERVE_CACHE, null);
try { localStorage.removeItem(STORAGE_RESERVE_CACHE); } catch { /* ignore */ }

const state = {
  items: [],
  sources: [],
  errors: [],
  updatedAt: 0,
  activeFilter: 'all',
  activeTab: 'priority',
  lastFeedTab: 'priority',
  searchQuery: '',
  historyQuery: '',
  favQuery: '',
  loading: false,
  sourcesDirty: false,
  settingsSubscreen: null,
  ignoreNextPopstate: false,
  otaAutoUpdate: localStorage.getItem(STORAGE_OTA_AUTO) !== '0',
  pendingAutoOtaReload: false,
  pendingOtaWebVersion: '',
  savedScrollY: 0,
  entryReserveItems: Array.isArray(consumedReserve) ? consumedReserve : [],
  entryReserveIds: new Set((Array.isArray(consumedReserve) ? consumedReserve : []).map((i) => i && i.id).filter(Boolean)),
  sessionReservedItems: [],
  sessionReservedIds: new Set(),
  liveItemIds: new Set(),
  reserveSavedThisSession: false,
  pinnedItemMeta: new Map(),
  nextBatchSeq: 1,
  lastRenderedItems: [],
  profile: loadJsonStorage(STORAGE_PROFILE, { name: 'Читатель' }),
  bookmarks: loadJsonStorage(STORAGE_BOOKMARKS, []),
  readIds: new Set(loadJsonStorage(STORAGE_READ, [])),
  history: loadJsonStorage(STORAGE_HISTORY, []),
  sourceAvatars: new Map(),
  currentArticle: null,
  fontSize: Number(localStorage.getItem(STORAGE_FONT_SIZE)) || 18,
};

function syncSourceAvatars(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (item && item.sourceId && item.sourceAvatar && !state.sourceAvatars.has(item.sourceId)) {
      state.sourceAvatars.set(item.sourceId, item.sourceAvatar);
    }
  }
}

if (state.entryReserveItems.length > 0) {
  state.items = state.entryReserveItems.map((item, idx) => {
    const pinned = { ...item, _batchSeq: 0, _pinIdx: idx };
    if (pinned.id) state.pinnedItemMeta.set(pinned.id, { batchSeq: 0, pinIdx: idx });
    return pinned;
  });
  syncSourceAvatars(state.items);
} else {
  const cachedFeed = loadJsonStorage(STORAGE_FEED_CACHE, null);
  if (cachedFeed && Array.isArray(cachedFeed.items)) {
    state.items = cachedFeed.items.map((item, idx) => {
      const pinned = { ...item, _batchSeq: 0, _pinIdx: idx };
      if (pinned.id) state.pinnedItemMeta.set(pinned.id, { batchSeq: 0, pinIdx: idx });
      return pinned;
    });
    state.updatedAt = Number(cachedFeed.updatedAt) || 0;
    syncSourceAvatars(state.items);
  }
}

const els = {
  metaThemeColor: document.getElementById('meta-theme-color'),
  feedUpdated: document.getElementById('feed-updated'),
  btnSearchToggle: document.getElementById('btn-search-toggle'),
  btnDesktopProfile: document.getElementById('btn-desktop-profile'),
  btnSources: document.getElementById('btn-sources'),
  btnTheme: document.getElementById('btn-theme'),
  btnRefresh: document.getElementById('btn-refresh'),
  searchBar: document.getElementById('search-bar'),
  searchInput: document.getElementById('search-input'),
  btnSearchClear: document.getElementById('btn-search-clear'),
  errorsBanner: document.getElementById('errors-banner'),
  feedList: document.getElementById('feed-list'),
  readerSheet: document.getElementById('reader-sheet'),
  readerScroll: document.getElementById('reader-scroll'),
  btnReaderClose: document.getElementById('btn-reader-close'),
  btnReaderPrev: document.getElementById('btn-reader-prev'),
  btnReaderNext: document.getElementById('btn-reader-next'),
  btnFontDec: document.getElementById('btn-font-dec'),
  btnFontInc: document.getElementById('btn-font-inc'),
  btnReaderBookmark: document.getElementById('btn-reader-bookmark'),
  btnReaderExternal: document.getElementById('btn-reader-external'),
  readerMeta: document.getElementById('reader-meta'),
  readerTitle: document.getElementById('reader-title'),
  readerGallery: document.getElementById('reader-gallery'),
  readerText: document.getElementById('reader-text'),
  readerAlbum: document.getElementById('reader-album'),
  readerFooter: document.getElementById('reader-footer'),
  sourcesSheet: document.getElementById('sources-sheet'),
  sourcesScroll: document.getElementById('sources-scroll'),
  sourcesTitle: document.getElementById('sources-title'),
  btnSourcesBackLabel: document.getElementById('btn-sources-back-label'),
  settingsMenuPane: document.getElementById('settings-menu-pane'),
  settingsGroupApp: document.getElementById('settings-group-app'),
  menuValTopics: document.getElementById('menu-val-topics'),
  menuValSources: document.getElementById('menu-val-sources'),
  menuValHistory: document.getElementById('menu-val-history'),
  menuValUpdates: document.getElementById('menu-val-updates'),
  btnSourcesClose: document.getElementById('btn-sources-close'),
  addSourceForm: document.getElementById('add-source-form'),
  sourceInput: document.getElementById('source-input'),
  sourceNameInput: document.getElementById('source-name-input'),
  btnAddSource: document.getElementById('btn-add-source'),
  sourceFeedback: document.getElementById('source-feedback'),
  sourcesList: document.getElementById('sources-list'),
  btnHideRead: document.getElementById('btn-hide-read'),
  stopWordsInput: document.getElementById('stop-words-input'),
  btnMarkAllRead: document.getElementById('btn-mark-all-read'),
  btnExportBackup: document.getElementById('btn-export-backup'),
  btnImportBackup: document.getElementById('btn-import-backup'),
  importFileInput: document.getElementById('import-file-input'),
  backupFeedback: document.getElementById('backup-feedback'),
  ptrIndicator: document.getElementById('ptr-indicator'),
  sourceTopicPicker: document.getElementById('source-topic-picker'),
  historySearchInput: document.getElementById('history-search-input'),
  btnHistoryClear: document.getElementById('btn-history-clear'),
  historyList: document.getElementById('history-list'),
  otaPanel: document.getElementById('ota-panel'),
  otaVersionText: document.getElementById('ota-version-text'),
  btnOtaAuto: document.getElementById('btn-ota-auto'),
  otaUrlInput: document.getElementById('ota-url-input'),
  btnOtaSave: document.getElementById('btn-ota-save'),
  btnOtaCheck: document.getElementById('btn-ota-check'),
  btnOtaReload: document.getElementById('btn-ota-reload'),
  btnOtaInstallApk: document.getElementById('btn-ota-install-apk'),
  otaFeedback: document.getElementById('ota-feedback'),
  feedContainer: document.getElementById('feed-container'),
  profileView: document.getElementById('profile-view'),
  btnTabProfile: document.getElementById('btn-tab-profile'),
  profileAvatar: document.getElementById('profile-avatar'),
  profileNameRow: document.getElementById('profile-name-row'),
  profileName: document.getElementById('profile-name'),
  btnProfileEditName: document.getElementById('btn-profile-edit-name'),
  profileNameForm: document.getElementById('profile-name-form'),
  profileNameInput: document.getElementById('profile-name-input'),
  profileSubtitle: document.getElementById('profile-subtitle'),
  statReadTotal: document.getElementById('stat-read-total'),
  statReadToday: document.getElementById('stat-read-today'),
  statBookmarksTotal: document.getElementById('stat-bookmarks-total'),
  statStreakDays: document.getElementById('stat-streak-days'),
  statActiveDays: document.getElementById('stat-active-days'),
  statReadingTime: document.getElementById('stat-reading-time'),
  statTopTopicSub: document.getElementById('stat-top-topic-sub'),
  statWeekTotal: document.getElementById('stat-week-total'),
  profileActivityBars: document.getElementById('profile-activity-bars'),
  btnProfileTopicsSettings: document.getElementById('btn-profile-topics-settings'),
  profileInterestsList: document.getElementById('profile-interests-list'),
  profileTopSources: document.getElementById('profile-top-sources'),
  profileFavoritesCount: document.getElementById('profile-favorites-count'),
  profileFavSearch: document.getElementById('profile-fav-search'),
  profileFavoritesList: document.getElementById('profile-favorites-list'),
  profileRecentList: document.getElementById('profile-recent-list'),
  btnProfileHistoryAll: document.getElementById('btn-profile-history-all'),
  profileCacheMeta: document.getElementById('profile-cache-meta'),
  profileCacheRing: document.getElementById('profile-cache-ring'),
  profileCacheRingFill: document.getElementById('profile-cache-ring-fill'),
  profileCacheRingValue: document.getElementById('profile-cache-ring-value'),
  btnProfileClearCache: document.getElementById('btn-profile-clear-cache'),
};

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage quota */ }
}

function updateFeedTimestamp(timestamp) {
  state.updatedAt = Number(timestamp) || Date.now();
}

function persistFeedCache() {
  if (!state.items.length) return;
  saveJsonStorage(STORAGE_FEED_CACHE, { items: state.items.slice(0, 300), updatedAt: state.updatedAt || Date.now() });
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  els.metaThemeColor.setAttribute('content', theme === 'dark' ? '#0e0e0e' : '#f5f5f5');
  if (window.LentaNative && typeof window.LentaNative.setThemeDark === 'function') {
    window.LentaNative.setThemeDark(theme === 'dark');
  }
}

function initTheme() {
  const saved = localStorage.getItem(STORAGE_THEME);
  if (saved === 'dark' || saved === 'light') {
    applyTheme(saved);
    return;
  }
  applyTheme('dark');
}

let themeIconRotation = 0;

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  themeIconRotation += 360;
  const wrap = document.getElementById('theme-icon-wrap');
  if (wrap && !prefersReducedMotion()) {
    wrap.style.transform = `rotate(${themeIconRotation}deg)`;
  }
  localStorage.setItem(STORAGE_THEME, next);
  applyTheme(next);
}

function applyReaderFontSize(size) {
  const clamped = Math.max(15, Math.min(24, size));
  state.fontSize = clamped;
  document.documentElement.style.setProperty('--reader-font-size', `${clamped}px`);
  localStorage.setItem(STORAGE_FONT_SIZE, String(clamped));
}

function proxyImageUrl(rawUrl) {
  return `/api/image?url=${encodeURIComponent(rawUrl)}`;
}

function createAvatarImg(url, className = 'avatar-img') {
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  attachSmartImage(img, url, null, { onAllFail: () => img.remove() });
  return img;
}

const failedSourceIcons = new Set();

function isRedditSource(source) {
  if (!source) return false;
  return Boolean(
    (source.id && String(source.id).startsWith('reddit_'))
    || (source.url && String(source.url).includes('arctic-shift.photon-reddit.com'))
  );
}

function appendSourceIcon(container, source, preferredAvatarUrl = '') {
  const isReddit = isRedditSource(source);
  const fallbackKind = source && source.kind === 'telegram' ? 'telegram' : isReddit ? 'reddit' : 'rss';
  const fallbackSvg = createSvgIcon(fallbackKind);
  container.appendChild(fallbackSvg);

  const avatarUrl = preferredAvatarUrl || (source && source.id ? state.sourceAvatars.get(source.id) : '') || '';

  const tryFavicon = () => {
    const lookupUrl = isReddit ? 'https://www.reddit.com/' : (source && source.url);
    if (!lookupUrl || (source && source.kind === 'telegram')) return;
    const iconUrl = `/api/source-icon?url=${encodeURIComponent(lookupUrl)}`;
    if (failedSourceIcons.has(iconUrl)) return;
    const icon = new Image();
    icon.className = 'source-icon';
    icon.alt = '';
    icon.decoding = 'async';
    icon.addEventListener('load', () => {
      if (icon.naturalWidth > 1 && fallbackSvg.isConnected) {
        fallbackSvg.replaceWith(icon);
      } else {
        failedSourceIcons.add(iconUrl);
      }
    }, { once: true });
    icon.addEventListener('error', () => {
      failedSourceIcons.add(iconUrl);
    }, { once: true });
    icon.src = iconUrl;
  };

  if (avatarUrl && !failedSourceIcons.has(avatarUrl)) {
    const avatar = new Image();
    avatar.className = 'source-avatar';
    avatar.alt = '';
    avatar.decoding = 'async';
    avatar.addEventListener('load', () => {
      if (avatar.naturalWidth > 1 && fallbackSvg.isConnected) {
        fallbackSvg.replaceWith(avatar);
      } else {
        failedSourceIcons.add(avatarUrl);
        tryFavicon();
      }
    }, { once: true });
    attachSmartImage(avatar, avatarUrl, null, {
      onAllFail: () => {
        failedSourceIcons.add(avatarUrl);
        tryFavicon();
      },
    });
    return;
  }

  tryFavicon();
}

function createSvgIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('ico');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');

  if (name === 'bookmark' || name === 'bookmark-filled') {
    const d = 'M4 2.5h8a.5.5 0 0 1 .5.5v10.5L8 10.8l-4.5 2.7V3a.5.5 0 0 1 .5-.5Z';
    const fillPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    fillPath.setAttribute('class', 'bm-fill');
    fillPath.setAttribute('d', d);
    const strokePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    strokePath.setAttribute('class', 'bm-stroke');
    strokePath.setAttribute('d', d);
    if (name === 'bookmark-filled') svg.classList.add('is-filled');
    svg.append(fillPath, strokePath);
  } else if (name === 'telegram') {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M14 3.2 2 8l4.2 1.4L12 5.2 7.6 10v3.2l2.1-2.1 2.5 1.4L14 3.2Z');
    svg.appendChild(path);
  } else if (name === 'rss') {
    for (const d of ['M3 7.5A5.5 5.5 0 0 1 8.5 13', 'M3 3.5A9.5 9.5 0 0 1 12.5 13']) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('cx', '3.5');
    c.setAttribute('cy', '12.5');
    c.setAttribute('r', '0.9');
    c.setAttribute('fill', 'currentColor');
    svg.appendChild(c);
  } else if (name === 'trash') {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M2.5 4h11M6 4V2.5h4V4M4.5 4l.7 9.5h5.6L11.5 4');
    svg.appendChild(path);
  } else if (name === 'alert') {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '8');
    circle.setAttribute('cy', '8');
    circle.setAttribute('r', '6');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', 'M8 5v3.6');
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', '8');
    dot.setAttribute('cy', '11.2');
    dot.setAttribute('r', '0.6');
    dot.setAttribute('fill', 'currentColor');
    svg.append(circle, line, dot);
  } else if (name === 'close') {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5');
    svg.appendChild(path);
  } else if (name === 'eye-off') {
    const eye = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    eye.setAttribute('d', 'M2.2 8s2.3-3.6 5.8-3.6S13.8 8 13.8 8s-2.3 3.6-5.8 3.6S2.2 8 2.2 8Z');
    const slash = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    slash.setAttribute('d', 'M3 13 13 3');
    svg.append(eye, slash);
  } else if (name === 'more') {
    for (const cy of ['3.5', '8', '12.5']) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', '8');
      c.setAttribute('cy', cy);
      c.setAttribute('r', '1.15');
      c.setAttribute('fill', 'currentColor');
      c.setAttribute('stroke', 'none');
      svg.appendChild(c);
    }
  } else if (name === 'share') {
    for (const [cx, cy] of [['12', '3.5'], ['4', '8'], ['12', '12.5']]) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', cx);
      c.setAttribute('cy', cy);
      c.setAttribute('r', '1.6');
      svg.appendChild(c);
    }
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'm5.5 7.2 5-2.8M5.5 8.8l5 2.8');
    svg.appendChild(p1);
  } else if (name === 'download') {
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M8 2.5v8M5 7.8 8 10.8l3-3M3 13h10');
    svg.appendChild(p1);
  } else if (name === 'arrow-up') {
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'm4.2 9.8 3.8-3.8 3.8 3.8');
    svg.appendChild(p1);
  } else if (name === 'arrow-down') {
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'm4.2 6.2 3.8 3.8 3.8-3.8');
    svg.appendChild(p1);
  } else if (name === 'reddit') {
    const body = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    body.setAttribute('d', 'M3 9c0-2.1 2.2-3.6 5-3.6s5 1.5 5 3.6c0 2.1-2.2 3.6-5 3.6S3 11.1 3 9Zm5-3.6.9-2.8 2.4.6');
    const e1 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    e1.setAttribute('cx', '6.2'); e1.setAttribute('cy', '8.7'); e1.setAttribute('r', '0.7'); e1.setAttribute('fill', 'currentColor'); e1.setAttribute('stroke', 'none');
    const e2 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    e2.setAttribute('cx', '9.8'); e2.setAttribute('cy', '8.7'); e2.setAttribute('r', '0.7'); e2.setAttribute('fill', 'currentColor'); e2.setAttribute('stroke', 'none');
    svg.append(body, e1, e2);
  } else if (name === 'eye') {
    const eye = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    eye.setAttribute('d', 'M2.2 8s2.3-3.6 5.8-3.6S13.8 8 13.8 8s-2.3 3.6-5.8 3.6S2.2 8 2.2 8Z');
    const pupil = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    pupil.setAttribute('cx', '8'); pupil.setAttribute('cy', '8'); pupil.setAttribute('r', '1.7');
    svg.append(eye, pupil);
  } else if (name === 'feed') {
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '2.5'); rect.setAttribute('y', '2.8'); rect.setAttribute('width', '11'); rect.setAttribute('height', '10.4'); rect.setAttribute('rx', '1.8');
    const lines = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    lines.setAttribute('d', 'M5 6.4h6M5 9.4h4');
    svg.append(rect, lines);
  } else if (name === 'external') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M9.5 2.5h4v4M7 9l6.5-6.5M13.5 9.5v3.2a.8.8 0 0 1-.8.8H3.3a.8.8 0 0 1-.8-.8V3.3a.8.8 0 0 1 .8-.8h3.2');
    svg.appendChild(p);
  } else if (name === 'check-all') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M2.2 8.4 5.2 11.4 10.6 5.2M7.6 11.4 13.8 4.6');
    svg.appendChild(p);
  } else if (name === 'sliders') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M2.5 4.5h11M2.5 8h8M2.5 11.5h5');
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('cx', '12'); c.setAttribute('cy', '11.5'); c.setAttribute('r', '1.4');
    svg.append(p, c);
  } else if (name === 'refresh') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3');
    svg.appendChild(p);
  } else if (name === 'topic-ai') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M8 2.2 9.4 6.2 13.4 7.6 9.4 9 8 13 6.6 9 2.6 7.6 6.6 6.2Z');
    svg.appendChild(p);
  } else if (name === 'topic-electronics') {
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('x', '4.5'); r.setAttribute('y', '4.5'); r.setAttribute('width', '7'); r.setAttribute('height', '7'); r.setAttribute('rx', '1');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M6.5 2.2v2.3M9.5 2.2v2.3M6.5 11.5v2.3M9.5 11.5v2.3M2.2 6.5h2.3M2.2 9.5h2.3M11.5 6.5h2.3M11.5 9.5h2.3');
    svg.append(r, p);
  } else if (name === 'topic-dev') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M5.5 4.5 2.4 8l3.1 3.5M10.5 4.5 13.6 8l-3.1 3.5M8.8 3.5 7.2 12.5');
    svg.appendChild(p);
  } else if (name === 'topic-soft') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M8 2.3 13 4.3v3.5c0 3-2.1 5.1-5 6-2.9-.9-5-3-5-6V4.3L8 2.3Z');
    svg.appendChild(p);
  } else if (name === 'topic-science') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M6.2 2.5h3.6M7 2.5v3.4L3.8 11.7a1.1 1.1 0 0 0 1 1.6h6.4a1.1 1.1 0 0 0 1-1.6L9 5.9V2.5');
    svg.appendChild(p);
  } else if (name === 'topic-world') {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('cx', '8'); c.setAttribute('cy', '8'); c.setAttribute('r', '5.5');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M2.6 8h10.8M8 2.5a7.8 7.8 0 0 1 0 11M8 2.5a7.8 7.8 0 0 0 0 11');
    svg.append(c, p);
  } else if (name === 'topic-games') {
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('x', '2.2'); r.setAttribute('y', '4.6'); r.setAttribute('width', '11.6'); r.setAttribute('height', '6.8'); r.setAttribute('rx', '2.4');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M5.2 6.6v2.8M3.8 8h2.8');
    const d1 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    d1.setAttribute('cx', '10.8'); d1.setAttribute('cy', '7.2'); d1.setAttribute('r', '0.6'); d1.setAttribute('fill', 'currentColor'); d1.setAttribute('stroke', 'none');
    const d2 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    d2.setAttribute('cx', '10.8'); d2.setAttribute('cy', '9'); d2.setAttribute('r', '0.6'); d2.setAttribute('fill', 'currentColor'); d2.setAttribute('stroke', 'none');
    svg.append(r, p, d1, d2);
  } else if (name === 'topic-custom') {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M3 8.2V3.5h4.7l5.4 5.4-4.7 4.7L3 8.2Z');
    const d = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    d.setAttribute('cx', '5.6'); d.setAttribute('cy', '6.1'); d.setAttribute('r', '0.7'); d.setAttribute('fill', 'currentColor'); d.setAttribute('stroke', 'none');
    svg.append(p, d);
  } else if (name === 'edit') {
    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M11.5 2.5 13.5 4.5 5.5 12.5H3.5v-2l8-8Z');
    svg.appendChild(p1);
  }

  return svg;
}

function pluralRu(n, one, few, many) {
  const abs = Math.abs(Math.trunc(Number(n) || 0));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${abs} ${many}`;
  if (mod10 === 1) return `${abs} ${one}`;
  if (mod10 >= 2 && mod10 <= 4) return `${abs} ${few}`;
  return `${abs} ${many}`;
}

function formatRelativeTime(timestamp) {
  if (!timestamp) return '';
  const diffSec = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSec < 60) return 'только что';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} мин назад`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} ч назад`;
  const date = new Date(timestamp);
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isBookmarked(itemId) {
  return state.bookmarks.some((b) => b.id === itemId);
}

function haptic(ms = 8) {
  if (window.LentaNative && typeof window.LentaNative.vibrate === 'function') {
    window.LentaNative.vibrate(ms);
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(ms);
  }
}

function toggleBookmark(item) {
  haptic(8);
  const idx = state.bookmarks.findIndex((b) => b.id === item.id);
  if (idx >= 0) {
    state.bookmarks.splice(idx, 1);
  } else {
    state.bookmarks.unshift({
      ...item,
      sourceAvatar: item.sourceAvatar || state.sourceAvatars.get(item.sourceId) || '',
    });
  }
  saveJsonStorage(STORAGE_BOOKMARKS, state.bookmarks);
  renderSidebar();
  if (state.activeTab === 'profile') renderProfileView();
}

function syncFullArticleToBookmark(item) {
  if (!item || !item.id) return;
  const idx = state.bookmarks.findIndex((b) => b.id === item.id);
  if (idx < 0) return;
  state.bookmarks[idx] = {
    ...state.bookmarks[idx],
    paragraphs: item.paragraphs || state.bookmarks[idx].paragraphs || [],
    images: item.images || state.bookmarks[idx].images || [],
    authorAvatar: item.authorAvatar || state.bookmarks[idx].authorAvatar || '',
    sourceAvatar: item.sourceAvatar || state.bookmarks[idx].sourceAvatar || state.sourceAvatars.get(item.sourceId) || '',
    _fullLoaded: true,
  };
  saveJsonStorage(STORAGE_BOOKMARKS, state.bookmarks);
}

function canonicalArticleKey(item) {
  if (!item) return '';
  if (typeof item._canonKey === 'string') return item._canonKey;
  let key = item.id || '';
  if (item.link) {
    try {
      const u = new URL(item.link);
      for (const p of [...u.searchParams.keys()]) {
        if (p.startsWith('utm_') || p === 'from') u.searchParams.delete(p);
      }
      key = `${u.origin}${u.pathname.replace(/\/$/, '')}${u.search}`;
    } catch { /* fallback to id */ }
  }
  item._canonKey = key;
  return key;
}

function isItemRead(item) {
  if (!item) return false;
  if (state.readIds.has(item.id)) return true;
  const linkKey = canonicalArticleKey(item);
  return Boolean(linkKey && state.readIds.has(linkKey));
}

function markAsRead(item, { silent = false } = {}) {
  const id = typeof item === 'string' ? item : item?.id;
  const linkKey = typeof item === 'object' ? canonicalArticleKey(item) : '';
  let changed = false;
  if (id && !state.readIds.has(id)) {
    state.readIds.add(id);
    changed = true;
  }
  if (linkKey && !state.readIds.has(linkKey)) {
    state.readIds.add(linkKey);
    changed = true;
  }
  if (!changed || silent) return;
  const arr = Array.from(state.readIds).slice(-1200);
  state.readIds = new Set(arr);
  saveJsonStorage(STORAGE_READ, arr);
  if (els.sidebarPrimary) renderSidebar();
}

function markItemsReadWithUndo(targets, emptyMsg = 'Непрочитанных статей сейчас нет') {
  const list = Array.isArray(targets) ? targets.filter((item) => item && !isItemRead(item)) : [];
  if (list.length === 0) {
    if (emptyMsg) showToast(emptyMsg);
    return;
  }
  const prevIds = new Set(state.readIds);
  for (const item of list) markAsRead(item, { silent: true });
  const arr = Array.from(state.readIds).slice(-1200);
  state.readIds = new Set(arr);
  saveJsonStorage(STORAGE_READ, arr);
  renderSidebar();
  renderFeed();
  showToast(`Прочитано: ${list.length}`, {
    actionLabel: 'Вернуть',
    durationMs: 4500,
    onAction: () => {
      state.readIds = prevIds;
      saveJsonStorage(STORAGE_READ, Array.from(prevIds));
      renderSidebar();
      renderFeed();
    },
  });
}

function unmarkAsRead(item) {
  if (!item) return;
  const id = typeof item === 'string' ? item : item.id;
  const linkKey = typeof item === 'object' ? canonicalArticleKey(item) : '';
  let changed = false;
  if (id && state.readIds.delete(id)) changed = true;
  if (linkKey && state.readIds.delete(linkKey)) changed = true;
  if (!changed) return;
  saveJsonStorage(STORAGE_READ, Array.from(state.readIds));
  if (els.sidebarPrimary) renderSidebar();
}

function recordHistory(item, extraArticle = null) {
  if (!item || !item.id) return;
  const existingIdx = state.history.findIndex((entry) => entry.id === item.id);
  const existing = existingIdx >= 0 ? state.history[existingIdx] : null;
  const cachedEntry = {
    ...(existing || {}),
    ...item,
    paragraphs:
      extraArticle?.paragraphs?.length
        ? extraArticle.paragraphs
        : existing?.paragraphs?.length
          ? existing.paragraphs
          : item.paragraphs || [],
    images:
      extraArticle?.images?.length
        ? Array.from(new Set([...(item.images || []), ...extraArticle.images]))
        : existing?.images?.length
          ? existing.images
          : item.images || [],
    authorAvatar: extraArticle?.authorAvatar || existing?.authorAvatar || item.authorAvatar || '',
    sourceAvatar: existing?.sourceAvatar || item.sourceAvatar || state.sourceAvatars.get(item.sourceId) || '',
    viewedAt: existing && extraArticle ? existing.viewedAt : Date.now(),
  };
  if (existingIdx >= 0) state.history.splice(existingIdx, 1);
  state.history.unshift(cachedEntry);
  state.history = state.history.slice(0, 500);
  saveJsonStorage(STORAGE_HISTORY, state.history);
  if (state.activeTab === 'profile') renderProfileView();
}

function clearHistory() {
  haptic(10);
  state.history = [];
  state.readIds = new Set();
  saveJsonStorage(STORAGE_HISTORY, []);
  saveJsonStorage(STORAGE_READ, []);
  renderHistoryList();
  renderFeed();
  if (state.activeTab === 'profile') renderProfileView();
}

function formatHistoryDateTime(timestamp) {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderHistoryList() {
  if (!els.historyList) return;
  els.historyList.replaceChildren();
  const q = state.historyQuery.trim().toLowerCase();
  const list = q
    ? state.history.filter((entry) => {
        const hay = `${entry.title || ''} ${entry.summary || ''} ${entry.sourceName || ''} ${(entry.paragraphs || []).join(' ')}`.toLowerCase();
        return hay.includes(q);
      })
    : state.history;

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = q ? 'По запросу ничего не найдено.' : 'История просмотра пуста.';
    els.historyList.appendChild(empty);
    return;
  }

  for (const entry of list.slice(0, 120)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-item';

    const title = document.createElement('div');
    title.className = 'history-title';
    title.textContent = entry.title || 'Без заголовка';

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    meta.textContent = `${entry.sourceName || 'Источник'} · ${formatHistoryDateTime(entry.viewedAt)}`;

    btn.append(title, meta);
    btn.addEventListener('click', () => {
      openArticle(entry, null, { fromHistory: true });
    });
    els.historyList.appendChild(btn);
  }
}

function getFilteredItems() {
  let list = state.activeFilter === 'saved' ? state.bookmarks : state.items;

  if (state.activeFilter === 'photos') {
    list = list.filter((item) => Boolean(item.image));
  } else if (state.activeFilter !== 'all' && state.activeFilter !== 'saved') {
    list = list.filter((item) => item.sourceId === state.activeFilter);
  }

  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((item) => {
      const hay = `${item.title} ${item.summary} ${item.sourceName}`.toLowerCase();
      return hay.includes(q);
    });
  }

  return list;
}

function hideFeedNotice({ animate = true } = {}) {
  const banner = els.errorsBanner;
  if (!banner) return;
  for (const prev of banner.getAnimations ? banner.getAnimations() : []) {
    try { prev.cancel(); } catch { /* ignore */ }
  }
  if (banner.hidden) {
    banner.replaceChildren();
    return;
  }
  if (!animate || prefersReducedMotion() || typeof banner.animate !== 'function') {
    banner.hidden = true;
    banner.replaceChildren();
    return;
  }

  const cs = getComputedStyle(banner);
  const startHeight = banner.offsetHeight;
  const startMargin = cs.marginBottom;
  const startPadTop = cs.paddingTop;
  const startPadBottom = cs.paddingBottom;

  banner.style.overflow = 'hidden';
  banner.style.pointerEvents = 'none';

  const anim = banner.animate(
    [
      {
        opacity: 1,
        transform: 'translate3d(0, 0, 0)',
        height: `${startHeight}px`,
        marginBottom: startMargin,
        paddingTop: startPadTop,
        paddingBottom: startPadBottom,
      },
      {
        opacity: 0,
        transform: 'translate3d(0, -14px, 0)',
        height: '0px',
        marginBottom: '0px',
        paddingTop: '0px',
        paddingBottom: '0px',
      },
    ],
    { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
  );

  anim.onfinish = () => {
    try { anim.cancel(); } catch { /* ignore */ }
    banner.style.overflow = '';
    banner.style.pointerEvents = '';
    banner.hidden = true;
    banner.replaceChildren();
  };
}

function showFeedNotice(message, { type = 'feed', actionLabel = '', onAction = null, onDismiss = null } = {}) {
  if (!els.errorsBanner) return;
  if (!message) {
    if (type === 'feed' && els.errorsBanner.dataset.noticeType === 'ota') return;
    els.errorsBanner.dataset.noticeType = '';
    hideFeedNotice({ animate: true });
    return;
  }
  for (const prev of els.errorsBanner.getAnimations ? els.errorsBanner.getAnimations() : []) {
    try { prev.cancel(); } catch { /* ignore */ }
  }
  els.errorsBanner.dataset.noticeType = type;
  els.errorsBanner.style.overflow = '';
  els.errorsBanner.style.pointerEvents = '';
  const ico = createSvgIcon('alert');
  ico.classList.add('notice-ico');
  const text = document.createElement('span');
  text.className = 'notice-text';
  text.textContent = message;
  const children = [ico, text];
  if (actionLabel && typeof onAction === 'function') {
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'notice-action';
    actionBtn.textContent = actionLabel;
    actionBtn.addEventListener('click', () => onAction(actionBtn));
    children.push(actionBtn);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'notice-close';
  closeBtn.setAttribute('aria-label', 'Скрыть уведомление');
  closeBtn.appendChild(createSvgIcon('close'));
  closeBtn.addEventListener('click', () => {
    els.errorsBanner.dataset.noticeType = '';
    if (typeof onDismiss === 'function') onDismiss();
    hideFeedNotice({ animate: true });
  });
  children.push(closeBtn);
  const wasHidden = els.errorsBanner.hidden;
  els.errorsBanner.replaceChildren(...children);
  els.errorsBanner.hidden = false;
  if (wasHidden) {
    animatePanelEnter(els.errorsBanner, { y: -8, duration: 200 });
  }
}

function renderErrors() {
  if (!state.errors || state.errors.length === 0) {
    showFeedNotice('');
    return;
  }
  if (!navigator.onLine) {
    showFeedNotice('Нет подключения к сети. Показаны сохранённые новости.');
    return;
  }
  const names = [];
  for (const err of state.errors) {
    const label = (err && err.sourceName ? String(err.sourceName) : 'Источник').trim();
    if (label && !names.includes(label)) names.push(label);
  }
  const n = names.length;
  const msg = n === 1
    ? `Не удалось обновить ${names[0]}`
    : n <= 3
      ? `Не обновились: ${names.join(', ')}`
      : `${pluralRu(n, 'источник не обновился', 'источника не обновились', 'источников не обновились')} (${names.slice(0, 2).join(', ')} и ещё ${n - 2})`;
  showFeedNotice(msg);
}

function renderSkeletons() {
  els.feedList.replaceChildren();
  for (let i = 0; i < 4; i++) {
    const card = document.createElement('div');
    card.className = 'skeleton-card';
    const media = document.createElement('div');
    media.className = 'skeleton-media';
    const lines = document.createElement('div');
    lines.className = 'skeleton-lines';
    const l1 = document.createElement('div');
    l1.className = 'skeleton-line';
    const l2 = document.createElement('div');
    l2.className = 'skeleton-line short';
    lines.append(l1, l2);
    card.append(media, lines);
    els.feedList.appendChild(card);
  }
}

function attachSmartImage(img, rawUrl, containerEl, { onAllFail } = {}) {
  const isNative = Boolean(window.LentaNative);
  const needsProxy = isNative || /(?:telesco\.pe|telegram-cdn\.org|telegram\.org)/i.test(rawUrl);

  const markReady = (instant = false) => {
    if (instant) img.style.transition = 'none';
    img.classList.add('is-ready');
    if (containerEl) containerEl.classList.remove('is-loading');
  };

  img.addEventListener('load', () => markReady(false), { once: true });
  img.addEventListener('error', () => {
    if (!needsProxy && img.dataset.proxied !== '1') {
      img.dataset.proxied = '1';
      img.src = proxyImageUrl(rawUrl);
      return;
    }
    if (containerEl) containerEl.classList.remove('is-loading');
    if (onAllFail) onAllFail();
  });

  if (needsProxy) {
    img.dataset.proxied = '1';
    img.src = proxyImageUrl(rawUrl);
  } else {
    img.referrerPolicy = 'no-referrer';
    img.src = rawUrl;
  }

  if (img.complete && img.naturalWidth > 0) {
    markReady(true);
  } else if (containerEl) {
    containerEl.classList.add('is-loading');
  }
}

let toastTimer = null;

function showToast(message, { actionLabel = '', onAction = null, durationMs = 2400 } = {}) {
  if (!message) return;
  let toast = document.getElementById('lenta-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'lenta-toast';
    toast.className = 'feed-toast';
    document.body.appendChild(toast);
  }
  const textEl = document.createElement('span');
  textEl.textContent = message;
  const nodes = [textEl];
  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'feed-toast-btn';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      if (toastTimer) clearTimeout(toastTimer);
      toast.hidden = true;
      onAction();
    });
    nodes.push(btn);
  }
  toast.replaceChildren(...nodes);
  toast.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, durationMs);
}

function closeAllCardMenus() {
  for (const menu of document.querySelectorAll('.card-menu:not([hidden])')) {
    menu.hidden = true;
    menu.closest('.news-card')?.classList.remove('has-menu-open');
    const btn = menu.parentElement?.querySelector('.card-more-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
}

let activeCardContext = null;
let activeCursorContext = null;

function closeCursorContextMenu() {
  if (!activeCursorContext) return;
  activeCursorContext.menu.remove();
  activeCursorContext = null;
}

function openCursorContextMenu(clientX, clientY, actionDefs) {
  if (!Array.isArray(actionDefs) || actionDefs.length === 0) return;
  closeCardContextMenu(true);
  closeCursorContextMenu();
  closeAllCardMenus();
  closeAllTopicPickers();

  const menu = document.createElement('div');
  menu.className = 'card-context-menu';
  menu.setAttribute('role', 'menu');
  for (const def of actionDefs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card-menu-item';
    btn.setAttribute('role', 'menuitem');
    btn.append(createSvgIcon(def.icon), document.createTextNode(def.label));
    btn.addEventListener('click', () => {
      closeCursorContextMenu();
      def.handler();
    });
    menu.appendChild(btn);
  }
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const pad = 8;
  const left = Math.max(pad, Math.min(window.innerWidth - (rect.width || 210) - pad, clientX));
  const top = Math.max(pad, Math.min(window.innerHeight - (rect.height || 140) - pad, clientY));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  activeCursorContext = { menu };
  requestAnimationFrame(() => menu.classList.add('is-open'));
}

function buildCardActionDefs(item, card) {
  const saved = isBookmarked(item.id);
  const defs = [
    {
      id: 'bookmark',
      label: saved ? 'Убрать из закладок' : 'В закладки',
      icon: saved ? 'bookmark-filled' : 'bookmark',
      handler: () => {
        toggleBookmark(item);
        const nowSaved = isBookmarked(item.id);
        const bmBtn = card?.querySelector('.bookmark-btn');
        if (bmBtn) {
          bmBtn.classList.toggle('is-saved', nowSaved);
          bmBtn.setAttribute('aria-label', nowSaved ? 'Убрать из закладок' : 'Сохранить в закладки');
        }
        if (state.currentArticle && state.currentArticle.id === item.id) {
          updateReaderBookmarkButton(item);
        }
      },
    },
  ];
  if (item.link) {
    defs.push({
      id: 'external',
      label: 'Открыть оригинал',
      icon: 'external',
      handler: () => window.open(item.link, '_blank', 'noopener,noreferrer'),
    });
  }
  defs.push(
    {
      id: 'hide',
      label: 'Не интересно',
      icon: 'eye-off',
      handler: () => {
        markAsRead(item);
        retireReadCard(card, { forceRemove: true });
        showToast('Скрыто из ленты', {
          actionLabel: 'Вернуть',
          durationMs: 4200,
          onAction: () => {
            unmarkAsRead(item);
            renderFeed();
          },
        });
      },
    },
    { id: 'share', label: 'Поделиться', icon: 'share', handler: () => shareArticle(item) },
    { id: 'download', label: 'Скачать', icon: 'download', handler: () => downloadArticleOffline(item, card) }
  );
  return defs;
}

function closeCardContextMenu(immediate = false) {
  if (!activeCardContext) return;
  const { backdrop, clone, menu, origCard } = activeCardContext;
  activeCardContext = null;
  if (origCard) origCard.style.visibility = '';
  if (immediate || prefersReducedMotion()) {
    backdrop.remove();
    clone.remove();
    menu.remove();
    return;
  }
  backdrop.classList.remove('is-open');
  clone.classList.remove('is-open');
  menu.classList.remove('is-open');
  window.setTimeout(() => {
    backdrop.remove();
    clone.remove();
    menu.remove();
  }, 190);
}

function openCardContextMenu(card, item) {
  if (!card || !item) return;
  closeCardContextMenu(true);
  closeCursorContextMenu();
  closeAllCardMenus();
  const rect = card.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  haptic(12);
  const backdrop = document.createElement('div');
  backdrop.className = 'card-context-backdrop';

  const clone = card.cloneNode(true);
  clone.classList.remove('is-pressing', 'has-menu-open');
  clone.classList.add('card-context-clone');
  clone.style.left = `${Math.round(rect.left)}px`;
  clone.style.top = `${Math.round(rect.top)}px`;
  clone.style.width = `${Math.round(rect.width)}px`;
  clone.style.height = `${Math.round(rect.height)}px`;
  const cloneMore = clone.querySelector('.card-more-wrap');
  if (cloneMore) cloneMore.remove();

  const menu = document.createElement('div');
  menu.className = 'card-context-menu';
  menu.setAttribute('role', 'menu');
  for (const def of buildCardActionDefs(item, card)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card-menu-item';
    btn.setAttribute('role', 'menuitem');
    btn.append(createSvgIcon(def.icon), document.createTextNode(def.label));
    btn.addEventListener('click', () => {
      haptic(6);
      closeCardContextMenu(false);
      def.handler();
    });
    menu.appendChild(btn);
  }

  document.body.append(backdrop, clone, menu);

  const menuRect = menu.getBoundingClientRect();
  const menuW = Math.max(210, menuRect.width || 210);
  const menuH = menuRect.height || 136;
  const pad = 12;
  let menuLeft = rect.right - menuW;
  if (menuLeft < pad) menuLeft = Math.min(rect.left, window.innerWidth - menuW - pad);
  menuLeft = Math.max(pad, Math.min(window.innerWidth - menuW - pad, menuLeft));

  let shiftY = 0;
  let menuTop = rect.bottom + 8;
  const spaceBelow = window.innerHeight - rect.bottom - pad;
  const spaceAbove = rect.top - pad;
  if (spaceBelow < menuH + 8) {
    if (spaceAbove >= menuH + 8) {
      menuTop = rect.top - menuH - 8;
    } else {
      shiftY = Math.min(0, window.innerHeight - pad - menuH - 10 - rect.bottom);
      menuTop = rect.bottom + shiftY + 8;
    }
  }
  clone.style.setProperty('--ctx-shift-y', `${Math.round(shiftY)}px`);
  menu.style.left = `${Math.round(menuLeft)}px`;
  menu.style.top = `${Math.round(Math.max(pad, menuTop))}px`;

  card.style.visibility = 'hidden';
  activeCardContext = { backdrop, clone, menu, origCard: card };
  backdrop.addEventListener('click', () => closeCardContextMenu(false));
  const closeOnRmb = (e) => {
    e.preventDefault();
    closeCardContextMenu(false);
  };
  backdrop.addEventListener('contextmenu', closeOnRmb);
  clone.addEventListener('contextmenu', closeOnRmb);
  menu.addEventListener('contextmenu', (e) => e.preventDefault());

  requestAnimationFrame(() => {
    backdrop.classList.add('is-open');
    clone.classList.add('is-open');
    menu.classList.add('is-open');
  });
}

async function shareArticle(item) {
  const url = item.link || '';
  const title = item.title || 'Новость';
  if (window.LentaNative && typeof window.LentaNative.share === 'function') {
    window.LentaNative.share(title, url);
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  const shareText = url || title;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(shareText);
      showToast('Ссылка скопирована');
      return;
    }
  } catch { /* fallback below */ }
  const ta = document.createElement('textarea');
  ta.value = shareText;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
  showToast('Ссылка скопирована');
}

async function downloadArticleOffline(item, cardEl) {
  if (!item) return;
  showToast('Сохраняем статью…');
  if (item.sourceKind === 'rss' && item.link && !item._fullLoaded) {
    try {
      const res = await fetch(`/api/article?url=${encodeURIComponent(item.link)}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.paragraphs) && data.paragraphs.length > 0) {
          item.paragraphs = data.paragraphs;
          item._fullLoaded = true;
        }
        if (Array.isArray(data.images) && data.images.length > 0) {
          item.images = Array.from(new Set([...(item.images || []), ...data.images]));
        }
        if (data.authorAvatar && !item.authorAvatar) item.authorAvatar = data.authorAvatar;
      }
    } catch { /* save what we have */ }
  }

  const urlsToWarm = [item.image, ...(item.images || [])].filter(Boolean).slice(0, 8);
  for (const imgUrl of urlsToWarm) {
    const pre = new Image();
    pre.src = proxyImageUrl(imgUrl);
  }

  if (!isBookmarked(item.id)) {
    toggleBookmark(item);
    const bmBtn = cardEl?.querySelector('.bookmark-btn');
    if (bmBtn) {
      bmBtn.classList.add('is-saved');
      bmBtn.setAttribute('aria-label', 'Убрать из закладок');
    }
  }
  syncFullArticleToBookmark(item);

  if (!window.LentaNative) {
    const mdLines = [`# ${item.title || 'Статья'}`, ''];
    if (item.sourceName) mdLines.push(`Источник: ${item.sourceName}`);
    if (item.link) mdLines.push(`Ссылка: ${item.link}`);
    mdLines.push('');
    const bodyBlocks = Array.isArray(item.paragraphs) && item.paragraphs.length ? item.paragraphs : [item.summary || ''];
    for (const p of bodyBlocks) {
      if (p) mdLines.push(p, '');
    }
    const blob = new Blob([mdLines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = dlUrl;
    const slug = (item.title || 'article').toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 48) || 'article';
    a.download = `${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
  }

  showToast('Статья сохранена офлайн');
}

function createNewsCard(item, isLead) {
  const card = document.createElement('article');
  card.className = 'news-card';
  card.dataset.canonicalKey = canonicalArticleKey(item);
  if (isLead) card.classList.add('is-lead');
  if (isItemRead(item)) card.classList.add('is-read');

  if (item.image) {
    const media = document.createElement('div');
    media.className = 'card-media';
    const img = document.createElement('img');
    img.alt = item.title;
    img.decoding = 'async';
    if (!isLead) img.loading = 'lazy';
    attachSmartImage(img, item.image, media, { onAllFail: () => media.remove() });
    media.appendChild(img);
    card.appendChild(media);
  }

  const body = document.createElement('div');
  body.className = 'card-body';

  const metaTop = document.createElement('div');
  metaTop.className = 'card-meta-top';

  const sourceLabel = document.createElement('span');
  sourceLabel.className = 'source-label';
  const source = state.sources.find((entry) => entry.id === item.sourceId) || state.catalog.find((entry) => entry.id === item.sourceId) || { id: item.sourceId, kind: item.sourceKind };
  appendSourceIcon(sourceLabel, source, item.sourceAvatar || '');
  const sourceText = document.createElement('span');
  sourceText.textContent = item.sourceName;
  sourceLabel.appendChild(sourceText);

  metaTop.appendChild(sourceLabel);
  if (item.author && item.author !== item.sourceName) {
    const authorChip = document.createElement('span');
    authorChip.className = 'card-author-chip';
    if (item.authorAvatar) {
      authorChip.appendChild(createAvatarImg(item.authorAvatar));
    }
    const authorName = document.createElement('span');
    authorName.textContent = item.author;
    authorChip.appendChild(authorName);
    metaTop.appendChild(authorChip);
  }
  body.appendChild(metaTop);

  const titleEl = document.createElement('h2');
  titleEl.className = 'card-title';
  titleEl.textContent = item.title;
  body.appendChild(titleEl);

  if (item.summary) {
    const summaryEl = document.createElement('p');
    summaryEl.className = 'card-summary';
    summaryEl.textContent = item.summary;
    body.appendChild(summaryEl);
  }

  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const timeEl = document.createElement('span');
  timeEl.className = 'card-time';
  timeEl.textContent = formatRelativeTime(item.publishedAt);

  const actions = document.createElement('div');
  actions.className = 'card-footer-actions';

  const saved = isBookmarked(item.id);
  const bmBtn = document.createElement('button');
  bmBtn.type = 'button';
  bmBtn.className = `bookmark-btn${saved ? ' is-saved' : ''}`;
  bmBtn.setAttribute('aria-label', saved ? 'Убрать из закладок' : 'Сохранить в закладки');
  bmBtn.appendChild(createSvgIcon('bookmark'));
  bmBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleBookmark(item);
    const nowSaved = isBookmarked(item.id);
    bmBtn.classList.toggle('is-saved', nowSaved);
    bmBtn.setAttribute('aria-label', nowSaved ? 'Убрать из закладок' : 'Сохранить в закладки');
  });

  const moreWrap = document.createElement('div');
  moreWrap.className = 'card-more-wrap';

  const moreBtn = document.createElement('button');
  moreBtn.type = 'button';
  moreBtn.className = 'card-more-btn';
  moreBtn.setAttribute('aria-label', 'Действия со статьёй');
  moreBtn.setAttribute('aria-haspopup', 'menu');
  moreBtn.setAttribute('aria-expanded', 'false');
  moreBtn.appendChild(createSvgIcon('more'));

  const menu = document.createElement('div');
  menu.className = 'card-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  for (const def of buildCardActionDefs(item, card)) {
    const mi = document.createElement('button');
    mi.type = 'button';
    mi.className = 'card-menu-item';
    mi.setAttribute('role', 'menuitem');
    mi.append(createSvgIcon(def.icon), document.createTextNode(def.label));
    mi.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllCardMenus();
      haptic(6);
      def.handler();
    });
    menu.appendChild(mi);
  }

  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const wasHidden = menu.hidden;
    closeAllCardMenus();
    if (wasHidden) {
      menu.hidden = false;
      moreBtn.setAttribute('aria-expanded', 'true');
      card.classList.add('has-menu-open');
      haptic(5);
    }
  });

  moreWrap.append(moreBtn, menu);
  actions.append(bmBtn, moreWrap);
  footer.append(timeEl, actions);
  body.appendChild(footer);
  card.appendChild(body);

  let longPressTimer = 0;
  let pressStartX = 0;
  let pressStartY = 0;

  const cancelLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = 0;
    }
    card.classList.remove('is-pressing');
  };

  card.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.bookmark-btn, .card-more-wrap')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pressStartX = e.clientX;
    pressStartY = e.clientY;
    cancelLongPress();
    card.classList.add('is-pressing');
    longPressTimer = window.setTimeout(() => {
      longPressTimer = 0;
      card.classList.remove('is-pressing');
      card.dataset.suppressClickUntil = String(Date.now() + 650);
      openCardContextMenu(card, item);
    }, 420);
  });

  card.addEventListener('pointermove', (e) => {
    if (!longPressTimer) return;
    if (Math.hypot(e.clientX - pressStartX, e.clientY - pressStartY) > 8) {
      cancelLongPress();
    }
  });
  card.addEventListener('pointerup', cancelLongPress);
  card.addEventListener('pointercancel', cancelLongPress);
  card.addEventListener('pointerleave', cancelLongPress);

  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    cancelLongPress();
    openCardContextMenu(card, item);
  });

  card.addEventListener('click', (e) => {
    const suppressUntil = Number(card.dataset.suppressClickUntil || 0);
    if (suppressUntil > Date.now()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    openArticle(item, card);
  });
  return card;
}

const cardPool = new Map();

function getOrCreateNewsCard(item, isLead) {
  let card = cardPool.get(item.id);
  if (!card) {
    card = createNewsCard(item, isLead);
    cardPool.set(item.id, card);
    if (cardPool.size > 400) {
      const oldestKey = cardPool.keys().next().value;
      cardPool.delete(oldestKey);
    }
  } else {
    card.classList.toggle('is-lead', Boolean(isLead));
    card.classList.toggle('is-read', isItemRead(item));
    const bmBtn = card.querySelector('.bookmark-btn');
    if (bmBtn) {
      const saved = isBookmarked(item.id);
      bmBtn.classList.toggle('is-saved', saved);
      bmBtn.setAttribute('aria-label', saved ? 'Убрать из закладок' : 'Сохранить в закладки');
    }
  }
  return card;
}

let feedRenderToken = 0;
let lastFeedColumnCount = 1;

function getFeedColumnCount() {
  const w = window.innerWidth;
  if (w >= 1460) return 4;
  if (w >= 1140) return 3;
  if (w >= 900) return 2;
  return 1;
}

function estimateCardWeight(item) {
  const mediaH = item && item.image ? 210 : 0;
  const titleLen = item && item.title ? String(item.title).length : 0;
  const sumLen = item && item.summary ? String(item.summary).length : 0;
  return mediaH + Math.min(175, titleLen * 1.05 + sumLen * 0.42) + 92;
}

function renderFeed({ animate = false } = {}) {
  const token = ++feedRenderToken;
  const list = getFilteredItems();
  state.lastRenderedItems = list;
  if (list.length === 0) {
    els.feedList.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'state-box';
    empty.textContent =
      state.activeFilter === 'saved'
        ? 'Пока нет сохранённых новостей.'
        : 'Новостей по этому фильтру не найдено.';
    els.feedList.appendChild(empty);
    return;
  }

  const colCount = getFeedColumnCount();
  lastFeedColumnCount = colCount;

  if (colCount > 1) {
    const columns = [];
    const colHeights = new Array(colCount).fill(0);
    for (let c = 0; c < colCount; c++) {
      const col = document.createElement('div');
      col.className = 'feed-column';
      columns.push(col);
    }
    els.feedList.replaceChildren(...columns);

    const appendMasonryBatch = (startIdx, count) => {
      const end = Math.min(list.length, startIdx + count);
      const colFragments = columns.map(() => document.createDocumentFragment());
      for (let i = startIdx; i < end; i++) {
        const item = list[i];
        let minCol = 0;
        for (let c = 1; c < colCount; c++) {
          if (colHeights[c] < colHeights[minCol]) minCol = c;
        }
        colFragments[minCol].appendChild(getOrCreateNewsCard(item, false));
        colHeights[minCol] += estimateCardWeight(item);
      }
      columns.forEach((col, c) => {
        if (colFragments[c].hasChildNodes()) col.appendChild(colFragments[c]);
      });
      if (end < list.length) {
        requestAnimationFrame(() => {
          if (token === feedRenderToken) appendMasonryBatch(end, 36);
        });
      }
    };

    appendMasonryBatch(0, 24);
  } else {
    let leadUsed = false;
    const appendFlatBatch = (startIdx, count) => {
      const fragment = document.createDocumentFragment();
      const end = Math.min(list.length, startIdx + count);
      for (let i = startIdx; i < end; i++) {
        const item = list[i];
        const isLead = !leadUsed && Boolean(item.image);
        if (isLead) leadUsed = true;
        fragment.appendChild(getOrCreateNewsCard(item, isLead));
      }
      if (startIdx === 0) {
        els.feedList.replaceChildren(fragment);
      } else {
        els.feedList.appendChild(fragment);
      }
      if (end < list.length) {
        requestAnimationFrame(() => {
          if (token === feedRenderToken) appendFlatBatch(end, 36);
        });
      }
    };

    appendFlatBatch(0, 24);
  }

  if (animate && typeof els.feedList.animate === 'function' && !prefersReducedMotion()) {
    els.feedList.animate(
      [
        { opacity: 0.35, transform: 'translate3d(0, 8px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 200, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
    );
  }
}

function updateReaderBookmarkButton(item) {
  const saved = isBookmarked(item.id);
  els.btnReaderBookmark.setAttribute('aria-pressed', saved ? 'true' : 'false');
  els.btnReaderBookmark.setAttribute('aria-label', saved ? 'Убрать из закладок' : 'В закладки');
}

function appendInlineMarkdown(parent, text) {
  const tokenRe = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`|\*([^*\n]+)\*|(https?:\/\/[^\s<>"')]+)/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    if (match[1] && match[2]) {
      const a = document.createElement('a');
      a.href = match[2];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = match[1];
      parent.appendChild(a);
    } else if (match[3] || match[4]) {
      const strong = document.createElement('strong');
      strong.textContent = match[3] || match[4];
      parent.appendChild(strong);
    } else if (match[5]) {
      const code = document.createElement('code');
      code.textContent = match[5];
      parent.appendChild(code);
    } else if (match[6]) {
      const em = document.createElement('em');
      em.textContent = match[6];
      parent.appendChild(em);
    } else if (match[7]) {
      const a = document.createElement('a');
      a.href = match[7];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = match[7];
      parent.appendChild(a);
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function normalizeImageKey(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(url);
  }
}

function createReaderFigure(imgUrl, altText) {
  const fig = document.createElement('figure');
  fig.className = 'reader-figure';
  const img = document.createElement('img');
  img.dataset.rawUrl = imgUrl;
  img.alt = altText || '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.addEventListener('load', () => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0 && img.naturalWidth <= 96 && img.naturalHeight <= 96) {
      fig.remove();
      return;
    }
    if (img.naturalWidth > 0 && img.naturalWidth < 300) {
      img.classList.add('is-natural-small');
    }
  }, { once: true });
  attachSmartImage(img, imgUrl, null, { onAllFail: () => fig.remove() });
  fig.appendChild(img);
  if (altText && altText.length >= 4) {
    const cap = document.createElement('figcaption');
    cap.className = 'reader-figcaption';
    cap.textContent = altText;
    fig.appendChild(cap);
  }
  return fig;
}

function renderMarkdownBlocks(container, blocks, { skipLeadUrl = '', onPlacedImage = null } = {}) {
  container.replaceChildren();
  let currentList = null;
  let currentListTag = '';
  const leadKey = normalizeImageKey(skipLeadUrl);
  let skippedLeadOnce = false;

  const flushList = () => {
    if (currentList) {
      container.appendChild(currentList);
      currentList = null;
      currentListTag = '';
    }
  };

  for (const rawBlock of blocks) {
    const block = String(rawBlock || '').trim();
    if (!block) continue;

    if (block.startsWith('```') && block.endsWith('```') && block.length >= 6) {
      flushList();
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = block.replace(/^```[a-z0-9_-]*\n?/i, '').replace(/\n?```$/, '');
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    const imgMatch = block.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/);
    if (imgMatch) {
      flushList();
      const imgUrl = imgMatch[2];
      const imgKey = normalizeImageKey(imgUrl);
      if (onPlacedImage) onPlacedImage(imgUrl);
      if (!skippedLeadOnce && leadKey && imgKey === leadKey) {
        skippedLeadOnce = true;
        continue;
      }
      container.appendChild(createReaderFigure(imgUrl, imgMatch[1].trim()));
      continue;
    }

    const ulMatch = block.match(/^[-*]\s+([\s\S]+)$/);
    const olMatch = block.match(/^\d+\.\s+([\s\S]+)$/);
    if (ulMatch || olMatch) {
      const tag = olMatch ? 'ol' : 'ul';
      if (!currentList || currentListTag !== tag) {
        flushList();
        currentList = document.createElement(tag);
        currentListTag = tag;
      }
      const li = document.createElement('li');
      appendInlineMarkdown(li, (ulMatch ? ulMatch[1] : olMatch[1]).trim());
      currentList.appendChild(li);
      continue;
    }

    flushList();

    const h2Match = block.match(/^#{1,2}\s+([\s\S]+)$/);
    const h3Match = block.match(/^#{3,6}\s+([\s\S]+)$/);
    const quoteMatch = block.match(/^>\s+([\s\S]+)$/);

    if (h2Match) {
      const h3 = document.createElement('h3');
      appendInlineMarkdown(h3, h2Match[1].trim());
      container.appendChild(h3);
    } else if (h3Match) {
      const h4 = document.createElement('h4');
      appendInlineMarkdown(h4, h3Match[1].trim());
      container.appendChild(h4);
    } else if (quoteMatch) {
      const bq = document.createElement('blockquote');
      appendInlineMarkdown(bq, quoteMatch[1].trim());
      container.appendChild(bq);
    } else {
      const p = document.createElement('p');
      appendInlineMarkdown(p, block);
      container.appendChild(p);
    }
  }
  flushList();
}

function renderReaderMeta(item, fromHistory = false) {
  els.readerMeta.replaceChildren();

  const srcWrap = document.createElement('span');
  srcWrap.className = 'reader-meta-chip reader-source';
  const source = state.sources.find((entry) => entry.id === item.sourceId) || state.catalog.find((entry) => entry.id === item.sourceId) || { id: item.sourceId, kind: item.sourceKind };
  appendSourceIcon(srcWrap, source, item.sourceAvatar || '');
  const srcName = document.createElement('span');
  srcName.textContent = item.sourceName;
  srcWrap.appendChild(srcName);

  const timeSpan = document.createElement('span');
  timeSpan.textContent = fromHistory && item.viewedAt
    ? `Просмотрено: ${formatHistoryDateTime(item.viewedAt)}`
    : formatRelativeTime(item.publishedAt);
  els.readerMeta.append(srcWrap, timeSpan);

  if (item.author && item.author !== item.sourceName) {
    const authorWrap = document.createElement('span');
    authorWrap.className = 'reader-meta-chip';
    if (item.authorAvatar) {
      authorWrap.appendChild(createAvatarImg(item.authorAvatar));
    }
    const authorName = document.createElement('span');
    authorName.textContent = item.author;
    authorWrap.appendChild(authorName);
    els.readerMeta.appendChild(authorWrap);
  }
}

function renderReaderContent(item, extraArticle, leadAspectRatio = 0, { loadingFull = false, fullError = '' } = {}) {
  const images =
    extraArticle && extraArticle.images && extraArticle.images.length > 0
      ? Array.from(new Set([...(item.images || []), ...extraArticle.images]))
      : item.images || (item.image ? [item.image] : []);

  const paragraphs =
    extraArticle && extraArticle.paragraphs && extraArticle.paragraphs.length > 0
      ? extraArticle.paragraphs
      : item.paragraphs && item.paragraphs.length > 0
        ? item.paragraphs
        : item.summary
          ? [item.summary]
          : [];

  const leadUrl = images[0] || '';
  const existingLeadImg = els.readerGallery.querySelector('img');
  const preserveLead = Boolean(extraArticle && existingLeadImg && leadUrl && existingLeadImg.dataset.rawUrl === leadUrl);

  if (!preserveLead) {
    els.readerGallery.replaceChildren();
    if (leadUrl) {
      const img = document.createElement('img');
      img.dataset.rawUrl = leadUrl;
      img.alt = item.title;
      if (leadAspectRatio > 0) {
        img.style.aspectRatio = String(leadAspectRatio);
      } else {
        img.loading = 'lazy';
      }
      img.addEventListener('load', () => { img.style.aspectRatio = ''; }, { once: true });
      attachSmartImage(img, leadUrl, null, { onAllFail: () => img.remove() });
      els.readerGallery.appendChild(img);
    }
  } else {
    while (els.readerGallery.children.length > 1) {
      els.readerGallery.lastElementChild.remove();
    }
  }

  const placedImageKeys = new Set();
  if (leadUrl) placedImageKeys.add(normalizeImageKey(leadUrl));
  renderMarkdownBlocks(els.readerText, paragraphs, {
    skipLeadUrl: leadUrl,
    onPlacedImage: (u) => placedImageKeys.add(normalizeImageKey(u)),
  });

  if (els.readerAlbum) {
    els.readerAlbum.replaceChildren();
    const extraImages = images.slice(1).filter((u) => !placedImageKeys.has(normalizeImageKey(u)));
    if (extraImages.length > 0) {
      els.readerAlbum.classList.toggle('is-single', extraImages.length === 1);
      els.readerAlbum.hidden = false;
      for (const imgUrl of extraImages) {
        const img = document.createElement('img');
        img.dataset.rawUrl = imgUrl;
        img.alt = item.title;
        img.loading = 'lazy';
        img.decoding = 'async';
        attachSmartImage(img, imgUrl, null, { onAllFail: () => img.remove() });
        els.readerAlbum.appendChild(img);
      }
    } else {
      els.readerAlbum.hidden = true;
    }
  }

  els.readerFooter.replaceChildren();
  if (loadingFull) {
    const note = document.createElement('span');
    note.className = 'reader-loading-note';
    note.textContent = 'Загружается полный текст…';
    els.readerFooter.appendChild(note);
  } else if (fullError && item.link && item.sourceKind === 'rss' && !item._fullLoaded) {
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'action-secondary';
    retryBtn.textContent = 'Повторить загрузку текста';
    retryBtn.addEventListener('click', () => loadFullArticleIntoReader(item));
    els.readerFooter.appendChild(retryBtn);
  }

  if (item.link) {
    const extLink = document.createElement('a');
    extLink.href = item.link;
    extLink.target = '_blank';
    extLink.rel = 'noopener noreferrer';
    extLink.className = 'action-secondary';
    extLink.textContent = 'Открыть оригинал';
    els.readerFooter.appendChild(extLink);
  }
}

async function loadFullArticleIntoReader(item) {
  if (!item || !item.link || item.sourceKind !== 'rss' || item._fullLoaded) return;
  try {
    const res = await fetch(`/api/article?url=${encodeURIComponent(item.link)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить статью');
    if (!data.paragraphs || data.paragraphs.length === 0) {
      throw new Error('Сайт не отдал полный текст');
    }
    item._fullLoaded = true;
    item.paragraphs = data.paragraphs;
    if (data.authorAvatar && !item.authorAvatar) {
      item.authorAvatar = data.authorAvatar;
    }
    if (Array.isArray(data.images) && data.images.length > 0) {
      item.images = Array.from(new Set([...(item.images || []), ...data.images]));
    }
    recordHistory(item, data);
    syncFullArticleToBookmark(item);
    if (state.currentArticle && state.currentArticle.id === item.id && !els.readerSheet.hidden) {
      renderReaderMeta(item, state.currentFromHistory);
      renderReaderContent(item, data, 0, { loadingFull: false });
    }
  } catch (err) {
    if (state.currentArticle && state.currentArticle.id === item.id && !els.readerSheet.hidden) {
      renderReaderContent(item, null, 0, { loadingFull: false, fullError: err.message });
    }
  }
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function cancelActiveAnimations() {
  if (!Array.isArray(state.activeAnims)) return;
  for (const anim of state.activeAnims) {
    try { anim.cancel(); } catch { /* ignore */ }
  }
  state.activeAnims = [];
}

function animateCardToReader(cardEl) {
  cancelActiveAnimations();
  if (!cardEl || prefersReducedMotion() || typeof els.readerSheet.animate !== 'function') return null;

  const cardRect = cardEl.getBoundingClientRect();
  if (!cardRect.width || !cardRect.height) return null;

  const cardTitle = cardEl.querySelector('.card-title');
  const cardTitleRect = cardTitle ? cardTitle.getBoundingClientRect() : null;
  const cardTitleFont = cardTitle ? parseFloat(getComputedStyle(cardTitle).fontSize) : 0;

  const cardImg = cardEl.querySelector('.card-media img');
  const cardImgRect = cardImg && cardImg.clientWidth > 0 ? cardImg.getBoundingClientRect() : null;

  return () => {
    const anims = [];
    const easeOut = 'cubic-bezier(0.16, 1, 0.3, 1)';
    const duration = 340;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const top = Math.max(0, cardRect.top);
    const right = Math.max(0, vw - cardRect.right);
    const bottom = Math.max(0, vh - cardRect.bottom);
    const left = Math.max(0, cardRect.left);

    anims.push(
      els.readerSheet.animate(
        [
          { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round 16px)` },
          { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
        ],
        { duration: 320, easing: easeOut }
      )
    );

    if (cardTitleRect && cardTitleRect.width > 0) {
      const targetTitleRect = els.readerTitle.getBoundingClientRect();
      const targetFont = parseFloat(getComputedStyle(els.readerTitle).fontSize) || 24;
      const dx = cardTitleRect.left - targetTitleRect.left;
      const dy = cardTitleRect.top - targetTitleRect.top;
      const fontScale = cardTitleFont > 0 ? Math.max(0.55, Math.min(1, cardTitleFont / targetFont)) : 0.72;
      anims.push(
        els.readerTitle.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${fontScale})` },
            { transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          { duration, easing: easeOut }
        )
      );
    }

    const readerFirstImg = els.readerGallery.querySelector('img');
    if (cardImgRect && readerFirstImg) {
      const targetImgRect = readerFirstImg.getBoundingClientRect();
      if (targetImgRect.width > 0 && targetImgRect.height > 0) {
        const dx = cardImgRect.left - targetImgRect.left;
        const dy = cardImgRect.top - targetImgRect.top;
        const sx = cardImgRect.width / targetImgRect.width;
        const sy = cardImgRect.height / targetImgRect.height;
        anims.push(
          readerFirstImg.animate(
            [
              { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
              { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
            ],
            { duration, easing: easeOut }
          )
        );
      }
    }

    for (const el of [els.readerMeta, els.readerText, els.readerFooter]) {
      if (!el) continue;
      anims.push(
        el.animate(
          [
            { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 280, delay: 50, easing: easeOut, fill: 'backwards' }
        )
      );
    }

    state.activeAnims = anims;
  };
}

function animateReaderToCard(cardEl, onDone) {
  cancelActiveAnimations();
  const scrollTop = els.readerScroll ? els.readerScroll.scrollTop : 0;
  if (!cardEl || !cardEl.isConnected || prefersReducedMotion() || typeof els.readerSheet.animate !== 'function' || scrollTop > 120) {
    if (!prefersReducedMotion() && typeof els.readerSheet.animate === 'function') {
      const anim = els.readerSheet.animate(
        [
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          { opacity: 0, transform: 'translate3d(0, 28px, 0)' },
        ],
        { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
      );
      state.activeAnims = [anim];
      anim.onfinish = () => { anim.cancel(); onDone(); };
      return;
    }
    onDone();
    return;
  }

  const cardRect = cardEl.getBoundingClientRect();
  if (!cardRect.width || cardRect.bottom < 0 || cardRect.top > window.innerHeight) {
    onDone();
    return;
  }

  const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const duration = 270;
  const anims = [];

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const top = Math.max(0, cardRect.top);
  const right = Math.max(0, vw - cardRect.right);
  const bottom = Math.max(0, vh - cardRect.bottom);
  const left = Math.max(0, cardRect.left);

  const sheetAnim = els.readerSheet.animate(
    [
      { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 },
      { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round 16px)`, opacity: 0.92 },
    ],
    { duration, easing: ease, fill: 'forwards' }
  );
  anims.push(sheetAnim);

  const cardTitle = cardEl.querySelector('.card-title');
  if (cardTitle) {
    const fromTitle = els.readerTitle.getBoundingClientRect();
    const toTitle = cardTitle.getBoundingClientRect();
    const fromFont = parseFloat(getComputedStyle(els.readerTitle).fontSize) || 24;
    const toFont = parseFloat(getComputedStyle(cardTitle).fontSize) || 17;
    const dx = toTitle.left - fromTitle.left;
    const dy = toTitle.top - fromTitle.top;
    const scale = Math.max(0.55, Math.min(1, toFont / fromFont));
    anims.push(
      els.readerTitle.animate(
        [
          { transform: 'translate3d(0, 0, 0) scale(1)' },
          { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` },
        ],
        { duration, easing: ease, fill: 'forwards' }
      )
    );
  }

  const readerFirstImg = els.readerGallery.querySelector('img');
  const cardImg = cardEl.querySelector('.card-media img');
  if (readerFirstImg && cardImg && cardImg.clientWidth > 0) {
    const fromImg = readerFirstImg.getBoundingClientRect();
    const toImg = cardImg.getBoundingClientRect();
    if (fromImg.width > 0 && fromImg.height > 0) {
      const dx = toImg.left - fromImg.left;
      const dy = toImg.top - fromImg.top;
      const sx = toImg.width / fromImg.width;
      const sy = toImg.height / fromImg.height;
      anims.push(
        readerFirstImg.animate(
          [
            { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
            { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
          ],
          { duration, easing: ease, fill: 'forwards' }
        )
      );
    }
  }

  for (const el of [els.readerMeta, els.readerText, els.readerFooter]) {
    if (!el) continue;
    anims.push(
      el.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: 130, easing: 'ease-out', fill: 'forwards' }
      )
    );
  }

  state.activeAnims = anims;
  sheetAnim.onfinish = () => {
    cancelActiveAnimations();
    onDone();
  };
}

function animateSheetHorizontal(sheetEl, fromX, toX, duration, onDone) {
  if (prefersReducedMotion() || typeof sheetEl.animate !== 'function') {
    if (onDone) onDone();
    return;
  }
  const anim = sheetEl.animate(
    [
      { transform: `translate3d(${fromX}, 0, 0)` },
      { transform: `translate3d(${toX}, 0, 0)` },
    ],
    { duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }
  );
  state.activeAnims = [...(state.activeAnims || []), anim];
  anim.onfinish = () => {
    try { anim.cancel(); } catch { /* ignore */ }
    if (onDone) onDone();
  };
}

function animatePanelEnter(el, { y = 10, duration = 220 } = {}) {
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return;
  for (const prev of el.getAnimations ? el.getAnimations() : []) {
    try { prev.cancel(); } catch { /* ignore */ }
  }
  el.animate(
    [
      { opacity: 0, transform: `translate3d(0, ${y}px, 0)` },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ],
    { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  );
}

function animateDesktopSheet(sheetEl, opening, duration, onDone) {
  if (!sheetEl || prefersReducedMotion() || typeof sheetEl.animate !== 'function') {
    if (onDone) onDone();
    return;
  }
  const from = opening
    ? { opacity: 0, transform: 'translate3d(0, 14px, 0)' }
    : { opacity: 1, transform: 'translate3d(0, 0, 0)' };
  const to = opening
    ? { opacity: 1, transform: 'translate3d(0, 0, 0)' }
    : { opacity: 0, transform: 'translate3d(0, 14px, 0)' };
  const anim = sheetEl.animate([from, to], {
    duration,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    fill: 'forwards',
  });
  state.activeAnims = [...(state.activeAnims || []), anim];
  anim.onfinish = () => {
    try { anim.cancel(); } catch { /* ignore */ }
    if (onDone) onDone();
  };
}

function isSearchOpen() {
  const topbar = document.querySelector('.topbar');
  return Boolean(topbar && topbar.classList.contains('is-search-open'));
}

function setSearchOpen(open, { clear = false, focus = false } = {}) {
  const topbar = document.querySelector('.topbar');
  if (!topbar || !els.searchBar || !els.searchInput) return;
  const wasOpen = topbar.classList.contains('is-search-open');
  const nextOpen = Boolean(open);
  topbar.classList.toggle('is-search-open', nextOpen);
  els.searchBar.setAttribute('aria-hidden', nextOpen ? 'false' : 'true');
  els.searchInput.tabIndex = nextOpen ? 0 : -1;
  if (els.btnSearchClear) els.btnSearchClear.tabIndex = nextOpen ? 0 : -1;
  els.btnSearchToggle?.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');

  if (nextOpen) {
    topbar.classList.remove('is-scrolled', 'is-hidden-scroll');
    if (focus) {
      requestAnimationFrame(() => {
        if (isSearchOpen()) els.searchInput.focus();
      });
    }
    return;
  }

  if (wasOpen && document.activeElement === els.searchInput) {
    els.searchInput.blur();
  }
  const hadQuery = Boolean(state.searchQuery);
  if (clear) {
    state.searchQuery = '';
    els.searchInput.value = '';
    if (hadQuery) renderFeed({ animate: true });
  }
  topbar.classList.toggle('is-scrolled', window.scrollY > 14 && state.activeTab !== 'profile');
}

function updateReaderNavButtons() {
  if (!els.btnReaderPrev || !els.btnReaderNext) return;
  const item = state.currentArticle;
  const list = state.currentFromHistory ? [] : (state.lastRenderedItems || []);
  const idx = item ? list.findIndex((entry) => entry && entry.id === item.id) : -1;
  const visible = idx >= 0 && list.length > 1;
  els.btnReaderPrev.hidden = !visible;
  els.btnReaderNext.hidden = !visible;
  if (visible) {
    els.btnReaderPrev.disabled = idx <= 0;
    els.btnReaderNext.disabled = idx >= list.length - 1;
  }
}

function openReaderByOffset(delta, { animate = true } = {}) {
  if (els.readerSheet.hidden || !state.currentArticle || state.currentFromHistory) return;
  const list = state.lastRenderedItems || [];
  const idx = list.findIndex((entry) => entry && entry.id === state.currentArticle.id);
  if (idx < 0) return;
  const next = list[idx + delta];
  if (!next) return;
  const prevOrigin = state.originCard;
  if (prevOrigin && state.preferences.hideRead !== false && state.activeFilter !== 'saved') {
    removeCardWithoutRerender(prevOrigin);
  }
  state.currentArticle = next;
  const nextKey = canonicalArticleKey(next) || next.id;
  const nextCard = nextKey
    ? Array.from(els.feedList.querySelectorAll('.news-card')).find((el) => el.dataset?.canonicalKey === nextKey)
    : null;
  state.originCard = nextCard || null;
  markAsRead(next);
  recordHistory(next);
  if (nextCard) nextCard.classList.add('is-read');
  renderReaderMeta(next, false);
  const shouldAutoLoadFull = Boolean(next.sourceKind === 'rss' && next.link && !next._fullLoaded);
  els.readerTitle.textContent = next.title;
  els.btnReaderExternal.href = next.link || '#';
  els.btnReaderExternal.hidden = !next.link;
  updateReaderBookmarkButton(next);
  updateReaderNavButtons();
  renderReaderContent(next, null, 0, { loadingFull: shouldAutoLoadFull });
  if (els.readerScroll) els.readerScroll.scrollTop = 0;
  if (els.readerBody) {
    els.readerBody.style.transform = '';
    els.readerBody.style.opacity = '';
    if (animate && !prefersReducedMotion() && typeof els.readerBody.animate === 'function') {
      const fromX = delta > 0 ? '28px' : '-28px';
      els.readerBody.animate(
        [
          { opacity: 0, transform: `translate3d(${fromX}, 0, 0)` },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: 200, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
    }
  }
  if (shouldAutoLoadFull) loadFullArticleIntoReader(next);
}

function attachReaderArticleSwipe() {
  const scrollEl = els.readerScroll;
  const bodyEl = els.readerBody;
  if (!scrollEl || !bodyEl) return;
  let startX = 0;
  let startY = 0;
  let mode = '';
  let dx = 0;
  let busy = false;

  const canNavigate = (delta) => {
    if (!state.currentArticle || state.currentFromHistory) return false;
    const list = state.lastRenderedItems || [];
    const idx = list.findIndex((entry) => entry && entry.id === state.currentArticle.id);
    return idx >= 0 && Boolean(list[idx + delta]);
  };

  const resetBody = (animateBack = false) => {
    const prevTransform = bodyEl.style.transform;
    const prevOpacity = bodyEl.style.opacity;
    bodyEl.style.transform = '';
    bodyEl.style.opacity = '';
    if (animateBack && prevTransform && !prefersReducedMotion() && typeof bodyEl.animate === 'function') {
      bodyEl.animate(
        [
          { transform: prevTransform, opacity: Number(prevOpacity) || 1 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        ],
        { duration: 190, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
    }
  };

  scrollEl.addEventListener('touchstart', (e) => {
    if (busy || els.readerSheet.hidden || state.isClosingSheet || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (t.clientX <= 44) return;
    const pre = e.target instanceof Element ? e.target.closest('.reader-text pre') : null;
    if (pre && pre.scrollWidth > pre.clientWidth + 2) return;
    if (window.getSelection?.()?.toString().trim()) return;
    startX = t.clientX;
    startY = t.clientY;
    dx = 0;
    mode = 'pending';
  }, { passive: true });

  scrollEl.addEventListener('touchmove', (e) => {
    if (!mode || e.touches.length !== 1) return;
    const t = e.touches[0];
    const rawDx = t.clientX - startX;
    const rawDy = t.clientY - startY;
    if (mode === 'pending') {
      if (Math.abs(rawDx) < 10 && Math.abs(rawDy) < 10) return;
      if (Math.abs(rawDy) > Math.abs(rawDx) * 1.15) {
        mode = '';
        return;
      }
      if (window.getSelection?.()?.toString().trim()) {
        mode = '';
        return;
      }
      mode = 'swipe';
    }
    if (mode !== 'swipe') return;
    const delta = rawDx < 0 ? 1 : -1;
    const allowed = canNavigate(delta);
    dx = allowed
      ? Math.max(-220, Math.min(220, rawDx))
      : Math.max(-36, Math.min(36, rawDx * 0.22));
    bodyEl.style.transform = `translate3d(${dx}px, 0, 0)`;
    if (allowed) {
      const progress = Math.min(1, Math.abs(dx) / Math.max(200, scrollEl.clientWidth * 0.75));
      bodyEl.style.opacity = String(Math.max(0.45, 1 - progress * 0.45));
    }
  }, { passive: true });

  const finishSwipe = () => {
    if (mode !== 'swipe') {
      mode = '';
      dx = 0;
      return;
    }
    mode = '';
    const finalDx = dx;
    dx = 0;
    const delta = finalDx < 0 ? 1 : -1;
    const threshold = Math.min(84, (scrollEl.clientWidth || window.innerWidth) * 0.22);
    if (Math.abs(finalDx) >= threshold && canNavigate(delta)) {
      haptic(8);
      if (prefersReducedMotion() || typeof bodyEl.animate !== 'function') {
        resetBody(false);
        openReaderByOffset(delta, { animate: false });
        return;
      }
      busy = true;
      const fromTransform = bodyEl.style.transform || `translate3d(${finalDx}px, 0, 0)`;
      const fromOpacity = Number(bodyEl.style.opacity) || 0.8;
      const exitX = delta > 0 ? '-28%' : '28%';
      const anim = bodyEl.animate(
        [
          { transform: fromTransform, opacity: fromOpacity },
          { transform: `translate3d(${exitX}, 0, 0)`, opacity: 0 },
        ],
        { duration: 110, easing: 'ease-out', fill: 'forwards' }
      );
      const complete = () => {
        try { anim.cancel(); } catch { /* ignore */ }
        busy = false;
        resetBody(false);
        openReaderByOffset(delta, { animate: true });
      };
      anim.onfinish = complete;
      anim.oncancel = () => { busy = false; resetBody(false); };
    } else {
      resetBody(true);
    }
  };

  scrollEl.addEventListener('touchend', finishSwipe, { passive: true });
  scrollEl.addEventListener('touchcancel', finishSwipe, { passive: true });
}

function openArticle(item, cardEl, { fromHistory = false } = {}) {
  const wasSourcesOpen = !els.sourcesSheet.hidden;
  if (!wasSourcesOpen && els.readerSheet.hidden) {
    state.savedScrollY = window.scrollY;
  }

  let cardRatio = 0;
  if (cardEl) {
    cardEl.classList.remove('is-pressing');
    const cardImg = cardEl.querySelector('.card-media img');
    if (cardImg && cardImg.naturalWidth > 0 && cardImg.naturalHeight > 0) {
      cardRatio = cardImg.naturalWidth / cardImg.naturalHeight;
    } else if (cardImg && cardImg.clientWidth > 0 && cardImg.clientHeight > 0) {
      cardRatio = cardImg.clientWidth / cardImg.clientHeight;
    }
  }
  const playTransition = !fromHistory && cardEl ? animateCardToReader(cardEl) : null;

  state.currentArticle = item;
  state.currentFromHistory = Boolean(fromHistory);
  state.openedFromSources = wasSourcesOpen;
  state.originCard = !fromHistory && cardEl ? cardEl : null;
  markAsRead(item);
  recordHistory(item);
  if (!els.sourcesSheet.hidden) renderHistoryList();
  if (cardEl) cardEl.classList.add('is-read');

  renderReaderMeta(item, fromHistory);

  const shouldAutoLoadFull = Boolean(item.sourceKind === 'rss' && item.link && !item._fullLoaded);
  els.readerTitle.textContent = item.title;
  els.btnReaderExternal.href = item.link || '#';
  els.btnReaderExternal.hidden = !item.link;
  updateReaderBookmarkButton(item);
  updateReaderNavButtons();
  renderReaderContent(item, null, cardRatio, { loadingFull: shouldAutoLoadFull });

  els.readerSheet.style.transform = '';
  els.readerSheet.hidden = false;
  if (els.readerScroll) els.readerScroll.scrollTop = 0;
  document.documentElement.classList.add('is-sheet-open');
  document.body.style.overflow = 'hidden';

  if (playTransition) {
    playTransition();
  } else if (fromHistory || !cardEl) {
    animateSheetHorizontal(els.readerSheet, '100%', '0px', 260);
  }

  if (shouldAutoLoadFull) {
    loadFullArticleIntoReader(item);
  }

  if (history.state?.sheet !== 'reader') {
    history.pushState({ sheet: 'reader' }, '');
  }
}

function removeCardWithoutRerender(cardEl) {
  if (state.activeFilter === 'saved') return;
  if (cardEl && cardEl.isConnected) {
    const key = cardEl.dataset.canonicalKey;
    cardEl.remove();
    if (key) {
      for (const dup of Array.from(els.feedList.querySelectorAll('.news-card'))) {
        if (dup.dataset && dup.dataset.canonicalKey === key) dup.remove();
      }
    }
  }
  if (!els.feedList.querySelector('.news-card')) {
    renderFeed();
  }
}

function retireReadCard(cardEl, { forceRemove = false } = {}) {
  if (state.activeFilter === 'saved') return;
  if (!forceRemove && state.preferences.hideRead === false) return;
  if (
    !cardEl ||
    !cardEl.isConnected ||
    prefersReducedMotion() ||
    typeof cardEl.animate !== 'function'
  ) {
    removeCardWithoutRerender(cardEl);
    return;
  }

  const cardRect = cardEl.getBoundingClientRect();
  if (cardRect.bottom < 0 || cardRect.top > window.innerHeight) {
    removeCardWithoutRerender(cardEl);
    return;
  }

  const parentContainer = cardEl.parentElement || els.feedList;
  const allCards = Array.from(parentContainer.children);
  const idx = allCards.indexOf(cardEl);
  if (idx === -1) {
    removeCardWithoutRerender(cardEl);
    return;
  }

  const following = allCards.slice(idx + 1, idx + 15);
  const oldRects = following.map((el) => el.getBoundingClientRect());

  const flyAnim = cardEl.animate(
    [
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      { opacity: 0, transform: 'translate3d(0, -32px, 0) scale(0.95)' },
    ],
    { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
  );

  flyAnim.onfinish = () => {
    try { flyAnim.cancel(); } catch { /* ignore */ }
    removeCardWithoutRerender(cardEl);
    following.forEach((el, i) => {
      const oldRect = oldRects[i];
      if (!el.isConnected || !oldRect || typeof el.animate !== 'function') return;
      const newRect = el.getBoundingClientRect();
      const dx = oldRect.left - newRect.left;
      const dy = oldRect.top - newRect.top;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      el.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    });
  };
}

function closeSheets({ fromPopState = false, immediate = false } = {}) {
  if (state.isClosingSheet) return;
  const readerWasOpen = !els.readerSheet.hidden;
  const sourcesWasOpen = !els.sourcesSheet.hidden;
  if (!readerWasOpen && !sourcesWasOpen) return;

  if (!readerWasOpen && sourcesWasOpen && state.settingsSubscreen && window.innerWidth < 900) {
    if (!fromPopState && history.state && history.state.sub) {
      state.ignoreNextPopstate = true;
      history.back();
    }
    showSettingsScreen(null, { animate: !immediate, direction: -1 });
    return;
  }

  if (!fromPopState && history.state && history.state.sheet) {
    state.ignoreNextPopstate = true;
    history.back();
  }

  if (readerWasOpen && state.openedFromSources && sourcesWasOpen) {
    const finishSub = () => {
      state.isClosingSheet = false;
      els.readerSheet.hidden = true;
      els.readerSheet.style.transform = '';
      state.currentArticle = null;
      state.openedFromSources = false;
      state.originCard = null;
    };
    if (immediate) {
      cancelActiveAnimations();
      finishSub();
    } else {
      state.isClosingSheet = true;
      animateSheetHorizontal(els.readerSheet, '0px', '100%', 220, finishSub);
    }
    return;
  }

  const restoreFeedScroll = () => {
    const topbarEl = document.querySelector('.topbar');
    const targetY = state.savedScrollY || 0;
    if (topbarEl) {
      topbarEl.style.transition = 'none';
      topbarEl.classList.toggle('is-scrolled', targetY > 14 && !isSearchOpen() && state.activeTab !== 'profile');
    }
    document.documentElement.classList.remove('is-sheet-open');
    document.body.style.overflow = '';
    if (Math.abs(window.scrollY - targetY) > 1) {
      window.scrollTo(0, targetY);
    }
    if (topbarEl) {
      topbarEl.getBoundingClientRect();
      topbarEl.style.transition = '';
    }
  };

  const originCard = state.originCard;
  const closedArticle = state.currentArticle;
  const finishAll = () => {
    state.isClosingSheet = false;
    els.readerSheet.hidden = true;
    els.sourcesSheet.hidden = true;
    els.readerSheet.style.transform = '';
    els.sourcesSheet.style.transform = '';
    if (els.readerBody) {
      els.readerBody.style.transform = '';
      els.readerBody.style.opacity = '';
    }
    state.currentArticle = null;
    state.openedFromSources = false;
    state.originCard = null;
    state.settingsSubscreen = null;
    restoreFeedScroll();

    if (readerWasOpen) {
      retireReadCard(originCard);
      if (closedArticle && state.preferences.hideRead !== false && state.activeFilter !== 'saved' && originCard) {
        showToast('Прочитано и скрыто', {
          actionLabel: 'Вернуть',
          durationMs: 4200,
          onAction: () => {
            unmarkAsRead(closedArticle);
            renderFeed();
          },
        });
      }
    }
    if (sourcesWasOpen && state.sourcesDirty) {
      state.sourcesDirty = false;
      fetchFeed(true);
    }
    if (state.activeTab === 'profile') {
      renderProfileView();
    }
    if (state.pendingAutoOtaReload) {
      state.pendingAutoOtaReload = false;
      applyWebOtaReload(state.pendingOtaWebVersion);
    }
  };

  if (immediate) {
    cancelActiveAnimations();
    finishAll();
    return;
  }

  restoreFeedScroll();
  state.isClosingSheet = true;
  if (readerWasOpen) {
    animateReaderToCard(originCard, finishAll);
  } else if (isDesktopSettings()) {
    animateDesktopSheet(els.sourcesSheet, false, 190, finishAll);
  } else {
    animateSheetHorizontal(els.sourcesSheet, '0px', '100%', 230, finishAll);
  }
}

function renderSourcesList() {
  if (!els.sourcesList) return;
  els.sourcesList.replaceChildren();
  if (state.sources.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'state-box';
    empty.textContent = 'Нет подключённых источников.';
    els.sourcesList.appendChild(empty);
    return;
  }

  for (const src of state.sources) {
    const row = document.createElement('div');
    row.className = 'source-item';

    const info = document.createElement('div');
    info.className = 'source-item-info';

    const name = document.createElement('div');
    name.className = 'source-item-name';
    name.textContent = src.name || src.handle || src.url;

    const url = document.createElement('div');
    url.className = 'source-item-url';
    url.textContent = src.kind === 'telegram' ? `@${src.handle}` : src.url;

    info.append(name, url);

    const controls = document.createElement('div');
    controls.className = 'source-item-controls';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    const enabled = src.enabled !== false;
    toggleBtn.className = `toggle-btn${enabled ? ' is-on' : ''}`;
    toggleBtn.textContent = enabled ? 'Вкл' : 'Выкл';
    toggleBtn.addEventListener('click', () => toggleSource(src.id, !enabled));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'delete-btn';
    delBtn.setAttribute('aria-label', `Удалить ${name.textContent}`);
    delBtn.appendChild(createSvgIcon('trash'));
    delBtn.addEventListener('click', () => deleteSource(src.id));

    controls.append(toggleBtn, delBtn);
    row.append(info, controls);
    els.sourcesList.appendChild(row);
  }
}

function openSourcesSheet() {
  els.sourceFeedback.hidden = true;
  renderSourcesList();
  els.sourcesSheet.hidden = false;
  if (els.sourcesScroll) els.sourcesScroll.scrollTop = 0;
  document.body.style.overflow = 'hidden';

  if (history.state?.sheet !== 'sources') {
    history.pushState({ sheet: 'sources' }, '');
  }
}

function showSourceFeedback(message, isError) {
  els.sourceFeedback.textContent = message;
  els.sourceFeedback.className = `form-feedback ${isError ? 'is-error' : 'is-ok'}`;
  els.sourceFeedback.hidden = false;
}

function updateFeedPrefsUi() {
  const hideRead = state.preferences?.hideRead !== false;
  if (els.btnHideRead) {
    els.btnHideRead.classList.toggle('is-on', hideRead);
    els.btnHideRead.setAttribute('aria-checked', hideRead ? 'true' : 'false');
  }
  if (els.btnSidebarHideRead) {
    els.btnSidebarHideRead.setAttribute('aria-pressed', hideRead ? 'true' : 'false');
    els.btnSidebarHideRead.title = hideRead ? 'Скрывает прочитанное' : 'Показывает прочитанное';
    els.btnSidebarHideRead.replaceChildren(createSvgIcon(hideRead ? 'eye-off' : 'eye'));
  }
  if (els.stopWordsInput && document.activeElement !== els.stopWordsInput) {
    els.stopWordsInput.value = (state.preferences?.stopWords || []).join(', ');
  }
}

function showBackupFeedback(message, isError = false) {
  if (!els.backupFeedback) return;
  els.backupFeedback.textContent = message;
  els.backupFeedback.className = `form-feedback ${isError ? 'is-error' : 'is-ok'}`;
  els.backupFeedback.hidden = false;
}

async function importOpmlFeeds(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const outlines = Array.from(doc.querySelectorAll('outline[xmlUrl], outline[xmlurl]'));
  if (outlines.length === 0) throw new Error('В OPML-файле не найдены RSS-ссылки');
  let added = 0;
  let failed = 0;
  showBackupFeedback(`Импорт ${outlines.length} каналов…`);
  for (const node of outlines.slice(0, 60)) {
    const url = (node.getAttribute('xmlUrl') || node.getAttribute('xmlurl') || '').trim();
    const name = (node.getAttribute('title') || node.getAttribute('text') || '').trim();
    if (!url) continue;
    try {
      const res = await fetch('/api/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: url, name, topic: 'custom' }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.sources)) state.sources = data.sources;
        added++;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
  }
  saveJsonStorage(STORAGE_SOURCES_CACHE, state.sources);
  renderSourcesList();
  renderTopicSelect();
  renderSidebar();
  state.sourcesDirty = true;
  showBackupFeedback(`OPML: добавлено ${added}${failed ? `, пропущено ${failed}` : ''}.`);
}

async function importJsonBackup(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error('Некорректный JSON-файл');
  }
  if (!data || typeof data !== 'object') throw new Error('Пустой файл резервной копии');
  if (data.preferences) {
    state.preferences = normalizePreferences(data.preferences);
    savePreferences();
    updateFeedPrefsUi();
    renderPriorityList();
  }
  if (data.profile && typeof data.profile === 'object') {
    state.profile = data.profile;
    saveJsonStorage(STORAGE_PROFILE, state.profile);
  }
  if (Array.isArray(data.bookmarks)) {
    state.bookmarks = data.bookmarks;
    saveJsonStorage(STORAGE_BOOKMARKS, state.bookmarks);
  }
  if (Array.isArray(data.history)) {
    state.history = data.history;
    saveJsonStorage(STORAGE_HISTORY, state.history);
    renderHistoryList();
  }
  if (Array.isArray(data.readIds)) {
    state.readIds = new Set(data.readIds.slice(-1200));
    saveJsonStorage(STORAGE_READ, Array.from(state.readIds));
  }
  if (Array.isArray(data.sources)) {
    for (const src of data.sources) {
      if (!src || !src.id) continue;
      const exists = state.sources.some((s) => s.id === src.id || (src.url && s.url === src.url));
      if (exists) {
        await fetch(`/api/sources/${encodeURIComponent(src.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: src.enabled !== false, topic: src.topic, name: src.name }),
        }).catch(() => {});
      } else if (src.url) {
        await fetch('/api/sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input: src.url, name: src.name || '', topic: src.topic || 'custom' }),
        }).catch(() => {});
      }
    }
    const freshRes = await fetch('/api/sources').catch(() => null);
    if (freshRes && freshRes.ok) {
      const freshJson = await freshRes.json();
      if (Array.isArray(freshJson.sources)) {
        state.sources = freshJson.sources;
        saveJsonStorage(STORAGE_SOURCES_CACHE, state.sources);
      }
    }
  }
  renderSourcesList();
  renderTopicSelect();
  renderSidebar();
  if (state.activeTab === 'profile') renderProfileView();
  state.sourcesDirty = true;
  renderFeed();
  showBackupFeedback('Резервная копия восстановлена.');
}

async function fetchFeed(forceRefresh = false) {
  if (state.loading) return;
  state.loading = true;
  els.btnRefresh?.classList.add('is-spinning');
  if (state.items.length === 0) renderSkeletons();

  try {
    const res = await fetch(`/api/feed${forceRefresh ? '?refresh=1' : ''}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить ленту');

    state.items = Array.isArray(data.items) ? data.items : [];
    state.sources = Array.isArray(data.sources) ? data.sources : [];
    state.errors = Array.isArray(data.errors) ? data.errors : [];
    state.updatedAt = data.updatedAt || Date.now();

    updateFeedTimestamp(state.updatedAt);
    persistFeedCache();

    renderErrors();
    renderFeed();
    renderSourcesList();
  } catch (err) {
    els.feedList.replaceChildren();
    const box = document.createElement('div');
    box.className = 'state-box';
    box.textContent = `Ошибка загрузки: ${err.message}`;
    els.feedList.appendChild(box);
  } finally {
    state.loading = false;
    els.btnRefresh.classList.remove('is-spinning'); if (state.refreshPending) { state.refreshPending = false; fetchFeed(true); }
  }
}

async function addSource(event) {
  event.preventDefault();
  const input = els.sourceInput.value.trim();
  const name = els.sourceNameInput.value.trim();
  if (!input) return;

  els.btnAddSource.disabled = true;
  els.btnAddSource.textContent = 'Проверка…';
  els.sourceFeedback.hidden = true;

  try {
    const res = await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, name }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Не удалось добавить источник');

    state.sources = data.sources;
    els.sourceInput.value = '';
    els.sourceNameInput.value = '';
    renderSourcesList();
    showSourceFeedback(`Добавлено. Найдено публикаций: ${data.previewCount}`, false);
    await fetchFeed(true);
  } catch (err) {
    showSourceFeedback(err.message, true);
  } finally {
    els.btnAddSource.disabled = false;
    els.btnAddSource.textContent = 'Добавить источник';
  }
}

async function toggleSource(id, enabled) {
  haptic(8);
  const target = state.sources.find((s) => s.id === id);
  if (target) {
    target.enabled = enabled;
    state.sourcesDirty = true;
    saveJsonStorage(STORAGE_SOURCES_CACHE, state.sources);
    renderSourcesList();
    renderSidebar();
    if (els.sourcesSheet.hidden) renderFeed();
  }

  try {
    const res = await fetch(`/api/sources/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) return;
    const data = await res.json();
    state.sources = data.sources;
    saveJsonStorage(STORAGE_SOURCES_CACHE, state.sources);
    if (els.sourcesSheet.hidden) {
      state.sourcesDirty = false;
      if (enabled) fetchFeed(true);
    }
  } catch {
    // Оставляем локальное состояние при сбое сети
  }
}

async function updateSourceMeta(id, patch) {
  haptic(6);
  const target = state.sources.find((s) => s.id === id);
  if (target) {
    if (typeof patch.topic === 'string') target.topic = patch.topic;
    if (typeof patch.name === 'string' && patch.name.trim()) target.name = patch.name.trim();
    state.sourcesDirty = true;
    saveJsonStorage(STORAGE_SOURCES_CACHE, state.sources);
    renderSourcesList();
    renderSidebar();
    if (els.sourcesSheet.hidden) renderFeed();
  }
  try {
    const res = await fetch(`/api/sources/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return;
    const data = await res.json();
    state.sources = data.sources;
    saveJsonStorage(STORAGE_SOURCES_CACHE, state.sources);
    renderSourcesList();
    renderSidebar();
  } catch { /* keep local state */ }
}

async function deleteSource(id) {
  const res = await fetch(`/api/sources/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) return;
  const data = await res.json();
  state.sources = data.sources;
  if (state.activeFilter === id) state.activeFilter = 'all';
  renderSourcesList();
  await fetchFeed(true);
}

function bindEvents() {
  els.btnTheme?.addEventListener('click', toggleTheme);
  els.btnRefresh?.addEventListener('click', () => fetchFeed(true));
  els.btnSources?.addEventListener('click', openSourcesSheet);
  els.btnSourcesClose?.addEventListener('click', () => closeSheets());
  els.btnReaderClose?.addEventListener('click', () => closeSheets());
  els.btnReaderPrev?.addEventListener('click', () => openReaderByOffset(-1));
  els.btnReaderNext?.addEventListener('click', () => openReaderByOffset(1));

  document.addEventListener('dragstart', (e) => {
    if (e.target && e.target.tagName === 'IMG') e.preventDefault();
  });

  document.addEventListener('pointerdown', (e) => {
    if (activeCursorContext && !activeCursorContext.menu.contains(e.target)) {
      closeCursorContextMenu();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.card-more-wrap')) closeAllCardMenus();
    if (!e.target.closest('.topic-picker')) closeAllTopicPickers();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (activeCursorContext) {
        closeCursorContextMenu();
        return;
      }
      if (activeCardContext) {
        closeCardContextMenu(false);
        return;
      }
      if (document.querySelector('.topic-picker.is-open')) {
        closeAllTopicPickers();
        return;
      }
      const hadMenu = Boolean(document.querySelector('.card-menu:not([hidden])'));
      if (hadMenu) {
        closeAllCardMenus();
        return;
      }
      if (!els.readerSheet.hidden || !els.sourcesSheet.hidden) {
        closeSheets();
        return;
      }
      if (isSearchOpen()) {
        setSearchOpen(false, { clear: true });
      }
      return;
    }

    const activeTag = document.activeElement?.tagName;
    const inInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || document.activeElement?.isContentEditable;
    if (inInput || e.ctrlKey || e.metaKey || e.altKey) return;

    if (!els.readerSheet.hidden) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); openReaderByOffset(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); openReaderByOffset(1); }
      return;
    }

    if (els.sourcesSheet.hidden && e.key === '/') {
      e.preventDefault();
      if (state.activeTab === 'profile' && typeof state.setMainTab === 'function') {
        state.setMainTab(state.lastFeedTab || 'priority');
      }
      setSearchOpen(true, { focus: true });
    } else if (els.sourcesSheet.hidden && state.activeTab !== 'profile' && (e.key === 'r' || e.key === 'к')) {
      e.preventDefault();
      fetchFeed(true);
    }
  });

  els.btnFontDec?.addEventListener('click', () => applyReaderFontSize(state.fontSize - 1));
  els.btnFontInc?.addEventListener('click', () => applyReaderFontSize(state.fontSize + 1));

  els.btnReaderBookmark?.addEventListener('click', () => {
    if (!state.currentArticle) return;
    toggleBookmark(state.currentArticle);
    updateReaderBookmarkButton(state.currentArticle);
    renderFeed();
  });

  els.btnSearchToggle?.addEventListener('click', (e) => {
    e.preventDefault();
    if (!els.searchBar || !els.searchInput) return;
    if (state.activeTab === 'profile' && typeof state.setMainTab === 'function') {
      state.setMainTab(state.lastFeedTab || 'priority');
    }
    const nextOpen = !isSearchOpen();
    setSearchOpen(nextOpen, { clear: !nextOpen, focus: nextOpen });
  });

  els.searchInput?.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    renderFeed();
  });

  els.searchInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.preventDefault();
    if (e.key === 'Escape') {
      e.preventDefault();
      setSearchOpen(false, { clear: true });
    }
  });

  els.btnSearchClear?.addEventListener('click', (e) => {
    e.preventDefault();
    setSearchOpen(false, { clear: true });
  });

  els.addSourceForm?.addEventListener('submit', addSource);

  els.btnHideRead?.addEventListener('click', () => {
    haptic(8);
    state.preferences.hideRead = state.preferences.hideRead === false;
    savePreferences();
    updateFeedPrefsUi();
    renderFeed();
  });

  els.stopWordsInput?.addEventListener('input', () => {
    const words = els.stopWordsInput.value
      .split(',')
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
    state.preferences.stopWords = [...new Set(words)].slice(0, 40);
    savePreferences();
    renderFeed();
  });

  els.btnMarkAllRead?.addEventListener('click', () => {
    const targets = getFilteredItems().filter((item) => item && !isItemRead(item));
    if (targets.length === 0) {
      showToast('Непрочитанных карточек сейчас нет');
      return;
    }
    closeSheets();
    markItemsReadWithUndo(targets);
  });

  els.btnExportBackup?.addEventListener('click', async () => {
    const backup = {
      version: 1,
      exportedAt: new Date().toISOString(),
      preferences: state.preferences,
      profile: state.profile,
      bookmarks: state.bookmarks,
      history: state.history,
      readIds: Array.from(state.readIds),
      sources: state.sources,
    };
    const json = JSON.stringify(backup, null, 2);
    const fileName = `lenta-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (window.LentaNative && typeof window.LentaNative.saveExportFile === 'function') {
      const savedPath = window.LentaNative.saveExportFile(fileName, json);
      if (savedPath) {
        showBackupFeedback(`Сохранено: ${savedPath}`);
      } else {
        showBackupFeedback('Не удалось сохранить файл в Загрузки.', true);
      }
      return;
    }
    try {
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showBackupFeedback('Резервная копия выгружена.');
    } catch {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json).catch(() => {});
        showBackupFeedback('Резервная копия скопирована в буфер обмена.');
      }
    }
  });

  els.btnImportBackup?.addEventListener('click', () => {
    els.importFileInput?.click();
  });

  els.importFileInput?.addEventListener('change', async () => {
    const file = els.importFileInput.files?.[0];
    els.importFileInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.opml') || file.name.toLowerCase().endsWith('.xml') || text.includes('<opml')) {
        await importOpmlFeeds(text);
      } else {
        await importJsonBackup(text);
      }
    } catch (err) {
      showBackupFeedback(err.message || 'Не удалось прочитать файл', true);
    }
  });

  window.addEventListener('popstate', () => {
    if (state.ignoreNextPopstate) {
      state.ignoreNextPopstate = false;
      return;
    }
    if (!els.readerSheet.hidden || !els.sourcesSheet.hidden) {
      closeSheets({ fromPopState: true });
    }
  });
}

function registerServiceWorker() {
  if (window.LentaNative) return;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

window.__lentaHandleBack = () => {
  if (activeCardContext) {
    closeCardContextMenu(false);
    return true;
  }
  if (document.querySelector('.topic-picker.is-open')) {
    closeAllTopicPickers();
    return true;
  }
  if (!els.readerSheet.hidden || !els.sourcesSheet.hidden) {
    closeSheets({ fromPopState: false });
    return true;
  }
  if (isSearchOpen()) {
    setSearchOpen(false, { clear: true });
    return true;
  }
  if (state.activeTab === 'profile' && typeof state.setMainTab === 'function') {
    state.setMainTab(state.lastFeedTab || 'priority');
    return true;
  }
  return false;
};

const STORAGE_PREFERENCES = 'news_preferences_v1';
const cachedCatalog = loadJsonStorage(STORAGE_CATALOG_CACHE, null);
state.catalog = Array.isArray(cachedCatalog?.sources) ? cachedCatalog.sources : [];
state.refreshPending = false;
state.topics = Array.isArray(cachedCatalog?.topics) ? cachedCatalog.topics : [];
state.sources = loadJsonStorage(STORAGE_SOURCES_CACHE, []);
state.preferences = normalizePreferences(loadJsonStorage(STORAGE_PREFERENCES, null) || createDefaultPreferences());
state.sortMode = 'priority';
state.setupDraft = [];
Object.assign(els, {
  setupPanel: document.getElementById('setup-panel'),
  setupTopicsGrid: document.getElementById('setup-topics-grid'),
  btnSetupApply: document.getElementById('btn-setup-apply'),
  btnSetupAll: document.getElementById('btn-setup-all'),
  sidebarPrimary: document.getElementById('sidebar-primary'),
  sidebarTopicsMeta: document.getElementById('sidebar-topics-meta'),
  sidebarTopics: document.getElementById('sidebar-topics'),
  sidebarSources: document.getElementById('sidebar-sources'),
  btnSidebarMarkRead: document.getElementById('btn-sidebar-mark-read'),
  btnSidebarHideRead: document.getElementById('btn-sidebar-hide-read'),
  btnSidebarAdd: document.getElementById('btn-sidebar-add'),
  btnSidebarManage: document.getElementById('btn-sidebar-manage'),
  sheetTopicsList: document.getElementById('sheet-topics-list'),
  sourceTopicSelect: document.getElementById('source-topic-select'),
  btnSortPriority: document.getElementById('btn-sort-priority'),
  btnSortTime: document.getElementById('btn-sort-time'),
});
function createDefaultPreferences() {
  const ids = state.topics.map((topic) => topic.id);
  return { selectedTopics: ids, topicOrder: ids, configured: false, hideRead: true, stopWords: [] };
}
function normalizePreferences(value) {
  const valid = new Set(state.topics.map((topic) => topic.id));
  const order = Array.isArray(value && value.topicOrder) ? value.topicOrder.filter((id) => valid.has(id)) : [];
  for (const topic of state.topics) if (!order.includes(topic.id)) order.push(topic.id);
  const selected = Array.isArray(value && value.selectedTopics) ? value.selectedTopics.filter((id) => valid.has(id)) : [...order];
  const stopWords = Array.isArray(value && value.stopWords)
    ? [...new Set(value.stopWords.map((w) => String(w || '').trim().toLowerCase()).filter(Boolean))].slice(0, 40)
    : [];
  return {
    selectedTopics: [...new Set(selected)],
    topicOrder: order,
    configured: Boolean(value && value.configured),
    hideRead: value && typeof value.hideRead === 'boolean' ? value.hideRead : true,
    stopWords,
  };
}
function savePreferences() {
  saveJsonStorage(STORAGE_PREFERENCES, state.preferences);
}
function topicLabel(id) {
  return state.topics.find((topic) => topic.id === id)?.label || 'Другое';
}
function renderSetupTopics() {
  if (!els.setupTopicsGrid) return;
  els.setupTopicsGrid.replaceChildren();
  const selected = new Set(state.setupDraft);
  state.preferences.topicOrder.forEach((id, index) => {
    const topic = state.topics.find((entry) => entry.id === id);
    if (!topic) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'topic-card-btn' + (selected.has(id) ? ' is-selected' : '');
    button.setAttribute('aria-pressed', selected.has(id) ? 'true' : 'false');
    const label = document.createElement('span');
    label.textContent = topic.label;
    const rank = document.createElement('span');
    rank.className = 'topic-rank';
    rank.textContent = selected.has(id) ? String(index + 1) : '—';
    button.append(label, rank);
    button.addEventListener('click', () => {
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      state.setupDraft = state.preferences.topicOrder.filter((topicId) => selected.has(topicId));
      renderSetupTopics();
    });
    els.setupTopicsGrid.appendChild(button);
  });
}
function renderPriorityList() {
  if (!els.sheetTopicsList) return;
  els.sheetTopicsList.replaceChildren();
  state.preferences.topicOrder.forEach((id, index) => {
    const topic = state.topics.find((entry) => entry.id === id);
    if (!topic) return;
    const enabled = state.preferences.selectedTopics.includes(id);
    const row = document.createElement('div');
    row.className = 'priority-row' + (enabled ? ' is-enabled' : '');
    const left = document.createElement('div');
    left.className = 'priority-left';
    const label = document.createElement('span');
    label.className = 'priority-label';
    label.textContent = topic.label;
    left.appendChild(label);

    const toggleTopic = () => {
      haptic(8);
      const next = new Set(state.preferences.selectedTopics);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.preferences.selectedTopics = state.preferences.topicOrder.filter((topicId) => next.has(topicId));
      state.preferences.configured = true;
      savePreferences();
      if (!next.has(id) && state.activeFilter === 'topic:' + id) state.activeFilter = 'all';
      state.sourcesDirty = true;
      renderPriorityList();
      renderSidebar();
      renderFeed();
    };

    const controls = document.createElement('div');
    controls.className = 'priority-controls';
    for (const [direction, iconName, disabled] of [['up', 'arrow-up', index === 0], ['down', 'arrow-down', index === state.preferences.topicOrder.length - 1]]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mini-btn priority-move-btn';
      button.appendChild(createSvgIcon(iconName));
      button.disabled = disabled;
      button.setAttribute('aria-label', direction === 'up' ? 'Выше' : 'Ниже');
      button.addEventListener('click', () => {
        const order = [...state.preferences.topicOrder];
        const target = direction === 'up' ? index - 1 : index + 1;
        [order[index], order[target]] = [order[target], order[index]];
        state.preferences.topicOrder = order;
        state.preferences.selectedTopics = order.filter((topicId) => state.preferences.selectedTopics.includes(topicId));
        state.preferences.configured = true;
        savePreferences(); renderPriorityList(); renderSidebar(); renderFeed();
      });
      controls.appendChild(button);
    }
    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'switch-btn' + (enabled ? ' is-on' : '');
    switchBtn.setAttribute('role', 'switch');
    switchBtn.setAttribute('aria-checked', enabled ? 'true' : 'false');
    switchBtn.setAttribute('aria-label', (enabled ? 'Выключить ' : 'Включить ') + topic.label);
    const thumb = document.createElement('span');
    thumb.className = 'switch-thumb';
    switchBtn.appendChild(thumb);
    switchBtn.addEventListener('click', toggleTopic);
    controls.appendChild(switchBtn);

    row.append(left, controls);
    els.sheetTopicsList.appendChild(row);
  });
}
function getSidebarTopicIcon(id) {
  const known = new Set(['ai', 'electronics', 'dev', 'soft', 'science', 'world', 'games', 'custom']);
  return known.has(id) ? `topic-${id}` : 'topic-custom';
}

function getSidebarBaseItems() {
  const disabledIds = new Set(state.sources.filter((s) => s.enabled === false).map((s) => s.id));
  const selectedTopics = new Set(state.preferences.selectedTopics);
  const hideRead = state.preferences.hideRead !== false;
  const stops = state.preferences.stopWords;
  const hasStops = Array.isArray(stops) && stops.length > 0;
  let baseItems;
  if (state.sortMode === 'time') {
    const seenKeys = new Set();
    const hasLive = state.liveItemIds.size > 0;
    baseItems = [];
    for (const item of [...state.items, ...state.sessionReservedItems]) {
      if (!item || !item.id) continue;
      if (hasLive && !state.liveItemIds.has(item.id)) continue;
      const key = canonicalArticleKey(item) || item.id;
      if (seenKeys.has(key) || seenKeys.has(item.id)) continue;
      seenKeys.add(key);
      seenKeys.add(item.id);
      baseItems.push(item);
    }
  } else {
    baseItems = state.items || [];
  }

  return baseItems.filter((item) => {
    if (!item) return false;
    if (hideRead && isItemRead(item)) return false;
    if (item.sourceId && disabledIds.has(item.sourceId)) return false;
    if (item.topic && item.topic !== 'custom' && !selectedTopics.has(item.topic)) return false;
    if (hasStops) {
      const hay = `${item.title || ''} ${item.summary || ''}`.toLowerCase();
      if (stops.some((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

function computeSidebarCounts() {
  const items = getSidebarBaseItems();
  const topicCounts = new Map();
  const sourceCounts = new Map();
  for (const item of items) {
    if (item.topic) topicCounts.set(item.topic, (topicCounts.get(item.topic) || 0) + 1);
    if (item.sourceId) sourceCounts.set(item.sourceId, (sourceCounts.get(item.sourceId) || 0) + 1);
  }
  return { items, total: items.length, topicCounts, sourceCounts };
}

function selectSidebarFilter(nextFilter) {
  state.activeFilter = nextFilter;
  if (state.activeTab === 'profile' && typeof state.setMainTab === 'function') {
    state.setMainTab(state.lastFeedTab || 'priority');
  }
  renderSidebar();
  renderFeed();
}

function renderSidebar() {
  if (!els.sidebarTopics || !els.sidebarSources) return;
  const counts = computeSidebarCounts();

  if (els.sidebarPrimary) {
    els.sidebarPrimary.replaceChildren();
    const primaryDefs = [
      { filter: 'all', icon: 'feed', label: 'Вся лента', count: counts.total, title: 'Показать все материалы' },
      { filter: 'saved', icon: state.activeFilter === 'saved' ? 'bookmark-filled' : 'bookmark', label: 'Избранное', count: state.bookmarks.length, title: 'Сохранённые статьи' },
    ];
    for (const def of primaryDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = state.activeFilter === def.filter;
      btn.className = 'sidebar-primary-btn' + (active ? ' is-active' : '');
      btn.title = def.title;
      const text = document.createElement('span');
      text.textContent = def.label;
      const countEl = document.createElement('span');
      countEl.className = 'sidebar-count';
      countEl.textContent = String(def.count);
      btn.append(createSvgIcon(def.icon), text, countEl);
      btn.addEventListener('click', () => {
        selectSidebarFilter(def.filter === 'saved' && active ? 'all' : def.filter);
      });
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (def.filter === 'saved') {
          openCursorContextMenu(e.clientX, e.clientY, [
            { label: active ? 'Показать всю ленту' : 'Открыть избранное', icon: 'bookmark', handler: () => selectSidebarFilter(active ? 'all' : 'saved') },
            { label: 'Экспорт данных', icon: 'download', handler: () => openSourcesSheet('backup') },
          ]);
        } else {
          const allDefs = [{ label: 'Обновить ленту', icon: 'refresh', handler: () => fetchFeed(true) }];
          if (counts.total > 0) {
            allDefs.push({ label: 'Прочитать всё', icon: 'check-all', handler: () => markItemsReadWithUndo(counts.items) });
          }
          openCursorContextMenu(e.clientX, e.clientY, allDefs);
        }
      });
      els.sidebarPrimary.appendChild(btn);
    }
  }

  if (els.sidebarTopicsMeta) {
    els.sidebarTopicsMeta.textContent = `${state.preferences.selectedTopics.length} из ${state.topics.length}`;
  }

  els.sidebarTopics.replaceChildren();
  for (const id of state.preferences.topicOrder) {
    const topic = state.topics.find((entry) => entry.id === id);
    if (!topic || !state.preferences.selectedTopics.includes(id)) continue;
    const filterKey = 'topic:' + id;
    const active = state.activeFilter === filterKey;
    const count = counts.topicCounts.get(id) || 0;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sidebar-topic-row'
      + (active ? ' is-active' : '')
      + (count === 0 ? ' is-empty' : '');
    button.title = 'Фильтровать по теме';
    const labelEl = document.createElement('span');
    labelEl.textContent = topic.label;
    const countEl = document.createElement('span');
    countEl.className = 'sidebar-row-count';
    countEl.textContent = String(count);
    button.append(createSvgIcon(getSidebarTopicIcon(id)), labelEl, countEl);
    button.addEventListener('click', () => {
      selectSidebarFilter(active ? 'all' : filterKey);
    });
    button.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const defs = [
        { label: active ? 'Сбросить фильтр' : 'Только эта тема', icon: getSidebarTopicIcon(id), handler: () => selectSidebarFilter(active ? 'all' : filterKey) },
      ];
      if (count > 0) {
        defs.push({
          label: 'Отметить тему прочитанной',
          icon: 'check-all',
          handler: () => markItemsReadWithUndo(counts.items.filter((item) => item.topic === id)),
        });
      }
      defs.push({ label: 'Порядок тем', icon: 'sliders', handler: () => openSourcesSheet('topics') });
      if (state.preferences.selectedTopics.length > 1) {
        defs.push({
          label: 'Скрыть тему',
          icon: 'eye-off',
          handler: () => {
            const prev = [...state.preferences.selectedTopics];
            state.preferences.selectedTopics = state.preferences.selectedTopics.filter((t) => t !== id);
            state.preferences.configured = true;
            if (state.activeFilter === filterKey) state.activeFilter = 'all';
            savePreferences();
            renderPriorityList();
            renderSidebar();
            renderFeed();
            showToast(`Тема «${topic.label}» скрыта`, {
              actionLabel: 'Вернуть',
              durationMs: 4200,
              onAction: () => {
                state.preferences.selectedTopics = prev;
                savePreferences();
                renderPriorityList();
                renderSidebar();
                renderFeed();
              },
            });
          },
        });
      }
      openCursorContextMenu(e.clientX, e.clientY, defs);
    });
    els.sidebarTopics.appendChild(button);
  }

  els.sidebarSources.replaceChildren();
  const enabledSources = state.sources.filter((entry) => entry.enabled !== false);
  for (const source of enabledSources) {
    const wrap = document.createElement('div');
    wrap.className = 'sidebar-source-wrap';
    const count = counts.sourceCounts.get(source.id) || 0;
    const active = state.activeFilter === source.id;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sidebar-row'
      + (active ? ' is-active' : '')
      + (count === 0 ? ' is-empty' : '');
    button.title = 'Клик — фильтр по источнику';
    appendSourceIcon(button, source);
    const label = document.createElement('span');
    label.textContent = source.name || source.handle || source.url;
    const countEl = document.createElement('span');
    countEl.className = 'sidebar-row-count';
    countEl.textContent = String(count);
    button.append(label, countEl);
    button.addEventListener('click', () => {
      selectSidebarFilter(active ? 'all' : source.id);
    });

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'sidebar-mute-btn';
    muteBtn.title = 'Скрыть источник';
    muteBtn.setAttribute('aria-label', 'Скрыть ' + label.textContent);
    muteBtn.appendChild(createSvgIcon('eye-off'));
    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.activeFilter === source.id) state.activeFilter = 'all';
      toggleSource(source.id, false);
    });

    wrap.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const defs = [
        { label: active ? 'Показать все источники' : 'Только этот источник', icon: 'feed', handler: () => selectSidebarFilter(active ? 'all' : source.id) },
      ];
      if (count > 0) {
        defs.push({
          label: 'Отметить прочитанным',
          icon: 'check-all',
          handler: () => markItemsReadWithUndo(counts.items.filter((item) => item.sourceId === source.id)),
        });
      }
      if (source.url && /^https?:\/\//i.test(source.url)) {
        defs.push({
          label: 'Открыть источник',
          icon: 'external',
          handler: () => window.open(source.url, '_blank', 'noopener,noreferrer'),
        });
      }
      defs.push({
        label: 'Скрыть источник',
        icon: 'eye-off',
        handler: () => {
          if (state.activeFilter === source.id) state.activeFilter = 'all';
          toggleSource(source.id, false);
        },
      });
      openCursorContextMenu(e.clientX, e.clientY, defs);
    });

    wrap.append(button, muteBtn);
    els.sidebarSources.appendChild(wrap);
  }

  if (els.btnSidebarMarkRead) {
    els.btnSidebarMarkRead.disabled = counts.total === 0 || state.activeFilter === 'saved';
  }
}
function closeAllTopicPickers(exceptEl = null) {
  for (const picker of document.querySelectorAll('.topic-picker.is-open')) {
    if (exceptEl && picker === exceptEl) continue;
    picker.classList.remove('is-open', 'is-up');
    const btn = picker.querySelector('.topic-picker-btn');
    const menu = picker.querySelector('.topic-picker-menu');
    if (btn) btn.setAttribute('aria-expanded', 'false');
    if (menu) menu.hidden = true;
  }
}

function createTopicPicker({ container = null, options = [], value = '', ariaLabel = 'Тема', compact = false, onChange = null } = {}) {
  const root = container || document.createElement('div');
  root.className = 'topic-picker' + (compact ? ' is-compact' : '');
  root.replaceChildren();

  let currentValue = options.some((o) => o.value === value) ? value : (options[0]?.value || '');
  const currentOption = () => options.find((o) => o.value === currentValue) || options[0] || { value: '', label: ariaLabel };

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'topic-picker-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-label', ariaLabel);

  const labelEl = document.createElement('span');
  labelEl.className = 'topic-picker-label';
  labelEl.textContent = currentOption().label;

  const caret = createSvgIcon('arrow-down');
  caret.classList.add('topic-picker-caret');
  btn.append(labelEl, caret);

  const menu = document.createElement('div');
  menu.className = 'topic-picker-menu';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;

  for (const opt of options) {
    const optBtn = document.createElement('button');
    optBtn.type = 'button';
    optBtn.className = 'topic-picker-opt' + (opt.value === currentValue ? ' is-selected' : '');
    optBtn.setAttribute('role', 'option');
    optBtn.setAttribute('aria-selected', opt.value === currentValue ? 'true' : 'false');
    optBtn.textContent = opt.label;
    optBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      currentValue = opt.value;
      labelEl.textContent = opt.label;
      for (const node of menu.querySelectorAll('.topic-picker-opt')) {
        const selected = node === optBtn;
        node.classList.toggle('is-selected', selected);
        node.setAttribute('aria-selected', selected ? 'true' : 'false');
      }
      closeAllTopicPickers();
      if (typeof onChange === 'function') onChange(opt.value);
    });
    menu.appendChild(optBtn);
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const wasOpen = root.classList.contains('is-open');
    closeAllTopicPickers(root);
    if (wasOpen) {
      root.classList.remove('is-open', 'is-up');
      btn.setAttribute('aria-expanded', 'false');
      menu.hidden = true;
      return;
    }
    const rect = btn.getBoundingClientRect();
    const openUp = window.innerHeight - rect.bottom < 220 && rect.top > 220;
    root.classList.toggle('is-up', openUp);
    root.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
  });

  root.append(btn, menu);
  return root;
}

function renderTopicSelect() {
  if (!els.sourceTopicPicker || !els.sourceTopicSelect) return;
  const options = state.topics.map((t) => ({ value: t.id, label: t.label }));
  if (options.length === 0) return;
  const current = options.some((o) => o.value === els.sourceTopicSelect.value)
    ? els.sourceTopicSelect.value
    : options[0].value;
  els.sourceTopicSelect.value = current;
  createTopicPicker({
    container: els.sourceTopicPicker,
    options,
    value: current,
    ariaLabel: 'Тема источника',
    compact: false,
    onChange: (val) => {
      els.sourceTopicSelect.value = val;
    },
  });
}
function getFilteredItems() {
  let list;
  if (state.activeFilter === 'saved') {
    list = [...state.bookmarks];
  } else if (state.sortMode === 'time') {
    // Кэш/резерв не распространяется на «Свежее»: включаем отложенные свежие статьи и не подмешиваем стартовый резерв после загрузки ленты.
    const seenKeys = new Set();
    const hasLive = state.liveItemIds.size > 0;
    list = [];
    for (const item of [...state.items, ...state.sessionReservedItems]) {
      if (!item || !item.id) continue;
      if (hasLive && !state.liveItemIds.has(item.id)) continue;
      const key = canonicalArticleKey(item) || item.id;
      if (seenKeys.has(key) || seenKeys.has(item.id)) continue;
      seenKeys.add(key);
      seenKeys.add(item.id);
      list.push(item);
    }
  } else {
    list = [...state.items];
  }
  if (state.activeFilter !== 'saved') {
    const disabledIds = new Set(state.sources.filter((s) => s.enabled === false).map((s) => s.id));
    const hideRead = state.preferences.hideRead !== false;
    list = list.filter((item) => (!hideRead || !isItemRead(item)) && (!item.sourceId || !disabledIds.has(item.sourceId)));
    const stops = state.preferences.stopWords;
    if (Array.isArray(stops) && stops.length > 0) {
      list = list.filter((item) => {
        const hay = `${item.title || ''} ${item.summary || ''}`.toLowerCase();
        return !stops.some((w) => hay.includes(w));
      });
    }
  }
  if (state.activeFilter === 'photos') list = list.filter((item) => Boolean(item.image));
  else if (state.activeFilter.startsWith('topic:')) list = list.filter((item) => item.topic === state.activeFilter.slice(6));
  else if (state.activeFilter !== 'all' && state.activeFilter !== 'saved') list = list.filter((item) => item.sourceId === state.activeFilter);
  if (state.activeFilter !== 'saved') {
    const selected = new Set(state.preferences.selectedTopics);
    list = list.filter((item) => !item.topic || item.topic === 'custom' || selected.has(item.topic));
  }
  const query = state.searchQuery.trim().toLowerCase();
  if (query) list = list.filter((item) => (String(item.title || '') + ' ' + String(item.summary || '') + ' ' + String(item.sourceName || '')).toLowerCase().includes(query));
  if (state.sortMode === 'priority' && state.activeFilter !== 'saved') {
    const rank = new Map(state.preferences.topicOrder.map((id, index) => [id, index]));
    list.sort((a, b) =>
      (a._batchSeq ?? 0) - (b._batchSeq ?? 0)
      || (a._pinIdx ?? 999999) - (b._pinIdx ?? 999999)
      || (rank.get(a.topic) ?? 999) - (rank.get(b.topic) ?? 999)
      || (b.publishedAt || 0) - (a.publishedAt || 0)
    );
  } else {
    list.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
  }
  return list;
}
function renderSourcesList() {
  if (!els.sourcesList) return;
  els.sourcesList.replaceChildren();
  if (state.sources.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'state-box';
    empty.textContent = 'Источники загружаются…';
    els.sourcesList.appendChild(empty);
    return;
  }
  for (const source of state.sources) {
    const row = document.createElement('div');
    row.className = 'source-item';
    const info = document.createElement('div');
    info.className = 'source-item-info';
    const currentName = source.name || source.handle || source.url;
    const name = document.createElement('div');
    name.className = 'source-item-name';
    name.textContent = currentName;
    const meta = document.createElement('div');
    meta.className = 'source-item-url';
    let host = source.url;
    try { host = source.kind === 'telegram' ? '@' + source.handle : new URL(source.url).hostname; } catch {}
    meta.textContent = host;
    info.append(name, meta);
    const controls = document.createElement('div');
    controls.className = 'source-item-controls';

    const topicOptions = [
      ...state.topics.map((t) => ({ value: t.id, label: t.label })),
      { value: 'custom', label: 'Другое' },
    ];
    const initialTopic = state.topics.some((t) => t.id === source.topic) ? source.topic : 'custom';
    const topicPicker = createTopicPicker({
      options: topicOptions,
      value: initialTopic,
      ariaLabel: 'Тема для ' + currentName,
      compact: true,
      onChange: (val) => updateSourceMeta(source.id, { topic: val }),
    });

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'mini-btn';
    renameBtn.setAttribute('aria-label', 'Переименовать ' + currentName);
    renameBtn.title = 'Переименовать';
    renameBtn.appendChild(createSvgIcon('edit'));
    renameBtn.addEventListener('click', () => {
      if (info.querySelector('.source-name-edit')) return;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'source-name-edit';
      input.value = currentName;
      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        const val = input.value.trim();
        if (commit && val && val !== currentName) {
          updateSourceMeta(source.id, { name: val });
        } else {
          input.replaceWith(name);
        }
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
      name.replaceWith(input);
      input.focus();
      input.select();
    });

    const enabled = source.enabled !== false;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'switch-btn' + (enabled ? ' is-on' : '');
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', enabled ? 'true' : 'false');
    toggle.setAttribute('aria-label', (enabled ? 'Выключить ' : 'Включить ') + currentName);
    const thumb = document.createElement('span');
    thumb.className = 'switch-thumb';
    toggle.appendChild(thumb);
    toggle.addEventListener('click', () => toggleSource(source.id, !enabled));
    controls.append(topicPicker, renameBtn, toggle);
    if (!state.catalog.some((entry) => entry.id === source.id)) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'delete-btn';
      remove.setAttribute('aria-label', 'Удалить ' + currentName);
      remove.appendChild(createSvgIcon('trash'));
      remove.addEventListener('click', () => deleteSource(source.id));
      controls.appendChild(remove);
    }
    row.append(info, controls);
    els.sourcesList.appendChild(row);
  }
}
let partialFeedTimer = null;

async function loadCatalogIfNeeded() {
  if (state.topics.length > 0) return;
  const response = await fetch('/api/catalog');
  if (!response.ok) throw new Error('Не удалось загрузить каталог тем');
  const catalog = await response.json();
  state.topics = Array.isArray(catalog.topics) ? catalog.topics : [];
  state.catalog = Array.isArray(catalog.sources) ? catalog.sources : [];
  saveJsonStorage(STORAGE_CATALOG_CACHE, { topics: state.topics, sources: state.catalog });
  state.preferences = normalizePreferences(state.preferences || createDefaultPreferences());
  if (!state.preferences.configured && state.preferences.selectedTopics.length === 0) {
    state.preferences = normalizePreferences({
      ...state.preferences,
      selectedTopics: state.topics.map((topic) => topic.id),
    });
    savePreferences();
  }
  renderTopicSelect();
}

function applyReserveAndMergeFeed(freshItems, isPartial = false) {
  const fresh = Array.isArray(freshItems) ? freshItems : [];
  for (const item of fresh) {
    if (item && item.id) state.liveItemIds.add(item.id);
  }
  if (!state.reserveSavedThisSession && fresh.length > 0) {
    const selected = new Set(state.preferences?.selectedTopics || []);
    const candidates = fresh.filter((item) => {
      if (!item || !item.id || isItemRead(item) || state.entryReserveIds.has(item.id) || state.pinnedItemMeta.has(item.id)) return false;
      if (selected.size > 0 && item.topic && item.topic !== 'custom' && !selected.has(item.topic)) return false;
      return true;
    });
    const shouldReserveNow = (!isPartial && candidates.length > 10) || candidates.length >= 35;
    if (shouldReserveNow) {
      const reserveCount = Math.min(RESERVE_LIMIT, Math.max(0, candidates.length - 10));
      const pool = [...candidates];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const nextReserve = pool.slice(0, reserveCount);
      if (nextReserve.length > 0) {
        state.sessionReservedItems = nextReserve;
        state.sessionReservedIds = new Set(nextReserve.map((item) => item.id));
        state.reserveSavedThisSession = true;
        saveJsonStorage(STORAGE_RESERVE_CACHE, nextReserve);
      }
    }
  }

  const seenKeys = new Set();
  const merged = [];
  const hasExisting = state.items.some((item) => item && !isItemRead(item));
  const incomingBatchSeq = hasExisting ? state.nextBatchSeq : 0;
  let addedNew = false;

  const pushUnique = (item, forcedMeta = null) => {
    if (!item || !item.id || state.sessionReservedIds.has(item.id)) return;
    const canon = canonicalArticleKey(item) || item.id;
    if (seenKeys.has(canon) || seenKeys.has(item.id)) return;
    seenKeys.add(canon);
    seenKeys.add(item.id);
    const meta = forcedMeta || state.pinnedItemMeta.get(item.id);
    if (meta) {
      merged.push({ ...item, _batchSeq: meta.batchSeq, _pinIdx: meta.pinIdx });
    } else {
      addedNew = true;
      state.pinnedItemMeta.set(item.id, { batchSeq: incomingBatchSeq, pinIdx: undefined });
      merged.push({ ...item, _batchSeq: incomingBatchSeq });
    }
  };

  for (const item of state.items) pushUnique(item);
  for (const item of state.entryReserveItems) pushUnique(item);
  for (const item of fresh) pushUnique(item);
  if (addedNew && incomingBatchSeq === state.nextBatchSeq) {
    state.nextBatchSeq++;
  }
  return merged;
}

async function fetchFeed(forceRefresh = false, { quiet = false } = {}) {
  if (state.loading) { if (forceRefresh) state.refreshPending = true; return; }
  if (partialFeedTimer) {
    clearTimeout(partialFeedTimer);
    partialFeedTimer = null;
  }
  state.loading = true;
  if (!quiet) els.btnRefresh?.classList.add('is-spinning');
  if (!quiet && state.items.length === 0) renderSkeletons();
  try {
    const catalogPromise = loadCatalogIfNeeded().catch(() => {});
    const params = new URLSearchParams();
    if (state.topics.length > 0) {
      params.set('topics', state.preferences.selectedTopics.join(','));
    }
    if (forceRefresh) params.set('refresh', '1');
    const queryStr = params.toString();
    const feedPromise = fetch('/api/feed' + (queryStr ? '?' + queryStr : ''));

    const [, response] = await Promise.all([catalogPromise, feedPromise]);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось загрузить ленту');
    if (Array.isArray(data.sources)) {
      state.sources = data.sources;
      saveJsonStorage(STORAGE_SOURCES_CACHE, state.sources);
    }
    state.items = applyReserveAndMergeFeed(data.items, Boolean(data.partial));
    syncSourceAvatars(state.items);
    state.errors = Array.isArray(data.errors) ? data.errors : [];
    updateFeedTimestamp(data.updatedAt);
    persistFeedCache();
    renderErrors(); renderFeed(); renderSourcesList(); renderPriorityList(); renderSidebar();
    if (state.activeTab === 'profile') renderProfileView();

    if (data.partial && !quiet) {
      partialFeedTimer = window.setTimeout(() => {
        partialFeedTimer = null;
        if (!state.loading && navigator.onLine) fetchFeed(false, { quiet: true });
      }, 1800);
    }
  } catch (error) {
    if (state.items.length) {
      renderFeed();
      showFeedNotice(navigator.onLine ? 'Не удалось обновить ленту. Показаны сохранённые новости.' : 'Нет подключения. Показаны сохранённые новости.');
    } else if (!quiet) {
      els.feedList.replaceChildren();
      const box = document.createElement('div');
      box.className = 'state-box';
      box.textContent = (navigator.onLine ? 'Ошибка загрузки: ' : 'Нет подключения к интернету. ') + error.message;
      els.feedList.appendChild(box);
    }
  } finally {
    state.loading = false;
    els.btnRefresh?.classList.remove('is-spinning');
    if (state.refreshPending) {
      state.refreshPending = false;
      fetchFeed(true);
    }
  }
}
async function addSource(event) {
  event.preventDefault();
  const input = els.sourceInput.value.trim();
  const name = els.sourceNameInput.value.trim();
  if (!input) return;
  els.btnAddSource.disabled = true;
  els.btnAddSource.textContent = 'Проверка…';
  els.sourceFeedback.hidden = true;
  try {
    const response = await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, name, topic: els.sourceTopicSelect.value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось добавить источник');
    state.sources = data.sources || [];
    els.sourceInput.value = '';
    els.sourceNameInput.value = '';
    renderSourcesList();
    showSourceFeedback('Добавлено. Найдено публикаций: ' + data.previewCount, false);
    await fetchFeed(true);
  } catch (error) {
    showSourceFeedback(error.message, true);
  } finally {
    els.btnAddSource.disabled = false;
    els.btnAddSource.textContent = 'Проверить и добавить';
  }
}
function attachSwipeBack(sheetEl) {
  if (!sheetEl) return;
  let startX = 0;
  let startY = 0;
  let tracking = false;
  let dx = 0;

  sheetEl.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (t.clientX > 44) return;
    startX = t.clientX;
    startY = t.clientY;
    dx = 0;
    tracking = true;
  }, { passive: true });

  sheetEl.addEventListener('touchmove', (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const diffX = t.clientX - startX;
    const diffY = Math.abs(t.clientY - startY);
    if (diffY > 36 && diffX < 24) {
      tracking = false;
      sheetEl.style.transform = '';
      return;
    }
    if (diffX > 12) {
      dx = diffX;
      sheetEl.style.transform = `translate3d(${Math.min(diffX, 240)}px, 0, 0)`;
    }
  }, { passive: true });

  const finish = () => {
    if (!tracking) return;
    tracking = false;
    if (dx > 84) {
      haptic(8);
      if (sheetEl === els.sourcesSheet && state.settingsSubscreen) {
        sheetEl.style.transform = '';
        if (history.state && history.state.sub) {
          state.ignoreNextPopstate = true;
          history.back();
        }
        showSettingsScreen(null, { animate: true, direction: -1 });
      } else {
        const fromX = `${Math.min(dx, 240)}px`;
        sheetEl.style.transform = '';
        animateSheetHorizontal(sheetEl, fromX, '100%', 170, () => {
          closeSheets({ immediate: true });
        });
      }
    } else if (dx > 0) {
      const fromX = `${Math.min(dx, 240)}px`;
      sheetEl.style.transform = '';
      animateSheetHorizontal(sheetEl, fromX, '0px', 180);
    } else {
      sheetEl.style.transform = '';
    }
    dx = 0;
  };
  sheetEl.addEventListener('touchend', finish, { passive: true });
  sheetEl.addEventListener('touchcancel', finish, { passive: true });
}

const SETTINGS_SUBSCREENS = {
  topics: 'Темы и приоритет',
  sources: 'Источники и каналы',
  history: 'История просмотра',
  updates: 'Обновления',
};

function updateSettingsMenuCounts() {
  if (els.menuValTopics) {
    const selected = state.preferences?.selectedTopics?.length || 0;
    const total = state.topics?.length || 0;
    els.menuValTopics.textContent = total ? `${selected} из ${total}` : `${selected}`;
  }
  if (els.menuValSources) {
    const enabledCount = state.sources.filter((s) => s.enabled !== false).length;
    els.menuValSources.textContent = `${enabledCount} вкл`;
  }
  if (els.menuValHistory) {
    els.menuValHistory.textContent = state.history.length ? String(state.history.length) : 'Пусто';
  }
}

function isDesktopSettings() {
  return window.innerWidth >= 900;
}

function showSettingsScreen(subId = null, { animate = true, direction = 1 } = {}) {
  const desktop = isDesktopSettings();
  const prevPaneName = state.settingsSubscreen || 'menu';
  const resolvedSub = subId && SETTINGS_SUBSCREENS[subId] ? subId : (desktop ? 'topics' : null);
  const isSub = Boolean(resolvedSub);
  const nextPaneName = isSub ? resolvedSub : 'menu';
  state.settingsSubscreen = isSub ? resolvedSub : null;

  if (els.sourcesTitle) {
    els.sourcesTitle.textContent = desktop ? 'Настройки' : (isSub ? SETTINGS_SUBSCREENS[resolvedSub] : 'Настройки');
  }
  updateFeedPrefsUi();
  if (els.btnSourcesBackLabel) {
    els.btnSourcesBackLabel.textContent = (!desktop && isSub)
      ? 'Настройки'
      : (state.activeTab === 'profile' ? 'Профиль' : 'Лента');
  }
  updateSettingsMenuCounts();
  if (els.settingsMenuPane) {
    for (const row of els.settingsMenuPane.querySelectorAll('.settings-menu-row')) {
      row.classList.toggle('is-active', desktop && row.dataset.settingsOpen === nextPaneName);
    }
  }

  let outgoingPane = null;
  let incomingPane = null;
  for (const pane of document.querySelectorAll('.settings-pane')) {
    pane.classList.remove('is-transitioning-out', 'is-transitioning-in');
    for (const anim of pane.getAnimations ? pane.getAnimations() : []) {
      try { anim.cancel(); } catch { /* ignore */ }
    }
    if (desktop && pane.dataset.tabPane === 'menu') {
      pane.hidden = false;
      continue;
    }
    if (pane.dataset.tabPane === nextPaneName) {
      incomingPane = pane;
    } else if (pane.dataset.tabPane === prevPaneName && !pane.hidden && prevPaneName !== nextPaneName) {
      outgoingPane = pane;
    } else {
      pane.hidden = true;
    }
  }

  if (incomingPane) incomingPane.hidden = false;
  if (els.sourcesScroll) els.sourcesScroll.scrollTop = 0;

  const canAnimate = !desktop && animate && incomingPane && typeof incomingPane.animate === 'function' && !prefersReducedMotion();
  if (!canAnimate) {
    if (outgoingPane) outgoingPane.hidden = true;
    if (desktop && animate && incomingPane && prevPaneName !== nextPaneName) {
      animatePanelEnter(incomingPane, { y: 8, duration: 190 });
    }
    return;
  }

  const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const duration = 250;

  if (outgoingPane) {
    outgoingPane.hidden = false;
    outgoingPane.classList.add('is-transitioning-out');
    incomingPane.classList.add('is-transitioning-in');

    const outAnim = outgoingPane.animate(
      direction >= 0
        ? [
            { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            { transform: 'translate3d(-28%, 0, 0)', opacity: 0.25 },
          ]
        : [
            { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            { transform: 'translate3d(100%, 0, 0)', opacity: 0.9 },
          ],
      { duration, easing }
    );
    outAnim.onfinish = () => {
      outgoingPane.hidden = true;
      outgoingPane.classList.remove('is-transitioning-out');
      incomingPane.classList.remove('is-transitioning-in');
    };
  }

  incomingPane.animate(
    direction >= 0
      ? [
          { transform: 'translate3d(100%, 0, 0)', opacity: 0.95 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        ]
      : [
          { transform: 'translate3d(-24%, 0, 0)', opacity: 0.35 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        ],
    { duration, easing }
  );
}

function bindSettingsTabs() {
  if (!els.settingsMenuPane) return;
  els.settingsMenuPane.addEventListener('click', (e) => {
    const row = e.target.closest('[data-settings-open]');
    if (!row) return;
    const subId = row.dataset.settingsOpen;
    if (!SETTINGS_SUBSCREENS[subId]) return;
    haptic(6);
    if (subId === 'topics') renderPriorityList();
    if (subId === 'sources') renderSourcesList();
    if (subId === 'history') renderHistoryList();
    const desktop = isDesktopSettings();
    showSettingsScreen(subId, { animate: true, direction: 1 });
    if (!desktop && history.state?.sub !== subId) {
      history.pushState({ sheet: 'sources', sub: subId }, '');
    }
  });
}

function openSourcesSheet(initialSub = null) {
  const desktop = isDesktopSettings();
  const sub = typeof initialSub === 'string' && SETTINGS_SUBSCREENS[initialSub]
    ? initialSub
    : (desktop ? 'topics' : null);
  state.savedScrollY = window.scrollY;
  els.sourceFeedback.hidden = true;
  if (els.backupFeedback) els.backupFeedback.hidden = true;
  updateFeedPrefsUi();
  renderPriorityList();
  renderSourcesList();
  renderHistoryList();
  showSettingsScreen(sub, { animate: false });
  els.sourcesSheet.style.transform = '';
  els.sourcesSheet.hidden = false;
  if (els.sourcesScroll) els.sourcesScroll.scrollTop = 0;
  document.documentElement.classList.add('is-sheet-open');
  document.body.style.overflow = 'hidden';
  if (desktop) {
    animateDesktopSheet(els.sourcesSheet, true, 230);
  } else {
    animateSheetHorizontal(els.sourcesSheet, '100%', '0px', 270);
  }
  if (history.state?.sheet !== 'sources') history.pushState({ sheet: 'sources' }, '');
  if (!desktop && sub && history.state?.sub !== sub) history.pushState({ sheet: 'sources', sub }, '');
}
function showOtaFeedback(message, isError = false) {
  if (!els.otaFeedback) return;
  els.otaFeedback.textContent = message;
  els.otaFeedback.className = `form-feedback ${isError ? 'is-error' : 'is-ok'}`;
  els.otaFeedback.hidden = false;
}

function updateOtaAutoSwitchUi() {
  if (!els.btnOtaAuto) return;
  els.btnOtaAuto.classList.toggle('is-on', state.otaAutoUpdate);
  els.btnOtaAuto.setAttribute('aria-checked', state.otaAutoUpdate ? 'true' : 'false');
}

function applyOtaStatusUi(status) {
  if (!els.otaPanel || !status || !status.supported) return;
  if (els.settingsGroupApp) els.settingsGroupApp.hidden = false;
  if (els.menuValUpdates) {
    els.menuValUpdates.textContent = status.apkAvailable
      ? `Обновление ${status.latestApkVersionName || ''}`.trim()
      : `v${status.apkVersionName}`;
  }
  updateOtaAutoSwitchUi();
  if (els.otaVersionText) {
    els.otaVersionText.textContent = `APK ${status.apkVersionName} (сборка ${status.apkVersionCode}) · интерфейс v${status.webVersion}`;
  }
  if (els.otaUrlInput && document.activeElement !== els.otaUrlInput) {
    els.otaUrlInput.value = status.otaUrl || '';
  }
  if (els.btnOtaReload) els.btnOtaReload.hidden = !status.pendingReload;
  if (els.btnOtaInstallApk) {
    els.btnOtaInstallApk.hidden = !status.apkAvailable;
    if (status.apkAvailable) {
      els.btnOtaInstallApk.textContent = `Установить APK ${status.latestApkVersionName || ''}`.trim();
    }
  }
}

function canApplyAutoOtaReload() {
  return Boolean(
    els.readerSheet?.hidden
    && els.sourcesSheet?.hidden
    && !isSearchOpen()
    && state.activeTab !== 'profile'
    && window.scrollY < 160
  );
}

let otaReloading = false;

async function applyWebOtaReload(version = '') {
  if (otaReloading) return;
  otaReloading = true;
  if (version) {
    try { sessionStorage.setItem('ota_reloaded_ver', String(version)); } catch { /* ignore */ }
  }
  try {
    await Promise.race([
      fetch('/api/ota/ack', { method: 'POST' }),
      new Promise((resolve) => setTimeout(resolve, 350)),
    ]);
  } catch { /* ignore */ }
  location.reload();
}

function presentOtaFeedUpdatePrompt(status) {
  if (!status) return;
  if (status.pendingReload || status.updatedWeb) {
    if (status.webVersion) state.pendingOtaWebVersion = String(status.webVersion);
    showFeedNotice('Загружено обновление интерфейса.', {
      type: 'ota',
      actionLabel: 'Обновить',
      onAction: () => applyWebOtaReload(status.webVersion),
    });
    return;
  }
  if (status.apkAvailable) {
    const versionKey = String(status.latestApkVersionCode || status.latestApkVersionName || 'apk');
    if (sessionStorage.getItem('news_dismissed_apk_notice') === versionKey) return;
    const label = status.latestApkVersionName ? `Вышла версия ${status.latestApkVersionName}.` : 'Доступно обновление APK.';
    showFeedNotice(label, {
      type: 'ota',
      actionLabel: 'Установить',
      onAction: async (btn) => {
        btn.disabled = true;
        btn.textContent = 'Загрузка…';
        try {
          const res = await fetch('/api/ota/install-apk', { method: 'POST' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Не удалось скачать APK');
          btn.textContent = 'Открыто';
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Установить';
          showToast(err.message || 'Ошибка загрузки APK');
        }
      },
      onDismiss: () => {
        try { sessionStorage.setItem('news_dismissed_apk_notice', versionKey); } catch { /* ignore */ }
      },
    });
  }
}

async function runAutoOtaCheck({ minIntervalMs = 60 * 1000, allowImmediateReload = true } = {}) {
  if (!window.LentaNative || !els.otaPanel || !state.otaAutoUpdate || !navigator.onLine) return;
  const lastClientCheck = Number(sessionStorage.getItem('news_last_ota_try') || 0);
  if (Date.now() - lastClientCheck < minIntervalMs) return;
  sessionStorage.setItem('news_last_ota_try', String(Date.now()));
  try {
    const res = await fetch('/api/ota/status');
    if (!res.ok) return;
    const status = await res.json();
    applyOtaStatusUi(status);
    if (!status.otaUrl) return;

    const checkRes = await fetch('/api/ota/check', { method: 'POST' });
    if (!checkRes.ok) return;
    const nextStatus = await checkRes.json();
    applyOtaStatusUi(nextStatus);
    if (nextStatus.updatedWeb) {
      state.pendingOtaWebVersion = String(nextStatus.webVersion || '');
      if (allowImmediateReload && canApplyAutoOtaReload()) {
        await applyWebOtaReload(nextStatus.webVersion);
        return;
      }
      state.pendingAutoOtaReload = true;
      showOtaFeedback(`Загружено обновление v${nextStatus.webVersion}. Оно применится при возврате в ленту.`);
      presentOtaFeedUpdatePrompt(nextStatus);
    } else if (nextStatus.apkAvailable) {
      showOtaFeedback(`Доступна новая сборка APK (${nextStatus.latestApkVersionName}).`);
      presentOtaFeedUpdatePrompt(nextStatus);
    }
  } catch { /* ignore background OTA failure */ }
}

async function initOtaUpdater() {
  if (!window.LentaNative || !els.otaPanel) return;
  try {
    const res = await fetch('/api/ota/status');
    if (res.ok) {
      const status = await res.json();
      applyOtaStatusUi(status);
      if (status.pendingReload) {
        const ver = String(status.webVersion || '');
        const alreadyReloaded = ver && sessionStorage.getItem('ota_reloaded_ver') === ver;
        if (alreadyReloaded) {
          fetch('/api/ota/ack', { method: 'POST' }).catch(() => {});
        } else if (state.otaAutoUpdate) {
          state.pendingOtaWebVersion = ver;
          if (canApplyAutoOtaReload()) {
            await applyWebOtaReload(ver);
            return;
          }
          state.pendingAutoOtaReload = true;
          presentOtaFeedUpdatePrompt(status);
        }
      } else if (state.otaAutoUpdate && status.apkAvailable) {
        presentOtaFeedUpdatePrompt(status);
      }
    }
  } catch { /* ignore */ }
  window.setTimeout(() => {
    runAutoOtaCheck({ minIntervalMs: 60 * 1000, allowImmediateReload: true });
  }, 300);
}

function bindOtaEvents() {
  if (!els.otaPanel) return;

  updateOtaAutoSwitchUi();
  els.btnOtaAuto?.addEventListener('click', () => {
    haptic(8);
    state.otaAutoUpdate = !state.otaAutoUpdate;
    localStorage.setItem(STORAGE_OTA_AUTO, state.otaAutoUpdate ? '1' : '0');
    updateOtaAutoSwitchUi();
    showOtaFeedback(state.otaAutoUpdate ? 'Автообновление включено.' : 'Автообновление отключено.');
    if (state.otaAutoUpdate) {
      runAutoOtaCheck({ minIntervalMs: 0, allowImmediateReload: false });
    }
  });

  els.btnOtaSave?.addEventListener('click', async () => {
    const otaUrl = els.otaUrlInput ? els.otaUrlInput.value.trim() : '';
    try {
      const res = await fetch('/api/ota/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otaUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось сохранить адрес');
      applyOtaStatusUi(data);
      showOtaFeedback(otaUrl ? 'Адрес канала обновлений сохранён.' : 'Адрес очищен.');
    } catch (err) {
      showOtaFeedback(err.message, true);
    }
  });

  els.btnOtaCheck?.addEventListener('click', async () => {
    const otaUrl = els.otaUrlInput ? els.otaUrlInput.value.trim() : '';
    if (!otaUrl) {
      showOtaFeedback('Сначала укажите HTTPS-адрес манифеста.', true);
      return;
    }
    els.btnOtaCheck.disabled = true;
    els.btnOtaCheck.textContent = 'Проверка…';
    try {
      await fetch('/api/ota/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otaUrl }),
      });
      const res = await fetch('/api/ota/check', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка проверки');
      applyOtaStatusUi(data);
      if (data.updatedWeb) {
        showOtaFeedback(`Загружено обновление v${data.webVersion}. Нажмите «Применить обновление».`);
      } else if (data.apkAvailable) {
        showOtaFeedback(`Доступна новая сборка APK (${data.latestApkVersionName}).`);
      } else {
        showOtaFeedback('Установлена актуальная версия.');
      }
    } catch (err) {
      showOtaFeedback(err.message, true);
    } finally {
      els.btnOtaCheck.disabled = false;
      els.btnOtaCheck.textContent = 'Проверить обновления';
    }
  });

  els.btnOtaReload?.addEventListener('click', () => {
    applyWebOtaReload(state.pendingOtaWebVersion);
  });

  els.btnOtaInstallApk?.addEventListener('click', async () => {
    els.btnOtaInstallApk.disabled = true;
    els.btnOtaInstallApk.textContent = 'Загрузка APK…';
    try {
      const res = await fetch('/api/ota/install-apk', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка загрузки APK');
      showOtaFeedback('Открыт системный установщик Android.');
    } catch (err) {
      showOtaFeedback(err.message, true);
    } finally {
      els.btnOtaInstallApk.disabled = false;
      els.btnOtaInstallApk.textContent = 'Установить APK';
    }
  });
}

function localDayKey(timestamp) {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function estimateArticleMinutes(entry) {
  const parts = [];
  if (entry.title) parts.push(entry.title);
  if (entry.summary) parts.push(entry.summary);
  if (Array.isArray(entry.paragraphs)) {
    for (const p of entry.paragraphs) {
      if (p && !String(p).startsWith('![')) parts.push(p);
    }
  }
  const words = parts.join(' ').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 180));
}

function formatReadingTime(totalMinutes) {
  if (totalMinutes < 60) return `${totalMinutes} мин`;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m ? `${h} ч ${m} м` : `${h} ч`;
}

function formatBytesMb(bytes) {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return mb < 0.1 && bytes > 0 ? '<0.1 МБ' : `${mb.toFixed(1)} МБ`;
}

function computeProfileStats() {
  const history = Array.isArray(state.history) ? state.history : [];
  const todayKey = localDayKey(Date.now());
  const dayCounts = new Map();
  const topicCounts = new Map();
  const sourceCounts = new Map();
  let totalMinutes = 0;

  for (const entry of history) {
    if (!entry) continue;
    totalMinutes += estimateArticleMinutes(entry);
    if (entry.viewedAt) {
      const key = localDayKey(entry.viewedAt);
      dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
    }
    const topicId = entry.topic || '';
    if (topicId) topicCounts.set(topicId, (topicCounts.get(topicId) || 0) + 1);
    const srcName = entry.sourceName || entry.sourceId || '';
    if (srcName) sourceCounts.set(srcName, (sourceCounts.get(srcName) || 0) + 1);
  }

  let streakDays = 0;
  const cursor = new Date();
  if (!dayCounts.has(todayKey)) cursor.setDate(cursor.getDate() - 1);
  while (dayCounts.has(localDayKey(cursor.getTime()))) {
    streakDays++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const last7Days = [];
  let weekTotal = 0;
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date();
    d.setDate(d.getDate() - offset);
    const key = localDayKey(d.getTime());
    const count = dayCounts.get(key) || 0;
    weekTotal += count;
    const dateShort = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace(/\.$/, '');
    last7Days.push({
      label: dayNames[d.getDay()],
      dateShort,
      count,
      isToday: offset === 0,
    });
  }

  const topSources = Array.from(sourceCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  let topTopicId = '';
  let topTopicCount = 0;
  for (const [id, count] of topicCounts.entries()) {
    if (count > topTopicCount) {
      topTopicCount = count;
      topTopicId = id;
    }
  }

  return {
    readTotal: history.length,
    readToday: dayCounts.get(todayKey) || 0,
    activeDays: dayCounts.size,
    streakDays,
    totalMinutes,
    weekTotal,
    last7Days,
    topicCounts,
    topSources,
    topTopicId,
  };
}

function renderProfileHero(stats) {
  const rawName = (state.profile?.name || '').trim() || 'Читатель';
  if (els.profileName) els.profileName.textContent = rawName;
  if (els.profileAvatar) els.profileAvatar.textContent = rawName.charAt(0).toUpperCase();
  if (els.profileSubtitle) {
    const rank = stats.readTotal >= 100
      ? 'Постоянный читатель'
      : stats.readTotal >= 25
        ? 'Активный читатель'
        : stats.readTotal > 0
          ? 'Начинающий читатель'
          : 'Персональный профиль';
    const enabledSources = state.sources.filter((s) => s.enabled !== false).length;
    els.profileSubtitle.textContent = `${rank}: ${pluralRu(state.preferences.selectedTopics.length, 'тема', 'темы', 'тем')}, ${pluralRu(enabledSources, 'источник', 'источника', 'источников')}`;
  }
}

let profileChartTooltipEl = null;

function pluralizeArticles(n) {
  return pluralRu(n, 'статья', 'статьи', 'статей');
}

function getProfileChartTooltip() {
  if (profileChartTooltipEl && profileChartTooltipEl.isConnected) return profileChartTooltipEl;
  const tip = document.createElement('div');
  tip.className = 'profile-chart-tooltip';
  const dateEl = document.createElement('span');
  dateEl.className = 'profile-chart-tooltip-date';
  const valEl = document.createElement('span');
  valEl.className = 'profile-chart-tooltip-val';
  tip.append(dateEl, valEl);
  document.body.appendChild(tip);
  profileChartTooltipEl = tip;
  return tip;
}

function positionProfileChartTooltip(tip, clientX, clientY) {
  const pad = 12;
  const rect = tip.getBoundingClientRect();
  const w = rect.width || 130;
  const h = rect.height || 46;
  let x = clientX + 14;
  let y = clientY - h - 10;
  if (x + w + pad > window.innerWidth) x = clientX - w - 14;
  if (x < pad) x = pad;
  if (y < pad) y = clientY + 18;
  tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

function hideProfileChartTooltip() {
  if (!profileChartTooltipEl) return;
  profileChartTooltipEl.classList.remove('is-visible');
}

function renderProfileStats(stats, { animateBars = false } = {}) {
  if (els.statReadTotal) els.statReadTotal.textContent = String(stats.readTotal);
  if (els.statReadToday) els.statReadToday.textContent = `Сегодня: ${stats.readToday}`;
  if (els.statBookmarksTotal) els.statBookmarksTotal.textContent = String(state.bookmarks.length);
  if (els.statStreakDays) els.statStreakDays.textContent = String(stats.streakDays);
  if (els.statActiveDays) els.statActiveDays.textContent = `Активных дней: ${stats.activeDays}`;
  if (els.statReadingTime) els.statReadingTime.textContent = formatReadingTime(stats.totalMinutes);
  if (els.statTopTopicSub) {
    els.statTopTopicSub.textContent = stats.topTopicId ? `Чаще: ${topicLabel(stats.topTopicId)}` : 'Локальный подсчёт';
  }
  if (els.statWeekTotal) els.statWeekTotal.textContent = `${stats.weekTotal} за неделю`;

  if (els.profileActivityBars) {
    hideProfileChartTooltip();
    els.profileActivityBars.replaceChildren();
    const maxCount = Math.max(1, ...stats.last7Days.map((d) => d.count));
    const canAnimate = animateBars && !prefersReducedMotion();

    stats.last7Days.forEach((day, idx) => {
      const col = document.createElement('div');
      col.className = 'profile-bar-col' + (day.isToday ? ' is-today' : '');
      const countEl = document.createElement('span');
      countEl.className = 'profile-bar-count';
      countEl.textContent = day.count > 0 ? String(day.count) : '';
      const track = document.createElement('div');
      track.className = 'profile-bar-track';
      const fill = document.createElement('div');
      fill.className = 'profile-bar-fill';
      const targetHeight = day.count > 0 ? `${Math.max(12, Math.round((day.count / maxCount) * 100))}%` : '4%';
      fill.style.height = targetHeight;

      if (canAnimate && typeof fill.animate === 'function') {
        fill.animate(
          [
            { height: '0%', opacity: 0.35 },
            { height: targetHeight, opacity: 1 },
          ],
          {
            duration: 440,
            delay: idx * 45,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'both',
          }
        );
        if (day.count > 0 && typeof countEl.animate === 'function') {
          countEl.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 6px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 280,
              delay: idx * 45 + 180,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'both',
            }
          );
        }
      }

      track.appendChild(fill);
      const labelEl = document.createElement('span');
      labelEl.className = 'profile-bar-day';
      labelEl.textContent = day.label;
      col.append(countEl, track, labelEl);

      const showTip = (e) => {
        if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        const tip = getProfileChartTooltip();
        const dateEl = tip.querySelector('.profile-chart-tooltip-date');
        const valEl = tip.querySelector('.profile-chart-tooltip-val');
        if (dateEl) dateEl.textContent = day.isToday ? `Сегодня, ${day.label} (${day.dateShort})` : `${day.label}, ${day.dateShort}`;
        if (valEl) valEl.textContent = pluralizeArticles(day.count);
        tip.classList.add('is-visible');
        positionProfileChartTooltip(tip, e.clientX, e.clientY);
      };
      col.addEventListener('pointerenter', showTip);
      col.addEventListener('pointermove', showTip);
      col.addEventListener('pointerleave', hideProfileChartTooltip);

      els.profileActivityBars.appendChild(col);
    });

    els.profileActivityBars.onpointerleave = hideProfileChartTooltip;
  }
}

function renderProfileInterests(stats) {
  if (els.profileInterestsList) {
    els.profileInterestsList.replaceChildren();
    const selected = new Set(state.preferences.selectedTopics);
    for (const id of state.preferences.topicOrder) {
      const topic = state.topics.find((t) => t.id === id);
      if (!topic) continue;
      const isSelected = selected.has(id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'profile-interest-chip' + (isSelected ? ' is-active' : '');
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      const label = document.createElement('span');
      label.textContent = topic.label;
      btn.appendChild(label);
      const count = stats.topicCounts.get(id) || 0;
      if (count > 0) {
        const countEl = document.createElement('span');
        countEl.className = 'profile-interest-count';
        countEl.textContent = String(count);
        btn.appendChild(countEl);
      }
      btn.addEventListener('click', () => {
        haptic(8);
        const next = new Set(state.preferences.selectedTopics);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        state.preferences.selectedTopics = state.preferences.topicOrder.filter((tId) => next.has(tId));
        state.preferences.configured = true;
        savePreferences();
        state.sourcesDirty = true;
        renderPriorityList();
        renderSidebar();
        renderProfileView();
      });
      els.profileInterestsList.appendChild(btn);
    }
  }

  if (els.profileTopSources) {
    els.profileTopSources.replaceChildren();
    for (const [sourceName, count] of stats.topSources) {
      const row = document.createElement('div');
      row.className = 'profile-top-source-row';
      const nameEl = document.createElement('span');
      nameEl.textContent = sourceName;
      const countEl = document.createElement('span');
      countEl.className = 'profile-block-meta';
      countEl.textContent = `${count} просм.`;
      row.append(nameEl, countEl);
      els.profileTopSources.appendChild(row);
    }
  }
}

function createProfileArticleButton(item, metaText) {
  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'profile-fav-open';
  const titleEl = document.createElement('div');
  titleEl.className = 'profile-fav-title';
  titleEl.textContent = item.title || 'Без заголовка';
  const metaEl = document.createElement('div');
  metaEl.className = 'profile-fav-meta';
  metaEl.textContent = metaText;
  openBtn.append(titleEl, metaEl);
  openBtn.addEventListener('click', () => {
    openArticle(item, null, { fromHistory: true });
  });
  return openBtn;
}

function renderProfileFavorites() {
  if (!els.profileFavoritesList) return;
  if (els.profileFavoritesCount) {
    els.profileFavoritesCount.textContent = String(state.bookmarks.length);
  }
  if (els.profileFavSearch) {
    els.profileFavSearch.hidden = state.bookmarks.length < 4;
    if (state.bookmarks.length < 4 && state.favQuery) {
      state.favQuery = '';
      els.profileFavSearch.value = '';
    }
  }

  els.profileFavoritesList.replaceChildren();
  const q = state.favQuery.trim().toLowerCase();
  const list = q
    ? state.bookmarks.filter((b) =>
        `${b.title || ''} ${b.summary || ''} ${b.sourceName || ''}`.toLowerCase().includes(q)
      )
    : state.bookmarks;

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = q
      ? 'По запросу в избранном ничего не найдено.'
      : 'Сохраняйте статьи закладкой — они будут открываться здесь без интернета.';
    els.profileFavoritesList.appendChild(empty);
    return;
  }

  for (const bm of list) {
    const row = document.createElement('div');
    row.className = 'profile-fav-row';
    const dateText = bm.publishedAt ? formatRelativeTime(bm.publishedAt) : 'Сохранённая статья';
    const openBtn = createProfileArticleButton(bm, `${bm.sourceName || 'Источник'} · ${dateText}`);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'profile-fav-remove';
    delBtn.setAttribute('aria-label', 'Убрать из избранного');
    delBtn.appendChild(createSvgIcon('trash'));
    delBtn.addEventListener('click', () => {
      toggleBookmark(bm);
      renderFeed();
    });

    row.append(openBtn, delBtn);
    els.profileFavoritesList.appendChild(row);
  }
}

function renderProfileRecent() {
  if (!els.profileRecentList) return;
  const list = Array.isArray(state.history) ? state.history.slice(0, 6) : [];
  if (els.btnProfileHistoryAll) {
    els.btnProfileHistoryAll.hidden = !state.history || state.history.length === 0;
  }
  els.profileRecentList.replaceChildren();
  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = 'История чтения появится после первых открытых статей.';
    els.profileRecentList.appendChild(empty);
    return;
  }
  for (const entry of list) {
    const row = document.createElement('div');
    row.className = 'profile-fav-row';
    row.appendChild(
      createProfileArticleButton(
        entry,
        `${entry.sourceName || 'Источник'} · ${formatHistoryDateTime(entry.viewedAt)}`
      )
    );
    els.profileRecentList.appendChild(row);
  }
}

function renderProfileView({ animateBars = false } = {}) {
  if (!els.profileView) return;
  const stats = computeProfileStats();
  renderProfileHero(stats);
  renderProfileStats(stats, { animateBars });
  renderProfileInterests(stats);
  renderProfileFavorites();
  renderProfileRecent();
}

const CACHE_RING_RADIUS = 30;
const CACHE_RING_LENGTH = 2 * Math.PI * CACHE_RING_RADIUS;

function cacheRingOffset(percent) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  return CACHE_RING_LENGTH * (1 - clamped / 100);
}

function resetCacheRing() {
  const fill = els.profileCacheRingFill;
  if (!fill) return;
  fill.style.transition = 'none';
  fill.style.strokeDashoffset = String(CACHE_RING_LENGTH);
  if (els.profileCacheRingValue) els.profileCacheRingValue.textContent = '0%';
  els.profileCacheRing?.classList.add('is-empty');
  void fill.getBoundingClientRect();
  fill.style.transition = '';
}

function animateCacheRingValue(target) {
  const el = els.profileCacheRingValue;
  if (!el) return;
  const to = Math.round(Math.max(0, Math.min(100, Number(target) || 0)));
  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
    el.textContent = `${to}%`;
    return;
  }
  const started = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - started) / 900);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = `${Math.round(to * eased)}%`;
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function setCacheRing(percent, { animate = true } = {}) {
  const fill = els.profileCacheRingFill;
  if (!fill) return;
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  els.profileCacheRing?.classList.toggle('is-empty', clamped < 0.1);
  if (!animate || prefersReducedMotion()) {
    fill.style.transition = 'none';
    fill.style.strokeDashoffset = String(cacheRingOffset(clamped));
    if (els.profileCacheRingValue) els.profileCacheRingValue.textContent = `${Math.round(clamped)}%`;
    return;
  }
  fill.style.strokeDashoffset = String(cacheRingOffset(clamped));
  animateCacheRingValue(clamped);
}

async function refreshProfileCacheStats() {
  if (!window.LentaNative || !els.profileCacheMeta) return;
  try {
    const res = await fetch('/api/cache/stats');
    if (!res.ok) return;
    const stats = await res.json();
    const imgText = formatBytesMb(stats.imagesBytes);
    const artText = formatBytesMb(stats.articlesBytes);
    const imageLimit = Number(stats.maxImageMb) || 0;
    const articleLimit = Number(stats.maxArticleMb) || 0;
    const limitMb = imageLimit + articleLimit;
    const usedMb = ((Number(stats.imagesBytes) || 0) + (Number(stats.articlesBytes) || 0)) / (1024 * 1024);
    els.profileCacheMeta.textContent =
      `Медиа ${imgText} из ${imageLimit} МБ · Статьи ${artText} из ${articleLimit} МБ`;
    setCacheRing(limitMb > 0 ? (usedMb / limitMb) * 100 : 0);
    if (els.btnProfileClearCache) els.btnProfileClearCache.hidden = false;
  } catch { /* ignore */ }
}

function bindProfileEvents() {
  els.btnProfileEditName?.addEventListener('click', () => {
    if (!els.profileNameRow || !els.profileNameForm || !els.profileNameInput) return;
    els.profileNameRow.hidden = true;
    els.profileNameForm.hidden = false;
    els.profileNameInput.value = state.profile?.name || 'Читатель';
    els.profileNameInput.focus();
    els.profileNameInput.select();
  });

  els.profileNameForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const nextName = (els.profileNameInput?.value || '').trim().slice(0, 28) || 'Читатель';
    state.profile = { ...(state.profile || {}), name: nextName };
    saveJsonStorage(STORAGE_PROFILE, state.profile);
    if (els.profileNameForm) els.profileNameForm.hidden = true;
    if (els.profileNameRow) els.profileNameRow.hidden = false;
    renderProfileView();
  });

  els.profileFavSearch?.addEventListener('input', () => {
    state.favQuery = els.profileFavSearch.value;
    renderProfileFavorites();
  });

  els.btnProfileTopicsSettings?.addEventListener('click', () => {
    openSourcesSheet('topics');
  });

  els.btnProfileHistoryAll?.addEventListener('click', () => {
    openSourcesSheet('history');
  });

  els.btnProfileClearCache?.addEventListener('click', async () => {
    if (!window.LentaNative) return;
    haptic(10);
    els.btnProfileClearCache.disabled = true;
    try {
      const res = await fetch('/api/cache/clear', { method: 'POST' });
      if (res.ok) {
        await refreshProfileCacheStats();
        if (els.profileCacheMeta) {
          els.profileCacheMeta.textContent = 'Кэш изображений и статей очищен. Избранное и история сохранены.';
        }
      }
    } finally {
      els.btnProfileClearCache.disabled = false;
    }
  });
}

function initPullToRefresh() {
  const ptr = els.ptrIndicator;
  if (!ptr) return;
  let startX = 0;
  let startY = 0;
  let pulling = false;
  let locked = false;
  let readyHapticSent = false;
  let currentDist = 0;
  const TRIGGER_DIST = 62;
  const MAX_DIST = 82;

  const setProgress = (dist, { loading = false, transition = false } = {}) => {
    const p = Math.max(0, Math.min(1, dist / TRIGGER_DIST));
    ptr.style.transition = transition ? 'height 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease' : '';
    ptr.style.height = `${Math.round(dist)}px`;
    ptr.style.opacity = loading ? '1' : String(Math.min(1, p * 1.8));
    ptr.style.setProperty('--ptr-frame-offset', String(Math.round((1 - p) * 52)));
    ptr.style.setProperty('--ptr-head-opacity', String((0.25 + p * 0.75).toFixed(2)));
    ptr.style.setProperty('--ptr-line-offset', String(Math.round((1 - p) * 10)));
    ptr.classList.toggle('is-ready', !loading && p >= 1);
    ptr.classList.toggle('is-loading', loading);
  };

  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    if (
      state.ptrLoading
      || window.scrollY > 1
      || !els.readerSheet.hidden
      || !els.sourcesSheet.hidden
      || isSearchOpen()
      || state.activeTab === 'profile'
      || activeCardContext
    ) {
      locked = true;
      return;
    }
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    pulling = false;
    locked = false;
    readyHapticSent = false;
    currentDist = 0;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (locked || state.ptrLoading || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!pulling) {
      if (dy < -4 || Math.abs(dx) > Math.abs(dy) + 4 || window.scrollY > 1) {
        locked = true;
        return;
      }
      if (dy > 8) {
        pulling = true;
      } else {
        return;
      }
    }
    e.preventDefault();
    currentDist = Math.min(MAX_DIST, (dy - 8) * 0.48);
    if (currentDist >= TRIGGER_DIST && !readyHapticSent) {
      readyHapticSent = true;
      haptic(8);
    } else if (currentDist < TRIGGER_DIST) {
      readyHapticSent = false;
    }
    setProgress(currentDist, { loading: false, transition: false });
  }, { passive: false });

  const endPull = async () => {
    if (!pulling) {
      locked = false;
      return;
    }
    pulling = false;
    locked = false;
    if (currentDist >= TRIGGER_DIST && navigator.onLine) {
      state.ptrLoading = true;
      setProgress(52, { loading: true, transition: true });
      try {
        await Promise.all([
          fetchFeed(true),
          new Promise((resolve) => setTimeout(resolve, 600)),
        ]);
      } finally {
        state.ptrLoading = false;
        setProgress(0, { loading: false, transition: true });
      }
    } else {
      setProgress(0, { loading: false, transition: true });
    }
    currentDist = 0;
  };

  document.addEventListener('touchend', endPull, { passive: true });
  document.addEventListener('touchcancel', endPull, { passive: true });
}

function startApp() {
  initTheme();
  applyReaderFontSize(state.fontSize);
  updateFeedPrefsUi();
  bindEvents();
  initPullToRefresh();
  attachSwipeBack(els.readerSheet);
  attachReaderArticleSwipe();
  attachSwipeBack(els.sourcesSheet);
  registerServiceWorker();
  renderSourcesList();
  renderTopicSelect();
  renderSidebar();
  if (state.items.length) { if (state.updatedAt) updateFeedTimestamp(state.updatedAt); renderFeed(); }
  window.setInterval(() => { if (!document.hidden && navigator.onLine) fetchFeed(true); }, AUTO_REFRESH_MS);
  window.addEventListener('online', () => fetchFeed(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && navigator.onLine) {
      if (state.pendingAutoOtaReload && canApplyAutoOtaReload()) {
        state.pendingAutoOtaReload = false;
        applyWebOtaReload(state.pendingOtaWebVersion);
        return;
      }
      if (Date.now() - state.updatedAt > 60 * 1000) fetchFeed(true);
      runAutoOtaCheck({ minIntervalMs: 60 * 1000, allowImmediateReload: true });
    }
  });
  els.sourcesScroll?.addEventListener('scroll', () => closeAllTopicPickers(), { passive: true });
  document.querySelector('.sidebar-scroll')?.addEventListener('scroll', closeCursorContextMenu, { passive: true });
  window.addEventListener('resize', closeCursorContextMenu);
  els.btnSidebarMarkRead?.addEventListener('click', () => {
    const targets = getFilteredItems().filter((item) => item && !isItemRead(item));
    markItemsReadWithUndo(targets);
  });
  els.btnSidebarHideRead?.addEventListener('click', () => {
    haptic(8);
    state.preferences.hideRead = state.preferences.hideRead === false;
    savePreferences();
    updateFeedPrefsUi();
    renderSidebar();
    renderFeed();
  });
  els.btnSidebarAdd?.addEventListener('click', () => openSourcesSheet('sources'));
  els.btnSidebarManage?.addEventListener('click', openSourcesSheet);
  els.historySearchInput?.addEventListener('input', () => {
    state.historyQuery = els.historySearchInput.value;
    renderHistoryList();
  });
  els.btnHistoryClear?.addEventListener('click', clearHistory);
  bindProfileEvents();
  const TABS = ['priority', 'time', 'profile'];
  const tabButtons = [els.btnSortPriority, els.btnSortTime, els.btnTabProfile];
  if (els.btnSortPriority && els.btnSortTime && els.btnTabProfile) {
    const sortControl = document.getElementById('sort-control') || els.btnSortPriority.closest('.segmented-control');
    const segThumb = sortControl ? sortControl.querySelector('.seg-thumb') : null;
    const isMobileDock = () => window.innerWidth <= 767;
    const visibleTabs = () => (isMobileDock() ? TABS : ['priority', 'time']);

    const updateTabVisual = (tab) => {
      const segTab = !isMobileDock() && tab === 'profile' ? state.lastFeedTab : tab;
      if (sortControl) {
        sortControl.dataset.tab = segTab;
        sortControl.dataset.sort = segTab;
      }
      tabButtons.forEach((btn, idx) => {
        const active = TABS[idx] === segTab;
        btn?.classList.toggle('is-active', active);
        btn?.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      if (els.btnDesktopProfile) {
        const isProf = tab === 'profile';
        els.btnDesktopProfile.classList.toggle('is-active', isProf);
        els.btnDesktopProfile.setAttribute('aria-pressed', isProf ? 'true' : 'false');
      }
    };

    let tabRenderRaf = 0;

    const setMainTab = (tab) => {
      if (!TABS.includes(tab)) return;
      updateTabVisual(tab);
      if (state.activeTab === tab) return;
      const wasProfile = state.activeTab === 'profile';
      haptic(6);
      state.activeTab = tab;
      if (tabRenderRaf) {
        cancelAnimationFrame(tabRenderRaf);
        tabRenderRaf = 0;
      }

      if (tab === 'profile') {
        setSearchOpen(false, { clear: false });
        if (els.feedContainer) els.feedContainer.hidden = true;
        if (els.profileView) els.profileView.hidden = false;
        sortControl?.classList.remove('is-hidden-scroll');
        document.querySelector('.topbar')?.classList.remove('is-scrolled');
        renderProfileView({ animateBars: true });
        resetCacheRing();
        refreshProfileCacheStats();
        window.scrollTo({ top: 0, behavior: 'instant' });
        animatePanelEnter(els.profileView, { y: 12, duration: 220 });
      } else {
        hideProfileChartTooltip();
        state.lastFeedTab = tab;
        state.sortMode = tab;
        if (els.profileView) els.profileView.hidden = true;
        if (els.feedContainer) els.feedContainer.hidden = false;
        if (wasProfile) {
          if (state.pendingAutoOtaReload) {
            state.pendingAutoOtaReload = false;
            applyWebOtaReload(state.pendingOtaWebVersion);
            return;
          }
          if (state.sourcesDirty) {
            state.sourcesDirty = false;
            fetchFeed(true);
          }
          window.scrollTo({ top: 0, behavior: 'instant' });
          animatePanelEnter(els.feedContainer, { y: 10, duration: 200 });
        }
        tabRenderRaf = requestAnimationFrame(() => {
          tabRenderRaf = 0;
          if (state.activeTab !== 'profile') {
            renderSidebar();
            renderFeed({ animate: true });
          }
        });
      }
    };
    state.setMainTab = setMainTab;

    els.btnDesktopProfile?.addEventListener('click', () => {
      setMainTab(state.activeTab === 'profile' ? (state.lastFeedTab || 'priority') : 'profile');
    });

    updateTabVisual(state.activeTab);

    if (sortControl && segThumb) {
      let pointerActive = false;
      let startX = 0;
      let startOffset = 0;
      let maxOffset = 0;
      let stepOffset = 0;
      let currentOffset = 0;
      let moved = false;
      let activeList = TABS;
      let previewTab = state.activeTab;

      const clearSortPress = () => {
        sortControl.classList.remove('is-thumb-pressing');
        tabButtons.forEach((btn) => btn?.classList.remove('is-pressing'));
      };

      sortControl.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const pressedBtn = e.target instanceof Element ? e.target.closest('.seg-btn') : null;
        clearSortPress();
        if (pressedBtn) {
          pressedBtn.classList.add('is-pressing');
          if (pressedBtn.classList.contains('is-active')) {
            sortControl.classList.add('is-thumb-pressing');
          }
        }
        if (e.pointerType === 'mouse') return;
        activeList = visibleTabs();
        pointerActive = true;
        moved = false;
        const rect = sortControl.getBoundingClientRect();
        stepOffset = Math.max(1, (rect.width - 8) / activeList.length);
        maxOffset = stepOffset * (activeList.length - 1);
        const curTab = activeList.includes(state.activeTab) ? state.activeTab : activeList[0];
        const idx = Math.max(0, activeList.indexOf(curTab));
        startOffset = idx * stepOffset;
        currentOffset = startOffset;
        previewTab = curTab;
        startX = e.clientX;
        haptic(5);
        try { sortControl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      });

      sortControl.addEventListener('pointermove', (e) => {
        if (!pointerActive) return;
        const dx = e.clientX - startX;
        if (!moved && Math.abs(dx) >= 4) {
          moved = true;
          clearSortPress();
          sortControl.classList.add('is-dragging');
        }
        if (!moved) return;
        currentOffset = Math.max(0, Math.min(maxOffset, startOffset + dx));
        segThumb.style.transform = `translate3d(${currentOffset}px, 0, 0)`;
        const nextIdx = Math.max(0, Math.min(activeList.length - 1, Math.round(currentOffset / stepOffset)));
        const nextPreview = activeList[nextIdx];
        if (nextPreview !== previewTab) {
          previewTab = nextPreview;
          haptic(5);
          updateTabVisual(previewTab);
        }
      });

      const releaseSlider = (e) => {
        clearSortPress();
        if (!pointerActive) return;
        pointerActive = false;
        sortControl.classList.remove('is-dragging');
        segThumb.style.transform = '';
        try {
          if (sortControl.hasPointerCapture(e.pointerId)) {
            sortControl.releasePointerCapture(e.pointerId);
          }
        } catch { /* ignore */ }

        if (moved) {
          setMainTab(previewTab);
        } else {
          const rect = sortControl.getBoundingClientRect();
          const tapIdx = Math.max(0, Math.min(activeList.length - 1, Math.floor((e.clientX - rect.left) / (rect.width / activeList.length))));
          setMainTab(activeList[tapIdx]);
        }
      };

      sortControl.addEventListener('pointerup', releaseSlider);
      sortControl.addEventListener('pointercancel', releaseSlider);
      sortControl.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse' && !pointerActive) clearSortPress();
      });
    }

    tabButtons.forEach((btn, idx) => {
      btn?.addEventListener('click', (e) => {
        if (e.detail === 0 || isMobileDock() === false || !('PointerEvent' in window)) {
          setMainTab(TABS[idx]);
        }
      });
    });

    let lastScrollY = Math.max(0, window.scrollY);
    let upAnchorY = lastScrollY;
    let downAnchorY = lastScrollY;
    const topbarEl = document.querySelector('.topbar');
    const brandClusterEl = topbarEl?.querySelector('.brand-cluster');
    const topbarActionsEl = topbarEl?.querySelector('.topbar-actions');
    const mainPaneEl = document.querySelector('.main-pane');

    const syncSortControlHost = () => {
      if (!sortControl || !brandClusterEl || !mainPaneEl) return;
      if (isMobileDock()) {
        if (sortControl.parentElement !== mainPaneEl) mainPaneEl.appendChild(sortControl);
        if (els.btnRefresh && topbarActionsEl && els.btnRefresh.parentElement !== topbarActionsEl) {
          topbarActionsEl.appendChild(els.btnRefresh);
        }
      } else {
        if (sortControl.parentElement !== brandClusterEl) brandClusterEl.appendChild(sortControl);
        if (els.btnRefresh && els.btnRefresh.parentElement !== brandClusterEl) {
          brandClusterEl.appendChild(els.btnRefresh);
        }
      }
      updateTabVisual(state.activeTab);
      if (state.activeTab !== 'profile' && state.items.length && getFeedColumnCount() !== lastFeedColumnCount) {
        renderFeed();
      }
      if (!els.sourcesSheet.hidden) {
        showSettingsScreen(state.settingsSubscreen || (isDesktopSettings() ? 'topics' : null), { animate: false });
      }
    };
    syncSortControlHost();
    window.addEventListener('resize', syncSortControlHost, { passive: true });

    const syncTopbarScroll = (y) => {
      if (!topbarEl) return;
      topbarEl.classList.remove('is-hidden-scroll');
      if (isSearchOpen() || state.activeTab === 'profile' || y <= 14) {
        topbarEl.classList.remove('is-scrolled');
        upAnchorY = y;
        downAnchorY = y;
        return;
      }
      topbarEl.classList.add('is-scrolled');
    };
    syncTopbarScroll(lastScrollY);

    window.addEventListener('scroll', () => {
      closeAllCardMenus();
      const y = Math.max(0, window.scrollY);
      if (y > lastScrollY) {
        downAnchorY = y;
      } else if (y < lastScrollY) {
        upAnchorY = y;
      }
      syncTopbarScroll(y);
      if (sortControl && window.matchMedia('(max-width: 767px)').matches) {
        if (state.activeTab === 'profile' || y <= 20) {
          sortControl.classList.remove('is-hidden-scroll');
        } else if (y > 180 && y - upAnchorY >= 40) {
          sortControl.classList.add('is-hidden-scroll');
        } else if (downAnchorY - y >= 6) {
          sortControl.classList.remove('is-hidden-scroll');
        }
      }
      lastScrollY = y;
    }, { passive: true });
  }
  bindSettingsTabs();
  fetchFeed(false);
  bindOtaEvents();
  initOtaUpdater();
}
startApp();
