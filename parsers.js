'use strict';

const net = require('node:net');

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  deg: '°',
  bull: '•',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

function decodeHtmlEntities(text) {
  if (!text) return '';
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, entity) => {
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const code = parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (!Number.isNaN(code) && code > 0 && code <= 0x10ffff) {
        return String.fromCodePoint(code);
      }
      return full;
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
      ? NAMED_ENTITIES[lower]
      : full;
  });
}

function unwrapCdata(text) {
  if (!text) return '';
  return String(text)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .trim();
}

function getTagContent(xml, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const match = xml.match(re);
    if (match) {
      return decodeHtmlEntities(unwrapCdata(match[1]));
    }
  }
  return '';
}

function getAttr(tagString, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tagString.match(re);
  if (!m) return '';
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

function resolveUrl(raw, baseUrl) {
  if (!raw) return '';
  const cleaned = decodeHtmlEntities(raw).trim();
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('javascript:')) return '';
  try {
    const url = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.toString();
  } catch {
    return '';
  }
}

function isTrackerOrTinyImage(url) {
  const lower = url.toLowerCase();
  return (
    lower.includes('mc.yandex.ru') ||
    lower.includes('google-analytics.com') ||
    lower.includes('doubleclick.net') ||
    lower.includes('feeds.feedburner.com') ||
    lower.includes('/pixel.') ||
    lower.includes('1x1.') ||
    lower.endsWith('.svg')
  );
}

function isLikelyAvatarOrUiImage(tag, url) {
  const lowerUrl = (url || '').toLowerCase();
  if (
    /\/avatars?\/|\/userpics?\/|\/user_pics?\/|gravatar\.com\/avatar|avatars\.githubusercontent\.com|avatars\.redd\.it|t\.me\/i\/userpic|\/badges?\/|\/icons?\/|favicon|\/s2\/favicons|\/emoji|\/reactions?\//i.test(lowerUrl) ||
    /(?:^|[/_?&=.-])(?:avatar|userpic|profile[-_]?pic)(?:[/_?&=.-]|$)/i.test(lowerUrl)
  ) {
    return true;
  }
  if (tag) {
    const cls = getAttr(tag, 'class');
    const id = getAttr(tag, 'id');
    const alt = getAttr(tag, 'alt');
    if (/(?:avatar|userpic|user-pic|user_pic|author-img|author_img|profile-img|tm-user-info|badge|emoji|sticker|favicon|karma)/i.test(`${cls} ${id} ${alt}`)) {
      return true;
    }
    const wStr = getAttr(tag, 'width').trim();
    const hStr = getAttr(tag, 'height').trim();
    const w = /^\d+$/.test(wStr) ? Number(wStr) : 0;
    const h = /^\d+$/.test(hStr) ? Number(hStr) : 0;
    if ((w > 0 && w <= 96) || (h > 0 && h <= 96)) {
      return true;
    }
  }
  return false;
}

function getImgSrcFromTag(tag, baseUrl) {
  const src = getAttr(tag, 'src') || getAttr(tag, 'data-src') || getAttr(tag, 'data-original');
  return resolveUrl(src, baseUrl);
}

function extractAvatarFromHtml(html, baseUrl) {
  if (!html) return '';
  const imgRe = /<img\b[^>]*>/gi;
  let m;
  while ((m = imgRe.exec(html)) !== null) {
    const tag = m[0];
    const resolved = getImgSrcFromTag(tag, baseUrl);
    if (!resolved || isTrackerOrTinyImage(resolved)) continue;
    const cls = `${getAttr(tag, 'class')} ${getAttr(tag, 'alt')} ${getAttr(tag, 'id')}`;
    const isAvatarUrl = /\/avatars?\/|\/userpics?\/|gravatar\.com\/avatar|avatars\.githubusercontent\.com|avatars\.redd\.it|t\.me\/i\/userpic/i.test(resolved);
    const isAvatarTag = /(?:avatar|userpic|user-pic|user_pic|tm-user-info|author|profile)/i.test(cls);
    if (isAvatarUrl || isAvatarTag) {
      return resolved;
    }
  }
  return '';
}

