import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const ADMIN_EMAIL = 'alh4ro@gmail.com';
const MAX_EVENTS_FETCH = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_DAY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const WIB_TIME_FMT = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const WIB_HOUR_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  hourCycle: 'h23',
});
let REGION_NAMES = null;
try { REGION_NAMES = new Intl.DisplayNames(['id'], { type: 'region' }); } catch {}
const NUM_FMT = new Intl.NumberFormat('id-ID');
const LEGACY_LABEL = 'Belum tercatat (data lama)';

const DEFAULT_SITE_SETTINGS = {
  siteTitle: 'Review Produk Kecantikan Tasya Farasya',
  tagline: 'Ringkasan review produk kecantikan terbaru dari referensi video publik Tasya Farasya (@tasyafarasya25): makeup, skincare, parfum, unboxing luxury, plus-minus jujur, estimasi harga, dan link toko resmi.',
  footerText: 'Ringkasan Review Produk Kecantikan Tasya Farasya — Padat, Jujur, Informatif',
  noticeText: 'Ringkasan review produk kecantikan independen — bukan situs resmi channel YouTube Tasya Farasya.',
  disclosureText: 'Tautan tombol Shopee di situs ini menggunakan tautan afiliasi yang membantu operasional situs tanpa biaya tambahan bagi pembeli. Harga dan stok dapat berubah sewaktu-waktu sesuai toko resmi Shopee.',
  bannerEnabled: false,
  bannerText: '',
  bannerUrl: '',
  defaultSubId: 'webapp_tasyafarasya',
  shopeeAffiliateId: '',
  autoPublishEnabled: true,
  autoBatchSize: 10,
  autoSkipNonReview: true,
  hiddenSlugs: [],
};

const DEFAULT_SEO_SETTINGS = {
  metaDescription:
    'Ringkasan review produk kecantikan terbaru dari referensi video publik Tasya Farasya: makeup, skincare, parfum, unboxing luxury beauty, dan haircare lengkap dengan plus-minus jujur, estimasi harga, serta tautan resmi Shopee. Ringan dibuka dari HP.',
  titleTemplate: '{product}: Review Ringkas, Harga & Plus-Minus — {site}',
  googleSiteVerification: '',
  bingSiteVerification: '',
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

const GH_OWNER = 'alharo';
const GH_REPO = 'tasyafarasya';
const GH_WORKFLOW = 'hourly-tasyafarasya.yml';
const GH_API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};
const GH_PAT_KEY = 'gk_gh_pat_v1';

// Normalize 127.0.0.1 -> localhost for Firebase Auth authorized domains
const standaloneUrl = new URL(window.location.href);
if (standaloneUrl.hostname === '127.0.0.1') {
  standaloneUrl.hostname = 'localhost';
  window.location.replace(standaloneUrl.toString());
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

const state = {
  user: null,
  mode: 'stats', // 'stats' | 'manage'
  statsView: 'overview', // 'overview' | 'articles' | 'devices'
  artStatsFilter: '',
  artStatsCategory: 'all',
  artStatsSort: { col: 3, type: 'number', dir: 'descending' },
  rangeDays: 30,
  events: [],
  staticArticles: [],
  fsArticles: new Map(),
  siteSettings: { ...DEFAULT_SITE_SETTINGS },
  seoSettings: { ...DEFAULT_SEO_SETTINGS },
  schedulerStatus: null,
  autoLogTab: 'runs', // 'runs' | 'published' | 'skipped'
  ghRuns: [],
  autoRunsLoaded: false,
  editingSlug: null,
  editingSource: 'manual',
  articleFilter: '',
  pendingConfirm: null,
  cronPollTimer: null,
  unsubEvents: null,
  unsubArticles: null,
  unsubSite: null,
  unsubSeo: null,
};

const $ = (id) => document.getElementById(id);

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSlug(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

function extractYouTubeId(url) {
  try {
    const parsed = new URL(String(url || '').trim());
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    let cand = '';
    if (host === 'youtu.be') cand = parsed.pathname.split('/').filter(Boolean)[0] || '';
    else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') cand = parsed.searchParams.get('v') || '';
      else {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts[0] === 'shorts' || parts[0] === 'embed') cand = parts[1] || '';
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(cand) ? cand : '';
  } catch {
    return '';
  }
}

function formatPriceLabel(priceIdr) {
  const n = Number(priceIdr) || 0;
  if (!n) return 'Cek Harga';
  if (n >= 1_000_000) {
    const jt = n / 1_000_000;
    const str = Number.isInteger(jt) ? String(jt) : jt.toFixed(1).replace('.', ',').replace(/,0$/, '');
    return `~Rp ${str} jt`;
  }
  return `~Rp ${Math.round(n / 1000)} rb`;
}

function showAlert(msg) {
  const el = $('dash-alert');
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.hidden = true;
    return;
  }
  el.textContent = msg;
  el.hidden = false;
}

function toast(msg) {
  const el = $('app-toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2200);
}

function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid ?? null,
      email: u?.email ?? null,
      emailVerified: u?.emailVerified ?? null,
      isAnonymous: u?.isAnonymous ?? null,
      tenantId: u?.tenantId ?? null,
      providerInfo: (u?.providerData || []).map((p) => ({
        providerId: p.providerId,
        email: p.email,
      })),
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  showAlert(`Error (${operationType} ${path}): ${errInfo.error}`);
  return new Error(JSON.stringify(errInfo));
}

function isAuthorizedAdmin(user) {
  return Boolean(
    user &&
      typeof user.email === 'string' &&
      user.email.toLowerCase() === ADMIN_EMAIL &&
      user.emailVerified === true
  );
}

function showAuthFallback(msg) {
  const box = $('auth-fallback');
  const link = $('auth-fallback-link');
  const text = $('auth-fallback-text');
  if (!box || !link || !text) return;
  text.textContent = msg;
  link.href = standaloneUrl.toString();
  box.hidden = false;
}

function switchAuthScreen(screen) {
  const gate = $('auth-gate');
  const denied = $('denied-view');
  const dash = $('dashboard-view');
  const manage = $('manage-view');
  const hdrActions = $('dash-header-actions');
  if (gate) gate.hidden = screen !== 'auth';
  if (denied) denied.hidden = screen !== 'denied';
  if (hdrActions) hdrActions.hidden = screen !== 'app';
  if (screen !== 'app') {
    if (dash) dash.hidden = true;
    if (manage) manage.hidden = true;
  } else {
    setMode(state.mode, { resetStatsView: false, pushHash: false });
  }
}

function setStatsView(view, { pushHash = true } = {}) {
  state.statsView = view === 'articles' || view === 'devices' ? view : 'overview';
  const overview = $('stats-overview');
  const artDet = $('stats-articles-detail');
  const devDet = $('stats-devices-detail');
  if (overview) overview.hidden = state.statsView !== 'overview';
  if (artDet) artDet.hidden = state.statsView !== 'articles';
  if (devDet) devDet.hidden = state.statsView !== 'devices';
  if (pushHash) {
    const targetHash =
      state.statsView === 'articles'
        ? '#stats/artikel'
        : state.statsView === 'devices'
          ? '#stats/perangkat'
          : '#stats';
    if (location.hash !== targetHash) history.pushState(null, '', targetHash);
  }
  if (state.statsView === 'articles' || state.statsView === 'devices') {
    window.scrollTo(0, 0);
  }
  if (isAuthorizedAdmin(state.user)) renderStats();
}

function setMode(mode, { resetStatsView = true, pushHash = false } = {}) {
  state.mode = mode === 'manage' ? 'manage' : 'stats';
  const dash = $('dashboard-view');
  const manage = $('manage-view');
  if (dash) dash.hidden = state.mode !== 'stats';
  if (manage) manage.hidden = state.mode !== 'manage';
  document.querySelectorAll('[data-mode-btn]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.modeBtn === state.mode));
  });
  if (state.mode === 'stats') {
    const target = resetStatsView ? 'overview' : state.statsView;
    setStatsView(target, { pushHash });
  } else if (pushHash && location.hash !== '#manage') {
    history.pushState(null, '', '#manage');
  }
}

function applyRouteFromHash() {
  const h = (location.hash || '').toLowerCase();
  if (h === '#manage') {
    setMode('manage', { pushHash: false });
  } else if (h === '#stats/artikel') {
    state.statsView = 'articles';
    setMode('stats', { resetStatsView: false, pushHash: false });
  } else if (h === '#stats/perangkat') {
    state.statsView = 'devices';
    setMode('stats', { resetStatsView: false, pushHash: false });
  } else {
    state.statsView = 'overview';
    setMode('stats', { resetStatsView: true, pushHash: false });
  }
}

function detachListeners() {
  state.unsubEvents?.(); state.unsubEvents = null;
  state.unsubArticles?.(); state.unsubArticles = null;
  state.unsubSite?.(); state.unsubSite = null;
  state.unsubSeo?.(); state.unsubSeo = null;
  if (state.cronPollTimer) {
    clearTimeout(state.cronPollTimer);
    clearInterval(state.cronPollTimer);
    state.cronPollTimer = null;
  }
}

function wibDayOffset(daysAgo) {
  return WIB_DAY_FMT.format(new Date(Date.now() - daysAgo * DAY_MS));
}

function todayWib() {
  return WIB_DAY_FMT.format(new Date());
}

function eventWibDay(ev) {
  const ts = ev?.createdAt?.toDate ? ev.createdAt.toDate() : null;
  if (ts && !Number.isNaN(ts.getTime())) return WIB_DAY_FMT.format(ts);
  return typeof ev?.day === 'string' ? ev.day : '';
}

function filterEventsByRange(events, rangeDays) {
  if (!rangeDays || rangeDays <= 0) return events;
  const minDay = wibDayOffset(rangeDays - 1);
  return events.filter((ev) => {
    const d = eventWibDay(ev);
    return d && d >= minDay;
  });
}

const SHOPEE_STRIP_KEYS = new Set(['sp_atk', 'xptdk', 'uls_trackid', 'c', 'pid', 'affiliate_id', 'sub_id', 'mmp_pid', 'd_id', 'smtt', 'deep_and_web', 'exp_group', 'extraparams', '__mobile__']);

function cleanSubSlot(val) {
  return String(val ?? '').trim().replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 45);
}

function formatShopeeSubId(subId, { defaultSubId = 'webapp_tasyafarasya', category = '', slug = '' } = {}) {
  const raw = String(subId ?? '').trim();
  if (raw) {
    const parts = raw.split('-').map(cleanSubSlot).filter(Boolean).slice(0, 5);
    if (parts.length) return parts.join('-');
  }
  return [cleanSlotOrEmpty(defaultSubId), cleanSlotOrEmpty(category), cleanSlotOrEmpty(slug)].filter(Boolean).slice(0, 5).join('-') || 'webapp_tasyafarasya';
}
const cleanSlotOrEmpty = cleanSubSlot;

function cleanShopeeOriginUrl(candidate) {
  try {
    const u = new URL(String(candidate ?? '').trim());
    if (u.protocol !== 'https:') return '';
    const h = u.hostname.toLowerCase();
    if (h !== 'shopee.co.id' && h !== 'www.shopee.co.id' && h !== 'm.shopee.co.id') return '';
    if (/^\/universal-link\/product\//i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/^\/universal-link/i, '');
    } else if (/^\/opaanlp\/(\d+)\/(\d+)/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/^\/opaanlp\/(\d+)\/(\d+).*/i, '/product/$1/$2');
    }
    for (const k of Array.from(u.searchParams.keys())) {
      const lk = k.toLowerCase();
      if (lk.startsWith('utm_') || lk.startsWith('gads_') || lk.startsWith('af_') || SHOPEE_STRIP_KEYS.has(lk) || ((k === '/' || k === '') && !u.searchParams.get(k))) {
        u.searchParams.delete(k);
      }
    }
    if (u.search === '?/' || u.search === '?') u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

function wrapShopeeAffiliateUrl(rawUrl, affiliateId, subId = '', meta = {}) {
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
  let cleaned = '';
  let subIn = subId;
  if (host === 's.shopee.co.id' && parsed.pathname === '/an_redir') {
    cleaned = cleanShopeeOriginUrl(parsed.searchParams.get('origin_link') || '');
    if (!subIn) subIn = parsed.searchParams.get('sub_id') || '';
  } else if (host === 'shopee.co.id' || host === 'www.shopee.co.id' || host === 'm.shopee.co.id') {
    cleaned = cleanShopeeOriginUrl(parsed.toString());
  }
  if (!cleaned) return urlStr;
  const finalSub = formatShopeeSubId(subIn, meta);
  return `https://s.shopee.co.id/an_redir?origin_link=${encodeURIComponent(cleaned)}&affiliate_id=${encodeURIComponent(affId)}&sub_id=${encodeURIComponent(finalSub)}`;
}

function getLinkStatus(url) {
  if (typeof url !== 'string') return { label: 'Belum Terhubung', isPrivate: false };
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { label: 'Belum Terhubung', isPrivate: false };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 's.shopee.co.id') {
    if (parsed.pathname === '/an_redir') return { label: 'Auto Affiliate', isPrivate: true };
    return { label: 'Link Pribadi', isPrivate: true };
  }
  if (host === 'shopee.co.id' || host === 'www.shopee.co.id' || host === 'm.shopee.co.id') {
    const hasAffId = /^[0-9]{4,24}$/.test(String(state.siteSettings.shopeeAffiliateId || '').trim());
    return hasAffId
      ? { label: 'Auto Affiliate', isPrivate: true }
      : { label: 'Belum Terhubung', isPrivate: false };
  }
  return { label: 'Kustom', isPrivate: true };
}

