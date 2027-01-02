import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  cleanShopeeOriginUrl,
  formatShopeeSubId,
  normalizeSeoSettings,
  validateProductCompliance,
  wrapShopeeAffiliateUrl,
} from './sync.mjs';
import {
  appendRunLog,
  classifyArticleCategory,
  classifyVideoEligibility,
  extractProductNameFromDescription,
  formatIsoDateWib,
  getGeminiCascade,
  isDailyQuotaError,
  isQuotaOrRateLimitError,
  parseEnglishDateToIso,
  parseJsonFromModelOutput,
  parseRelativeDateWib,
  resolveTriggerMeta,
  cleanProductLinkLabel,
  extractMultiProductsFromText,
  extractShopeeCandidates,
  selectBestShopeeCandidate,
} from './auto-publish-tasyafarasya.mjs';
import { buildIcoFromPng, buildRobotsTxt, formatReviewTitle, resolveActiveCategories, resolveSiteMeta } from './build.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DATA_DIR = path.join(ROOT_DIR, 'data');

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

function testCompliance() {
  const ok = {
    slug: 'poco-f9-ultra',
    productName: 'POCO F9 Ultra',
    title: 'POCO F9 Ultra Review',
    category: 'flagship',
    brand: 'POCO',
    sellerTier: 'Shopee Mall',
    affiliateUrl: 'https://s.shopee.co.id/test123',
    tldr: 'Speaker mantap dan layar 185Hz.',
    status: 'publish',
  };
  assert.equal(validateProductCompliance(ok).valid, true, 'Produk Mall valid harus lolos');

  const badCases = [
    { ...ok, productName: 'Vape Mod X' },
    { ...ok, productName: 'Rokok Elektrik Pod' },
    { ...ok, productName: 'Susu Formula Bayi' },
    { ...ok, productName: 'iPhone Replika Supercopy' },
    { ...ok, sellerTier: 'Toko Biasa' },
    { ...ok, affiliateUrl: 'http://shopee.co.id/insecure' },
    { ...ok, status: 'draft' },
  ];
  for (const c of badCases) {
    assert.equal(validateProductCompliance(c).valid, false, `Harus menolak "${c.productName}" / "${c.sellerTier}" / "${c.status}"`);
  }
  console.log(`[verify] OK: Unit test kepatuhan Shopee (${badCases.length + 1} skenario)`);
}

function testAffiliateWrapping() {
  const baseSearch = 'https://shopee.co.id/search?keyword=iQOO%2016%205G%20official';
  const wrapped = wrapShopeeAffiliateUrl(baseSearch, '11301234567', 'webapp_gadgetku_flagship_iqoo16');
  const parsed = new URL(wrapped);
  assert.equal(parsed.origin + parsed.pathname, 'https://s.shopee.co.id/an_redir');
  assert.equal(parsed.searchParams.get('affiliate_id'), '11301234567');
  assert.equal(parsed.searchParams.get('sub_id'), 'webapp_gadgetku_flagship_iqoo16');
  assert.equal(parsed.searchParams.get('origin_link'), baseSearch);

  const dirty = 'https://shopee.co.id/search?keyword=POCO&utm_source=fb&utm_medium=cpc&gads_t_sig=xyz&sp_atk=abc&xptdk=123';
  const cleanedWrapped = new URL(wrapShopeeAffiliateUrl(dirty, '11301234567', 'sub_a'));
  const cleanOrigin = new URL(cleanedWrapped.searchParams.get('origin_link'));
  assert.equal(cleanOrigin.searchParams.get('keyword'), 'POCO');
  for (const badKey of ['utm_source', 'utm_medium', 'gads_t_sig', 'sp_atk', 'xptdk']) {
    assert.equal(cleanOrigin.searchParams.has(badKey), false, `Harus hapus param ${badKey}`);
  }

  for (const untouched of ['https://s.shopee.co.id/7pABC123', 'https://shope.ee/xyz', 'https://invol.co/abc']) {
    assert.equal(wrapShopeeAffiliateUrl(untouched, '11301234567', 'sub_a'), untouched, `Harus biarkan utuh: ${untouched}`);
  }

  const rewrapped = wrapShopeeAffiliateUrl(wrapped, '11999888777', 'webapp_gadgetku_flagship_iqoo16');
  const reParsed = new URL(rewrapped);
  assert.equal(reParsed.searchParams.get('affiliate_id'), '11999888777');
  assert.equal(reParsed.searchParams.get('origin_link'), baseSearch, 'Tidak boleh double-encode origin_link');

  assert.equal(wrapShopeeAffiliateUrl(baseSearch, '', 'sub_a'), baseSearch);
  assert.equal(wrapShopeeAffiliateUrl(baseSearch, 'abc123', 'sub_a'), baseSearch);

  assert.equal(formatShopeeSubId('a!-b-c-d-e-f'), 'a-b-c-d-e');
  console.log('[verify] OK: Unit test pembungkusan Shopee an_redir (7 skenario)');
}

function testVideoDateParsing() {
  assert.equal(formatIsoDateWib('2026-12-26T18:30:00+00:00'), '2026-12-27', 'Harus konversi UTC ke tanggal WIB (+7)');
  assert.equal(parseEnglishDateToIso('Sep 15, 2026'), '2026-09-15');
  assert.equal(parseEnglishDateToIso('Premiered Oct 3, 2026'), '2026-10-03');
  assert.equal(parseEnglishDateToIso('Streamed live on Aug 18, 2026'), '2026-08-18');
  const fixedNow = Date.parse('2026-12-29T00:00:00Z');
  assert.equal(parseRelativeDateWib('2 bln lalu', fixedNow), '2026-10-30');
  assert.notEqual(parseRelativeDateWib('3 bln lalu', fixedNow), '2026-12-29');
  assert.notEqual(parseRelativeDateWib('1 thn lalu', fixedNow), '2026-12-29');
  assert.notEqual(parseRelativeDateWib('2 mgg lalu', fixedNow), '2026-12-29');
  assert.equal(parseEnglishDateToIso('12 Nov 2026'), '2026-11-12');
  assert.equal(parseEnglishDateToIso('21 Agu 2026'), '2026-08-21');
  assert.equal(parseEnglishDateToIso('Telah tayang perdana pada 24 Des 2023'), '2023-12-24');
  console.log('[verify] OK: Unit test parsing tanggal YouTube WIB (8 skenario)');
}