function extractImagesFromHtml(html, baseUrl) {
  const found = [];
  if (!html) return found;
  const imgRe = /<img\b[^>]*>/gi;
  let m;
  while ((m = imgRe.exec(html)) !== null) {
    const tag = m[0];
    const resolved = getImgSrcFromTag(tag, baseUrl);
    if (resolved && !isTrackerOrTinyImage(resolved) && !isLikelyAvatarOrUiImage(tag, resolved) && !found.includes(resolved)) {
      found.push(resolved);
    }
  }
  return found;
}

function extractFeedImages(blockXml, htmlBody, baseUrl) {
  const images = [];
  const pushImg = (raw, tag = '') => {
    const url = resolveUrl(raw, baseUrl);
    if (url && !isTrackerOrTinyImage(url) && !isLikelyAvatarOrUiImage(tag, url) && !images.includes(url)) {
      images.push(url);
    }
  };

  const mediaRe = /<(?:media:content|media:thumbnail|enclosure)\b[^>]*>/gi;
  let m;
  while ((m = mediaRe.exec(blockXml)) !== null) {
    const tag = m[0];
    const type = getAttr(tag, 'type').toLowerCase();
    const medium = getAttr(tag, 'medium').toLowerCase();
    const url = getAttr(tag, 'url');
    if (!url) continue;
    const looksLikeImage =
      type.startsWith('image/') ||
      medium === 'image' ||
      /\.(jpe?g|png|webp|avif|gif)(\?|$)/i.test(url) ||
      /^<media:thumbnail/i.test(tag);
    if (looksLikeImage) {
      pushImg(url, tag);
    }
  }

  for (const imgUrl of extractImagesFromHtml(htmlBody, baseUrl)) {
    pushImg(imgUrl);
  }
  return images;
}

function stripMarkdown(text) {
  if (!text) return '';
  return String(text)
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/gi, '')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z0-9_-]*\n?/gi, '').trim())
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, '$1')
    .replace(/(\*\*|__)([^\n]+?)\1/g, '$2')
    .replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s.,!?:;)]|$)/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[-*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlInlineToMarkdown(html, baseUrl = '') {
  if (!html) return '';
  let out = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<tg-emoji\b[^>]*>[\s\S]*?<\/tg-emoji>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n');

  out = out.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, attrs, inner) => {
    const href = resolveUrl(getAttr(`<a ${attrs}>`, 'href'), baseUrl);
    const label = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!href || !label) return label;
    if (label === href) return href;
    return `[${label}](${href})`;
  });

  out = out.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const code = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    return code ? `\`${code}\`` : '';
  });

  out = out.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => {
    const val = inner.replace(/<[^>]+>/g, '').trim();
    return val ? `**${val}**` : '';
  });

  out = out.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => {
    const val = inner.replace(/<[^>]+>/g, '').trim();
    return val ? `*${val}*` : '';
  });

  out = decodeHtmlEntities(out.replace(/<[^>]+>/g, ' '))
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1');

  return out.trim();
}