function mergedArticlesList() {
  const hidden = new Set(state.siteSettings.hiddenSlugs || []);
  const map = new Map();
  for (const a of state.staticArticles) {
    if (!a.slug || hidden.has(a.slug)) continue;
    map.set(a.slug, { ...a, source: a.source || 'seed', status: a.status || 'publish', _origin: 'static' });
  }
  for (const [slug, a] of state.fsArticles.entries()) {
    const prev = map.get(slug) || {};
    map.set(slug, { ...prev, ...a, slug, _origin: 'firestore' });
  }
  return Array.from(map.values()).sort((a, b) =>
    String(b.videoDate || '').localeCompare(String(a.videoDate || ''))
  );
}

function renderTrendChart(events) {
  const container = $('trend-chart');
  if (!container) return;

  const days = [];
  if (state.rangeDays > 0) {
    const count = Math.min(state.rangeDays, 30);
    for (let i = count - 1; i >= 0; i -= 1) days.push(wibDayOffset(i));
  } else {
    const uniq = Array.from(new Set(events.map((e) => eventWibDay(e)).filter(Boolean))).sort();
    const tail = uniq.slice(-14);
    if (tail.length) days.push(...tail);
    else for (let i = 6; i >= 0; i -= 1) days.push(wibDayOffset(i));
  }

  const byDay = new Map(days.map((d) => [d, { views: 0, clicks: 0 }]));
  for (const ev of events) {
    const row = byDay.get(eventWibDay(ev));
    if (!row) continue;
    if (ev.type === 'page_view') row.views += 1;
    else if (ev.type === 'affiliate_click') row.clicks += 1;
  }

  const maxVal = Math.max(
    1,
    ...Array.from(byDay.values()).map((r) => Math.max(r.views, r.clicks))
  );
  const ticks =
    maxVal <= 1 ? [0, 1] : maxVal === 2 ? [0, 1, 2] : [0, Math.round(maxVal / 2), maxVal];

  const w = 560;
  const h = 185;
  const padL = 28;
  const padR = 14;
  const padT = 12;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const step = plotW / days.length;
  const barW = Math.max(3, Math.min(14, step * 0.34));
  const labelEvery = days.length > 16 ? Math.ceil(days.length / 6) : days.length > 9 ? 2 : 1;
  const minGap = Math.max(2, Math.ceil(labelEvery * 0.65));

  const gridLines = ticks
    .map((val) => {
      const y = (padT + plotH * (1 - val / maxVal)).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#E5E1D8" stroke-width="1"/>
        <text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" font-size="11" fill="#6C665D" font-family="ui-monospace,monospace">${val}</text>`;
    })
    .join('');

  const bars = days
    .map((d, idx) => {
      const r = byDay.get(d);
      const cx = padL + step * idx + step / 2;
      const vh = (r.views / maxVal) * plotH;
      const ch = (r.clicks / maxVal) * plotH;
      const vy = padT + plotH - vh;
      const cy = padT + plotH - ch;
      const showLbl =
        idx === days.length - 1 || (idx % labelEvery === 0 && days.length - 1 - idx >= minGap);
      return `<g>
        <title>${esc(d)}: ${r.views} views, ${r.clicks} clicks</title>
        <rect x="${(cx - barW - 1).toFixed(1)}" y="${vy.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(r.views ? 2 : 0, vh).toFixed(1)}" rx="2" fill="#0D7367"/>
        <rect x="${(cx + 1).toFixed(1)}" y="${cy.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(r.clicks ? 2 : 0, ch).toFixed(1)}" rx="2" fill="#D0430C"/>
        ${showLbl ? `<text x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="11" fill="#6C665D" font-family="ui-monospace,monospace">${esc(d.slice(5))}</text>` : ''}
      </g>`;
    })
    .join('');

  container.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Grafik tren views dan clicks">${gridLines}${bars}</svg>`;
}

function getCategoryLabel(slug) {
  if (!slug) return '—';
  if (slug === 'arsip') return 'Arsip / Lainnya';
  const opt = $('art-stats-cat')?.querySelector(`option[value="${CSS.escape(slug)}"]`);
  return opt ? opt.textContent.trim() : slug;
}

function formatCountry(code) {
  const cc = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return '';
  let flag = '';
  try {
    flag = String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
  } catch {}
  let name = cc;
  try {
    if (REGION_NAMES) name = REGION_NAMES.of(cc) || cc;
  } catch {}
  return flag ? `${flag} ${name} (${cc})` : `${name} (${cc})`;
}

function safeInternalPath(p) {
  const clean = String(p || '/').trim();
  return /^\/([a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*\/?)?$/.test(clean) ? clean : '/';
}

const ART_COLLATOR = new Intl.Collator('id-ID', { numeric: true, sensitivity: 'base' });
let artTableInitialized = false;

function sortArticleRows(rows, colIdx, type, dir) {
  const factor = dir === 'ascending' ? 1 : -1;
  const valOf = (row) => {
    const cell = row.cells[colIdx];
    return cell?.dataset.value ?? cell?.textContent?.trim() ?? '';
  };
  return rows.sort((a, b) => {
    const va = valOf(a);
    const vb = valOf(b);
    if (type === 'number') return factor * ((Number(va) || 0) - (Number(vb) || 0));
    return factor * ART_COLLATOR.compare(String(va), String(vb));
  });
}

function reorderNodes(container, orderedNodes) {
  const move = Object.hasOwn(Element.prototype, 'moveBefore')
    ? (node) => container.moveBefore(node, null)
    : (node) => container.append(node);
  for (const node of orderedNodes) move(node);
}

function applyArticleTableSort({ animate = false } = {}) {
  const table = $('articles-stats-table');
  const tbody = $('articles-stats-tbody');
  if (!table || !tbody) return;
  const { col, type, dir } = state.artStatsSort;
  const headers = Array.from(table.tHead?.rows[0]?.cells || []);
  headers.forEach((th, idx) => {
    if (idx === col) th.setAttribute('aria-sort', dir);
    else th.removeAttribute('aria-sort');
  });
  const rows = Array.from(tbody.rows).filter((r) => r.cells.length > 1);
  if (!rows.length) return;
  const ordered = sortArticleRows(rows, col, type, dir);
  const run = () => reorderNodes(tbody, ordered);
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (animate && !reduceMotion && ordered.length <= 150) {
    if (typeof table.startViewTransition === 'function') table.startViewTransition(run);
    else if (typeof document.startViewTransition === 'function') document.startViewTransition(run);
    else run();
  } else {
    run();
  }
}

function setupSortableTable(tableEl, statusEl) {
  if (!tableEl || artTableInitialized) return;
  artTableInitialized = true;

  const sortBy = (button) => {
    const th = button.closest('th');
    if (!th) return;
    const isSameCol = th.cellIndex === state.artStatsSort.col;
    const nextDir = isSameCol
      ? state.artStatsSort.dir === 'ascending'
        ? 'descending'
        : 'ascending'
      : th.dataset.type === 'number'
        ? 'descending'
        : 'ascending';
    state.artStatsSort = {
      col: th.cellIndex,
      type: th.dataset.type || 'text',
      dir: nextDir,
    };
    applyArticleTableSort({ animate: true });
    const count = tableEl.tBodies[0]?.rows.length || 0;
    if (statusEl) {
      statusEl.textContent = `Diurutkan berdasarkan ${button.textContent.trim()}, ${nextDir === 'ascending' ? 'naik' : 'turun'}, ${count} baris`;
    }
  };

  tableEl.addEventListener('command', (event) => {
    if (event.command === '--sort' && event.source) sortBy(event.source);
  });

  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    tableEl.tHead?.querySelectorAll('button[command="--sort"]').forEach((btn) => {
      btn.addEventListener('click', () => sortBy(btn));
    });
  }
}

function renderTopArticles(events) {
  const el = $('top-articles');
  if (!el) return;

  const viewsBySlug = new Map();
  const clicksBySlug = new Map();
  for (const ev of events) {
    if (!ev.slug) continue;
    if (ev.type === 'page_view') viewsBySlug.set(ev.slug, (viewsBySlug.get(ev.slug) || 0) + 1);
    else if (ev.type === 'affiliate_click') clicksBySlug.set(ev.slug, (clicksBySlug.get(ev.slug) || 0) + 1);
  }

  const rows = mergedArticlesList()
    .filter((a) => a.status === 'publish')
    .map((a) => ({
      slug: a.slug,
      title: a.title || a.productName || a.slug,
      name: a.productName || a.slug,
      views: viewsBySlug.get(a.slug) || 0,
      clicks: clicksBySlug.get(a.slug) || 0,
      score: Number(a.score) || 0,
    }))
    .sort((a, b) => b.clicks - a.clicks || b.views - a.views || b.score - a.score)
    .slice(0, 3);

  if (!rows.length) {
    el.innerHTML = '<li class="mini-item"><span class="mini-name">—</span><span class="mini-stat">0 · 0</span></li>';
    return;
  }
  el.innerHTML = rows
    .map(
      (r) =>
        `<li class="mini-item"><a class="mini-name mini-link" href="/review/${esc(r.slug)}" target="_blank" rel="noopener noreferrer" title="${esc(r.title)}">${esc(r.name)}</a><span class="mini-stat">${NUM_FMT.format(r.views)} · ${NUM_FMT.format(r.clicks)}</span></li>`
    )
    .join('');
}

function renderDeviceAndReferrer(events) {
  const devEl = $('device-split');
  const refEl = $('top-referrer');
  let mobile = 0;
  let tablet = 0;
  let desktop = 0;
  const refMap = new Map();
  const countryMap = new Map();

  for (const ev of events) {
    if (ev.device === 'mobile') mobile += 1;
    else if (ev.device === 'tablet') tablet += 1;
    else if (ev.device === 'desktop') desktop += 1;
    if (ev.type === 'page_view') {
      const rh = ev.referrerHost || 'direct';
      refMap.set(rh, (refMap.get(rh) || 0) + 1);
    }
    if (typeof ev.country === 'string' && /^[A-Z]{2}$/.test(ev.country)) {
      countryMap.set(ev.country, (countryMap.get(ev.country) || 0) + 1);
    }
  }

  if (devEl) {
    const total = mobile + tablet + desktop;
    const mPct = total > 0 ? Math.round((mobile / total) * 100) : 0;
    const tPct = total > 0 && tablet > 0 ? Math.max(1, Math.round((tablet / total) * 100)) : 0;
    const dPct = total > 0 ? Math.max(0, 100 - mPct - tPct) : 0;
    const label = total > 0
      ? tablet > 0
        ? `<span>Mobile ${mPct}%</span><span>Tablet ${tPct}%</span><span>Desktop ${dPct}%</span>`
        : `<span>Mobile ${mPct}%</span><span>Desktop ${dPct}%</span>`
      : '<span>Mobile —</span><span>Desktop —</span>';
    devEl.innerHTML = `<div class="split-labels">${label}</div>
      <div class="split-bar">
        <div class="split-seg-mobile" style="width:${mPct}%"></div>
        ${tablet > 0 ? `<div class="split-seg-tablet" style="width:${tPct}%"></div>` : ''}
        <div class="split-seg-desktop" style="width:${dPct}%"></div>
      </div>`;
  }

  if (refEl) {
    const topRef = Array.from(refMap.entries()).sort((a, b) => b[1] - a[1])[0];
    const topCountry = Array.from(countryMap.entries()).sort((a, b) => b[1] - a[1])[0];
    const name = topRef ? (topRef[0] === 'direct' ? 'Direct' : topRef[0]) : '—';
    const countryPart = topCountry ? ` · Negara: <strong>${esc(formatCountry(topCountry[0]))}</strong>` : '';
    refEl.innerHTML = `Sumber: <strong>${esc(name)}</strong>${countryPart}`;
  }
}