function testShopeeCleaningAndExtraction() {
  // cleanShopeeOriginUrl: strip creator tracking params + normalize universal-link, opaanlp & stray ?/
  const dirtyUniv = 'https://shopee.co.id/universal-link/product/1568183210/49272345069?mmp_pid=an_999&d_id=abc&smtt=0.1&deep_and_web=1&extraParams=%7B%7D&utm_source=yt&gads_t_sig=xyz';
  assert.equal(cleanShopeeOriginUrl(dirtyUniv), 'https://shopee.co.id/product/1568183210/49272345069', 'Harus bersihkan param pelacak & universal-link');
  const dirtyOpa = 'https://shopee.co.id/opaanlp/377464282/48769235674?__mobile__=1&exp_group=rollout&gads_t_sig=xyz';
  assert.equal(cleanShopeeOriginUrl(dirtyOpa), 'https://shopee.co.id/product/377464282/48769235674', 'Harus normalisasi /opaanlp/ ke /product/ dan hapus __mobile__');
  const dirtyUnivOpa = 'https://shopee.co.id/universal-link/opaanlp/180536873/21486813261?__mobile__=1&mmp_pid=an_11350870421&v4=1';
  assert.equal(cleanShopeeOriginUrl(dirtyUnivOpa), 'https://shopee.co.id/product/180536873/21486813261', 'Harus normalisasi /universal-link/opaanlp/ ke /product/ dan hapus v4');
  const loginNext = 'https://shopee.co.id/buyer/login?next=' + encodeURIComponent('https://shopee.co.id/product/1/2?utm_source=x');
  assert.equal(cleanShopeeOriginUrl(loginNext), 'https://shopee.co.id/product/1/2', 'Harus unwrap /buyer/login?next=');
  assert.equal(cleanShopeeOriginUrl('https://shopee.co.id/studioponsel?/'), 'https://shopee.co.id/studioponsel', 'Harus bersihkan akhiran ?/');

  const otherAff = 'https://s.shopee.co.id/an_redir?origin_link=' + encodeURIComponent('https://shopee.co.id/product/1/2') + '&affiliate_id=11308940227&sub_id=other';
  const replaced = new URL(wrapShopeeAffiliateUrl(otherAff, '11366240034', 'webapp_test'));
  assert.equal(replaced.searchParams.get('affiliate_id'), '11366240034', 'Harus ganti affiliate_id lama');
  assert.equal(replaced.searchParams.get('origin_link'), 'https://shopee.co.id/product/1/2');
  assert.equal(cleanProductLinkLabel('1.\u2060 \u2060Mascara otwoo https://s.shopee.co.id/6zyh7k4Hbd'), 'Mascara otwoo');
  assert.equal(cleanProductLinkLabel('Fiio EH11: https://s.shopee.co.id/20xoWMFUac | https://vt.tokopedia.com/t/abc'), 'Fiio EH11');
  const bitlyCands = extractShopeeCandidates('Shopee: https://bit.ly/4jR3iF8\nTokopedia: https://bit.ly/4BJm8ns', [
    { url: 'https://bit.ly/4jR3iF8', line: 'Shopee: https://bit.ly/4jR3iF8', start: 0 },
    { url: 'https://bit.ly/4BJm8ns', line: 'Tokopedia: https://bit.ly/4BJm8ns', start: 31 },
  ], { productName: 'HUAWEI MatePad Air Z' });
  assert.equal(bitlyCands.length, 1);
  assert.equal(bitlyCands[0].isGenericShortener, true);
  assert.equal(extractMultiProductsFromText('REVIEW UNO CAT POUCH, UNO CAT CANNED, DAN UNO CAT CREAMY TREATS! | Radiokucing #220', '').length, 3);
  assert.equal(extractMultiProductsFromText('BATTLE CAT FOOD : CATTIE CARE VS CATTIE CARE BEAUTY | Radiokucing #209', '').length, 2);
  assert.deepEqual(extractMultiProductsFromText('REVIEW SNACK KUCING DENGAN BENTUK UNIK! KANIVA SOFT BAR!', ''), []);
  // Regression tests: generic headings, typos, embedded numbering, vs/tagline filters
  assert.equal(cleanProductLinkLabel('Shoope : https://shopee.co.id/x-i.1.2'), '');
  assert.equal(cleanProductLinkLabel('OS Shopee : https://shopee.co.id/acer.official.id'), '');
  assert.equal(cleanProductLinkLabel('Link Pembelian: https://shopee.co.id/product/1/2'), '');
  assert.equal(cleanProductLinkLabel('Informasi pembelian produk HAYLOU beserta kode voucher (terbatas)： https://s.shopee.co.id/abc'), '');
  assert.equal(cleanProductLinkLabel('HAYLOU Watch 4S Link : https://s.shopee.co.id/abc'), 'HAYLOU Watch 4S');
  assert.equal(cleanProductLinkLabel('vs Earfun Tune Pro: https://s.shopee.co.id/abc'), 'Earfun Tune Pro');
  assert.equal(cleanProductLinkLabel('Earfun Wave Pro - (earpads replacement: https://tokped | https://s.shopee.co.id/abc'), 'Earfun Wave Pro');
  assert.equal(cleanProductLinkLabel('Here is a list! 1. Otwoo Mascara https://s.shopee.co.id/abc'), 'Otwoo Mascara');
  assert.deepEqual(extractMultiProductsFromText('Makin Tipis, Premium, dan Canggih dengan Fitur AI! - HUAWEI MatePad Air (2026)', ''), []);
  assert.deepEqual(extractMultiProductsFromText('PARFUME RACIKAN VS ASLI BLIND TEST!', ''), []);
  assert.deepEqual(extractMultiProductsFromText('Baseus BP1 Ultra vs TWS Under 500ribu lainnya', ''), []);
  assert.deepEqual(extractMultiProductsFromText('Nyobain Macbook 13juta vs 200 Juta', ''), []);
  // Uno Cat Pouch / makeup pouch / IEM cable must NOT be skipped on non-gadget repos
  assert.equal(extractShopeeCandidates('Uno Cat Pouch: https://s.shopee.co.id/abc', [{ url: 'https://s.shopee.co.id/abc', line: 'Uno Cat Pouch: https://s.shopee.co.id/abc', start: 0 }], { productName: 'Uno Cat Pouch', category: 'wet-food' }).length, 1);


  // selectBestShopeeCandidate: prefer iQOO 16 over iQOO 16s
  const iqooDesc = 'Beli iQOO 16 di sini:\niQOO 16: https://id.shp.ee/6PSQNCx1\niQOO 16s: https://id.shp.ee/zTigEMMg\n\nBarang bekas review: https://shopee.co.id/bekas';
  const iqooLinks = [
    { url: 'https://id.shp.ee/6PSQNCx1', line: 'iQOO 16: https://id.shp.ee/6PSQNCx1', start: 21 },
    { url: 'https://id.shp.ee/zTigEMMg', line: 'iQOO 16s: https://id.shp.ee/zTigEMMg', start: 57 },
    { url: 'https://shopee.co.id/bekas', line: 'Barang bekas review: https://shopee.co.id/bekas', start: 95 },
  ];
  assert.equal(
    selectBestShopeeCandidate(iqooDesc, iqooLinks, { productName: 'iQOO 16', videoTitle: 'Android paling KENCENG', category: 'flagship' }),
    'https://id.shp.ee/6PSQNCx1',
    'Harus pilih link iQOO 16 daripada iQOO 16s atau barang bekas review'
  );

  // selectBestShopeeCandidate: reject unrelated products when main product has no link (Aune AR3000 case)
  const auneDesc = 'Shopee:\nAune AR3000: -\nSENNHEISER HD 650: https://s.shopee.co.id/5VXKBTsfft\nTopping DX1 MK2: https://s.shopee.co.id/907CM3Shop';
  const auneLinks = [
    { url: 'https://s.shopee.co.id/5VXKBTsfft', line: 'SENNHEISER HD 650: https://s.shopee.co.id/5VXKBTsfft', start: 23 },
    { url: 'https://s.shopee.co.id/907CM3Shop', line: 'Topping DX1 MK2: https://s.shopee.co.id/907CM3Shop', start: 76 },
  ];
  assert.equal(
    selectBestShopeeCandidate(auneDesc, auneLinks, { productName: 'Aune AR3000', videoTitle: 'Headphone Terbaik 2026 - Aune AR3000', category: 'headphone' }),
    '',
    'Harus tolak link produk lain saat produk utama tidak punya link Shopee'
  );

  // selectBestShopeeCandidate: skip sponsored Spigen/Sharge/UniTAG links, pick studioponsel
  const ipDesc = 'Pinjaman unit: https://shopee.co.id/studioponsel?/\nCase Spigen: https://id.shp.ee/spigen1\nCharger Sharge: https://id.shp.ee/sharge1\nUniTAG stand: https://id.shp.ee/unitag1\n\nBarang bekas review: https://shopee.co.id/oldshop';
  const ipLinks = [
    { url: 'https://shopee.co.id/studioponsel?/', line: 'Pinjaman unit: https://shopee.co.id/studioponsel?/', start: 0 },
    { url: 'https://id.shp.ee/spigen1', line: 'Case Spigen: https://id.shp.ee/spigen1', start: 52 },
    { url: 'https://id.shp.ee/sharge1', line: 'Charger Sharge: https://id.shp.ee/sharge1', start: 90 },
    { url: 'https://id.shp.ee/unitag1', line: 'UniTAG stand: https://id.shp.ee/unitag1', start: 130 },
    { url: 'https://shopee.co.id/oldshop', line: 'Barang bekas review: https://shopee.co.id/oldshop', start: 171 },
  ];
  assert.equal(
    selectBestShopeeCandidate(ipDesc, ipLinks, { productName: 'iPhone 18 Pro Max', videoTitle: 'Unboxing + tes fitur baru iPhone 18 Pro & Pro Max!', category: 'flagship' }),
    'https://shopee.co.id/studioponsel?/',
    'Harus lewati link aksesoris sponsor dan pilih studioponsel'
  );

  // selectBestShopeeCandidate: ignore links after Barang bekas review
  const onlyBoiler = 'Cuma cerita biasa\n\nBarang bekas review:\nhttps://shopee.co.id/bekasreview';
  assert.equal(
    selectBestShopeeCandidate(onlyBoiler, [{ url: 'https://shopee.co.id/bekasreview', line: 'https://shopee.co.id/bekasreview', start: 40 }], { productName: 'HP Tes', category: 'midrange' }),
    '',
    'Harus abaikan link Shopee setelah Barang bekas review'
  );

  // extractProductNameFromDescription
  assert.equal(
    extractProductNameFromDescription('GA PERNAH COBAIN TABLET SEPECAH INI!!!', '00:00 Intro\n08:15 Kesimpulan Lenovo Tab Plus Gen 2\n\nBarang bekas review:'),
    'Lenovo Tab Plus Gen 2'
  );
  assert.equal(
    extractProductNameFromDescription('Berasa kolab iPhone & Xiaomi...', '00:00 Unboxing\n02:10 Fitur Itel A300+\n06:40 Tes gaming'),
    'Itel A300+'
  );
  assert.equal(
    extractProductNameFromDescription('HP SPECIAL EDITION HARRY POTTER!!!', '00:00 Intro\n01:30 Unboxing realme 16 Pro Harry Potter Edition\n09:00 Kesimpulan'),
    'realme 16 Pro Harry Potter Edition'
  );

  console.log('[verify] OK: Unit test pembersihan Shopee, seleksi kandidat & ekstraksi produk (8 skenario)');
}