function formatMarkdownImage(url, altRaw) {
  const safeUrl = String(url || '').replace(/[()\s]/g, (ch) => encodeURIComponent(ch));
  const safeAlt = String(altRaw || '').replace(/[\r\n\[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `![${safeAlt}](${safeUrl})`;
}

function htmlToParagraphs(html, baseUrl = '') {
  if (!html) return [];
  const codeBlocks = [];
  const imgBlocks = [];
  const pushImgToken = (url, caption) => {
    if (!url || isTrackerOrTinyImage(url)) return '';
    const token = `\n@@IMG_BLOCK_${imgBlocks.length}@@\n`;
    imgBlocks.push(formatMarkdownImage(url, caption));
    return token;
  };

  let work = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<tg-emoji\b[^>]*>[\s\S]*?<\/tg-emoji>/gi, '')
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
      const code = decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
        .replace(/\u00a0/g, ' ')
        .trim();
      if (!code) return '';
      const token = `\n@@CODE_BLOCK_${codeBlocks.length}@@\n`;
      codeBlocks.push(`\`\`\`\n${code}\n\`\`\``);
      return token;
    })
    .replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (_, inner) => {
      const imgMatch = inner.match(/<img\b[^>]*>/i);
      if (!imgMatch) return inner;
      const resolved = getImgSrcFromTag(imgMatch[0], baseUrl);
      if (!resolved || isLikelyAvatarOrUiImage(imgMatch[0], resolved)) return '';
      const capMatch = inner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
      const caption = capMatch
        ? cleanTitle(capMatch[1])
        : cleanTitle(getAttr(imgMatch[0], 'alt') || '');
      return pushImgToken(resolved, caption);
    })
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const resolved = getImgSrcFromTag(tag, baseUrl);
      if (!resolved || isLikelyAvatarOrUiImage(tag, resolved)) return '';
      return pushImgToken(resolved, cleanTitle(getAttr(tag, 'alt') || ''));
    })
    .replace(/<h([1-2])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, _lvl, inner) => `\n## ${htmlInlineToMarkdown(inner, baseUrl)}\n`)
    .replace(/<h([3-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, _lvl, inner) => `\n### ${htmlInlineToMarkdown(inner, baseUrl)}\n`)
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => `\n> ${htmlInlineToMarkdown(inner, baseUrl)}\n`)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${htmlInlineToMarkdown(inner, baseUrl)}\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|figcaption|tr)>/gi, '\n');

  const lines = work
    .split(/\n+/)
    .map((rawLine) => {
      const trimmed = rawLine.trim();
      const cbMatch = trimmed.match(/^@@CODE_BLOCK_(\d+)@@$/);
      if (cbMatch) return codeBlocks[Number(cbMatch[1])] || '';
      const imgMatch = trimmed.match(/^@@IMG_BLOCK_(\d+)@@$/);
      if (imgMatch) return imgBlocks[Number(imgMatch[1])] || '';
      if (/^(?:##|###|>|-)\s/.test(trimmed)) return trimmed;
      return htmlInlineToMarkdown(trimmed, baseUrl);
    })
    .filter((line) => line && line !== '##' && line !== '###' && line !== '>' && line !== '-');

  return lines;
}

function cleanTitle(raw) {
  return decodeHtmlEntities(unwrapCdata(raw))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTimestamp(raw) {
  if (!raw) return 0;
  const ms = Date.parse(raw.trim());
  return Number.isNaN(ms) ? 0 : ms;
}

function parseAtomLink(blockXml, baseUrl) {
  const linkRe = /<link\b[^>]*>/gi;
  let fallback = '';
  let m;
  while ((m = linkRe.exec(blockXml)) !== null) {
    const tag = m[0];
    const href = getAttr(tag, 'href');
    if (!href) continue;
    const rel = getAttr(tag, 'rel').toLowerCase();
    const type = getAttr(tag, 'type').toLowerCase();
    if ((!rel || rel === 'alternate') && (!type || type.includes('html'))) {
      return resolveUrl(href, baseUrl);
    }
    if (!fallback) fallback = resolveUrl(href, baseUrl);
  }
  return fallback;
}

function parseRssOrAtom(xml, source) {
  const isAtom = /<feed\b[^>]*>/i.test(xml) && /<entry[\s>]/i.test(xml);
  const itemRe = isAtom
    ? /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi
    : /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;

  const headerXml = xml.split(/<(?:item|entry)[\s>]/i)[0] || '';
  const feedTitle = cleanTitle(getTagContent(headerXml, ['title']));
  const sourceName = source.name || feedTitle || source.url;

  const feedImgBlock = getTagContent(headerXml, ['image']);
  const itunesImgMatch = headerXml.match(/<itunes:image\b[^>]*>/i);
  const rawFeedAvatar =
    getTagContent(feedImgBlock, ['url']) ||
    getTagContent(headerXml, ['icon', 'logo']) ||
    (itunesImgMatch ? getAttr(itunesImgMatch[0], 'href') : '');
  const sourceAvatarResolved = resolveUrl(rawFeedAvatar, source.url);
  const sourceAvatar =
    sourceAvatarResolved && !isTrackerOrTinyImage(sourceAvatarResolved) ? sourceAvatarResolved : '';

  const items = [];
  let match;
  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[0];
    const title = cleanTitle(getTagContent(block, ['title']));
    let link = isAtom
      ? parseAtomLink(block, source.url)
      : resolveUrl(getTagContent(block, ['link', 'guid']), source.url);
    if (!link && !isAtom) {
      link = parseAtomLink(block, source.url);
    }

    const bodyHtml = isAtom
      ? getTagContent(block, ['content', 'summary'])
      : getTagContent(block, ['content:encoded', 'description', 'summary']);
    const summaryHtml = getTagContent(block, ['description', 'summary']);

    const paragraphs = htmlToParagraphs(bodyHtml || summaryHtml, link || source.url);
    const summaryParagraphs = htmlToParagraphs(summaryHtml, link || source.url);
    const snippetSource = stripMarkdown(summaryParagraphs.join(' ') || paragraphs.join(' '));
    const summary =
      snippetSource.length > 220
        ? `${snippetSource.slice(0, 217).trimEnd()}…`
        : snippetSource;

    const images = extractFeedImages(block, `${bodyHtml}\n${summaryHtml}`, link || source.url);
    const authorAvatar = extractAvatarFromHtml(`${bodyHtml}\n${summaryHtml}`, link || source.url);
    const dateRaw = getTagContent(block, [
      'pubDate',
      'published',
      'updated',
      'dc:date',
      'date',
    ]);
    const publishedAt = parseTimestamp(dateRaw) || Date.now();
    const author = cleanTitle(
      getTagContent(block, ['dc:creator', 'author'])
    ).replace(/<[^>]+>/g, '').trim();

    if (!title && paragraphs.length === 0) continue;

    items.push({
      id: `${source.id}:${link || title}:${publishedAt}`,
      title: title || paragraphs[0].slice(0, 100),
      summary: summary === title ? '' : summary,
      paragraphs,
      link,
      image: images[0] || '',
      images,
      publishedAt,
      author,
      authorAvatar,
      sourceAvatar,
      sourceId: source.id,
      sourceName,
      sourceKind: 'rss',
    });
  }

  return items;
}

function splitBalancedMessageWraps(html) {
  const chunks = html.split('<div class="tgme_widget_message_wrap');
  return chunks.slice(1);
}

function extractTelegramTextHtml(chunk) {
  const marker = 'class="tgme_widget_message_text';
  const idx = chunk.indexOf(marker);
  if (idx === -1) return '';
  const openEnd = chunk.indexOf('>', idx);
  if (openEnd === -1) return '';
  const rest = chunk.slice(openEnd + 1);
  const stopMarkers = [
    '<div class="media_not_supported_cont',
    '<div class="tgme_widget_message_reactions',
    '<div class="tgme_widget_message_footer',
    '<a class="tgme_widget_message_link_preview',
  ];
  let endPos = rest.length;
  for (const stop of stopMarkers) {
    const pos = rest.indexOf(stop);
    if (pos !== -1 && pos < endPos) endPos = pos;
  }
  // Remove trailing closing divs belonging to message_text wrapper
  return rest.slice(0, endPos);
}

function deriveTitleAndBody(paragraphs) {
  if (paragraphs.length === 0) return { title: '', body: [] };
  const firstPlain = stripMarkdown(paragraphs[0]);
  if (firstPlain.length <= 130 && paragraphs.length > 1) {
    return { title: firstPlain, body: paragraphs.slice(1) };
  }
  const sentenceMatch = firstPlain.match(/^(.{15,120}?[.!?])(?:\s+|$)/);
  if (sentenceMatch) {
    const title = sentenceMatch[1].trim();
    const remainder = firstPlain.slice(sentenceMatch[0].length).trim();
    const body = remainder ? [remainder, ...paragraphs.slice(1)] : paragraphs.slice(1);
    return { title, body };
  }
  if (firstPlain.length > 130) {
    const slice = firstPlain.slice(0, 118);
    const cutAt = slice.lastIndexOf(' ');
    const splitPos = cutAt > 40 ? cutAt : 118;
    const title = `${firstPlain.slice(0, splitPos).trimEnd()}…`;
    const rest = firstPlain.slice(splitPos).trim();
    const body = rest ? [`…${rest}`, ...paragraphs.slice(1)] : paragraphs.slice(1);
    return { title, body };
  }
  return { title: firstPlain, body: [] };
}

function parseTelegramHtml(html, source) {
  const ownerMatch = html.match(
    /<div class="tgme_channel_info_header_title"[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/i
  ) || html.match(
    /<a class="tgme_widget_message_owner_name"[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/i
  );
  const detectedName = ownerMatch ? cleanTitle(ownerMatch[1]) : '';
  const sourceName = source.name || detectedName || `@${source.handle || 'telegram'}`;

  const pageAvatarMatch =
    html.match(/<i[^>]*class="[^"]*tgme_page_photo_image[^"]*"[^>]*>\s*<img\b([^>]*)>/i) ||
    html.match(/<img\b([^>]*class="[^"]*tgme_page_photo_image[^"]*"[^>]*)>/i) ||
    html.match(/<i[^>]*class="[^"]*tgme_widget_message_user_photo[^"]*"[^>]*>\s*<img\b([^>]*)>/i);
  const rawAvatarUrl = pageAvatarMatch ? getImgSrcFromTag(`<img ${pageAvatarMatch[1]}>`, 'https://t.me') : '';
  const sourceAvatar = rawAvatarUrl && !isTrackerOrTinyImage(rawAvatarUrl) ? rawAvatarUrl : '';

  const chunks = splitBalancedMessageWraps(html);
  const items = [];

  for (const chunk of chunks) {
    const postMatch = chunk.match(/data-post="([^"]+)"/i);
    if (!postMatch) continue;
    const postSlug = postMatch[1];
    const link = `https://t.me/${postSlug}`;

    const timeMatch = chunk.match(/<time\b[^>]*datetime="([^"]+)"/i);
    const publishedAt = parseTimestamp(timeMatch ? timeMatch[1] : '') || 0;
    if (!publishedAt) continue;

    const images = [];
    const bgRe = /(?:tgme_widget_message_photo_wrap|tgme_widget_message_video_thumb|link_preview_image)[^>]*style="[^"]*background-image:\s*url\(['"]?([^'")]+)['"]?\)/gi;
    let m;
    while ((m = bgRe.exec(chunk)) !== null) {
      const resolved = resolveUrl(m[1], 'https://t.me');
      if (resolved && !images.includes(resolved)) {
        images.push(resolved);
      }
    }

    const msgAvatarMatch = chunk.match(/<i[^>]*class="[^"]*tgme_widget_message_user_photo[^"]*"[^>]*>\s*<img\b([^>]*)>/i);
    const msgAvatarUrl = msgAvatarMatch ? getImgSrcFromTag(`<img ${msgAvatarMatch[1]}>`, 'https://t.me') : '';
    const itemAvatar = (msgAvatarUrl && !isTrackerOrTinyImage(msgAvatarUrl) ? msgAvatarUrl : '') || sourceAvatar;

    const textHtml = extractTelegramTextHtml(chunk);
    const paragraphs = htmlToParagraphs(textHtml, 'https://t.me');

    if (paragraphs.length === 0 && images.length === 0) continue;

    const { title, body } = deriveTitleAndBody(paragraphs);
    const summaryText = stripMarkdown(body.join(' '));
    const summary =
      summaryText.length > 220
        ? `${summaryText.slice(0, 217).trimEnd()}…`
        : summaryText;

    items.push({
      id: `${source.id}:${postSlug}`,
      title: title || `Пост ${sourceName}`,
      summary,
      paragraphs: paragraphs.length > 0 ? paragraphs : [],
      link,
      image: images[0] || '',
      images,
      publishedAt,
      author: sourceName,
      authorAvatar: itemAvatar,
      sourceAvatar: itemAvatar,
      sourceId: source.id,
      sourceName,
      sourceKind: 'telegram',
    });
  }

  return items;
}