function renderArticlesStatsDetail(events) {
  const tbody = $('articles-stats-tbody');
  const sumEl = $('art-stats-summary');
  const nonArtEl = $('non-article-pages-list');
  if (!tbody) return;

  const published = mergedArticlesList().filter((a) => a.status === 'publish');
  const bySlug = new Map();
  for (const a of published) {
    bySlug.set(a.slug, {
      slug: a.slug,
      name: a.productName || a.title || a.slug,
      title: a.title || a.productName || a.slug,
      category: a.category || '',
      catLabel: getCategoryLabel(a.category),
      score: Number(a.score) || 0,
      views: 0,
      clicks: 0,
      sessions: new Set(),
      lastDay: '',
    });
  }

  const nonArtMap = new Map();
  for (const ev of events) {
    const day = eventWibDay(ev);
    if (ev.slug) {
      let row = bySlug.get(ev.slug);
      if (!row) {
        row = {
          slug: ev.slug,
          name: ev.slug,
          title: ev.slug,
          category: 'arsip',
          catLabel: 'Arsip / Lainnya',
          score: 0,
          views: 0,
          clicks: 0,
          sessions: new Set(),
          lastDay: '',
        };
        bySlug.set(ev.slug, row);
      }
      if (ev.type === 'page_view') row.views += 1;
      else if (ev.type === 'affiliate_click') row.clicks += 1;
      if (ev.sessionHash) row.sessions.add(ev.sessionHash);
      if (day && day > row.lastDay) row.lastDay = day;
    } else if (ev.type === 'page_view' || ev.type === 'affiliate_click') {
      const p = safeInternalPath(ev.path || '/');
      let pr = nonArtMap.get(p);
      if (!pr) { pr = { path: p, views: 0, clicks: 0 }; nonArtMap.set(p, pr); }
      if (ev.type === 'page_view') pr.views += 1;
      else if (ev.type === 'affiliate_click') pr.clicks += 1;
    }
  }

  const q = state.artStatsFilter.trim().toLowerCase();
  const catFilter = state.artStatsCategory;
  const rows = Array.from(bySlug.values())
    .map((r) => ({
      ...r,
      sessionsCount: r.sessions.size,
      ctr: r.views > 0 ? (r.clicks / r.views) * 100 : 0,
    }))
    .filter((r) => {
      if (catFilter !== 'all' && r.category !== catFilter) return false;
      if (!q) return true;
      return `${r.name} ${r.title} ${r.slug} ${r.catLabel}`.toLowerCase().includes(q);
    });

  const totViews = rows.reduce((s, r) => s + r.views, 0);
  const totClicks = rows.reduce((s, r) => s + r.clicks, 0);
  const avgCtr = totViews > 0 ? (totClicks / totViews) * 100 : 0;

  if ($('art-kpi-count')) $('art-kpi-count').textContent = NUM_FMT.format(rows.length);
  if ($('art-kpi-views')) $('art-kpi-views').textContent = NUM_FMT.format(totViews);
  if ($('art-kpi-clicks')) $('art-kpi-clicks').textContent = NUM_FMT.format(totClicks);
  if ($('art-kpi-ctr')) $('art-kpi-ctr').textContent = `${avgCtr.toFixed(1)}%`;
  if (sumEl) sumEl.textContent = `${NUM_FMT.format(rows.length)} dari ${NUM_FMT.format(bySlug.size)} artikel`;

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--ink-3);padding:1rem;">Tidak ada artikel yang cocok.</td></tr>';
  } else {
    tbody.innerHTML = rows
      .map(
        (r) => `<tr>
          <th scope="row" data-value="${esc(r.name)}">
            <a class="stats-art-link" href="/review/${esc(r.slug)}" target="_blank" rel="noopener noreferrer" title="${esc(r.title)}">${esc(r.name)}</a>
            <span class="stats-art-sub">${esc(r.slug)}</span>
          </th>
          <td data-value="${esc(r.catLabel)}">${esc(r.catLabel)}</td>
          <td class="num-col" data-value="${r.views}">${NUM_FMT.format(r.views)}</td>
          <td class="num-col" data-value="${r.clicks}">${NUM_FMT.format(r.clicks)}</td>
          <td class="num-col" data-value="${r.ctr.toFixed(4)}">${r.ctr.toFixed(1)}%</td>
          <td class="num-col" data-value="${r.sessionsCount}">${NUM_FMT.format(r.sessionsCount)}</td>
          <td data-value="${esc(r.lastDay || '')}">${esc(r.lastDay || '—')}</td>
        </tr>`
      )
      .join('');
    applyArticleTableSort({ animate: false });
  }

  if (nonArtEl) {
    const pages = Array.from(nonArtMap.values()).sort((a, b) => b.views - a.views || b.clicks - a.clicks);
    if (!pages.length) {
      nonArtEl.innerHTML = '<li class="mini-item"><span class="mini-name">Belum ada trafik halaman non-artikel</span><span class="mini-stat">0 · 0</span></li>';
    } else {
      nonArtEl.innerHTML = pages
        .map(
          (p) =>
            `<li class="mini-item"><a class="mini-name mini-link mono" href="${esc(p.path)}" target="_blank" rel="noopener noreferrer">${esc(p.path)}</a><span class="mini-stat">${NUM_FMT.format(p.views)} views · ${NUM_FMT.format(p.clicks)} clicks</span></li>`
        )
        .join('');
    }
  }
}

function aggregateDim(events, keyFn, { legacyLabel = LEGACY_LABEL } = {}) {
  const map = new Map();
  for (const ev of events) {
    const raw = keyFn(ev);
    const label = raw ? String(raw) : legacyLabel;
    let rec = map.get(label);
    if (!rec) { rec = { label, count: 0, views: 0, clicks: 0, sessions: new Set(), isLegacy: !raw }; map.set(label, rec); }
    rec.count += 1;
    if (ev.type === 'page_view') rec.views += 1;
    else if (ev.type === 'affiliate_click') rec.clicks += 1;
    if (ev.sessionHash) rec.sessions.add(ev.sessionHash);
  }
  return Array.from(map.values())
    .map((r) => ({ ...r, sessionsCount: r.sessions.size }))
    .sort((a, b) => Number(a.isLegacy) - Number(b.isLegacy) || b.count - a.count || b.clicks - a.clicks);
}

function renderMetricList(el, items, total, { fillClass = '', emptyText = 'Belum ada data.', maxItems = 10 } = {}) {
  if (!el) return;
  if (!items.length || total <= 0) {
    el.innerHTML = `<p class="metric-empty">${esc(emptyText)}</p>`;
    return;
  }
  el.innerHTML = items
    .slice(0, maxItems)
    .map((item) => {
      const pct = Math.round((item.count / total) * 100);
      const w = Math.max(item.count > 0 ? 2 : 0, Math.min(100, pct));
      return `<div class="metric-row">
        <div class="metric-row-top">
          <span class="metric-name" title="${esc(item.label)}">${esc(item.label)}</span>
          <span class="metric-vals">${NUM_FMT.format(item.count)} (${pct}%)${item.clicks ? ` · ${NUM_FMT.format(item.clicks)} klik` : ''}</span>
        </div>
        <div class="metric-bar-track"><div class="metric-bar-fill ${fillClass}" style="width:${w}%"></div></div>
      </div>`;
    })
    .join('');
}

function renderHourlyChart(events) {
  const container = $('hourly-chart');
  if (!container) return;

  const hours = Array.from({ length: 24 }, () => ({ views: 0, clicks: 0 }));
  for (const ev of events) {
    const ts = ev?.createdAt?.toDate ? ev.createdAt.toDate() : null;
    if (!ts || Number.isNaN(ts.getTime())) continue;
    const h = Number.parseInt(WIB_HOUR_FMT.format(ts), 10);
    if (!Number.isFinite(h) || h < 0 || h > 23) continue;
    if (ev.type === 'page_view') hours[h].views += 1;
    else if (ev.type === 'affiliate_click') hours[h].clicks += 1;
  }

  const maxVal = Math.max(1, ...hours.map((r) => Math.max(r.views, r.clicks)));
  const ticks = maxVal <= 1 ? [0, 1] : maxVal === 2 ? [0, 1, 2] : [0, Math.round(maxVal / 2), maxVal];
  const w = 640;
  const h = 175;
  const padL = 28;
  const padR = 12;
  const padT = 12;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const step = plotW / 24;
  const barW = Math.max(3, Math.min(9, step * 0.36));

  const gridLines = ticks
    .map((val) => {
      const y = (padT + plotH * (1 - val / maxVal)).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#E5E1D8" stroke-width="1"/>
        <text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" font-size="10" fill="#6C665D" font-family="ui-monospace,monospace">${val}</text>`;
    })
    .join('');

  const bars = hours
    .map((r, idx) => {
      const cx = padL + step * idx + step / 2;
      const vh = (r.views / maxVal) * plotH;
      const ch = (r.clicks / maxVal) * plotH;
      const vy = padT + plotH - vh;
      const cy = padT + plotH - ch;
      const hh = String(idx).padStart(2, '0');
      const showLbl = idx % 3 === 0 || idx === 23;
      return `<g>
        <title>${hh}:00 WIB — ${r.views} views, ${r.clicks} clicks</title>
        <rect x="${(cx - barW - 0.5).toFixed(1)}" y="${vy.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(r.views ? 2 : 0, vh).toFixed(1)}" rx="1.5" fill="#0D7367"/>
        <rect x="${(cx + 0.5).toFixed(1)}" y="${cy.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(r.clicks ? 2 : 0, ch).toFixed(1)}" rx="1.5" fill="#D0430C"/>
        ${showLbl ? `<text x="${cx.toFixed(1)}" y="${h - 7}" text-anchor="middle" font-size="10" fill="#6C665D" font-family="ui-monospace,monospace">${hh}</text>` : ''}
      </g>`;
    })
    .join('');

  container.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Grafik aktivitas per jam WIB">${gridLines}${bars}</svg>`;
}

function renderDevicesStatsDetail(events) {
  const total = events.length;
  const legacyCount = events.filter((ev) => !ev.os && !ev.country).length;
  const noteEl = $('dev-stats-note');
  if (noteEl) {
    noteEl.textContent = legacyCount > 0
      ? `${NUM_FMT.format(total)} event · ${NUM_FMT.format(legacyCount)} data lama belum memiliki OS/geo`
      : `${NUM_FMT.format(total)} event tercatat lengkap`;
  }

  const classMap = new Map([
    ['mobile', { label: 'Mobile', count: 0, views: 0, clicks: 0, sessions: new Set() }],
    ['tablet', { label: 'Tablet', count: 0, views: 0, clicks: 0, sessions: new Set() }],
    ['desktop', { label: 'Desktop', count: 0, views: 0, clicks: 0, sessions: new Set() }],
  ]);
  for (const ev of events) {
    const key = ev.device === 'mobile' || ev.device === 'tablet' ? ev.device : 'desktop';
    const rec = classMap.get(key);
    rec.count += 1;
    if (ev.type === 'page_view') rec.views += 1;
    else if (ev.type === 'affiliate_click') rec.clicks += 1;
    if (ev.sessionHash) rec.sessions.add(ev.sessionHash);
  }

  const mobileRec = classMap.get('mobile');
  const desktopRec = classMap.get('desktop');
  const mPct = total > 0 ? Math.round((mobileRec.count / total) * 100) : 0;
  const dPct = total > 0 ? Math.round((desktopRec.count / total) * 100) : 0;

  const countries = aggregateDim(events, (ev) => formatCountry(ev.country));
  const regions = aggregateDim(events, (ev) => {
    const reg = String(ev.region || '').trim();
    const cc = String(ev.country || '').toUpperCase();
    if (!reg) return '';
    return /^[A-Z]{2}$/.test(cc) ? `${reg} (${cc})` : reg;
  });

  const topCountry = countries.find((x) => !x.isLegacy);
  const topRegion = regions.find((x) => !x.isLegacy);

  if ($('dev-kpi-mobile')) $('dev-kpi-mobile').textContent = `${mPct}%`;
  if ($('dev-kpi-mobile-sub')) $('dev-kpi-mobile-sub').textContent = `${NUM_FMT.format(mobileRec.count)} event · ${NUM_FMT.format(mobileRec.clicks)} klik`;
  if ($('dev-kpi-desktop')) $('dev-kpi-desktop').textContent = `${dPct}%`;
  if ($('dev-kpi-desktop-sub')) $('dev-kpi-desktop-sub').textContent = `${NUM_FMT.format(desktopRec.count)} event · ${NUM_FMT.format(desktopRec.clicks)} klik`;
  if ($('dev-kpi-country')) $('dev-kpi-country').textContent = topCountry ? topCountry.label : '—';
  if ($('dev-kpi-country-sub')) $('dev-kpi-country-sub').textContent = topCountry ? `${NUM_FMT.format(topCountry.count)} event (${Math.round((topCountry.count / Math.max(1, total)) * 100)}%)` : 'Belum tercatat';
  if ($('dev-kpi-region')) $('dev-kpi-region').textContent = topRegion ? topRegion.label : '—';
  if ($('dev-kpi-region-sub')) $('dev-kpi-region-sub').textContent = topRegion ? `${NUM_FMT.format(topRegion.count)} event (${Math.round((topRegion.count / Math.max(1, total)) * 100)}%)` : 'Belum tercatat';

  const tbody = $('device-class-tbody');
  if (tbody) {
    tbody.innerHTML = Array.from(classMap.values())
      .map((r) => {
        const ctr = r.views > 0 ? (r.clicks / r.views) * 100 : 0;
        const share = total > 0 ? Math.round((r.count / total) * 100) : 0;
        return `<tr>
          <th scope="row">${esc(r.label)}</th>
          <td class="num-col">${NUM_FMT.format(r.views)}</td>
          <td class="num-col">${NUM_FMT.format(r.clicks)}</td>
          <td class="num-col">${ctr.toFixed(1)}%</td>
          <td class="num-col">${NUM_FMT.format(r.sessions.size)}</td>
          <td class="num-col">${share}%</td>
        </tr>`;
      })
      .join('');
  }

  renderMetricList($('geo-countries-list'), countries, total, { fillClass: '' });
  renderMetricList($('geo-regions-list'), regions, total, { fillClass: 'fill-accent' });
  renderMetricList($('device-os-list'), aggregateDim(events, (ev) => ev.os || ''), total, { fillClass: 'fill-ink' });
  renderMetricList($('device-browser-list'), aggregateDim(events, (ev) => ev.browser || ''), total, { fillClass: '' });

  const pvEvents = events.filter((ev) => ev.type === 'page_view');
  const refSource = pvEvents.length ? pvEvents : events;
  renderMetricList(
    $('device-referrers-list'),
    aggregateDim(refSource, (ev) => (ev.referrerHost === 'direct' || !ev.referrerHost ? 'Direct' : ev.referrerHost)),
    refSource.length,
    { fillClass: 'fill-ink' }
  );

  const catEvents = events.filter((ev) => Boolean(ev.category));
  renderMetricList(
    $('device-categories-list'),
    aggregateDim(catEvents, (ev) => getCategoryLabel(ev.category)),
    catEvents.length,
    { fillClass: 'fill-accent', emptyText: 'Belum ada event kategori.' }
  );

  renderHourlyChart(events);

  renderMetricList($('device-langs-list'), aggregateDim(events, (ev) => ev.lang || ''), total, { fillClass: '', maxItems: 8 });
  renderMetricList($('device-tz-list'), aggregateDim(events, (ev) => ev.tz || ''), total, { fillClass: 'fill-ink', maxItems: 8 });
  renderMetricList($('device-screens-list'), aggregateDim(events, (ev) => ev.screen || ''), total, { fillClass: 'fill-accent', maxItems: 6 });

  const evBreak = $('device-events-breakdown');
  if (evBreak) {
    const labels = {
      page_view: 'Page View',
      affiliate_click: 'Klik Affiliate',
      compare_open: 'Bandingkan',
      search: 'Pencarian',
    };
    const byType = aggregateDim(events, (ev) => labels[ev.type] || ev.type || 'Lainnya', { legacyLabel: 'Lainnya' });
    evBreak.innerHTML = `<div class="kpi-label" style="margin-bottom:0.35rem;">Jenis Interaksi</div>${byType
      .map((item) => `<div class="metric-row-top" style="margin-bottom:0.2rem;"><span class="metric-name">${esc(item.label)}</span><span class="metric-vals">${NUM_FMT.format(item.count)}</span></div>`)
      .join('') || '<p class="metric-empty">—</p>'}`;
  }
}

