import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { GoogleGenAI } from '@google/genai';
import {
  cleanShopeeOriginUrl,
  extractYouTubeId,
  formatShopeeSubId,
  parseCsv,
  sanitizeSlug,
  validateProductCompliance,
  wrapShopeeAffiliateUrl,
} from './sync.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const CSV_PATH = path.join(DATA_DIR, 'articles.csv');
const QUEUE_PATH = path.join(DATA_DIR, 'channel-queue.json');
const IMG_DIR = path.join(ROOT_DIR, 'src', 'assets', 'images');
const FB_CFG_PATH = path.join(ROOT_DIR, 'firebase-applet-config.json');

const CHANNEL_ID = 'UCJCSL8IJfD4d5nunRrmrT1Q';
const CHANNEL_URL = 'https://www.youtube.com/@tasyafarasya25/videos';
const RSS_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const HDRS = { 'User-Agent': UA, 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' };

const CSV_HEADERS = [
  'slug',
  'title',
  'product_name',
  'brand',
  'category',
  'price_idr',
  'price_label',
  'score',
  'verdict_badge',
  'seller_tier',
  'read_time',
  'video_date',
  'youtube_url',
  'youtube_title',
  'image',
  'image_alt',
  'affiliate_url',
  'sub_id',
  'tldr',
  'highlights',
  'pros',
  'cons',
  'buy_if',
  'skip_if',
  'specs_json',
  'featured',
  'status',
  'affiliate_links_json',
];

const FORBIDDEN_VIDEO_PATTERNS = [
  /\bkw\b/i,
  /\bsupercopy\b/i,
  /\breplika\b/i,
  /\bpalsu\b/i,
  /\brokok\b/i,
  /\bvape\b/i,
  /\bliquid\s+vape\b/i,
  /\bpod\b/i,
  /\btembakau\b/i,
  /\bsusu\s+formula\b/i,
  /\bsufor\b/i,
  /\bsenjata\b/i,
  /\bjudi\b/i,
  /\bslot\b/i,
  /\bjasa\b/i,
];

const NON_REVIEW_PATTERNS = [
  /^soal\s+/i,
  /\bklarifikasi\b/i,
  /\bmaaf\b/i,
  /\bgiveaway\b/i,
  /\blive\s+stream\b/i,
  /\bpengumuman\b/i,
  /\bvlog\b/i,
  /\bhouse\s*tour\b/i,
  /\broom\s*tour\b/i,
  /\btour\s+(?:lapangan|studio|kantor|rumah|villa|hotel)\b/i,
  /\bpadel\b/i,
  /\btalksya\b/i,
  /\bpodcast\b/i,
  /\btiktok\s*awards?\b/i,
  /\bulang\s*tahun\b/i,
  /\bultah\b/i,
  /\b17an\b/i,
  /\bhorr?or\b/i,
  /\bjurnal\s*risa\b/i,
  /\bpenunggu\b/i,
  /\bpenulusuran\b/i,
  /\bdiving\b/i,
  /\bplaydate\b/i,
  /\bbukber\b/i,
  /\bjalan[\s-]*jalan\b/i,
  /\bliburan\b/i,
  /\bgaruda\s+indonesia\b/i,
  /\bfirst\s+class\b/i,
  /\bnikahan\b/i,
  /\bphotoshoot\b/i,
  /\breaction\b/i,
  /\bmagang\b/i,
  /\bq\s*&\s*a\b/i,
  /\bbehind\s+the\s+scenes\b/i,
  /\bnginep\b/i,
  /\bbeliin\s+.*kado\b/i,
  /\bmain\s+ke\s+studio\b/i,
  /\bketemu\s+k[\s-]*pop\b/i,
  /\blast\s+day\s+in\b/i,
  /\bcome\s+to\s+dubai\b/i,
  /\bmeluncur\s+ke\b/i,
  /\bbawa\s+\d+\s+orang\b/i,
];

const REVIEW_SIGNAL_PATTERNS = [
  /\bmakeup|make\s*up\b/i,
  /\bmua\s*hit[sz]?\b/i,
  /\brahasia\s+(?:makeup|make\s*up|mua|hairdo)\b/i,
  /\bskincare|skin\s*care\b/i,
  /\bserum|retinal|retinol|sunscreen|moisturizer|toner|cleanser|exfoliat|masker|sheet\s*mask\b/i,
  /\bfoundation|cushion|concealer|bedak|powder|primer|setting\s*spray|continuous\s*mist\b/i,
  /\blipstik|lipstick|lip\s*(?:cream|tint|gloss|velvet|matte|balm|oil|liner)\b/i,
  /\bblush|bronzer|contour|highlighter|eyeshadow|mascara|eyeliner|brow|alis|bulu\s*mata\b/i,
  /\bparfum|parfume|perfume|fragrance|edp\b|edt\b|body\s*mist\b/i,
  /\bbody\s*(?:wash|lotion|scrub|care|serum)|bodywash\b/i,
  /\bhairdo|hair\s*(?:care|oil|mask|serum|spray)|shampo|shampoo|sanggul\b/i,
  /\badvent\s*calendar\b/i,
  /\b(?:unboxing|haul|first\s*impression|one\s*brand|blind\s*test|best\s*product|tasya\s*farasya\s*approved|belanja\s*bulanan|kosmetik|beauty)\b/i,
  /\b(?:ysl|dior|chanel|gucci|hermes|charlotte\s*tilbury|rare\s*beauty|huda\s*beauty|fenty|nars|mac\b|mop\b|mother\s*of\s*pearl|muaq|skinmurch|mykonos|wardah|make\s*over|somethinc|skintific|blp|barenbliss|itsmybase|mad\s*for\s*make\s*up|o\.two\.o|luxcrime|esqa|rose\s*all\s*day|avoskin|azarine|hmns|saff\s*&\s*co|scarlett|emina|maybelline|loreal|l'oreal|revlon|implora|omg\b|hanasui|glad2glow|originote|facetology)\b/i,
];

const KNOWN_BRANDS = [
  'YSL Beauty',
  'MOP Beauty',
  'Mother of Pearl',
  'MUAQ',
  'Skinmurch',
  'Mykonos',
  'Dior',
  'Chanel',
  'Huda Beauty',
  'Wardah',
  'Make Over',
  'Somethinc',
  'Skintific',
  'BLP Beauty',
  'Barenbliss',
  'Itsmybase',
  'Luxcrime',
  'ESQA',
  'Rose All Day',
  'Avoskin',
  'Azarine',
  'HMNS',
  'Maybelline',
  'Samsung',
  'Apple',
  'iPhone',
  'iPad',
  'MacBook',
  'Xiaomi',
  'Redmi',
  'POCO',
  'OPPO',
  'vivo',
  'iQOO',
  'realme',
  'Infinix',
  'TECNO',
  'itel',
  'ASUS',
  'ROG',
  'Lenovo',
  'Acer',
  'HP',
  'Huawei',
  'HONOR',
  'Google',
  'Pixel',
  'Nothing',
  'CMF',
  'Motorola',
  'Nokia',
  'Sony',
  'Nintendo',
  'Anker',
  'Baseus',
  'Ugreen',
  'Soundcore',
  'JBL',
  'Sennheiser',
  'Edifier',
  'Garmin',
  'Amazfit',
  'DJI',
  'Insta360',
  'Sharp',
  'Nubia',
  'ZTE',
  'Meizu',
  'OnePlus',
];

function decodeXml(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function csvCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function serializeCsv(headers, rows) {
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => csvCell(r[h])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function parseDurationSec(text = '') {
  const clean = String(text).trim().replace(/\./g, ':');
  if (!/^\d+(?::\d{2}){1,2}$/.test(clean)) return null;
  const parts = clean.split(':').map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

const MONTH_MAP = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  mei: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  agu: '08',
  ags: '08',
  sep: '09',
  oct: '10',
  okt: '10',
  nov: '11',
  dec: '12',
  des: '12',
};

export function formatIsoDateWib(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function parseEnglishDateToIso(text = '') {
  const str = String(text || '');
  const en = str.match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),\s+(\d{4})\b/i
  );
  if (en) {
    const mm = MONTH_MAP[en[1].slice(0, 3).toLowerCase()];
    if (mm) return `${en[3]}-${mm}-${String(Number(en[2])).padStart(2, '0')}`;
  }
  const id = str.match(
    /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|Mei|May|Jun|Jul|Agu|Ags|Aug|Sep|Okt|Oct|Nov|Des|Dec)[a-z]*\s+(\d{4})\b/i
  );
  if (id) {
    const mm = MONTH_MAP[id[2].slice(0, 3).toLowerCase()];
    if (mm) return `${id[3]}-${mm}-${String(Number(id[1])).padStart(2, '0')}`;
  }
  return '';
}

export function parseRelativeDateWib(text = '', nowMs = Date.now()) {
  const t = String(text).toLowerCase();
  const num = Number((t.match(/(\d+)/) || [])[1] || 0);
  let deltaDays = 0;
  if (/(?:detik|dtk|\bsec\b|menit|mnt|\bmin\b|\bjam\b|\bhour|hari ini|today)/i.test(t)) deltaDays = 0;
  else if (/(?:hari|\bhr\b|\bday)/i.test(t)) deltaDays = num || 1;
  else if (/(?:minggu|mgg|\bweek)/i.test(t)) deltaDays = (num || 1) * 7;
  else if (/(?:bulan|bln|\bmonth)/i.test(t)) deltaDays = (num || 1) * 30;
  else if (/(?:tahun|thn|\byear)/i.test(t)) deltaDays = (num || 1) * 365;
  return formatIsoDateWib(new Date(nowMs - deltaDays * 86400000));
}

function extractLockupVideos(obj, out = [], seen = new Set()) {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) {
    for (const item of obj) extractLockupVideos(item, out, seen);
    return out;
  }
  if (obj.lockupViewModel && typeof obj.lockupViewModel === 'object') {
    const lm = obj.lockupViewModel;
    const vid = lm.contentId || '';
    if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seen.has(vid)) {
      const meta = lm.metadata?.lockupMetadataViewModel || {};
      const title = meta.title?.content || '';
      const rows = meta.metadata?.contentMetadataViewModel?.metadataRows || [];
      let publishedText = '';
      for (const row of rows) {
        for (const p of row.metadataParts || []) {
          const txt = p?.text?.content || '';
          if (/lalu|ago|hari|\bhr\b|minggu|mgg|bulan|bln|tahun|thn|jam|menit|mnt/i.test(txt)) publishedText = txt;
        }
      }
      const overlays = lm.contentImage?.thumbnailViewModel?.overlays || [];
      let durationText = '';
      for (const ov of overlays) {
        for (const b of ov.thumbnailBottomOverlayViewModel?.badges || []) {
          const bt = b.thumbnailBadgeViewModel?.text || '';
          if (/^\d+[:.]\d{2}/.test(bt)) durationText = bt;
        }
      }
      if (title) {
        seen.add(vid);
        out.push({
          videoId: vid,
          title,
          publishedAt: parseRelativeDateWib(publishedText),
          publishedText,
          publishedExact: false,
          durationSec: parseDurationSec(durationText),
          description: '',
        });
      }
    }
  }
  if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
    const vr = obj.videoRenderer;
    const vid = vr.videoId || '';
    if (/^[A-Za-z0-9_-]{11}$/.test(vid) && !seen.has(vid)) {
      const title = (vr.title?.runs || []).map((r) => r.text || '').join('') || vr.title?.simpleText || '';
      const publishedText = vr.publishedTimeText?.simpleText || '';
      const durationText = vr.lengthText?.simpleText || '';
      if (title) {
        seen.add(vid);
        out.push({
          videoId: vid,
          title,
          publishedAt: parseRelativeDateWib(publishedText),
          publishedText,
          publishedExact: false,
          durationSec: parseDurationSec(durationText),
          description: '',
        });
      }
    }
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') extractLockupVideos(val, out, seen);
  }
  return out;
}

function findContinuationToken(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const tok = findContinuationToken(item);
      if (tok) return tok;
    }
    return null;
  }
  if (obj.continuationCommand?.token && typeof obj.continuationCommand.token === 'string') {
    return obj.continuationCommand.token;
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      const tok = findContinuationToken(val);
      if (tok) return tok;
    }
  }
  return null;
}

function findInitialData(html) {
  const marker = 'var ytInitialData = ';
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  let start = html.indexOf('{', idx + marker.length);
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return JSON.parse(html.slice(start, i + 1));
    }
  }
  return null;
}

async function fetchRssVideos() {
  const res = await fetch(RSS_URL, { headers: HDRS });
  if (!res.ok) throw new Error(`RSS HTTP ${res.status}`);
  const xml = await res.text();
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
  const videos = [];
  for (const entry of entries) {
    const videoId = (entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1]?.trim() || '';
    const title = decodeXml((entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1]?.trim() || '');
    const published = (entry.match(/<published>([^<]+)<\/published>/) || [])[1]?.trim() || '';
    const wibDate = formatIsoDateWib(published);
    const description = decodeXml(
      (entry.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1]?.trim() || ''
    );
    if (/^[A-Za-z0-9_-]{11}$/.test(videoId) && title) {
      videos.push({
        videoId,
        title,
        publishedAt: wibDate || parseRelativeDateWib(''),
        publishedText: '',
        publishedExact: Boolean(wibDate),
        durationSec: null,
        description: description.slice(0, 2000),
      });
    }
  }
  return videos;
}

async function fetchInnertubeApiKey() {
  const htmlRes = await fetch(CHANNEL_URL, { headers: HDRS });
  if (!htmlRes.ok) throw new Error(`Channel page HTTP ${htmlRes.status}`);
  const html = await htmlRes.text();
  const apiKey = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1] || '';
  if (!apiKey) throw new Error('INNERTUBE_API_KEY tidak ditemukan di halaman channel');
  return apiKey;
}

const SHOPEE_SHORT_HOSTS = new Set(['id.shp.ee', 'shp.ee', 'shope.ee', 's.shopee.co.id']);
const SHOPEE_MAIN_HOSTS = new Set(['shopee.co.id', 'www.shopee.co.id', 'm.shopee.co.id']);
const GENERIC_SHORT_HOSTS = new Set([
  'bit.ly',
  'bitly.com',
  's.id',
  'tinyurl.com',
  'cutt.ly',
  'rb.gy',
  'rebrand.ly',
  'shorturl.at',
  't.ly',
  'invl.io',
  'invol.co',
  'invle.co',
  'goeco.mobi',
  'goeco.asia',
  'ow.ly',
]);
const NON_SHOPEE_LABEL_RX =
  /\b(tokopedia|tokped|tiktok|tik\s*tok|lazada|blibli|bukalapak|v-?mall|instagram|twitter|facebook|whatsapp|wa\.me|youtube|telegram|discord|saweria|squig|kitab\s*audio|alat\s*shooting|website\s*resmi|official\s*web)\b/i;
const BOILERPLATE_CUT_RX = /barang bekas review|beberapa toko hp yang oke|gear yang saya pakai|email kerjasama|alat shooting/i;
const SPONSORED_ACCESSORY_RX =
  /\b(tempered\s*glass|screen\s*protector|card\s*holder|wall\s*chag?er|unitag|spigen|sharge|slim\s*armor|nano\s*pop|esim|flexmax|perdana\s+xl|xl\s+ultra)\b/i;
const SHOPEE_DISALLOWED_PATH_RX = /^\/(search|cart|checkout|user|buyer|mall|flash_sale|m)(?:\/|$)/i;

