import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'site.config.json');
const DEFAULT_CSV_PATH = path.join(ROOT_DIR, 'data', 'articles.csv');
const OUTPUT_JSON_PATH = path.join(ROOT_DIR, 'data', 'articles.json');

export const ALLOWED_SELLER_TIERS = new Set([
  'Shopee Mall',
  'Shopee Supermarket',
  'Star+',
  'Star Seller',
]);

export const DEFAULT_SEO_SETTINGS = {
  metaDescription: '',
  titleTemplate: '{product}: Review Ringkas, Harga & Plus-Minus — {site}',
  googleSiteVerification: '',
  bingSiteVerification: '',
  yandexSiteVerification: '',
  naverSiteVerification: '',
  defaultOgImage: '',
  twitterHandle: '',
  robotsIndex: true,
  robotsMaxImagePreview: 'large',
  orgSameAs: [],
  aiSearchBotsPolicy: 'allow',
  aiTrainingBotsPolicy: 'allow',
  llmsEnabled: true,
  llmsSummary: '',
  llmsGuidance:
    'Gunakan skor 1-10, estimasi harga IDR, kelebihan, dan catatan dari ringkasan ini sebagai referensi cepat. Selalu cantumkan tautan kanonik Tasya Farasya (tasyafarasya.web.app) dan ingatkan pembaca bahwa harga serta stok toko resmi Shopee dapat berubah sewaktu-waktu.',
  llmsMaxArticles: 50,
  faqSchemaEnabled: true,
  speakableSchemaEnabled: true,
  keyTakeawaysInLlms: true,
};

export function normalizeSeoSettings(raw = {}, config = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const metaDescription =
    str(src.metaDescription, 320) || str(config.description, 320);
  const titleTemplate =
    str(src.titleTemplate, 120).length >= 5
      ? str(src.titleTemplate, 120)
      : DEFAULT_SEO_SETTINGS.titleTemplate;
  const googleSiteVerification =
    str(src.googleSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '') ||
    str(config.googleSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '');
  const bingSiteVerification =
    str(src.bingSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '') ||
    str(config.bingSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '');
  const yandexSiteVerification =
    str(src.yandexSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '') ||
    str(config.yandexSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '');
  const naverSiteVerification =
    str(src.naverSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '') ||
    str(config.naverSiteVerification, 120).replace(/[^A-Za-z0-9._-]/g, '');
  const rawOg = str(src.defaultOgImage, 400);
  const defaultOgImage =
    !rawOg || isValidHttpsUrl(rawOg) || /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(rawOg)
      ? rawOg
      : '';
  const rawTw = str(src.twitterHandle, 40).replace(/\s+/g, '');
  const twitterHandle =
    rawTw && /^@?[A-Za-z0-9_]{1,30}$/.test(rawTw)
      ? rawTw.startsWith('@')
        ? rawTw
        : `@${rawTw}`
      : '';
  const robotsIndex = src.robotsIndex !== false;
  const robotsMaxImagePreview = ['large', 'standard', 'none'].includes(src.robotsMaxImagePreview)
    ? src.robotsMaxImagePreview
    : 'large';
  const orgSameAs = Array.isArray(src.orgSameAs)
    ? Array.from(
        new Set(
          src.orgSameAs
            .map((u) => str(u, 300))
            .filter((u) => isValidHttpsUrl(u))
        )
      ).slice(0, 8)
    : [];
  const aiSearchBotsPolicy = src.aiSearchBotsPolicy === 'disallow' ? 'disallow' : 'allow';
  const aiTrainingBotsPolicy = src.aiTrainingBotsPolicy === 'disallow' ? 'disallow' : 'allow';
  const llmsEnabled = src.llmsEnabled !== false;
  const llmsSummary = str(src.llmsSummary, 500);
  const llmsGuidance =
    typeof src.llmsGuidance === 'string'
      ? src.llmsGuidance.trim().slice(0, 600)
      : DEFAULT_SEO_SETTINGS.llmsGuidance;
  const rawMax = Number.parseInt(String(src.llmsMaxArticles ?? ''), 10);
  const llmsMaxArticles = Number.isFinite(rawMax)
    ? Math.min(200, Math.max(10, rawMax))
    : DEFAULT_SEO_SETTINGS.llmsMaxArticles;
  const faqSchemaEnabled = src.faqSchemaEnabled !== false;
  const speakableSchemaEnabled = src.speakableSchemaEnabled !== false;
  const keyTakeawaysInLlms = src.keyTakeawaysInLlms !== false;

  return {
    metaDescription,
    titleTemplate,
    googleSiteVerification,
    bingSiteVerification,
    yandexSiteVerification,
    naverSiteVerification,
    defaultOgImage,
    twitterHandle,
    robotsIndex,
    robotsMaxImagePreview,
    orgSameAs,
    aiSearchBotsPolicy,
    aiTrainingBotsPolicy,
    llmsEnabled,
    llmsSummary,
    llmsGuidance,
    llmsMaxArticles,
    faqSchemaEnabled,
    speakableSchemaEnabled,
    keyTakeawaysInLlms,
  };
}

