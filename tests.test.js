'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const {
  parseRssOrAtom,
  parseTelegramHtml,
  parseRedditJson,
  extractReadableArticle,
  normalizeSourceInput,
  isSafePublicUrl,
} = require('./parsers');

test('parseRssOrAtom parses RSS 2.0 with enclosure, HTML img and entity decoding', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0">
    <channel>
      <title>Test Feed</title>
      <item>
        <title><![CDATA[Новость &laquo;Тест&raquo;]]></title>
        <link>https://example.com/news/1</link>
        <pubDate>Sun, 06 Dec 2026 10:00:00 GMT</pubDate>
        <enclosure url="https://example.com/img/main.jpg?a=1&#038;b=2" type="image/jpeg" />
        <description><![CDATA[<p>Первый абзац текста.</p><img src="https://mc.yandex.ru/watch/123" /><img src="/relative.png" />]]></description>
      </item>
    </channel>
  </rss>`;

  const items = parseRssOrAtom(xml, { id: 'ex', name: 'Пример', url: 'https://example.com/rss' });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Новость «Тест»');
  assert.equal(items[0].image, 'https://example.com/img/main.jpg?a=1&b=2');
  assert.deepEqual(items[0].images, [
    'https://example.com/img/main.jpg?a=1&b=2',
    'https://example.com/relative.png',
  ]);
  assert.equal(items[0].paragraphs[0], 'Первый абзац текста.');
});

test('parseRssOrAtom parses Atom entries', () => {
  const atom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <title>Atom Feed</title>
    <entry>
      <title type="html"><![CDATA[Framework Laptop 12]]></title>
      <link rel="alternate" type="text/html" href="https://example.org/post-1" />
      <published>2026-12-06T09:00:00Z</published>
      <content type="html"><![CDATA[<img src="https://example.org/pic.jpg?q=90&#038;w=800" /><p>Windows is <em>fine</em>, and still works.</p>]]></content>
    </entry>
  </feed>`;

  const items = parseRssOrAtom(atom, { id: 'atom1', name: '', url: 'https://example.org/feed.xml' });
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceName, 'Atom Feed');
  assert.equal(items[0].link, 'https://example.org/post-1');
  assert.equal(items[0].image, 'https://example.org/pic.jpg?q=90&w=800');
  assert.deepEqual(items[0].paragraphs, [
    '![](https://example.org/pic.jpg?q=90&w=800)',
    'Windows is *fine*, and still works.',
  ]);
});

test('parseTelegramHtml extracts photo, channel avatar, clean text without tg-emoji, title and timestamp', () => {
  const html = `
  <div class="tgme_channel_info_header_title"><span dir="auto">Техноканал</span></div>
  <i class="tgme_page_photo_image"><img src="https://cdn4.telesco.pe/file/avatar.jpg" /></i>
  <div class="tgme_widget_message_wrap js-widget_message_wrap">
    <div class="tgme_widget_message" data-post="tech/42">
      <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.telesco.pe/file/photo1.jpg')"></a>
      <div class="tgme_widget_message_text js-message_text" dir="auto"><b>Новый релиз системы</b><br/><br/><tg-emoji><i>🔥</i></tg-emoji>Вышло крупное обновление с улучшениями.</div>
      <div class="tgme_widget_message_footer"><a class="tgme_widget_message_date"><time datetime="2026-12-06T11:11:25+00:00">11:11</time></a></div>
    </div>
  </div>`;

  const items = parseTelegramHtml(html, { id: 'tg_tech', name: '', handle: 'tech', url: 'https://t.me/s/tech' });
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceName, 'Техноканал');
  assert.equal(items[0].sourceAvatar, 'https://cdn4.telesco.pe/file/avatar.jpg');
  assert.equal(items[0].authorAvatar, 'https://cdn4.telesco.pe/file/avatar.jpg');
  assert.equal(items[0].title, 'Новый релиз системы');
  assert.equal(items[0].link, 'https://t.me/tech/42');
  assert.equal(items[0].image, 'https://cdn4.telesco.pe/file/photo1.jpg');
  assert.deepEqual(items[0].paragraphs, [
    '**Новый релиз системы**',
    'Вышло крупное обновление с улучшениями.',
  ]);
});