function renderStats() {
  const filtered = filterEventsByRange(state.events, state.rangeDays);
  const views = filtered.filter((e) => e.type === 'page_view').length;
  const clicks = filtered.filter((e) => e.type === 'affiliate_click').length;
  const sessions = new Set(filtered.map((e) => e.sessionHash).filter(Boolean)).size;
  const ctr = views > 0 ? (clicks / views) * 100 : 0;

  $('kpi-views').textContent = NUM_FMT.format(views);
  $('kpi-clicks').textContent = NUM_FMT.format(clicks);
  $('kpi-ctr').textContent = `${ctr.toFixed(1)}%`;
  $('kpi-sessions').textContent = NUM_FMT.format(sessions);

  renderTrendChart(filtered);
  renderTopArticles(filtered);
  renderDeviceAndReferrer(filtered);

  if (state.statsView === 'articles') renderArticlesStatsDetail(filtered);
  else if (state.statsView === 'devices') renderDevicesStatsDetail(filtered);
}

function renderManageArticles() {
  const listEl = $('manage-articles-list');
  const sumEl = $('manage-articles-summary');
  if (!listEl) return;

  const all = mergedArticlesList();
  const trackedCnt = all.filter((a) => getLinkStatus(a.affiliateUrl).isPrivate).length;
  if (sumEl) {
    sumEl.textContent = `${all.length} artikel · ${trackedCnt} terhubung Shopee Affiliate`;
  }

  const q = state.articleFilter.trim().toLowerCase();
  const shown = q
    ? all.filter((a) => `${a.productName} ${a.slug} ${a.title} ${a.subId}`.toLowerCase().includes(q))
    : all;

  if (!shown.length) {
    listEl.innerHTML = '<p style="font-size:0.84rem; color:var(--ink-3); padding:0.75rem 0;">Tidak ada artikel yang cocok.</p>';
    return;
  }

  listEl.innerHTML = shown
    .map((a) => {
      const ls = getLinkStatus(a.affiliateUrl);
      const statusBadge =
        a.status === 'draft'
          ? '<span class="badge badge-draft">Draft</span>'
          : '<span class="badge badge-private">Publish</span>';
      const linkBadge = `<span class="badge ${ls.isPrivate ? 'badge-private' : 'badge-default'}">${esc(ls.label)}</span>`;
      return `<div class="manage-art-row">
        <div class="manage-art-info">
          <div class="manage-art-title">${esc(a.productName || a.title)}</div>
          <div class="manage-art-meta">
            ${statusBadge}
            ${linkBadge}
            <span>${esc(a.videoDate || '')}</span>
            <span>${esc(a.priceLabel || '')}</span>
            <span>${esc(a.slug)}</span>
          </div>
        </div>
        <div class="manage-art-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-edit-slug="${esc(a.slug)}">Edit</button>
          <a class="btn btn-secondary btn-sm" href="/review/${esc(a.slug)}" target="_blank" rel="noopener noreferrer">Buka</a>
          <button type="button" class="btn btn-danger btn-sm" data-del-slug="${esc(a.slug)}">Hapus</button>
        </div>
      </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-edit-slug]').forEach((b) =>
    b.addEventListener('click', () => loadIntoEditor(b.dataset.editSlug))
  );
  listEl.querySelectorAll('[data-del-slug]').forEach((b) =>
    b.addEventListener('click', () => promptDeleteArticle(b.dataset.delSlug))
  );
}

function getGhToken() {
  try {
    return (localStorage.getItem(GH_PAT_KEY) || '').trim();
  } catch {
    return '';
  }
}

function setGhToken(val) {
  try {
    const clean = String(val ?? '').trim();
    if (clean) localStorage.setItem(GH_PAT_KEY, clean);
    else localStorage.removeItem(GH_PAT_KEY);
  } catch {}
}

function readBatchInputValue() {
  const el = $('auto-batch-size');
  const raw = Number.parseInt(String(el?.value ?? state.siteSettings.autoBatchSize ?? 10), 10);
  if (!Number.isFinite(raw)) return null;
  if (raw < 1 || raw > 25) return null;
  return raw;
}

function updateManualCronBtnLabel() {
  const btn = $('manual-cron-btn');
  if (!btn || btn.disabled) return;
  const n = readBatchInputValue() ?? state.siteSettings.autoBatchSize ?? 10;
  btn.textContent = `Jalankan Sekarang (${n} Artikel)`;
}

function updateGhTokenUi() {
  const has = Boolean(getGhToken());
  const badge = $('gh-token-badge');
  const clearBtn = $('gh-pat-clear-btn');
  if (badge) {
    badge.textContent = has ? 'Tersimpan' : 'Belum diatur';
    badge.className = `badge ${has ? 'badge-private' : 'badge-default'}`;
  }
  if (clearBtn) clearBtn.hidden = !has;
}

function setCronStatus(msg) {
  const box = $('manual-cron-status');
  if (!box) return;
  if (!msg) {
    box.textContent = '';
    box.hidden = true;
    return;
  }
  box.textContent = msg;
  box.hidden = false;
}

function formatRunDuration(startIso, endIso) {
  const s = Date.parse(startIso || '');
  const e = Date.parse(endIso || '');
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return '';
  const sec = Math.round((e - s) / 1000);
  if (sec < 60) return `${sec} dtk`;
  const m = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${m}m ${rem}d` : `${m}m`;
}

function formatSkipReason(reason) {
  const r = String(reason || '');
  if (r === 'no_gadget_review_signal') return 'Bukan review gadget';
  if (r === 'non_review_title') return 'Judul non-review';
  if (r.startsWith('short_video:')) return `Video pendek (${r.slice(12)})`;
  if (r.startsWith('forbidden:')) return `Kata terlarang (${r.slice(10)})`;
  if (r.startsWith('compliance:')) return `Gagal kepatuhan Shopee`;
  if (r.startsWith('thumbnail_failed:')) return 'Gagal unduh thumbnail';
  return r || 'Dilewati';
}

function eventLabel(ev, title = '') {
  if (ev === 'schedule' || ev === 'cron') return 'Cron';
  if (ev === 'workflow_dispatch') {
    return /\bauto\s+cron\b/i.test(String(title || '')) ? 'Cron' : 'Manual';
  }
  if (ev === 'push') return 'Push';
  if (ev === 'local') return 'Lokal';
  return ev || '-';
}

function renderCronRuns(runs) {
  const list = $('manual-cron-runs');
  if (!list) return;
  if (!Array.isArray(runs) || !runs.length) {
    list.innerHTML = '';
    return;
  }
  const primary = runs.filter((r) => r.event === 'workflow_dispatch' || r.event === 'schedule');
  const displayRuns = (primary.length >= 4 ? primary : [...primary, ...runs.filter((r) => r.event !== 'workflow_dispatch' && r.event !== 'schedule')]).slice(0, 4);
  list.innerHTML = displayRuns
    .map((r) => {
      const statusText =
        r.status !== 'completed'
          ? r.status === 'queued'
            ? 'Antre'
            : 'Berjalan'
          : r.conclusion === 'success'
            ? 'Berhasil'
            : r.conclusion === 'cancelled'
              ? 'Dibatalkan'
              : 'Gagal';
      const badgeCls =
        r.status !== 'completed'
          ? 'badge-default'
          : r.conclusion === 'success'
            ? 'badge-private'
            : 'badge-draft';
      const t = r.created_at ? `${WIB_TIME_FMT.format(new Date(r.created_at))} WIB` : '—';
      const ev = eventLabel(r.event, r.display_title || r.name);
      const dur = r.status === 'completed' ? formatRunDuration(r.run_started_at || r.created_at, r.updated_at) : '';
      const url = typeof r.html_url === 'string' && /^https:\/\/github\.com\//i.test(r.html_url)
        ? r.html_url
        : `https://github.com/${GH_OWNER}/${GH_REPO}/actions/workflows/${GH_WORKFLOW}`;
      return `<li class="mini-item">
        <span class="mini-name" style="display:flex;align-items:center;gap:0.4rem;">
          <span class="badge ${badgeCls}">${esc(statusText)}</span>
          <span>${esc(ev)} · ${esc(t)}${dur ? ` (${esc(dur)})` : ''}</span>
        </span>
        <a class="mini-stat" style="text-decoration:underline;" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Log &rarr;</a>
      </li>`;
    })
    .join('');
}

async function parseGhErrorMessage(res) {
  try {
    const j = await res.json();
    return typeof j?.message === 'string' ? j.message : '';
  } catch {
    return '';
  }
}

async function fetchWorkflowRuns({ silent = true } = {}) {
  const token = getGhToken();
  const headers = { ...GH_API_HEADERS };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/actions/workflows/${GH_WORKFLOW}/runs?per_page=15`,
      { headers }
    );
    if (!res.ok) {
      const msg = await parseGhErrorMessage(res);
      if (!silent) {
        if (res.status === 401 || res.status === 403) {
          showAlert(`Akses API GitHub ditolak atau limit tercapai${msg ? ` (${msg})` : ''}. Simpan Fine-Grained Token (Actions: Read and write) untuk cek status.`);
        } else {
          showAlert(`Gagal cek status workflow (HTTP ${res.status}${msg ? `: ${msg}` : ''}).`);
        }
      }
      return null;
    }
    const json = await res.json();
    const runs = Array.isArray(json.workflow_runs) ? json.workflow_runs : [];
    state.ghRuns = runs;
    state.autoRunsLoaded = true;
    renderCronRuns(runs);
    renderAutoLogs();
    return runs;
  } catch (err) {
    if (!silent) showAlert(`Gagal menghubungi GitHub API: ${err?.message || 'error jaringan'}`);
    return null;
  }
}

async function refreshSchedulerData() {
  try {
    const bust = Date.now();
    const [ar, sr] = await Promise.all([
      fetch(`/data/articles.json?t=${bust}`),
      fetch(`/data/scheduler-status.json?t=${bust}`),
    ]);
    if (ar.ok) {
      const j = await ar.json();
      state.staticArticles = Array.isArray(j.articles) ? j.articles : [];
    }
    if (sr.ok) state.schedulerStatus = await sr.json();
    renderAutoPanel();
    renderAutoLogs();
    renderManageArticles();
    renderStats();
  } catch {}
}

function stopCronPolling() {
  if (state.cronPollTimer) {
    clearTimeout(state.cronPollTimer);
    clearInterval(state.cronPollTimer);
    state.cronPollTimer = null;
  }
}

function startCronPolling({ prevDispatchRunId = null, dispatchedAt = Date.now() - 15000 } = {}) {
  stopCronPolling();
  const pollStarted = Date.now();
  const maxDurationMs = 35 * 60 * 1000;
  let matchedRunId = null;

  const scheduleNext = (delayMs) => {
    state.cronPollTimer = setTimeout(tick, delayMs);
  };

  const tick = async () => {
    const elapsedMs = Date.now() - pollStarted;
    if (elapsedMs >= maxDurationMs) {
      stopCronPolling();
      setCronStatus('Masih berjalan di latar belakang (>35 mnt) — klik Cek Status atau Buka GitHub Actions.');
      return;
    }

    const runs = await fetchWorkflowRuns({ silent: true });
    let target = null;
    if (Array.isArray(runs)) {
      if (matchedRunId) {
        target = runs.find((r) => r.id === matchedRunId) || null;
      } else {
        target = runs.find(
          (r) =>
            r.event === 'workflow_dispatch' &&
            r.id !== prevDispatchRunId &&
            Date.parse(r.created_at || '') >= dispatchedAt
        ) || null;
        if (target) matchedRunId = target.id;
      }
    }

    if (!target) {
      setCronStatus('Dipicu! Menunggu GitHub Actions memulai antrean...');
      scheduleNext(6000);
      return;
    }

    if (target.status === 'completed') {
      stopCronPolling();
      const dur = formatRunDuration(target.run_started_at || target.created_at, target.updated_at);
      if (target.conclusion === 'success') {
        setCronStatus(`Selesai! Workflow berhasil dijalankan${dur ? ` (${dur})` : ''}. Memuat ulang data terbaru...`);
        await refreshSchedulerData();
      } else {
        setCronStatus(`Run selesai dengan status: ${target.conclusion || 'gagal'}${dur ? ` (${dur})` : ''}. Klik Log untuk detail.`);
      }
      return;
    }

    const elapsedMin = Math.max(0, Math.floor((Date.now() - Date.parse(target.created_at || '')) / 60000));
    const statusLabel = target.status === 'queued' ? 'Antre' : 'Berjalan';
    setCronStatus(`Sedang ${statusLabel.toLowerCase()} di GitHub Actions (${target.status}${elapsedMin > 0 ? ` · ${elapsedMin} mnt` : ''})...`);
    scheduleNext(15000);
  };

  scheduleNext(4000);
}

async function triggerManualCron() {
  const count = readBatchInputValue();
  if (!count) {
    showAlert('Jumlah artikel harus angka bulat antara 1 sampai 25.');
    return;
  }
  const token = getGhToken();
  if (!token) {
    const det = $('gh-token-details');
    if (det) det.open = true;
    $('gh-pat-input')?.focus();
    showAlert('Simpan Fine-Grained Token GitHub (Actions: Read and write) atau Classic Token (workflow) untuk menjalankan cron 1-klik, atau klik Buka GitHub Actions.');
    return;
  }
  const btn = $('manual-cron-btn');
  showAlert('');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Mengirim...';
  }
  const prevDispatchRunId = state.ghRuns.find((r) => r.event === 'workflow_dispatch')?.id || null;
  const dispatchedAt = Date.now() - 15000;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/actions/workflows/${GH_WORKFLOW}/dispatches`,
      {
        method: 'POST',
        headers: {
          ...GH_API_HEADERS,
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ref: 'main',
          inputs: { count: String(count) },
        }),
      }
    );
    if (res.status === 204) {
      setCronStatus(`Dipicu! Membuat hingga ${count} artikel baru di GitHub Actions (branch main)...`);
      toast('Cron manual dijalankan!');
      startCronPolling({ prevDispatchRunId, dispatchedAt });
    } else {
      const ghMsg = await parseGhErrorMessage(res);
      if (res.status === 401 || res.status === 403) {
        const det = $('gh-token-details');
        if (det) det.open = true;
        $('gh-pat-input')?.focus();
      }
      if (res.status === 401) {
        showAlert(`Token GitHub tidak valid atau kedaluwarsa${ghMsg ? ` (${ghMsg})` : ''}. Perbarui token di bagian Token GitHub.`);
      } else if (res.status === 403) {
        showAlert(`Token tidak punya izin${ghMsg ? ` (${ghMsg})` : ''}. Pastikan Fine-Grained Token memilih Only select repositories → alharo/tasyafarasya dengan Actions: Read and write (atau Classic Token scope workflow + public_repo).`);
      } else if (res.status === 404) {
        showAlert(`Workflow tidak ditemukan atau token tidak punya akses ke repo alharo/tasyafarasya${ghMsg ? ` (${ghMsg})` : ''}.`);
      } else if (res.status === 422) {
        showAlert(`Parameter dispatch ditolak GitHub (422)${ghMsg ? `: ${ghMsg}` : ''}. Pastikan workflow main terbaru sudah ter-push.`);
      } else {
        showAlert(`Gagal memicu cron manual (HTTP ${res.status}${ghMsg ? `: ${ghMsg}` : ''}).`);
      }
    }
  } catch (err) {
    showAlert(`Gagal menghubungi GitHub API: ${err?.message || 'error jaringan'}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      updateManualCronBtnLabel();
    }
  }
}

async function verifyGhToken(token) {
  const msgEl = $('gh-token-verify-msg');
  if (!msgEl) return;
  msgEl.hidden = false;
  msgEl.textContent = 'Memverifikasi akses token ke alharo/tasyafarasya...';
  try {
    const res = await fetch(
      `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/actions/workflows/${GH_WORKFLOW}`,
      { headers: { ...GH_API_HEADERS, Authorization: `Bearer ${token}` } }
    );
    if (res.ok) {
      const wf = await res.json();
      msgEl.textContent = `Token terhubung ke workflow "${wf.name || GH_WORKFLOW}" (${wf.state || 'active'}). Pastikan izin Actions: Read and write (Fine-Grained) atau workflow (Classic) aktif untuk dispatch.`;
    } else {
      const ghMsg = await parseGhErrorMessage(res);
      msgEl.textContent = `Token tersimpan, tetapi pemeriksaan gagal (HTTP ${res.status}${ghMsg ? `: ${ghMsg}` : ''}).`;
    }
  } catch {
    msgEl.textContent = 'Token tersimpan di browser, tetapi tidak dapat memverifikasi karena gangguan jaringan.';
  }
}

function renderAutoLogs() {
  const listEl = $('auto-logs-list');
  const sumEl = $('auto-logs-summary');
  if (!listEl) return;

  const st = state.schedulerStatus || {};
  const runLogs = Array.isArray(st.runLogs) ? st.runLogs : [];
  const recentPublished =
    Array.isArray(st.recentPublished) && st.recentPublished.length
      ? st.recentPublished
      : state.staticArticles.slice(0, 25);
  const recentSkipped = Array.isArray(st.recentSkipped) ? st.recentSkipped : [];
  const autoGhRuns = (state.ghRuns || []).filter(
    (r) => r.event === 'schedule' || r.event === 'workflow_dispatch'
  );

  document.querySelectorAll('[data-auto-log-tab]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.autoLogTab === state.autoLogTab));
  });

  if (state.autoLogTab === 'runs') {
    const countLabel = runLogs.length
      ? `${runLogs.length} riwayat run`
      : autoGhRuns.length
        ? `${autoGhRuns.length} run GitHub Actions`
        : st.lastRunAt
          ? '1 run terakhir'
          : '0 log';
    if (sumEl) sumEl.textContent = countLabel;

    const parts = [];
    if (runLogs.length) {
      for (const entry of runLogs) {
        const badgeCls =
          entry.status === 'published'
            ? 'badge-private'
            : entry.status === 'deferred_rate_limit'
              ? 'badge-default'
              : 'badge-draft';
        const statusText =
          entry.status === 'published'
            ? 'Berhasil'
            : entry.status === 'deferred_rate_limit'
              ? 'Limit AI 429'
              : 'Idle';
        const t = entry.at ? `${WIB_TIME_FMT.format(new Date(entry.at))} WIB` : '—';
        const runUrl = entry.runId
          ? `https://github.com/${GH_OWNER}/${GH_REPO}/actions/runs/${encodeURIComponent(entry.runId)}`
          : '';
        const artsHtml = Array.isArray(entry.articles) && entry.articles.length
          ? `<div class="auto-log-articles">${entry.articles
              .map(
                (a) =>
                  `<a class="auto-log-chip" href="/review/${esc(a.slug)}" target="_blank" rel="noopener noreferrer">${esc(a.productName || a.slug)}${a.aiModel ? ` <span class="chip-model">${esc(a.aiModel)}</span>` : ''}</a>`
              )
              .join('')}</div>`
          : '';
        const skipHtml = Array.isArray(entry.skipped) && entry.skipped.length
          ? `<ul class="auto-log-skip-list">${entry.skipped
              .slice(0, 5)
              .map(
                (s) =>
                  `<li><span>${esc(s.title || s.videoId)}</span> <span class="chip-reason">${esc(formatSkipReason(s.reason))}</span></li>`
              )
              .join('')}</ul>`
          : '';
        parts.push(`<div class="auto-log-item">
          <div class="auto-log-head">
            <span class="auto-log-badges">
              <span class="badge ${badgeCls}">${esc(statusText)}</span>
              <span class="badge badge-draft">${esc(eventLabel(entry.trigger))}</span>
              <span class="auto-log-time">${esc(t)}</span>
            </span>
            ${runUrl ? `<a class="mini-stat" style="text-decoration:underline;" href="${esc(runUrl)}" target="_blank" rel="noopener noreferrer">Run #${esc(entry.runId)} &rarr;</a>` : ''}
          </div>
          <div class="auto-log-meta">${esc(entry.message || '')} · Target batch: ${Number(entry.batchTarget) || 0}</div>
          ${artsHtml}
          ${skipHtml}
        </div>`);
      }
    } else if (st.lastRunAt) {
      const t = `${WIB_TIME_FMT.format(new Date(st.lastRunAt))} WIB`;
      parts.push(`<div class="auto-log-item">
        <div class="auto-log-head">
          <span class="auto-log-badges">
            <span class="badge badge-private">Terakhir</span>
            <span class="auto-log-time">${esc(t)}</span>
          </span>
        </div>
        <div class="auto-log-meta">${esc(st.lastResult || '—')} — Detail log per-artikel mulai tercatat pada eksekusi auto-publish berikutnya.</div>
      </div>`);
    }

    if (!runLogs.length && autoGhRuns.length) {
      for (const r of autoGhRuns.slice(0, 6)) {
        const badgeCls =
          r.status !== 'completed'
            ? 'badge-default'
            : r.conclusion === 'success'
              ? 'badge-private'
              : 'badge-draft';
        const statusText =
          r.status !== 'completed'
            ? r.status === 'queued' ? 'Antre' : 'Berjalan'
            : r.conclusion === 'success' ? 'Berhasil' : r.conclusion === 'cancelled' ? 'Dibatalkan' : 'Gagal';
        const t = r.created_at ? `${WIB_TIME_FMT.format(new Date(r.created_at))} WIB` : '—';
        const dur = r.status === 'completed' ? formatRunDuration(r.run_started_at || r.created_at, r.updated_at) : '';
        const url = typeof r.html_url === 'string' && /^https:\/\/github\.com\//i.test(r.html_url)
          ? r.html_url
          : `https://github.com/${GH_OWNER}/${GH_REPO}/actions/workflows/${GH_WORKFLOW}`;
        parts.push(`<div class="auto-log-item">
          <div class="auto-log-head">
            <span class="auto-log-badges">
              <span class="badge ${badgeCls}">${esc(statusText)}</span>
              <span class="badge badge-draft">${esc(eventLabel(r.event))}</span>
              <span class="auto-log-time">${esc(t)}${dur ? ` (${esc(dur)})` : ''}</span>
            </span>
            <a class="mini-stat" style="text-decoration:underline;" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Log &rarr;</a>
          </div>
          <div class="auto-log-meta">${esc(r.display_title || 'Hourly Tasya Farasya Auto-Article & Deploy')}</div>
        </div>`);
      }
    }

    listEl.innerHTML = parts.length
      ? parts.join('')
      : '<p class="log-empty">Belum ada log posting otomatis tercatat.</p>';
    return;
  }

  if (state.autoLogTab === 'published') {
    if (sumEl) sumEl.textContent = `${recentPublished.length} artikel terbaru`;
    if (!recentPublished.length) {
      listEl.innerHTML = '<p class="log-empty">Belum ada artikel yang terposting.</p>';
      return;
    }
    listEl.innerHTML = recentPublished
      .map((a) => {
        const yt = typeof a.youtubeUrl === 'string' && /^https:\/\//i.test(a.youtubeUrl) ? a.youtubeUrl : '';
        return `<div class="auto-log-item">
          <div class="auto-log-head">
            <a class="stats-art-link" href="/review/${esc(a.slug)}" target="_blank" rel="noopener noreferrer">${esc(a.productName || a.title || a.slug)}</a>
            <span class="auto-log-badges">
              <span class="badge badge-private">${Number(a.score || 0).toFixed(1)}/10</span>
              <span class="auto-log-time">${esc(a.videoDate || '—')}</span>
            </span>
          </div>
          <div class="auto-log-meta">${esc(getCategoryLabel(a.category))} · ${esc(a.priceLabel || '')}${yt ? ` · <a href="${esc(yt)}" target="_blank" rel="noopener noreferrer" style="text-decoration:underline;">YouTube &rarr;</a>` : ''}</div>
        </div>`;
      })
      .join('');
    return;
  }

  if (sumEl) sumEl.textContent = `${recentSkipped.length} video dilewati`;
  if (!recentSkipped.length) {
    listEl.innerHTML = '<p class="log-empty">Belum ada video yang dilewati.</p>';
    return;
  }
  listEl.innerHTML = recentSkipped
    .map((s) => {
      const ytUrl = s.videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(s.videoId)}` : '';
      const t = s.at ? `${WIB_TIME_FMT.format(new Date(s.at))} WIB` : '—';
      return `<div class="auto-log-item">
        <div class="auto-log-head">
          ${ytUrl ? `<a class="stats-art-link" href="${esc(ytUrl)}" target="_blank" rel="noopener noreferrer">${esc(s.title || s.videoId)}</a>` : `<span style="font-weight:700;font-size:0.84rem;">${esc(s.title || '—')}</span>`}
          <span class="badge badge-draft">${esc(formatSkipReason(s.reason))}</span>
        </div>
        <div class="auto-log-meta">ID: ${esc(s.videoId || '—')} · ${esc(t)}</div>
      </div>`;
    })
    .join('');
}

function renderAutoPanel() {
  const st = state.schedulerStatus;
  if ($('auto-total')) $('auto-total').textContent = st ? NUM_FMT.format(st.totalDiscovered || 0) : '—';
  if ($('auto-done')) $('auto-done').textContent = st ? NUM_FMT.format(st.processedCount || 0) : '—';
  if ($('auto-skip')) $('auto-skip').textContent = st ? NUM_FMT.format(st.skippedCount || 0) : '—';
  if ($('auto-rem')) $('auto-rem').textContent = st ? NUM_FMT.format(st.remainingCount || 0) : '—';
  if ($('auto-next-box')) {
    if (!st) $('auto-next-box').textContent = 'Status antrean belum dimuat.';
    else {
      const next = st.nextVideo ? `"${st.nextVideo.title}" (${st.nextVideo.publishedAt || ''})` : 'Menunggu video baru di channel Tasya Farasya';
      const last = st.lastRunAt ? WIB_TIME_FMT.format(new Date(st.lastRunAt)) : '—';
      $('auto-next-box').textContent = `Berikutnya: ${next} · Terakhir: ${last} WIB (${st.lastResult || '-'})`;
    }
  }
  const pubChk = $('auto-publish-toggle');
  const skipChk = $('auto-skip-toggle');
  const batchEl = $('auto-batch-size');
  if (pubChk && document.activeElement !== pubChk) pubChk.checked = state.siteSettings.autoPublishEnabled !== false;
  if (skipChk && document.activeElement !== skipChk) skipChk.checked = state.siteSettings.autoSkipNonReview !== false;
  if (batchEl && document.activeElement !== batchEl) batchEl.value = String(state.siteSettings.autoBatchSize || 10);
  updateManualCronBtnLabel();
  updateGhTokenUi();
}

function renderShopeeAffStatus() {
  const box = $('shopee-aff-status');
  if (!box) return;
  const rawId = ($('site-shopee-aff-id')?.value ?? state.siteSettings.shopeeAffiliateId ?? '').trim();
  const subPrefix = ($('site-subid')?.value ?? state.siteSettings.defaultSubId ?? 'webapp_tasyafarasya').trim() || 'webapp_tasyafarasya';
  const valid = /^[0-9]{4,24}$/.test(rawId);
  box.classList.toggle('aff-status-ok', valid);
  box.classList.toggle('aff-status-warn', !valid);
  if (valid) {
    const sampleUrl = wrapShopeeAffiliateUrl(
      'https://shopee.co.id/search?keyword=iQOO%2016%205G%20official',
      rawId,
      `${subPrefix}-test`,
      { defaultSubId: subPrefix }
    );
    box.innerHTML = `<div class="aff-status-row">
      <span><strong>Aktif</strong> — Semua link shopee.co.id otomatis dibungkus ke <code>s.shopee.co.id/an_redir</code> (link pendek manual tetap utuh).</span>
      <a class="aff-test-link" href="${esc(sampleUrl)}" target="_blank" rel="sponsored nofollow noopener noreferrer">Tes Link Shopee &rarr;</a>
    </div>`;
  } else if (rawId) {
    box.textContent = 'Format belum valid — Shopee Affiliate ID wajib berupa 4–24 digit angka dari portal affiliate.shopee.co.id.';
  } else {
    box.textContent = 'Belum Terhubung — Masukkan ID angka Shopee Affiliate Anda agar semua tombol Cek Shopee otomatis membawa komisi Anda.';
  }
}

function hydrateSiteForm() {
  const s = state.siteSettings;
  const setVal = (id, v) => {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = String(v ?? '');
  };
  setVal('site-shopee-aff-id', s.shopeeAffiliateId);
  setVal('site-title', s.siteTitle);
  setVal('site-tagline', s.tagline);
  setVal('site-footer-text', s.footerText);
  setVal('site-notice', s.noticeText);
  setVal('site-disclosure', s.disclosureText);
  setVal('site-subid', s.defaultSubId);
  setVal('site-banner-text', s.bannerText);
  setVal('site-banner-url', s.bannerUrl);
  const bChk = $('site-banner-enabled');
  if (bChk && document.activeElement !== bChk) bChk.checked = Boolean(s.bannerEnabled);
  renderShopeeAffStatus();
}

function renderSeoPreview() {
  const descVal = ($('seo-meta-desc')?.value ?? state.seoSettings.metaDescription ?? '').trim();
  const tplVal = ($('seo-title-template')?.value ?? state.seoSettings.titleTemplate ?? DEFAULT_SEO_SETTINGS.titleTemplate).trim();
  const counter = $('seo-desc-counter');
  if (counter) {
    const len = descVal.length;
    counter.textContent = `${len} / 160`;
    counter.classList.toggle('is-ok', len >= 120 && len <= 160);
    counter.classList.toggle('is-warn', len > 0 && (len < 120 || len > 160));
  }
  const preview = $('seo-serp-preview');
  if (!preview) return;
  const sample = state.staticArticles[0] || {
    slug: 'iqoo-16',
    productName: 'iQOO 16',
    brand: 'iQOO',
    category: $('art-category')?.options?.[0]?.value || '',
    tldr: descVal || DEFAULT_SEO_SETTINGS.metaDescription,
  };
  const renderedTitle = (tplVal || DEFAULT_SEO_SETTINGS.titleTemplate)
    .replace(/\{product\}/g, sample.productName || 'Gadget')
    .replace(/\{brand\}/g, sample.brand || 'Brand')
    .replace(/\{category\}/g, getCategoryLabel(sample.category))
    .replace(/\{site\}/g, 'Tasya Farasya');
  const titleEl = preview.querySelector('.serp-title');
  const urlEl = preview.querySelector('.serp-url');
  const descEl = preview.querySelector('.serp-desc');
  if (urlEl) urlEl.textContent = `https://tasyafarasya.web.app › review › ${sample.slug || 'beauty'}`;
  if (titleEl) titleEl.textContent = renderedTitle;
  if (descEl) descEl.textContent = (descVal || DEFAULT_SEO_SETTINGS.metaDescription).slice(0, 165);
}

