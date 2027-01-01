# Project Agent Rules — GadgetKu

Aktifkan dan ikuti kedua skill berikut secara otomatis saat bekerja di repositori ini (keduanya sudah terpasang di `~/.gemini/skills/`):

## 1. `ponytail` (default: `full`)
- Panggil `lookup_skill` untuk `ponytail` pada setiap tugas coding, bug fix, refactoring, atau review, kecuali user meminta level lain (`/ponytail lite|full|ultra`) atau menonaktifkannya (`stop ponytail` / `normal mode`).
- Utamakan perubahan terkecil yang tuntas, tanpa abstraksi/dependensi/boilerplate yang tidak diminta, jaga struktur & konvensi repo, sertakan verifikasi untuk logika non-trivial, dan tutup jawaban dengan 1–2 baris hal yang dilewati/belum dicek serta risiko utama.
- Sub-skill tersedia sesuai kebutuhan: `ponytail-review`, `ponytail-audit`, `ponytail-debt`, `ponytail-gain`, `ponytail-help`, `ponytail-task-to-pr`.

## 2. `ui-ux-pro-max` (untuk semua tugas UI/UX)
- Panggil `lookup_skill` untuk `ui-ux-pro-max` pada setiap tugas yang mengubah struktur UI, desain visual, CSS, layout, tipografi, warna, chart, interaksi, responsivitas, atau aksesibilitas (`src/styles/*`, `src/scripts/*`, dan template HTML di `scripts/build.mjs`).
- Lewati `ui-ux-pro-max` untuk tugas murni backend/pipeline/aturan yang tidak mengubah tampilan (`scripts/sync.mjs`, `scripts/auto-publish-gadgetin.mjs`, `firestore.rules`, `.github/workflows/*`).
- Konteks stack GadgetKu yang wajib dipatuhi saat memakai `ui-ux-pro-max`:
  - Stack: static HTML/CSS/JS murni + `scripts/build.mjs` + `esbuild` + Firebase Hosting (`dist/`). Jangan tambahkan React, Tailwind, library ikon eksternal, atau webfont berat.
  - Pertahankan system font stack, CSS custom properties di `src/styles/main.css` & `src/styles/dashboard.css`, serta anggaran bobot mobile dan SEO yang diverifikasi oleh `npm run build && npm run verify`.
  - Jalankan pencarian lokal via `python3 ~/.gemini/skills/ui-ux-pro-max/scripts/search.py "<query>" --domain <domain>` (hindari mengasumsikan stack framework yang tidak dipakai repo ini).

## 3. Sinkronisasi Dua Arah (JagatReview ↔ GadgetKu)
- Setiap perubahan kode bersama (UI, CSS, script, dashboard, build, SEO, `firestore.rules`, atau skema konfigurasi) di `alharo/gadgetku` **wajib ikut diterapkan, diverifikasi (`npm run build && npm run verify`), di-commit, dan di-push ke `alharo/JagatReview`** — dan sebaliknya (kecuali user secara eksplisit meminta hanya untuk salah satu repo).
- **File bersama yang wajib disinkronkan:** `src/styles/*`, `src/scripts/*` (dengan menjaga konstanta spesifik repo), `scripts/build.mjs`, `scripts/sync.mjs`, `scripts/verify-build.mjs`, `scripts/submit-search-engines.mjs`, `firestore.rules`, `firebase-blueprint.json`, `AGENTS.md`, serta logika bersama di `scripts/auto-publish-*.mjs`.
- **Yang TIDAK boleh ditimpa antar-repo:** `site.config.json` (identitas, `siteName`, `brandLabel`, `brandParts`, `siteUrl`, verifikasi, `indexNowKey`, `defaultSubId`, `independenceNotice`), `src/assets/favicon.svg`, `data/*`, `src/assets/images/*`, `.firebaserc`, `firebase.json`, `firebase-applet-config.json`, nama file workflow/project deploy (`.github/workflows/*`), `workers/gadgetku-cron/`, serta konstanta spesifik repo (`GH_REPO`, `GH_WORKFLOW`, `PROD_HOSTS`, `STORE_KEY`, `defaultSubId`, sumber channel YouTube `@GadgetIn` vs `@JagatReview`).
- Karena Cloudflare Worker `gadgetku-cron` melakukan commit artikel otomatis setiap jam di menit `:17` (GadgetKu), `:23` (JagatReview), dan `:29` (KitabAudio), selalu jalankan `git pull --rebase origin main` sebelum `git push origin main`.

## 4. Standar Clone Berikutnya
- **Wajib daftarkan cron per jam di Cloudflare Worker `gadgetku-cron`** (`alharo/gadgetku/workers/gadgetku-cron/src/index.js` & `wrangler.jsonc`): tambahkan target repo + workflow `hourly-<channel>.yml` baru pada menit stagger unik (`+6` menit dari jadwal terakhir, mis. `:17`, `:23`, `:29`, `:35`, dst.), deploy ulang Worker ke Cloudflare sambil mempertahankan secret `GITHUB_TOKEN` (`keep_bindings: ["secret_text"]`) dan `observability`, lalu pastikan `GITHUB_TOKEN` Worker memiliki akses `actions:write` ke repo clone baru.
- **Teks atas & bawah wajib seragam** (diatur di `site.config.json` & default `src/scripts/dashboard.js`):
  - Notice bar (`noticeText`): `Ringkasan review independen — bukan situs resmi channel YouTube <sourceChannel>.`
  - Banner kicker/title: `<siteName> · Review Ringkas 2 Menit` / `Plus-Minus Jujur & Harga Asli`
  - Judul beranda (`siteTitle`): `Review Gadget Terbaru`
  - Subjudul beranda (`heroSubtitle`): `Ringkasan smartphone dan gadget terbaru dari referensi video publik <sourceChannel>: plus-minus jujur, estimasi harga, dan link toko resmi.`
  - Tagline footer (`tagline` / `footerText`): `Ringkasan Review Gadget Terbaru — Padat, Jujur, Informatif`
  - Catatan bawah footer (`.footer-note`): **hanya** teks `disclosure` afiliasi Shopee (pernyataan `independenceNotice` tetap tampil di `/tentang` dan `llms*.txt`).
- **Yang dibedakan per clone:**
  - Identitas di `site.config.json` (`siteName`, `brandLabel`, `brandParts`, `handle`, `sourceChannel`, `siteUrl`, `githubRepo`, `githubWorkflow`, `defaultSubId`, `indexNowKey`, dan token verifikasi).
  - `src/assets/favicon.svg` (sumber tunggal untuk favicon, `.brand-mark`, `.yt-avatar`, dan `.yt-avatar-sm`).
  - Kategori publik dibatasi **maksimal 5 kategori** dan mengikuti artikel yang sudah dipublish secara otomatis melalui `resolveActiveCategories` di `scripts/build.mjs` serta diklasifikasi dinamis oleh `classifyArticleCategory` di `scripts/auto-publish-*.mjs` (jangan tampilkan kategori kosong `0` artikel; sesuaikan daftar kategori di `site.config.json` dengan karakter konten channel masing-masing).
- Jaga `scripts/build.mjs` dan `src/styles/main.css` tetap 100% config-driven dan **identik byte-for-byte** antar-clone.

## Sinergi
- Gunakan `ui-ux-pro-max` untuk memastikan kualitas UX, kontras, responsivitas, dan aksesibilitas; gunakan `ponytail` agar implementasinya tetap ringkas, minim diff, dan bebas over-engineering.