function extractReadableArticle(html, pageUrl) {
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  const articleTitle = cleanTitle((ogTitle && ogTitle[1]) || (titleTag && titleTag[1]) || '');

  const stripped = String(html)
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, '');

  const articleMatch =
    stripped.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
    stripped.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const targetHtml = articleMatch ? articleMatch[1] : stripped;
  const authorAvatar = extractAvatarFromHtml(targetHtml, pageUrl) || extractAvatarFromHtml(stripped, pageUrl);

  const paragraphs = [];
  const inlineImages = [];
  const pushInlineImg = (tag, captionOverride = '') => {
    const resolved = getImgSrcFromTag(tag, pageUrl);
    if (!resolved || isTrackerOrTinyImage(resolved) || isLikelyAvatarOrUiImage(tag, resolved)) return;
    if (authorAvatar && resolved === authorAvatar) return;
    if (!inlineImages.includes(resolved)) inlineImages.push(resolved);
    const caption = captionOverride || cleanTitle(getAttr(tag, 'alt') || '');
    const md = formatMarkdownImage(resolved, caption);
    if (!paragraphs.includes(md)) paragraphs.push(md);
  };

  const blockRe = /<figure\b[^>]*>([\s\S]*?)<\/figure>|<(pre|p|h1|h2|h3|h4|blockquote|li)\b[^>]*>([\s\S]*?)<\/\2>|<img\b[^>]*>/gi;
  let m;
  while ((m = blockRe.exec(targetHtml)) !== null) {
    if (m[1] !== undefined) {
      const figInner = m[1];
      const imgMatch = figInner.match(/<img\b[^>]*>/i);
      if (imgMatch) {
        const capMatch = figInner.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
        const caption = capMatch ? cleanTitle(capMatch[1]) : '';
        pushInlineImg(imgMatch[0], caption);
      }
      continue;
    }

    if (!m[2]) {
      pushInlineImg(m[0]);
      continue;
    }

    const tag = m[2].toLowerCase();
    const inner = m[3];
    if (tag === 'p') {
      const nestedImgs = inner.match(/<img\b[^>]*>/gi) || [];
      for (const imgTag of nestedImgs) pushInlineImg(imgTag);
    }

    let formatted = '';
    if (tag === 'pre') {
      const code = decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
        .replace(/\u00a0/g, ' ')
        .trim();
      if (code.length >= 4) formatted = `\`\`\`\n${code}\n\`\`\``;
    } else {
      const line = htmlInlineToMarkdown(inner, pageUrl);
      if (tag === 'h1' || tag === 'h2') {
        const plainHeading = stripMarkdown(line);
        if (line.length >= 3 && plainHeading !== articleTitle) formatted = `## ${line}`;
      } else if (tag === 'h3' || tag === 'h4') {
        if (line.length >= 3) formatted = `### ${line}`;
      } else if (tag === 'blockquote') {
        if (line.length >= 10) formatted = `> ${line}`;
      } else if (tag === 'li') {
        if (line.length >= 8) formatted = `- ${line}`;
      } else if (line.length >= 25) {
        formatted = line;
      }
    }
    if (formatted && !paragraphs.includes(formatted)) {
      paragraphs.push(formatted);
    }
  }

  const images = [];
  if (ogImage) {
    const resolvedOg = resolveUrl(ogImage[1], pageUrl);
    if (resolvedOg && !isTrackerOrTinyImage(resolvedOg) && !isLikelyAvatarOrUiImage('', resolvedOg)) {
      images.push(resolvedOg);
    }
  }
  for (const imgUrl of inlineImages) {
    if (!images.includes(imgUrl)) images.push(imgUrl);
  }

  return {
    title: articleTitle,
    authorAvatar,
    paragraphs: paragraphs.slice(0, 140),
    images: images.slice(0, 20),
  };
}