function hydrateSeoForm() {
  const s = state.seoSettings || DEFAULT_SEO_SETTINGS;
  const setVal = (id, v) => {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = String(v ?? '');
  };
  const setChk = (id, v) => {
    const el = $(id);
    if (el && document.activeElement !== el) el.checked = Boolean(v);
  };
  setVal('seo-meta-desc', s.metaDescription);
  setVal('seo-title-template', s.titleTemplate);
  setVal('seo-gsc-token', s.googleSiteVerification);
  setVal('seo-bing-token', s.bingSiteVerification);
  setVal('seo-og-image', s.defaultOgImage);
  setVal('seo-twitter-handle', s.twitterHandle);
  setVal('seo-max-image-preview', s.robotsMaxImagePreview || 'large');
  setChk('seo-robots-index', s.robotsIndex !== false);
  setVal('seo-org-sameas', Array.isArray(s.orgSameAs) ? s.orgSameAs.join('\n') : '');
  setVal('seo-ai-search-bots', s.aiSearchBotsPolicy === 'disallow' ? 'disallow' : 'allow');
  setVal('seo-ai-training-bots', s.aiTrainingBotsPolicy === 'disallow' ? 'disallow' : 'allow');
  setVal('seo-llms-max', s.llmsMaxArticles || 50);
  setChk('seo-llms-enabled', s.llmsEnabled !== false);
  setVal('seo-llms-summary', s.llmsSummary);
  setVal('seo-llms-guidance', s.llmsGuidance);
  setChk('seo-faq-schema', s.faqSchemaEnabled !== false);
  setChk('seo-speakable-schema', s.speakableSchemaEnabled !== false);
  setChk('seo-llms-qa', s.keyTakeawaysInLlms !== false);
  renderSeoPreview();
}