function testAiCascadeHelpers() {
  const def = getGeminiCascade('');
  assert.equal(def[0]?.model, 'gemini-3.5-flash-lite', 'Model utama cascade wajib gemini-3.5-flash-lite');
  assert.equal(def[0]?.supportsVideo, true);
  assert.equal(def[1]?.model, 'gemini-3.1-flash-lite', 'Cadangan #2 wajib gemini-3.1-flash-lite');
  assert.ok(def.some((e) => e.model === 'gemini-helium'), 'Cascade wajib menyertakan gemini-helium');
  const gemma = def.find((e) => e.model === 'gemma-4-31b-it');
  assert.ok(gemma && gemma.supportsVideo === false, 'gemma-4-31b-it wajib masuk fallback teks (supportsVideo=false)');

  const custom = getGeminiCascade('gemini-3.1-flash-lite, gemma-4-31b-it');
  assert.equal(custom.length, 2);
  assert.equal(custom[0].model, 'gemini-3.1-flash-lite');
  assert.equal(custom[0].supportsVideo, true);
  assert.equal(custom[1].model, 'gemma-4-31b-it');
  assert.equal(custom[1].supportsVideo, false);

  const dailyErr = new Error('429 Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier). Please retry in 6h15m55s');
  assert.equal(isQuotaOrRateLimitError(dailyErr), true);
  assert.equal(isDailyQuotaError(dailyErr), true);

  const rpmErr = new Error('429 Too many requests per minute');
  assert.equal(isQuotaOrRateLimitError(rpmErr), true);
  assert.equal(isDailyQuotaError(rpmErr), false);

  assert.deepEqual(parseJsonFromModelOutput('{"product_name":"Test"}'), { product_name: 'Test' });
  assert.deepEqual(parseJsonFromModelOutput('```json\n{"product_name":"Test"}\n```'), { product_name: 'Test' });

  console.log('[verify] OK: Unit test cascade AI, deteksi limit 429 & parser JSON (8 skenario)');
}

function testSeoAndLogHelpers() {
  const cfg = {
    siteName: 'GadgetKu',
    description: 'Deskripsi default GadgetKu.',
    googleSiteVerification: 'cfg-token',
  };
  const def = normalizeSeoSettings({}, cfg);
  assert.equal(def.metaDescription, 'Deskripsi default GadgetKu.');
  assert.equal(def.googleSiteVerification, 'cfg-token');
  assert.equal(def.aiSearchBotsPolicy, 'allow');
  assert.equal(def.aiTrainingBotsPolicy, 'allow');
  assert.equal(def.llmsEnabled, true);
  assert.equal(def.faqSchemaEnabled, true);
  assert.equal(def.speakableSchemaEnabled, true);

  const custom = normalizeSeoSettings(
    {
      llmsMaxArticles: 999,
      orgSameAs: ['https://instagram.com/gadgetku', 'http://insecure.example', 'https://instagram.com/gadgetku'],
      twitterHandle: 'gadgetku_id',
      robotsMaxImagePreview: 'invalid',
      aiTrainingBotsPolicy: 'disallow',
    },
    cfg
  );
  assert.equal(custom.llmsMaxArticles, 200, 'llmsMaxArticles harus di-clamp ke 200');
  assert.deepEqual(custom.orgSameAs, ['https://instagram.com/gadgetku'], 'orgSameAs wajib filter http & duplikat');
  assert.equal(custom.twitterHandle, '@gadgetku_id', 'twitterHandle wajib dinormalisasi dengan @');
  assert.equal(custom.robotsMaxImagePreview, 'large', 'enum invalid harus fallback ke large');
  assert.equal(custom.aiTrainingBotsPolicy, 'disallow');

  const art = { productName: 'iQOO 16', brand: 'iQOO', category: 'flagship' };
  assert.equal(
    formatReviewTitle('{product} ({brand}) — {site}', art, 'Flagship', cfg),
    'iQOO 16 (iQOO) — GadgetKu'
  );
  assert.equal(
    formatReviewTitle('Judul Statis Tanpa Produk', art, 'Flagship', cfg),
    'iQOO 16: Review Ringkas, Harga & Plus-Minus — GadgetKu',
    'Template tanpa {product} wajib fallback agar judul tetap unik'
  );

  const robotsAllow = buildRobotsTxt('https://gadgetku.web.app', { robotsIndex: true, aiSearchBotsPolicy: 'allow', aiTrainingBotsPolicy: 'allow' });
  assert.ok(robotsAllow.includes('User-agent: OAI-SearchBot\nAllow: /'));
  assert.ok(robotsAllow.includes('User-agent: GPTBot\nAllow: /'));

  const robotsNoTrain = buildRobotsTxt('https://gadgetku.web.app', { robotsIndex: true, aiSearchBotsPolicy: 'allow', aiTrainingBotsPolicy: 'disallow' });
  assert.ok(robotsNoTrain.includes('User-agent: OAI-SearchBot\nAllow: /'));
  assert.ok(robotsNoTrain.includes('User-agent: PerplexityBot\nAllow: /'));
  assert.ok(robotsNoTrain.includes('User-agent: GPTBot\nDisallow: /'));
  assert.ok(robotsNoTrain.includes('User-agent: Google-Extended\nDisallow: /'));

  const robotsNoIndex = buildRobotsTxt('https://gadgetku.web.app', { robotsIndex: false, aiSearchBotsPolicy: 'allow', aiTrainingBotsPolicy: 'allow' });
  assert.ok(robotsNoIndex.includes('User-agent: *\nDisallow: /'));
  assert.ok(robotsNoIndex.includes('User-agent: OAI-SearchBot\nDisallow: /'));

  const q = { runLogs: [] };
  for (let i = 1; i <= 55; i += 1) {
    appendRunLog(q, { id: i }, 50);
  }
  assert.equal(q.runLogs.length, 50, 'runLogs wajib dibatasi maks 50 entri');
  assert.equal(q.runLogs[0].id, 55, 'runLogs wajib newest-first');
  assert.equal(q.runLogs[49].id, 6);

  const metaExplicit = resolveSiteMeta({ siteName: 'DemoSite', searchPlaceholder: '  Telusuri Demo  ' });
  assert.equal(metaExplicit.searchPlaceholder, 'Telusuri Demo', 'searchPlaceholder eksplisit wajib dipakai dan di-trim');
  assert.equal(metaExplicit.searchLabel, 'Telusuri DemoSite', 'searchLabel wajib memakai siteName');
  const metaCats = resolveSiteMeta({
    siteName: 'DemoSite',
    activeCategories: [
      { name: 'IEM & Earphone' },
      { name: 'Speaker, Mic & Lainnya' },
      { name: 'DAC & Amp' },
      { name: 'Headphone' },
    ],
  });
  assert.equal(
    metaCats.searchPlaceholder,
    'Telusuri DemoSite (IEM, Speaker, DAC, dll)',
    'fallback searchPlaceholder wajib mengambil maks 3 kategori awal'
  );
  const metaEmpty = resolveSiteMeta({ siteName: 'DemoSite', categories: [] });
  assert.equal(metaEmpty.searchPlaceholder, 'Telusuri DemoSite...', 'fallback searchPlaceholder tanpa kategori tidak sesuai');

  console.log('[verify] OK: Unit test SEO, AI Answers robots.txt & runLogs (14 skenario)');
}