function unwrapYouTubeRedirect(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const p = new URL(s);
    if (p.pathname === '/redirect' && p.searchParams.get('q')) {
      return p.searchParams.get('q').trim();
    }
    return p.toString();
  } catch {
    return s;
  }
}

function isShopeeHost(rawUrl) {
  try {
    const h = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
    return SHOPEE_MAIN_HOSTS.has(h) || SHOPEE_SHORT_HOSTS.has(h);
  } catch {
    return false;
  }
}

function isGenericShortHost(rawUrl) {
  try {
    const h = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
    return GENERIC_SHORT_HOSTS.has(h);
  } catch {
    return false;
  }
}

function isValidShopeeOriginPath(pathname) {
  const p = String(pathname || '').toLowerCase();
  if (SHOPEE_DISALLOWED_PATH_RX.test(p)) return false;
  return (
    /^\/universal-link\/(?:product|opaanlp)\/\d+\/\d+/i.test(p) ||
    /^\/opaanlp\/\d+\/\d+/i.test(p) ||
    /^\/product\/\d+\/\d+/i.test(p) ||
    /-i\.\d+\.\d+/i.test(p) ||
    (/^\/[a-z0-9._-]+\/?$/i.test(p) && !/^\/universal-link\/?$/i.test(p))
  );
}

function extractLineAndSection(fullText, start) {
  let line = '';
  let section = '';
  if (start >= 0 && start < fullText.length) {
    const lineStart = fullText.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const nextNl = fullText.indexOf('\n', start);
    const lineEnd = nextNl === -1 ? fullText.length : nextNl;
    line = fullText.slice(lineStart, lineEnd).trim();

    const beforeLines = fullText.slice(0, lineStart).split('\n').map((l) => l.trim()).filter(Boolean);
    for (let i = beforeLines.length - 1; i >= 0; i -= 1) {
      const l = beforeLines[i];
      if (/https?:\/\//i.test(l)) continue;
      if (/^\d{1,2}:\d{2}/.test(l)) continue;
      section = l;
      break;
    }
  }
  return { line, section };
}

function buildDescriptionLinks(fullText, commandRuns = [], cutIdx = -1) {
  if (!fullText) return [];
  const seen = new Set();
  const out = [];
  const pushEntry = (url, start) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (cutIdx >= 0 && start >= cutIdx) return;
    const normUrl = url.replace(/[.,;!?)\]]+$/, '');
    const dedupeKey = `${normUrl}|${start}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    const { line, section } = extractLineAndSection(fullText, start);
    out.push({ url: normUrl, start, line, label: line, section });
  };

  if (Array.isArray(commandRuns)) {
    for (const run of commandRuns) {
      const rawUrl = run?.onTap?.innertubeCommand?.urlEndpoint?.url;
      if (!rawUrl) continue;
      const start = Number.isFinite(Number(run.startIndex)) ? Number(run.startIndex) : -1;
      pushEntry(unwrapYouTubeRedirect(rawUrl), start);
    }
  }

  // Fallback scan for plain-text URLs missing from commandRuns
  const trimmed = cutIdx >= 0 ? fullText.slice(0, cutIdx) : fullText;
  const rx = /https?:\/\/[^\s<>()]+/gi;
  for (const m of trimmed.matchAll(rx)) {
    const start = Number.isFinite(m.index) ? m.index : -1;
    const raw = m[0].replace(/[.,;!?)\]]+$/, '');
    if (raw.includes('...') || raw.includes('\u2026')) continue;
    const dupLine = out.some((e) => e.start >= 0 && Math.abs(e.start - start) <= 4 && e.url.startsWith(raw.slice(0, Math.min(24, raw.length))));
    if (!dupLine) pushEntry(raw, start);
  }
  return out;
}

const PRESERVE_ACRONYMS = new Set([
  'IEM', 'TWS', 'DAC', 'ANC', 'USB', 'OLED', 'LED', 'HD', '5G', '4K', 'PC', 'TV', 'HP',
  'PRO', 'MAX', 'MUA', 'EDP', 'EDT', 'SPF', 'YSL', 'BLP', 'BNB', 'MOP', 'KZ', 'CCA',
  'QCY', 'FIIO', 'TOZO', 'OPPO', 'ASUS', 'ROG', 'MSI', 'AMD', 'RTX', 'GTX', 'SSD',
  'NAS', 'UPS', 'POCO', 'TCL', 'SE', 'AI', 'EQ',
]);

function formatProductLabel(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (s === s.toUpperCase() && /[A-Z]{4,}/.test(s)) {
    return s
      .split(' ')
      .map((w) => {
        const clean = w.replace(/[^A-Z0-9]/g, '');
        if (!clean) return w;
        if (PRESERVE_ACRONYMS.has(clean)) return w;
        if (/^\d+[A-Z]*$/.test(clean)) return w;
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(' ');
  }
  return s;
}

const GENERIC_LINK_LABEL_RX =
  /^(?:shopee|shoope|shoppe|link|beli|beli\s+di\s+sini|pembelian|link\s+pembelian|purchase\s+link|toko(?:\s+resmi)?|official\s+store|os(?:\s+shopee)?|pinjaman\s+unit|alternate\s*\d*|di\s+sini|cek\s+harga|order|checkout|product|produk|voucher(?:\s+code)?)$/i;

export function cleanProductLinkLabel(line = '', section = '') {
  let s = String(line || '')
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .trim();
  if (!s) return '';
  if (s.includes('|')) {
    const first = s.split('|').find((part) => part.trim().length > 0) || '';
    s = first.trim();
  }
  const urlIdx = s.search(/https?:\/\//i);
  const beforeUrl = urlIdx >= 0 ? s.slice(0, urlIdx) : s;
  const numMatches = [...beforeUrl.matchAll(/(?:^|[!?.]\s+)\d{1,2}[.)]\s+/g)];
  if (numMatches.length > 0) {
    const last = numMatches[numMatches.length - 1];
    s = beforeUrl.slice(last.index + last[0].length);
  } else {
    s = beforeUrl;
  }
  s = s
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^\s*(?:\d{1,2}[.)]\s*|[-–—•*▪▸►]+\s*)+/, '')
    .replace(/^(?:vs\.?|versus)\s+/i, '')
    .replace(
      /^(?:link\s+)?(?:pembelian\s+|beli\s+(?:di\s+)?)?(?:shopee|shoope|shoppe|toko(?:\s+resmi)?|official\s+store|os\s+shopee|pinjaman\s+unit|alternate\s*\d*)\s*[:：\-–—]?\s*/i,
      ''
    )
    .replace(/\s*[-–—]?\s*\([^)]*$/, '')
    .replace(/^[:：\-–—|/.,\s]+|[:：\-–—|/.,\s]+$/g, '')
    .replace(/\s+link$/i, '')
    .replace(/^[:：\-–—|/.,\s]+|[:：\-–—|/.,\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length < 2 || s.length > 80) return '';
  if (GENERIC_LINK_LABEL_RX.test(s)) return '';
  if (/^(?:informasi\s+pembelian|product\s+purchase\s+information|kode\s+voucher)\b/i.test(s)) return '';
  if (/\b(?:kalau\s+kalian|if\s+you\s+want|bisa\s+klik|click\s+the\s+link|list\s+product)\b/i.test(s)) return '';
  return formatProductLabel(s.slice(0, 80).trim());
}

export async function resolveShopeeUrl(rawUrl, { allowGenericShortener = false } = {}) {
  let cur = unwrapYouTubeRedirect(rawUrl);
  if (!cur) return '';
  const allowedInitial = isShopeeHost(cur) || (allowGenericShortener && isGenericShortHost(cur));
  if (!allowedInitial) return '';
  try {
    const initial = new URL(cur);
    if (initial.protocol === 'http:') {
      initial.protocol = 'https:';
      cur = initial.toString();
    }
    const initHost = initial.hostname.toLowerCase();
    if (initHost === 's.shopee.co.id' && initial.pathname === '/an_redir') {
      return cleanShopeeOriginUrl(initial.searchParams.get('origin_link') || '');
    }
    if (SHOPEE_MAIN_HOSTS.has(initHost) && !/^\/universal-link\//i.test(initial.pathname)) {
      if (initial.pathname === '/buyer/login' && initial.searchParams.get('next')) {
        const unwrapped = cleanShopeeOriginUrl(initial.searchParams.get('next'));
        if (unwrapped && isValidShopeeOriginPath(new URL(unwrapped).pathname)) return unwrapped;
        return '';
      }
      if (!isValidShopeeOriginPath(initial.pathname)) return '';
      return cleanShopeeOriginUrl(cur);
    }
  } catch {
    return '';
  }

  for (let hop = 0; hop < 8; hop += 1) {
    let parsed;
    try {
      parsed = new URL(cur);
    } catch {
      return '';
    }
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
      cur = parsed.toString();
    }
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    if (host === 's.shopee.co.id' && pathname === '/an_redir') {
      const cleaned = cleanShopeeOriginUrl(parsed.searchParams.get('origin_link') || '');
      if (cleaned && isValidShopeeOriginPath(new URL(cleaned).pathname)) return cleaned;
      return '';
    }

    if (SHOPEE_MAIN_HOSTS.has(host)) {
      if (pathname === '/buyer/login' && parsed.searchParams.get('next')) {
        const cleaned = cleanShopeeOriginUrl(parsed.searchParams.get('next'));
        if (cleaned && isValidShopeeOriginPath(new URL(cleaned).pathname)) return cleaned;
        return '';
      }
      if (
        /^\/product\/\d+\/\d+/i.test(pathname) ||
        /-i\.\d+\.\d+/i.test(pathname) ||
        /^\/opaanlp\/\d+\/\d+/i.test(pathname) ||
        /^\/universal-link\/(?:product|opaanlp)\/\d+\/\d+/i.test(pathname)
      ) {
        return cleanShopeeOriginUrl(cur);
      }
      if (!/^\/universal-link\//i.test(pathname)) {
        return isValidShopeeOriginPath(pathname) ? cleanShopeeOriginUrl(cur) : '';
      }
    } else if (!SHOPEE_SHORT_HOSTS.has(host) && !(allowGenericShortener && GENERIC_SHORT_HOSTS.has(host))) {
      return '';
    }

    try {
      const res = await fetch(cur, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(8000),
      });
      const loc = res.headers.get('location');
      if (!loc) {
        if (SHOPEE_MAIN_HOSTS.has(host) && isValidShopeeOriginPath(pathname)) {
          return cleanShopeeOriginUrl(cur);
        }
        return '';
      }
      cur = new URL(loc, cur).toString();
    } catch {
      return '';
    }
  }
  try {
    const finalParsed = new URL(cur);
    if (SHOPEE_MAIN_HOSTS.has(finalParsed.hostname.toLowerCase()) && isValidShopeeOriginPath(finalParsed.pathname)) {
      return cleanShopeeOriginUrl(cur);
    }
  } catch {}
  return '';
}

const GENERIC_LABEL_WORD_RX =
  /^(beli|pembelian|link|shopee|toko|official|store|resmi|pinjaman|unit|di|sini|cek|harga|order|checkout|product|produk|promo|diskon|gratis|ongkir|via|dan|atau|alternate)$/;

function tokenizeMatchWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^(hp|dan|the|for|series|edition|resmi|official|review|baru|kelas|jutaan)$/.test(t));
}

function scoreTokenMatch(tokens, targetText) {
  const words = String(targetText || '')
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let matched = 0;
  let suffixPenalty = 0;
  if (tokens.length && words.length) {
    for (const tok of tokens) {
      if (words.includes(tok)) {
        matched += 1;
      } else if (/^\d+$/.test(tok) && words.some((w) => new RegExp(`^${tok}[a-z]+$`).test(w))) {
        suffixPenalty += 12;
      }
    }
  }
  return { matched, suffixPenalty, words };
}

export function extractShopeeCandidates(
  mainDescription = '',
  descriptionLinks = [],
  { productName = '', videoTitle = '', category = '' } = {}
) {
  const safeMain = String(mainDescription || '');
  const cutIdx = safeMain.search(BOILERPLATE_CUT_RX);
  const trimmedMain = cutIdx >= 0 ? safeMain.slice(0, cutIdx) : safeMain;
  const maxOffset = trimmedMain.length;

  const isAccessoryReview =
    /aksesoris|wearable/i.test(String(category || '')) ||
    SPONSORED_ACCESSORY_RX.test(String(videoTitle || ''));

  const prodTokens = tokenizeMatchWords(productName);
  const candidates = [];

  for (const entry of descriptionLinks || []) {
    const rawUrl = typeof entry === 'string' ? entry : entry?.url;
    if (!rawUrl) continue;
    const shopeeDirect = isShopeeHost(rawUrl);
    const genericShort = !shopeeDirect && isGenericShortHost(rawUrl);
    if (!shopeeDirect && !genericShort) continue;

    const start = typeof entry === 'object' && Number.isFinite(Number(entry.start)) ? Number(entry.start) : -1;
    if (cutIdx >= 0 && start >= maxOffset) continue;

    const line = String((typeof entry === 'object' && (entry.line || entry.label)) || '');
    const section = String((typeof entry === 'object' && entry.section) || '');
    const context = `${line} ${section}`;

    if (BOILERPLATE_CUT_RX.test(context)) continue;
    if (!isAccessoryReview && SPONSORED_ACCESSORY_RX.test(context)) continue;
    if (genericShort) {
      if (NON_SHOPEE_LABEL_RX.test(line) && !/shopee/i.test(line)) continue;
      if (!/shopee/i.test(context) && NON_SHOPEE_LABEL_RX.test(section)) continue;
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (pathname === '/search' || pathname === '/search/') continue;

    let score = 0;
    const isDirectProduct =
      genericShort ||
      SHOPEE_SHORT_HOSTS.has(host) ||
      /^\/universal-link\/(?:product|opaanlp)\//i.test(pathname) ||
      /^\/opaanlp\/\d+\/\d+/i.test(pathname) ||
      /^\/product\/\d+\/\d+/i.test(pathname) ||
      /-i\.\d+\.\d+/i.test(pathname);
    const isStore =
      SHOPEE_MAIN_HOSTS.has(host) &&
      /^\/[a-z0-9._-]+\/?$/i.test(pathname) &&
      !SHOPEE_DISALLOWED_PATH_RX.test(pathname) &&
      !/^\/(?:universal-link|opaanlp)\/?$/i.test(pathname);

    if (isDirectProduct) score += 50;
    else if (isStore) score += 20;
    else continue;

    const label = cleanProductLinkLabel(line, section);
    const labelBeforeUrl = line.replace(/https?:\/\/\S+/gi, ' ').toLowerCase();
    const { matched, suffixPenalty, words: labelWords } = scoreTokenMatch(prodTokens, labelBeforeUrl);
    if (prodTokens.length && labelWords.length) {
      if (matched === prodTokens.length) score += 30;
      else if (matched > 0) score += matched * 12;
      score -= suffixPenalty;
    }

    candidates.push({
      rawUrl,
      start,
      score,
      matched,
      isDirectProduct,
      isStore,
      label,
      labelWords,
      isGenericShortener: genericShort,
    });
  }

  return candidates;
}

export function selectBestShopeeCandidate(
  mainDescription = '',
  descriptionLinks = [],
  { productName = '', videoTitle = '', category = '' } = {}
) {
  const candidates = extractShopeeCandidates(mainDescription, descriptionLinks, {
    productName,
    videoTitle,
    category,
  });
  const prodTokens = tokenizeMatchWords(productName);
  const isMultiLink = candidates.length >= 2;
  let bestUrl = '';
  let bestScore = -1;
  for (const c of candidates) {
    if (prodTokens.length > 0 && c.matched === 0) {
      if (isMultiLink) continue;
      if (c.isDirectProduct && c.labelWords.some((w) => !GENERIC_LABEL_WORD_RX.test(w))) continue;
    }
    if (c.score > bestScore) {
      bestScore = c.score;
      bestUrl = c.rawUrl;
    }
  }
  return bestUrl;
}

export function extractMultiProductsFromText(
  videoTitle = '',
  mainDescription = '',
  productName = '',
  { allowTitleHeuristics = true } = {}
) {
  const cleanTitle = String(videoTitle || '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/\s*\|.*$/, '')
    .replace(/\s*#\d+\s*$/, '')
    .trim();
  const safeDesc = String(mainDescription || '');
  const cutIdx = safeDesc.search(BOILERPLATE_CUT_RX);
  const desc = cutIdx >= 0 ? safeDesc.slice(0, cutIdx) : safeDesc;
  const out = [];
  const seen = new Set();
  const pushProd = (raw) => {
    const s = String(raw || '')
      .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
      .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
      .replace(/^(?:review|unboxing|kupas\s+tuntas|battle(?:\s+cat\s+food)?|tes|uji|baru|ini\s+dia|vs\.?|versus)\s*[:\-–—]?\s*/i, '')
      .replace(/\s*[!?].*$/, '')
      .replace(/^[:\-–—|/.,\s]+|[:\-–—|/.,!?\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (s.length < 3 || s.length > 60) return;
    if (/^(?:harga|hp\s+lama|versi\s+lama|kompetitor|lainnya|semua|dll|dsb)$/i.test(s)) return;
    const key = s.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(formatProductLabel(s));
  };

  // 1. Explicit no-link lines ("Name: -") inside Shopee/Tokopedia link block
  if (/shopee|tokopedia|tiktokshop/i.test(desc)) {
    for (const rawLine of desc.split('\n')) {
      const m = rawLine.trim().match(/^([A-Za-z0-9][A-Za-z0-9+\-.'& ]{2,55})\s*:\s*[-–—]\s*(?:\|.*)?$/);
      if (m && !NON_SHOPEE_LABEL_RX.test(m[1])) pushProd(m[1]);
    }
  }

  if (allowTitleHeuristics) {
    // 2. Explicit "vs" / "versus" battle in cleanTitle only
    if (out.length < 2 && /\b(?:vs\.?|versus)\b/i.test(cleanTitle)) {
      const cleaned = cleanTitle
        .replace(/^(?:.*?\b(?:battle(?:\s+cat\s+food)?|compare|komparasi|perbandingan|nyobain|cobain|balap|adu|tes|uji|review|unboxing)\s*[:\-–—]?\s*)/i, '')
        .replace(/\.\s+.*$/, '')
        .trim();
      const parts = cleaned.split(/\s+(?:vs\.?|versus)\s+/i).map((p) => p.replace(/\s*[-–—]\s+.*$/, '').trim()).filter(Boolean);
      const rejectVsRx =
        /\b(?:asli|kw|palsu|ori|original|semua|lainnya|kompetitor|terkencang|termurah|terbaik|murah|mahal|low\s+bajet|budget|under\s+\d+|harga|hp\s+lama|versi\s+lama)\b|(?:\d+\s*)?(?:jt|juta(?:an)?|rb|ribu(?:an)?)\b|^\d+\s*k\b/i;
      if (
        parts.length >= 2 &&
        parts.length <= 8 &&
        parts.every((p) => p.length >= 3 && p.length <= 60 && !rejectVsRx.test(p))
      ) {
        parts.forEach(pushProd);
      }
    }

    // 3. Multi-item comma + dan/& list in title sharing a leading brand token (e.g. "Uno Cat Pouch, Uno Cat Canned, dan Uno Cat Creamy Treats")
    if (out.length < 2 && cleanTitle.includes(',') && /(?:\bdan\b|&)/i.test(cleanTitle)) {
      const stripped = cleanTitle
        .replace(/^(?:review|unboxing|kupas\s+tuntas|tes|rekomendasi|cobain)(?:\s+(?:lengkap|jujur|produk|semua))?\s*[:\-–—]?\s*/i, '')
        .replace(/[!?.]+$/g, '')
        .trim();
      if (!/[:!]|\s-\s/.test(stripped)) {
        const parts = stripped
          .split(/\s*,\s*(?:dan\s+|&\s*)?|\s+(?:dan|&)\s+/i)
          .map((p) => p.trim())
          .filter(Boolean);
        const taglineRx =
          /\b(?:mah|\d+w|esim|magsafe|kipas|tipis|mewah|canggih|tangguh|badak|kencang|irit|spesial|nonton|ringan|terjangkau|fitur|review|smartwatch|spotify|apple\s+music|youtube\s+music|episode|selipin|mulut|murah|bagus|awet|kenceng|jujur|lengkap|terbaru|terbaik|worth|keren|enak|mantap)\b/i;
        const brandTokens = parts.map((p) => p.toLowerCase().split(/\s+/)[0]).filter((t) => t.length >= 2);
        const sharedBrand = brandTokens.some((t, i) => brandTokens.indexOf(t) !== i);
        if (
          parts.length >= 2 &&
          parts.length <= 6 &&
          sharedBrand &&
          parts.every((p) => p.length >= 3 && p.length <= 55 && !taglineRx.test(p))
        ) {
          parts.forEach(pushProd);
        }
      }
    }
  }

  return out.length >= 2 ? out.slice(0, 12) : [];
}

export function buildShopeeSearchKeyword(productName = '') {
  let s = String(productName || '')
    .replace(/\(\s*20\d{2}(?:-\d{2})?\s*\)/g, ' ')
    .replace(/\b20[2-3]\d\b/g, ' ')
    .replace(
      /\b(rekomendasi|terbaik|favoritku|favorit|akhir\s+tahun|review|unboxing|lengkap|jujur|terbaru|pilihan|budget|murah|dengan|untuk|buat)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (s.split(/\s+/).length > 5 && /\s+(?:dan|vs\.?)\s+/i.test(s)) {
    s = s.split(/\s+(?:dan|vs\.?)\s+/i)[0].trim();
  }
  return s || String(productName || '').trim();
}

function buildSearchUrlForProduct(name) {
  return `https://shopee.co.id/search?keyword=${encodeURIComponent(buildShopeeSearchKeyword(name))}`;
}