async function saveSeoSettings(payload) {
  try {
    await setDoc(doc(db, 'site_settings', 'seo'), {
      ...payload,
      updatedAt: serverTimestamp(),
    });
    state.seoSettings = { ...payload };
    renderSeoPreview();
    toast('Pengaturan SEO & AI tersimpan.');
  } catch (err) {
    handleFirestoreError(err, 'write', 'site_settings/seo');
  }
}

function activateManageTab(tabId) {
  const tabs = Array.from(document.querySelectorAll('[data-manage-tab]'));
  const panels = Array.from(document.querySelectorAll('[data-manage-panel]'));
  tabs.forEach((t) => {
    const active = t.id === tabId;
    t.setAttribute('aria-selected', String(active));
    t.tabIndex = active ? 0 : -1;
  });
  panels.forEach((p) => {
    const active = p.getAttribute('aria-labelledby') === tabId;
    if (active) p.removeAttribute('hidden');
    else p.hidden = 'until-found';
  });
  if (tabId === 'mtab-auto' && !state.autoRunsLoaded) {
    fetchWorkflowRuns({ silent: true });
  }
}

function resetEditorForm() {
  state.editingSlug = null;
  state.editingSource = 'manual';
  const form = $('article-form');
  form?.reset();
  if ($('art-video-date')) $('art-video-date').value = todayWib();
  if ($('art-score')) $('art-score').value = '8.5';
  if ($('art-status')) $('art-status').value = 'publish';
  if ($('art-seller')) $('art-seller').value = 'Shopee Mall';
  if ($('art-submit-btn')) $('art-submit-btn').textContent = 'Posting Sekarang';
  if ($('art-cancel-btn')) $('art-cancel-btn').hidden = true;
  if ($('editor-heading')) $('editor-heading').textContent = 'Buat Artikel Manual';
  if ($('art-slug')) $('art-slug').readOnly = false;
  if ($('art-published-link')) $('art-published-link').hidden = true;
}

function loadIntoEditor(slug) {
  const a = mergedArticlesList().find((x) => x.slug === slug);
  if (!a) return;
  state.editingSlug = a.slug;
  state.editingSource = a.source || 'seed';
  setMode('manage');
  activateManageTab('mtab-write');

  $('art-yt-url').value = a.youtubeUrl || '';
  $('art-yt-title').value = a.youtubeTitle || '';
  $('art-product').value = a.productName || '';
  $('art-slug').value = a.slug;
  $('art-slug').readOnly = true;
  $('art-title').value = a.title || '';
  $('art-brand').value = a.brand || '';
  const catSel = $('art-category');
  const catVal = a.category || catSel?.options?.[0]?.value || '';
  if (catSel && catVal && !Array.from(catSel.options).some((o) => o.value === catVal)) {
    const opt = document.createElement('option');
    opt.value = catVal;
    opt.textContent = catVal;
    catSel.appendChild(opt);
  }
  if (catSel) catSel.value = catVal;
  $('art-price').value = String(a.priceIdr || 0);
  $('art-score').value = String(a.score ?? 8.5);
  $('art-badge').value = a.verdictBadge || '';
  $('art-seller').value = a.sellerTier || 'Shopee Mall';
  $('art-image').value = a.image || '';
  $('art-image-alt').value = a.imageAlt || '';
  $('art-video-date').value = a.videoDate || todayWib();
  $('art-affiliate').value = a.affiliateUrl || '';
  $('art-subid').value = a.subId || '';
  $('art-tldr').value = a.tldr || '';
  $('art-highlights').value = Array.isArray(a.highlights) ? a.highlights.join('\n') : '';
  $('art-pros').value = Array.isArray(a.pros) ? a.pros.join('\n') : '';
  $('art-cons').value = Array.isArray(a.cons) ? a.cons.join('\n') : '';
  $('art-buyif').value = a.buyIf || '';
  $('art-skipif').value = a.skipIf || '';
  $('art-status').value = a.status || 'publish';

  $('editor-heading').textContent = `Edit: ${a.productName || a.slug}`;
  $('art-submit-btn').textContent = 'Simpan Perubahan';
  $('art-cancel-btn').hidden = false;
  $('art-published-link').hidden = true;
  toast(`Memuat "${a.productName}"`);
}

function openConfirm(title, message, onConfirm) {
  state.pendingConfirm = onConfirm;
  $('confirm-title').textContent = title;
  $('confirm-msg').textContent = message;
  $('confirm-dialog').showModal();
}

async function saveSiteSettingsPatch(patch, successMsg = 'Pengaturan situs tersimpan.') {
  const merged = {
    ...DEFAULT_SITE_SETTINGS,
    ...state.siteSettings,
    ...patch,
  };
  const rawTitle = String(merged.siteTitle ?? DEFAULT_SITE_SETTINGS.siteTitle).trim().slice(0, 160);
  const next = {
    siteTitle: rawTitle.length >= 3 ? rawTitle : DEFAULT_SITE_SETTINGS.siteTitle,
    tagline: String(merged.tagline ?? ''),
    footerText: String(merged.footerText ?? '').trim().slice(0, 240),
    noticeText: String(merged.noticeText ?? ''),
    disclosureText: String(merged.disclosureText ?? ''),
    bannerEnabled: Boolean(merged.bannerEnabled),
    bannerText: String(merged.bannerText ?? ''),
    bannerUrl: String(merged.bannerUrl ?? ''),
    defaultSubId: String(merged.defaultSubId || DEFAULT_SITE_SETTINGS.defaultSubId),
    shopeeAffiliateId: String(merged.shopeeAffiliateId ?? '').trim(),
    autoPublishEnabled: merged.autoPublishEnabled !== false,
    autoBatchSize: Math.min(25, Math.max(1, Math.round(Number(merged.autoBatchSize) || 10))),
    autoSkipNonReview: merged.autoSkipNonReview !== false,
    hiddenSlugs: Array.isArray(merged.hiddenSlugs) ? merged.hiddenSlugs : [],
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'site_settings', 'general'), next);
    toast(successMsg);
  } catch (err) {
    handleFirestoreError(err, 'write', 'site_settings/general');
  }
}

function promptDeleteArticle(slug) {
  const art = mergedArticlesList().find((x) => x.slug === slug);
  openConfirm(
    'Hapus Artikel',
    `Hapus "${art?.productName || slug}" dari tampilan situs publik?`,
    async () => {
      try {
        if (state.fsArticles.has(slug)) {
          await deleteDoc(doc(db, 'articles', slug));
        }
        const isStatic = state.staticArticles.some((x) => x.slug === slug);
        if (isStatic) {
          const existingHidden = state.siteSettings.hiddenSlugs || [];
          if (!existingHidden.includes(slug) && existingHidden.length >= 50) {
            showAlert('Batas 50 artikel statis tersembunyi tercapai. Hapus permanen melalui repository GitHub.');
            return;
          }
          const nextHidden = Array.from(new Set([...existingHidden, slug]));
          await saveSiteSettingsPatch({ hiddenSlugs: nextHidden }, 'Artikel disembunyikan.');
        } else {
          toast('Artikel dihapus.');
        }
      } catch (err) {
        handleFirestoreError(err, 'delete', `articles/${slug}`);
      }
    }
  );
}