function testIcoBuilder() {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ico = buildIcoFromPng(png, 48);
  assert.equal(ico.length, 22 + png.length, 'Ukuran buffer ICO wajib 22 + panjang PNG');
  assert.deepEqual([...ico.subarray(0, 6)], [0, 0, 1, 0, 1, 0], 'Header ICONDIR ICO wajib valid');
  assert.equal(ico[6], 48, 'Lebar ikon ICO wajib 48');
  assert.equal(ico[7], 48, 'Tinggi ikon ICO wajib 48');
  assert.equal(ico.readUInt32LE(14), png.length, 'Ukuran data PNG di header ICO harus cocok');
  assert.equal(ico.readUInt32LE(18), 22, 'Offset data PNG di header ICO wajib 22');
  assert.deepEqual(ico.subarray(22), png, 'Payload PNG dalam ICO harus identik');
  console.log('[verify] OK: Unit test buildIcoFromPng (header, dimensi & payload)');
}

function testActiveCategories() {
  const cfg = {
    categories: [
      { slug: 'flagship', name: 'Flagship' },
      { slug: 'lipat-unik', name: 'Lipat & Unik' },
      { slug: 'midrange', name: 'Midrange' },
    ],
  };
  const active = resolveActiveCategories(cfg, [{ category: 'midrange' }, { category: 'flagship' }, { category: 'laptop-gaming' }]);
  assert.deepEqual(
    active.map((c) => c.slug),
    ['flagship', 'midrange', 'laptop-gaming'],
    'resolveActiveCategories harus saring kategori kosong, jaga urutan config, dan tambah slug baru'
  );
  assert.equal(active[2].name, 'Laptop Gaming', 'Slug baru harus diformat Title Case');
  assert.deepEqual(resolveActiveCategories(cfg, []), cfg.categories, 'Harus fallback ke config.categories saat artikel kosong');

  const cfg6 = {
    maxCategories: 5,
    categories: [
      { slug: 'c1', name: 'C1' },
      { slug: 'c2', name: 'C2' },
      { slug: 'c3', name: 'C3' },
      { slug: 'c4', name: 'C4' },
      { slug: 'c5', name: 'C5' },
      { slug: 'c6', name: 'C6' },
    ],
  };
  const capped = resolveActiveCategories(cfg6, [
    { category: 'c6' }, { category: 'c6' }, { category: 'c6' },
    { category: 'c5' }, { category: 'c5' },
    { category: 'c4' }, { category: 'c4' },
    { category: 'c3' }, { category: 'c3' },
    { category: 'c2' },
    { category: 'c1' },
  ]);
  assert.equal(capped.length, 5, 'resolveActiveCategories wajib batasi maksimal 5 kategori');
  assert.deepEqual(
    capped.map((c) => c.slug),
    ['c1', 'c3', 'c4', 'c5', 'c6'],
    'Saat > 5 kategori aktif, wajib pilih 5 terbanyak (seri ikut urutan config) lalu kembalikan urutan config'
  );
  console.log('[verify] OK: Unit test resolveActiveCategories (4 skenario, termasuk batas maks. 5)');
}

function testCategoryClassification() {
  const jrCats = [
    { slug: 'laptop', name: 'Laptop' },
    { slug: 'smartphone', name: 'Smartphone' },
    { slug: 'tablet-handheld', name: 'Tablet & Handheld' },
    { slug: 'pc-layar', name: 'PC, Server & Layar' },
    { slug: 'aksesoris-wearable', name: 'Wearable & Aksesoris' },
  ];
  const jrCases = [
    ['ASUS Zenbook 14 OLED (UX3480QA)', 18000000, 'laptop'],
    ['HP OmniBook 3 16', 6999000, 'laptop'],
    ['Lenovo ThinkPad T14 Gen 7 (AMD)', 25000000, 'laptop'],
    ['OPPO Reno17 5G', 6999000, 'smartphone'],
    ['iQOO 16', 12999000, 'smartphone'],
    ['HUAWEI MatePad Air Z', 8999000, 'tablet-handheld'],
    ['ASUS ROG XBOX Ally X20 Bundle', 15999000, 'tablet-handheld'],
    ['Acer Predator Atlas 8', 11999000, 'tablet-handheld'],
    ['Synology ActiveProtect DP340 Appliance Backup', 35000000, 'pc-layar'],
    ['Advan Mini PC Ryzen 5', 3999000, 'pc-layar'],
    ['Samsung M70H Smart TV Mini LED 4K', 4500000, 'pc-layar'],
    ['Lenovo ThinkStation PGX Server AI', 55000000, 'pc-layar'],
    ['Huawei Watch 6 Smartwatch', 4999000, 'aksesoris-wearable'],
    ['Elecom DE-A07 Powerbank Semi Solid 10000mAh', 699000, 'aksesoris-wearable'],
  ];
  for (const [text, price, expected] of jrCases) {
    assert.equal(classifyArticleCategory(text, price, jrCats), expected, `JR classify gagal untuk "${text}"`);
  }

  const gkCats = [
    { slug: 'flagship', name: 'Flagship & Performa' },
    { slug: 'lipat-unik', name: 'Lipat & Unik' },
    { slug: 'midrange', name: 'Midrange' },
    { slug: 'budget', name: '2 Jutaan' },
    { slug: 'aksesoris', name: 'Aksesoris & Lainnya' },
  ];
  const gkCases = [
    ['iQOO 16', 12999000, 'flagship'],
    ['OPPO Reno17 5G', 5999000, 'midrange'],
    ['TECNO Spark 50S', 2299000, 'budget'],
    ['Samsung Galaxy Z Fold 7 Lipat', 26999000, 'lipat-unik'],
    ['Huawei Watch 6 Smartwatch', 4999000, 'aksesoris'],
  ];
  for (const [text, price, expected] of gkCases) {
    assert.equal(classifyArticleCategory(text, price, gkCats), expected, `GK classify gagal untuk "${text}"`);
  }

  const tfCats = [
    { slug: 'makeup', name: 'Makeup & MUA' },
    { slug: 'skincare', name: 'Skincare & Perawatan' },
    { slug: 'parfum', name: 'Parfum & Fragrance' },
    { slug: 'unboxing-luxury', name: 'Unboxing & Luxury Beauty' },
    { slug: 'hair-tools', name: 'Haircare, Hairdo & Tools' },
  ];
  const tfCases = [
    ['FOUNDATION MOP AKHIRNYA KEMBALI !', 249000, 'makeup'],
    ['SKINMURCH RETINAL - apa aja sih manfaat pakai retinal?', 189000, 'skincare'],
    ['BLIND TEST PARFUME MYKONOS - JUARA 1 HARUS VIRAL', 229000, 'parfum'],
    ['UNBOXING YSL ADVENT CALENDAR 2026', 7500000, 'unboxing-luxury'],
    ['Rahasia Hairdo Hits - diajarin cara sasak yang bener sama Koko Sanggul!', 195000, 'hair-tools'],
  ];
  for (const [text, price, expected] of tfCases) {
    assert.equal(classifyArticleCategory(text, price, tfCats), expected, `TF classify gagal untuk "${text}"`);
  }

  const mustSkipTitles = [
    'VLOG AMATIR - ALHAMDULILLAH AKU Menang Tiktok Award Southeast Asia!!',
    'AKHIRNYA TASYA FARASYA BISA HOUSE TOUR - Vlog amatir',
    'YUHUUUU LESSSGOOO TOUR LAPANGAN PADEL AKUUU!!!!',
    'TALKSYA EPISODE 28 - Hipnoterapi apakah di hipnotis?',
    'VLOG AMATIR KE BALI NIKAHAN SAHABAT AKU - REVIEW FIRST CLASS GARUDA INDONESIA!',
    'VLOG AMATIR - MAIN KE STUDIO BUNDA MAIA ESTIANTY',
    'Keseruan 17an di Kantor - Vlog amatir',
  ];
  for (const title of mustSkipTitles) {
    assert.equal(classifyVideoEligibility({ title, description: '' }).eligible, false, `Harus skip video non-kecantikan: "${title}"`);
  }
  const mustAllowTitles = [
    'UNBOXING YSL ADVENT CALENDAR 2026',
    'FOUNDATION MOP AKHIRNYA KEMBALI !',
    'SKINMURCH RETINAL - apa aja sih manfaat pakai retinal?',
    'BLIND TEST PARFUME MYKONOS - JUARA 1 HARUS VIRAL',
    'ONE BRAND MAKE UP TUTORIAL MUAQ - FOUNDATION INI VIRAL? MARI KITA TEST',
  ];
  for (const title of mustAllowTitles) {
    assert.equal(classifyVideoEligibility({ title, description: '' }).eligible, true, `Harus lolos video produk kecantikan: "${title}"`);
  }
  console.log(`[verify] OK: Unit test classifyArticleCategory (${jrCases.length + gkCases.length + tfCases.length} skenario) & filter produk kecantikan (${mustSkipTitles.length + mustAllowTitles.length} skenario)`);
}