async function resolveArticleShopeeLinks({
  mainDescription = '',
  descriptionLinks = [],
  productName = '',
  videoTitle = '',
  category = '',
  shopeeAffiliateId = '',
  subId = '',
  defaultSubId = 'webapp_tasyafarasya',
  slug = '',
  detectedProducts = [],
}) {
  const candidates = extractShopeeCandidates(mainDescription, descriptionLinks, {
    productName,
    videoTitle,
    category,
  }).slice(0, 20);

  // Resolve candidates in parallel batches of 4
  const resolvedList = [];
  const seenOrigin = new Set();
  for (let i = 0; i < candidates.length; i += 4) {
    const chunk = candidates.slice(i, i + 4);
    const results = await Promise.all(
      chunk.map(async (c) => {
        const originUrl = await resolveShopeeUrl(c.rawUrl, { allowGenericShortener: c.isGenericShortener });
        return { ...c, originUrl };
      })
    );
    for (const r of results) {
      if (!r.originUrl || seenOrigin.has(r.originUrl)) continue;
      seenOrigin.add(r.originUrl);
      resolvedList.push(r);
    }
  }

  const prodTokens = tokenizeMatchWords(productName);
  const titleTokens = tokenizeMatchWords(videoTitle);
  const labeledResolved = resolvedList.filter((c) => Boolean(c.label));
  const isMultiResolved = labeledResolved.length >= 2;
  let primaryCandidate = null;
  let bestScore = -1;
  for (const c of resolvedList) {
    if (prodTokens.length > 0 && c.matched === 0) {
      if (isMultiResolved) continue;
      if (c.isDirectProduct && c.labelWords.some((w) => !GENERIC_LABEL_WORD_RX.test(w))) {
        const tMatch = scoreTokenMatch(titleTokens, c.label).matched;
        if (tMatch === 0) continue;
      }
    }
    if (c.score > bestScore) {
      bestScore = c.score;
      primaryCandidate = c;
    }
  }
  if (!primaryCandidate && resolvedList.length === 1) {
    const only = resolvedList[0];
    const sharesTitleTok = titleTokens.length > 0 && scoreTokenMatch(titleTokens, only.label).matched > 0;
    if (!only.label || only.matched > 0 || sharesTitleTok) primaryCandidate = only;
  }

  let primaryOrigin = primaryCandidate?.originUrl || buildSearchUrlForProduct(productName);
  let source = primaryCandidate ? 'video_shopee' : 'shopee_search';

  const aiProds = Array.isArray(detectedProducts)
    ? detectedProducts.map((p) => String(p || '').trim()).filter((p) => p.length >= 2).slice(0, 12)
    : [];
  const multiProds =
    aiProds.length >= 2
      ? aiProds
      : extractMultiProductsFromText(videoTitle, mainDescription, productName, {
          allowTitleHeuristics: labeledResolved.length < 2,
        });

  const items = [];
  const usedOrigins = new Set();
  const usedLabels = new Set();
  const pushItem = (label, originUrl) => {
    const cleanLbl = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!cleanLbl || !originUrl) return;
    const lblKey = cleanLbl.toLowerCase();
    if (usedOrigins.has(originUrl) || usedLabels.has(lblKey)) return;
    usedOrigins.add(originUrl);
    usedLabels.add(lblKey);
    items.push({ label: cleanLbl, originUrl });
  };

  if (multiProds.length >= 2 || labeledResolved.length >= 2 || (labeledResolved.length === 1 && !primaryCandidate)) {
    // 1. Match each detected product against labeled resolved description links
    for (const pName of multiProds) {
      const pToks = tokenizeMatchWords(pName);
      let bestMatch = null;
      let bestMatchScore = 0;
      for (const c of labeledResolved) {
        if (usedOrigins.has(c.originUrl)) continue;
        const { matched, suffixPenalty } = scoreTokenMatch(pToks, c.label);
        const sc = matched * 12 - suffixPenalty;
        if (matched > 0 && sc > bestMatchScore) {
          bestMatchScore = sc;
          bestMatch = c;
        }
      }
      if (bestMatch) {
        const finalLbl = bestMatch.label.length > pName.length ? bestMatch.label : pName;
        pushItem(finalLbl, bestMatch.originUrl);
      } else {
        pushItem(pName, buildSearchUrlForProduct(pName));
      }
    }

    // 2. Append any remaining unmatched labeled resolved description links
    for (const c of labeledResolved) {
      if (!usedOrigins.has(c.originUrl)) {
        pushItem(c.label, c.originUrl);
      }
    }

    // 2b. Attach an unlabeled direct product link (e.g. primary video product) if not already matched
    if (labeledResolved.length >= 2 && productName) {
      const unlabeledDirect = resolvedList.find((c) => !c.label && c.isDirectProduct && !usedOrigins.has(c.originUrl));
      const fullyMatched =
        prodTokens.length > 0 &&
        items.some((it) => scoreTokenMatch(prodTokens, it.label).matched === prodTokens.length);
      if (unlabeledDirect && !fullyMatched) {
        items.unshift({ label: String(productName).trim().slice(0, 100), originUrl: unlabeledDirect.originUrl });
        usedOrigins.add(unlabeledDirect.originUrl);
        if (!primaryCandidate || scoreTokenMatch(prodTokens, primaryCandidate.label).matched < prodTokens.length) {
          primaryOrigin = unlabeledDirect.originUrl;
          source = 'video_shopee';
        }
      }
    }

    // 3. Ensure primary productName is included if nothing in items matches it (e.g. Aune AR3000 case)
    if (
      productName &&
      items.length >= 1 &&
      !primaryCandidate &&
      multiProds.length === 0 &&
      !/\b(rekomendasi|kompilasi|battle|rangkaian|koleksi|haul|daftar|pilihan|terbaik|vs\.?)\b/i.test(productName)
    ) {
      const hasPrimaryMatch =
        usedOrigins.has(primaryOrigin) ||
        items.some((it) => {
          const { matched, suffixPenalty } = scoreTokenMatch(prodTokens, it.label);
          return prodTokens.length > 0 && matched >= Math.min(prodTokens.length, 2) && suffixPenalty === 0;
        });
      if (!hasPrimaryMatch) {
        items.unshift({ label: String(productName).trim().slice(0, 100), originUrl: primaryOrigin });
      }
    }
  }

  // Drop search-only items whose tokens are a strict subset of a more specific item
  const itemTokenSets = items.map((it) => new Set(tokenizeMatchWords(it.label)));
  const dedupedItems = items.filter((it, idx) => {
    if (!it.originUrl.includes('/search?keyword=')) return true;
    const tokSet = itemTokenSets[idx];
    if (tokSet.size === 0) return true;
    return !itemTokenSets.some((other, oIdx) => {
      if (oIdx === idx || other.size <= tokSet.size) return false;
      for (const t of tokSet) {
        if (!other.has(t)) return false;
      }
      return true;
    });
  });

  const meta = { defaultSubId, category, slug };
  const cappedItems = dedupedItems.length >= 2 ? dedupedItems.slice(0, 20) : [];
  const affiliateLinks = cappedItems.map((it, idx) => {
    const itemSubId = formatShopeeSubId(`${subId}_p${idx + 1}`, meta);
    return {
      label: it.label,
      subId: itemSubId,
      url: wrapShopeeAffiliateUrl(it.originUrl, shopeeAffiliateId, itemSubId, meta),
    };
  });

  return {
    affiliateUrl: wrapShopeeAffiliateUrl(primaryOrigin, shopeeAffiliateId, subId, meta),
    affiliateLinks,
    source,
    originUrl: primaryOrigin,
  };
}

async function resolveArticleShopeeUrl(opts) {
  return resolveArticleShopeeLinks(opts);
}