test('parseRedditJson extracts title, selftext, preview image and timestamp', () => {
  const payload = JSON.stringify({
    data: {
      children: [
        {
          data: {
            id: 'abc1',
            title: 'Local LLM benchmark',
            permalink: '/r/LocalLLaMA/comments/abc1/test/',
            selftext: 'First paragraph.\n\nSecond paragraph with **bold**.',
            created_utc: 1796560000,
            author: 'tester',
            subreddit_name_prefixed: 'r/LocalLLaMA',
            preview: { images: [{ source: { url: 'https://preview.redd.it/a.jpg?s=1&amp;w=800' } }] },
          },
        },
      ],
    },
  });
  const items = parseRedditJson(payload, { id: 'rd', name: 'LocalLLaMA', url: 'https://www.reddit.com/r/LocalLLaMA.json' });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Local LLM benchmark');
  assert.equal(items[0].image, 'https://preview.redd.it/a.jpg?s=1&w=800');
  assert.deepEqual(items[0].paragraphs, ['First paragraph.', 'Second paragraph with **bold**.']);
});

test('parseTelegramHtml avoids duplicating long single-paragraph lead in summary', () => {
  const longText = 'Длинное сообщение без точки в начале которое рассказывает про важное событие и продолжается дальше еще на несколько десятков слов чтобы проверить перенос.';
  const html = `
  <div class="tgme_widget_message_wrap">
    <div class="tgme_widget_message" data-post="chan/10">
      <div class="tgme_widget_message_text js-message_text">${longText}</div>
      <div class="tgme_widget_message_footer"><time datetime="2026-12-06T12:00:00Z"></time></div>
    </div>
  </div>`;

  const items = parseTelegramHtml(html, { id: 'tg_chan', name: 'Канал', handle: 'chan', url: 'https://t.me/s/chan' });
  assert.equal(items.length, 1);
  assert.ok(items[0].title.endsWith('…'));
  assert.ok(items[0].summary.startsWith('…'));
  assert.equal(items[0].paragraphs[0], longText);
});

test('extractReadableArticle keeps inline image order, extracts author avatar and excludes avatars from images', () => {
  const html = `
  <html>
    <head>
      <meta property="og:title" content="Заголовок статьи" />
      <meta property="og:image" content="https://news.test/hero.jpg" />
    </head>
    <body>
      <nav><p>Длинный пункт меню навигации который не должен попасть.</p></nav>
      <article>
        <img class="tm-user-info__userpic" src="https://habrastorage.org/getpro/habr/avatars/abc/123.jpg" width="48" height="48" />
        <p>Первый полноценный абзац статьи с полезной информацией для читателя.</p>
        <figure>
          <img src="/inline.webp" />
          <figcaption>Подпись графика</figcaption>
        </figure>
        <p>Коротко</p>
        <p>Второй полноценный абзац статьи с подробностями события.</p>
      </article>
    </body>
  </html>`;

  const parsed = extractReadableArticle(html, 'https://news.test/a/1');
  assert.equal(parsed.title, 'Заголовок статьи');
  assert.equal(parsed.authorAvatar, 'https://habrastorage.org/getpro/habr/avatars/abc/123.jpg');
  assert.deepEqual(parsed.paragraphs, [
    'Первый полноценный абзац статьи с полезной информацией для читателя.',
    '![Подпись графика](https://news.test/inline.webp)',
    'Второй полноценный абзац статьи с подробностями события.',
  ]);
  assert.deepEqual(parsed.images, [
    'https://news.test/hero.jpg',
    'https://news.test/inline.webp',
  ]);
});