function parseRedditJson(jsonText, source) {
  let payload;
  try {
    payload = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const children = Array.isArray(payload?.data?.children)
    ? payload.data.children
    : Array.isArray(payload?.data)
      ? payload.data
      : null;
  if (!children) return [];

  const items = [];
  for (const entry of children) {
    const d = entry?.data && typeof entry.data === 'object' ? entry.data : entry;
    if (!d || d.stickied) continue;
    const title = cleanTitle(d.title || '');
    const link = d.permalink ? `https://www.reddit.com${d.permalink}` : resolveUrl(d.url, source.url);
    const rawSelf = String(d.selftext || '').trim();
    const selftext = rawSelf === '[removed]' || rawSelf === '[deleted]' ? '' : rawSelf;
    const paragraphs = selftext
      ? selftext.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
      : [];
    const images = [];
    const previewUrl = d.preview?.images?.[0]?.source?.url;
    if (previewUrl) {
      const resolvedPrev = resolveUrl(decodeHtmlEntities(previewUrl), source.url);
      if (resolvedPrev && !isLikelyAvatarOrUiImage('', resolvedPrev)) images.push(resolvedPrev);
    }
    if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(d.url || '')) {
      const direct = resolveUrl(d.url, source.url);
      if (direct && !isLikelyAvatarOrUiImage('', direct) && !images.includes(direct)) images.push(direct);
    }
    if (d.is_gallery && d.media_metadata && typeof d.media_metadata === 'object') {
      for (const media of Object.values(d.media_metadata)) {
        const galleryUrl = media?.s?.u ? resolveUrl(decodeHtmlEntities(media.s.u), source.url) : '';
        if (galleryUrl && !images.includes(galleryUrl)) images.push(galleryUrl);
      }
    }
    const rawSrIcon = d.sr_detail?.community_icon || d.sr_detail?.icon_img || '';
    const sourceAvatar = rawSrIcon ? resolveUrl(decodeHtmlEntities(rawSrIcon), source.url) : '';
    const snippet = stripMarkdown(paragraphs.join(' '));
    const summary = snippet.length > 220 ? `${snippet.slice(0, 217).trimEnd()}…` : snippet;
    items.push({
      id: `${source.id}:${d.id || link}`,
      title: title || 'Пост Reddit',
      summary,
      paragraphs,
      link,
      image: images[0] || '',
      images,
      publishedAt: d.created_utc ? d.created_utc * 1000 : Date.now(),
      author: d.author ? `u/${d.author}` : '',
      authorAvatar: '',
      sourceAvatar,
      sourceId: source.id,
      sourceName: source.name || d.subreddit_name_prefixed || 'Reddit',
      sourceKind: 'rss',
    });
  }
  return items;
}