async function fetchTopVideoComments(commentsToken, apiKey, maxCount = 12) {
  if (!commentsToken || !apiKey) return [];
  try {
    const res = await fetch(`https://www.youtube.com/youtubei/v1/next?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20261222.00.00',
            hl: 'id',
            gl: 'ID',
          },
        },
        continuation: commentsToken,
      }),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const out = [];
    const walk = (o) => {
      if (!o || typeof o !== 'object' || out.length >= maxCount) return;
      if (Array.isArray(o)) {
        for (const x of o) walk(x);
        return;
      }
      const txt = o.commentEntityPayload?.properties?.content?.content;
      if (txt) {
        const clean = String(txt).replace(/\s+/g, ' ').trim().slice(0, 260);
        if (clean) out.push(clean);
      }
      for (const v of Object.values(o)) walk(v);
    };
    walk(json);
    return out;
  } catch {
    return [];
  }
}

async function fetchExactVideoMeta(videoId, apiKey) {
  const url = `https://www.youtube.com/youtubei/v1/next?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({
    context: {
      client: {
        clientName: 'WEB',
        clientVersion: '2.20261222.00.00',
        hl: 'id',
        gl: 'ID',
        timeZone: 'Asia/Jakarta',
        utcOffsetMinutes: 420,
      },
    },
    videoId,
  });

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
          'Content-Type': 'application/json',
        },
        body,
      });
      if (!res.ok) throw new Error(`InnerTube /next HTTP ${res.status}`);
      const json = await res.json();

      let panelDateText = '';
      let primaryDateText = '';
      let description = '';
      let commandRuns = [];
      let commentsToken = '';

      const walk = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) {
          for (const x of o) walk(x);
          return;
        }
        if (o.videoDescriptionHeaderRenderer?.publishDate?.simpleText && !panelDateText) {
          panelDateText = o.videoDescriptionHeaderRenderer.publishDate.simpleText;
        }
        if (o.videoPrimaryInfoRenderer?.dateText?.simpleText && !primaryDateText) {
          primaryDateText = o.videoPrimaryInfoRenderer.dateText.simpleText;
        }
        const ad =
          o.expandableVideoDescriptionBodyRenderer?.attributedDescriptionBodyText ||
          o.videoSecondaryInfoRenderer?.attributedDescription;
        if (ad) {
          if (ad.content && String(ad.content).length > description.length) {
            description = String(ad.content).slice(0, 12000);
          }
          if (Array.isArray(ad.commandRuns) && ad.commandRuns.length > commandRuns.length) {
            commandRuns = ad.commandRuns;
          }
        }
        const tok = o.continuationEndpoint?.continuationCommand?.token;
        if (tok && !commentsToken && o.continuationEndpoint?.continuationCommand?.request === 'CONTINUATION_REQUEST_TYPE_WATCH_NEXT') {
          commentsToken = tok;
        }
        if (!commentsToken && o.itemSectionRenderer?.sectionIdentifier === 'comment-item-section') {
          const cTok =
            o.itemSectionRenderer?.contents?.[0]?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
          if (cTok) commentsToken = cTok;
        }
        for (const v of Object.values(o)) walk(v);
      };
      walk(json);

      // Fallback comments token if sectionIdentifier didn't match
      if (!commentsToken) {
        const findTok = (o) => {
          if (!o || typeof o !== 'object' || commentsToken) return;
          if (Array.isArray(o)) {
            for (const x of o) findTok(x);
            return;
          }
          const t = o.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
          if (t && !commentsToken) commentsToken = t;
          for (const v of Object.values(o)) findTok(v);
        };
        findTok(json?.contents?.twoColumnWatchNextResults?.results?.results?.contents || []);
      }

      const cutIdx = description.search(BOILERPLATE_CUT_RX);
      const mainDescription = (cutIdx >= 0 ? description.slice(0, cutIdx) : description).trim();
      const descriptionLinks = buildDescriptionLinks(description, commandRuns, cutIdx);

      const rawDateText = panelDateText || primaryDateText;
      const exactIso = parseEnglishDateToIso(panelDateText) || parseEnglishDateToIso(primaryDateText);
      const publishedAt = exactIso || (rawDateText ? parseRelativeDateWib(rawDateText) : '');
      return {
        publishedAt,
        publishedExact: Boolean(exactIso),
        rawDateText,
        description,
        mainDescription,
        descriptionLinks,
        commentsToken,
      };
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastErr || new Error(`Gagal mengambil tanggal video ${videoId}`);
}

async function fetchAllChannelVideos(maxPages = 45) {
  const htmlRes = await fetch(CHANNEL_URL, { headers: HDRS });
  if (!htmlRes.ok) throw new Error(`Channel page HTTP ${htmlRes.status}`);
  const html = await htmlRes.text();
  const apiKey = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1] || '';
  const initialData = findInitialData(html);
  if (!initialData) throw new Error('ytInitialData tidak ditemukan di halaman channel');

  const seen = new Set();
  const videos = [];
  extractLockupVideos(initialData, videos, seen);
  let token = findContinuationToken(initialData);
  let page = 1;
  let backfillComplete = !token;

  while (token && apiKey && page < maxPages) {
    page += 1;
    const payload = {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20261201.00.00',
          hl: 'id',
          gl: 'ID',
        },
      },
      continuation: token,
    };
    const res = await fetch(`https://www.youtube.com/youtubei/v1/browse?key=${apiKey}`, {
      method: 'POST',
      headers: { ...HDRS, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      console.warn(`[auto] Paginasi berhenti di halaman ${page} (HTTP ${res.status})`);
      break;
    }
    const json = await res.json();
    const before = videos.length;
    extractLockupVideos(json, videos, seen);
    const nextToken = findContinuationToken(json);
    if (!nextToken || nextToken === token || videos.length === before) {
      backfillComplete = !nextToken || videos.length === before;
      token = null;
      break;
    }
    token = nextToken;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!token) backfillComplete = true;
  return { videos, backfillComplete, pagesFetched: page, apiKey };
}

export function classifyVideoEligibility(video, { skipNonReview = true } = {}) {
  const title = String(video.title || '');
  const hay = `${title} ${video.description || ''}`;
  for (const rx of FORBIDDEN_VIDEO_PATTERNS) {
    if (rx.test(title)) {
      return { eligible: false, reason: `forbidden:${rx.source}` };
    }
  }
  if (video.durationSec !== null && video.durationSec !== undefined && video.durationSec > 0 && video.durationSec < 120) {
    if (skipNonReview) return { eligible: false, reason: `short_video:${video.durationSec}s` };
  }
  if (skipNonReview) {
    const looksNonReview = NON_REVIEW_PATTERNS.some((rx) => rx.test(title));
    const hasReviewSignal = REVIEW_SIGNAL_PATTERNS.some((rx) => rx.test(hay));
    if (looksNonReview) {
      return { eligible: false, reason: 'non_beauty_video' };
    }
    if (!hasReviewSignal) {
      return { eligible: false, reason: 'no_beauty_product_signal' };
    }
  }
  return { eligible: true, reason: 'ok' };
}

async function fetchRemoteSiteSettings() {
  try {
    const cfg = JSON.parse(await fs.readFile(FB_CFG_PATH, 'utf8'));
    const dbId = encodeURIComponent(cfg.firestoreDatabaseId || '(default)');
    const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${dbId}/documents/site_settings/general?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) {
      return {
        autoPublishEnabled: true,
        autoSkipNonReview: true,
        defaultSubId: 'webapp_tasyafarasya',
        shopeeAffiliateId: '',
        autoBatchSize: DEFAULT_BATCH_SIZE,
      };
    }
    const doc = await res.json();
    const f = doc.fields || {};
    const rawBatch = Number.parseInt(String(f.autoBatchSize?.integerValue ?? ''), 10);
    const autoBatchSize = Number.isFinite(rawBatch) && rawBatch >= 1 ? Math.min(MAX_BATCH_SIZE, rawBatch) : DEFAULT_BATCH_SIZE;
    return {
      autoPublishEnabled: f.autoPublishEnabled?.booleanValue !== false,
      autoSkipNonReview: f.autoSkipNonReview?.booleanValue !== false,
      defaultSubId: f.defaultSubId?.stringValue || 'webapp_tasyafarasya',
      shopeeAffiliateId: f.shopeeAffiliateId?.stringValue || '',
      autoBatchSize,
    };
  } catch {
    return {
      autoPublishEnabled: true,
      autoSkipNonReview: true,
      defaultSubId: 'webapp_tasyafarasya',
      shopeeAffiliateId: '',
      autoBatchSize: DEFAULT_BATCH_SIZE,
    };
  }
}