function promptResetStats() {
  if (!state.events.length) {
    toast('Tidak ada data statistik.');
    return;
  }
  openConfirm(
    'Reset Statistik',
    `Hapus seluruh ${state.events.length} event statistik yang tersimpan? Tindakan ini tidak bisa dibatalkan.`,
    async () => {
      try {
        for (let i = 0; i < state.events.length; i += 400) {
          const batch = writeBatch(db);
          for (const ev of state.events.slice(i, i + 400)) {
            batch.delete(doc(db, 'telemetry_events', ev.id));
          }
          await batch.commit();
        }
        toast('Statistik berhasil direset.');
      } catch (err) {
        handleFirestoreError(err, 'delete', 'telemetry_events');
      }
    }
  );
}

function exportCsv() {
  const filtered = filterEventsByRange(state.events, state.rangeDays);
  const escCsv = (v) => { const str = String(v ?? ''); const safe = /^[=+\-@]/.test(str) ? `'${str}` : str; return `"${safe.replace(/"/g, '""')}"`; };
  const lines = [
    ['day', 'type', 'path', 'slug', 'subId', 'category', 'device', 'os', 'browser', 'country', 'region', 'tz', 'lang', 'screen', 'referrerHost', 'sessionHash'].join(','),
    ...filtered.map((ev) =>
      [eventWibDay(ev), ev.type, ev.path, ev.slug, ev.subId, ev.category, ev.device, ev.os || '', ev.browser || '', ev.country || '', ev.region || '', ev.tz || '', ev.lang || '', ev.screen || '', ev.referrerHost, ev.sessionHash]
        .map(escCsv)
        .join(',')
    ),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tasyafarasya-statistik-${todayWib()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('CSV diunduh.');
}

function initFormAriaSync() {
  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };
  const flagged = new WeakSet();
  const syncAria = (el) => {
    if (!el?.matches?.('input, select, textarea')) return;
    let invalid = false;
    try { invalid = el.matches(':user-invalid'); } catch { invalid = el.classList.contains('user-invalid-fallback'); }
    if (invalid) {
      el.setAttribute('aria-invalid', 'true');
      linkError(el, true);
      flagged.add(el);
    } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      linkError(el, false);
      flagged.delete(el);
    }
  };
  document.querySelectorAll('#manage-view input, #manage-view select, #manage-view textarea').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });
  document.addEventListener('blur', (e) => syncAria(e.target), true);
  document.addEventListener('input', (e) => {
    if (e.target?.hasAttribute?.('aria-invalid')) syncAria(e.target);
  });
  document.addEventListener('invalid', (e) => syncAria(e.target), true);
  document.addEventListener('reset', (e) => {
    setTimeout(() => Array.from(e.target.elements || []).forEach(syncAria));
  }, true);
}

function attachAdminListeners() {
  detachListeners();

  state.unsubEvents = onSnapshot(
    query(collection(db, 'telemetry_events'), orderBy('createdAt', 'desc'), limit(MAX_EVENTS_FETCH)),
    (snap) => {
      showAlert('');
      state.events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderStats();
    },
    (err) => handleFirestoreError(err, 'list', 'telemetry_events')
  );

  state.unsubArticles = onSnapshot(
    collection(db, 'articles'),
    (snap) => {
      const next = new Map();
      snap.docs.forEach((d) => next.set(d.id, d.data()));
      state.fsArticles = next;
      renderStats();
      renderManageArticles();
    },
    (err) => handleFirestoreError(err, 'list', 'articles')
  );

  state.unsubSite = onSnapshot(
    doc(db, 'site_settings', 'general'),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        state.siteSettings = {
          siteTitle: typeof d.siteTitle === 'string' && d.siteTitle.trim() ? d.siteTitle.trim() : DEFAULT_SITE_SETTINGS.siteTitle,
          tagline: typeof d.tagline === 'string' ? d.tagline : DEFAULT_SITE_SETTINGS.tagline,
          footerText: typeof d.footerText === 'string' ? d.footerText : DEFAULT_SITE_SETTINGS.footerText,
          noticeText: typeof d.noticeText === 'string' ? d.noticeText : DEFAULT_SITE_SETTINGS.noticeText,
          disclosureText: typeof d.disclosureText === 'string' ? d.disclosureText : DEFAULT_SITE_SETTINGS.disclosureText,
          bannerEnabled: Boolean(d.bannerEnabled),
          bannerText: typeof d.bannerText === 'string' ? d.bannerText : '',
          bannerUrl: typeof d.bannerUrl === 'string' ? d.bannerUrl : '',
          defaultSubId: typeof d.defaultSubId === 'string' ? d.defaultSubId : DEFAULT_SITE_SETTINGS.defaultSubId,
          shopeeAffiliateId: typeof d.shopeeAffiliateId === 'string' ? d.shopeeAffiliateId : '',
          autoPublishEnabled: d.autoPublishEnabled !== false,
          autoBatchSize:
            Number.isFinite(Number.parseInt(String(d.autoBatchSize ?? ''), 10)) &&
            Number.parseInt(String(d.autoBatchSize ?? ''), 10) >= 1
              ? Math.min(25, Number.parseInt(String(d.autoBatchSize ?? ''), 10))
              : 10,
          autoSkipNonReview: d.autoSkipNonReview !== false,
          hiddenSlugs: Array.isArray(d.hiddenSlugs) ? d.hiddenSlugs : [],
        };
      }
      hydrateSiteForm();
      renderAutoPanel();
      renderAutoLogs();
      renderManageArticles();
      renderStats();
    },
    (err) => handleFirestoreError(err, 'get', 'site_settings/general')
  );

  state.unsubSeo = onSnapshot(
    doc(db, 'site_settings', 'seo'),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        state.seoSettings = {
          metaDescription: typeof d.metaDescription === 'string' ? d.metaDescription : DEFAULT_SEO_SETTINGS.metaDescription,
          titleTemplate:
            typeof d.titleTemplate === 'string' && d.titleTemplate.trim().length >= 5
              ? d.titleTemplate.trim()
              : DEFAULT_SEO_SETTINGS.titleTemplate,
          googleSiteVerification: typeof d.googleSiteVerification === 'string' ? d.googleSiteVerification : '',
          bingSiteVerification: typeof d.bingSiteVerification === 'string' ? d.bingSiteVerification : '',
          defaultOgImage: typeof d.defaultOgImage === 'string' ? d.defaultOgImage : '',
          twitterHandle: typeof d.twitterHandle === 'string' ? d.twitterHandle : '',
          robotsIndex: d.robotsIndex !== false,
          robotsMaxImagePreview: ['large', 'standard', 'none'].includes(d.robotsMaxImagePreview)
            ? d.robotsMaxImagePreview
            : 'large',
          orgSameAs: Array.isArray(d.orgSameAs) ? d.orgSameAs.filter((u) => typeof u === 'string') : [],
          aiSearchBotsPolicy: d.aiSearchBotsPolicy === 'disallow' ? 'disallow' : 'allow',
          aiTrainingBotsPolicy: d.aiTrainingBotsPolicy === 'disallow' ? 'disallow' : 'allow',
          llmsEnabled: d.llmsEnabled !== false,
          llmsSummary: typeof d.llmsSummary === 'string' ? d.llmsSummary : '',
          llmsGuidance: typeof d.llmsGuidance === 'string' ? d.llmsGuidance : DEFAULT_SEO_SETTINGS.llmsGuidance,
          llmsMaxArticles: Number.isFinite(Number(d.llmsMaxArticles))
            ? Math.min(200, Math.max(10, Math.round(Number(d.llmsMaxArticles))))
            : 50,
          faqSchemaEnabled: d.faqSchemaEnabled !== false,
          speakableSchemaEnabled: d.speakableSchemaEnabled !== false,
          keyTakeawaysInLlms: d.keyTakeawaysInLlms !== false,
        };
      }
      hydrateSeoForm();
    },
    (err) => {
      console.warn('site_settings/seo listener skipped:', err?.message || err);
      hydrateSeoForm();
    }
  );
}

async function loadLocalData() {
  try {
    const [ar, sr] = await Promise.all([
      fetch('/data/articles.json'),
      fetch('/data/scheduler-status.json'),
    ]);
    if (ar.ok) {
      const j = await ar.json();
      state.staticArticles = Array.isArray(j.articles) ? j.articles : [];
    }
    if (sr.ok) state.schedulerStatus = await sr.json();
  } catch {}
}