async function checkWeightBudget() {
  const cssSize = (await fs.stat(path.join(DIST_DIR, 'assets', 'css', 'main.css'))).size;
  const jsSize = (await fs.stat(path.join(DIST_DIR, 'assets', 'js', 'app.js'))).size;
  assert.ok(cssSize <= 25 * 1024, `CSS melebihi batas 25 KB (${(cssSize / 1024).toFixed(1)} KB)`);
  assert.ok(jsSize <= 24 * 1024, `JS melebihi batas 24 KB (${(jsSize / 1024).toFixed(1)} KB)`);

  const imgDir = path.join(DIST_DIR, 'assets', 'images');
  const imgs = await fs.readdir(imgDir);
  let totalImg = 0;
  for (const f of imgs) {
    assert.ok(f.endsWith('.webp'), `Semua gambar wajib .webp: ${f}`);
    const sz = (await fs.stat(path.join(imgDir, f))).size;
    totalImg += sz;
    assert.ok(sz <= 90 * 1024, `Gambar ${f} melebihi batas 90 KB (${(sz / 1024).toFixed(1)} KB)`);
  }
  console.log(`[verify] OK: Mobile budget — CSS ${(cssSize / 1024).toFixed(1)} KB, JS ${(jsSize / 1024).toFixed(1)} KB, ${imgs.length} WebP (total ${(totalImg / 1024).toFixed(1)} KB)`);
}

