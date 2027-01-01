import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'site.config.json');
const SITEMAP_PATH = path.join(ROOT_DIR, 'dist', 'sitemap.xml');

const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
const WEBSUB_ENDPOINT = 'https://pubsubhubbub.appspot.com/';
const INDEXNOW_ENGINES = 'Bing, Yandex, Naver, Seznam.cz, Yep, Amazon (+ Yahoo/DuckDuckGo/Ecosia/Qwant/ChatGPT Search)';

function parseArgs(argv) {
  const dryRun = argv.includes('--dry-run');
  const soft = argv.includes('--soft');
  const waitArg = argv.find((a) => a.startsWith('--wait-key='));
  const waitKeySeconds = waitArg ? Math.max(0, Number.parseInt(waitArg.split('=')[1], 10) || 0) : 0;
  return { dryRun, soft, waitKeySeconds };
}

function extractLocs(xml) {
  const locs = [];
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    const url = m[1].trim();
    if (url && !locs.includes(url)) locs.push(url);
  }
  return locs;
}

async function loadSitemapUrls(siteUrl) {
  try {
    const xml = await fs.readFile(SITEMAP_PATH, 'utf8');
    const urls = extractLocs(xml);
    if (urls.length > 0) return { urls, source: 'dist/sitemap.xml' };
  } catch {}
  const res = await fetch(`${siteUrl}/sitemap.xml`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Gagal memuat ${siteUrl}/sitemap.xml (HTTP ${res.status})`);
  const xml = await res.text();
  return { urls: extractLocs(xml), source: `${siteUrl}/sitemap.xml` };
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyKeyFile(keyLocation, expectedKey, waitSeconds) {
  const deadline = Date.now() + waitSeconds * 1000;
  let lastStatus = 0;
  let lastError = '';
  while (true) {
    try {
      const res = await fetch(`${keyLocation}?t=${Date.now()}`, {
        headers: { 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(10000),
      });
      lastStatus = res.status;
      if (res.ok) {
        const text = (await res.text()).trim();
        if (text === expectedKey) return { ok: true, status: res.status };
        lastError = `isi tidak cocok (len=${text.length})`;
      } else {
        lastError = `HTTP ${res.status}`;
      }
    } catch (err) {
      lastError = err.message;
    }
    if (Date.now() >= deadline) {
      return { ok: false, status: lastStatus, error: lastError };
    }
    await sleep(3000);
  }
}

async function main() {
  const { dryRun, soft, waitKeySeconds } = parseArgs(process.argv.slice(2));
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const siteUrl = String(config.siteUrl || '').replace(/\/+$/, '');
  const host = new URL(siteUrl).host;
  const key = String(process.env.INDEXNOW_KEY || config.indexNowKey || '')
    .trim()
    .replace(/[^a-zA-Z0-9-]/g, '');

  if (key.length < 8 || key.length > 128) {
    throw new Error('indexNowKey belum valid (wajib 8–128 karakter alfanumerik/dash).');
  }

  const keyLocation = `${siteUrl}/${key}.txt`;
  const rssUrl = `${siteUrl}/rss.xml`;
  const { urls, source } = await loadSitemapUrls(siteUrl);
  const urlList = urls.slice(0, 10000);

  if (urlList.length === 0) {
    throw new Error(`Tidak ada URL ditemukan di ${source}.`);
  }

  if (dryRun) {
    console.log(`[submit-seo] DRY RUN`);
    console.log(`  host:        ${host}`);
    console.log(`  keyLocation: ${keyLocation}`);
    console.log(`  urls:        ${urlList.length} (sumber: ${source})`);
    console.log(`  indexNow:    POST ${INDEXNOW_ENDPOINT}`);
    console.log(`  engines:     ${INDEXNOW_ENGINES}`);
    console.log(`  webSub:      POST ${WEBSUB_ENDPOINT} -> ${rssUrl}`);
    return;
  }

  let hasError = false;

  // 1. IndexNow
  const keyCheck = await verifyKeyFile(keyLocation, key, waitKeySeconds);
  if (!keyCheck.ok) {
    hasError = true;
    console.warn(`[submit-seo] IndexNow dilewati: ${keyLocation} belum siap (${keyCheck.error}).`);
  } else {
    try {
      const res = await fetch(INDEXNOW_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host, key, keyLocation, urlList }),
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 200 || res.status === 202) {
        console.log(`[submit-seo] OK IndexNow (HTTP ${res.status}): ${urlList.length} URL terkirim -> ${INDEXNOW_ENGINES}`);
      } else {
        hasError = true;
        const body = (await res.text()).slice(0, 300);
        console.warn(`[submit-seo] GAGAL IndexNow (HTTP ${res.status}): ${body}`);
      }
    } catch (err) {
      hasError = true;
      console.warn(`[submit-seo] GAGAL IndexNow: ${err.message}`);
    }
  }

  // 2. WebSub / PubSubHubbub (Google RSS Hub)
  try {
    const res = await fetch(WEBSUB_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `hub.mode=publish&hub.url=${encodeURIComponent(rssUrl)}`,
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 200 || res.status === 202 || res.status === 204) {
      console.log(`[submit-seo] OK WebSub/PubSubHubbub (HTTP ${res.status}): ${rssUrl} -> Google Feed Hub`);
    } else {
      hasError = true;
      const body = (await res.text()).slice(0, 300);
      console.warn(`[submit-seo] GAGAL WebSub (HTTP ${res.status}): ${body}`);
    }
  } catch (err) {
    hasError = true;
    console.warn(`[submit-seo] GAGAL WebSub: ${err.message}`);
  }

  if (hasError && !soft) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[submit-seo] ERROR: ${err.message}`);
  process.exit(1);
});