function wireControls() {
  if (window.self !== window.top) {
    showAuthFallback('Pratinjau tersemat dapat memblokir popup Google Sign-In. Buka di tab browser baru untuk login.');
  }

  $('google-login-btn')?.addEventListener('click', async () => {
    showAlert('');
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err) {
      const code = err?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain'
      ) {
        showAuthFallback(
          code === 'auth/unauthorized-domain'
            ? 'Domain belum terotorisasi. Coba lagi beberapa saat di tasyafarasya.web.app/dashboard.'
            : 'Popup login diblokir atau ditutup. Buka di tab browser baru untuk login.'
        );
      } else {
        showAlert(`Login gagal: ${err?.message || code || 'Error tidak diketahui'}`);
      }
    }
  });

  const doLogout = async () => {
    detachListeners();
    state.events = [];
    state.fsArticles = new Map();
    await signOut(auth);
  };
  $('logout-btn')?.addEventListener('click', doLogout);
  $('denied-logout-btn')?.addEventListener('click', doLogout);

  document.querySelectorAll('[data-mode-btn]').forEach((btn) =>
    btn.addEventListener('click', () => setMode(btn.dataset.modeBtn, { resetStatsView: true, pushHash: true }))
  );

  $('open-articles-stats-btn')?.addEventListener('click', (e) => {
    e.preventDefault();
    setStatsView('articles', { pushHash: true });
  });
  $('open-devices-stats-btn')?.addEventListener('click', (e) => {
    e.preventDefault();
    setStatsView('devices', { pushHash: true });
  });
  document.querySelectorAll('[data-stats-back]').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      setStatsView('overview', { pushHash: true });
    });
  });
  $('art-stats-search')?.addEventListener('input', (e) => {
    state.artStatsFilter = e.target.value;
    if (isAuthorizedAdmin(state.user)) renderStats();
  });
  $('art-stats-cat')?.addEventListener('change', (e) => {
    state.artStatsCategory = e.target.value || 'all';
    if (isAuthorizedAdmin(state.user)) renderStats();
  });
  setupSortableTable($('articles-stats-table'), $('art-stats-sort-status'));
  const onNavHash = () => { if (isAuthorizedAdmin(state.user)) applyRouteFromHash(); };
  window.addEventListener('hashchange', onNavHash);
  window.addEventListener('popstate', onNavHash);

  document.querySelectorAll('[data-range-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.rangeDays = Number(btn.dataset.rangeDays);
      document.querySelectorAll('[data-range-days]').forEach((b) =>
        b.setAttribute('aria-pressed', String(b === btn))
      );
      renderStats();
    });
  });

  $('refresh-btn')?.addEventListener('click', () => {
    if (isAuthorizedAdmin(state.user)) {
      attachAdminListeners();
      loadLocalData().then(() => { renderAutoPanel(); renderAutoLogs(); renderManageArticles(); renderStats(); });
      toast('Diperbarui');
    }
  });

  // Manage sub-tabs
  const mTabs = Array.from(document.querySelectorAll('[data-manage-tab]'));
  mTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => activateManageTab(tab.id));
    tab.addEventListener('keydown', (e) => {
      let n = -1;
      if (e.key === 'ArrowRight') n = (idx + 1) % mTabs.length;
      else if (e.key === 'ArrowLeft') n = (idx - 1 + mTabs.length) % mTabs.length;
      if (n >= 0) { e.preventDefault(); activateManageTab(mTabs[n].id); mTabs[n].focus(); }
    });
  });

  // YouTube oEmbed quick fetch
  $('yt-fetch-btn')?.addEventListener('click', async () => {
    const url = $('art-yt-url').value.trim();
    const vid = extractYouTubeId(url);
    if (!vid) {
      showAlert('URL YouTube tidak valid.');
      return;
    }
    showAlert('');
    try {
      const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const oe = await res.json();
      const ytTitle = String(oe.title || '').trim();
      $('art-yt-title').value = ytTitle;
      const prod = ytTitle.replace(/^unboxing\s+/i, '').replace(/[!?.]{2,}/g, '').slice(0, 70);
      if (!$('art-product').value) $('art-product').value = prod;
      if (!$('art-title').value) $('art-title').value = `${prod}: Ringkasan Review & Harga`;
      if (!$('art-slug').value && !state.editingSlug) $('art-slug').value = sanitizeSlug(prod);
      if (!$('art-image').value) $('art-image').value = `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`;
      if (!$('art-image-alt').value) $('art-image-alt').value = `Thumbnail video YouTube: ${prod}`;
      if (!$('art-affiliate').value) $('art-affiliate').value = `https://shopee.co.id/search?keyword=${encodeURIComponent(prod)}`;
      if (!$('art-subid').value) $('art-subid').value = `${state.siteSettings.defaultSubId}_${sanitizeSlug(prod).replace(/-/g, '').slice(0, 12)}`;
      toast('Info video diambil.');
    } catch (err) {
      showAlert(`Gagal ambil info YouTube: ${err.message}`);
    }
  });

  $('art-product')?.addEventListener('input', () => {
    if (state.editingSlug) return;
    const prod = $('art-product').value.trim();
    if (!prod) return;
    if (!$('art-slug').dataset.manual) $('art-slug').value = sanitizeSlug(prod);
  });
  $('art-slug')?.addEventListener('input', () => {
    $('art-slug').dataset.manual = $('art-slug').value.trim() ? '1' : '';
  });
  $('art-cancel-btn')?.addEventListener('click', resetEditorForm);

  // Manual article publish / update
  $('article-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) { form.reportValidity(); return; }

    const slug = sanitizeSlug($('art-slug').value);
    if (!slug || slug.length < 2) {
      showAlert('Slug wajib minimal 2 karakter (huruf kecil, angka, tanda hubung).');
      return;
    }
    const affiliateUrl = $('art-affiliate').value.trim().replace(/^https:\/\//i, 'https://');
    if (!/^https:\/\//i.test(affiliateUrl)) {
      showAlert('Link affiliate wajib diawali https://');
      return;
    }
    const priceIdr = Math.round(Number($('art-price').value) || 0);
    const score = Math.min(10, Math.max(0, Number(Number($('art-score').value || 8.5).toFixed(1))));
    const linesOf = (id, max, len) =>
      String($(id).value || '')
        .split('\n')
        .map((x) => x.trim().slice(0, len))
        .filter(Boolean)
        .slice(0, max);

    const payload = {
      slug,
      title: $('art-title').value.trim().slice(0, 200),
      productName: $('art-product').value.trim().slice(0, 120),
      brand: ($('art-brand').value.trim() || 'Gadget').slice(0, 60),
      category: $('art-category').value,
      priceIdr: Math.max(0, Math.min(500000000, priceIdr)),
      priceLabel: formatPriceLabel(priceIdr),
      score,
      verdictBadge: $('art-badge').value.trim().slice(0, 40),
      sellerTier: $('art-seller').value,
      readTime: '2 mnt baca',
      videoDate: $('art-video-date').value || todayWib(),
      youtubeUrl: $('art-yt-url').value.trim().replace(/^https:\/\//i, 'https://').slice(0, 300),
      youtubeTitle: $('art-yt-title').value.trim().slice(0, 200),
      image: $('art-image').value.trim().replace(/^https:\/\//i, 'https://').slice(0, 500),
      imageAlt: ($('art-image-alt').value.trim() || $('art-product').value.trim()).slice(0, 240),
      affiliateUrl: affiliateUrl.slice(0, 1000),
      subId: $('art-subid').value.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80),
      tldr: $('art-tldr').value.trim().slice(0, 600),
      highlights: linesOf('art-highlights', 10, 280),
      pros: linesOf('art-pros', 8, 240),
      cons: linesOf('art-cons', 8, 240),
      buyIf: $('art-buyif').value.trim().slice(0, 300),
      skipIf: $('art-skipif').value.trim().slice(0, 300),
      status: $('art-status').value === 'draft' ? 'draft' : 'publish',
      source: state.editingSlug ? state.editingSource : 'manual',
      updatedAt: serverTimestamp(),
    };

    showAlert('');
    try {
      await setDoc(doc(db, 'articles', slug), payload);
      // Unhide if previously hidden
      if (payload.status === 'publish' && (state.siteSettings.hiddenSlugs || []).includes(slug)) {
        await saveSiteSettingsPatch({
          hiddenSlugs: state.siteSettings.hiddenSlugs.filter((x) => x !== slug),
        });
      }
      toast(state.editingSlug ? 'Perubahan disimpan.' : 'Artikel diposting!');
      const link = $('art-published-link');
      if (link) {
        link.href = `/review/${slug}`;
        link.textContent = `Lihat /review/${slug} →`;
        link.hidden = payload.status !== 'publish';
      }
      if (!state.editingSlug) {
        $('art-slug').dataset.manual = '';
      }
    } catch (err) {
      handleFirestoreError(err, 'write', `articles/${slug}`);
    }
  });

  // Article manager filter
  $('manage-art-search')?.addEventListener('input', (e) => {
    state.articleFilter = e.target.value;
    renderManageArticles();
  });

  // Auto-publisher toggles, batch size & manual cron
  $('auto-publish-toggle')?.addEventListener('change', (e) =>
    saveSiteSettingsPatch({ autoPublishEnabled: e.target.checked }, e.target.checked ? 'Auto-poster diaktifkan.' : 'Auto-poster dijeda.')
  );
  $('auto-skip-toggle')?.addEventListener('change', (e) =>
    saveSiteSettingsPatch({ autoSkipNonReview: e.target.checked }, 'Filter non-review diperbarui.')
  );
  $('auto-batch-size')?.addEventListener('input', updateManualCronBtnLabel);
  $('auto-batch-save-btn')?.addEventListener('click', () => {
    const n = readBatchInputValue();
    if (!n) {
      showAlert('Jumlah artikel per jam harus angka bulat antara 1 sampai 25.');
      return;
    }
    showAlert('');
    saveSiteSettingsPatch({ autoBatchSize: n }, `Target auto-poster diubah menjadi ${n} artikel/jam.`);
  });
  $('manual-cron-btn')?.addEventListener('click', triggerManualCron);
  $('check-runs-btn')?.addEventListener('click', () => {
    showAlert('');
    fetchWorkflowRuns({ silent: false });
  });
  $('gh-pat-save-btn')?.addEventListener('click', () => {
    const input = $('gh-pat-input');
    const val = (input?.value || '').trim();
    if (!val) {
      showAlert('Masukkan token GitHub terlebih dahulu.');
      return;
    }
    showAlert('');
    setGhToken(val);
    if (input) input.value = '';
    updateGhTokenUi();
    toast('Token disimpan di browser ini.');
    verifyGhToken(val);
    fetchWorkflowRuns({ silent: true });
  });
  $('gh-pat-clear-btn')?.addEventListener('click', () => {
    setGhToken('');
    const input = $('gh-pat-input');
    if (input) input.value = '';
    const msgEl = $('gh-token-verify-msg');
    if (msgEl) { msgEl.textContent = ''; msgEl.hidden = true; }
    updateGhTokenUi();
    toast('Token dihapus.');
  });

  // Auto-posting log filter tabs & refresh
  document.querySelectorAll('[data-auto-log-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.autoLogTab = btn.dataset.autoLogTab || 'runs';
      renderAutoLogs();
    });
  });
  $('auto-logs-refresh-btn')?.addEventListener('click', async () => {
    showAlert('');
    await Promise.all([refreshSchedulerData(), fetchWorkflowRuns({ silent: false })]);
    toast('Log diperbarui.');
  });

  // SEO & AI Answers form
  $('seo-meta-desc')?.addEventListener('input', renderSeoPreview);
  $('seo-title-template')?.addEventListener('input', renderSeoPreview);
  $('seo-goto-auto-btn')?.addEventListener('click', () => activateManageTab('mtab-auto'));
  $('seo-reset-btn')?.addEventListener('click', () => {
    state.seoSettings = { ...DEFAULT_SEO_SETTINGS };
    hydrateSeoForm();
    toast('Default dimuat ke form — klik Simpan untuk menerapkan.');
  });
  $('seo-settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) { form.reportValidity(); return; }

    const titleTemplate = $('seo-title-template').value.trim().slice(0, 120);
    if (titleTemplate.length < 5) {
      showAlert('Template judul review minimal 5 karakter.');
      return;
    }
    const rawOg = $('seo-og-image').value.trim().slice(0, 400);
    if (rawOg && !/^https:\/\//i.test(rawOg) && !/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(rawOg)) {
      showAlert('Default OG Image harus berupa URL https:// atau nama file lokal (mis. iqoo-16.webp).');
      return;
    }
    const rawTw = $('seo-twitter-handle').value.trim().replace(/\s+/g, '').slice(0, 40);
    if (rawTw && !/^@?[A-Za-z0-9_]{1,30}$/.test(rawTw)) {
      showAlert('Format Handle X/Twitter tidak valid (contoh: @tasyafarasya25).');
      return;
    }
    const sameAsLines = String($('seo-org-sameas').value || '')
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    const badSameAs = sameAsLines.find((u) => !/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i.test(u) || u.length > 300);
    if (badSameAs) {
      showAlert(`URL sameAs tidak valid (wajib https://, maks. 300 karakter): ${badSameAs}`);
      return;
    }
    if (sameAsLines.length > 8) {
      showAlert('Maksimal 8 URL profil resmi (sameAs).');
      return;
    }
    const llmsMaxRaw = Number.parseInt(String($('seo-llms-max').value || '50'), 10);
    if (!Number.isFinite(llmsMaxRaw) || llmsMaxRaw < 10 || llmsMaxRaw > 200) {
      showAlert('Maks. artikel di /llms.txt harus antara 10 sampai 200.');
      return;
    }
    const gsc = $('seo-gsc-token').value.trim();
    const bing = $('seo-bing-token').value.trim();
    if (!/^[A-Za-z0-9._-]{0,120}$/.test(gsc) || !/^[A-Za-z0-9._-]{0,120}$/.test(bing)) {
      showAlert('Token verifikasi hanya boleh huruf, angka, titik, underscore, atau tanda hubung.');
      return;
    }

    showAlert('');
    await saveSeoSettings({
      metaDescription: $('seo-meta-desc').value.trim().slice(0, 320),
      titleTemplate,
      googleSiteVerification: gsc,
      bingSiteVerification: bing,
      defaultOgImage: rawOg,
      twitterHandle: rawTw ? (rawTw.startsWith('@') ? rawTw : `@${rawTw}`) : '',
      robotsIndex: Boolean($('seo-robots-index').checked),
      robotsMaxImagePreview: ['large', 'standard', 'none'].includes($('seo-max-image-preview').value)
        ? $('seo-max-image-preview').value
        : 'large',
      orgSameAs: Array.from(new Set(sameAsLines)).slice(0, 8),
      aiSearchBotsPolicy: $('seo-ai-search-bots').value === 'disallow' ? 'disallow' : 'allow',
      aiTrainingBotsPolicy: $('seo-ai-training-bots').value === 'disallow' ? 'disallow' : 'allow',
      llmsEnabled: Boolean($('seo-llms-enabled').checked),
      llmsSummary: $('seo-llms-summary').value.trim().slice(0, 500),
      llmsGuidance: $('seo-llms-guidance').value.trim().slice(0, 600),
      llmsMaxArticles: llmsMaxRaw,
      faqSchemaEnabled: Boolean($('seo-faq-schema').checked),
      speakableSchemaEnabled: Boolean($('seo-speakable-schema').checked),
      keyTakeawaysInLlms: Boolean($('seo-llms-qa').checked),
    });
  });

  // Live Shopee Affiliate ID preview
  $('site-shopee-aff-id')?.addEventListener('input', renderShopeeAffStatus);
  $('site-subid')?.addEventListener('input', renderShopeeAffStatus);

  // Site settings form
  $('site-settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bUrl = $('site-banner-url').value.trim().replace(/^https:\/\//i, 'https://');
    if (bUrl && !/^https:\/\//i.test(bUrl)) {
      showAlert('URL banner wajib diawali https:// atau dikosongkan.');
      return;
    }
    const subId = $('site-subid').value.trim();
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(subId)) {
      showAlert('Default Sub ID hanya boleh huruf, angka, _ dan - (1–40 karakter).');
      return;
    }
    const shopeeAffiliateId = $('site-shopee-aff-id').value.trim();
    if (shopeeAffiliateId && !/^[0-9]{4,24}$/.test(shopeeAffiliateId)) {
      showAlert('Shopee Affiliate ID wajib berupa 4–24 digit angka, atau dikosongkan.');
      return;
    }
    const siteTitle = $('site-title').value.trim().slice(0, 160);
    if (siteTitle.length < 3) {
      showAlert('Title web wajib diisi minimal 3 karakter (maks. 160).');
      return;
    }
    showAlert('');
    await saveSiteSettingsPatch(
      {
        siteTitle,
        tagline: $('site-tagline').value.trim().slice(0, 240),
        footerText: $('site-footer-text').value.trim().slice(0, 240),
        noticeText: $('site-notice').value.trim().slice(0, 240),
        disclosureText: $('site-disclosure').value.trim().slice(0, 500),
        defaultSubId: subId,
        shopeeAffiliateId,
        bannerEnabled: Boolean($('site-banner-enabled').checked),
        bannerText: $('site-banner-text').value.trim().slice(0, 200),
        bannerUrl: bUrl.slice(0, 400),
      },
      shopeeAffiliateId
        ? 'Tersimpan! Shopee Affiliate otomatis aktif.'
        : 'Pengaturan situs tersimpan.'
    );
  });

  $('export-csv-btn')?.addEventListener('click', exportCsv);
  $('open-reset-btn')?.addEventListener('click', promptResetStats);

  // Shared confirmation dialog
  const confirmDialog = $('confirm-dialog');
  confirmDialog?.addEventListener('close', () => {
    const val = confirmDialog.returnValue;
    confirmDialog.returnValue = '';
    const fn = state.pendingConfirm;
    state.pendingConfirm = null;
    if (val === 'confirm' && typeof fn === 'function') fn();
  });
  if (confirmDialog && !('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (ev, el) => {
      const r = el.getBoundingClientRect();
      return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
    };
    let downOut = false;
    confirmDialog.addEventListener('pointerdown', (ev) => { downOut = outside(ev, confirmDialog); });
    confirmDialog.addEventListener('pointerup', (ev) => { if (downOut && outside(ev, confirmDialog)) confirmDialog.close(); });
  }

  initFormAriaSync();
}

async function init() {
  wireControls();
  resetEditorForm();
  await loadLocalData();
  renderAutoPanel();
  renderAutoLogs();
  hydrateSeoForm();
  renderManageArticles();

  onAuthStateChanged(auth, (user) => {
    state.user = user;
    detachListeners();
    showAlert('');

    if (!user) {
      switchAuthScreen('auth');
      return;
    }
    if (!isAuthorizedAdmin(user)) {
      const emailEl = $('denied-email');
      if (emailEl) emailEl.textContent = user.email || '(tanpa email)';
      switchAuthScreen('denied');
      return;
    }
    applyRouteFromHash();
    switchAuthScreen('app');
    renderStats();
    renderManageArticles();
    renderAutoPanel();
    renderAutoLogs();
    hydrateSeoForm();
    attachAdminListeners();
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