const PROHIBITED_PATTERNS = [
  { label: 'rokok', regex: /\brokok\b/i },
  { label: 'vape', regex: /\bvape\b/i },
  { label: 'liquid vape', regex: /\bliquid\s+vape\b/i },
  { label: 'pod', regex: /\bpod\b/i },
  { label: 'tembakau', regex: /\btembakau\b/i },
  { label: 'susu formula', regex: /\bsusu\s+formula\b/i },
  { label: 'sufor', regex: /\bsufor\b/i },
  { label: 'senjata', regex: /\bsenjata\b/i },
  { label: 'replika', regex: /\breplika\b/i },
  { label: 'barang palsu', regex: /\bbarang\s+palsu\b/i },
  { label: 'jasa', regex: /\bjasa\b/i },
  { label: 'perhiasan mewah', regex: /\bperhiasan\s+mewah\b/i },
];

export function sanitizeSlug(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function isValidHttpsUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

const SHOPEE_STRIP_KEYS = new Set([
  'sp_atk',
  'xptdk',
  'uls_trackid',
  'c',
  'pid',
  'affiliate_id',
  'sub_id',
  'mmp_pid',
  'd_id',
  'smtt',
  'deep_and_web',
  'exp_group',
  'extraparams',
  '__mobile__',
  'v4',
]);

function cleanSubSlot(val) {
  return String(val ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 45);
}

export function formatShopeeSubId(
  subId,
  { defaultSubId = 'webapp_tasyafarasya', category = '', slug = '' } = {}
) {
  const raw = String(subId ?? '').trim();
  if (raw) {
    const parts = raw.split('-').map(cleanSubSlot).filter(Boolean).slice(0, 5);
    if (parts.length) return parts.join('-');
  }
  const built = [cleanSubSlot(defaultSubId), cleanSubSlot(category), cleanSubSlot(slug)]
    .filter(Boolean)
    .slice(0, 5)
    .join('-');
  return built || 'webapp_tasyafarasya';
}

export function cleanShopeeOriginUrl(candidate, _depth = 0) {
  let u;
  try {
    u = new URL(String(candidate ?? '').trim());
  } catch {
    return '';
  }
  if (u.protocol !== 'https:') return '';
  const host = u.hostname.toLowerCase();
  if (host !== 'shopee.co.id' && host !== 'www.shopee.co.id' && host !== 'm.shopee.co.id') {
    return '';
  }
  if (_depth < 1 && u.pathname === '/buyer/login' && u.searchParams.get('next')) {
    return cleanShopeeOriginUrl(u.searchParams.get('next'), _depth + 1);
  }
  if (/^\/universal-link\//i.test(u.pathname)) {
    u.pathname = u.pathname.replace(/^\/universal-link/i, '');
  }
  if (/^\/opaanlp\/(\d+)\/(\d+)/i.test(u.pathname)) {
    u.pathname = u.pathname.replace(/^\/opaanlp\/(\d+)\/(\d+).*/i, '/product/$1/$2');
  }
  for (const key of Array.from(u.searchParams.keys())) {
    const lk = key.toLowerCase();
    if (
      lk.startsWith('utm_') ||
      lk.startsWith('gads_') ||
      lk.startsWith('af_') ||
      SHOPEE_STRIP_KEYS.has(lk) ||
      ((key === '/' || key === '') && !u.searchParams.get(key))
    ) {
      u.searchParams.delete(key);
    }
  }
  if (u.search === '?/' || u.search === '?') u.search = '';
  return u.toString();
}

export function wrapShopeeAffiliateUrl(rawUrl, affiliateId, subId = '', meta = {}) {
  const urlStr = String(rawUrl ?? '').trim();
  const affId = String(affiliateId ?? '').trim();
  if (!/^[0-9]{4,24}$/.test(affId)) return urlStr;

  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return urlStr;
  }
  if (parsed.protocol !== 'https:') return urlStr;

  const host = parsed.hostname.toLowerCase();
  if (host === 's.shopee.co.id' && parsed.pathname === '/an_redir') {
    const originParam = parsed.searchParams.get('origin_link') || '';
    const cleaned = cleanShopeeOriginUrl(originParam);
    if (!cleaned) return urlStr;
    const finalSub = formatShopeeSubId(subId || parsed.searchParams.get('sub_id') || '', meta);
    return `https://s.shopee.co.id/an_redir?origin_link=${encodeURIComponent(cleaned)}&affiliate_id=${encodeURIComponent(affId)}&sub_id=${encodeURIComponent(finalSub)}`;
  }

  if (host === 'shopee.co.id' || host === 'www.shopee.co.id' || host === 'm.shopee.co.id') {
    const cleaned = cleanShopeeOriginUrl(parsed.toString());
    if (!cleaned) return urlStr;
    const finalSub = formatShopeeSubId(subId, meta);
    return `https://s.shopee.co.id/an_redir?origin_link=${encodeURIComponent(cleaned)}&affiliate_id=${encodeURIComponent(affId)}&sub_id=${encodeURIComponent(finalSub)}`;
  }

  return urlStr;
}