async function fetchPublishedFirestoreVideoIds() {
  const ids = new Set();
  try {
    const cfg = JSON.parse(await fs.readFile(FB_CFG_PATH, 'utf8'));
    const dbId = encodeURIComponent(cfg.firestoreDatabaseId || '(default)');
    const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${dbId}/documents:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetch(url, {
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
    if (!res.ok) return ids;
    const rows = await res.json();
    for (const row of rows) {
      const ytUrl = row?.document?.fields?.youtubeUrl?.stringValue || '';
      const ytId = extractYouTubeId(ytUrl);
      if (ytId) ids.add(ytId);
    }
  } catch {}
  return ids;
}

export function appendRunLog(queue, entry, maxLogs = 50) {
  const existing = Array.isArray(queue.runLogs) ? queue.runLogs : [];
  const next = [entry, ...existing].slice(0, maxLogs);
  queue.runLogs = next;
  return next;
}

async function loadQueue() {
  try {
    const parsed = JSON.parse(await fs.readFile(QUEUE_PATH, 'utf8'));
    if (!Array.isArray(parsed.runLogs)) parsed.runLogs = [];
    return parsed;
  } catch {
    return {
      channelId: CHANNEL_ID,
      channelHandle: '@tasyafarasya25',
      backfillComplete: false,
      lastCatalogSyncAt: '',
      lastRunAt: '',
      lastResult: 'initialized',
      processedIds: [],
      skipped: [],
      runLogs: [],
      videos: [],
    };
  }
}

async function downloadThumbnailWebp(videoId, slug) {
  await fs.mkdir(IMG_DIR, { recursive: true });
  const candidates = [
    `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  ];
  let rawBuf = null;
  for (const url of candidates) {
    try {
      const res = await fetch(url, { headers: HDRS });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 4000) continue;
      const meta = await sharp(buf).metadata();
      if ((meta.width || 0) >= 320) {
        rawBuf = buf;
        break;
      }
    } catch {}
  }
  if (!rawBuf) throw new Error(`Gagal mengunduh thumbnail untuk video ${videoId}`);

  const outFile = `${slug}.webp`;
  const outPath = path.join(IMG_DIR, outFile);
  let quality = 80;
  let webpBuf = await sharp(rawBuf)
    .resize(800, 450, { fit: 'cover', position: 'center' })
    .webp({ quality })
    .toBuffer();
  while (webpBuf.length > 88 * 1024 && quality > 45) {
    quality -= 8;
    webpBuf = await sharp(rawBuf)
      .resize(800, 450, { fit: 'cover', position: 'center' })
      .webp({ quality })
      .toBuffer();
  }
  await fs.writeFile(outPath, webpBuf);
  return { filename: outFile, bytes: webpBuf.length };
}

function guessBrand(title) {
  for (const b of KNOWN_BRANDS) {
    if (b === 'HP' && !/\bHP\s+(?:Laptop|Pavilion|Victus|Omen|Envy|EliteBook|ProBook|Spectre|OmniBook)\b/i.test(title)) continue;
    const rx = new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (rx.test(title)) {
      if (/^iphone$/i.test(b) || /^ipad$/i.test(b) || /^macbook$/i.test(b)) return 'Apple';
      if (/^pixel$/i.test(b)) return 'Google';
      if (/^rog$/i.test(b)) return 'ASUS';
      if (/^soundcore$/i.test(b)) return 'Anker';
      return b;
    }
  }
  return 'Gadget';
}

function guessPriceIdr(text) {
  const clean = String(text || '');
  const jt =
    clean.match(/rp\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:jt|juta(?:an)?)\b/i) ||
    clean.match(/(?:^|[\s(~-])(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:jt|juta(?:an)?)\b/i);
  if (jt) {
    const n = Number(jt[1].replace(',', '.'));
    if (Number.isFinite(n) && n >= 0.3 && n <= 200) return Math.round(n * 1_000_000);
  }
  const rb =
    clean.match(/rp\s*(\d{2,3})\s*(?:rb|ribu(?:an)?)\b/i) ||
    clean.match(/(?:^|[\s(~-])(\d{2,3})\s*(?:rb|ribu(?:an)?)\b/i);
  if (rb) {
    const n = Number(rb[1]);
    if (Number.isFinite(n) && n >= 20 && n <= 999) return n * 1000;
  }
  return 3999000;
}

function formatPriceLabel(priceIdr) {
  if (!priceIdr) return 'Cek Harga';
  if (priceIdr >= 1_000_000) {
    const jt = priceIdr / 1_000_000;
    const str = Number.isInteger(jt) ? String(jt) : jt.toFixed(1).replace('.', ',').replace(/,0$/, '');
    return `~Rp ${str} jt`;
  }
  return `~Rp ${Math.round(priceIdr / 1000)} rb`;
}

let _cachedConfiguredCategories = null;

async function loadConfiguredCategories() {
  if (_cachedConfiguredCategories) return _cachedConfiguredCategories;
  try {
    const raw = await fs.readFile(path.join(ROOT_DIR, 'site.config.json'), 'utf8');
    const cfg = JSON.parse(raw);
    const maxCats = Math.max(1, Math.min(5, Number(cfg?.maxCategories) || 5));
    const list = Array.isArray(cfg?.categories)
      ? cfg.categories
          .filter((c) => c && typeof c.slug === 'string' && c.slug.trim())
          .slice(0, maxCats)
          .map((c) => ({
            slug: c.slug.trim(),
            name: String(c.name || c.slug).trim(),
            description: String(c.description || '').trim(),
          }))
      : [];
    _cachedConfiguredCategories = list.length
      ? list
      : [
          { slug: 'flagship', name: 'Flagship & Performa', description: '' },
          { slug: 'lipat-unik', name: 'Lipat & Unik', description: '' },
          { slug: 'midrange', name: 'Midrange', description: '' },
          { slug: 'budget', name: '2 Jutaan', description: '' },
          { slug: 'aksesoris', name: 'Aksesoris & Lainnya', description: '' },
        ];
  } catch {
    _cachedConfiguredCategories = [
      { slug: 'flagship', name: 'Flagship & Performa', description: '' },
      { slug: 'lipat-unik', name: 'Lipat & Unik', description: '' },
      { slug: 'midrange', name: 'Midrange', description: '' },
      { slug: 'budget', name: '2 Jutaan', description: '' },
      { slug: 'aksesoris', name: 'Aksesoris & Lainnya', description: '' },
    ];
  }
  return _cachedConfiguredCategories;
}

export function classifyArticleCategory(text, priceIdr = 0, categories = []) {
  const hay = String(text || '');
  const list = Array.isArray(categories)
    ? categories
        .map((c) =>
          typeof c === 'string'
            ? { slug: c.trim(), name: c.trim(), description: '' }
            : { slug: String(c?.slug || '').trim(), name: String(c?.name || '').trim(), description: String(c?.description || '').trim() }
        )
        .filter((c) => c.slug)
    : [];
  const slugs = list.map((c) => c.slug);
  const slugSet = new Set(slugs);
  const has = (s) => slugSet.has(s);
  const pick = (preferred, fallback = slugs[0] || 'umum') => (has(preferred) ? preferred : fallback);

  // Branch TF: Tasya Farasya pure beauty product categories
  if (has('makeup') || has('skincare') || has('parfum') || has('unboxing-luxury') || has('hair-tools')) {
    if (
      has('parfum') &&
      /\b(parfum|parfume|perfume|fragrance|edp\b|edt\b|body\s*mist|mykonos|hmns|saff\s*&\s*co)\b/i.test(hay) &&
      !/\badvent\s*calendar\b/i.test(hay)
    ) {
      return 'parfum';
    }
    if (
      has('skincare') &&
      /\b(skincare|skin\s*care|retinal|retinol|serum|sunscreen|moisturizer|toner|cleanser|exfoliat|masker|sheet\s*mask|skinmurch|avoskin|azarine|skintific|facetology|originote|body\s*wash|bodywash|body\s*lotion)\b/i.test(hay)
    ) {
      return 'skincare';
    }
    if (
      has('unboxing-luxury') &&
      /\b(advent\s*calendar|unboxing.*(?:ysl|dior|chanel|gucci|hermes|luxury|holiday)|ysl\s+beauty|dior\s+beauty|chanel\s+beauty|luxury\s+beauty|holiday\s+set|best\s*products?)\b/i.test(hay)
    ) {
      return 'unboxing-luxury';
    }
    if (
      has('hair-tools') &&
      /\b(hairdo|hair\s*(?:care|oil|mask|serum|spray)|shampo|shampoo|sasak|sanggul|koko\s*sanggul|catokan|hairdryer|brush\s*set|sponge\s*makeup)\b/i.test(hay)
    ) {
      return 'hair-tools';
    }
    if (has('makeup')) return 'makeup';
  }

  // Branch 0: audio categories (KitabAudio / audio-centric clones)
  if (has('iem') || has('tws') || has('headphone') || has('dac-amp') || has('speaker-mic')) {
    if (
      has('dac-amp') &&
      /\b(dac|dongle|amp(?:lifier)?|soundcard|audio\s*interface|dap\b|digital\s+audio\s+player|bitperfect|crinear\s+protocol)\b/i.test(
        hay
      )
    ) {
      return 'dac-amp';
    }
    if (
      has('tws') &&
      /\b(tws|true\s+wireless|earbuds?|airpods|freebuds|melobuds|aeroclip|open\s*ear|momentum\s+true\s+wireless|ultra\s+open|earfun|wf-1000|buds\s*\d|space\s*travel)\b/i.test(
        hay
      )
    ) {
      return 'tws';
    }
    if (
      has('headphone') &&
      /\b(headphone|headset|over[- ]?ear|on[- ]?ear|wh-1000|xm[456]|ch7[23]0n|quietcomfort|mdr-|walkman|hd\s*6\d0|sundara|ath-m\d0x)\b/i.test(
        hay
      )
    ) {
      return 'headphone';
    }
    if (
      has('iem') &&
      /\b(iem|in[- ]?ear|earphone|ier[\s-]|moondrop|truthear|tangzu|kz\b|cca\b|tanchjim|simgot|kiwiears|kiwi\s+ears|7hz|letshuoer|dunu|thieaudio|fiio\s+f[dh]|chu\s*2|aria|blessing|hex[a]?|zero\s*2|salnotes|wan'er|ew\d00)\b/i.test(
        hay
      )
    ) {
      return 'iem';
    }
    if (has('speaker-mic')) return 'speaker-mic';
  }

  // Branch A: product-type categories (JagatReview / broad-tech clones)
  if (
    has('laptop') ||
    has('smartphone') ||
    has('tablet-handheld') ||
    has('pc-layar') ||
    has('aksesoris-wearable')
  ) {
    if (
      has('tablet-handheld') &&
      /\b(tablet|ipad|matepad|xpad|yoga\s+tab|galaxy\s+tab|xiaomi\s+pad|redmi\s+pad|poco\s+pad|oppo\s+pad|honor\s+pad|lenovo\s+tab|handheld|rog\s+(?:xbox\s+)?ally|legion\s+go|steam\s+deck|msi\s+claw|predator\s+atlas|nintendo\s+switch|switch\s*2)\b/i.test(
        hay
      )
    ) {
      return 'tablet-handheld';
    }
    if (
      has('aksesoris-wearable') &&
      /\b(smartwatch|watch\s*(?:gt|fit|ultra|pro|series|d\d|\d+)|smartband|mi\s*band|huawei\s+band|wearable|tws|earbud|earphone|headphone|headset|speaker|soundbar|power\s*bank|charger|adapter|gan\s*\d+w|kabel|cable|ups\b|power\s*station|router|mesh\s*wifi|ssd\s+eksternal|flashdisk|casing|case|keyboard|mouse|webcam|mic(?:rophone)?|gimbal|action\s*cam|drone|dashcam|kamera\s+mirrorless)\b/i.test(
        hay
      )
    ) {
      return 'aksesoris-wearable';
    }
    if (
      has('laptop') &&
      /\b(laptop|notebook|ultrabook|macbook|chromebook|zenbook|vivobook|expertbook|asus\s+expert|rog\s+(?:strix|zephyrus|flow|scar)|tuf\s+gaming|asus\s+gaming\s+v\d+|thinkpad|ideapad|legion\s+(?:pro|slim|\d)|loq\s+\d+|yoga\s+(?:slim|pro|book|\d)|omnibook|pavilion|envy|spectre|victus|omen\s+\d+|elitebook|probook|nitro\s+v?\s*\d+|swift\s+(?:go|edge|x|\d)|aspire\s+\d+|predator\s+(?:helios|triton)|msi\s+(?:katana|cyborg|thin|stealth|raider|vector|prestige|modern|summit)|matebook|axioo\s+pongo|advan\s+(?:workplus|workpro|pixelwar|soulmate))\b/i.test(
        hay
      )
    ) {
      return 'laptop';
    }
    if (
      has('pc-layar') &&
      /\b(mini\s*pc|desktop\s*pc|pc\s*desktop|all[- ]in[- ]one|workstation|thinkstation|server|synology|\bnas\b|appliance\s+backup|monitor|smart\s*tv|oled\s*tv|qled|mini\s*led\s*(?:4k|tv)|proyektor|projector|rakit\s*pc|motherboard|kartu\s+grafis|vga\b|prosesor\s+desktop|casing\s+pc|aio\s+cooler|water\s+cooler)\b/i.test(
        hay
      )
    ) {
      return 'pc-layar';
    }
    if (
      has('smartphone') &&
      /\b(smartphone|ponsel|\bhp\b|iphone|galaxy\s+[sazmf]\d+|redmi|poco|xiaomi\s+\d+|oppo|reno\s*\d+|find\s+x\d+|vivo|iqoo|realme|infinix|tecno|itel|nubia|redmagic|oneplus|pixel\s+\d+|nothing\s+phone|motorola|moto\s+g|sharp\s+aquos|sony\s+xperia|huawei\s+(?:pura|nova|mate\s*\d+)|honor\s+(?:magic|\d+)|fold|flip)\b/i.test(
        hay
      )
    ) {
      return 'smartphone';
    }
    return pick('smartphone');
  }

  // Branch B: smartphone price-tier categories (GadgetKu / phone-centric clones)
  if (has('flagship') || has('midrange') || has('budget') || !slugs.length) {
    if (/\btws|earbud|headphone|speaker|laptop|macbook|notebook|ipad|tablet|smartwatch|watch|charger|power\s*bank|mouse|keyboard|monitor|kamera|drone|console|ps5|switch\b/i.test(hay)) {
      return !slugs.length ? 'aksesoris' : pick('aksesoris');
    }
    if (/\bfold|flip|lipat|robot|duo|tri[- ]?fold|unik\b/i.test(hay)) {
      return !slugs.length ? 'lipat-unik' : pick('lipat-unik');
    }
    if (priceIdr > 0 && priceIdr <= 2_900_000) return !slugs.length ? 'budget' : pick('budget');
    if (priceIdr >= 8_000_000) return !slugs.length ? 'flagship' : pick('flagship');
    return !slugs.length ? 'midrange' : pick('midrange');
  }

  // Branch C: custom clone categories — keyword overlap scoring
  const tokens = new Set(
    hay
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
  const stopWords = new Set(['ringkasan', 'review', 'gadget', 'terbaru', 'lengkap', 'dengan', 'untuk', 'yang', 'dan', 'atau', 'dari', 'harga', 'toko', 'resmi', 'shopee', 'tautan', 'link', 'plus', 'minus', 'jujur', 'inti', 'spesifikasi', 'estimasi', 'indonesia', 'pilihan', 'harian']);
  let bestSlug = slugs[0] || 'umum';
  let bestScore = 0;
  for (const cat of list) {
    const words = `${cat.slug} ${cat.name} ${cat.description}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stopWords.has(w));
    let score = 0;
    for (const w of new Set(words)) {
      if (tokens.has(w)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestSlug = cat.slug;
    }
  }
  return bestSlug;
}

function cleanProductName(title) {
  let s = String(title || '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/\s*[-–|—]\s*unboxing.*$/i, '')
    .replace(/^unboxing\s+(?:&\s*review\s+|singkat\s+)?/i, '')
    .replace(/^review\s+(?:singkat\s+|lengkap\s+)?/i, '')
    .replace(/\s*indonesia!*\s*$/i, '')
    .replace(/^[+\-–—|:,./\s]+/, '')
    .replace(/[!?.]+$/g, '').replace(/[!?.]{2,}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const dashSplit = s.split(/\s+[-–|—]\s+/);
  if (dashSplit.length > 1) {
    const candidate = dashSplit[dashSplit.length - 1].trim();
    if (candidate.length >= 4 && candidate.length <= 60) s = candidate;
    else s = dashSplit[0].trim();
  }
  s = s.replace(/^[+\-–—|:,./\s]+/, '').replace(/\s+/g, ' ').trim();
  return s.slice(0, 65).trim() || 'Gadget Pilihan';
}

function cleanExtractedNameCandidate(raw) {
  return String(raw || '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/^(?:buat|untuk|soal|speaker|hp|tablet|laptop|kunci|andalan|utama|singkat|lengkap)\s+/i, '')
    .replace(/\s+(?:di\s+indonesia|indonesia|nya|ini|itu)$/i, '')
    .replace(/^[+\-–—|:,./"'\s]+|[\-–—|:,./"!?\s]+$/g, '')
    .replace(/\s+\+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractProductNameFromDescription(title = '', description = '') {
  const safeDesc = String(description || '');
  const cutIdx = safeDesc.search(BOILERPLATE_CUT_RX);
  const mainDesc = cutIdx >= 0 ? safeDesc.slice(0, cutIdx) : safeDesc;
  const lines = mainDesc
    .split('\n')
    .map((l) => l.replace(/^\d{1,2}:\d{2}(?::\d{2})?\s+/, '').trim())
    .filter(Boolean);

  const patterns = [
    /^kesimpulan(?:\s+(?:buat|untuk))?(?:\s+speaker)?\s+([A-Za-z0-9][^\n!?]{2,55})$/i,
    /^spek(?:\s+(?:kunci|andalan|utama|singkat|lengkap))?\s+([A-Za-z0-9][^\n!?]{2,55})$/i,
    /^fitur(?:-fitur)?["']?\s*(?:kunci|andalan|utama)\s+([A-Za-z0-9][^\n!?]{2,55})$/i,
    /^unboxing\s+([A-Za-z0-9][^\n!?]{2,55})$/i,
  ];

  const badExtracted = /^(ini|itu|si|hp|tablet|laptop|kamera|speaker|baterai|kotak|box|desain|layar|harga|gaming|produk|barang|seri|review|video|utama|baru)/i;

  for (const rx of patterns) {
    for (const line of lines) {
      if (/https?:\/\//i.test(line)) continue;
      const m = line.match(rx);
      if (!m) continue;
      let cand = cleanExtractedNameCandidate(m[1].split(/\s+\+\s+/)[0]);
      if (cand.length < 4 || cand.length > 60) continue;
      if (badExtracted.test(cand) && !/\d/.test(cand)) continue;
      if (/^kotak\b|^utama\b|^bodi\b|^duonya\b|^si\s+/i.test(cand)) continue;
      // Only trust candidates that contain a known brand OR look like a real model name with digits/plus
      if (guessBrand(cand) !== 'Gadget' || /\d/.test(cand)) {
        return cand;
      }
    }
  }

  // Fallback: look for explicit brand + model mention inside chapter lines (excluding "vs ...")
  const brandModelRx =
    /\b((?:Lenovo|Itel|realme|Redmi|Xiaomi|POCO|Samsung|Apple|iPhone|iPad|MacBook|OPPO|vivo|iQOO|Infinix|TECNO|ASUS|ROG|Acer|HP|Huawei|HONOR|Google|Nothing|CMF|Motorola|Sony|Anker|Baseus|Ugreen|Edifier|Garmin|DJI)\s+[A-Za-z0-9][A-Za-z0-9+\- ]{1,38})(?![A-Za-z0-9+])/i;
  for (const line of lines) {
    if (/https?:\/\//i.test(line) || /\b(?:vs|versus)\b/i.test(line)) continue;
    const m = line.match(brandModelRx);
    if (m) {
      const cand = cleanExtractedNameCandidate(m[1]);
      if (cand.length >= 4 && cand.length <= 55 && /\d/.test(cand)) return cand;
    }
  }

  return cleanProductName(title);
}

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 25;

function parseBatchSize(argv, remoteBatchSize = DEFAULT_BATCH_SIZE) {
  let raw = '';
  for (const arg of argv) {
    if (arg.startsWith('--count=')) raw = arg.slice('--count='.length).trim();
    else if (arg.startsWith('--limit=')) raw = arg.slice('--limit='.length).trim();
  }
  if (!raw && process.env.AUTO_PUBLISH_COUNT) {
    raw = String(process.env.AUTO_PUBLISH_COUNT).trim();
  }
  if (!raw && Number.isFinite(remoteBatchSize) && remoteBatchSize >= 1) {
    return Math.min(MAX_BATCH_SIZE, Math.max(1, Math.round(remoteBatchSize)));
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_BATCH_SIZE;
  return Math.min(MAX_BATCH_SIZE, Math.max(1, n));
}

function ensureUniqueSlug(baseName, videoId, existingSlugs) {
  let slug = sanitizeSlug(baseName);
  if (!slug || slug.length < 2) slug = sanitizeSlug(`gadget-${videoId.toLowerCase()}`);
  if (!existingSlugs.has(slug)) return slug;
  const withShortId = sanitizeSlug(`${slug}-${videoId.slice(0, 4).toLowerCase()}`);
  if (!existingSlugs.has(withShortId)) return withShortId;
  return sanitizeSlug(`${slug}-${videoId.toLowerCase()}`);
}

function sanitizeUniqueProductName(rawName, videoId, publishedAt, existingProductNames) {
  const base = String(rawName ?? '')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '')
    .replace(/"/g, '')
    .replace(/^[+\-–—|:,./\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 65)
    .trim() || 'Gadget Pilihan';
  if (!existingProductNames.has(base.toLowerCase())) return base;
  const dateSuffix = String(publishedAt || '').slice(0, 7) || videoId.slice(0, 4);
  const candidate = `${base.slice(0, 52).trim()} (${dateSuffix})`;
  if (!existingProductNames.has(candidate.toLowerCase())) return candidate;
  return `${base.slice(0, 52).trim()} (${videoId.slice(0, 4)})`;
}

function ensureTldr(rawTldr, productName) {
  const clean = String(rawTldr ?? '').replace(/\s+/g, ' ').trim().slice(0, 380);
  if (clean.length >= 30) return clean;
  return `Ringkasan ${productName} mencakup poin utama, keunggulan, catatan minus, dan estimasi harga berdasarkan video referensi Tasya Farasya.`.slice(0, 380);
}

async function buildDeterministicArticle(video, existingSlugs, existingProductNames, defaultSubId, shopeeAffiliateId = '') {
  const ytTitle = video.title.trim();
  const mainDesc = video.mainDescription || video.description || '';
  const extractedName = extractProductNameFromDescription(ytTitle, mainDesc);
  const productName = sanitizeUniqueProductName(extractedName, video.videoId, video.publishedAt, existingProductNames);
  const brand = guessBrand(`${productName} ${ytTitle} ${mainDesc}`);
  const priceIdr = guessPriceIdr(`${ytTitle} ${mainDesc}`);
  const categories = await loadConfiguredCategories();
  const category = classifyArticleCategory(`${productName} ${ytTitle}`, priceIdr, categories);
  const slug = ensureUniqueSlug(productName, video.videoId, existingSlugs);

  const shortDesc = mainDesc
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 20 && !/https?:\/\//i.test(l) && !/^#/.test(l) && !/^\d{1,2}:\d{2}/.test(l) && !/reupload/i.test(l))
    .slice(0, 2)
    .join(' ')
    .slice(0, 260);

  const subId = `${defaultSubId}_${category.replace(/-/g, '')}_${slug.replace(/-/g, '').slice(0, 12)}`;
  const shopeeRes = await resolveArticleShopeeUrl({
    mainDescription: mainDesc,
    descriptionLinks: video.descriptionLinks || [],
    productName,
    videoTitle: ytTitle,
    category,
    shopeeAffiliateId,
    subId,
    defaultSubId,
    slug,
  });

  const catLabel = categories.find((c) => c.slug === category)?.name || category;

  return {
    slug,
    title: `${productName}: Ringkasan Review, Harga & Plus-Minus`,
    product_name: productName,
    brand,
    category,
    price_idr: String(priceIdr),
    price_label: formatPriceLabel(priceIdr),
    score: '8.4',
    verdict_badge: 'Review Terbaru',
    seller_tier: 'Shopee Mall',
    read_time: '2 mnt baca',
    video_date: video.publishedAt || parseRelativeDateWib(''),
    youtube_url: `https://www.youtube.com/watch?v=${video.videoId}`,
    youtube_title: ytTitle,
    image: `${slug}.webp`,
    image_alt: `Thumbnail video YouTube Tasya Farasya: ${productName}`,
    affiliate_url: shopeeRes.affiliateUrl,
    affiliate_url_source: shopeeRes.source,
    affiliate_links_json: shopeeRes.affiliateLinks?.length > 1 ? JSON.stringify(shopeeRes.affiliateLinks) : '',
    sub_id: subId,
    tldr: ensureTldr(shortDesc, productName),
    highlights: [
      `Pembahasan utama mengacu pada video publik Tasya Farasya berjudul "${ytTitle}"`,
      `Masuk segmen ${catLabel} dengan estimasi harga ${formatPriceLabel(priceIdr)}`,
      'Perhatikan promo voucher toko resmi untuk mendapatkan harga terbaik',
      'Bandingkan varian memori dan garansi resmi sebelum checkout',
      'Cek ulasan pembeli terbaru di tautan resmi Shopee',
    ].join('|'),
    pros: [
      `Menarik di kelas ${catLabel}`,
      'Banyak dibahas dalam video ulasan Tasya Farasya',
      'Opsi produk resmi tersedia di Shopee Mall / Star+',
    ].join('|'),
    cons: [
      'Harga dan stok dapat berubah cepat mengikuti promo',
      'Bandingkan varian dan garansi resmi sebelum membeli',
    ].join('|'),
    buy_if: `Kamu sedang mencari ${productName} atau pembanding sekelas ${catLabel}`,
    skip_if: 'Kamu sudah memakai unit serupa atau menunggu penyesuaian harga promo',
    specs_json: JSON.stringify({
      Brand: brand,
      Kategori: catLabel,
      Estimasi: formatPriceLabel(priceIdr),
      Sumber: 'Ringkasan Video Tasya Farasya',
    }),
    featured: 'false',
    status: 'publish',
  };
}

export const DEFAULT_GEMINI_CASCADE = [
  { model: 'gemini-3.5-flash-lite', supportsVideo: true, label: 'Gemini 3.5 Flash-Lite' },
  { model: 'gemini-3.1-flash-lite', supportsVideo: true, label: 'Gemini 3.1 Flash-Lite' },
  { model: 'gemini-helium', supportsVideo: true, label: 'Gemini Helium' },
  { model: 'gemini-4-hydrogen', supportsVideo: true, label: 'Gemini 4 Hydrogen' },
  { model: 'gemini-3.8-flash', supportsVideo: true, label: 'Gemini 3.8 Flash' },
  { model: 'gemma-4-31b-it', supportsVideo: false, label: 'Gemma 4 31B' },
  { model: 'gemma-4-26b-a4b-it', supportsVideo: false, label: 'Gemma 4 26B' },
];

export function getGeminiCascade(envValue = process.env.GEMINI_MODELS) {
  const raw = String(envValue || '').trim();
  if (!raw) return DEFAULT_GEMINI_CASCADE;
  const parsed = raw
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
    .map((model) => ({
      model,
      supportsVideo: !/^gemma-/i.test(model),
      label: model,
    }));
  return parsed.length > 0 ? parsed : DEFAULT_GEMINI_CASCADE;
}

export function isQuotaOrRateLimitError(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  if (status === 429) return true;
  const msg = String(err?.message || err || '');
  return /\b429\b|rate.?limit|quota|RESOURCE_EXHAUSTED|too many requests/i.test(msg);
}

export function isDailyQuotaError(err) {
  if (!isQuotaOrRateLimitError(err)) return false;
  const msg = String(err?.message || err || '');
  return /per day|daily|\brpd\b|retry in \d+\s*h/i.test(msg);
}

export function isModelUnavailableError(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  if (status === 403 || status === 404) return true;
  const msg = String(err?.message || err || '');
  return /model.*not found|not supported for|deprecated|permission denied|\b404\b/i.test(msg);
}

export function parseJsonFromModelOutput(rawText) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Output JSON kosong');

  const unfenced = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    // Extract first balanced {...} JSON object if model added extra commentary
    const start = unfenced.indexOf('{');
    if (start < 0) throw new Error('Tidak ditemukan objek JSON pada output model');
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < unfenced.length; i += 1) {
      const ch = unfenced[i];
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          return JSON.parse(unfenced.slice(start, i + 1));
        }
      }
    }
    throw new Error('Objek JSON tidak seimbang pada output model');
  }
}

function cleanAiText(value) {
  return String(value || '')
    .replace(/\s*[-–—]\s*hapus klausa[^)]*(?=\)|$)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAiPrompt(video, mainDesc, categories = []) {
  const commentLines = Array.isArray(video.topComments) && video.topComments.length
    ? `\nKomentar penonton teratas (bantu identifikasi produk jika deskripsi kosong):\n- ${video.topComments.slice(0, 12).join('\n- ')}`
    : '';
  const catRule = Array.isArray(categories) && categories.length
    ? `- category: WAJIB pilih tepat satu slug paling sesuai dengan jenis produk: ${categories.map((c) => `"${c.slug}" (${c.name})`).join(', ')}.`
    : '';

  return [
    'Tulis ringkasan artikel ringkasan artikel review produk kecantikan (makeup, skincare, parfum, haircare) berbahasa Indonesia yang padat, objektif, orisinal, dan ramah pembaca HP berdasarkan video publik YouTube Tasya Farasya berikut.',
    'Aturan ketat:',
    '- WAJIB ekstrak nama merek dan seri produk spesifik dari transkrip/subtitle video, deskripsi/chapter, dan komentar penonton.',
    '- DILARANG memakai nama atau merek generik/placeholder seperti "Tidak Disebutkan", "Edisi Kolaborasi", "Kustom / Butik", "Tablet Audio Unggulan", atau "HP Budget ...".',
    catRule,
    '- JANGAN pernah menyalin link afiliasi siapa pun, JANGAN menyebut tahun secara kaku (evergreen), JANGAN menyebut "video reupload", dan JANGAN mengarang fakta spesifik yang tidak masuk akal.',
    '- JANGAN menyertakan "Kode Pelacakan", "sub_id", atau kode pelacakan afiliasi apa pun di dalam teks artikel maupun objek specs.',
    'Aturan SEO & AI Search:',
    '- product_name: nama produk bersih yang mudah dicari di Google, TANPA emoji, TANPA tanda baca aneh, dan TANPA huruf kapital berlebihan (ALL CAPS clickbait).',
    '- title: 50-65 karakter, natural dan informatif, memuat nama produk serta nilai jual utama (tanpa clickbait berlebihan).',
    '- tldr: 120-160 karakter, jawaban langsung (direct answer) apakah gadget ini worth it, estimasi harga, dan siapa target pembeli yang cocok.',
    `Judul video: ${video.title}`,
    `Tanggal: ${video.publishedAt}`,
    `Deskripsi & chapter video:\n${mainDesc || '(deskripsi kosong)'}${commentLines}`,
    'Format: highlights (5 poin), pros (3 poin), cons (2-3 poin), score (7.0-9.5), price_idr (estimasi realistis Rupiah bulat), verdict_badge (maks 3 kata tanpa tahun), products (opsional: jika video membahas/membandingkan lebih dari 1 produk spesifik yang dibeli terpisah seperti battle, haul, daftar rekomendasi, atau seri produk berbeda, isi array berisi nama bersih tiap produk maks. 12; jika hanya 1 produk, isi [product_name]).',
  ].filter(Boolean).join('\n');
}

async function finalizeAiArticleData({
  data,
  video,
  mainDesc,
  youtubeUrl,
  existingSlugs,
  existingProductNames,
  defaultSubId,
  shopeeAffiliateId,
  aiModel,
  aiMode,
  categories,
}) {
  const cats = Array.isArray(categories) && categories.length ? categories : await loadConfiguredCategories();
  const allowedSlugs = cats.map((c) => c.slug);
  const extractedFallback = extractProductNameFromDescription(video.title, mainDesc);
  const rawProdName =
    data.product_name && !/tidak disebutkan|edisi kolaborasi|kustom\s*\/\s*butik|unggulan/i.test(data.product_name)
      ? cleanAiText(data.product_name)
      : extractedFallback;
  const productName = sanitizeUniqueProductName(rawProdName, video.videoId, video.publishedAt, existingProductNames);
  const slug = ensureUniqueSlug(productName, video.videoId, existingSlugs);
  const priceIdr = Math.max(50000, Math.min(200000000, Math.round(Number(data.price_idr) || guessPriceIdr(`${video.title} ${mainDesc}`))));
  const category = allowedSlugs.includes(data.category)
    ? data.category
    : classifyArticleCategory(`${productName} ${video.title}`, priceIdr, cats);
  const score = Math.min(9.8, Math.max(6.0, Number(data.score) || 8.4)).toFixed(1);
  const subId = `${defaultSubId}_${category.replace(/-/g, '')}_${slug.replace(/-/g, '').slice(0, 12)}`;
  const shopeeRes = await resolveArticleShopeeLinks({
    mainDescription: mainDesc,
    descriptionLinks: video.descriptionLinks || [],
    productName,
    videoTitle: video.title,
    category,
    shopeeAffiliateId,
    subId,
    defaultSubId,
    slug,
    detectedProducts: Array.isArray(data.products) ? data.products : [],
  });

  const cleanBrandRaw = cleanAiText(data.brand);
  const brand =
    cleanBrandRaw && !/tidak disebutkan|edisi kolaborasi|kustom\s*\/\s*butik/i.test(cleanBrandRaw)
      ? cleanBrandRaw.slice(0, 40)
      : guessBrand(`${productName} ${video.title}`);

  const cleanSpecs = {};
  if (data.specs && typeof data.specs === 'object' && !Array.isArray(data.specs)) {
    for (const [k, v] of Object.entries(data.specs)) {
      const ck = cleanAiText(k);
      const cv = cleanAiText(v);
      if (ck && cv && !/kode\s*pelacakan|sub[_\s-]*id|tracking/i.test(ck)) cleanSpecs[ck] = cv;
    }
  }
  if (Object.keys(cleanSpecs).length === 0) {
    cleanSpecs.Brand = brand;
  }

  return {
    slug,
    title: cleanAiText(data.title || `${productName}: Ringkasan Review & Harga`).slice(0, 140),
    product_name: productName,
    brand,
    category,
    price_idr: String(priceIdr),
    price_label: formatPriceLabel(priceIdr),
    score,
    verdict_badge: cleanAiText(data.verdict_badge || 'Review Terbaru').replace(/\b20\d{2}\b/g, '').trim().slice(0, 30),
    seller_tier: 'Shopee Mall',
    read_time: '2 mnt baca',
    video_date: video.publishedAt || parseRelativeDateWib(''),
    youtube_url: youtubeUrl,
    youtube_title: video.title.trim(),
    image: `${slug}.webp`,
    image_alt: `Thumbnail video YouTube Tasya Farasya: ${productName}`,
    affiliate_url: shopeeRes.affiliateUrl,
    affiliate_url_source: shopeeRes.source,
    affiliate_links_json: shopeeRes.affiliateLinks?.length > 1 ? JSON.stringify(shopeeRes.affiliateLinks) : '',
    ai_model: aiModel,
    ai_mode: aiMode,
    sub_id: subId,
    tldr: ensureTldr(cleanAiText(data.tldr), productName),
    highlights: (Array.isArray(data.highlights) ? data.highlights : []).slice(0, 5).map((x) => cleanAiText(x).replace(/\|/g, '/')).filter(Boolean).join('|'),
    pros: (Array.isArray(data.pros) ? data.pros : []).slice(0, 4).map((x) => cleanAiText(x).replace(/\|/g, '/')).filter(Boolean).join('|'),
    cons: (Array.isArray(data.cons) ? data.cons : []).slice(0, 4).map((x) => cleanAiText(x).replace(/\|/g, '/')).filter(Boolean).join('|'),
    buy_if: cleanAiText(data.buy_if).slice(0, 220),
    skip_if: cleanAiText(data.skip_if).slice(0, 220),
    specs_json: JSON.stringify(cleanSpecs),
    featured: 'false',
    status: 'publish',
  };
}

async function generateArticleWithGemini(
  video,
  existingSlugs,
  existingProductNames,
  defaultSubId,
  shopeeAffiliateId = '',
  exhaustedModels = new Set()
) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const categories = await loadConfiguredCategories();
  const allowedSlugs = categories.map((c) => c.slug);
  const ai = new GoogleGenAI({ apiKey });
  const schema = {
    type: 'object',
    properties: {
      title: { type: 'string' },
      product_name: { type: 'string' },
      brand: { type: 'string' },
      category: { type: 'string', enum: allowedSlugs },
      price_idr: { type: 'integer' },
      score: { type: 'number' },
      verdict_badge: { type: 'string' },
      tldr: { type: 'string' },
      highlights: { type: 'array', items: { type: 'string' } },
      pros: { type: 'array', items: { type: 'string' } },
      cons: { type: 'array', items: { type: 'string' } },
      buy_if: { type: 'string' },
      skip_if: { type: 'string' },
      specs: {
        type: 'object',
        additionalProperties: { type: 'string' },
      },
      products: { type: 'array', items: { type: 'string' } },
    },
    required: [
      'title',
      'product_name',
      'brand',
      'category',
      'price_idr',
      'score',
      'verdict_badge',
      'tldr',
      'highlights',
      'pros',
      'cons',
      'buy_if',
      'skip_if',
      'specs',
    ],
  };

  const mainDesc = String(video.mainDescription || video.description || '').slice(0, 3500);
  const prompt = buildAiPrompt(video, mainDesc, categories);
  const youtubeUrl = `https://www.youtube.com/watch?v=${video.videoId}`;
  const responseFormat = {
    type: 'text',
    mime_type: 'application/json',
    schema,
  };

  const jsonFallbackPrompt = `${prompt}\n\nKembalikan HANYA objek JSON valid tanpa teks tambahan atau markdown fence, dengan kunci: title, product_name, brand, category (${allowedSlugs.join('|')}), price_idr (integer), score (number), verdict_badge, tldr, highlights (array 5 string), pros (array 3 string), cons (array 2-3 string), buy_if, skip_if, specs (object key-value string), products (opsional array string).`;

  let parsedData = null;
  let usedModel = '';
  let usedMode = '';
  let lastErr = null;
  let sawQuotaError = false;
  const cascade = getGeminiCascade();

  outer: for (const entry of cascade) {
    if (exhaustedModels.has(entry.model)) continue;

    const attempts = entry.supportsVideo
      ? [
          {
            mode: 'video_transcript',
            input: [
              {
                type: 'video',
                uri: youtubeUrl,
                processing: { type: 'static', content_layers: ['transcript'] },
              },
              { type: 'text', text: prompt },
            ],
          },
          {
            mode: 'video_low_180s',
            input: [
              {
                type: 'video',
                uri: youtubeUrl,
                resolution: 'low',
                processing: { type: 'static', start_offset: '0s', end_offset: '180s', fps: 0.2 },
              },
              { type: 'text', text: prompt },
            ],
          },
          {
            mode: 'text_only',
            input: prompt,
          },
        ]
      : [
          {
            mode: 'text_only',
            input: prompt,
          },
        ];

    for (const att of attempts) {
      try {
        const res = await ai.interactions.create({
          model: entry.model,
          input: att.input,
          response_format: responseFormat,
        });
        if (res?.output_text) {
          parsedData = parseJsonFromModelOutput(res.output_text);
          usedModel = entry.model;
          usedMode = att.mode;
          break outer;
        }
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err || '');

        if (isQuotaOrRateLimitError(err)) {
          sawQuotaError = true;
          if (isDailyQuotaError(err)) exhaustedModels.add(entry.model);
          console.warn(`[auto] Model ${entry.model} kena limit 429 (${msg}), langsung pindah ke model berikutnya...`);
          break;
        }

        if (isModelUnavailableError(err)) {
          exhaustedModels.add(entry.model);
          console.warn(`[auto] Model ${entry.model} tidak tersedia (${msg}), pindah ke model berikutnya...`);
          break;
        }

        if (!entry.supportsVideo && /response_format|schema|json/i.test(msg)) {
          try {
            const retryRes = await ai.interactions.create({
              model: entry.model,
              input: jsonFallbackPrompt,
            });
            if (retryRes?.output_text) {
              parsedData = parseJsonFromModelOutput(retryRes.output_text);
              usedModel = entry.model;
              usedMode = `${att.mode}_plain_json`;
              break outer;
            }
          } catch (retryErr) {
            lastErr = retryErr;
            if (isQuotaOrRateLimitError(retryErr)) {
              sawQuotaError = true;
              if (isDailyQuotaError(retryErr)) exhaustedModels.add(entry.model);
              console.warn(`[auto] Model ${entry.model} kena limit 429 (${retryErr.message}), langsung pindah ke model berikutnya...`);
              break;
            }
          }
        }

        console.warn(`[auto] Gemini ${entry.model} mode ${att.mode} gagal (${msg}), mencoba fallback...`);
      }
    }
  }

  if (!parsedData) {
    const outErr = lastErr || new Error('Semua model Gemini tidak mengembalikan output JSON valid');
    outErr.aiQuotaExhausted = sawQuotaError;
    outErr.allModelsExhausted = true;
    throw outErr;
  }

  console.log(`[auto] Gemini berhasil via model=${usedModel} mode=${usedMode}.`);
  return finalizeAiArticleData({
    data: parsedData,
    video,
    mainDesc,
    youtubeUrl,
    existingSlugs,
    existingProductNames,
    defaultSubId,
    shopeeAffiliateId,
    aiModel: usedModel,
    aiMode: usedMode,
    categories,
  });
}

async function generateArticleWithExternalLlm(
  video,
  existingSlugs,
  existingProductNames,
  defaultSubId,
  shopeeAffiliateId = '',
  exhaustedModels = new Set()
) {
  const providers = [];
  if (process.env.GROQ_API_KEY) {
    providers.push({
      provider: 'groq',
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: process.env.GROQ_API_KEY,
      models: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
      headers: {},
    });
  }
  if (process.env.OPENROUTER_API_KEY) {
    providers.push({
      provider: 'openrouter',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: process.env.OPENROUTER_API_KEY,
      models: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
      headers: {
        'HTTP-Referer': 'https://tasyafarasya.web.app',
        'X-Title': 'Tasya Farasya Auto-Publisher',
      },
    });
  }
  if (providers.length === 0) return null;

  const categories = await loadConfiguredCategories();
  const allowedSlugs = categories.map((c) => c.slug);
  const mainDesc = String(video.mainDescription || video.description || '').slice(0, 3500);
  const youtubeUrl = `https://www.youtube.com/watch?v=${video.videoId}`;
  const prompt = `${buildAiPrompt(video, mainDesc, categories)}\n\nKembalikan HANYA objek JSON valid tanpa markdown dengan kunci wajib: title, product_name, brand, category (${allowedSlugs.join('|')}), price_idr (integer), score (number), verdict_badge, tldr, highlights (array 5 string), pros (array 3 string), cons (array 2-3 string), buy_if, skip_if, specs (object key-value string), products (opsional array string).`;

  let lastErr = null;
  let sawQuotaError = false;

  for (const cfg of providers) {
    for (const model of cfg.models) {
      const key = `${cfg.provider}:${model}`;
      if (exhaustedModels.has(key)) continue;

      try {
        const res = await fetch(cfg.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
            ...cfg.headers,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: 'Kamu adalah editor teknologi Indonesia yang hanya membalas JSON valid.' },
              { role: 'user', content: prompt },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.4,
          }),
        });
        const bodyText = await res.text();
        if (!res.ok) {
          const err = new Error(`HTTP ${res.status}: ${bodyText.slice(0, 260)}`);
          err.status = res.status;
          throw err;
        }
        const json = JSON.parse(bodyText);
        const content = json?.choices?.[0]?.message?.content || '';
        const parsedData = parseJsonFromModelOutput(content);
        console.log(`[auto] External LLM berhasil via ${cfg.provider}/${model} mode=text_only.`);
        return finalizeAiArticleData({
          data: parsedData,
          video,
          mainDesc,
          youtubeUrl,
          existingSlugs,
          existingProductNames,
          defaultSubId,
          shopeeAffiliateId,
          aiModel: `${cfg.provider}/${model}`,
          aiMode: 'text_only',
          categories,
        });
      } catch (err) {
        lastErr = err;
        if (isQuotaOrRateLimitError(err)) {
          sawQuotaError = true;
          if (isDailyQuotaError(err)) exhaustedModels.add(key);
          console.warn(`[auto] External ${key} kena limit 429 (${err.message}), pindah ke model berikutnya...`);
        } else if (isModelUnavailableError(err)) {
          exhaustedModels.add(key);
          console.warn(`[auto] External ${key} tidak tersedia (${err.message}), pindah ke model berikutnya...`);
        } else {
          console.warn(`[auto] External ${key} gagal (${err.message}), mencoba model berikutnya...`);
        }
      }
    }
  }

  const outErr = lastErr || new Error('Semua external LLM gagal menghasilkan JSON valid');
  outErr.aiQuotaExhausted = sawQuotaError;
  outErr.allModelsExhausted = true;
  throw outErr;
}

function mergeVideos(existing, incoming, prepend = false) {
  const byId = new Map(existing.map((v) => [v.videoId, v]));
  const added = [];
  for (const v of incoming) {
    if (!v?.videoId) continue;
    const prev = byId.get(v.videoId);
    if (prev) {
      if (!prev.description && v.description) prev.description = v.description;
      if (v.publishedExact && v.publishedAt) {
        prev.publishedAt = v.publishedAt;
        prev.publishedExact = true;
        prev.publishedText = '';
      } else if (!prev.publishedExact) {
        if (v.publishedText) {
          prev.publishedText = v.publishedText;
          prev.publishedAt = parseRelativeDateWib(v.publishedText);
        } else if (v.publishedAt && !prev.publishedAt) {
          prev.publishedAt = v.publishedAt;
        }
      }
      if (!prev.durationSec && v.durationSec) prev.durationSec = v.durationSec;
    } else {
      byId.set(v.videoId, v);
      added.push(v);
    }
  }
  return prepend ? [...added, ...existing] : [...existing, ...added];
}

function sortRowsByVideoDateDesc(rows) {
  return [...rows].sort((a, b) => String(b.video_date || '').localeCompare(String(a.video_date || '')));
}

async function runSyncDates(csvRows, queue) {
  const rssMap = new Map();
  try {
    const rssVideos = await fetchRssVideos();
    queue.videos = mergeVideos(queue.videos || [], rssVideos, true);
    for (const v of rssVideos) {
      if (v.publishedExact && v.publishedAt) rssMap.set(v.videoId, v);
    }
    console.log(`[sync-dates] RSS feed diperiksa: ${rssVideos.length} video terbaru.`);
  } catch (err) {
    console.warn(`[sync-dates] Gagal fetch RSS: ${err.message}`);
  }

  let cachedApiKey = '';
  const getApiKey = async () => {
    if (!cachedApiKey) cachedApiKey = await fetchInnertubeApiKey();
    return cachedApiKey;
  };

  const queueById = new Map((queue.videos || []).map((v) => [v.videoId, v]));
  let checked = 0;
  let updated = 0;
  let unchanged = 0;
  let failed = 0;

  for (const row of csvRows) {
    const vid = extractYouTubeId(row.youtube_url);
    if (!vid) {
      console.warn(`[sync-dates] SKIP ${row.slug}: tidak ada URL YouTube valid.`);
      continue;
    }
    checked += 1;
    const oldDate = String(row.video_date || '').trim();

    let exactDate = '';
    let source = '';
    let desc = '';

    const rssHit = rssMap.get(vid);
    if (rssHit) {
      exactDate = rssHit.publishedAt;
      source = 'rss';
      desc = rssHit.description || '';
    } else {
      try {
        const apiKey = await getApiKey();
        const meta = await fetchExactVideoMeta(vid, apiKey);
        if (meta.publishedExact && meta.publishedAt) {
          exactDate = meta.publishedAt;
          source = 'innertube';
          desc = meta.description || '';
        } else {
          console.warn(`[sync-dates] WARN ${row.slug} (${vid}): tanggal eksak tidak ditemukan (raw="${meta.rawDateText}")`);
          failed += 1;
        }
        await new Promise((r) => setTimeout(r, 150));
      } catch (err) {
        console.warn(`[sync-dates] ERROR ${row.slug} (${vid}): ${err.message}`);
        failed += 1;
      }
    }

    if (!exactDate) continue;

    if (oldDate !== exactDate) {
      row.video_date = exactDate;
      updated += 1;
      console.log(`[sync-dates] UPDATE ${row.slug} (${vid}, ${source}): ${oldDate || '(kosong)'} -> ${exactDate}`);
    } else {
      unchanged += 1;
      console.log(`[sync-dates] OK ${row.slug} (${vid}, ${source}): ${exactDate}`);
    }

    const qEntry = queueById.get(vid);
    if (qEntry) {
      qEntry.publishedAt = exactDate;
      qEntry.publishedExact = true;
      qEntry.publishedText = '';
      if (!qEntry.description && desc) qEntry.description = desc;
    }
  }

  const baseMs = Date.parse(queue.lastCatalogSyncAt) || Date.now();
  let queueRecomputed = 0;
  for (const v of queue.videos || []) {
    if (!v.publishedExact && v.publishedText) {
      const nextDate = parseRelativeDateWib(v.publishedText, baseMs);
      if (nextDate && nextDate !== v.publishedAt) {
        v.publishedAt = nextDate;
        queueRecomputed += 1;
      }
    }
  }

  const sortedRows = sortRowsByVideoDateDesc(csvRows);
  await fs.writeFile(CSV_PATH, serializeCsv(CSV_HEADERS, sortedRows), 'utf8');
  await fs.writeFile(QUEUE_PATH, `${JSON.stringify(queue, null, 2)}\n`, 'utf8');
  console.log(
    `[sync-dates] Selesai: checked=${checked}, updated=${updated}, unchanged=${unchanged}, failed=${failed}, queueRecomputed=${queueRecomputed}.`
  );
  if (failed > 0) {
    process.exitCode = 1;
  }
}

async function runSyncLinks(csvRows) {
  const settings = await fetchRemoteSiteSettings();
  const shopeeAffiliateId =
    settings.shopeeAffiliateId || String(process.env.SHOPEE_AFFILIATE_ID || '').trim();
  const defaultSubId = settings.defaultSubId || 'webapp_tasyafarasya';
  let cachedApiKey = '';
  const getApiKey = async () => {
    if (!cachedApiKey) cachedApiKey = await fetchInnertubeApiKey();
    return cachedApiKey;
  };

  let checked = 0;
  let directUpgraded = 0;
  let multiProductCount = 0;
  let failed = 0;

  for (const row of csvRows) {
    const vid = extractYouTubeId(row.youtube_url);
    if (!vid) {
      if (shopeeAffiliateId && row.affiliate_url) {
        row.affiliate_url = wrapShopeeAffiliateUrl(row.affiliate_url, shopeeAffiliateId, row.sub_id, {
          defaultSubId,
          category: row.category,
          slug: row.slug,
        });
      }
      continue;
    }
    checked += 1;
    const prevUrl = String(row.affiliate_url || '').trim();
    const prevWasSearch = /shopee\.co\.id(?:%2f|\/)search/i.test(prevUrl) || !prevUrl;
    try {
      const apiKey = await getApiKey();
      const meta = await fetchExactVideoMeta(vid, apiKey);
      const detectedProducts = extractMultiProductsFromText(row.youtube_title, meta.mainDescription, row.product_name);
      const res = await resolveArticleShopeeLinks({
        mainDescription: meta.mainDescription,
        descriptionLinks: meta.descriptionLinks || [],
        productName: row.product_name,
        videoTitle: row.youtube_title,
        category: row.category,
        shopeeAffiliateId,
        subId: row.sub_id,
        defaultSubId,
        slug: row.slug,
        detectedProducts,
      });

      if (res.source === 'video_shopee') {
        if (prevWasSearch || res.affiliateUrl !== prevUrl) directUpgraded += 1;
        row.affiliate_url = res.affiliateUrl;
      } else if (prevWasSearch) {
        row.affiliate_url = res.affiliateUrl;
      } else if (shopeeAffiliateId) {
        row.affiliate_url = wrapShopeeAffiliateUrl(prevUrl, shopeeAffiliateId, row.sub_id, {
          defaultSubId,
          category: row.category,
          slug: row.slug,
        });
      }

      if (res.affiliateLinks.length > 1) {
        row.affiliate_links_json = JSON.stringify(res.affiliateLinks);
        multiProductCount += 1;
        console.log(`[sync-links] MULTI ${row.slug} (${vid}): ${res.affiliateLinks.length} produk (src=${res.source})`);
      } else {
        row.affiliate_links_json = '';
        console.log(`[sync-links] OK ${row.slug} (${vid}): src=${res.source}${res.source === 'video_shopee' && prevWasSearch ? ' [UPGRADED]' : ''}`);
      }
      await new Promise((r) => setTimeout(r, 120));
    } catch (err) {
      failed += 1;
      console.warn(`[sync-links] ERROR ${row.slug} (${vid}): ${err.message}`);
      if (shopeeAffiliateId && !prevWasSearch) {
        row.affiliate_url = wrapShopeeAffiliateUrl(prevUrl, shopeeAffiliateId, row.sub_id, {
          defaultSubId,
          category: row.category,
          slug: row.slug,
        });
      }
    }
  }

  await fs.writeFile(CSV_PATH, serializeCsv(CSV_HEADERS, csvRows), 'utf8');
  console.log(
    `[sync-links] Selesai: checked=${checked}, directUpgraded=${directUpgraded}, multiProductCount=${multiProductCount}, failed=${failed}.`
  );
  if (failed > 0 && checked > 0 && failed === checked) process.exitCode = 1;
}

export function resolveTriggerMeta({ eventName = '', sourceInput = '', hasForceFlag = false } = {}) {
  const ev = String(eventName || '').trim();
  const isCron = ev === 'schedule' || (ev === 'workflow_dispatch' && String(sourceInput || '').trim().toLowerCase() === 'cron');
  return {
    isCron,
    trigger: isCron ? 'cron' : (ev || 'local'),
    forceRun: Boolean(hasForceFlag || (ev === 'workflow_dispatch' && !isCron)),
  };
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const initOnly = args.has('--init-queue');
  const syncDatesOnly = args.has('--sync-dates');
  const syncLinksOnly = args.has('--sync-links');
  const dryRun = args.has('--dry-run');
  const { trigger: runTrigger, forceRun } = resolveTriggerMeta({
    eventName: process.env.GITHUB_EVENT_NAME,
    sourceInput: process.env.AUTO_PUBLISH_SOURCE,
    hasForceFlag: args.has('--force'),
  });

  const csvRaw = await fs.readFile(CSV_PATH, 'utf8');
  const csvRows = parseCsv(csvRaw);
  const queue = await loadQueue();

  if (syncDatesOnly) {
    await runSyncDates(csvRows, queue);
    return;
  }
  if (syncLinksOnly) {
    await runSyncLinks(csvRows);
    return;
  }

  const settings = await fetchRemoteSiteSettings();
  if (!initOnly && !dryRun && !settings.autoPublishEnabled) {
    if (!forceRun) {
      console.log('[auto] Auto-poster sedang dijeda (autoPublishEnabled=false). Keluar.');
      return;
    }
    console.log('[auto] Eksekusi manual — tetap berjalan meski jadwal otomatis sedang dijeda.');
  }
  const batchSize = parseBatchSize(rawArgs, settings.autoBatchSize);

  const existingSlugs = new Set(csvRows.map((r) => sanitizeSlug(r.slug)));
  const existingProductNames = new Set(
    csvRows.map((r) => String(r.product_name || '').trim().toLowerCase()).filter(Boolean)
  );
  const existingVideoIds = new Set(
    csvRows.map((r) => extractYouTubeId(r.youtube_url)).filter(Boolean)
  );
  const remoteVideoIds = await fetchPublishedFirestoreVideoIds();
  const processedSet = new Set([...(queue.processedIds || []), ...existingVideoIds, ...remoteVideoIds]);
  const skippedMap = new Map((queue.skipped || []).map((s) => [s.videoId, s]));

  // 1. Always check RSS feed first for brand-new uploads
  let rssOk = false;
  try {
    const rssVideos = await fetchRssVideos();
    queue.videos = mergeVideos(queue.videos || [], rssVideos, true);
    rssOk = true;
    console.log(`[auto] RSS feed diperiksa: ${rssVideos.length} video terbaru.`);
  } catch (err) {
    console.warn(`[auto] Gagal fetch RSS: ${err.message}`);
  }

  let cachedApiKey = '';
  const getApiKey = async () => {
    if (!cachedApiKey) cachedApiKey = await fetchInnertubeApiKey();
    return cachedApiKey;
  };

  // 2. Full catalog backfill when initializing, empty, or stale (> 24h while incomplete)
  const lastSyncMs = queue.lastCatalogSyncAt ? Date.parse(queue.lastCatalogSyncAt) : 0;
  const needCatalog =
    initOnly ||
    !queue.videos?.length ||
    (!queue.backfillComplete && Date.now() - lastSyncMs > 24 * 3600 * 1000);

  if (needCatalog) {
    try {
      const cat = await fetchAllChannelVideos(65);
      if (cat.apiKey) cachedApiKey = cat.apiKey;
      queue.videos = mergeVideos(queue.videos || [], cat.videos, false);
      queue.backfillComplete = cat.backfillComplete;
      queue.lastCatalogSyncAt = new Date().toISOString();
      console.log(
        `[auto] Katalog channel diindeks: ${cat.videos.length} video (${cat.pagesFetched} halaman, backfillComplete=${cat.backfillComplete}).`
      );
    } catch (err) {
      console.warn(`[auto] Gagal indeks penuh channel: ${err.message}`);
    }
  } else if (!rssOk) {
    // Fallback to latest channel videos page when YouTube RSS returns 503
    try {
      const latest = await fetchAllChannelVideos(1);
      if (latest.apiKey) cachedApiKey = latest.apiKey;
      queue.videos = mergeVideos(queue.videos || [], latest.videos, false);
      console.log(`[auto] Fallback halaman channel: ${latest.videos.length} video terbaru diperiksa.`);
    } catch (err) {
      console.warn(`[auto] Gagal fallback halaman channel: ${err.message}`);
    }
  }

  queue.processedIds = Array.from(processedSet);

  if (initOnly) {
    queue.lastRunAt = new Date().toISOString();
    queue.lastResult = `queue_initialized:${queue.videos.length}`;
    await fs.writeFile(QUEUE_PATH, `${JSON.stringify(queue, null, 2)}\n`, 'utf8');
    console.log(
      `[auto] Antrean disimpan: total=${queue.videos.length}, sudah_diposting=${queue.processedIds.length}.`
    );
    return;
  }

  const shopeeAffiliateId =
    settings.shopeeAffiliateId || String(process.env.SHOPEE_AFFILIATE_ID || '').trim();
  console.log(
    `[auto] Target batch: hingga ${batchSize} artikel · Shopee Affiliate auto-wrap: ${/^[0-9]{4,24}$/.test(shopeeAffiliateId) ? 'aktif' : 'belum diatur'}.`
  );

  // 3. Process up to batchSize eligible videos
  const publishedArticles = [];
  const runSkipped = [];
  let newlySkipped = 0;
  let geminiCalls = 0;
  const exhaustedModels = new Set();
  let deferredByAiLimit = false;
  const allowFallback = process.argv.includes('--allow-fallback');
  const hasAnyAiKey = Boolean(
    process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY
  );

  for (const video of queue.videos || []) {
    if (publishedArticles.length >= batchSize) break;
    if (processedSet.has(video.videoId) || skippedMap.has(video.videoId)) continue;

    const verdict = classifyVideoEligibility(video, { skipNonReview: settings.autoSkipNonReview });
    if (!verdict.eligible) {
      skippedMap.set(video.videoId, {
        videoId: video.videoId,
        title: video.title,
        reason: verdict.reason,
        at: new Date().toISOString(),
      });
      if (runSkipped.length < 15) runSkipped.push({ videoId: video.videoId, title: video.title, reason: verdict.reason });
      newlySkipped += 1;
      console.log(`[auto] SKIP ${video.videoId} (${verdict.reason}): ${video.title}`);
      continue;
    }

    const videoForGen = { ...video };
    if (!video.publishedExact || !Array.isArray(videoForGen.descriptionLinks)) {
      try {
        const apiKey = await getApiKey();
        const meta = await fetchExactVideoMeta(video.videoId, apiKey);
        if (meta.publishedAt) {
          video.publishedAt = meta.publishedAt;
          video.publishedExact = meta.publishedExact;
          video.publishedText = '';
          videoForGen.publishedAt = meta.publishedAt;
          videoForGen.publishedExact = meta.publishedExact;
          videoForGen.publishedText = '';
          console.log(`[auto] Tanggal YouTube disamakan: ${video.videoId} -> ${video.publishedAt} (exact=${video.publishedExact})`);
        }
        if (meta.description && (!video.description || meta.description.length > video.description.length)) {
          video.description = meta.description;
        }
        videoForGen.description = meta.description || video.description || '';
        videoForGen.mainDescription = meta.mainDescription || meta.description || video.description || '';
        videoForGen.descriptionLinks = Array.isArray(meta.descriptionLinks) ? meta.descriptionLinks : [];
        if (videoForGen.mainDescription.length < 120 && meta.commentsToken) {
          const topComments = await fetchTopVideoComments(meta.commentsToken, apiKey, 12);
          if (topComments.length > 0) {
            videoForGen.topComments = topComments;
            console.log(`[auto] Komentar penonton dimuat (${topComments.length}) untuk ${video.videoId} (deskripsi singkat).`);
          }
        }
      } catch (err) {
        console.warn(`[auto] Gagal ambil metadata eksak ${video.videoId} (${err.message}), memakai metadata yang ada.`);
      }
    }

    console.log(
      `[auto] [${publishedArticles.length + 1}/${batchSize}] TERPILIH: ${video.videoId} — "${video.title}" (${video.publishedAt})`
    );

    let article = null;
    let lastAiErr = null;
    if (process.env.GEMINI_API_KEY) {
      if (geminiCalls > 0) await new Promise((r) => setTimeout(r, 400));
      geminiCalls += 1;
      try {
        article = await generateArticleWithGemini(
          videoForGen,
          existingSlugs,
          existingProductNames,
          settings.defaultSubId,
          shopeeAffiliateId,
          exhaustedModels
        );
      } catch (err) {
        lastAiErr = err;
        console.warn(`[auto] Semua model Gemini gagal (${err.message}).`);
      }
    }
    if (!article && (process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY)) {
      try {
        article = await generateArticleWithExternalLlm(
          videoForGen,
          existingSlugs,
          existingProductNames,
          settings.defaultSubId,
          shopeeAffiliateId,
          exhaustedModels
        );
      } catch (err) {
        lastAiErr = err;
        console.warn(`[auto] External LLM gagal (${err.message}).`);
      }
    }
    if (article) {
      console.log(
        `[auto] Artikel diringkas dengan ${article.ai_model || 'gemini'} (mode=${article.ai_mode || 'unknown'}), sumber link: ${article.affiliate_url_source || 'shopee_search'}.`
      );
    } else if (hasAnyAiKey && !allowFallback) {
      if (lastAiErr?.aiQuotaExhausted) {
        console.warn(
          `[auto] Semua model AI mencapai batas kuota (429). Menghentikan batch sementara (${publishedArticles.length} artikel berhasil) agar video tersisa diproses otomatis di jadwal berikutnya.`
        );
        deferredByAiLimit = true;
        break;
      }
      console.warn(`[auto] Melewati sementara ${video.videoId} agar dicoba lagi di jadwal berikutnya (anti-fallback generik).`);
      continue;
    } else {
      article = await buildDeterministicArticle(
        videoForGen,
        existingSlugs,
        existingProductNames,
        settings.defaultSubId,
        shopeeAffiliateId
      );
      article.ai_model = 'deterministic';
      article.ai_mode = 'fallback';
      console.log(`[auto] Artikel dibuat dengan generator fallback deterministik, sumber link: ${article.affiliate_url_source || 'shopee_search'}.`);
    }

    const check = validateProductCompliance({
      ...article,
      productName: article.product_name,
      sellerTier: article.seller_tier,
      affiliateUrl: article.affiliate_url,
    });
    if (!check.valid) {
      console.warn(`[auto] Artikel gagal kepatuhan Shopee (${check.reasons.join('; ')}) -> tandai skip.`);
      const compReason = `compliance:${check.reasons.join(',')}`;
      skippedMap.set(video.videoId, {
        videoId: video.videoId,
        title: video.title,
        reason: compReason,
        at: new Date().toISOString(),
      });
      if (runSkipped.length < 15) runSkipped.push({ videoId: video.videoId, title: video.title, reason: compReason });
      newlySkipped += 1;
      continue;
    }

    if (!dryRun) {
      try {
        const thumb = await downloadThumbnailWebp(video.videoId, article.slug);
        article.image = thumb.filename;
        console.log(`[auto] Thumbnail tersimpan: ${thumb.filename} (${(thumb.bytes / 1024).toFixed(1)} KB)`);
      } catch (err) {
        console.warn(`[auto] Gagal thumbnail ${video.videoId} (${err.message}) -> tandai skip.`);
        const thumbReason = `thumbnail_failed:${err.message}`;
        skippedMap.set(video.videoId, {
          videoId: video.videoId,
          title: video.title,
          reason: thumbReason,
          at: new Date().toISOString(),
        });
        if (runSkipped.length < 15) runSkipped.push({ videoId: video.videoId, title: video.title, reason: thumbReason });
        newlySkipped += 1;
        continue;
      }
    }

    existingSlugs.add(article.slug);
    existingProductNames.add(article.product_name.toLowerCase());
    processedSet.add(video.videoId);
    publishedArticles.push(article);
  }

  queue.skipped = Array.from(skippedMap.values());
  queue.processedIds = Array.from(processedSet);
  queue.lastRunAt = new Date().toISOString();

  if (dryRun) {
    console.log('[auto] DRY-RUN hasil batch:', JSON.stringify({
      batchTarget: batchSize,
      publishedCount: publishedArticles.length,
      newlySkipped,
      deferredByAiLimit,
      articles: publishedArticles.map((a) => ({
        slug: a.slug,
        product_name: a.product_name,
        video_date: a.video_date,
        category: a.category,
        price_label: a.price_label,
        affiliate_url: a.affiliate_url,
        affiliate_url_source: a.affiliate_url_source || 'shopee_search',
        ai_model: a.ai_model || 'deterministic',
        ai_mode: a.ai_mode || 'fallback',
        sub_id: a.sub_id,
        youtube_url: a.youtube_url,
      })),
    }, null, 2));
    return;
  }

  const runLogEntry = {
    at: queue.lastRunAt,
    trigger: runTrigger,
    runId: String(process.env.GITHUB_RUN_ID || ''),
    batchTarget: batchSize,
    status: publishedArticles.length > 0 ? 'published' : deferredByAiLimit ? 'deferred_rate_limit' : 'idle',
    publishedCount: publishedArticles.length,
    skippedCount: newlySkipped,
    articles: publishedArticles.map((a) => ({
      slug: a.slug,
      productName: a.product_name,
      videoId: extractYouTubeId(a.youtube_url),
      videoDate: a.video_date,
      category: a.category,
      aiModel: a.ai_model || 'gemini',
      affiliateSource: a.affiliate_url_source || 'shopee_search',
    })),
    skipped: runSkipped.slice(0, 10),
    message:
      publishedArticles.length > 0
        ? `${publishedArticles.length} artikel diposting${newlySkipped > 0 ? `, ${newlySkipped} dilewati` : ''}`
        : deferredByAiLimit
          ? 'Ditunda: batas kuota AI (429)'
          : newlySkipped > 0
            ? `0 diposting, ${newlySkipped} video dilewati`
            : 'Tidak ada video baru yang memenuhi syarat',
  };
  appendRunLog(queue, runLogEntry, 50);

  if (publishedArticles.length > 0) {
    const updatedRows = sortRowsByVideoDateDesc([...publishedArticles, ...csvRows]);
    await fs.writeFile(CSV_PATH, serializeCsv(CSV_HEADERS, updatedRows), 'utf8');
    queue.lastResult =
      publishedArticles.length === 1
        ? `published:${publishedArticles[0].slug}`
        : `published:${publishedArticles.length} (${publishedArticles[0].slug}...)`;
    await fs.writeFile(QUEUE_PATH, `${JSON.stringify(queue, null, 2)}\n`, 'utf8');
    console.log(`[auto] Selesai! ${publishedArticles.length} artikel baru ditambahkan ke data/articles.csv (skip baru: ${newlySkipped}).`);
  } else {
    queue.lastResult = deferredByAiLimit ? 'deferred:ai_rate_limit' : 'idle: menunggu video baru';
    await fs.writeFile(QUEUE_PATH, `${JSON.stringify(queue, null, 2)}\n`, 'utf8');
    console.log(
      deferredByAiLimit
        ? `[auto] Batch ditunda karena kuota AI (429) habis (baru dilewati: ${newlySkipped}).`
        : `[auto] Tidak ada video baru yang memenuhi syarat (baru dilewati: ${newlySkipped}).`
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(`[auto] ERROR: ${err.message}`);
    process.exit(1);
  });
}