test('normalizeSourceInput handles Telegram handles, URLs, RSS URLs and rejects unsafe targets', () => {
  const tg1 = normalizeSourceInput('@Rozetked', 'Rozetked');
  assert.equal(tg1.kind, 'telegram');
  assert.equal(tg1.url, 'https://t.me/s/rozetked');

  const tg2 = normalizeSourceInput('https://t.me/s/rbc_news');
  assert.equal(tg2.kind, 'telegram');
  assert.equal(tg2.handle, 'rbc_news');

  const rss = normalizeSourceInput('https://nplus1.ru/rss', 'N+1');
  assert.equal(rss.kind, 'rss');
  assert.equal(rss.url, 'https://nplus1.ru/rss');

  const rdSub = normalizeSourceInput('r/LocalLLaMA');
  assert.equal(rdSub.id, 'reddit_localllama');
  assert.equal(rdSub.name, 'r/LocalLLaMA');
  assert.match(rdSub.url, /^https:\/\/arctic-shift\.photon-reddit\.com\/api\/posts\/search\?subreddit=LocalLLaMA/);

  const rdRss = normalizeSourceInput('https://www.reddit.com/r/technology/.rss');
  assert.equal(rdRss.id, 'reddit_technology');
  assert.match(rdRss.url, /^https:\/\/arctic-shift\.photon-reddit\.com\/api\/posts\/search\?subreddit=technology/);

  const arcticParsed = parseRedditJson(
    JSON.stringify({
      data: [
        {
          id: 'arc1',
          title: 'Arctic Shift post',
          permalink: '/r/technology/comments/arc1/test/',
          selftext: 'Hello Arctic Shift.',
          created_utc: 1796643000,
          subreddit_name_prefixed: 'r/technology',
        },
      ],
    }),
    rdRss
  );
  assert.equal(arcticParsed.length, 1);
  assert.equal(arcticParsed[0].title, 'Arctic Shift post');
  assert.equal(arcticParsed[0].link, 'https://www.reddit.com/r/technology/comments/arc1/test/');

  assert.throws(() => normalizeSourceInput('http://127.0.0.1:8080/rss'));
  assert.throws(() => normalizeSourceInput('http://localhost/feed'));
  assert.equal(isSafePublicUrl('http://192.168.1.1/test'), false);
  assert.equal(isSafePublicUrl('https://habr.com/ru/rss/'), true);
});

test('HTTP server serves static shell, sources API, and blocks unsafe SSRF proxy requests', async () => {
  const tmpSources = path.join(os.tmpdir(), `sources-test-${Date.now()}.json`);
  process.env.SOURCES_PATH = tmpSources;
  delete require.cache[require.resolve('./server')];
  const { createAppServer } = require('./server');

  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /<title>Лента<\/title>/);

    const srcRes = await fetch(`${base}/api/sources`);
    assert.equal(srcRes.status, 200);
    const srcJson = await srcRes.json();
    assert.ok(Array.isArray(srcJson.sources) && srcJson.sources.length >= 5);

    const catalogRes = await fetch(base + '/api/catalog');
    assert.equal(catalogRes.status, 200);
    const catalogJson = await catalogRes.json();
    assert.ok(catalogJson.topics.some((topic) => topic.id === 'ai'));
    assert.ok(catalogJson.sources.some((s) => s.id === 'reddit_localllama' && s.url.includes('arctic-shift.photon-reddit.com')));

    const renameRes = await fetch(base + '/api/sources/reddit_localllama', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'LocalLLaMA Custom', topic: 'dev' }),
    });
    assert.equal(renameRes.status, 200);
    const renamed = (await renameRes.json()).sources.find((s) => s.id === 'reddit_localllama');
    assert.equal(renamed.name, 'LocalLLaMA Custom');
    assert.equal(renamed.topic, 'dev');

    const emptyFeedRes = await fetch(base + '/api/feed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources: [] }),
    });
    assert.equal(emptyFeedRes.status, 200);
    assert.deepEqual((await emptyFeedRes.json()).items, []);

    const enableRes = await fetch(base + '/api/sources/habr', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(enableRes.status, 200);
    assert.equal((await enableRes.json()).sources.find((source) => source.id === 'habr').enabled, true);

    const disableRes = await fetch(base + '/api/sources/habr', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(disableRes.status, 200);
    assert.equal((await disableRes.json()).sources.find((source) => source.id === 'habr').enabled, false);
    const crossOriginRes = await fetch(base + '/api/feed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example' },
      body: JSON.stringify({ sources: [] }),
    });
    assert.equal(crossOriginRes.status, 403);

    const wrongTypeRes = await fetch(base + '/api/feed', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    assert.equal(wrongTypeRes.status, 400);
    const imgSsrf = await fetch(`${base}/api/image?url=${encodeURIComponent('http://127.0.0.1:80/a.png')}`);
    assert.equal(imgSsrf.status, 400);

    const articleSsrf = await fetch(`${base}/api/article?url=${encodeURIComponent('http://localhost/secret')}`);
    assert.equal(articleSsrf.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (fs.existsSync(tmpSources)) fs.unlinkSync(tmpSources);
  }
});
