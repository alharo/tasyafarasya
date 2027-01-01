# Tasya Farasya (`tasyafarasya.web.app`)

Situs rangkuman **review produk kecantikan terbaru** (makeup, skincare, parfum, unboxing luxury beauty, dan haircare/tools) dari referensi video publik Tasya Farasya (`@tasyafarasya25`) bergaya ringkas, padat, dan ringan di HP (*WebP* terkompresi, *system font*, pipeline statis otomatis ke Firebase Hosting, dilengkapi **Admin Dashboard** & **Auto-Publisher khusus produk kecantikan**).

> **Catatan independen:** `tasyafarasya.web.app` bukan situs resmi channel YouTube Tasya Farasya (`@tasyafarasya25`). Seluruh artikel diringkas ulang secara orisinal dengan mencantumkan tautan referensi video publiknya.

## Perintah Utama

```bash
npm run auto-article -- --dry-run --count=10  # Uji pemilihan hingga 10 video berikutnya dari YouTube @tasyafarasya25
npm run sync                   # Sinkronkan data/articles.csv (+ overlay Firestore) -> data/articles.json
npm run build                  # Bangun seluruh halaman statis, sitemap, RSS, llms.txt & aset ke dist/
npm run verify                 # Verifikasi unit test, kepatuhan Shopee, budget mobile, SEO & JSON-LD
npm run deploy                 # Build, verify, & deploy ke tasyafarasya.web.app
```

## Otomatisasi Artikel & Deploy (GitHub Actions)

Workflow `.github/workflows/hourly-tasyafarasya.yml` berjalan untuk:
1. Mengecek video baru dan mengindeks antrean channel `@tasyafarasya25` (`UCJCSL8IJfD4d5nunRrmrT1Q`) ke `data/channel-queue.json`.
2. Mengambil detail video, menghasilkan ringkasan artikel terstruktur, mengompres thumbnail WebP, dan menyimpannya ke `data/articles.csv`.
3. Melakukan `sync`, `build`, `verify`, commit `[skip ci]`, dan deploy ke `https://tasyafarasya.web.app`.

### Secret & Variable GitHub Actions
Tambahkan secret berikut di **Settings → Secrets and variables → Actions** repo `alharo/tasyafarasya`:
- `FIREBASE_TOKEN` (wajib untuk auto-deploy ke Firebase Hosting `tasyafarasya`)
- `GEMINI_API_KEY` (opsional, untuk ringkasan AI otomatis; mendukung fallback `GROQ_API_KEY` / `OPENROUTER_API_KEY`)
- `SHOPEE_AFFILIATE_ID` (opsional, untuk auto-wrap tautan afiliasi Shopee)