function normalizeSourceInput(rawInput, customName) {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    throw new Error('Укажите ссылку на RSS или имя Telegram-канала');
  }

  // Telegram handle: @channel, t.me/channel, https://t.me/s/channel
  const tgHandleMatch = raw.match(/^@([a-zA-Z0-9_]{4,})$/);
  const tgUrlMatch = raw.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,})(?:\/.*)?$/i);
  if (tgHandleMatch || tgUrlMatch) {
    const handle = (tgHandleMatch ? tgHandleMatch[1] : tgUrlMatch[1]).toLowerCase();
    return {
      id: `tg_${handle}`,
      name: (customName || '').trim(),
      kind: 'telegram',
      handle,
      url: `https://t.me/s/${handle}`,
      enabled: true,
    };
  }

  // Subreddit via Arctic Shift (Reddit .rss / .json endpoints return 429/403 without auth)
  const redditMatch = raw.match(
    /^(?:\/?r\/|(?:https?:\/\/)?(?:www\.|old\.|new\.|sh\.)?reddit\.com\/r\/)([a-zA-Z0-9_]{2,})(?:\/(?:hot|new|top|rising)?(?:\/?\.(?:rss|json))?|\.(?:rss|json)|\/)?(?:\?.*)?$/i
  );
  if (redditMatch) {
    const sub = redditMatch[1];
    return {
      id: `reddit_${sub.toLowerCase()}`,
      name: (customName || '').trim() || `r/${sub}`,
      kind: 'rss',
      url: `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(sub)}&limit=35&sort=desc`,
      enabled: true,
    };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error('Некорректный адрес RSS или Telegram-канала');
  }

  if (!isSafePublicUrl(parsedUrl.toString())) {
    throw new Error('Разрешены только публичные HTTP и HTTPS адреса');
  }

  const idSlug = parsedUrl.hostname.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '_');
  const hash = Math.abs(
    Array.from(parsedUrl.toString()).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 0)
  ).toString(36);

  return {
    id: `rss_${idSlug}_${hash}`,
    name: (customName || '').trim(),
    kind: 'rss',
    url: parsedUrl.toString(),
    enabled: true,
  };
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('fc') || norm.startsWith('fd') || norm.startsWith('fe80:')) return true;
    if (norm.startsWith('::ffff:')) return isPrivateIp(norm.slice(7));
    return false;
  }
  return true;
}

function isSafePublicUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '[::1]'
    ) {
      return false;
    }
    if (net.isIP(host) && isPrivateIp(host)) return false;
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  decodeHtmlEntities,
  stripMarkdown,
  htmlToParagraphs,
  parseRssOrAtom,
  parseTelegramHtml,
  parseRedditJson,
  extractReadableArticle,
  normalizeSourceInput,
  isPrivateIp,
  isSafePublicUrl,
};
