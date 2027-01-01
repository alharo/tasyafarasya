(() => {
  const STORE_KEY = 'tasyafarasya_cmp_v1';
  const MAX_CMP = 3;
  const FMT = new Intl.NumberFormat('id-ID');
  const PROD_HOSTS = new Set(['tasyafarasya.web.app', 'tasyafarasya.firebaseapp.com']);

  let articles = [];
  let picked = loadPicked();
  let activeCat = 'all';
  let applyFilterFn = null;
  let activeShopeeAffId = '';
  let activeDefaultSubId = 'webapp_tasyafarasya';
  let hiddenSet = new Set();
  let userFiltered = false;
  let activeChTab = 'home';
  let applyTabFn = null;
  const $ = (id) => document.getElementById(id);
  const qs = (s, r = document) => r.querySelector(s);
  const qsa = (s, r = document) => r.querySelectorAll(s);

  function loadPicked() {
    try {
      const raw = sessionStorage.getItem(STORE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((s) => typeof s === 'string').slice(0, MAX_CMP) : [];
    } catch { return []; }
  }
  function savePicked() {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(picked)); } catch {}
  }
  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function cssEsc(v) {
    return String(v ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }
  function rupiah(n) { return `Rp ${FMT.format(Number(n) || 0)}`; }
  function safeUrl(u) {
    return typeof u === 'string' && /^https:\/\//i.test(u.trim()) ? u.trim() : '';
  }
  const STRIP_QS = new Set(['sp_atk', 'xptdk', 'uls_trackid', 'c', 'pid', 'affiliate_id', 'sub_id', 'mmp_pid', 'd_id', 'smtt', 'deep_and_web', 'exp_group', 'extraparams', '__mobile__']);
  const cleanSlot = (v) => String(v ?? '').trim().replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 45);
  function formatShopeeSubId(subId, meta = {}) {
    const raw = String(subId ?? '').trim();
    if (raw) {
      const parts = raw.split('-').map(cleanSlot).filter(Boolean).slice(0, 5);
      if (parts.length) return parts.join('-');
    }
    return [cleanSlot(meta.defaultSubId || activeDefaultSubId), cleanSlot(meta.category), cleanSlot(meta.slug)].filter(Boolean).slice(0, 5).join('-') || 'webapp_tasyafarasya';
  }
  function cleanShopeeOrigin(c) {
    try {
      const u = new URL(String(c ?? '').trim());
      if (u.protocol !== 'https:') return '';
      const h = u.hostname.toLowerCase();
      if (h !== 'shopee.co.id' && h !== 'www.shopee.co.id' && h !== 'm.shopee.co.id') return '';
      if (/^\/universal-link\/product\//i.test(u.pathname)) u.pathname = u.pathname.replace(/^\/universal-link/i, '');
      else if (/^\/opaanlp\/(\d+)\/(\d+)/i.test(u.pathname)) u.pathname = u.pathname.replace(/^\/opaanlp\/(\d+)\/(\d+).*/i, '/product/$1/$2');
      for (const k of Array.from(u.searchParams.keys())) {
        const lk = k.toLowerCase();
        if (lk.startsWith('utm_') || lk.startsWith('gads_') || lk.startsWith('af_') || STRIP_QS.has(lk) || ((k === '/' || k === '') && !u.searchParams.get(k))) u.searchParams.delete(k);
      }
      if (u.search === '?/' || u.search === '?') u.search = '';
      return u.toString();
    } catch { return ''; }
  }
  function wrapShopeeAffiliateUrl(rawUrl, affId, subId = '', meta = {}) {
    const s = String(rawUrl ?? '').trim();
    const id = String(affId ?? '').trim();
    if (!/^[0-9]{4,24}$/.test(id)) return s;
    try {
      const p = new URL(s);
      if (p.protocol !== 'https:') return s;
      const h = p.hostname.toLowerCase();
      let cleaned = '';
      let subIn = subId;
      if (h === 's.shopee.co.id' && p.pathname === '/an_redir') {
        cleaned = cleanShopeeOrigin(p.searchParams.get('origin_link') || '');
        if (!subIn) subIn = p.searchParams.get('sub_id') || '';
      } else if (h === 'shopee.co.id' || h === 'www.shopee.co.id' || h === 'm.shopee.co.id') {
        cleaned = cleanShopeeOrigin(p.toString());
      }
      if (!cleaned) return s;
      const finalSub = formatShopeeSubId(subIn, meta);
      return `https://s.shopee.co.id/an_redir?origin_link=${encodeURIComponent(cleaned)}&affiliate_id=${encodeURIComponent(id)}&sub_id=${encodeURIComponent(finalSub)}`;
    } catch { return s; }
  }
  function resolveAffUrl(url, subId = '', category = '', slug = '') {
    const clean = safeUrl(url);
    return clean ? wrapShopeeAffiliateUrl(clean, activeShopeeAffId, subId, { defaultSubId: activeDefaultSubId, category, slug }) : '#';
  }
  function applyAffiliateLinks() {
    if (!/^[0-9]{4,24}$/.test(activeShopeeAffId)) return;
    qsa('a[data-affiliate-link="true"]').forEach((a) => {
      const next = resolveAffUrl(a.href, a.getAttribute('data-sub-id') || '', a.getAttribute('data-category') || '', a.getAttribute('data-slug') || '');
      if (next && next !== '#') a.href = next;
    });
    articles = articles.map((x) => ({ ...x, affiliateUrl: resolveAffUrl(x.affiliateUrl, x.subId, x.category, x.slug) }));
  }
  function imgPath(img) {
    if (!img) return '/assets/images/iqoo-16.webp';
    return /^https?:\/\//i.test(img) ? img : `/assets/images/${img}`;
  }
  function formatDateId(iso) {
    try {
      const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
      if (Number.isNaN(d.getTime())) return String(iso || '');
      return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
    } catch { return String(iso || ''); }
  }
  function getFsConfig() {
    const meta = qs('meta[name="gk-telemetry"]');
    if (!meta) return null;
    try {
      const cfg = JSON.parse(meta.content);
      return cfg?.projectId && cfg?.apiKey && cfg?.databaseId ? cfg : null;
    } catch { return null; }
  }
  function decodeFsVal(v) {
    if (!v || typeof v !== 'object') return undefined;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('booleanValue' in v) return Boolean(v.booleanValue);
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeFsVal);
    return undefined;
  }
  function decodeFsDoc(doc) {
    const out = {};
    for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = decodeFsVal(v);
    return out;
  }

  function toast(msg) {
    const el = $('app-toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function initChannelTabs() {
    const tabBtns = Array.from(qsa('[data-ch-tab]'));
    const spot = $('channel-spotlight');
    const shelf = $('worth-shelf');
    const videos = $('channel-videos');
    const playlists = qs('.cat-explore');
    const setTab = (tab) => {
      activeChTab = tab;
      tabBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.chTab === tab)));
      const q = ($('filter-search')?.value ?? '').trim();
      const filtering = Boolean(q) || activeCat !== 'all';
      if (spot) spot.hidden = filtering || tab !== 'home';
      if (shelf) shelf.hidden = filtering || tab !== 'home';
      if (videos) videos.hidden = !filtering && tab === 'playlists';
      if (playlists) playlists.hidden = filtering || tab !== 'playlists';
    };
    applyTabFn = setTab;
    tabBtns.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.chTab || 'home')));
    $('ch-search-focus')?.addEventListener('click', () => {
      const s = $('filter-search');
      if (s) { s.scrollIntoView({ block: 'center' }); s.focus(); }
    });
  }

  function initFilters() {
    const grid = $('feed-grid');
    if (!grid) return;

    const search = $('filter-search');
    const sort = $('filter-sort');
    const chips = Array.from(qsa('[data-cat-chip]'));
    const countEl = $('results-count');
    const emptyEl = $('empty-state');
    const sentinel = $('feed-sentinel');
    const videos = $('channel-videos');
    const isPaged = grid.dataset.paged === '1';
    const pageSize = Number(grid.dataset.pageSize) || 12;
    let visibleLimit = pageSize;
    let lastShown = [];
    let renderedCount = qsa('[data-article-card]', grid).length;
    let lastTotal = Number(grid.dataset.total) || renderedCount;
    let lastFiltering = false;
    let wantMore = false;

    const sortList = (list, s, getScore, getPrice, getDate, tie) => {
      if (s === 'score-desc') list.sort((a, b) => getScore(b) - getScore(a));
      else if (s === 'price-asc') list.sort((a, b) => getPrice(a) - getPrice(b));
      else if (s === 'price-desc') list.sort((a, b) => getPrice(b) - getPrice(a));
      else list.sort((a, b) => String(getDate(b) || '').localeCompare(String(getDate(a) || '')) || tie(a, b));
    };

    const updateCount = () => {
      if (countEl) countEl.textContent = `Menampilkan ${renderedCount} dari ${lastShown.length} review${lastFiltering ? ` (total ${lastTotal})` : ''}`;
    };
    const updateSentinel = () => {
      if (sentinel) sentinel.hidden = !isPaged || renderedCount >= lastShown.length;
    };
    const nearBottom = () => sentinel && !sentinel.hidden && sentinel.getBoundingClientRect().top <= window.innerHeight + 420;

    function loadMore() {
      if (!isPaged || videos?.hidden) return;
      if (!articles.length) { wantMore = true; return; }
      if (renderedCount >= lastShown.length) { wantMore = false; updateSentinel(); return; }
      wantMore = false;
      const next = lastShown.slice(renderedCount, renderedCount + pageSize);
      if (!next.length) { updateSentinel(); return; }
      visibleLimit = Math.max(visibleLimit, renderedCount + next.length);
      renderedCount += next.length;
      grid.insertAdjacentHTML('beforeend', next.map(buildCardHtml).join(''));
      updateCompareUI();
      updateCount();
      updateSentinel();
    }

    function apply(force = false) {
      const q = (search?.value ?? '').trim().toLowerCase();
      const s = sort?.value ?? 'latest';
      const filtering = Boolean(q) || activeCat !== 'all';

      if (isPaged && filtering && activeChTab === 'playlists') activeChTab = 'videos';
      if (applyTabFn) applyTabFn(activeChTab);

      if (isPaged && articles.length) {
        const live = articles.filter((a) => !hiddenSet.has(a.slug));
        const shown = live.filter((a) => (activeCat === 'all' || a.category === activeCat) && (!q || `${a.productName} ${a.brand} ${a.title} ${a.tldr}`.toLowerCase().includes(q)));
        sortList(shown, s, (x) => Number(x.score) || 0, (x) => Number(x.priceIdr) || 0, (x) => x.videoDate, () => 0);
        lastShown = shown;
        lastTotal = live.length;
        lastFiltering = filtering;

        if (force || filtering || s !== 'latest' || visibleLimit > pageSize) {
          const visible = shown.slice(0, visibleLimit);
          grid.innerHTML = visible.map(buildCardHtml).join('');
          renderedCount = visible.length;
          updateCompareUI();
        } else {
          renderedCount = qsa('[data-article-card]', grid).length;
        }

        updateCount();
        if (emptyEl) emptyEl.hidden = shown.length > 0;
        updateSentinel();
        if (wantMore || nearBottom()) loadMore();
        return;
      }

      const cards = Array.from(qsa('[data-article-card]', grid));
      const indexed = cards.map((card, i) => ({ card, i }));
      const liveCards = indexed.filter(({ card }) => card.dataset.hiddenByAdmin !== '1' && !hiddenSet.has(card.dataset.slug));
      const shown = liveCards.filter(({ card }) => (activeCat === 'all' || card.dataset.category === activeCat) && (!q || `${card.dataset.name} ${card.dataset.brand} ${card.dataset.title} ${card.dataset.tldr}`.toLowerCase().includes(q)));
      sortList(shown, s, (x) => Number(x.card.dataset.score), (x) => Number(x.card.dataset.price), (x) => x.card.dataset.date, (a, b) => a.i - b.i);

      const visibleSet = new Set(shown.map((x) => x.card));
      indexed.forEach(({ card }) => { card.hidden = !visibleSet.has(card); });
      const frag = document.createDocumentFragment();
      shown.forEach(({ card }) => frag.appendChild(card));
      grid.appendChild(frag);
      if (countEl) countEl.textContent = `${shown.length} dari ${liveCards.length} review`;
      if (emptyEl) emptyEl.hidden = shown.length > 0;
    }

    applyFilterFn = apply;
    const onChange = () => { userFiltered = true; visibleLimit = pageSize; apply(true); };
    qs('.yt-search')?.addEventListener('submit', (e) => {
      if (isPaged) { e.preventDefault(); onChange(); }
    });
    const initQ = isPaged ? (new URLSearchParams(location.search).get('q') || '').trim() : '';
    if (initQ && search) { search.value = initQ; userFiltered = true; }
    chips.forEach((btn) => btn.addEventListener('click', () => {
      activeCat = btn.dataset.catChip || 'all';
      chips.forEach((c) => c.setAttribute('aria-pressed', String(c === btn)));
      onChange();
    }));
    let stT;
    search?.addEventListener('input', () => {
      onChange();
      clearTimeout(stT);
      if ((search.value || '').trim().length >= 2) stT = setTimeout(() => sendTelemetry('search', { category: activeCat === 'all' ? '' : activeCat }), 900);
    });
    sort?.addEventListener('change', onChange);
    $('filter-reset')?.addEventListener('click', () => {
      activeCat = 'all';
      chips.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.catChip === 'all')));
      if (search) search.value = '';
      if (sort) sort.value = 'latest';
      activeChTab = 'home';
      onChange();
    });

    if (isPaged && sentinel) {
      if ('IntersectionObserver' in window) {
        new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) loadMore();
        }, { rootMargin: '420px 0px' }).observe(sentinel);
      } else {
        window.addEventListener('scroll', () => { if (nearBottom()) loadMore(); }, { passive: true });
      }
    }
  }

  function initShelf() {
    const shelf = $('worth-shelf');
    if (!shelf) return;
    const track = qs('.shelf-track', shelf);
    const prev = qs('[data-shelf-dir="prev"]', shelf);
    const next = qs('[data-shelf-dir="next"]', shelf);
    const status = $('shelf-status');
    const slides = track ? Array.from(qsa('.shelf-card', track)) : [];
    if (!track || !slides.length) return;

    const rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let settled = 0;
    let interacted = false;
    let fbT;

    const pos = (el) => el.offsetLeft - slides[0].offsetLeft;
    const nearest = () => {
      let best = 0;
      let min = Infinity;
      slides.forEach((el, i) => {
        const d = Math.abs(pos(el) - track.scrollLeft);
        if (d < min) { min = d; best = i; }
      });
      return best;
    };

    const sync = (announce) => {
      clearTimeout(fbT);
      const idx = nearest();
      const atStart = track.scrollLeft <= 4;
      const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
      if (prev) {
        prev.disabled = atStart;
        if (atStart && document.activeElement === prev && next && !atEnd) next.focus();
      }
      if (next) {
        next.disabled = atEnd;
        if (atEnd && document.activeElement === next && prev && !atStart) prev.focus();
      }
      if (announce && idx !== settled && status) status.textContent = `Pilihan ${idx + 1} dari ${slides.length}`;
      settled = idx;
    };

    const go = (dir) => {
      interacted = true;
      const target = Math.max(0, Math.min(slides.length - 1, nearest() + dir));
      track.scrollBy({ left: pos(slides[target]) - track.scrollLeft, behavior: rm ? 'auto' : 'smooth' });
      if (status) status.textContent = `Pilihan ${target + 1} dari ${slides.length}`;
      settled = target;
      clearTimeout(fbT);
      fbT = setTimeout(() => sync(false), 360);
    };
    prev?.addEventListener('click', () => go(-1));
    next?.addEventListener('click', () => go(1));
    if ('onscrollend' in window) {
      track.addEventListener('scrollend', () => sync(interacted), { passive: true });
    } else {
      let t;
      track.addEventListener('scroll', () => { interacted = true; clearTimeout(t); t = setTimeout(() => sync(true), 140); }, { passive: true });
    }
    track.addEventListener('pointerdown', () => { interacted = true; }, { passive: true });
    window.addEventListener('resize', () => sync(false), { passive: true });
    sync(false);
  }

  function updateCompareUI() {
    qsa('[data-compare-toggle]').forEach((btn) => {
      const slug = btn.dataset.compareToggle;
      const on = picked.includes(slug);
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? 'Dipilih' : 'Bandingkan';
      btn.closest('.card')?.classList.toggle('card-selected', on);
    });

    const tray = $('compare-tray');
    const chips = $('compare-chips');
    const openBtn = $('open-compare-btn');
    if (!tray || !chips || !openBtn) return;

    if (picked.length === 0) {
      tray.hidden = true;
      chips.innerHTML = '';
      return;
    }

    tray.hidden = false;
    chips.innerHTML = picked
      .map((slug) => {
        const a = articles.find((x) => x.slug === slug);
        const label = a ? a.productName : slug;
        return `<span class="compare-chip">${esc(label)} <button type="button" data-rm-cmp="${esc(slug)}" aria-label="Hapus ${esc(label)}">×</button></span>`;
      })
      .join('');
    qsa('[data-rm-cmp]', chips).forEach((b) =>
      b.addEventListener('click', () => toggle(b.dataset.rmCmp))
    );
    openBtn.textContent = `Bandingkan (${picked.length})`;
  }

  function toggle(slug) {
    if (!slug) return;
    if (picked.includes(slug)) {
      picked = picked.filter((s) => s !== slug);
    } else {
      if (picked.length >= MAX_CMP) {
        toast(`Maksimal ${MAX_CMP} gadget sekaligus.`);
        return;
      }
      picked = [...picked, slug];
    }
    savePicked();
    updateCompareUI();
  }

  function renderDialog() {
    const body = $('compare-dialog-body');
    if (!body) return;
    const items = picked.map((s) => articles.find((a) => a.slug === s)).filter(Boolean);
    if (!items.length) {
      body.innerHTML = '<p>Pilih minimal 1 review gadget untuk dibandingkan.</p>';
      return;
    }

    const minPrice = Math.min(...items.map((a) => Number(a.priceIdr) || 0));
    const maxScore = Math.max(...items.map((a) => Number(a.score) || 0));
    const keys = Array.from(new Set(items.flatMap((a) => Object.keys(a.specs || {})))).slice(0, 6);
    const styleVars = items.map((a, i) => `--label-${i + 2}: "${cssEsc(a.productName)}";`).join(' ');

    body.innerHTML = `
      <div tabindex="0" role="region" aria-label="Tabel perbandingan pilihan" class="table-wrapper">
        <table class="compare-table" style="${esc(styleVars)}">
          <caption class="sr-only">Perbandingan ${items.length} gadget pilihan</caption>
          <thead>
            <tr>
              <th scope="col">Aspek</th>
              ${items.map((a) => `<th scope="col">${esc(a.productName)}<span class="col-sub">${esc(a.priceLabel)}</span></th>`).join('')}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Skor Ringkas</th>
              ${items.map((a) => `<td class="${items.length > 1 && Number(a.score) === maxScore ? 'cell-winner' : ''} mono">${Number(a.score).toFixed(1)}/10</td>`).join('')}
            </tr>
            <tr>
              <th scope="row">Estimasi Harga</th>
              ${items.map((a) => `<td class="${items.length > 1 && Number(a.priceIdr) === minPrice ? 'cell-winner' : ''} mono">${rupiah(a.priceIdr)}${items.length > 1 && Number(a.priceIdr) === minPrice ? ' (Termurah)' : ''}</td>`).join('')}
            </tr>
            ${keys.map((k) => `<tr><th scope="row">${esc(k)}</th>${items.map((a) => `<td>${esc(a.specs?.[k] ?? '—')}</td>`).join('')}</tr>`).join('')}
            <tr>
              <th scope="row">Toko Resmi</th>
              ${items.map((a) => `<td><a class="btn btn-primary btn-sm" href="${esc(resolveAffUrl(a.affiliateUrl, a.subId, a.category, a.slug))}" target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId || '')}" data-category="${esc(a.category || '')}">Cek Shopee</a></td>`).join('')}
            </tr>
          </tbody>
        </table>
      </div>
      <p class="disclaimer-inline">Harga estimasi dapat berubah sewaktu-waktu sesuai promo resmi Shopee. Tautan mengandung tautan afiliasi tanpa biaya tambahan.</p>
    `;
  }

  function initCompare() {
    document.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-compare-toggle]');
      if (btn) toggle(btn.dataset.compareToggle);
    });
    $('reset-compare-btn')?.addEventListener('click', () => {
      picked = []; savePicked(); updateCompareUI();
    });

    const dialog = $('compare-dialog');
    const openBtn = $('open-compare-btn');
    if (dialog && openBtn) {
      openBtn.addEventListener('click', () => {
        renderDialog();
        dialog.showModal();
        sendTelemetry('compare_open', { slug: picked.join(',').slice(0, 80).replace(/[^a-z0-9-]/g, '') });
      });
      dialog.addEventListener('close', () => { dialog.returnValue = ''; });
    }
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e, el) => {
        const r = el.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      qsa('dialog[closedby="any"]').forEach((d) => {
        let downOut = false;
        d.addEventListener('pointerdown', (e) => { downOut = outside(e, d); });
        d.addEventListener('pointerup', (e) => { if (downOut && outside(e, d)) d.close(); });
      });
    }
    updateCompareUI();
  }

  function rndId(n) {
    const cs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const b = new Uint8Array(n);
    crypto.getRandomValues(b);
    let s = '';
    for (let i = 0; i < n; i += 1) s += cs[b[i] % cs.length];
    return s;
  }
  function getSid() {
    try {
      let s = sessionStorage.getItem('gk_sid_v1');
      if (!s || !/^[a-zA-Z0-9]{8,16}$/.test(s)) { s = rndId(12); sessionStorage.setItem('gk_sid_v1', s); }
      return s;
    } catch { return rndId(12); }
  }
  function cleanRefHost() {
    try {
      if (!document.referrer) return 'direct';
      const h = new URL(document.referrer).hostname.replace(/[^a-zA-Z0-9.-]/g, '').slice(0, 100).replace(/^[.-]+|[.-]+$/g, '');
      if (!h || h === location.hostname) return 'direct';
      return h;
    } catch { return 'direct'; }
  }
  const TZ_RAW = 'ID:Jakarta=WIB (Jawa/Sumatra),Pontianak=WIB (Kalimantan),Makassar=WITA,Jayapura=WIT|SG:Singapore|MY:Kuala_Lumpur,Kuching=Sarawak|TH:Bangkok|PH:Manila|VN:Ho_Chi_Minh|JP:Tokyo|KR:Seoul|HK:Hong_Kong|TW:Taipei|CN:Shanghai|IN:Kolkata=India|AE:Dubai|AU:Sydney,Melbourne,Perth,Brisbane|GB:London|DE:Berlin|FR:Paris|NL:Amsterdam|US:New_York=Eastern,Chicago=Central,Denver=Mountain,Los_Angeles=Pacific,Phoenix=Arizona|CA:Toronto,Vancouver';
  const cleanReg = (v) => String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9 .,'()/_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const normGeo = (c, r) => ({ country: /^[A-Z]{2}$/.test(c || '') ? c : '', region: cleanReg(r) });
  const getTz = () => { try { return String(Intl.DateTimeFormat().resolvedOptions().timeZone || '').replace(/[^A-Za-z0-9_/+.-]/g, '').slice(0, 60); } catch { return ''; } };
  const getLang = () => { const l = String(navigator.language || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 16); return /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(l) ? l : ''; };
  function geoFromTz(tz, lang) {
    const city = String(tz || '').split('/').pop();
    if (city) {
      for (const grp of TZ_RAW.split('|')) {
        const [cc, rest] = grp.split(':');
        for (const item of rest.split(',')) {
          const [k, v] = item.split('=');
          if (k === city) return { country: cc, region: v || k.replace(/_/g, ' ') };
        }
      }
    }
    const m = String(lang || '').match(/-([A-Za-z]{2})\b/);
    return { country: m ? m[1].toUpperCase() : '', region: '' };
  }
  function readGeoCache() {
    try {
      const g = JSON.parse(sessionStorage.getItem('gk_geo_v1') || 'null');
      return g && typeof g === 'object' ? normGeo(g.country, g.region) : null;
    } catch { return null; }
  }
  const pickFirst = (src, list, fb) => (list.find(([, re]) => re.test(src)) || [fb])[0];
  function detectDevice() {
    const w = window.innerWidth || 0;
    return w < 768 ? 'mobile' : w <= 1024 && (navigator.maxTouchPoints > 1 || /iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(navigator.userAgent || '')) ? 'tablet' : 'desktop';
  }
  function detectOs() {
    const s = `${navigator.userAgentData?.platform || ''} ${navigator.userAgent || ''}`;
    return /iPhone|iPad|iPod/i.test(s) || (/Mac/i.test(s) && navigator.maxTouchPoints > 1) ? 'iOS'
      : pickFirst(s, [['Android', /Android/i], ['ChromeOS', /CrOS|Chrome OS/i], ['Windows', /Win/i], ['macOS', /Mac/i], ['Linux', /Linux|X11/i]], 'Other');
  }
  const detectBrowser = () => pickFirst(navigator.userAgent || '', [
    ['In-App', /Instagram|FBAN|FBAV|Line\/|musical_ly|Bytedance|TikTok|MicroMessenger|WhatsApp|;\s*wv\)/i],
    ['Samsung Internet', /SamsungBrowser/i], ['Edge', /Edg(?:A|iOS)?\//i], ['Opera', /OPR\/|Opera/i],
    ['Firefox', /Firefox\/|FxiOS\//i], ['Chrome', /Chrome\/|CriOS\//i], ['Safari', /Safari\//i],
  ], 'Other');
  const getScreen = () => { const s = `${Math.round(screen.width || 0)}x${Math.round(screen.height || 0)}`; return /^[0-9]{2,4}x[0-9]{2,4}$/.test(s) ? s : ''; };
  let geoPromise = null;
  function resolveGeo() {
    const hit = readGeoCache();
    if (hit) return Promise.resolve(hit);
    if (geoPromise) return geoPromise;
    const fb = geoFromTz(getTz(), getLang());
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 1400) : null;
    const save = (o) => { try { sessionStorage.setItem('gk_geo_v1', JSON.stringify(o)); } catch {} return o; };
    geoPromise = fetch('https://get.geojs.io/v1/ip/geo.json', ctrl ? { signal: ctrl.signal } : {})
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { const g = normGeo(String(d?.country_code || '').toUpperCase(), d?.region || d?.city); return save({ country: g.country || fb.country, region: g.region || fb.region }); })
      .catch(() => save(fb))
      .finally(() => t && clearTimeout(t));
    return geoPromise;
  }
  function sendTelemetry(type, extra = {}) {
    if (!PROD_HOSTS.has(location.hostname) || location.pathname.startsWith('/dashboard')) return;
    const cfg = getFsConfig();
    if (!cfg) return;
    const p = (location.pathname.replace(/[^a-zA-Z0-9/_-]/g, '').replace(/\/{2,}/g, '/') || '/').slice(0, 120);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const docName = `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/telemetry_events/${rndId(20)}`;
    const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${encodeURIComponent(cfg.databaseId)}/documents:commit?key=${encodeURIComponent(cfg.apiKey)}`;
    const g0 = extra.geo || readGeoCache() || geoFromTz(getTz(), getLang());
    const geo = normGeo(g0?.country, g0?.region);
    const sv = (v) => ({ stringValue: String(v ?? '') });
    const body = JSON.stringify({
      writes: [{
        update: {
          name: docName,
          fields: {
            type: sv(type),
            path: sv(p),
            slug: sv(String(extra.slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80)),
            subId: sv(String(extra.subId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)),
            category: sv(String(extra.category || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40)),
            device: sv(detectDevice()),
            os: sv(detectOs()),
            browser: sv(detectBrowser()),
            country: sv(geo.country),
            region: sv(geo.region),
            tz: sv(getTz()),
            lang: sv(getLang()),
            screen: sv(getScreen()),
            referrerHost: sv(cleanRefHost()),
            day: sv(day),
            sessionHash: sv(getSid()),
          },
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      }],
    });
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  }
  function initTelemetry() {
    const dyn = $('dynamic-article');
    if (!dyn) {
      const pvEl = qs('[data-page-slug]');
      const pKey = `gk_pv_${location.pathname}`;
      let seen = false;
      try { seen = sessionStorage.getItem(pKey) === '1'; if (!seen) sessionStorage.setItem(pKey, '1'); } catch {}
      if (!seen) {
        const slug = pvEl?.getAttribute('data-page-slug') || '';
        const category = pvEl?.getAttribute('data-page-category') || '';
        resolveGeo().then((geo) => sendTelemetry('page_view', { slug, category, geo }));
      }
    }
    document.addEventListener('click', (e) => {
      const a = e.target?.closest?.('[data-affiliate-link="true"]');
      if (!a) return;
      sendTelemetry('affiliate_click', {
        slug: a.getAttribute('data-slug') || '',
        subId: a.getAttribute('data-sub-id') || '',
        category: a.getAttribute('data-category') || '',
      });
    });
  }

  const affAttrs = (a) => `target="_blank" rel="sponsored nofollow noopener noreferrer" data-affiliate-link="true" data-slug="${esc(a.slug)}" data-sub-id="${esc(a.subId || '')}" data-category="${esc(a.category || '')}"`;

  function buildCardHtml(a) {
    const aff = resolveAffUrl(a.affiliateUrl, a.subId, a.category, a.slug);
    return `<article class="card" data-article-card data-slug="${esc(a.slug)}" data-category="${esc(a.category)}"><div class="card-thumb"><img src="${esc(imgPath(a.image))}" alt="${esc(a.imageAlt || a.productName)}" width="800" height="450" loading="lazy">${a.verdictBadge ? `<span class="yt-thumb-verdict">${esc(a.verdictBadge)}</span>` : ''}<span class="yt-thumb-score">${Number(a.score || 0).toFixed(1)}/10</span></div><div class="card-body"><h3><a class="card-link" href="/review/${esc(a.slug)}">${esc(a.title)}</a></h3><p class="card-meta"><span class="price-tag">${esc(a.priceLabel || rupiah(a.priceIdr))}</span> &middot; ${esc(a.readTime || '2 mnt baca')} &middot; ${esc(formatDateId(a.videoDate))}</p><p class="card-tldr">${esc(a.tldr || '')}</p></div><footer><a class="btn btn-primary btn-sm" href="${esc(aff)}" ${affAttrs(a)}>Cek Shopee</a><button type="button" class="btn btn-compare" data-compare-toggle="${esc(a.slug)}" aria-pressed="false" aria-label="Bandingkan ${esc(a.productName)}">Bandingkan</button></footer></article>`;
  }

  function applySiteSettings(st) {
    if (!st) return;
    if (typeof st.shopeeAffiliateId === 'string') activeShopeeAffId = st.shopeeAffiliateId.trim();
    if (typeof st.defaultSubId === 'string' && st.defaultSubId.trim()) activeDefaultSubId = st.defaultSubId.trim();
    const noticeEl = qs('.notice-bar');
    if (noticeEl && st.noticeText) noticeEl.textContent = st.noticeText;
    const isHome = location.pathname === '/' || location.pathname === '/index.html';
    if (isHome && typeof st.siteTitle === 'string' && st.siteTitle.trim()) {
      const t = st.siteTitle.trim();
      const heroTitle = $('hero-title') || qs('.hero h1');
      if (heroTitle) heroTitle.textContent = t;
      document.title = /tasya\s*farasya/i.test(t) ? t : `${t} | Tasya Farasya`;
    }
    const heroSub = qs('.hero-sub');
    if (heroSub && isHome && st.tagline) heroSub.textContent = st.tagline;
    const footerTag = qs('.footer-tagline');
    if (footerTag && typeof st.footerText === 'string') {
      footerTag.textContent = st.footerText;
      footerTag.hidden = !st.footerText;
    }
    const footerNote = qs('.footer-note');
    if (footerNote && st.disclosureText) footerNote.textContent = st.disclosureText;
    const bannerEl = $('site-banner');
    if (bannerEl && st.bannerEnabled && st.bannerText) {
      const bUrl = safeUrl(st.bannerUrl);
      const wrapped = bUrl ? resolveAffUrl(bUrl, `${activeDefaultSubId}-banner`, '', '') : '';
      bannerEl.innerHTML = wrapped && wrapped !== '#'
        ? `<a href="${esc(wrapped)}" target="_blank" rel="sponsored nofollow noopener noreferrer">${esc(st.bannerText)}</a>`
        : esc(st.bannerText);
      bannerEl.hidden = false;
    }
  }

  async function hydrateFromFirestore() {
    const cfg = getFsConfig();
    if (!cfg) return;
    const base = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;
    const keyQ = `?key=${encodeURIComponent(cfg.apiKey)}`;
    const dynEl = $('dynamic-article');

    const loadSettings = fetch(`${base}/site_settings/general${keyQ}`)
      .then((sr) => (sr.ok ? sr.json() : null))
      .then((sd) => (sd ? decodeFsDoc(sd) : null))
      .catch(() => null);

    if (dynEl) {
      const m = location.pathname.match(/^\/review\/([a-z0-9-]+)\/?$/i);
      if (!m) {
        dynEl.innerHTML = '<div class="prose" style="margin-inline:auto; text-align:center;"><h1>Artikel Tidak Ditemukan</h1><a class="btn btn-primary" href="/">Kembali ke Review</a></div>';
        return;
      }
      try {
        const [st, res] = await Promise.all([loadSettings, fetch(`${base}/articles/${encodeURIComponent(m[1].toLowerCase())}${keyQ}`)]);
        applySiteSettings(st);
        if (!res.ok) throw 0;
        const docData = decodeFsDoc(await res.json());
        if (docData.status !== 'publish') throw 0;
        window.__gkRenderDyn?.(docData, dynEl, { esc, rupiah, imgPath, safeUrl, formatDateId, resolveAffUrl, affAttrs, resolveGeo, sendTelemetry });
      } catch {
        dynEl.innerHTML = '<div class="prose" style="margin-inline:auto; text-align:center;"><h1>Artikel Tidak Ditemukan</h1><p>Artikel ini belum dipublikasikan atau telah dihapus.</p><a class="btn btn-primary" href="/">Kembali ke Review</a></div>';
      }
      return;
    }

    const st = await loadSettings;
    if (st) {
      applySiteSettings(st);
      hiddenSet = new Set(Array.isArray(st.hiddenSlugs) ? st.hiddenSlugs : []);
      applyAffiliateLinks();
    }

    const grid = $('feed-grid');
    const isPaged = grid?.dataset.paged === '1';
    if (grid && !isPaged && hiddenSet.size) {
      qsa('[data-article-card]', grid).forEach((card) => {
        if (hiddenSet.has(card.dataset.slug)) card.dataset.hiddenByAdmin = '1';
      });
    }

    let changed = false;
    try {
      const ar = await fetch(`${base}:runQuery${keyQ}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'articles' }],
            where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'publish' } } },
            limit: 300,
          },
        }),
      });
      if (ar.ok) {
        const rows = await ar.json();
        const bySlug = new Map(articles.map((x) => [x.slug, x]));
        const pageSlug = qs('[data-page-slug]')?.getAttribute('data-page-slug');
        for (const row of rows) {
          if (!row?.document?.fields) continue;
          const item = decodeFsDoc(row.document);
          if (!item.slug || hiddenSet.has(item.slug)) continue;
          bySlug.set(item.slug, { ...(bySlug.get(item.slug) || {}), ...item });
          changed = true;
          if (pageSlug === item.slug && safeUrl(item.affiliateUrl)) {
            const nextAff = resolveAffUrl(item.affiliateUrl, item.subId, item.category, item.slug);
            qsa(`[data-affiliate-link="true"][data-slug="${CSS.escape(item.slug)}"]`).forEach((a) => {
              a.href = nextAff;
              if (item.subId) a.setAttribute('data-sub-id', item.subId);
            });
          }
        }
        articles = Array.from(bySlug.values());
        applyAffiliateLinks();
      }
    } catch {}

    if (applyFilterFn) applyFilterFn(isPaged && (changed || hiddenSet.size > 0));
  }

  function initHeroPlayers() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button.hero-player[data-yt-id]');
      if (!btn) return;
      const id = btn.getAttribute('data-yt-id') || '';
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return;
      const iframe = document.createElement('iframe');
      iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
      iframe.title = btn.getAttribute('data-yt-title') || 'Video Review YouTube';
      iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      btn.replaceWith(iframe);
      iframe.focus();
    });
  }

  async function init() {
    initTelemetry();
    initHeroPlayers();
    initChannelTabs();
    initFilters();
    initShelf();
    try {
      const res = await fetch('/data/articles.json');
      if (res.ok) {
        const data = await res.json();
        articles = Array.isArray(data.articles) ? data.articles : [];
        const valid = new Set(articles.map((a) => a.slug));
        picked = picked.filter((s) => valid.has(s));
        savePicked();
        if (applyFilterFn) applyFilterFn(userFiltered);
      }
    } catch {}
    initCompare();
    hydrateFromFirestore().catch(() => {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
