import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';
import sharp from 'sharp';
import { extractYouTubeId, normalizeSeoSettings } from './sync.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const IMG_W = 800;
const IMG_H = 450;
const HOME_PAGE_SIZE = 12;
const RUPIAH_FMT = new Intl.NumberFormat('id-ID');

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cssEsc(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function rupiah(n) {
  return `Rp ${RUPIAH_FMT.format(Number(n) || 0)}`;
}

function assetUrl(relPath, assetVersions) {
  const ver = assetVersions?.get(relPath);
  return ver ? `${relPath}?v=${ver}` : relPath;
}

function imgSrc(img, assetVersions) {
  return /^https?:\/\//i.test(img) ? img : assetUrl(`/assets/images/${img}`, assetVersions);
}

function formatDateShort(iso) {
  try {
    const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    });
  } catch {
    return iso;
  }
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

function isIsoDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));
}

function toRfc822Date(isoDate) {
  const clean = isIsoDate(isoDate) ? `${isoDate}T00:00:00Z` : String(isoDate ?? '');
  const d = new Date(clean);
  return Number.isNaN(d.getTime()) ? new Date().toUTCString() : d.toUTCString();
}

function canonicalImgUrl(config, img) {
  return /^https?:\/\//i.test(img) ? img : `${config.siteUrl}/assets/images/${img}`;
}

function inferImageMime(url) {
  const clean = String(url ?? '').split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.png')) return 'image/png';
  return '';
}

export function formatReviewTitle(template, article, catName, config) {
  const product = String(article?.productName || article?.title || '').trim();
  const brand = String(article?.brand || '').trim();
  const site = String(config?.siteName || 'Review').trim();
  const fallback = `${product}: Review Ringkas, Harga & Plus-Minus — ${site}`;
  const rawTpl = String(template || '').trim();
  if (!rawTpl) return fallback;
  const rendered = rawTpl
    .replace(/\{product\}/g, product)
    .replace(/\{brand\}/g, brand)
    .replace(/\{category\}/g, String(catName || article?.category || '').trim())
    .replace(/\{site\}/g, site)
    .replace(/\s+/g, ' ')
    .trim();
  if (!rendered || (product && !rendered.toLowerCase().includes(product.toLowerCase()))) {
    return fallback;
  }
  return rendered;
}

export function buildRobotsTxt(siteUrl, seoInput = {}) {
  const seo = {
    robotsIndex: seoInput.robotsIndex !== false,
    aiSearchBotsPolicy: seoInput.aiSearchBotsPolicy === 'disallow' ? 'disallow' : 'allow',
    aiTrainingBotsPolicy: seoInput.aiTrainingBotsPolicy === 'disallow' ? 'disallow' : 'allow',
  };
  const block = (agents, allowed) =>
    agents.map((ua) =>
      allowed
        ? `User-agent: ${ua}\nAllow: /\nDisallow: /dashboard\nDisallow: /review-view`
        : `User-agent: ${ua}\nDisallow: /`
    );
  const standardBots = ['*', 'Googlebot', 'Bingbot'];
  const aiSearchBots = ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Claude-SearchBot'];
  const aiTrainingBots = ['GPTBot', 'Google-Extended', 'ClaudeBot', 'Applebot-Extended'];

  return [
    ...block(standardBots, seo.robotsIndex),
    ...block(aiSearchBots, seo.robotsIndex && seo.aiSearchBotsPolicy === 'allow'),
    ...block(aiTrainingBots, seo.robotsIndex && seo.aiTrainingBotsPolicy === 'allow'),
    `Sitemap: ${siteUrl}/sitemap.xml`,
  ].join('\n\n') + '\n';
}

function organizationLd(config, seo = null) {
  const desc = (seo && seo.metaDescription) || config.description;
  const sameAs = Array.isArray(seo?.orgSameAs) ? seo.orgSameAs : [];
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${config.siteUrl}/#organization`,
    name: config.siteName,
    url: config.siteUrl,
    description: desc,
    ...(sameAs.length ? { sameAs } : {}),
  };
}

function orgRef(config) {
  return {
    '@type': 'Organization',
    '@id': `${config.siteUrl}/#organization`,
    name: config.siteName,
    url: config.siteUrl,
  };
}

function buildReviewFaqs(a, catName) {
  const cleanPros = (a.pros || []).map((x) => String(x || '').trim()).filter(Boolean);
  const cleanCons = (a.cons || []).map((x) => String(x || '').trim()).filter(Boolean);
  const scoreStr = `${Number(a.score || 0).toFixed(1)}/10`;

  const priceAnswer =
    a.priceIdr > 0
      ? `Estimasi harga ${a.productName} di Indonesia berada di kisaran ${rupiah(a.priceIdr)} (${a.priceLabel}) untuk kelas ${catName}. Cek tautan ${a.sellerTier || 'toko resmi Shopee'} di halaman ini untuk promo voucher dan harga terbaru.`
      : `Harga ${a.productName} dapat berbeda tergantung varian dan promo yang berjalan di ${a.sellerTier || 'toko resmi Shopee'}. Klik tombol Cek Shopee di halaman ini untuk melihat harga terkini.`;

  const prosConsParts = [];
  if (cleanPros.length) prosConsParts.push(`Kelebihan utama: ${cleanPros.slice(0, 3).join('; ')}.`);
  if (cleanCons.length) prosConsParts.push(`Kekurangan yang perlu dicatat: ${cleanCons.slice(0, 2).join('; ')}.`);
  const prosConsAnswer =
    prosConsParts.join(' ') || `Lihat ringkasan poin inti dan spesifikasi kunci ${a.productName} pada bagian atas artikel.`;

  return [
    {
      q: `Apakah ${a.productName} worth it dibeli?`,
      a: `${a.tldr} Skor ringkas ${scoreStr}.${a.buyIf ? ` Cocok jika: ${a.buyIf}.` : ''}`,
    },
    {
      q: `Berapa estimasi harga ${a.productName} di Indonesia?`,
      a: priceAnswer,
    },
    {
      q: `Apa kelebihan dan kekurangan utama ${a.productName}?`,
      a: prosConsAnswer,
    },
  ];
}

const ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
const ICON_VERIFIED = '<svg class="yt-verified" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.2 14.2-4-4 1.4-1.4 2.6 2.6 5.6-5.6 1.4 1.4-7 7z"/></svg>';
const RAIL_ITEMS = [
  { key: 'home', href: '/', label: 'Beranda', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/></svg>' },
  { key: 'kategori', href: '/kategori/makeup', label: 'Kategori', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="8" height="7" rx="1"/><rect x="13" y="4" width="8" height="7" rx="1"/><rect x="3" y="13" width="8" height="7" rx="1"/><rect x="13" y="13" width="8" height="7" rx="1"/></svg>' },
  { key: 'bandingkan', href: '/bandingkan', label: 'Bandingkan', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h14"/></svg>' },
  { key: 'tentang', href: '/tentang', label: 'Tentang', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 10v6M12 7.2h.01"/></svg>' },
  { key: 'rss', href: '/rss.xml', label: 'RSS', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/><circle cx="5.5" cy="18.5" r="1.5" fill="currentColor"/></svg>' },
];

export function buildIcoFromPng(pngBuf, size) {
  const buf = Buffer.isBuffer(pngBuf) ? pngBuf : Buffer.from(pngBuf);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(size === 256 ? 0 : size, 6);
  header.writeUInt8(size === 256 ? 0 : size, 7);
  header.writeUInt8(0, 8);
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(buf.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, buf]);
}

function renderFaviconHead(assetVersions) {
  return `<link rel="icon" href="${esc(assetUrl('/favicon.svg', assetVersions))}" type="image/svg+xml">
  <link rel="icon" href="${esc(assetUrl('/favicon-48x48.png', assetVersions))}" type="image/png" sizes="48x48">
  <link rel="icon" href="${esc(assetUrl('/favicon.ico', assetVersions))}" sizes="any">
  <link rel="apple-touch-icon" href="${esc(assetUrl('/apple-touch-icon.png', assetVersions))}" sizes="180x180">
  <meta name="theme-color" content="#0f0f0f">`;
}

function renderBrandLink(config, brandSvg = '') {
  const parts = Array.isArray(config.brandParts) && config.brandParts.length
    ? config.brandParts
    : [config.siteName || '', ''];
  const lead = String(parts[0] ?? '');
  const accent = String(parts[1] ?? '');
  const fallbackInitial = esc(String(config.siteName || lead || 'G').trim().charAt(0).toUpperCase());
  const labelHtml = accent
    ? `<span>${esc(lead)}<span class="brand-accent">${esc(accent)}</span></span>`
    : `<span>${esc(lead)}</span>`;
  return `<a class="brand" href="/">
        <span class="brand-mark" aria-hidden="true">${brandSvg || fallbackInitial}</span>
        ${labelHtml}
      </a>`;
}

export function resolveActiveCategories(config, articles = []) {
  const maxCats = Math.max(1, Math.min(5, Number(config?.maxCategories) || 5));
  const configured = Array.isArray(config?.categories) ? config.categories : [];
  const list = Array.isArray(articles) ? articles : [];
  if (!list.length) return configured.slice(0, maxCats);
  const counts = new Map();
  for (const a of list) {
    const slug = String(a?.category || '').trim();
    if (!slug) continue;
    counts.set(slug, (counts.get(slug) || 0) + 1);
  }
  if (!counts.size) return configured.slice(0, maxCats);
  const active = configured.filter((c) => counts.has(c.slug));
  const seen = new Set(active.map((c) => c.slug));
  for (const slug of counts.keys()) {
    if (seen.has(slug)) continue;
    const name = slug
      .split(/[-_]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ') || slug;
    active.push({
      slug,
      name,
      description: `Ringkasan review gadget kategori ${name}: kelebihan, kekurangan jujur, spesifikasi inti, dan link toko resmi Shopee.`,
    });
    seen.add(slug);
  }
  if (active.length <= maxCats) return active;
  const order = new Map(active.map((c, idx) => [c.slug, idx]));
  return active
    .slice()
    .sort((a, b) => (counts.get(b.slug) || 0) - (counts.get(a.slug) || 0) || order.get(a.slug) - order.get(b.slug))
    .slice(0, maxCats)
    .sort((a, b) => order.get(a.slug) - order.get(b.slug));
}

export function resolveSiteMeta(config) {
  const siteName = String(config?.siteName || 'Review').trim();
  const slugName = siteName.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'site';
  const handle = String(config?.handle || `@${slugName}`).trim();
  const sourceChannel = String(config?.sourceChannel || siteName).trim();
  const fallbackCats = (config?.activeCategories || config?.categories || [])
    .slice(0, 3)
    .map((c) => String(c?.name || '').split(/[&,]/)[0].trim())
    .filter(Boolean);
  const defaultSearchPlaceholder = fallbackCats.length
    ? `Telusuri ${siteName} (${fallbackCats.join(', ')}, dll)`
    : `Telusuri ${siteName}...`;
  return {
    siteName,
    slugName,
    handle,
    handleSlug: handle.replace(/^@+/, '') || slugName,
    sourceChannel,
    topicLabel: String(config?.topicLabel || 'Gadget').trim(),
    bannerKicker: String(config?.bannerKicker || `${siteName} · Review Ringkas 2 Menit`).trim(),
    bannerTitle: String(config?.bannerTitle || 'Plus-Minus Jujur & Harga Asli').trim(),
    noticeText: String(
      config?.noticeText ||
        `Ringkasan review independen — bukan situs resmi channel YouTube ${sourceChannel}.`
    ).trim(),
    heroSubtitle: String(
      config?.heroSubtitle ||
        `Ringkasan smartphone dan gadget terbaru dari referensi video publik ${sourceChannel}: plus-minus jujur, estimasi harga, dan link toko resmi.`
    ).trim(),
    searchPlaceholder: String(config?.searchPlaceholder || defaultSearchPlaceholder).trim(),
    searchLabel: `Telusuri ${siteName}`,
    githubRepo: String(config?.githubRepo || `alharo/${siteName}`).trim(),
    githubWorkflow: String(config?.githubWorkflow || `hourly-${slugName}.yml`).trim(),
    defaultSubId: String(config?.defaultSubId || `webapp_${slugName}`).trim(),
  };
}

function renderLayout({
  config,
  seo = null,
  title,
  description,
  canonicalPath,
  currentNav = '',
  ogImage = 'iqoo-16.webp',
  ogImageAlt = '',
  ogType = 'website',
  articleMeta = null,
  jsonLd = [],
  noindex = false,
  body,
  afterFooter = '',
  assetVersions,
  brandSvg = '',
  telemetryMeta = null,
  headExtra = '',
}) {
  const meta = resolveSiteMeta(config);
  const navCats = config.activeCategories || config.categories || [];
  const canonicalUrl = `${config.siteUrl}${canonicalPath}`;
  const resolvedOgImage = ogImage || seo?.defaultOgImage || 'iqoo-16.webp';
  const ogImgUrl = canonicalImgUrl(config, resolvedOgImage);
  const ogImgMime = inferImageMime(ogImgUrl);
  const resolvedImgAlt = ogImageAlt || title;
  const gscToken = String(seo?.googleSiteVerification || process.env.GOOGLE_SITE_VERIFICATION || config.googleSiteVerification || '').trim();
  const bingToken = String(seo?.bingSiteVerification || process.env.BING_SITE_VERIFICATION || config.bingSiteVerification || '').trim();
  const yandexToken = String(seo?.yandexSiteVerification || process.env.YANDEX_SITE_VERIFICATION || config.yandexSiteVerification || '').trim();
  const naverToken = String(seo?.naverSiteVerification || process.env.NAVER_SITE_VERIFICATION || config.naverSiteVerification || '').trim();
  const twitterHandleRaw = String(seo?.twitterHandle || '').trim();
  const twitterHandle = twitterHandleRaw
    ? twitterHandleRaw.startsWith('@')
      ? twitterHandleRaw
      : `@${twitterHandleRaw}`
    : '';
  const shouldNoindex = noindex || seo?.robotsIndex === false;
  const maxImgPreview = ['large', 'standard', 'none'].includes(seo?.robotsMaxImagePreview)
    ? seo.robotsMaxImagePreview
    : 'large';
  const llmsEnabled = seo?.llmsEnabled !== false;

  const jsonLdHtml = jsonLd
    .map((o) => `<script type="application/ld+json">${safeJsonLd(o)}</script>`)
    .join('\n  ');

  const alternateLinks = noindex
    ? ''
    : `
  <link rel="alternate" hreflang="id" href="${esc(canonicalUrl)}">
  <link rel="alternate" hreflang="x-default" href="${esc(canonicalUrl)}">
  <link rel="alternate" type="application/rss+xml" title="${esc(config.siteName)} — ${esc(meta.topicLabel)} Terbaru" href="${esc(config.siteUrl)}/rss.xml">${
    llmsEnabled
      ? `\n  <link rel="alternate" type="text/plain" title="${esc(config.siteName)} — Panduan AI (llms.txt)" href="${esc(config.siteUrl)}/llms.txt">`
      : ''
  }`;

  const robotsContent = shouldNoindex
    ? noindex
      ? 'noindex, follow'
      : 'noindex, nofollow'
    : `index, follow, max-image-preview:${maxImgPreview}, max-snippet:-1, max-video-preview:-1`;

  const articleMetaTags = articleMeta
    ? `
  ${articleMeta.publishedTime ? `<meta property="article:published_time" content="${esc(articleMeta.publishedTime)}">` : ''}
  ${articleMeta.modifiedTime ? `<meta property="article:modified_time" content="${esc(articleMeta.modifiedTime)}">` : ''}
  ${articleMeta.section ? `<meta property="article:section" content="${esc(articleMeta.section)}">` : ''}`
    : '';

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(canonicalUrl)}">${alternateLinks}${headExtra}
  ${renderFaviconHead(assetVersions)}
  <meta name="robots" content="${esc(robotsContent)}">
  ${gscToken ? `<meta name="google-site-verification" content="${esc(gscToken)}">` : ''}
  ${bingToken ? `<meta name="msvalidate.01" content="${esc(bingToken)}">` : ''}
  ${yandexToken ? `<meta name="yandex-verification" content="${esc(yandexToken)}">` : ''}
  ${naverToken ? `<meta name="naver-site-verification" content="${esc(naverToken)}">` : ''}
  <meta property="og:type" content="${esc(ogType)}">
  <meta property="og:locale" content="${esc(config.locale)}">
  <meta property="og:site_name" content="${esc(config.siteName)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta property="og:image" content="${esc(ogImgUrl)}">
  <meta property="og:image:width" content="${IMG_W}">
  <meta property="og:image:height" content="${IMG_H}">
  ${ogImgMime ? `<meta property="og:image:type" content="${esc(ogImgMime)}">` : ''}
  <meta property="og:image:alt" content="${esc(resolvedImgAlt)}">${articleMetaTags}
  <meta name="twitter:card" content="summary_large_image">${twitterHandle ? `\n  <meta name="twitter:site" content="${esc(twitterHandle)}">` : ''}
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${esc(ogImgUrl)}">
  <meta name="twitter:image:alt" content="${esc(resolvedImgAlt)}">
  <link rel="stylesheet" href="${esc(assetUrl('/assets/css/main.css', assetVersions))}">
  <script src="${esc(assetUrl('/assets/js/app.js', assetVersions))}" defer></script>
  ${telemetryMeta ? `<meta name="gk-telemetry" content="${esc(telemetryMeta)}">` : ''}
  ${jsonLdHtml}
</head>
<body class="yt-shell">
  <div class="notice-bar">${esc(meta.noticeText)}</div>

  <header class="site-header">
    <div class="header-inner masthead-inner">
      ${renderBrandLink(config, brandSvg)}
      <form class="yt-search" role="search" action="/" method="get">
        <label for="filter-search" class="sr-only">${esc(meta.searchLabel)}</label>
        <input type="search" id="filter-search" name="q" class="yt-search-input" placeholder="${esc(meta.searchPlaceholder)}">
        <button type="submit" class="yt-search-btn" aria-label="Cari">${ICON_SEARCH}</button>
      </form>
    </div>
  </header>
  <div id="site-banner" class="site-banner" hidden></div>

  <div class="yt-body-row">
    <aside class="yt-rail" aria-label="Navigasi cepat">
      ${RAIL_ITEMS.map(
        (item) =>
          `<a class="yt-rail-link" href="${item.key === 'kategori' ? `/kategori/${esc(navCats[0]?.slug || 'flagship')}` : item.href}"${currentNav === item.key ? ' aria-current="page"' : ''}>${item.icon}<span>${esc(item.label)}</span></a>`
      ).join('\n      ')}
    </aside>

    <div class="yt-content">
      <main id="main-content">
        ${body}
      </main>

      <footer class="site-footer">
        <div class="container">
          <div class="footer-top">
            <div>
              <strong>${esc(config.siteName)}</strong> &middot; ${esc(config.brandLabel)}
              <p class="footer-tagline">${esc(config.footerText || config.tagline)}</p>
            </div>
            <div class="footer-links">
              <a href="/">Review</a>
              <a href="/bandingkan">Bandingkan</a>
              <a href="/tentang">Tentang &amp; Disclaimer</a>
              <a href="/sitemap.xml">Sitemap</a>
              <a href="/rss.xml">RSS</a>
              <a href="/llms.txt">llms.txt</a>
              <a href="/dashboard">Login</a>
            </div>
          </div>
          <nav class="footer-cats" aria-label="Kategori review">
            <span>Kategori:</span>
            ${navCats.map((c) => `<a href="/kategori/${esc(c.slug)}">${esc(c.name)}</a>`).join('\n            ')}
          </nav>
          <p class="footer-note">${esc(config.disclosure)}</p>
        </div>
      </footer>
    </div>
  </div>

  ${afterFooter}

  <div id="compare-tray" class="compare-tray" hidden aria-live="polite">
    <div class="container compare-tray-inner">
      <div id="compare-chips" class="compare-chips"></div>
      <div class="compare-actions">
        <button type="button" id="reset-compare-btn" class="btn btn-ghost btn-sm">Reset</button>
        <button type="button" id="open-compare-btn" class="btn btn-primary btn-sm">Bandingkan</button>
      </div>
    </div>
  </div>

  <dialog id="compare-dialog" closedby="any" aria-labelledby="compare-dialog-title">
    <div class="dialog-head">
      <h2 id="compare-dialog-title">Perbandingan Gadget Pilihan</h2>
      <form method="dialog">
        <button type="submit" class="btn btn-secondary btn-sm">Tutup</button>
      </form>
    </div>
    <div id="compare-dialog-body" class="dialog-body"></div>
  </dialog>

  <div id="app-toast" class="toast" role="status" aria-live="polite" hidden></div>
</body>
</html>
`;
}

function renderBreadcrumbs(items) {
  return `<nav class="breadcrumbs" aria-label="Breadcrumb">
    ${items
      .map((item, idx) =>
        idx === items.length - 1
          ? `<span aria-current="page">${esc(item.name)}</span>`
          : `<a href="${esc(item.path)}">${esc(item.name)}</a><span aria-hidden="true">/</span>`
      )
      .join(' ')}
  </nav>`;
}

function breadcrumbJsonLd(config, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: `${config.siteUrl}${item.path}`,
    })),
  };
}

function renderArticleCard(a, { priority = false, headingTag = 'h2', assetVersions } = {}) {
  const imgPriority = priority ? 'fetchpriority="high"' : 'loading="lazy"';
  return `<article class="card"
    data-article-card
    data-slug="${esc(a.slug)}"
    data-category="${esc(a.category)}"
    data-name="${esc(a.productName)}"
    data-brand="${esc(a.brand)}"
    data-title="${esc(a.title)}"
    data-tldr="${esc(a.tldr)}"
    data-date="${esc(a.videoDate)}"
    data-price="${a.priceIdr}"
    data-score="${a.score}">
    <div class="card-thumb">
      <img src="${esc(imgSrc(a.image, assetVersions))}" alt="${esc(a.imageAlt)}" width="${IMG_W}" height="${IMG_H}" ${imgPriority}>
      ${a.verdictBadge ? `<span class="yt-thumb-verdict">${esc(a.verdictBadge)}</span>` : ''}
      <span class="yt-thumb-score">${a.score.toFixed(1)}/10</span>
    </div>
    <div class="card-body">
      <${headingTag}><a class="card-link" href="/review/${esc(a.slug)}">${esc(a.title)}</a></${headingTag}>
      <p class="card-meta"><span class="price-tag">${esc(a.priceLabel)}</span> &middot; ${esc(a.readTime)} &middot; <time datetime="${esc(a.videoDate)}">${esc(formatDateShort(a.videoDate))}</time></p>
      <p class="card-tldr">${esc(a.tldr)}</p>
    </div>
    <footer>
      <a class="btn btn-primary btn-sm" href="${esc(a.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId)}" data-category="${esc(a.category)}">Cek Shopee</a>
      <button type="button" class="btn btn-compare" data-compare-toggle="${esc(a.slug)}" aria-pressed="false" aria-label="Bandingkan ${esc(a.productName)}">Bandingkan</button>
    </footer>
  </article>`;
}

function renderChannelSpotlight(a, assetVersions, handle = '') {
  if (!a) return '';
  const topHighlights = (a.highlights || []).slice(0, 2);
  return `<section id="channel-spotlight" class="yt-spotlight" aria-label="Review terbaru unggulan">
      <a class="yt-spot-thumb" href="/review/${esc(a.slug)}">
        <img src="${esc(imgSrc(a.image, assetVersions))}" alt="${esc(a.imageAlt)}" width="${IMG_W}" height="${IMG_H}" fetchpriority="high">
        <span class="yt-thumb-score">${a.score.toFixed(1)}/10 &middot; ${esc(a.readTime)}</span>
      </a>
      <div class="yt-spot-info">
        <div class="yt-spot-kicker">
          <span>Terbaru</span>
          ${a.verdictBadge ? `<span class="badge badge-verdict">${esc(a.verdictBadge)}</span>` : ''}
        </div>
        <h2><a href="/review/${esc(a.slug)}">${esc(a.title)}</a></h2>
        <p class="yt-spot-meta">${esc(handle)} &middot; <span class="price-tag">${esc(a.priceLabel)}</span> &middot; <time datetime="${esc(a.videoDate)}">${esc(formatDateShort(a.videoDate))}</time></p>
        <p class="yt-spot-tldr">${esc(a.tldr)}</p>
        ${topHighlights.length ? `<ul class="yt-spot-list">${topHighlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
        <div class="yt-spot-actions">
          <a class="yt-pill yt-pill-dark" href="/review/${esc(a.slug)}">Baca Ringkasan</a>
          <a class="btn btn-primary" href="${esc(a.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId)}" data-category="${esc(a.category)}">Cek Shopee</a>
          <button type="button" class="btn btn-compare" data-compare-toggle="${esc(a.slug)}" aria-pressed="false" aria-label="Bandingkan ${esc(a.productName)}">Bandingkan</button>
        </div>
      </div>
    </section>`;
}

function renderWorthItShelf(articles, assetVersions) {
  const topPicks = [...articles]
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || String(b.videoDate || '').localeCompare(String(a.videoDate || '')))
    .slice(0, 6);
  if (topPicks.length === 0) return '';

  return `<section id="worth-shelf" class="worth-shelf" aria-roledescription="carousel" aria-label="Pilihan Paling Populer">
      <div class="shelf-head">
        <div>
          <span class="shelf-kicker">Skor Tertinggi</span>
          <h2>Pilihan Worth It</h2>
        </div>
        <div class="shelf-controls">
          <button type="button" class="shelf-btn" data-shelf-dir="prev" aria-label="Pilihan sebelumnya" disabled>&lsaquo;</button>
          <button type="button" class="shelf-btn" data-shelf-dir="next" aria-label="Pilihan berikutnya">&rsaquo;</button>
        </div>
      </div>
      <div class="shelf-track" tabindex="0" role="group" aria-label="Daftar pilihan worth it">
        ${topPicks
          .map(
            (a, idx) => `<article class="card shelf-card" role="group" aria-roledescription="slide" aria-label="${idx + 1} dari ${topPicks.length}">
          <div class="card-thumb">
            <img src="${esc(imgSrc(a.image, assetVersions))}" alt="${esc(a.imageAlt)}" width="${IMG_W}" height="${IMG_H}" loading="lazy">
            ${a.verdictBadge ? `<span class="yt-thumb-verdict">${esc(a.verdictBadge)}</span>` : ''}
            <span class="yt-thumb-score">${a.score.toFixed(1)}/10</span>
          </div>
          <div class="card-body">
            <h3><a class="card-link" href="/review/${esc(a.slug)}">${esc(a.productName)}</a></h3>
            <p class="card-meta">${esc(a.readTime)} &middot; <time datetime="${esc(a.videoDate)}">${esc(formatDateShort(a.videoDate))}</time></p>
          </div>
          <footer>
            <span class="price-tag">${esc(a.priceLabel)}</span>
            <a class="btn btn-primary btn-sm" href="${esc(a.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId)}" data-category="${esc(a.category)}">Cek Shopee</a>
          </footer>
        </article>`
          )
          .join('\n        ')}
      </div>
      <p id="shelf-status" class="sr-only" role="status" aria-live="polite"></p>
    </section>`;
}

function renderCategoryExplorer(categories, articles, assetVersions) {
  return `<section class="cat-explore" aria-labelledby="cat-explore-heading" hidden>
      <h2 id="cat-explore-heading">Kategori</h2>
      <div class="cat-explore-grid">
        ${(categories || [])
          .map((c) => {
            const catItems = articles.filter((a) => a.category === c.slug);
            const cover = catItems[0]?.image || articles[0]?.image || 'iqoo-16.webp';
            const coverAlt = catItems[0]?.imageAlt || `Kategori ${c.name}`;
            const desc = c.description || `Ringkasan konten kategori ${c.name}.`;
            return `<a class="cat-explore-card" href="/kategori/${esc(c.slug)}">
          <div class="pl-thumb">
            <img src="${esc(imgSrc(cover, assetVersions))}" alt="${esc(coverAlt)}" width="${IMG_W}" height="${IMG_H}" loading="lazy">
            <span class="pl-count">&#8801; ${catItems.length} review</span>
          </div>
          <h3>${esc(c.name)}</h3>
          <p class="cat-explore-desc">${esc(desc)}</p>
          <span class="pl-link-hint">Lihat semua review</span>
        </a>`;
          })
          .join('\n        ')}
      </div>
    </section>`;
}

function renderMatrixTable(items, captionId, captionText) {
  const minPrice = Math.min(...items.map((a) => a.priceIdr));
  const maxScore = Math.max(...items.map((a) => a.score));
  const styleVars = items
    .map((a, idx) => `--label-${idx + 2}: "${cssEsc(a.productName)}";`)
    .join(' ');

  return `<div tabindex="0" role="region" aria-labelledby="${esc(captionId)}" class="table-wrapper" style="margin-bottom:1.5rem;">
    <table class="compare-table" style="${esc(styleVars)}">
      <caption id="${esc(captionId)}">${esc(captionText)}</caption>
      <thead>
        <tr>
          <th scope="col">Aspek</th>
          ${items.map((a) => `<th scope="col"><a href="/review/${esc(a.slug)}">${esc(a.productName)}</a><span class="col-sub">${esc(a.verdictBadge)}</span></th>`).join('')}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Skor Ringkas</th>
          ${items.map((a) => `<td class="${items.length > 1 && a.score === maxScore ? 'cell-winner' : ''} mono">${a.score.toFixed(1)}/10</td>`).join('')}
        </tr>
        <tr>
          <th scope="row">Harga Estimasi</th>
          ${items.map((a) => `<td class="${items.length > 1 && a.priceIdr === minPrice ? 'cell-winner' : ''} mono">${rupiah(a.priceIdr)}${items.length > 1 && a.priceIdr === minPrice ? ' (Termurah)' : ''}</td>`).join('')}
        </tr>
        <tr>
          <th scope="row">Poin Unggul</th>
          ${items.map((a) => `<td>${esc(a.pros[0] || '—')}</td>`).join('')}
        </tr>
        <tr>
          <th scope="row">Catatan Minus</th>
          ${items.map((a) => `<td>${esc(a.cons[0] || '—')}</td>`).join('')}
        </tr>
        <tr>
          <th scope="row">Cocok Buat</th>
          ${items.map((a) => `<td>${esc(a.buyIf)}</td>`).join('')}
        </tr>
        <tr>
          <th scope="row">Aksi</th>
          ${items.map((a) => `<td><a class="btn btn-primary btn-sm" href="${esc(a.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId)}" data-category="${esc(a.category)}">Cek Shopee</a></td>`).join('')}
        </tr>
      </tbody>
    </table>
  </div>`;
}

async function writePage(rel, html) {
  const full = path.join(DIST_DIR, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, html, 'utf8');
}

async function copyWithHash(from, to, webPath, versions) {
  const buf = await fs.readFile(from);
  await fs.writeFile(to, buf);
  versions.set(webPath, crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8));
}

async function copyAssets() {
  const versions = new Map();
  await fs.mkdir(path.join(DIST_DIR, 'assets', 'css'), { recursive: true });
  await fs.mkdir(path.join(DIST_DIR, 'assets', 'js'), { recursive: true });
  await fs.mkdir(path.join(DIST_DIR, 'assets', 'images'), { recursive: true });
  await fs.mkdir(path.join(DIST_DIR, 'data'), { recursive: true });

  const cssOut = path.join(DIST_DIR, 'assets', 'css', 'main.css');
  await esbuild({
    entryPoints: [path.join(SRC_DIR, 'styles', 'main.css')],
    bundle: false,
    minify: true,
    outfile: cssOut,
  });
  const cssBuf = await fs.readFile(cssOut);
  versions.set('/assets/css/main.css', crypto.createHash('sha256').update(cssBuf).digest('hex').slice(0, 8));
  await copyWithHash(path.join(SRC_DIR, 'styles', 'dashboard.css'), path.join(DIST_DIR, 'assets', 'css', 'dashboard.css'), '/assets/css/dashboard.css', versions);

  const appOut = path.join(DIST_DIR, 'assets', 'js', 'app.js');
  await esbuild({
    entryPoints: [path.join(SRC_DIR, 'scripts', 'app.js')],
    bundle: false,
    minify: true,
    target: 'es2020',
    outfile: appOut,
  });
  const appBuf = await fs.readFile(appOut);
  versions.set('/assets/js/app.js', crypto.createHash('sha256').update(appBuf).digest('hex').slice(0, 8));

  const rvOut = path.join(DIST_DIR, 'assets', 'js', 'review-view.js');
  await esbuild({
    entryPoints: [path.join(SRC_DIR, 'scripts', 'review-view.js')],
    bundle: false,
    minify: true,
    target: 'es2020',
    outfile: rvOut,
  });
  const rvBuf = await fs.readFile(rvOut);
  versions.set('/assets/js/review-view.js', crypto.createHash('sha256').update(rvBuf).digest('hex').slice(0, 8));

  const dashOut = path.join(DIST_DIR, 'assets', 'js', 'dashboard.js');
  await esbuild({
    entryPoints: [path.join(SRC_DIR, 'scripts', 'dashboard.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2020',
    outfile: dashOut,
  });
  const dashBuf = await fs.readFile(dashOut);
  versions.set('/assets/js/dashboard.js', crypto.createHash('sha256').update(dashBuf).digest('hex').slice(0, 8));

  const imgDir = path.join(SRC_DIR, 'assets', 'images');
  for (const name of await fs.readdir(imgDir)) {
    if (name.startsWith('.')) continue;
    await copyWithHash(path.join(imgDir, name), path.join(DIST_DIR, 'assets', 'images', name), `/assets/images/${name}`, versions);
  }

  const svgClean = (await fs.readFile(path.join(SRC_DIR, 'assets', 'favicon.svg'), 'utf8'))
    .replace(/^\s*<\?xml[^?]*\?>\s*/i, '')
    .trim();
  const svgBuf = Buffer.from(svgClean, 'utf8');
  await fs.writeFile(path.join(DIST_DIR, 'favicon.svg'), svgBuf);
  versions.set('/favicon.svg', crypto.createHash('sha256').update(svgBuf).digest('hex').slice(0, 8));

  const png48 = await sharp(svgBuf, { density: 300 }).resize(48, 48).png().toBuffer();
  await fs.writeFile(path.join(DIST_DIR, 'favicon-48x48.png'), png48);
  versions.set('/favicon-48x48.png', crypto.createHash('sha256').update(png48).digest('hex').slice(0, 8));

  const icoBuf = buildIcoFromPng(png48, 48);
  await fs.writeFile(path.join(DIST_DIR, 'favicon.ico'), icoBuf);
  versions.set('/favicon.ico', crypto.createHash('sha256').update(icoBuf).digest('hex').slice(0, 8));

  const applePng = await sharp(svgBuf, { density: 300 }).resize(180, 180).png().toBuffer();
  await fs.writeFile(path.join(DIST_DIR, 'apple-touch-icon.png'), applePng);
  versions.set('/apple-touch-icon.png', crypto.createHash('sha256').update(applePng).digest('hex').slice(0, 8));

  const brandSvg = svgClean.replace(
    /<svg\b([^>]*)>/i,
    (_m, attrs) => `<svg${/\bwidth=/i.test(attrs) ? '' : ' width="26"'}${/\bheight=/i.test(attrs) ? '' : ' height="26"'}${/\bfocusable=/i.test(attrs) ? '' : ' focusable="false"'}${attrs}>`
  );
  const avatarSvg = svgClean
    .replace(/<rect\b[^>]*\bx="2"[^>]*\by="2"[^>]*\bwidth="60"[^>]*\bheight="60"[^>]*\/?>\s*/i, '')
    .replace(
      /<svg\b([^>]*)>/i,
      (_m, attrs) => `<svg${/\bfocusable=/i.test(attrs) ? '' : ' focusable="false"'}${attrs}>`
    );

  return { versions, brandSvg, avatarSvg };
}

async function build() {
  const config = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'site.config.json'), 'utf8'));
  const meta = resolveSiteMeta(config);
  const fbCfg = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'firebase-applet-config.json'), 'utf8'));
  const telemetryMeta = JSON.stringify({
    projectId: fbCfg.projectId,
    apiKey: fbCfg.apiKey,
    databaseId: fbCfg.firestoreDatabaseId || '(default)',
  });
  const data = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'articles.json'), 'utf8'));
  const articles = data.articles;
  const activeCategories = resolveActiveCategories(config, articles);
  config.activeCategories = activeCategories;
  const dashboardCategories = [
    ...(config.categories || []),
    ...activeCategories.filter((c) => !(config.categories || []).some((x) => x.slug === c.slug)),
  ];
  const findCatName = (slug) =>
    activeCategories.find((c) => c.slug === slug)?.name ||
    config.categories?.find((c) => c.slug === slug)?.name ||
    slug;
  const seo = normalizeSeoSettings(data.seoSettings || {}, config);
  const effectiveDesc = seo.metaDescription || config.description;
  const defaultOgImg = seo.defaultOgImage || articles[0]?.image || 'iqoo-16.webp';
  config.footerText = typeof data.footerText === 'string' && data.footerText.trim() ? data.footerText.trim() : config.tagline || '';

  await fs.rm(DIST_DIR, { recursive: true, force: true });
  const { versions: assetVersions, brandSvg, avatarSvg } = await copyAssets();

  // Public JSON for client-side comparator modal
  await fs.writeFile(
    path.join(DIST_DIR, 'data', 'articles.json'),
    `${JSON.stringify(
      {
        lastSyncedAt: data.lastSyncedAt,
        articles: articles.map((a) => ({
          slug: a.slug,
          title: a.title,
          productName: a.productName,
          brand: a.brand,
          category: a.category,
          priceIdr: a.priceIdr,
          priceLabel: a.priceLabel,
          score: a.score,
          verdictBadge: a.verdictBadge,
          sellerTier: a.sellerTier,
          readTime: a.readTime,
          videoDate: a.videoDate,
          youtubeUrl: a.youtubeUrl,
          youtubeTitle: a.youtubeTitle,
          image: a.image,
          imageAlt: a.imageAlt,
          affiliateUrl: a.affiliateUrl,
          affiliateLinks: Array.isArray(a.affiliateLinks) ? a.affiliateLinks : [],
          subId: a.subId,
          tldr: a.tldr,
          highlights: a.highlights,
          pros: a.pros,
          cons: a.cons,
          buyIf: a.buyIf,
          skipIf: a.skipIf,
          specs: a.specs,
          featured: Boolean(a.featured),
          status: a.status,
        })),
      }
    )}\n`,
    'utf8'
  );

  // Scheduler queue status summary for Dashboard Auto panel
  const configuredBatchSize = Number.isFinite(Number(data.autoBatchSize)) && Number(data.autoBatchSize) >= 1
    ? Math.min(25, Math.round(Number(data.autoBatchSize)))
    : 10;
  const recentPublished = [...articles]
    .sort((a, b) => String(b.videoDate || '').localeCompare(String(a.videoDate || '')))
    .slice(0, 25)
    .map((a) => ({
      slug: a.slug,
      productName: a.productName,
      title: a.title,
      category: a.category,
      videoDate: a.videoDate,
      score: a.score,
      priceLabel: a.priceLabel,
      youtubeUrl: a.youtubeUrl || '',
    }));
  let schedulerSummary = {
    batchSize: configuredBatchSize,
    totalDiscovered: 0,
    processedCount: articles.length,
    skippedCount: 0,
    remainingCount: 0,
    backfillComplete: false,
    lastRunAt: '',
    lastResult: 'not_initialized',
    nextVideo: null,
    runLogs: [],
    recentSkipped: [],
    recentPublished,
  };
  try {
    const qRaw = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'channel-queue.json'), 'utf8'));
    const processedSet = new Set(qRaw.processedIds || []);
    const skippedArr = Array.isArray(qRaw.skipped) ? qRaw.skipped : [];
    const skippedSet = new Set(skippedArr.map((x) => x.videoId));
    const unprocessed = (qRaw.videos || []).filter((v) => !processedSet.has(v.videoId) && !skippedSet.has(v.videoId));
    const recentSkipped = [...skippedArr]
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
      .slice(0, 20)
      .map((s) => ({
        videoId: s.videoId || '',
        title: s.title || '',
        reason: s.reason || '',
        at: s.at || '',
      }));
    const runLogs = Array.isArray(qRaw.runLogs) ? qRaw.runLogs.slice(0, 50) : [];
    schedulerSummary = {
      batchSize: configuredBatchSize,
      totalDiscovered: (qRaw.videos || []).length,
      processedCount: processedSet.size,
      skippedCount: skippedSet.size,
      remainingCount: unprocessed.length,
      backfillComplete: Boolean(qRaw.backfillComplete),
      lastRunAt: qRaw.lastRunAt || '',
      lastResult: qRaw.lastResult || '',
      nextVideo: unprocessed[0] ? { videoId: unprocessed[0].videoId, title: unprocessed[0].title, publishedAt: unprocessed[0].publishedAt } : null,
      runLogs,
      recentSkipped,
      recentPublished,
    };
  } catch {}
  await fs.writeFile(
    path.join(DIST_DIR, 'data', 'scheduler-status.json'),
    `${JSON.stringify(schedulerSummary, null, 2)}\n`,
    'utf8'
  );

  const syncDate = isIsoDate(String(data.lastSyncedAt || '').slice(0, 10))
    ? String(data.lastSyncedAt).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const sitemapUrls = [];
  const addUrl = (p, priority, changefreq, opts = {}) => {
    sitemapUrls.push({
      loc: `${config.siteUrl}${p}`,
      lastmod: isIsoDate(opts.lastmod) ? opts.lastmod : syncDate,
      priority,
      changefreq,
      image: opts.image || null,
    });
  };

  // 1. Homepage (dist/index.html)
  const defaultSiteTitle = config.siteTitle || 'Review Gadget Terbaru';
  const heroTitle = typeof data.siteTitle === 'string' && data.siteTitle.trim() ? data.siteTitle.trim() : defaultSiteTitle;
  const siteNameRe = new RegExp(meta.siteName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const homeDocTitle = !/\b10\s+(?:review|gadget|hp)\b|\b2026\b/i.test(heroTitle)
    ? siteNameRe.test(heroTitle)
      ? heroTitle
      : `${heroTitle} | ${config.siteName}`
    : `${config.siteName} — ${meta.topicLabel} Terbaru Ringkas & Ringan`;
  const firstPageArticles = articles.slice(0, HOME_PAGE_SIZE);
  const remainingCount = Math.max(0, articles.length - firstPageArticles.length);

  const homeBody = `
    <div class="container yt-banner-wrap">
      <div class="yt-banner" aria-hidden="true">
        <div class="yt-banner-copy">
          <span class="yt-banner-kicker">${esc(meta.bannerKicker)}</span>
          <span class="yt-banner-title">${esc(meta.bannerTitle)}</span>
        </div>
        <svg class="yt-banner-art" viewBox="0 0 280 120" fill="none" aria-hidden="true">
          <rect x="44" y="42" width="46" height="62" rx="10" fill="rgba(255,255,255,0.08)" stroke="rgba(253,164,175,0.42)" stroke-width="2"/>
          <rect x="58" y="24" width="18" height="18" rx="4" fill="rgba(245,208,169,0.2)" stroke="rgba(245,208,169,0.55)" stroke-width="1.8"/>
          <rect x="54" y="60" width="26" height="18" rx="3" stroke="rgba(255,255,255,0.34)" stroke-width="1.5"/>
          <rect x="122" y="54" width="32" height="54" rx="7" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.38)" stroke-width="2"/>
          <rect x="127" y="40" width="22" height="16" rx="3" fill="rgba(245,208,169,0.22)" stroke="rgba(245,208,169,0.55)" stroke-width="1.6"/>
          <path d="M131 40V22c0-5 14-12 14-6v24h-14Z" fill="#F43F5E" fill-opacity="0.72" stroke="#FDA4AF" stroke-width="1.5"/>
          <circle cx="218" cy="64" r="34" fill="rgba(255,255,255,0.08)" stroke="rgba(253,164,175,0.42)" stroke-width="2"/>
          <circle cx="218" cy="64" r="22" stroke="rgba(245,208,169,0.5)" stroke-width="1.6"/>
          <path d="M104 20l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2 2-5.5Z" fill="#F5D0A9" fill-opacity="0.85"/>
          <path d="M254 20l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5 1.5-4Z" fill="#FDA4AF" fill-opacity="0.85"/>
          <path d="M174 86l1.2 3.2 3.2 1.2-3.2 1.2-1.2 3.2-1.2-3.2-3.2-1.2 3.2-1.2 1.2-3.2Z" fill="#F5D0A9" fill-opacity="0.7"/>
        </svg>
      </div>
    </div>

    <div class="container">
      <div class="yt-channel-head">
        <div class="yt-avatar" aria-hidden="true">${avatarSvg}</div>
        <div class="yt-channel-info">
          <div class="yt-title-row">
            <h1 id="hero-title">${esc(heroTitle)}</h1>
            ${ICON_VERIFIED}
          </div>
          <p class="yt-handle-row">
            <span class="yt-handle">${esc(meta.handle)}</span>
            <span aria-hidden="true">&middot;</span>
            <span>${articles.length} review</span>
            <span aria-hidden="true">&middot;</span>
            <span>${activeCategories.length} kategori</span>
          </p>
          <p class="hero-sub">${esc(meta.heroSubtitle)}</p>
        </div>
      </div>
    </div>

    <div class="yt-tabs-wrap">
      <nav class="container yt-tabs" aria-label="Tab navigasi">
        <button type="button" class="yt-tab" data-ch-tab="home" aria-pressed="true">Beranda</button>
        <button type="button" class="yt-tab" data-ch-tab="videos" aria-pressed="false">Review</button>
        <button type="button" class="yt-tab" data-ch-tab="playlists" aria-pressed="false">Kategori</button>
        <a class="yt-tab" href="/bandingkan">Bandingkan</a>
        <a class="yt-tab" href="/tentang">Tentang</a>
        <button type="button" class="yt-tab yt-tab-search" id="ch-search-focus" aria-label="Cari review">${ICON_SEARCH}</button>
      </nav>
    </div>

    <div class="container">
      ${renderChannelSpotlight(articles[0], assetVersions, meta.handle)}
      ${renderWorthItShelf(articles, assetVersions)}

      <section id="channel-videos" class="yt-videos-section" aria-labelledby="videos-heading">
        <div class="yt-section-head">
          <h2 id="videos-heading">Review Terbaru</h2>
          <label for="filter-sort" class="sr-only">Urutkan review</label>
          <select id="filter-sort" class="select">
            <option value="latest">Terbaru</option>
            <option value="score-desc">Skor Tertinggi</option>
            <option value="price-asc">Termurah</option>
            <option value="price-desc">Termahal</option>
          </select>
        </div>

        <div class="controls" role="region" aria-label="Filter ringkasan konten">
          <div class="chip-strip" role="group" aria-label="Kategori konten">
            <button type="button" class="chip" data-cat-chip="all" aria-pressed="true">Semua (${articles.length})</button>
            ${activeCategories
              .map((c) => {
                const cnt = articles.filter((a) => a.category === c.slug).length;
                return `<button type="button" class="chip" data-cat-chip="${c.slug}" aria-pressed="false">${esc(c.name)} (${cnt})</button>`;
              })
              .join('\n            ')}
          </div>
          <div class="meta-row">
            <span id="results-count" aria-live="polite">Menampilkan ${firstPageArticles.length} dari ${articles.length} review</span>
            <span>Ketuk <strong>Bandingkan</strong> (maks. 3 produk)</span>
          </div>
        </div>

        <div id="feed-grid" class="feed-grid" data-paged="1" data-page-size="${HOME_PAGE_SIZE}" data-total="${articles.length}">
          ${firstPageArticles.map((a) => renderArticleCard(a, { priority: false, headingTag: 'h3', assetVersions })).join('\n          ')}
        </div>

        <div id="empty-state" class="empty-state" hidden>
          <p style="margin-bottom:0.65rem;">Tidak ada review yang cocok dengan pencarianmu.</p>
          <button type="button" id="filter-reset" class="btn btn-secondary btn-sm">Tampilkan Semua</button>
        </div>

        <div id="feed-sentinel" class="feed-sentinel" aria-live="polite"${remainingCount === 0 ? ' hidden' : ''}>Memuat review lainnya...</div>
      </section>

      ${renderCategoryExplorer(activeCategories, articles, assetVersions)}
    </div>
  `;

  const homeCollectionLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: `${config.siteName} — ${meta.topicLabel} Terbaru`,
    description: effectiveDesc,
    url: `${config.siteUrl}/`,
    inLanguage: 'id-ID',
    isPartOf: { '@id': `${config.siteUrl}/#website` },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: Math.min(20, articles.length),
      itemListElement: articles.slice(0, 20).map((a, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: a.productName,
        url: `${config.siteUrl}/review/${a.slug}`,
      })),
    },
  };

  await writePage(
    'index.html',
    renderLayout({
      config,
      seo,
      title: homeDocTitle,
      description: effectiveDesc,
      canonicalPath: '/',
      currentNav: 'home',
      ogImage: defaultOgImg,
      ogImageAlt: articles[0]?.imageAlt || config.siteName,
      assetVersions,
      brandSvg,
      telemetryMeta,
      jsonLd: [
        organizationLd(config, seo),
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          '@id': `${config.siteUrl}/#website`,
          name: config.siteName,
          url: config.siteUrl,
          description: effectiveDesc,
          inLanguage: 'id-ID',
          publisher: orgRef(config),
        },
        homeCollectionLd,
      ],
      body: homeBody,
    })
  );
  addUrl('/', '1.0', 'daily', { lastmod: syncDate });

  // 2. Review Article Pages (dist/review/<slug>/index.html)
  for (const a of articles) {
    const activeCat = activeCategories.find((c) => c.slug === a.category);
    const cat = activeCat || config.categories.find((c) => c.slug === a.category);
    const catName = cat?.name || a.category;
    const pubDate = isIsoDate(a.videoDate) ? a.videoDate : syncDate;
    const modDate = pubDate;
    const canonImg = canonicalImgUrl(config, a.image);
    const related = [
      ...articles.filter((x) => x.slug !== a.slug && x.category === a.category),
      ...articles.filter((x) => x.slug !== a.slug && x.category !== a.category),
    ].slice(0, 6);

    const crumbs = [
      { name: 'Beranda', path: '/' },
      ...(activeCat ? [{ name: catName, path: `/kategori/${a.category}` }] : []),
      { name: a.productName, path: `/review/${a.slug}` },
    ];

    const specRows = Object.entries(a.specs || {})
      .filter(([k]) => !/kode\s*pelacakan|sub[_\s-]*id|tracking/i.test(String(k || '')))
      .map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`)
      .join('\n            ');

    const faqs = buildReviewFaqs(a, catName);
    const cleanPros = (a.pros || []).map((x) => String(x || '').trim()).filter(Boolean);
    const cleanCons = (a.cons || []).map((x) => String(x || '').trim()).filter(Boolean);
    const ytId = extractYouTubeId(a.youtubeUrl);
    const prodLinks = Array.isArray(a.affiliateLinks) && a.affiliateLinks.length > 1 ? a.affiliateLinks : [];
    const multiProd = prodLinks.length > 1;
    const prodLinksSection = multiProd
      ? `
          <section id="produk-shopee" class="block prod-links-block" aria-labelledby="produk-shopee-heading">
            <h2 id="produk-shopee-heading">Cek Shopee per Produk (${prodLinks.length})</h2>
            <ul class="prod-links" role="list">
              ${prodLinks
                .map(
                  (p, idx) => `<li class="prod-item">
                <span class="prod-name">${esc(p.label)}</span>
                <a class="btn btn-primary btn-sm" href="${esc(p.url)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-prod-link="${idx + 1}" data-slug="${esc(a.slug)}" data-sub-id="${esc(p.subId || a.subId)}" data-category="${esc(a.category)}" aria-label="Cek Shopee — ${esc(p.label)}">Cek Shopee &rarr;</a>
              </li>`
                )
                .join('\n              ')}
            </ul>
          </section>`
      : '';

    const body = `
      <div class="container">
        ${renderBreadcrumbs(crumbs)}
      </div>

      <div class="container watch-grid">
        <article class="watch-main" data-page-slug="${esc(a.slug)}" data-page-category="${esc(a.category)}">
          <figure class="article-hero">
            ${
              ytId
                ? `<button type="button" class="hero-player" data-yt-id="${esc(ytId)}" data-yt-title="${esc(a.youtubeTitle || a.productName)}" aria-label="Putar video ${esc(a.youtubeTitle || a.productName)}">
              <img src="${esc(imgSrc(a.image, assetVersions))}" alt="${esc(a.imageAlt)}" width="${IMG_W}" height="${IMG_H}" fetchpriority="high">
              <span class="yt-thumb-score">${a.score.toFixed(1)}/10</span>
              <span class="hero-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/></svg></span>
              <span class="hp-ctrl" aria-hidden="true">
                <span class="hp-prog"></span>
                <span class="hp-bar">
                  <span><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M8 5v14l11-7z"/></svg><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg><span>0:00</span></span>
                  <span><span class="hp-hd">HD</span><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></span>
                </span>
              </span>
            </button>`
                : `<img src="${esc(imgSrc(a.image, assetVersions))}" alt="${esc(a.imageAlt)}" width="${IMG_W}" height="${IMG_H}" fetchpriority="high">
            <span class="yt-thumb-score">${a.score.toFixed(1)}/10</span>`
            }
            ${a.youtubeUrl ? `<figcaption class="article-hero-caption">Video referensi: <a href="${esc(a.youtubeUrl)}" target="_blank" rel="noopener noreferrer">YouTube ${esc(meta.sourceChannel)}</a></figcaption>` : ''}
          </figure>

          <h1>${esc(a.title)}</h1>

          <div class="watch-channel-bar">
            <div class="watch-channel-id">
              <span class="yt-avatar yt-avatar-sm" aria-hidden="true">${avatarSvg}</span>
              <div>
                <a class="watch-channel-name" href="/">${esc(meta.siteName)}</a>
                <span class="watch-channel-sub">
                  ${activeCat ? `<a class="badge" href="/kategori/${esc(a.category)}">${esc(catName)}</a>` : `<span class="badge">${esc(catName)}</span>`}
                  ${a.verdictBadge ? `<span class="badge badge-verdict">${esc(a.verdictBadge)}</span>` : ''}
                </span>
              </div>
            </div>
            <div class="watch-actions">
              ${
                multiProd
                  ? `<a class="btn btn-primary" href="#produk-shopee">Cek ${prodLinks.length} Produk di Shopee &darr;</a>`
                  : `<a class="btn btn-primary" href="${esc(a.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId)}" data-category="${esc(a.category)}">Cek Harga di Shopee &rarr;</a>`
              }
              <button type="button" class="btn btn-compare" data-compare-toggle="${esc(a.slug)}" aria-pressed="false">Bandingkan</button>
              <a class="btn btn-secondary btn-sm" href="/bandingkan">Semua Tabel</a>
            </div>
          </div>

          <section class="verdict-card" aria-label="Ringkasan penilaian">
            <div class="verdict-top">
              <span class="verdict-meta">${esc(a.readTime)} &middot; Diposting <time datetime="${esc(pubDate)}">${esc(formatDateShort(pubDate))}</time> &middot; Estimasi ${esc(a.priceLabel)}</span>
              <span class="price-tag">${rupiah(a.priceIdr)}</span>
            </div>
            <p class="verdict-tldr">${esc(a.tldr)}</p>
            <p class="disclaimer-inline">Harga &amp; stok dapat berubah sewaktu-waktu di ${esc(a.sellerTier)} / toko resmi Shopee. Tautan mengandung afiliasi tanpa biaya tambahan bagi pembeli.</p>
          </section>
          ${prodLinksSection}

          <section class="block">
            <h2>5 Poin Inti Review</h2>
            <ol class="highlight-list">
              ${a.highlights.map((h) => `<li>${esc(h)}</li>`).join('\n              ')}
            </ol>
          </section>

          <div class="two-col">
            <section class="panel panel-pros">
              <h2>Kelebihan</h2>
              <ul>
                ${a.pros.map((p) => `<li>${esc(p)}</li>`).join('\n                ')}
              </ul>
            </section>
            <section class="panel panel-cons">
              <h2>Kekurangan</h2>
              <ul>
                ${a.cons.map((c) => `<li>${esc(c)}</li>`).join('\n                ')}
              </ul>
            </section>
          </div>

          <div class="two-col">
            <section class="panel panel-buy">
              <h3>Cocok Buat Kamu Jika</h3>
              <p>${esc(a.buyIf)}</p>
            </section>
            <section class="panel panel-skip">
              <h3>Mending Skip Jika</h3>
              <p>${esc(a.skipIf)}</p>
            </section>
          </div>

          <section class="block">
            <h2>Spesifikasi Kunci</h2>
            <table class="specs-table">
              <tbody>
                ${specRows}
                <tr><th scope="row">Estimasi Harga</th><td>${rupiah(a.priceIdr)}</td></tr>
              </tbody>
            </table>
          </section>

          ${
            seo.faqSchemaEnabled
              ? `<section class="block faq-block" aria-labelledby="faq-heading">
            <h2 id="faq-heading">Pertanyaan Cepat</h2>
            <dl class="faq-list">
              ${faqs
                .map(
                  (item) => `<div class="faq-item">
                <dt>${esc(item.q)}</dt>
                <dd>${esc(item.a)}</dd>
              </div>`
                )
                .join('\n              ')}
            </dl>
          </section>`
              : ''
          }

          <section class="closing-cta">
            <div>
              <strong>Tertarik dengan ${esc(a.productName)}?</strong>
              <p style="font-size:0.84rem; color:var(--ink-2);">Cek ketersediaan garansi resmi dan promo voucher aktif hari ini.</p>
            </div>
            ${
              multiProd
                ? `<a class="btn btn-primary" href="#produk-shopee">Pilih ${prodLinks.length} Produk &uarr;</a>`
                : `<a class="btn btn-primary" href="${esc(a.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId)}" data-category="${esc(a.category)}">Buka di Shopee &rarr;</a>`
            }
          </section>

          ${
            a.youtubeUrl
              ? `<aside class="source-box">
            Dirangkum secara independen dari referensi video publik YouTube ${esc(meta.sourceChannel)}: <a href="${esc(a.youtubeUrl)}" target="_blank" rel="noopener noreferrer">&ldquo;${esc(a.youtubeTitle || a.productName)}&rdquo;</a>.
          </aside>`
              : ''
          }
        </article>

        <aside class="watch-side" aria-label="Review berikutnya">
          <h2>Review Berikutnya</h2>
          <div class="upnext-list">
            ${related
              .map(
                (r) => `<a class="upnext-item" href="/review/${esc(r.slug)}">
              <div class="upnext-thumb">
                <img src="${esc(imgSrc(r.image, assetVersions))}" alt="${esc(r.imageAlt)}" width="${IMG_W}" height="${IMG_H}" loading="lazy">
                <span class="yt-thumb-score">${r.score.toFixed(1)}/10</span>
              </div>
              <div class="upnext-info">
                <p class="upnext-title">${esc(r.title)}</p>
                <p class="upnext-meta">${esc(r.priceLabel)} &middot; ${esc(formatDateShort(r.videoDate))}</p>
              </div>
            </a>`
              )
              .join('\n            ')}
          </div>
        </aside>
      </div>
    `;

    const mobileBuyBar = `<div class="mobile-buy-bar" role="region" aria-label="Beli cepat ${esc(a.productName)}">
      <div class="mobile-buy-info">
        <span class="mobile-buy-name">${esc(a.productName)}</span>
        <span class="mobile-buy-price">${esc(a.priceLabel)}</span>
      </div>
      ${
        multiProd
          ? `<a class="btn btn-primary btn-sm" href="#produk-shopee">Cek ${prodLinks.length} Produk &darr;</a>`
          : `<a class="btn btn-primary btn-sm" href="${esc(a.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId)}" data-category="${esc(a.category)}">Cek Shopee &rarr;</a>`
      }
    </div>`;

    const articleLd = {
      '@context': 'https://schema.org',
      '@type': 'Article',
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': `${config.siteUrl}/review/${a.slug}`,
      },
      url: `${config.siteUrl}/review/${a.slug}`,
      headline: a.title,
      description: a.tldr,
      image: canonImg,
      inLanguage: 'id-ID',
      articleSection: catName,
      keywords: [a.productName, a.brand, catName, meta.topicLabel.toLowerCase()].filter(Boolean).join(', '),
      datePublished: pubDate,
      dateModified: modDate,
      ...(a.youtubeUrl ? { citation: a.youtubeUrl } : {}),
      ...(seo.speakableSchemaEnabled
        ? {
            speakable: {
              '@type': 'SpeakableSpecification',
              cssSelector: seo.faqSchemaEnabled
                ? ['.verdict-tldr', '.highlight-list', '.faq-list']
                : ['.verdict-tldr', '.highlight-list'],
            },
          }
        : {}),
      author: orgRef(config),
      publisher: orgRef(config),
    };

    const reviewObj = {
      '@type': 'Review',
      name: a.title,
      reviewBody: a.tldr,
      datePublished: pubDate,
      reviewRating: { '@type': 'Rating', ratingValue: a.score, bestRating: 10, worstRating: 1 },
      author: orgRef(config),
    };
    if (cleanPros.length + cleanCons.length >= 2) {
      if (cleanPros.length) {
        reviewObj.positiveNotes = {
          '@type': 'ItemList',
          itemListElement: cleanPros.map((name, i) => ({ '@type': 'ListItem', position: i + 1, name })),
        };
      }
      if (cleanCons.length) {
        reviewObj.negativeNotes = {
          '@type': 'ItemList',
          itemListElement: cleanCons.map((name, i) => ({ '@type': 'ListItem', position: i + 1, name })),
        };
      }
    }

    const productLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: a.productName,
      url: `${config.siteUrl}/review/${a.slug}`,
      category: catName,
      image: canonImg,
      description: a.tldr,
      brand: { '@type': 'Brand', name: a.brand },
      ...(a.priceIdr > 0
        ? {
            offers: {
              '@type': 'Offer',
              priceCurrency: 'IDR',
              price: a.priceIdr,
              availability: 'https://schema.org/InStock',
              url: `${config.siteUrl}/review/${a.slug}`,
            },
          }
        : {}),
      review: reviewObj,
    };

    const faqLd = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.a,
        },
      })),
    };

    await writePage(
      `review/${a.slug}/index.html`,
      renderLayout({
        config,
        seo,
        title: formatReviewTitle(seo.titleTemplate, a, catName, config),
        description: `${a.tldr} Estimasi ${a.priceLabel}, skor ${a.score.toFixed(1)}/10.`,
        canonicalPath: `/review/${a.slug}`,
        currentNav: 'home',
        ogImage: a.image,
        ogImageAlt: a.imageAlt,
        ogType: 'article',
        articleMeta: {
          publishedTime: pubDate,
          modifiedTime: modDate,
          section: catName,
        },
        jsonLd: [
          articleLd,
          productLd,
          ...(seo.faqSchemaEnabled ? [faqLd] : []),
          breadcrumbJsonLd(config, crumbs),
        ],
        body,
        afterFooter: mobileBuyBar,
        assetVersions,
        brandSvg,
        telemetryMeta,
      })
    );
    addUrl(`/review/${a.slug}`, '0.9', 'weekly', {
      lastmod: pubDate,
      image: { loc: canonImg, title: a.productName },
    });
  }

  // 2b. Static Category Hub Pages (dist/kategori/<slug>/index.html)
  for (const c of activeCategories) {
    const catArticles = articles.filter((a) => a.category === c.slug);
    const catDesc =
      c.description ||
      `Ringkasan ${meta.topicLabel} kategori ${c.name}: poin inti, kelebihan, catatan penting, dan link toko resmi Shopee.`;
    const catCrumbs = [
      { name: 'Beranda', path: '/' },
      { name: c.name, path: `/kategori/${c.slug}` },
    ];
    const newestDate = catArticles.map((a) => a.videoDate).filter(isIsoDate).sort().reverse()[0] || syncDate;

    const catCover = catArticles[0]?.image || articles[0]?.image || 'iqoo-16.webp';
    const catCoverAlt = catArticles[0]?.imageAlt || `Kategori ${c.name}`;

    const catBody = `
      <div class="container">
        ${renderBreadcrumbs(catCrumbs)}
        <section class="playlist-head">
          <img class="playlist-head-cover" src="${esc(imgSrc(catCover, assetVersions))}" alt="${esc(catCoverAlt)}" width="${IMG_W}" height="${IMG_H}" fetchpriority="high">
          <div>
            <h1>${esc(c.name)} — ${esc(meta.siteName)}</h1>
            <p class="hero-sub">${esc(catDesc)}</p>
            <p class="playlist-head-meta">Kategori ${esc(meta.siteName)} &middot; ${catArticles.length} review &middot; Diperbarui <time datetime="${esc(newestDate)}">${esc(formatDateShort(newestDate))}</time></p>
          </div>
        </section>

        <nav class="cat-hub-nav" aria-label="Kategori konten">
          <a class="cat-hub-link" href="/">Semua (${articles.length})</a>
          ${activeCategories
            .map((item) => {
              const cnt = articles.filter((a) => a.category === item.slug).length;
              const isCurrent = item.slug === c.slug;
              return `<a class="cat-hub-link" href="/kategori/${esc(item.slug)}"${isCurrent ? ' aria-current="page"' : ''}>${esc(item.name)} (${cnt})</a>`;
            })
            .join('\n          ')}
        </nav>

        ${
          catArticles.length
            ? `<div id="feed-grid" class="feed-grid">
          ${catArticles.map((a) => renderArticleCard(a, { priority: false, headingTag: 'h2', assetVersions })).join('\n          ')}
        </div>`
            : `<div class="empty-state">
          <p style="margin-bottom:0.65rem;">Belum ada review di kategori ${esc(c.name)} saat ini.</p>
          <a class="btn btn-secondary btn-sm" href="/">Lihat Semua Review</a>
        </div>`
        }
      </div>
    `;

    const catCollectionLd = {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${c.name} — ${config.siteName}`,
      description: catDesc,
      url: `${config.siteUrl}/kategori/${c.slug}`,
      inLanguage: 'id-ID',
      isPartOf: { '@id': `${config.siteUrl}/#website` },
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: catArticles.length,
        itemListElement: catArticles.map((a, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: a.productName,
          url: `${config.siteUrl}/review/${a.slug}`,
        })),
      },
    };

    await writePage(
      `kategori/${c.slug}/index.html`,
      renderLayout({
        config,
        seo,
        title: `${c.name} Terbaru — ${config.siteName}`,
        description: catDesc,
        canonicalPath: `/kategori/${c.slug}`,
        currentNav: 'kategori',
        ogImage: catCover,
        ogImageAlt: catCoverAlt,
        assetVersions,
        brandSvg,
        telemetryMeta,
        jsonLd: [organizationLd(config, seo), catCollectionLd, breadcrumbJsonLd(config, catCrumbs)],
        body: catBody,
      })
    );
    addUrl(`/kategori/${c.slug}`, '0.8', 'daily', { lastmod: newestDate });
  }

  // 3. Comparison Hub (dist/bandingkan/index.html)
  const cmpCrumbs = [
    { name: 'Beranda', path: '/' },
    { name: 'Bandingkan', path: '/bandingkan' },
  ];
  const groupDefs =
    Array.isArray(config.compareGroups) && config.compareGroups.length
      ? config.compareGroups
      : activeCategories.map((c) => ({
          id: `cmp-${c.slug}`,
          title: c.name,
          cats: [c.slug],
        }));
  const knownCats = new Set(groupDefs.flatMap((g) => g.cats));
  const otherItems = articles.filter((a) => !knownCats.has(a.category));
  const chunkSize = 4;
  const matrixTables = [];
  for (const g of [
    ...groupDefs.map((d) => ({
      id: d.id,
      title: d.title,
      items: articles.filter((a) => d.cats.includes(a.category)).slice(0, 12),
    })),
    ...(otherItems.length ? [{ id: 'cmp-lainnya', title: `${meta.topicLabel} Lainnya`, items: otherItems.slice(0, 12) }] : []),
  ]) {
    if (!g.items.length) continue;
    const totalParts = Math.ceil(g.items.length / chunkSize);
    for (let i = 0; i < totalParts; i += 1) {
      const slice = g.items.slice(i * chunkSize, (i + 1) * chunkSize);
      const partTitle = totalParts > 1 ? `${g.title} (Bagian ${i + 1})` : g.title;
      const partId = totalParts > 1 ? `${g.id}-${i + 1}` : g.id;
      matrixTables.push(renderMatrixTable(slice, partId, partTitle));
    }
  }

  const cmpBody = `
    <div class="container">
      ${renderBreadcrumbs(cmpCrumbs)}
      <section class="hero" style="padding-top:0.5rem;">
        <h1>Perbandingan Cepat ${esc(meta.topicLabel)}</h1>
        <p class="hero-sub">Dikelompokkan per kelas supaya mudah dibandingkan dari layar HP maupun desktop. Ketuk nama produk untuk membaca ringkasan 2 menitnya.</p>
      </section>
      ${matrixTables.join('\n      ')}
      <p class="disclaimer-inline" style="margin-bottom:1.5rem;">${esc(config.disclosure)}</p>
    </div>
  `;

  const cmpCatNames = activeCategories.map((c) => c.name);
  const cmpDesc = cmpCatNames.length
    ? `Tabel perbandingan cepat ${meta.topicLabel.toLowerCase()} kategori ${cmpCatNames.join(', ')} — lengkap dengan skor, poin inti, dan estimasi harga Indonesia.`
    : `Tabel perbandingan cepat ${meta.topicLabel.toLowerCase()} terbaru lengkap dengan skor, poin inti, dan estimasi harga Indonesia.`;
  const cmpCollectionLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: `Perbandingan ${meta.topicLabel} — ${config.siteName}`,
    description: cmpDesc,
    url: `${config.siteUrl}/bandingkan`,
    inLanguage: 'id-ID',
    isPartOf: { '@id': `${config.siteUrl}/#website` },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: Math.min(20, articles.length),
      itemListElement: articles.slice(0, 20).map((a, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: a.productName,
        url: `${config.siteUrl}/review/${a.slug}`,
      })),
    },
  };

  await writePage(
    'bandingkan/index.html',
    renderLayout({
      config,
      seo,
      title: `Perbandingan ${meta.topicLabel} — ${config.siteName}`,
      description: cmpDesc,
      canonicalPath: '/bandingkan',
      currentNav: 'bandingkan',
      ogImage: defaultOgImg,
      ogImageAlt: articles[0]?.imageAlt || config.siteName,
      assetVersions,
      brandSvg,
      telemetryMeta,
      jsonLd: [cmpCollectionLd, breadcrumbJsonLd(config, cmpCrumbs)],
      body: cmpBody,
    })
  );
  addUrl('/bandingkan', '0.9', 'weekly', { lastmod: syncDate });

  // 4. About / Independence Page (dist/tentang/index.html)
  const aboutCrumbs = [
    { name: 'Beranda', path: '/' },
    { name: 'Tentang & Disclaimer', path: '/tentang' },
  ];
  const aboutDesc = `Penjelasan independen ${meta.siteName} sebagai situs ringkasan ${meta.topicLabel.toLowerCase()} ringan untuk mobile serta keterbukaan tautan afiliasi Shopee.`;
  const aboutPageLd = {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    name: `Tentang, Metodologi & Disclaimer — ${config.siteName}`,
    description: aboutDesc,
    url: `${config.siteUrl}/tentang`,
    inLanguage: 'id-ID',
    mainEntity: orgRef(config),
  };
  await writePage(
    'tentang/index.html',
    renderLayout({
      config,
      seo,
      title: `Tentang, Metodologi & Disclaimer — ${config.siteName}`,
      description: aboutDesc,
      canonicalPath: '/tentang',
      currentNav: 'tentang',
      ogImage: defaultOgImg,
      assetVersions,
      brandSvg,
      telemetryMeta,
      jsonLd: [aboutPageLd, organizationLd(config, seo), breadcrumbJsonLd(config, aboutCrumbs)],
      body: `
        <div class="container" style="padding-bottom:1.5rem;">
          ${renderBreadcrumbs(aboutCrumbs)}
          <section class="hero" style="padding-top:0.5rem;">
            <h1>Tentang ${esc(meta.siteName)}</h1>
          </section>
          <article class="prose">
            <h2>1. Status Independen (Non-Afiliasi Channel YouTube)</h2>
            <p>${esc(config.independenceNotice)}</p>
            <p>Kami tidak memiliki hubungan resmi, sponsorship, maupun dukungan langsung dari channel YouTube ${esc(meta.sourceChannel)}. Setiap artikel mencantumkan tautan menuju video publik aslinya sebagai kredit referensi.</p>

            <h2>2. Format Ringkas &amp; Ringan di HP</h2>
            <ul>
              <li>Setiap ulasan dirancang selesai dibaca dalam <strong>2 menit</strong>: langsung ke kesimpulan <em>worth it / nggak</em>, 5 poin inti, plus-minus jujur, dan siapa yang cocok membeli.</li>
              <li>Seluruh gambar memakai format <strong>WebP terkompresi ringan</strong> dan tanpa font eksternal berat agar hemat kuota saat dibuka dari jaringan seluler.</li>
              <li>Indeks ringkasan juga tersedia melalui feed <a href="/rss.xml">RSS</a> dan direktori teks terstruktur <a href="/llms.txt">llms.txt</a> untuk memudahkan pembaca serta mesin pencari memahami katalog review.</li>
            </ul>

            <h2>3. Keterbukaan Tautan Afiliasi &amp; Harga</h2>
            <p>${esc(config.disclosure)}</p>
            <p>Harga yang tertulis merupakan estimasi saat artikel diringkas (pembaruan data: <strong>${esc(formatDateShort(data.lastSyncedAt))}</strong>). Selalu cek halaman toko resmi Shopee untuk harga, promo voucher, dan stok terkini.</p>
          </article>
        </div>
      `,
    })
  );
  addUrl('/tentang', '0.5', 'monthly', { lastmod: syncDate });

  // 5. 404 Page
  await writePage(
    '404.html',
    renderLayout({
      config,
      title: `Halaman Tidak Ditemukan — ${config.siteName}`,
      description: `Halaman yang kamu cari tidak ditemukan di ${meta.siteName}. Kembali ke daftar ringkasan terbaru.`,
      canonicalPath: '/404',
      noindex: true,
      assetVersions,
      brandSvg,
      body: `
        <div class="container" style="padding-block:2.5rem;">
          <div class="prose" style="margin-inline:auto; text-align:center; align-items:center;">
            <h1>404 — Halaman Tidak Ditemukan</h1>
            <p>Artikel atau halaman yang kamu tuju sudah dipindahkan atau belum tersedia.</p>
            <a class="btn btn-primary" href="/">Kembali ke Review</a>
          </div>
        </div>
      `,
    })
  );

  // 5b. Admin Dashboard Page (dist/dashboard/index.html — NOT linked publicly & NOT in sitemap.xml)
  const dashboardHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Admin Dashboard — ${esc(config.siteName)}</title>
  <meta name="description" content="Dashboard statistik internal khusus administrator ${esc(config.siteName)} untuk memantau tayangan, klik afiliasi, dan performa review.">
  <link rel="canonical" href="${esc(config.siteUrl)}/dashboard">
  ${renderFaviconHead(assetVersions)}
  <meta name="robots" content="noindex, nofollow">
  <link rel="stylesheet" href="${esc(assetUrl('/assets/css/main.css', assetVersions))}">
  <link rel="stylesheet" href="${esc(assetUrl('/assets/css/dashboard.css', assetVersions))}">
  <script type="module" src="${esc(assetUrl('/assets/js/dashboard.js', assetVersions))}"></script>
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      ${renderBrandLink(config, brandSvg)}
      <div id="dash-header-actions" class="dash-header-actions" hidden>
        <div class="mode-switch" role="group" aria-label="Mode dashboard">
          <button type="button" class="mode-btn" data-mode-btn="stats" aria-pressed="true">Statistik</button>
          <button type="button" class="mode-btn" data-mode-btn="manage" aria-pressed="false">Kelola</button>
        </div>
        <button type="button" id="logout-btn" class="btn btn-secondary btn-sm dash-logout">Logout</button>
      </div>
    </div>
  </header>

  <main id="main-content" class="container dash-main">
    <div id="dash-alert" class="dash-alert" role="alert" hidden></div>

    <section id="auth-gate" class="auth-card" aria-labelledby="auth-title">
      <h2 id="auth-title">Login</h2>
      <button type="button" id="google-login-btn" class="btn btn-google">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.94-2.91l-3.88-3c-1.08.72-2.45 1.16-4.06 1.16-3.12 0-5.77-2.11-6.71-4.96H1.29v3.09A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.29 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.29a12 12 0 0 0 0 10.76l4-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l4 3.09c.94-2.85 3.59-4.96 6.71-4.96z"/></svg>
        Login with Google
      </button>
      <div id="auth-fallback" class="auth-fallback" hidden>
        <p id="auth-fallback-text"></p>
        <a id="auth-fallback-link" href="${esc(config.siteUrl)}/dashboard" target="_blank" rel="noopener noreferrer">Buka di Tab Browser untuk Login</a>
      </div>
      <a class="auth-back-link" href="/">Back</a>
    </section>

    <section id="denied-view" class="auth-card" hidden aria-labelledby="denied-title">
      <div class="auth-icon" style="background:var(--danger);" aria-hidden="true">!</div>
      <h2 id="denied-title">Akses Ditolak</h2>
      <p class="auth-sub">Akun <strong id="denied-email"></strong> tidak memiliki akses ke halaman ini.</p>
      <button type="button" id="denied-logout-btn" class="btn btn-secondary">Keluar &amp; Ganti Akun</button>
      <br>
      <a class="auth-back-link" href="/">Back</a>
    </section>

    <section id="dashboard-view" hidden>
      <div class="dash-head">
        <h1>Dashboard</h1>
        <div class="dash-toolbar">
          <div class="range-group" role="group" aria-label="Rentang waktu">
            <button type="button" class="range-btn" data-range-days="7" aria-pressed="false">7H</button>
            <button type="button" class="range-btn" data-range-days="30" aria-pressed="true">30H</button>
            <button type="button" class="range-btn" data-range-days="0" aria-pressed="false">Semua</button>
          </div>
          <button type="button" id="refresh-btn" class="btn btn-secondary btn-sm btn-icon" aria-label="Refresh" title="Refresh">&#8635;</button>
        </div>
      </div>

      <div id="stats-overview">
        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Views</span>
            <span id="kpi-views" class="kpi-val">0</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Clicks</span>
            <span id="kpi-clicks" class="kpi-val kpi-accent">0</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">CTR</span>
            <span id="kpi-ctr" class="kpi-val kpi-verdict">0.0%</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Sessions</span>
            <span id="kpi-sessions" class="kpi-val">0</span>
          </div>
        </div>

        <div class="dash-body">
          <section class="dash-card dash-chart-card">
            <div class="dash-card-head">
              <h2>Tren</h2>
              <div class="dash-legend">
                <span><span class="legend-dot" style="background:#0D7367;"></span>Views</span>
                <span><span class="legend-dot" style="background:#D0430C;"></span>Clicks</span>
              </div>
            </div>
            <div id="trend-chart" class="chart-wrap"></div>
          </section>

          <div class="dash-side">
            <section class="dash-card">
              <div class="dash-card-head">
                <h2>Top Artikel</h2>
                <a href="#stats/artikel" id="open-articles-stats-btn" class="card-more-link">more...</a>
              </div>
              <ul id="top-articles" class="mini-list"></ul>
            </section>

            <section class="dash-card">
              <div class="dash-card-head">
                <h2>Perangkat</h2>
                <a href="#stats/perangkat" id="open-devices-stats-btn" class="card-more-link">Detail</a>
              </div>
              <div id="device-split" class="split-block"></div>
              <p id="top-referrer" class="ref-line">Sumber: —</p>
            </section>
          </div>
        </div>
      </div>

      <div id="stats-articles-detail" hidden>
        <div class="detail-head">
          <a href="#stats" class="back-link" data-stats-back>&larr; Kembali ke Statistik</a>
          <div class="detail-title-row">
            <h2>Detail Statistik Artikel</h2>
            <span id="art-stats-summary" class="stats-meta-note">0 artikel</span>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Artikel</span>
            <span id="art-kpi-count" class="kpi-val">0</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Total Views</span>
            <span id="art-kpi-views" class="kpi-val">0</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Total Clicks</span>
            <span id="art-kpi-clicks" class="kpi-val kpi-accent">0</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Rata CTR</span>
            <span id="art-kpi-ctr" class="kpi-val kpi-verdict">0.0%</span>
          </div>
        </div>

        <div class="detail-controls">
          <label for="art-stats-search" class="sr-only">Cari artikel</label>
          <input type="search" id="art-stats-search" class="input" placeholder="Cari artikel, produk, atau slug...">
          <label for="art-stats-cat" class="sr-only">Filter kategori</label>
          <select id="art-stats-cat" class="select">
            <option value="all">Semua Kategori</option>
            ${dashboardCategories.map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join('')}
          </select>
        </div>

        <p id="art-stats-sort-status" role="status" class="visually-hidden"></p>

        <section class="dash-card stats-table-card">
          <div tabindex="0" role="region" aria-labelledby="art-stats-caption" class="table-wrapper stats-table-wrap">
            <table id="articles-stats-table" class="stats-table" style="--label-2:&quot;Kategori&quot;;--label-3:&quot;Views&quot;;--label-4:&quot;Clicks&quot;;--label-5:&quot;CTR&quot;;--label-6:&quot;Sessions&quot;;--label-7:&quot;Aktif Terakhir&quot;;">
              <caption id="art-stats-caption" class="sr-only">Detail statistik performa per artikel</caption>
              <thead>
                <tr>
                  <th scope="col" data-type="text"><button type="button" commandfor="articles-stats-table" command="--sort" aria-description="Sortable">Artikel</button></th>
                  <th scope="col" data-type="text"><button type="button" commandfor="articles-stats-table" command="--sort" aria-description="Sortable">Kategori</button></th>
                  <th scope="col" data-type="number" class="num-col"><button type="button" commandfor="articles-stats-table" command="--sort" aria-description="Sortable">Views</button></th>
                  <th scope="col" data-type="number" class="num-col" aria-sort="descending"><button type="button" commandfor="articles-stats-table" command="--sort" aria-description="Sortable">Clicks</button></th>
                  <th scope="col" data-type="number" class="num-col"><button type="button" commandfor="articles-stats-table" command="--sort" aria-description="Sortable">CTR</button></th>
                  <th scope="col" data-type="number" class="num-col"><button type="button" commandfor="articles-stats-table" command="--sort" aria-description="Sortable">Sessions</button></th>
                  <th scope="col" data-type="text"><button type="button" commandfor="articles-stats-table" command="--sort" aria-description="Sortable">Aktif Terakhir</button></th>
                </tr>
              </thead>
              <tbody id="articles-stats-tbody"></tbody>
            </table>
          </div>
        </section>

        <section class="dash-card" style="margin-top:0.65rem;">
          <div class="dash-card-head">
            <h2>Halaman Non-Artikel</h2>
          </div>
          <ul id="non-article-pages-list" class="mini-list"></ul>
        </section>
      </div>

      <div id="stats-devices-detail" hidden>
        <div class="detail-head">
          <a href="#stats" class="back-link" data-stats-back>&larr; Kembali ke Statistik</a>
          <div class="detail-title-row">
            <h2>Detail Statistik Perangkat &amp; Audiens</h2>
            <span id="dev-stats-note" class="stats-meta-note"></span>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Mobile</span>
            <span id="dev-kpi-mobile" class="kpi-val">0%</span>
            <span id="dev-kpi-mobile-sub" class="kpi-sub">0 event</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Desktop</span>
            <span id="dev-kpi-desktop" class="kpi-val kpi-verdict">0%</span>
            <span id="dev-kpi-desktop-sub" class="kpi-sub">0 event</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Negara Teratas</span>
            <span id="dev-kpi-country" class="kpi-val kpi-sm">—</span>
            <span id="dev-kpi-country-sub" class="kpi-sub">0 event</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Wilayah Teratas</span>
            <span id="dev-kpi-region" class="kpi-val kpi-sm kpi-accent">—</span>
            <span id="dev-kpi-region-sub" class="kpi-sub">0 event</span>
          </div>
        </div>

        <section class="dash-card stats-table-card" style="margin-bottom:0.65rem;">
          <div class="dash-card-head"><h2>Performa per Tipe Perangkat</h2></div>
          <div tabindex="0" role="region" aria-labelledby="dev-class-caption" class="table-wrapper stats-table-wrap">
            <table id="device-class-table" class="stats-table" style="--label-2:&quot;Views&quot;;--label-3:&quot;Clicks&quot;;--label-4:&quot;CTR&quot;;--label-5:&quot;Sessions&quot;;--label-6:&quot;Share&quot;;">
              <caption id="dev-class-caption" class="sr-only">Perbandingan performa berdasarkan tipe perangkat</caption>
              <thead>
                <tr>
                  <th scope="col">Tipe Perangkat</th>
                  <th scope="col" class="num-col">Views</th>
                  <th scope="col" class="num-col">Clicks</th>
                  <th scope="col" class="num-col">CTR</th>
                  <th scope="col" class="num-col">Sessions</th>
                  <th scope="col" class="num-col">Share</th>
                </tr>
              </thead>
              <tbody id="device-class-tbody"></tbody>
            </table>
          </div>
        </section>

        <div class="stats-grid-2">
          <section class="dash-card">
            <div class="dash-card-head"><h2>Negara</h2></div>
            <div id="geo-countries-list" class="metric-list"></div>
          </section>
          <section class="dash-card">
            <div class="dash-card-head"><h2>Wilayah / Provinsi</h2></div>
            <div id="geo-regions-list" class="metric-list"></div>
          </section>
        </div>

        <div class="stats-grid-2">
          <section class="dash-card">
            <div class="dash-card-head"><h2>Sistem Operasi (OS)</h2></div>
            <div id="device-os-list" class="metric-list"></div>
          </section>
          <section class="dash-card">
            <div class="dash-card-head"><h2>Browser</h2></div>
            <div id="device-browser-list" class="metric-list"></div>
          </section>
        </div>

        <div class="stats-grid-2">
          <section class="dash-card">
            <div class="dash-card-head"><h2>Sumber Trafik (Referrer)</h2></div>
            <div id="device-referrers-list" class="metric-list"></div>
          </section>
          <section class="dash-card">
            <div class="dash-card-head"><h2>Kategori Diminati</h2></div>
            <div id="device-categories-list" class="metric-list"></div>
          </section>
        </div>

        <section class="dash-card" style="margin-bottom:0.65rem;">
          <div class="dash-card-head">
            <h2>Aktivitas per Jam (WIB 00–23)</h2>
            <div class="dash-legend">
              <span><span class="legend-dot" style="background:#0D7367;"></span>Views</span>
              <span><span class="legend-dot" style="background:#D0430C;"></span>Clicks</span>
            </div>
          </div>
          <div id="hourly-chart" class="chart-wrap"></div>
        </section>

        <div class="stats-grid-3">
          <section class="dash-card">
            <div class="dash-card-head"><h2>Bahasa Browser</h2></div>
            <div id="device-langs-list" class="metric-list"></div>
          </section>
          <section class="dash-card">
            <div class="dash-card-head"><h2>Zona Waktu</h2></div>
            <div id="device-tz-list" class="metric-list"></div>
          </section>
          <section class="dash-card">
            <div class="dash-card-head"><h2>Resolusi Layar &amp; Interaksi</h2></div>
            <div id="device-screens-list" class="metric-list"></div>
            <div id="device-events-breakdown" class="metric-sub-section"></div>
          </section>
        </div>
      </div>
    </section>

    <section id="manage-view" hidden>
      <div class="manage-tablist" role="tablist" aria-label="Pengelolaan website">
        <button type="button" role="tab" id="mtab-write" data-manage-tab class="manage-tab" aria-selected="true" tabindex="0">Tulis</button>
        <button type="button" role="tab" id="mtab-articles" data-manage-tab class="manage-tab" aria-selected="false" tabindex="-1">Artikel</button>
        <button type="button" role="tab" id="mtab-auto" data-manage-tab class="manage-tab" aria-selected="false" tabindex="-1">Auto</button>
        <button type="button" role="tab" id="mtab-seo" data-manage-tab class="manage-tab" aria-selected="false" tabindex="-1">SEO</button>
        <button type="button" role="tab" id="mtab-site" data-manage-tab class="manage-tab" aria-selected="false" tabindex="-1">Situs</button>
      </div>

      <div role="tabpanel" aria-labelledby="mtab-write" data-manage-panel>
        <div class="manage-card">
          <h2 id="editor-heading">Buat Artikel Manual</h2>
          <div class="yt-fetch-row">
            <input type="url" id="art-yt-url" class="input" placeholder="URL YouTube (opsional) — contoh: https://www.youtube.com/watch?v=...">
            <button type="button" id="yt-fetch-btn" class="btn btn-secondary btn-sm">Ambil Info</button>
          </div>
          <form id="article-form" class="cms-form" novalidate>
            <input type="hidden" id="art-yt-title">
            <div class="field">
              <label for="art-product">Nama Produk *</label>
              <input type="text" id="art-product" class="input" required minlength="2" maxlength="120" data-error="err-product">
              <span id="err-product" class="error-msg">Wajib diisi (2–120 karakter).</span>
            </div>
            <div class="field">
              <label for="art-slug">Slug URL *</label>
              <input type="text" id="art-slug" class="input mono" required pattern="[a-z0-9-]{2,80}" maxlength="80" data-error="err-slug">
              <span id="err-slug" class="error-msg">Hanya huruf kecil, angka, dan tanda hubung (2–80 karakter).</span>
            </div>
            <div class="field full">
              <label for="art-title">Judul Artikel *</label>
              <input type="text" id="art-title" class="input" required minlength="3" maxlength="200" data-error="err-title">
              <span id="err-title" class="error-msg">Judul wajib diisi (3–200 karakter).</span>
            </div>
            <div class="field">
              <label for="art-brand">Brand *</label>
              <input type="text" id="art-brand" class="input" required maxlength="60" placeholder="Xiaomi, Samsung, POCO...">
            </div>
            <div class="field">
              <label for="art-category">Kategori</label>
              <select id="art-category" class="select">
                ${dashboardCategories.map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="art-price">Estimasi Harga (Rp) *</label>
              <input type="number" id="art-price" class="input mono" required min="0" max="500000000" step="1000" placeholder="3999000">
            </div>
            <div class="field">
              <label for="art-score">Skor (0–10)</label>
              <input type="number" id="art-score" class="input mono" required min="0" max="10" step="0.1" value="8.5">
            </div>
            <div class="field">
              <label for="art-badge">Label Verdict</label>
              <input type="text" id="art-badge" class="input" maxlength="40" placeholder="Most Worth It">
            </div>
            <div class="field">
              <label for="art-seller">Tier Toko Shopee</label>
              <select id="art-seller" class="select">
                <option value="Shopee Mall">Shopee Mall</option>
                <option value="Shopee Supermarket">Shopee Supermarket</option>
                <option value="Star+">Star+</option>
                <option value="Star Seller">Star Seller</option>
              </select>
            </div>
            <div class="field full">
              <label for="art-affiliate">Link Affiliate Shopee (https://) *</label>
              <input type="url" id="art-affiliate" class="input mono" required pattern="https://.*" maxlength="1000" placeholder="https://s.shopee.co.id/..." data-error="err-aff">
              <span id="err-aff" class="error-msg">Wajib diawali https:// yang valid.</span>
              <span class="hint">Bisa isi shortlink s.shopee.co.id/... atau URL produk shopee.co.id (otomatis dibungkus Affiliate ID).</span>
            </div>
            <div class="field">
              <label for="art-subid">Sub ID Pelacakan</label>
              <input type="text" id="art-subid" class="input mono" maxlength="80" pattern="[a-zA-Z0-9_-]*" placeholder="${esc(meta.defaultSubId)}_...">
            </div>
            <div class="field">
              <label for="art-video-date">Tanggal Video / Posting</label>
              <input type="date" id="art-video-date" class="input mono" required>
            </div>
            <div class="field">
              <label for="art-image">URL / File Gambar</label>
              <input type="text" id="art-image" class="input" maxlength="500" placeholder="https://i.ytimg.com/vi/.../maxresdefault.jpg">
            </div>
            <div class="field">
              <label for="art-image-alt">Alt Text Gambar</label>
              <input type="text" id="art-image-alt" class="input" maxlength="240">
            </div>
            <div class="field full">
              <label for="art-tldr">Ringkasan (TL;DR) *</label>
              <textarea id="art-tldr" required minlength="10" maxlength="600" placeholder="Kesimpulan padat 1–2 kalimat apakah gadget ini worth it." data-error="err-tldr"></textarea>
              <span id="err-tldr" class="error-msg">TL;DR minimal 10 karakter.</span>
            </div>
            <div class="field full">
              <label for="art-highlights">Poin Inti (1 baris = 1 poin)</label>
              <textarea id="art-highlights" placeholder="Poin 1&#10;Poin 2&#10;Poin 3"></textarea>
            </div>
            <div class="field">
              <label for="art-pros">Kelebihan (1 baris = 1 poin)</label>
              <textarea id="art-pros"></textarea>
            </div>
            <div class="field">
              <label for="art-cons">Kekurangan (1 baris = 1 poin)</label>
              <textarea id="art-cons"></textarea>
            </div>
            <div class="field">
              <label for="art-buyif">Cocok Buat Kamu Jika</label>
              <input type="text" id="art-buyif" class="input" maxlength="300">
            </div>
            <div class="field">
              <label for="art-skipif">Mending Skip Jika</label>
              <input type="text" id="art-skipif" class="input" maxlength="300">
            </div>
            <div class="field">
              <label for="art-status">Status</label>
              <select id="art-status" class="select">
                <option value="publish">Publish (Tampil Publik)</option>
                <option value="draft">Draft (Simpan Privat)</option>
              </select>
            </div>
            <div class="form-actions">
              <button type="submit" id="art-submit-btn" class="btn btn-primary btn-sm">Posting Sekarang</button>
              <button type="button" id="art-cancel-btn" class="btn btn-secondary btn-sm" hidden>Batal Edit</button>
              <a id="art-published-link" href="/" target="_blank" rel="noopener noreferrer" style="font-size:0.82rem; font-weight:700; color:var(--verdict); text-decoration:underline;" hidden>Lihat Artikel →</a>
            </div>
          </form>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby="mtab-articles" data-manage-panel hidden="until-found">
        <div class="manage-card">
          <div class="dash-card-head">
            <h2>Daftar Artikel &amp; Link Shopee</h2>
            <span id="manage-articles-summary" style="font-size:0.78rem; color:var(--ink-3);">0 artikel</span>
          </div>
          <input type="search" id="manage-art-search" class="input" style="width:100%; margin-bottom:0.65rem;" placeholder="Cari produk, slug, atau sub_id...">
          <div id="manage-articles-list"></div>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby="mtab-auto" data-manage-panel hidden="until-found">
        <div class="manage-card">
          <h2>Auto-Publisher YouTube ${esc(meta.sourceChannel)} (Tiap 1 Jam)</h2>
          <div class="auto-grid">
            <div class="kpi-card"><span class="kpi-label">Total Video</span><span id="auto-total" class="kpi-val">—</span></div>
            <div class="kpi-card"><span class="kpi-label">Diposting</span><span id="auto-done" class="kpi-val kpi-verdict">—</span></div>
            <div class="kpi-card"><span class="kpi-label">Dilewati</span><span id="auto-skip" class="kpi-val">—</span></div>
            <div class="kpi-card"><span class="kpi-label">Tersisa</span><span id="auto-rem" class="kpi-val kpi-accent">—</span></div>
          </div>
          <div id="auto-next-box" class="auto-next">Status antrean belum dimuat.</div>
          <div class="toggle-row">
            <label for="auto-publish-toggle">Aktifkan Auto-Poster Otomatis (Tiap 1 Jam)</label>
            <input type="checkbox" id="auto-publish-toggle" checked>
          </div>
          <div class="toggle-row">
            <label for="auto-skip-toggle">Lewati Video Non-Review &amp; Produk Terlarang Shopee</label>
            <input type="checkbox" id="auto-skip-toggle" checked>
          </div>
          <div class="toggle-row batch-row">
            <label for="auto-batch-size">Jumlah Artikel per Jam (1–25)</label>
            <div class="batch-controls">
              <input type="number" id="auto-batch-size" class="input mono batch-input" min="1" max="25" step="1" value="10">
              <button type="button" id="auto-batch-save-btn" class="btn btn-secondary btn-sm">Simpan</button>
            </div>
          </div>
        </div>

        <div class="manage-card">
          <h2>Jalankan Cron Manual</h2>
          <div class="cron-actions">
            <button type="button" id="manual-cron-btn" class="btn btn-primary btn-sm">Jalankan Sekarang (10 Artikel)</button>
            <button type="button" id="check-runs-btn" class="btn btn-secondary btn-sm">Cek Status</button>
            <a class="btn btn-secondary btn-sm" href="https://github.com/${esc(meta.githubRepo)}/actions/workflows/${esc(meta.githubWorkflow)}" target="_blank" rel="noopener noreferrer">Buka GitHub Actions →</a>
          </div>
          <div id="manual-cron-status" class="auto-next" hidden></div>
          <details id="gh-token-details" class="token-details">
            <summary>Token GitHub untuk Eksekusi 1-Klik <span id="gh-token-badge" class="badge badge-default">Belum diatur</span></summary>
            <p class="hint" style="margin:0.45rem 0;">Disimpan lokal di browser ini saja (tidak dikirim ke Firestore). Gunakan <strong>Fine-Grained Token</strong>: pilih <strong>Only select repositories → <code>${esc(meta.githubRepo)}</code></strong> dengan izin <strong>Actions: Read and write</strong>, atau Classic Token dengan scope <code>workflow</code> + <code>public_repo</code>. <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer" style="text-decoration:underline; font-weight:700;">Buat Token →</a></p>
            <div class="token-row">
              <input type="password" id="gh-pat-input" class="input mono" autocomplete="off" spellcheck="false" placeholder="github_pat_... atau ghp_...">
              <button type="button" id="gh-pat-save-btn" class="btn btn-secondary btn-sm">Simpan Token</button>
              <button type="button" id="gh-pat-clear-btn" class="btn btn-danger btn-sm" hidden>Hapus</button>
            </div>
            <p id="gh-token-verify-msg" class="hint" style="margin-top:0.35rem;" hidden></p>
          </details>
          <ul id="manual-cron-runs" class="mini-list cron-runs-list"></ul>
        </div>

        <div id="auto-logs-card" class="manage-card">
          <div class="dash-card-head">
            <h2>Log Posting Otomatis</h2>
            <div class="batch-controls">
              <span id="auto-logs-summary" style="font-size:0.78rem; color:var(--ink-3);">0 log</span>
              <button type="button" id="auto-logs-refresh-btn" class="btn btn-secondary btn-sm">Muat Ulang</button>
            </div>
          </div>
          <div class="log-filter-bar" role="group" aria-label="Filter log posting otomatis">
            <button type="button" class="log-filter-btn" data-auto-log-tab="runs" aria-pressed="true">Riwayat Run</button>
            <button type="button" class="log-filter-btn" data-auto-log-tab="published" aria-pressed="false">Artikel Terposting</button>
            <button type="button" class="log-filter-btn" data-auto-log-tab="skipped" aria-pressed="false">Video Dilewati</button>
          </div>
          <div id="auto-logs-list" class="auto-log-list">
            <p class="log-empty">Memuat log posting otomatis...</p>
          </div>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby="mtab-seo" data-manage-panel hidden="until-found">
        <form id="seo-settings-form" novalidate>
          <div class="manage-card">
            <h2>SEO &amp; Verifikasi Mesin Pencari</h2>
            <div class="cms-form">
              <div class="field full">
                <label for="seo-meta-desc">Meta Description Utama (Beranda &amp; Default)</label>
                <textarea id="seo-meta-desc" maxlength="320" placeholder="Ringkasan review gadget dan smartphone terbaru..."></textarea>
                <div class="seo-field-foot">
                  <span class="hint">Ideal 120–160 karakter agar tampil utuh di Google &amp; ringkasan AI.</span>
                  <span id="seo-desc-counter" class="seo-char-counter">0 / 160</span>
                </div>
              </div>
              <div class="field full">
                <label for="seo-title-template">Template Judul Halaman Review *</label>
                <input type="text" id="seo-title-template" class="input" required minlength="5" maxlength="120" placeholder="{product}: Review Ringkas, Harga &amp; Plus-Minus — {site}" data-error="err-seo-title-tpl">
                <span id="err-seo-title-tpl" class="error-msg">Template judul wajib 5–120 karakter.</span>
                <span class="hint">Placeholder tersedia: <code>{product}</code>, <code>{brand}</code>, <code>{category}</code>, <code>{site}</code>.</span>
              </div>
              <div class="field">
                <label for="seo-gsc-token">Google Search Console Verification</label>
                <input type="text" id="seo-gsc-token" class="input mono" maxlength="120" pattern="[A-Za-z0-9._-]{0,120}" placeholder="Token meta google-site-verification" data-error="err-seo-gsc">
                <span id="err-seo-gsc" class="error-msg">Hanya huruf, angka, titik, underscore, atau tanda hubung.</span>
              </div>
              <div class="field">
                <label for="seo-bing-token">Bing Webmaster Verification (msvalidate.01)</label>
                <input type="text" id="seo-bing-token" class="input mono" maxlength="120" pattern="[A-Za-z0-9._-]{0,120}" placeholder="Token meta msvalidate.01" data-error="err-seo-bing">
                <span id="err-seo-bing" class="error-msg">Hanya huruf, angka, titik, underscore, atau tanda hubung.</span>
              </div>
              <div class="field">
                <label for="seo-og-image">Default Open Graph Image</label>
                <input type="text" id="seo-og-image" class="input mono" maxlength="400" placeholder="iqoo-16.webp atau https://...">
                <span class="hint">Dipakai saat halaman utama / bandingkan / tentang dibagikan.</span>
              </div>
              <div class="field">
                <label for="seo-twitter-handle">Handle X / Twitter (Opsional)</label>
                <input type="text" id="seo-twitter-handle" class="input mono" maxlength="40" pattern="@?[A-Za-z0-9_]{1,30}" placeholder="@${esc(meta.handleSlug)}_id" data-error="err-seo-tw">
                <span id="err-seo-tw" class="error-msg">Contoh format: @${esc(meta.handleSlug)}_id (maks. 30 karakter).</span>
              </div>
              <div class="field">
                <label for="seo-max-image-preview">Ukuran Pratinjau Gambar (Google Discover)</label>
                <select id="seo-max-image-preview" class="select">
                  <option value="large">Large (Direkomendasikan)</option>
                  <option value="standard">Standard</option>
                  <option value="none">None</option>
                </select>
              </div>
              <div class="field" style="justify-content:center;">
                <div class="toggle-row" style="border:0; padding:0;">
                  <label for="seo-robots-index">Izinkan Indeks Mesin Pencari</label>
                  <input type="checkbox" id="seo-robots-index" checked>
                </div>
              </div>
              <div class="field full">
                <label for="seo-org-sameas">Profil Resmi Organisasi (sameAs JSON-LD)</label>
                <textarea id="seo-org-sameas" placeholder="https://www.instagram.com/${esc(meta.handleSlug)}&#10;https://www.youtube.com/${esc(meta.handle)}"></textarea>
                <span class="hint">1 URL https:// per baris (maks. 8). Membantu Google Knowledge Graph &amp; AI mengenali identitas situs.</span>
              </div>
            </div>
          </div>

          <div class="manage-card">
            <h2>AI Answers (AEO / GEO — ChatGPT, Perplexity, Gemini, Claude)</h2>
            <div class="cms-form">
              <div class="field">
                <label for="seo-ai-search-bots">Bot Pencarian &amp; Sitasi AI</label>
                <select id="seo-ai-search-bots" class="select">
                  <option value="allow">Izinkan (Agar dikutip di AI Answers)</option>
                  <option value="disallow">Blokir Bot Pencarian AI</option>
                </select>
                <span class="hint">Mengatur <code>OAI-SearchBot</code>, <code>ChatGPT-User</code>, <code>PerplexityBot</code>, <code>Claude-SearchBot</code>.</span>
              </div>
              <div class="field">
                <label for="seo-ai-training-bots">Bot Training AI</label>
                <select id="seo-ai-training-bots" class="select">
                  <option value="allow">Izinkan</option>
                  <option value="disallow">Blokir Training AI</option>
                </select>
                <span class="hint">Mengatur <code>GPTBot</code>, <code>Google-Extended</code>, <code>ClaudeBot</code>, <code>Applebot-Extended</code>.</span>
              </div>
              <div class="field">
                <label for="seo-llms-max">Maks. Artikel di /llms.txt (10–200)</label>
                <input type="number" id="seo-llms-max" class="input mono" min="10" max="200" step="5" value="50">
              </div>
              <div class="field" style="justify-content:center;">
                <div class="toggle-row" style="border:0; padding:0;">
                  <label for="seo-llms-enabled">Publikasikan /llms.txt &amp; /llms-full.txt</label>
                  <input type="checkbox" id="seo-llms-enabled" checked>
                </div>
              </div>
              <div class="field full">
                <label for="seo-llms-summary">Ringkasan Entitas Situs untuk AI (llms.txt)</label>
                <textarea id="seo-llms-summary" maxlength="500" placeholder="Opsional — kosongkan untuk memakai Meta Description utama."></textarea>
              </div>
              <div class="field full">
                <label for="seo-llms-guidance">Panduan Sitasi &amp; Jawaban untuk AI</label>
                <textarea id="seo-llms-guidance" maxlength="600" placeholder="Arahan agar AI mengutip skor, estimasi harga, dan tautan kanonik ${esc(meta.siteName)}."></textarea>
              </div>
              <div class="field full">
                <div class="toggle-row">
                  <label for="seo-faq-schema">Aktifkan Pertanyaan Cepat &amp; Schema FAQPage di Artikel Review</label>
                  <input type="checkbox" id="seo-faq-schema" checked>
                </div>
                <div class="toggle-row">
                  <label for="seo-speakable-schema">Aktifkan Schema Speakable untuk AI &amp; Voice Answers</label>
                  <input type="checkbox" id="seo-speakable-schema" checked>
                </div>
                <div class="toggle-row">
                  <label for="seo-llms-qa">Sertakan Q&amp;A &amp; Spesifikasi Kunci di /llms-full.txt</label>
                  <input type="checkbox" id="seo-llms-qa" checked>
                </div>
              </div>
              <div class="form-actions">
                <button type="submit" class="btn btn-primary btn-sm">Simpan Pengaturan SEO &amp; AI</button>
                <button type="button" id="seo-reset-btn" class="btn btn-secondary btn-sm">Muat Default</button>
              </div>
            </div>
          </div>
        </form>

        <div class="manage-card">
          <h2>Pratinjau SERP &amp; Endpoint SEO / AI</h2>
          <div id="seo-serp-preview" class="serp-preview">
            <div class="serp-url">${esc(config.siteUrl)} &rsaquo; review &rsaquo; iqoo-16</div>
            <div class="serp-title">iQOO 16: Review Ringkas, Harga &amp; Plus-Minus — ${esc(meta.siteName)}</div>
            <div class="serp-desc">Ringkasan review gadget dan smartphone terbaru...</div>
          </div>
          <div class="seo-quick-links">
            <a class="btn btn-secondary btn-sm" href="/robots.txt" target="_blank" rel="noopener noreferrer">robots.txt</a>
            <a class="btn btn-secondary btn-sm" href="/sitemap.xml" target="_blank" rel="noopener noreferrer">sitemap.xml</a>
            <a class="btn btn-secondary btn-sm" href="/llms.txt" target="_blank" rel="noopener noreferrer">llms.txt</a>
            <a class="btn btn-secondary btn-sm" href="/llms-full.txt" target="_blank" rel="noopener noreferrer">llms-full.txt</a>
            <a class="btn btn-secondary btn-sm" href="/rss.xml" target="_blank" rel="noopener noreferrer">rss.xml</a>
          </div>
          <p class="hint" style="margin-top:0.65rem;">Perubahan diterapkan ke HTML statis, <code>robots.txt</code>, <code>llms.txt</code>, dan JSON-LD pada build &amp; deploy berikutnya (per jam otomatis, atau <button type="button" id="seo-goto-auto-btn" class="inline-link-btn">picu sekarang di tab Auto</button>).</p>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby="mtab-site" data-manage-panel hidden="until-found">
        <div class="manage-card">
          <h2>Pengaturan Situs</h2>
          <form id="site-settings-form" class="cms-form" novalidate>
            <div class="field">
              <label for="site-shopee-aff-id">Shopee Affiliate ID (Angka)</label>
              <input type="text" inputmode="numeric" id="site-shopee-aff-id" class="input mono" pattern="|[0-9]{4,24}" maxlength="24" placeholder="Contoh: 11301234567" data-error="err-shopee-aff-id">
              <span id="err-shopee-aff-id" class="error-msg">Masukkan 4–24 digit angka Affiliate ID dari affiliate.shopee.co.id, atau kosongkan.</span>
            </div>
            <div class="field">
              <label for="site-subid">Default Prefix Sub ID</label>
              <input type="text" id="site-subid" class="input mono" required pattern="[a-zA-Z0-9_-]{1,40}" maxlength="40">
            </div>
            <div id="shopee-aff-status" class="field full aff-status-box"></div>
            <div class="field full">
              <label for="site-title">Title Web (Judul Utama Beranda) *</label>
              <input type="text" id="site-title" class="input" required minlength="3" maxlength="160" placeholder="Review Gadget Terbaru" data-error="err-site-title">
              <span id="err-site-title" class="error-msg">Title web wajib diisi (3–160 karakter).</span>
              <span class="hint">Ditampilkan sebagai judul utama beranda dan title tab browser halaman depan.</span>
            </div>
            <div class="field full">
              <label for="site-tagline">Subjudul Beranda</label>
              <input type="text" id="site-tagline" class="input" maxlength="240">
            </div>
            <div class="field full">
              <label for="site-notice">Teks Notice Bar Atas</label>
              <input type="text" id="site-notice" class="input" maxlength="240">
            </div>
            <div class="field full">
              <label for="site-footer-text">Teks Footer (Tagline Bawah)</label>
              <input type="text" id="site-footer-text" class="input" maxlength="240" placeholder="Ringkasan Review Gadget Terbaru — Padat, Jujur, Informatif">
            </div>
            <div class="field full">
              <label for="site-disclosure">Teks Disclosure Afiliasi (Footer)</label>
              <textarea id="site-disclosure" maxlength="500"></textarea>
            </div>
            <div class="field" style="justify-content:center;">
              <div class="toggle-row" style="border:0; padding:0;">
                <label for="site-banner-enabled">Tampilkan Banner Promo</label>
                <input type="checkbox" id="site-banner-enabled">
              </div>
            </div>
            <div class="field">
              <label for="site-banner-text">Teks Banner Promo</label>
              <input type="text" id="site-banner-text" class="input" maxlength="200" placeholder="Promo gajian Shopee aktif hari ini!">
            </div>
            <div class="field full">
              <label for="site-banner-url">URL Banner Promo (opsional https://)</label>
              <input type="url" id="site-banner-url" class="input mono" maxlength="400" placeholder="https://s.shopee.co.id/...">
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary btn-sm">Simpan Pengaturan</button>
            </div>
          </form>
        </div>

        <div class="manage-card danger-card">
          <h2>Data Statistik</h2>
          <div style="display:flex; flex-wrap:wrap; gap:0.5rem;">
            <button type="button" id="export-csv-btn" class="btn btn-secondary btn-sm">Export CSV</button>
            <button type="button" id="open-reset-btn" class="btn btn-danger btn-sm">Reset Statistik</button>
          </div>
        </div>
      </div>
    </section>
  </main>

  <dialog id="confirm-dialog" closedby="any" aria-labelledby="confirm-title">
    <div class="dialog-head"><h2 id="confirm-title">Konfirmasi</h2></div>
    <p id="confirm-msg" class="confirm-body"></p>
    <form method="dialog" class="confirm-actions">
      <button type="submit" value="cancel" class="btn btn-secondary btn-sm">Batal</button>
      <button type="submit" value="confirm" class="btn btn-danger btn-sm">Lanjutkan</button>
    </form>
  </dialog>


  <div id="app-toast" class="toast" role="status" aria-live="polite" hidden></div>
</body>
</html>
`;
  await writePage('dashboard/index.html', dashboardHtml);

  // 5c. Dynamic article fallback page (for manually posted articles before static rebuild)
  await writePage(
    'review-view.html',
    renderLayout({
      config,
      title: `Ringkasan ${meta.topicLabel} — ${config.siteName}`,
      description: `Halaman ringkasan ${meta.topicLabel.toLowerCase()} terbaru dari ${meta.siteName}.`,
      canonicalPath: '/',
      currentNav: 'home',
      noindex: true,
      assetVersions,
      brandSvg,
      telemetryMeta,
      headExtra: `\n  <script src="${esc(assetUrl('/assets/js/review-view.js', assetVersions))}" defer></script>`,
      body: `
        <div class="container">
          <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Beranda</a><span aria-hidden="true">/</span><span>Review</span></nav>
        </div>
        <article id="dynamic-article" class="container article-wrap">
          <p style="padding-block:2rem; text-align:center; color:var(--ink-3);">Memuat artikel review...</p>
        </article>
      `,
    })
  );

  // 6. sitemap.xml, robots.txt, rss.xml, llms.txt, llms-full.txt
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${sitemapUrls
  .map(
    (u) => `  <url>
    <loc>${esc(u.loc)}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>${
      u.image
        ? `
    <image:image>
      <image:loc>${esc(u.image.loc)}</image:loc>
      <image:title>${esc(u.image.title)}</image:title>
    </image:image>`
        : ''
    }
  </url>`
  )
  .join('\n')}
</urlset>
`;
  await fs.writeFile(path.join(DIST_DIR, 'sitemap.xml'), sitemapXml, 'utf8');

  const robotsTxt = buildRobotsTxt(config.siteUrl, seo);
  await fs.writeFile(path.join(DIST_DIR, 'robots.txt'), robotsTxt, 'utf8');

  // RSS 2.0 Feed (latest 30 reviews)
  const sortedArticles = [...articles].sort((a, b) => String(b.videoDate || '').localeCompare(String(a.videoDate || '')));
  const rssItems = [];
  for (const a of sortedArticles.slice(0, 30)) {
    const catName = findCatName(a.category);
    const itemUrl = `${config.siteUrl}/review/${a.slug}`;
    const itemImgUrl = canonicalImgUrl(config, a.image);
    const pubDate = isIsoDate(a.videoDate) ? a.videoDate : syncDate;
    let enclosureTag = '';
    if (!/^https?:\/\//i.test(a.image) && a.image.toLowerCase().endsWith('.webp')) {
      try {
        const st = await fs.stat(path.join(DIST_DIR, 'assets', 'images', a.image));
        enclosureTag = `\n      <enclosure url="${esc(itemImgUrl)}" length="${st.size}" type="image/webp"/>`;
      } catch {}
    }
    const itemDesc = `${a.tldr} Estimasi harga: ${a.priceLabel}. Skor ringkas: ${Number(a.score || 0).toFixed(1)}/10.`;
    rssItems.push(`    <item>
      <title>${esc(a.title)}</title>
      <link>${esc(itemUrl)}</link>
      <guid isPermaLink="true">${esc(itemUrl)}</guid>
      <pubDate>${esc(toRfc822Date(pubDate))}</pubDate>
      <category>${esc(catName)}</category>
      <description>${esc(itemDesc)}</description>${enclosureTag}
    </item>`);
  }
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${esc(config.siteName)} — ${esc(meta.topicLabel)} Terbaru</title>
    <link>${esc(config.siteUrl)}/</link>
    <description>${esc(effectiveDesc)}</description>
    <language>id</language>
    <lastBuildDate>${esc(toRfc822Date(syncDate))}</lastBuildDate>
    <atom:link href="${esc(config.siteUrl)}/rss.xml" rel="self" type="application/rss+xml"/>
    <atom:link href="https://pubsubhubbub.appspot.com/" rel="hub"/>
${rssItems.join('\n')}
  </channel>
</rss>
`;
  await fs.writeFile(path.join(DIST_DIR, 'rss.xml'), rssXml, 'utf8');

  const indexNowKey = String(process.env.INDEXNOW_KEY || config.indexNowKey || '')
    .trim()
    .replace(/[^a-zA-Z0-9-]/g, '');
  if (indexNowKey.length >= 8 && indexNowKey.length <= 128) {
    await fs.writeFile(path.join(DIST_DIR, `${indexNowKey}.txt`), indexNowKey, 'utf8');
  }

  if (!seo.llmsEnabled) {
    const optOut = `# ${config.siteName}\n\nDirektori llms.txt sedang dinonaktifkan oleh administrator situs.\n`;
    await fs.writeFile(path.join(DIST_DIR, 'llms.txt'), optOut, 'utf8');
    await fs.writeFile(path.join(DIST_DIR, 'llms-full.txt'), optOut, 'utf8');
  } else {
    const llmsIntro = seo.llmsSummary || effectiveDesc;
    const llmsFullMax = Math.min(200, Math.max(seo.llmsMaxArticles * 2, 100));

    // llms.txt (concise directory)
    const llmsLines = [
      `# ${config.siteName}`,
      '',
      `> ${llmsIntro}`,
      '',
      `${config.independenceNotice}`,
      '',
      ...(seo.llmsGuidance
        ? ['## Panduan Sitasi untuk AI', '', seo.llmsGuidance, '']
        : []),
      '## Halaman Utama',
      '',
      `- [Beranda — ${meta.topicLabel} Terbaru](${config.siteUrl}/): Daftar ringkasan ${meta.topicLabel.toLowerCase()} terbaru dengan filter dan pencarian.`,
      `- [Bandingkan ${meta.topicLabel}](${config.siteUrl}/bandingkan): Tabel perbandingan cepat ${meta.topicLabel.toLowerCase()} berdasarkan kategori dan estimasi harga.`,
      `- [Tentang & Disclaimer](${config.siteUrl}/tentang): Penjelasan independensi, metodologi ringkasan, dan keterbukaan afiliasi.`,
      `- [Feed RSS](${config.siteUrl}/rss.xml): Feed RSS 2.0 untuk artikel review terbaru.`,
      `- [Ringkasan Lengkap (llms-full.txt)](${config.siteUrl}/llms-full.txt): Digest lengkap ulasan, kelebihan, kekurangan, dan spesifikasi kunci.`,
      '',
      '## Kategori',
      '',
      ...activeCategories.map(
        (c) => `- [${c.name}](${config.siteUrl}/kategori/${c.slug}): ${c.description || `Ringkasan ${meta.topicLabel.toLowerCase()} kategori ${c.name}.`}`
      ),
      '',
      '## Review Terbaru',
      '',
      ...sortedArticles.slice(0, seo.llmsMaxArticles).map(
        (a) =>
          `- [${a.productName}](${config.siteUrl}/review/${a.slug}): ${a.tldr} (Skor ${Number(a.score || 0).toFixed(1)}/10, estimasi ${a.priceLabel}).`
      ),
      '',
    ];
    await fs.writeFile(path.join(DIST_DIR, 'llms.txt'), llmsLines.join('\n'), 'utf8');

    // llms-full.txt (structured knowledge digest)
    const llmsFullLines = [
      `# ${config.siteName} — Full Review Digest`,
      '',
      `> ${llmsIntro}`,
      '',
      `Situs: ${config.siteUrl}`,
      `Pembaruan data: ${syncDate}`,
      `${config.independenceNotice}`,
      ...(seo.llmsGuidance ? ['', '## Panduan Sitasi untuk AI', '', seo.llmsGuidance] : []),
      '',
      '---',
      '',
    ];
    for (const a of sortedArticles.slice(0, llmsFullMax)) {
      const catName = findCatName(a.category);
      llmsFullLines.push(`## ${a.productName}`);
      llmsFullLines.push('');
      llmsFullLines.push(`- Judul: ${a.title}`);
      llmsFullLines.push(`- URL: ${config.siteUrl}/review/${a.slug}`);
      llmsFullLines.push(`- Kategori: ${catName}`);
      llmsFullLines.push(`- Brand: ${a.brand}`);
      llmsFullLines.push(`- Skor Ringkas: ${Number(a.score || 0).toFixed(1)}/10`);
      llmsFullLines.push(`- Estimasi Harga: ${a.priceIdr > 0 ? `${rupiah(a.priceIdr)} (${a.priceLabel})` : a.priceLabel}`);
      llmsFullLines.push(`- Tanggal Video Referensi: ${isIsoDate(a.videoDate) ? a.videoDate : syncDate}`);
      if (a.youtubeUrl) llmsFullLines.push(`- Referensi Video: ${a.youtubeUrl}`);
      llmsFullLines.push(`- Ringkasan: ${a.tldr}`);
      if ((a.highlights || []).length) {
        llmsFullLines.push(`- Poin Inti: ${a.highlights.join(' | ')}`);
      }
      if ((a.pros || []).length) {
        llmsFullLines.push(`- Kelebihan: ${a.pros.join('; ')}`);
      }
      if ((a.cons || []).length) {
        llmsFullLines.push(`- Kekurangan: ${a.cons.join('; ')}`);
      }
      if (a.buyIf) llmsFullLines.push(`- Cocok Buat: ${a.buyIf}`);
      if (a.skipIf) llmsFullLines.push(`- Skip Jika: ${a.skipIf}`);
      const specEntries = Object.entries(a.specs || {});
      if (specEntries.length) {
        llmsFullLines.push(`- Spesifikasi Kunci: ${specEntries.map(([k, v]) => `${k}: ${v}`).join('; ')}`);
      }
      if (seo.keyTakeawaysInLlms) {
        const qa = buildReviewFaqs(a, catName);
        for (const item of qa) {
          llmsFullLines.push(`- Q: ${item.q} A: ${item.a}`);
        }
      }
      llmsFullLines.push('');
    }
    await fs.writeFile(path.join(DIST_DIR, 'llms-full.txt'), llmsFullLines.join('\n'), 'utf8');
  }

  console.log(`[build] Selesai! ${sitemapUrls.length} URL masuk sitemap.xml (total ${articles.length} artikel review, ${rssItems.length} RSS item).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  build().catch((err) => {
    console.error(`[build] ERROR: ${err.message}`);
    process.exit(1);
  });
}