async function checkPages() {
  const config = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'site.config.json'), 'utf8'));
  const data = JSON.parse(await fs.readFile(path.join(DATA_DIR, 'articles.json'), 'utf8'));
  const seo = normalizeSeoSettings(data.seoSettings || {}, config);
  assert.ok(data.articles.length >= 1, 'Wajib minimal 1 artikel review');
  const forbiddenBrands = new Set(['Tidak Disebutkan', 'Edisi Kolaborasi', 'Kustom / Butik']);
  for (const art of data.articles) {
    assert.match(String(art.videoDate || ''), /^\d{4}-\d{2}-\d{2}$/, `Artikel ${art.slug}: videoDate tidak valid (${art.videoDate})`);
    assert.equal(forbiddenBrands.has(String(art.brand || '').trim()), false, `Artikel ${art.slug}: brand placeholder terlarang (${art.brand})`);
    assert.equal(
      /Ringkasan cepat .* berdasarkan video publik GadgetIn|video reupload/i.test(String(art.tldr || '')),
      false,
      `Artikel ${art.slug}: tldr masih memakai fallback/reupload placeholder`
    );
    const highlightsText = Array.isArray(art.highlights) ? art.highlights.join(' ') : String(art.highlights || '');
    assert.equal(
      highlightsText.includes('Pembahasan utama mengacu pada video publik GadgetIn'),
      false,
      `Artikel ${art.slug}: highlights masih memakai teks fallback deterministik`
    );
    const specsText = typeof art.specs === 'object' && art.specs !== null ? JSON.stringify(art.specs) : String(art.specs || '');
    assert.equal(
      /hapus klausa/i.test(specsText),
      false,
      `Artikel ${art.slug}: specs mengandung catatan prompt yang bocor ("hapus klausa")`
    );
    for (const specKey of Object.keys(art.specs || {})) {
      assert.equal(
        /kode\s*pelacakan|sub[_\s-]*id|tracking/i.test(specKey),
        false,
        `Artikel ${art.slug}: specs tidak boleh memuat kode pelacakan (${specKey})`
      );
    }
  }

  const activeCategories = resolveActiveCategories(config, data.articles);
  assert.ok(
    activeCategories.length >= 1 && activeCategories.length <= 5,
    `Jumlah kategori aktif wajib 1..5 (aktual: ${activeCategories.length})`
  );
  const catPages = activeCategories.map((c) => `kategori/${c.slug}/index.html`);
  const pageSize = 12;
  const pages = [
    'index.html',
    'bandingkan/index.html',
    'tentang/index.html',
    ...catPages,
    '404.html',
    'dashboard/index.html',
    ...data.articles.map((a) => `review/${a.slug}/index.html`),
  ];

  const faviconFiles = ['favicon.svg', 'favicon-48x48.png', 'favicon.ico', 'apple-touch-icon.png'];
  for (const f of [...pages, ...faviconFiles, 'review-view.html', 'sitemap.xml', 'robots.txt', 'rss.xml', 'llms.txt', 'llms-full.txt', 'data/articles.json', 'data/scheduler-status.json', 'assets/css/dashboard.css', 'assets/js/dashboard.js', 'assets/js/review-view.js']) {
    assert.equal(await exists(path.join(DIST_DIR, f)), true, `Hilang di dist/: ${f}`);
  }
  const favSvg = await fs.readFile(path.join(DIST_DIR, 'favicon.svg'), 'utf8');
  assert.ok(favSvg.includes('<svg') && Buffer.byteLength(favSvg, 'utf8') < 4096, 'favicon.svg tidak valid atau terlalu besar');
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  for (const pngName of ['favicon-48x48.png', 'apple-touch-icon.png']) {
    const pBuf = await fs.readFile(path.join(DIST_DIR, pngName));
    assert.deepEqual(pBuf.subarray(0, 4), pngMagic, `${pngName} bukan file PNG valid`);
  }
  const icoBuf = await fs.readFile(path.join(DIST_DIR, 'favicon.ico'));
  assert.deepEqual([...icoBuf.subarray(0, 4)], [0x00, 0x00, 0x01, 0x00], 'favicon.ico bukan file ICO valid');

  const brandParts = Array.isArray(config.brandParts) && config.brandParts.length ? config.brandParts : [config.siteName, ''];
  const expectedBrand = brandParts[1]
    ? `<span>${brandParts[0]}<span class="brand-accent">${brandParts[1]}</span></span>`
    : `<span>${brandParts[0]}</span>`;
  const siteMeta = resolveSiteMeta({ ...config, activeCategories });

  const titles = new Set();
  const canonSet = new Set();
  let affCount = 0;
  let assetCount = 0;
  let ldBlockCount = 0;

  for (const rel of pages) {
    const html = await fs.readFile(path.join(DIST_DIR, rel), 'utf8');
    assert.equal(html.includes('fonts.googleapis.com'), false, `${rel}: jangan muat font eksternal agar ringan di HP`);
    assert.ok(html.includes('<link rel="icon" href="/favicon.svg'), `${rel}: link favicon.svg hilang`);
    assert.ok(html.includes('<link rel="apple-touch-icon" href="/apple-touch-icon.png'), `${rel}: link apple-touch-icon.png hilang`);
    assert.equal(html.includes('data:image/svg+xml'), false, `${rel}: masih memakai data-URI favicon lama`);
    assert.ok(html.includes(expectedBrand), `${rel}: header brand tidak sesuai config.brandParts (${expectedBrand})`);
    assert.ok(html.includes('<span class="brand-mark" aria-hidden="true"><svg'), `${rel}: .brand-mark wajib memakai ikon SVG`);
    if (config.siteName === 'JagatReview' || config.siteName === 'KitabAudio' || config.siteName === 'Tasya Farasya') {
      assert.equal(html.includes('Gadget<span class="brand-accent">Ku</span>'), false, `${rel}: tidak boleh lagi menampilkan brand GadgetKu`);
    }

    const t = html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim();
    assert.ok(t && !titles.has(t), `${rel}: title kosong atau duplikat`);
    titles.add(t);

    const d = html.match(/<meta\s+name="description"\s+content="([^"]+)"/i)?.[1]?.trim();
    assert.ok(d && d.length >= 30, `${rel}: meta description kurang`);
    const isEvergreenPage =
      rel === 'index.html' || rel === 'bandingkan/index.html' || rel === 'tentang/index.html' || rel.startsWith('kategori/');
    if (isEvergreenPage) {
      assert.equal(/\b10\s+(?:review|gadget|hp)\b|\b2026\b/i.test(t), false, `${rel}: title masih menyebut 10/2026 (${t})`);
      assert.equal(/\b10\s+(?:review|gadget|hp)\b|\b2026\b/i.test(d), false, `${rel}: description masih menyebut 10/2026 (${d})`);
    }

    const c = html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1];
    assert.ok(c && c.startsWith(config.siteUrl) && !canonSet.has(c), `${rel}: canonical tidak valid/duplikat`);
    canonSet.add(c);

    assert.equal((html.match(/<h1\b[^>]*>/gi) ?? []).length, 1, `${rel}: wajib tepat 1 <h1>`);
    if (rel !== 'dashboard/index.html') {
      const footerNote = html.match(/<p class="footer-note">([\s\S]*?)<\/p>/i)?.[1] || '';
      assert.ok(footerNote.includes(config.disclosure), `${rel}: .footer-note wajib memuat disclosure`);
      assert.equal(footerNote.includes(config.independenceNotice), false, `${rel}: .footer-note tidak boleh menggandakan independenceNotice`);
      assert.ok(html.includes(`placeholder="${siteMeta.searchPlaceholder}"`), `${rel}: placeholder search box tidak sesuai config (${siteMeta.searchPlaceholder})`);
      assert.ok(html.includes(`<label for="filter-search" class="sr-only">${siteMeta.searchLabel}</label>`), `${rel}: label search box tidak sesuai config (${siteMeta.searchLabel})`);
      assert.equal(html.includes('Telusuri review gadget (iQOO, Xiaomi, POCO...)'), false, `${rel}: masih memakai placeholder search box lama`);
    }
    if (rel === 'index.html') {
      assert.ok(html.includes('<h1 id="hero-title">'), 'index.html wajib memuat <h1 id="hero-title">');
      assert.ok(html.includes('class="footer-tagline"'), 'index.html wajib memuat .footer-tagline');
      assert.ok(html.includes('class="yt-channel-head"'), 'index.html wajib memuat .yt-channel-head');
      assert.match(html, /<div class="yt-avatar"[^>]*><svg\b/i, 'index.html .yt-avatar wajib memakai logo SVG yang sama dengan favicon');
      assert.equal(/data-cat-chip="[^"]+"[^>]*>[^<]*\(0\)</.test(html), false, 'index.html tidak boleh menampilkan chip kategori kosong (0)');
      assert.ok(html.includes('yt-tabs'), 'index.html wajib memuat tab navigasi .yt-tabs');
      assert.ok(html.includes('id="channel-spotlight"'), 'index.html wajib memuat #channel-spotlight');
      assert.ok(html.includes('id="worth-shelf"') && html.includes('aria-roledescription="carousel"'), 'index.html wajib memuat carousel #worth-shelf');
      assert.ok(html.includes('id="feed-sentinel"'), 'index.html wajib memuat #feed-sentinel untuk lazy loading');
      assert.ok(html.includes('>Review</button>'), 'index.html wajib memuat tab Review');
      assert.ok(html.includes('>Kategori</button>'), 'index.html wajib memuat tab Kategori');
      assert.match(html, /<section class="cat-explore"[^>]*\bhidden\b/, 'index.html .cat-explore wajib hidden secara default');
      for (const bad of ['id="load-more-btn"', 'id="pager-nav"', 'id="open-about-btn"', 'yt-avatar-badge', 'site-nav', 'GadgetKu Channel', 'Terbaru di Channel', 'Playlist Kategori', 'selengkapnya']) {
        assert.equal(html.includes(bad), false, `index.html tidak boleh lagi memuat "${bad}"`);
      }
      assert.match(html, /id="feed-grid"[^>]*data-paged="1"/, 'index.html #feed-grid wajib data-paged="1"');
      const feedBlock = html.match(/<div id="feed-grid"[\s\S]*?<\/div>\s*<div id="empty-state"/i)?.[0] || '';
      const feedCardCount = (feedBlock.match(/<article\b[^>]*data-article-card/gi) ?? []).length;
      assert.ok(feedCardCount >= 1 && feedCardCount <= pageSize, `index.html #feed-grid wajib 1..${pageSize} kartu awal (aktual: ${feedCardCount})`);
    }
    if (rel === 'dashboard/index.html') {
      assert.match(html, /noindex,\s*nofollow/i, 'dashboard wajib noindex, nofollow');
      assert.equal(html.includes('gk-telemetry'), false, 'dashboard tidak boleh melacak dirinya sendiri');
      for (const reqId of [
        'open-articles-stats-btn',
        'open-devices-stats-btn',
        'stats-articles-detail',
        'articles-stats-table',
        'stats-devices-detail',
        'site-title',
        'site-footer-text',
        'mtab-seo',
        'seo-settings-form',
        'seo-meta-desc',
        'seo-ai-search-bots',
        'seo-ai-training-bots',
        'seo-llms-enabled',
        'seo-serp-preview',
        'auto-logs-card',
        'auto-logs-list',
      ]) {
        assert.ok(html.includes(`id="${reqId}"`), `dashboard/index.html wajib memuat #${reqId}`);
      }
    } else if (rel !== '404.html') {
      assert.equal(html.includes('dashboard.js'), false, `${rel}: tidak boleh memuat dashboard.js`);
      if (seo.robotsIndex) {
        assert.ok(
          html.includes(`max-image-preview:${seo.robotsMaxImagePreview}`),
          `${rel}: robots meta wajib memuat max-image-preview:${seo.robotsMaxImagePreview}`
        );
      } else {
        assert.match(html, /noindex,\s*nofollow/i, `${rel}: robots meta wajib noindex saat robotsIndex=false`);
      }
      assert.match(html, /hreflang="id"/i, `${rel}: wajib hreflang="id"`);
      assert.match(html, /application\/rss\+xml/i, `${rel}: wajib link alternate RSS`);
      assert.match(html, /property="og:image:width"\s+content="\d+"/i, `${rel}: wajib og:image:width`);
    }

    // Parse and validate every JSON-LD script block
    const ldObjects = [];
    for (const m of html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
      let parsed;
      try {
        parsed = JSON.parse(m[1]);
      } catch (err) {
        throw new Error(`${rel}: JSON-LD tidak valid (${err.message})`);
      }
      ldBlockCount += 1;
      ldObjects.push(parsed);
    }

    if (rel.startsWith('review/')) {
      assert.match(html, /<span class="yt-avatar yt-avatar-sm"[^>]*><svg\b/i, `${rel}: .yt-avatar-sm wajib memakai logo SVG yang sama dengan favicon`);
      const slug = rel.slice('review/'.length, -'/index.html'.length);
      const art = data.articles.find((a) => a.slug === slug);
      assert.ok(html.includes('<time datetime="'), `${rel}: wajib <time datetime="...">`);
      assert.equal(
        /kode\s+pelacakan/i.test(html),
        false,
        `${rel}: tidak boleh menampilkan Kode Pelacakan di halaman artikel`
      );
      assert.equal(/<a\b[^>]*class="hero-player"/i.test(html), false, `${rel}: gambar utama tidak boleh memakai link afiliasi Shopee`);
      if (art?.youtubeUrl) {
        assert.ok(
          html.includes('<button type="button" class="hero-player"') && html.includes('data-yt-id="') && html.includes('class="hero-play"'),
          `${rel}: gambar utama wajib memakai click-to-play YouTube facade (.hero-player / data-yt-id)`
        );
      }
      const artLd = ldObjects.find((o) => o['@type'] === 'Article');
      const prodLd = ldObjects.find((o) => o['@type'] === 'Product');
      const faqLd = ldObjects.find((o) => o['@type'] === 'FAQPage');
      const bcLd = ldObjects.find((o) => o['@type'] === 'BreadcrumbList');
      assert.ok(artLd && artLd.mainEntityOfPage, `${rel}: Article JSON-LD / mainEntityOfPage hilang`);
      assert.equal(artLd.datePublished, art?.videoDate, `${rel}: datePublished (${artLd.datePublished}) != videoDate (${art?.videoDate})`);
      assert.equal(artLd.dateModified, art?.videoDate, `${rel}: dateModified (${artLd.dateModified}) != videoDate (${art?.videoDate})`);
      assert.ok(prodLd && prodLd.review && prodLd.review.reviewRating?.worstRating === 1, `${rel}: Product.reviewRating.worstRating wajib 1`);
      const prosCount = (art?.pros || []).filter((x) => String(x || '').trim()).length;
      const consCount = (art?.cons || []).filter((x) => String(x || '').trim()).length;
      if (prosCount + consCount >= 2) {
        if (prosCount > 0) assert.ok(prodLd.review.positiveNotes?.itemListElement?.length >= 1, `${rel}: positiveNotes hilang`);
        if (consCount > 0) assert.ok(prodLd.review.negativeNotes?.itemListElement?.length >= 1, `${rel}: negativeNotes hilang`);
      }
      if (seo.faqSchemaEnabled) {
        assert.ok(faqLd && faqLd.mainEntity?.length === 3, `${rel}: FAQPage wajib 3 pertanyaan`);
      }
      assert.ok(bcLd && bcLd.itemListElement?.length === 3, `${rel}: BreadcrumbList review wajib 3 level`);
      if (Array.isArray(art?.affiliateLinks) && art.affiliateLinks.length > 1) {
        assert.ok(html.includes('id="produk-shopee"'), `${rel}: wajib #produk-shopee untuk multi-produk`);
        assert.ok(html.includes('<ul class="prod-links" role="list">'), `${rel}: daftar produk wajib role="list"`);
        const prodBtns = html.match(/<a\b[^>]*data-prod-link="\d+"[^>]*>/gi) ?? [];
        assert.equal(prodBtns.length, art.affiliateLinks.length, `${rel}: jumlah tombol data-prod-link (${prodBtns.length}) != affiliateLinks (${art.affiliateLinks.length})`);
        for (const btn of prodBtns) {
          assert.match(btn, /rel="sponsored nofollow noopener noreferrer"/, `${rel}: rel tombol produk salah`);
          assert.match(btn, /target="_blank"/, `${rel}: target="_blank" tombol produk wajib ada`);
          assert.match(btn, /aria-label="Cek Shopee — [^"]+"/, `${rel}: aria-label tombol produk wajib ada`);
        }
      }
    }

    if (rel.startsWith('kategori/')) {
      assert.ok(ldObjects.some((o) => o['@type'] === 'CollectionPage'), `${rel}: kategori wajib CollectionPage JSON-LD`);
      assert.ok(ldObjects.some((o) => o['@type'] === 'BreadcrumbList'), `${rel}: kategori wajib BreadcrumbList JSON-LD`);
    }

    for (const tag of html.match(/<a\b[^>]*data-affiliate-link="true"[^>]*>/gi) ?? []) {
      affCount += 1;
      assert.match(tag, /rel="sponsored nofollow noopener noreferrer"/, `${rel}: rel afiliasi salah`);
      assert.match(tag, /target="_blank"/, `${rel}: target="_blank" wajib ada`);
    }

    for (const m of html.matchAll(/<table[^>]*class="compare-table"[^>]*style="([^"]*)"/gi)) {
      assert.match(m[1], /--label-2:\s*&quot;(?:(?!&quot;).)+&quot;/, `${rel}: CSS var --label-2 wajib di-escape`);
    }

    for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"#?]+)(?:[?#][^"]*)?"/gi)) {
      assetCount += 1;
      assert.equal(await exists(path.join(DIST_DIR, m[1].slice(1))), true, `${rel}: aset hilang ${m[1]}`);
    }

    for (const img of html.match(/<img\b[^>]*>/gi) ?? []) {
      if (img.includes('fetchpriority="high"')) {
        assert.equal(img.includes('loading="lazy"'), false, `${rel}: fetchpriority="high" tak boleh gabung loading="lazy"`);
      }
      assert.match(img, /\bwidth="\d+"/, `${rel}: img tanpa width`);
      assert.match(img, /\bheight="\d+"/, `${rel}: img tanpa height`);
    }
  }

  const reviewViewHtml = await fs.readFile(path.join(DIST_DIR, 'review-view.html'), 'utf8');
  assert.ok(reviewViewHtml.includes('<link rel="icon" href="/favicon.svg'), 'review-view.html: link favicon.svg hilang');
  assert.ok(reviewViewHtml.includes('<span class="brand-mark" aria-hidden="true"><svg'), 'review-view.html: .brand-mark wajib memakai ikon SVG');
  assert.ok(reviewViewHtml.includes(expectedBrand), `review-view.html: header brand tidak sesuai config.brandParts (${expectedBrand})`);
  assert.equal(reviewViewHtml.includes('data:image/svg+xml'), false, 'review-view.html: masih memakai data-URI favicon lama');
  assert.ok(reviewViewHtml.includes(`placeholder="${siteMeta.searchPlaceholder}"`), `review-view.html: placeholder search box tidak sesuai config (${siteMeta.searchPlaceholder})`);
  assert.ok(reviewViewHtml.includes(`<label for="filter-search" class="sr-only">${siteMeta.searchLabel}</label>`), `review-view.html: label search box tidak sesuai config (${siteMeta.searchLabel})`);
  assert.equal(reviewViewHtml.includes('Telusuri review gadget (iQOO, Xiaomi, POCO...)'), false, 'review-view.html: masih memakai placeholder search box lama');
  if (config.siteName === 'JagatReview' || config.siteName === 'KitabAudio' || config.siteName === 'Tasya Farasya') {
    assert.equal(reviewViewHtml.includes('Gadget<span class="brand-accent">Ku</span>'), false, 'review-view.html: tidak boleh lagi menampilkan brand GadgetKu');
  }

  const robots = await fs.readFile(path.join(DIST_DIR, 'robots.txt'), 'utf8');
  for (const token of ['Disallow: /dashboard', 'Disallow: /review-view', 'OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot', 'Google-Extended', `Sitemap: ${config.siteUrl}/sitemap.xml`]) {
    assert.ok(robots.includes(token), `robots.txt wajib memuat "${token}"`);
  }

  const sitemap = await fs.readFile(path.join(DIST_DIR, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.includes('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'), 'sitemap.xml wajib namespace image');
  assert.ok(sitemap.includes('<image:image>'), 'sitemap.xml wajib memuat <image:image>');
  assert.equal(sitemap.includes('/404'), false, '404 tidak boleh masuk sitemap.xml');
  assert.equal(sitemap.includes('/dashboard'), false, '/dashboard tidak boleh masuk sitemap.xml');
  assert.equal(sitemap.includes('/review-view'), false, '/review-view tidak boleh masuk sitemap.xml');
  const activeSlugs = new Set(activeCategories.map((c) => c.slug));
  for (const c of activeCategories) {
    assert.ok(sitemap.includes(`${config.siteUrl}/kategori/${c.slug}`), `sitemap.xml wajib memuat /kategori/${c.slug}`);
  }
  for (const c of config.categories) {
    if (!activeSlugs.has(c.slug)) {
      assert.equal(sitemap.includes(`${config.siteUrl}/kategori/${c.slug}`), false, `sitemap.xml tidak boleh memuat kategori kosong /kategori/${c.slug}`);
    }
  }
  const locs = (sitemap.match(/<loc>/g) ?? []).length;
  assert.equal(locs, pages.length - 2, `Jumlah URL sitemap (${locs}) != halaman publik (${pages.length - 2})`);

  const rss = await fs.readFile(path.join(DIST_DIR, 'rss.xml'), 'utf8');
  assert.ok(rss.includes('<rss version="2.0"') && rss.includes('<channel>') && rss.includes('<item>'), 'rss.xml tidak valid');
  assert.ok(rss.includes('rel="hub"'), 'rss.xml wajib memuat WebSub rel="hub"');

  const indexNowKey = String(config.indexNowKey || '').trim();
  if (indexNowKey) {
    const keyPath = path.join(DIST_DIR, `${indexNowKey}.txt`);
    assert.equal(await exists(keyPath), true, `Hilang di dist/: ${indexNowKey}.txt`);
    const keyBody = (await fs.readFile(keyPath, 'utf8')).trim();
    assert.equal(keyBody, indexNowKey, `Isi ${indexNowKey}.txt tidak cocok dengan indexNowKey`);
  }

  const llms = await fs.readFile(path.join(DIST_DIR, 'llms.txt'), 'utf8');
  const llmsFull = await fs.readFile(path.join(DIST_DIR, 'llms-full.txt'), 'utf8');
  if (seo.llmsEnabled) {
    assert.ok(llms.length > 100 && llms.includes(`${config.siteUrl}/review/`), 'llms.txt tidak valid');
    assert.ok(llmsFull.length > 200 && llmsFull.includes(`${config.siteUrl}/review/`), 'llms-full.txt tidak valid');
  } else {
    assert.ok(llms.includes(config.siteName), 'llms.txt opt-out tidak valid');
    assert.ok(llmsFull.includes(config.siteName), 'llms-full.txt opt-out tidak valid');
  }

  const sched = JSON.parse(await fs.readFile(path.join(DIST_DIR, 'data', 'scheduler-status.json'), 'utf8'));
  assert.ok(Array.isArray(sched.runLogs), 'scheduler-status.json wajib memuat array runLogs');
  assert.ok(Array.isArray(sched.recentPublished), 'scheduler-status.json wajib memuat array recentPublished');
  assert.ok(Array.isArray(sched.recentSkipped), 'scheduler-status.json wajib memuat array recentSkipped');

  console.log(`[verify] OK: ${pages.length} halaman HTML valid (${ldBlockCount} blok JSON-LD, 1 <h1>, 0 external font)`);
  console.log(`[verify] OK: ${affCount} tautan afiliasi valid & ${assetCount} aset lokal terverifikasi`);
  console.log(`[verify] OK: sitemap.xml (${locs} URL + image), robots.txt (AI bots), rss.xml, llms.txt, llms-full.txt & scheduler-status.json valid`);
}