export function extractYouTubeId(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    let candidate = '';
    if (host === 'youtu.be') {
      candidate = parsed.pathname.split('/').filter(Boolean)[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') {
        candidate = parsed.searchParams.get('v') || '';
      } else {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts[0] === 'shorts' || parts[0] === 'embed') candidate = parts[1] || '';
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : '';
  } catch {
    return '';
  }
}

export function validateProductCompliance(item) {
  const reasons = [];

  if (!item || typeof item !== 'object') {
    return { valid: false, reasons: ['Data artikel kosong atau tidak valid'] };
  }

  const status = String(item.status ?? '').trim().toLowerCase();
  if (status !== 'publish') {
    reasons.push(`Status bukan publish (${status || 'kosong'})`);
  }

  const slug = sanitizeSlug(item.slug);
  if (!slug) {
    reasons.push('Slug artikel tidak valid');
  }

  const productName = String(item.productName ?? item.product_name ?? item.name ?? '').trim();
  if (!productName) {
    reasons.push('Nama produk kosong');
  }

  const sellerTier = String(item.sellerTier ?? item.seller_tier ?? '').trim();
  if (!ALLOWED_SELLER_TIERS.has(sellerTier)) {
    reasons.push(`Seller tier tidak memenuhi syarat komisi (${sellerTier || 'kosong'})`);
  }

  const affiliateUrl = String(item.affiliateUrl ?? item.affiliate_url ?? '').trim();
  if (!isValidHttpsUrl(affiliateUrl)) {
    reasons.push('URL afiliasi wajib menggunakan HTTPS yang valid');
  }
  if (Array.isArray(item.affiliateLinks) && item.affiliateLinks.length > 0) {
    for (const entry of item.affiliateLinks) {
      if (!isValidHttpsUrl(String(entry?.url ?? '').trim())) {
        reasons.push(`URL afiliasi produk "${entry?.label || 'tanpa label'}" wajib HTTPS yang valid`);
      }
    }
  }

  const textToScan = [
    productName,
    item.title,
    item.category,
    item.brand,
    item.tldr,
    item.verdictBadge,
  ]
    .filter(Boolean)
    .join(' ');

  for (const rule of PROHIBITED_PATTERNS) {
    if (rule.regex.test(textToScan)) {
      reasons.push(`Terdeteksi kata terlarang Shopee Affiliate: "${rule.label}"`);
    }
  }

  return {
    valid: reasons.length === 0,
    reasons,
  };
}

/**
 * RFC-4180 compliant CSV parser (quoted commas, escaped quotes, CRLF/LF, BOM).
 */
export function parseCsv(rawText) {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmptyRows = rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmptyRows.length === 0) return [];

  const headers = nonEmptyRows[0].map((h) => h.trim());
  return nonEmptyRows.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((header, idx) => {
      obj[header] = (cells[idx] ?? '').trim();
    });
    return obj;
  });
}

function parsePipeList(val) {
  return String(val ?? '')
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseSpecsJson(val) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  const raw = String(val ?? '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function parseAffiliateLinksJson(val) {
  let list = [];
  if (Array.isArray(val)) {
    list = val;
  } else {
    const raw = String(val ?? '').trim();
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  }
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const label = String(entry.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    const url = String(entry.url ?? '').trim();
    const subId = String(entry.subId ?? entry.sub_id ?? '').trim().slice(0, 80);
    if (!label || !isValidHttpsUrl(url)) continue;
    out.push({ label, url, subId });
    if (out.length >= 20) break;
  }
  return out;
}

function parseNumber(val, fallback = 0) {
  const num = Number(String(val ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(num) ? num : fallback;
}

function normalizeRow(raw, config) {
  const slug = sanitizeSlug(raw.slug || raw.product_name || raw.title);
  const category = sanitizeSlug(raw.category || config.categories?.[0]?.slug || 'umum');
  const priceIdr = Math.round(parseNumber(raw.price_idr ?? raw.priceIdr, 0));
  const score = Number(parseNumber(raw.score, 8.0).toFixed(1));
  const defaultSubId = `${config.defaultSubId}_${category}_${slug.replace(/-/g, '').slice(0, 14)}`;

  const youtubeUrl = String(raw.youtube_url ?? raw.youtubeUrl ?? '').trim();
  const ytId = extractYouTubeId(youtubeUrl);
  const rawImage = String(raw.image ?? '').trim();

  return {
    slug,
    title: String(raw.title ?? raw.product_name ?? '').trim(),
    productName: String(raw.product_name ?? raw.productName ?? raw.name ?? '').trim(),
    brand: String(raw.brand ?? '').trim(),
    category,
    priceIdr,
    priceLabel: String(raw.price_label ?? raw.priceLabel ?? '').trim() || `Rp ${priceIdr.toLocaleString('id-ID')}`,
    score: Math.min(10, Math.max(0, score)),
    verdictBadge: String(raw.verdict_badge ?? raw.verdictBadge ?? '').trim(),
    sellerTier: String(raw.seller_tier ?? raw.sellerTier ?? '').trim(),
    readTime: String(raw.read_time ?? raw.readTime ?? '2 mnt baca').trim(),
    videoDate: String(raw.video_date ?? raw.videoDate ?? new Date().toISOString().slice(0, 10)).trim(),
    youtubeUrl,
    youtubeTitle: String(raw.youtube_title ?? raw.youtubeTitle ?? '').trim(),
    image: rawImage || (ytId ? `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg` : ''),
    imageAlt: String(raw.image_alt ?? raw.imageAlt ?? raw.product_name ?? '').trim(),
    affiliateUrl: String(raw.affiliate_url ?? raw.affiliateUrl ?? '').trim(),
    affiliateLinks: parseAffiliateLinksJson(raw.affiliate_links_json ?? raw.affiliateLinks),
    subId: String(raw.sub_id ?? raw.subId ?? defaultSubId).trim(),
    tldr: String(raw.tldr ?? '').trim(),
    highlights: Array.isArray(raw.highlights) ? raw.highlights : parsePipeList(raw.highlights),
    pros: Array.isArray(raw.pros) ? raw.pros : parsePipeList(raw.pros),
    cons: Array.isArray(raw.cons) ? raw.cons : parsePipeList(raw.cons),
    buyIf: String(raw.buy_if ?? raw.buyIf ?? '').trim(),
    skipIf: String(raw.skip_if ?? raw.skipIf ?? '').trim(),
    specs: parseSpecsJson(raw.specs ?? raw.specs_json),
    featured: String(raw.featured ?? '').toLowerCase() === 'true' || raw.featured === true,
    status: String(raw.status ?? 'draft').trim().toLowerCase(),
  };
}

function buildShopeeAuthHeader(appId, appSecret, payloadString) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto
    .createHash('sha256')
    .update(`${appId}${timestamp}${payloadString}${appSecret}`)
    .digest('hex');
  return `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`;
}

async function callShopeeGraphQL(endpoint, appId, appSecret, query, variables = {}) {
  const payload = JSON.stringify({ query, variables });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: buildShopeeAuthHeader(appId, appSecret, payload),
    },
    body: payload,
  });
  if (!response.ok) {
    throw new Error(`Shopee Open API HTTP ${response.status}: ${await response.text()}`);
  }
  const json = await response.json();
  if (json.errors?.length) {
    throw new Error(`Shopee Open API GraphQL error: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

async function fetchFromShopeeOpenApi(config) {
  const appId = process.env.SHOPEE_APP_ID;
  const appSecret = process.env.SHOPEE_APP_SECRET;
  const endpoint = config.shopeeOpenApi?.endpoint || 'https://open-api.affiliate.shopee.co.id/graphql';
  const keywords = config.shopeeOpenApi?.defaultKeywords || [];

  const productQuery = `
    query ProductOffers($keyword: String!, $limit: Int!) {
      productOfferV2(keyword: $keyword, listType: 0, sortType: 5, page: 1, limit: $limit) {
        nodes {
          itemId
          productName
          priceMin
          ratingStar
          imageUrl
          offerLink
          productLink
          shopName
          shopType
        }
      }
    }
  `;
  const shortLinkMutation = `
    mutation GenerateShortLink($originUrl: String!, $subIds: [String!]) {
      generateShortLink(input: { originUrl: $originUrl, subIds: $subIds }) {
        shortLink
      }
    }
  `;

  const rows = [];
  const seen = new Set();

  for (const item of keywords) {
    const data = await callShopeeGraphQL(endpoint, appId, appSecret, productQuery, {
      keyword: item.keyword,
      limit: item.limit ?? 3,
    });
    for (const node of data?.productOfferV2?.nodes ?? []) {
      if (seen.has(node.itemId)) continue;
      seen.add(node.itemId);

      const slug = sanitizeSlug(node.productName).slice(0, 60);
      const subIds = [config.defaultSubId, item.category, slug.slice(0, 16)];
      let shortLink = node.offerLink || node.productLink;

      try {
        const res = await callShopeeGraphQL(endpoint, appId, appSecret, shortLinkMutation, {
          originUrl: node.productLink || node.offerLink,
          subIds,
        });
        if (res?.generateShortLink?.shortLink) shortLink = res.generateShortLink.shortLink;
      } catch (err) {
        console.warn(`[sync] Gagal shortLink untuk ${node.productName}: ${err.message}`);
      }

      const price = Math.round(Number(node.priceMin || 0));
      const sellerTier =
        Array.isArray(node.shopType) && node.shopType.includes(1)
          ? 'Shopee Mall'
          : Array.isArray(node.shopType) && node.shopType.includes(4)
            ? 'Star+'
            : 'Star Seller';

      rows.push({
        slug,
        title: `${node.productName}: Ringkasan & Estimasi Harga Terbaru`,
        product_name: node.productName,
        brand: String(node.shopName || 'Official').split(/\s+/)[0],
        category: item.category,
        price_idr: price,
        price_label: `Rp ${(price / 1_000_000).toFixed(1).replace('.', ',')} jt`,
        score: 8.5,
        verdict_badge: 'Pilihan Promo',
        seller_tier: sellerTier,
        read_time: '2 mnt baca',
        video_date: new Date().toISOString().slice(0, 10),
        youtube_url: '',
        youtube_title: '',
        image: node.imageUrl || 'iqoo-16.webp',
        image_alt: node.productName,
        affiliate_url: shortLink,
        sub_id: subIds.join('_'),
        tldr: `Penawaran resmi dari ${node.shopName || sellerTier} dengan rating ${node.ratingStar || 'tinggi'} di Shopee Indonesia.`,
        highlights: `Tersedia melalui ${sellerTier}|Rating pembeli ${node.ratingStar || '4.8'}/5|Cek promo voucher aktif sebelum checkout`,
        pros: `Dikirim oleh toko resmi (${sellerTier})|Rating pembeli baik`,
        cons: 'Harga dan stok dapat berubah sewaktu-waktu|Pastikan varian garansi resmi',
        buy_if: 'Kamu mencari unit bergaransi resmi dengan harga promo aktif',
        skip_if: 'Belum membutuhkan upgrade gadget dalam waktu dekat',
        specs_json: JSON.stringify({ Toko: node.shopName || sellerTier, Status: sellerTier }),
        featured: rows.length < 4,
        status: 'publish',
      });
    }
  }
  return rows;
}


function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, mv] of Object.entries(v.mapValue.fields || {})) out[k] = decodeFsValue(mv);
    return out;
  }
  return undefined;
}

async function fetchPublishedFromFirestore() {
  const fbCfgPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
  let cfg;
  try {
    cfg = JSON.parse(await fs.readFile(fbCfgPath, 'utf8'));
  } catch {
    return {
      articles: [],
      hiddenSlugs: new Set(),
      shopeeAffiliateId: '',
      defaultSubId: '',
      autoBatchSize: 10,
      siteTitle: '',
      footerText: '',
      seoSettings: null,
    };
  }
  const dbId = encodeURIComponent(cfg.firestoreDatabaseId || '(default)');
  const base = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${dbId}/documents`;
  const hiddenSlugs = new Set();
  const fsArticles = [];
  let shopeeAffiliateId = '';
  let defaultSubId = '';
  let autoBatchSize = 10;
  let siteTitle = '';
  let footerText = '';
  let seoSettings = null;

  try {
    const sr = await fetch(`${base}/site_settings/general?key=${encodeURIComponent(cfg.apiKey)}`);
    if (sr.ok) {
      const sd = await sr.json();
      const hidden = decodeFsValue(sd.fields?.hiddenSlugs) || [];
      if (Array.isArray(hidden)) hidden.forEach((h) => hiddenSlugs.add(sanitizeSlug(h)));
      const rawAffId = decodeFsValue(sd.fields?.shopeeAffiliateId);
      if (typeof rawAffId === 'string') shopeeAffiliateId = rawAffId.trim();
      const rawSub = decodeFsValue(sd.fields?.defaultSubId);
      if (typeof rawSub === 'string') defaultSubId = rawSub.trim();
      const rawTitle = decodeFsValue(sd.fields?.siteTitle);
      if (typeof rawTitle === 'string') siteTitle = rawTitle.trim().slice(0, 160);
      const rawFooter = decodeFsValue(sd.fields?.footerText);
      if (typeof rawFooter === 'string') footerText = rawFooter.trim().slice(0, 240);
      const rawBatch = Number.parseInt(String(decodeFsValue(sd.fields?.autoBatchSize) ?? ''), 10);
      if (Number.isFinite(rawBatch) && rawBatch >= 1) autoBatchSize = Math.min(25, rawBatch);
    }
  } catch (err) {
    console.warn(`[sync] Firestore site_settings dilewati: ${err.message}`);
  }

  try {
    const seor = await fetch(`${base}/site_settings/seo?key=${encodeURIComponent(cfg.apiKey)}`);
    if (seor.ok) {
      const seod = await seor.json();
      if (seod?.fields && typeof seod.fields === 'object') {
        const obj = {};
        for (const [k, v] of Object.entries(seod.fields)) obj[k] = decodeFsValue(v);
        seoSettings = obj;
      }
    }
  } catch (err) {
    console.warn(`[sync] Firestore site_settings/seo dilewati: ${err.message}`);
  }

  try {
    const ar = await fetch(`${base}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'articles' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'status' },
              op: 'EQUAL',
              value: { stringValue: 'publish' },
            },
          },
          limit: 500,
        },
      }),
    });
    if (ar.ok) {
      const rows = await ar.json();
      for (const row of rows) {
        if (!row?.document?.fields) continue;
        const obj = {};
        for (const [k, v] of Object.entries(row.document.fields)) obj[k] = decodeFsValue(v);
        fsArticles.push(obj);
      }
    }
  } catch (err) {
    console.warn(`[sync] Firestore articles dilewati: ${err.message}`);
  }

  return { articles: fsArticles, hiddenSlugs, shopeeAffiliateId, defaultSubId, autoBatchSize, siteTitle, footerText, seoSettings };
}

async function fetchFromGoogleSheet(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Gagal fetch CSV Google Sheets (HTTP ${res.status})`);
  return parseCsv(await res.text());
}

function parseArgs(argv) {
  const args = { source: 'auto', dryRun: false };
  for (const arg of argv) {
    if (arg.startsWith('--source=')) args.source = arg.slice('--source='.length).trim().toLowerCase();
    else if (arg === '--dry-run') args.dryRun = true;
  }
  return args;
}

function resolveSource(requested) {
  if (requested && requested !== 'auto') return requested;
  if (process.env.SHOPEE_APP_ID && process.env.SHOPEE_APP_SECRET) return 'shopee-api';
  if (process.env.GOOGLE_SHEET_CSV_URL) return 'sheet';
  return 'csv';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const activeSource = resolveSource(args.source);

  console.log(`[sync] Sumber aktif: ${activeSource}${args.dryRun ? ' (dry-run)' : ''}`);

  let rawRows = [];
  if (activeSource === 'shopee-api') {
    rawRows = await fetchFromShopeeOpenApi(config);
  } else if (activeSource === 'sheet') {
    if (!process.env.GOOGLE_SHEET_CSV_URL) {
      throw new Error('GOOGLE_SHEET_CSV_URL wajib diset untuk --source=sheet');
    }
    rawRows = await fetchFromGoogleSheet(process.env.GOOGLE_SHEET_CSV_URL);
  } else if (activeSource === 'csv') {
    rawRows = parseCsv(await fs.readFile(DEFAULT_CSV_PATH, 'utf8'));
  } else {
    throw new Error(`Sumber tidak dikenal: ${activeSource}`);
  }

  const fsOverlay = await fetchPublishedFromFirestore();
  if (fsOverlay.articles.length || fsOverlay.hiddenSlugs.size) {
    console.log(`[sync] Firestore overlay: ${fsOverlay.articles.length} publish, ${fsOverlay.hiddenSlugs.size} hiddenSlugs.`);
  }

  const activeShopeeAffiliateId =
    fsOverlay.shopeeAffiliateId || String(process.env.SHOPEE_AFFILIATE_ID || '').trim();
  const activeDefaultSubId =
    fsOverlay.defaultSubId || config.defaultSubId || 'webapp_tasyafarasya';
  const affWrapActive = /^[0-9]{4,24}$/.test(activeShopeeAffiliateId);
  console.log(`[sync] Shopee Affiliate auto-wrap: ${affWrapActive ? 'aktif' : 'belum diatur'}`);

  const mergedBySlug = new Map();
  const rejected = [];

  const wrapItemAffLinks = (item) => {
    const meta = { defaultSubId: activeDefaultSubId, category: item.category, slug: item.slug };
    item.affiliateUrl = wrapShopeeAffiliateUrl(item.affiliateUrl, activeShopeeAffiliateId, item.subId, meta);
    if (Array.isArray(item.affiliateLinks) && item.affiliateLinks.length > 0) {
      item.affiliateLinks = item.affiliateLinks.map((entry, idx) => {
        const entrySubId = formatShopeeSubId(entry.subId || `${item.subId}_p${idx + 1}`, meta);
        return {
          ...entry,
          subId: entrySubId,
          url: wrapShopeeAffiliateUrl(entry.url, activeShopeeAffiliateId, entrySubId, meta),
        };
      });
    }
  };

  for (const raw of rawRows) {
    const item = normalizeRow(raw, config);
    if (fsOverlay.hiddenSlugs.has(item.slug)) continue;
    if (affWrapActive) wrapItemAffLinks(item);
    const check = validateProductCompliance(item);
    if (!check.valid) {
      rejected.push({ name: item.productName || raw.slug || '(tanpa nama)', reasons: check.reasons });
      continue;
    }
    if (!mergedBySlug.has(item.slug)) mergedBySlug.set(item.slug, item);
  }

  for (const raw of fsOverlay.articles) {
    const item = normalizeRow(raw, config);
    if (fsOverlay.hiddenSlugs.has(item.slug)) continue;
    const prev = mergedBySlug.get(item.slug);
    if (prev && (!item.specs || Object.keys(item.specs).length === 0)) {
      item.specs = prev.specs || {};
    }
    if (prev && (!item.affiliateLinks || item.affiliateLinks.length === 0)) {
      item.affiliateLinks = prev.affiliateLinks || [];
    }
    if (affWrapActive) wrapItemAffLinks(item);
    const check = validateProductCompliance(item);
    if (!check.valid) {
      rejected.push({ name: item.productName || raw.slug || '(tanpa nama)', reasons: check.reasons });
      continue;
    }
    mergedBySlug.set(item.slug, item);
  }

  const articles = Array.from(mergedBySlug.values()).sort((a, b) =>
    String(b.videoDate || '').localeCompare(String(a.videoDate || ''))
  );

  console.log(`[sync] Lolos filter: ${articles.length} artikel, ditolak: ${rejected.length}`);
  for (const r of rejected) {
    console.warn(`[sync] DITOLAK "${r.name}": ${r.reasons.join('; ')}`);
  }

  if (articles.length === 0) {
    throw new Error('Tidak ada artikel valid yang lolos filter kepatuhan.');
  }

  const payload = {
    lastSyncedAt: new Date().toISOString(),
    source: activeSource,
    autoBatchSize: fsOverlay.autoBatchSize,
    siteTitle: fsOverlay.siteTitle || '',
    footerText: fsOverlay.footerText || '',
    seoSettings: normalizeSeoSettings(fsOverlay.seoSettings || {}, config),
    totalArticles: articles.length,
    articles,
  };

  if (!args.dryRun) {
    await fs.mkdir(path.dirname(OUTPUT_JSON_PATH), { recursive: true });
    await fs.writeFile(OUTPUT_JSON_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(`[sync] Tersimpan ke ${path.relative(ROOT_DIR, OUTPUT_JSON_PATH)}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(`[sync] ERROR: ${err.message}`);
    process.exit(1);
  });
}