function testTriggerMeta() {
  const cases = [
    [{ eventName: 'workflow_dispatch', sourceInput: 'cron' }, { isCron: true, trigger: 'cron', forceRun: false }],
    [{ eventName: 'workflow_dispatch', sourceInput: 'manual' }, { isCron: false, trigger: 'workflow_dispatch', forceRun: true }],
    [{ eventName: 'workflow_dispatch', sourceInput: '' }, { isCron: false, trigger: 'workflow_dispatch', forceRun: true }],
    [{ eventName: 'schedule' }, { isCron: true, trigger: 'cron', forceRun: false }],
    [{ eventName: '', hasForceFlag: true }, { isCron: false, trigger: 'local', forceRun: true }],
  ];
  for (const [input, expected] of cases) {
    assert.deepEqual(resolveTriggerMeta(input), expected, `resolveTriggerMeta(${JSON.stringify(input)}) tidak sesuai`);
  }
  console.log(`[verify] OK: Unit test resolveTriggerMeta (${cases.length} skenario)`);
}

async function checkHostingHeaders() {
  const fb = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'firebase.json'), 'utf8'));
  const rules = Array.isArray(fb?.hosting?.headers) ? fb.hosting.headers : [];
  const getHeader = (rule, key) =>
    rule?.headers?.find((h) => String(h?.key || '').toLowerCase() === key.toLowerCase())?.value || '';

  const allIdx = rules.findIndex((r) => r?.source === '**');
  assert.ok(allIdx >= 0, 'firebase.json wajib memuat rule headers source "**"');
  const allCc = getHeader(rules[allIdx], 'Cache-Control');
  assert.ok(allCc.includes('must-revalidate') && !allCc.includes('max-age=3600'), `Cache-Control "**" tidak valid: ${allCc}`);
  for (const secHeader of ['X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options']) {
    assert.ok(getHeader(rules[allIdx], secHeader), `Header keamanan ${secHeader} hilang di rule "**"`);
  }

  const assetsIdx = rules.findIndex((r) => r?.source === '/assets/**');
  assert.ok(assetsIdx > allIdx, 'Rule "/assets/**" wajib berada setelah "**" agar override Cache-Control');
  assert.ok(getHeader(rules[assetsIdx], 'Cache-Control'), 'Rule "/assets/**" wajib menetapkan Cache-Control');

  for (const dashSrc of ['/dashboard', '/dashboard/**']) {
    const idx = rules.findIndex((r) => r?.source === dashSrc);
    assert.ok(idx > allIdx, `Rule "${dashSrc}" wajib berada setelah "**" agar override Cache-Control`);
    const cc = getHeader(rules[idx], 'Cache-Control');
    assert.ok(cc.includes('no-cache') && cc.includes('must-revalidate'), `Cache-Control "${dashSrc}" wajib no-cache & must-revalidate (${cc})`);
  }

  console.log('[verify] OK: firebase.json Cache-Control headers valid untuk cleanUrls & /dashboard');
}

async function main() {
  testCompliance();
  testAffiliateWrapping();
  testVideoDateParsing();
  testShopeeCleaningAndExtraction();
  testAiCascadeHelpers();
  testSeoAndLogHelpers();
  testIcoBuilder();
  testTriggerMeta();
  testActiveCategories();
  testCategoryClassification();
  await checkHostingHeaders();
  await checkWeightBudget();
  await checkPages();
}

main().catch((err) => {
  console.error(`[verify] GAGAL: ${err.message}`);
  process.exit(1);
});
