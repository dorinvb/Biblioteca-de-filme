/* ═══════════════════════════════════════════════════════════════
   BIBLIOTECA DE FILME — script.js  v3.2
   + lazy-load cache media_<id%20>.js & people_<id%20>.js
   + preferă română (overview/biografie), fallback engleză
   + persoana clickabilă dacă are person_id
═══════════════════════════════════════════════════════════════ */

const TMDB_KEY        = 'eb1741142d9a3b9ecbfacde1aa253a51';
const OMDB_KEY        = '44942cb0';
const FANART_KEY      = '49af45b57f2233277b3bba4ec439056c';
const TRAKT_CLIENT_ID = 'b7fd8e8388b44117c6491e8885de600f30c1051af0dc4fb4727169ee936a6d35';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMG_BASE  = 'https://image.tmdb.org/t/p/';
const NUM_CHUNKS = 20;

const tmdbCache         = new Map();
const omdbCache         = new Map();
const fanartCache       = new Map();
const searchMemoryCache = new Map();

/* ─── Coadă + throttle TMDB ─────────────────────────────────── */
const tmdbQueue = [];
let tmdbActive = 0;
const TMDB_MAX_CONCURRENT = 2;
const TMDB_MIN_INTERVAL   = 140;
let lastTmdbStart = 0;

function enqueueTmdb(taskFn) {
    return new Promise((resolve) => {
        tmdbQueue.push({ taskFn, resolve });
        pumpTmdbQueue();
    });
}
async function pumpTmdbQueue() {
    if (tmdbActive >= TMDB_MAX_CONCURRENT) return;
    while (tmdbActive < TMDB_MAX_CONCURRENT && tmdbQueue.length) {
        const { taskFn, resolve } = tmdbQueue.shift();
        tmdbActive++;
        const wait = Math.max(0, TMDB_MIN_INTERVAL - (Date.now() - lastTmdbStart));
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
        lastTmdbStart = Date.now();
        Promise.resolve().then(taskFn).then(resolve).catch(() => resolve(null))
            .finally(() => { tmdbActive--; pumpTmdbQueue(); });
    }
}
async function rawFetchJsonWithRetry(url, options = {}) {
    let attempt = 0;
    while (attempt < 4) {
        attempt++;
        try {
            const res = await fetch(url, options);
            if (res.status === 429) {
                const ra = parseInt(res.headers.get('Retry-After') || '0', 10);
                await new Promise(r => setTimeout(r, ra > 0 ? ra * 1000 : 350 * Math.pow(2, attempt)));
                continue;
            }
            if (!res.ok) return null;
            return await res.json();
        } catch {
            if (attempt >= 4) return null;
            await new Promise(r => setTimeout(r, 300 * attempt));
        }
    }
    return null;
}
async function cachedFetch(url, cacheMap, options = {}) {
    if (cacheMap.has(url)) return cacheMap.get(url);
    const isTmdb = url.startsWith(TMDB_BASE);
    const data = isTmdb
        ? await enqueueTmdb(() => rawFetchJsonWithRetry(url, options))
        : await rawFetchJsonWithRetry(url, options);
    if (data) cacheMap.set(url, data);
    return data;
}

/* ─── Lazy-load chunk cache-uri (funcționează și pe file://) ── */
const loadedCacheScripts = new Set();

function loadScriptOnce(src) {
    if (loadedCacheScripts.has(src)) return Promise.resolve();
    loadedCacheScripts.add(src);
    return new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = () => resolve();
        s.onerror = () => resolve(); // dacă lipsește, continuăm cu fallback live
        document.body.appendChild(s);
    });
}

async function ensureMediaChunk(id) {
    if (!id) return;
    const numId = Number(id);
    const chunk = isNaN(numId) ? 0 : Math.abs(numId) % NUM_CHUNKS;
    await loadScriptOnce(`database/cache/media_${chunk}.js`);
}

async function ensurePeopleChunk(id) {
    if (!id) return;
    const numId = Number(id);
    const chunk = isNaN(numId) ? 0 : Math.abs(numId) % NUM_CHUNKS;
    await loadScriptOnce(`database/cache/people_${chunk}.js`);
}

let appState = {
    view: 'idle', year: null, festival: null,
    movieId: null, mediaType: 'movie', actorId: null, scrollY: 0,
};

function normStr(s) {
    return (s || '').toLowerCase().normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ').trim();
}
function esc(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}
function getCardSize(catName) {
    const n = normStr(catName);
    if (n.includes('film') && !n.includes('strain') && !n.includes('animat') &&
        !n.includes('international') && !n.includes('foreign')) return 'L';
    if (n.includes('regizor') || n.includes('director') ||
        n.includes('actor') || n.includes('actrita') || n.includes('actress')) return 'M';
    return 'S';
}
function categoryMediaHint(catName) {
    const n = normStr(catName);
    if (/(serial|seriale|serie|tv|televiziune|miniserie|mini serie|episod|episoade)/.test(n)) return 'tv';
    if (/(film|movie|picture|lungmetraj|scurtmetraj|documentar|documentary)/.test(n)) return 'movie';
    return 'movie';
}
function isMovieOnlyFestival(festKey) {
    const k = (festKey || '').toLowerCase();
    return ['oscar','cannes','berlin','venetia','sundance','tiff','gopo'].includes(k);
}

const FEST_META = {
    oscar:{emoji:'🏆',label:'OSCAR'}, globuldeaur:{emoji:'🌍',label:'GLOBUL DE AUR'},
    bafta:{emoji:'🎭',label:'BAFTA'}, cannes:{emoji:'🌴',label:'CANNES'},
    berlin:{emoji:'🐻',label:'BERLIN'}, venetia:{emoji:'🦁',label:'VENEȚIA'},
    sundance:{emoji:'🏔️',label:'SUNDANCE'}, gopo:{emoji:'🎬',label:'GOPO'},
    tiff:{emoji:'🎪',label:'TIFF'},
};
function getFestMeta(key) {
    const k = (key || '').toLowerCase().trim();
    return FEST_META[k] || { emoji:'🎖', label:(key||'').toUpperCase() };
}

const festDataCache = new Map();
const injectedScripts = new Set();
const festLoadQueues = new Map();

function loadFestivalData(year, festKey) {
    const cacheKey = `${year}/${festKey}`;
    if (festDataCache.has(cacheKey)) return Promise.resolve(festDataCache.get(cacheKey));
    if (injectedScripts.has(cacheKey)) return Promise.resolve(null);
    const prev = festLoadQueues.get(festKey) || Promise.resolve();
    const next = prev.then(() => loadFestivalDataNow(year, festKey));
    festLoadQueues.set(festKey, next.catch(() => {}));
    return next;
}
function loadFestivalDataNow(year, festKey) {
    const cacheKey = `${year}/${festKey}`;
    if (festDataCache.has(cacheKey)) return Promise.resolve(festDataCache.get(cacheKey));
    if (injectedScripts.has(cacheKey)) return Promise.resolve(null);
    return new Promise((resolve) => {
        const varName = `${festKey}Data`;
        delete window[varName];
        const script = document.createElement('script');
        script.src = `database/${year}/${festKey}.js`;
        const timer = setTimeout(() => { injectedScripts.add(cacheKey); resolve(null); }, 8000);
        script.onload = () => {
            clearTimeout(timer); injectedScripts.add(cacheKey);
            const data = window[varName] || null;
            if (data) festDataCache.set(cacheKey, data);
            delete window[varName];
            resolve(data);
        };
        script.onerror = () => { clearTimeout(timer); injectedScripts.add(cacheKey); resolve(null); };
        document.body.appendChild(script);
    });
}

function navigateTo(newState) {
    appState.scrollY = window.scrollY;
    appState = { ...appState, ...newState };
    history.pushState({ ...appState }, '');
    renderFromState(appState);
}
window.addEventListener('popstate', (e) => {
    if (!e.state) { appState = { view:'idle',year:null,festival:null,movieId:null,mediaType:'movie',actorId:null,scrollY:0 }; _doIdle(); return; }
    appState = e.state; renderFromState(appState);
});
function renderFromState(state) {
    switch (state.view) {
        case 'idle': _doIdle(); break;
        case 'listing':
            _hideAllOverlays(); syncSelectors(state.year, state.festival);
            renderListingView(state.year, state.festival);
            setTimeout(() => window.scrollTo(0, state.scrollY || 0), 100);
            break;
        case 'film':
            _hideActorOverlay(); syncSelectors(state.year, state.festival);
            if (!document.getElementById('listing-rendered')) renderListingView(state.year, state.festival, true);
            document.getElementById('film-overlay').style.display = 'block';
            document.body.style.overflow = 'hidden';
            renderFilmOverlay(state.movieId, state.mediaType || 'movie');
            break;
        case 'actor':
            syncSelectors(state.year, state.festival);
            document.getElementById('film-overlay').style.display  = 'block';
            document.getElementById('actor-overlay').style.display = 'block';
            document.body.style.overflow = 'hidden';
            renderActorOverlay(state.actorId);
            break;
    }
}
function _doIdle() {
    _hideAllOverlays();
    document.getElementById('year-select').value = '';
    document.getElementById('fest-select').value = '';
    renderIdleView();
}
function _hideAllOverlays() {
    document.getElementById('film-overlay').style.display  = 'none';
    document.getElementById('actor-overlay').style.display = 'none';
    document.getElementById('film-overlay-content').innerHTML  = '';
    document.getElementById('actor-overlay-content').innerHTML = '';
    document.body.style.overflow = '';
}
function _hideActorOverlay() {
    document.getElementById('actor-overlay').style.display = 'none';
    document.getElementById('actor-overlay-content').innerHTML = '';
}
function syncSelectors(year, festival) {
    document.getElementById('year-select').value = year || '';
    document.getElementById('fest-select').value = festival || '';
}
function handleYearChange() {
    const year = document.getElementById('year-select').value;
    const fest = document.getElementById('fest-select').value;
    if (!year && !fest) { navigateTo({ view:'idle',year:null,festival:null,movieId:null,mediaType:'movie',actorId:null,scrollY:0 }); return; }
    navigateTo({ view:'listing', year:year||null, festival:fest||null, movieId:null, mediaType:'movie', actorId:null, scrollY:0 });
}
function handleFestChange() {
    const year = document.getElementById('year-select').value;
    const fest = document.getElementById('fest-select').value;
    if (!year && !fest) { navigateTo({ view:'idle',year:null,festival:null,movieId:null,mediaType:'movie',actorId:null,scrollY:0 }); return; }
    navigateTo({ view:'listing', year:year||null, festival:fest||null, movieId:null, mediaType:'movie', actorId:null, scrollY:0 });
}
function goHome() {
    const idle = { view:'idle',year:null,festival:null,movieId:null,mediaType:'movie',actorId:null,scrollY:0 };
    history.pushState(idle, ''); appState = idle; _doIdle();
}
function closeActorOverlay() { history.back(); }
function closeFilmOverlay()  { history.back(); }
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (appState.view === 'actor') { closeActorOverlay(); return; }
    if (appState.view === 'film')  { closeFilmOverlay(); return; }
});

function renderIdleView() {
    document.getElementById('app-viewport').innerHTML = `
        <div class="idle-view">
            <div class="idle-icon">🎬</div>
            <div class="idle-title">BIBLIOTECA DE FILME</div>
            <p class="idle-sub">Explorează arhiva de nominalizări și câștigători de la cele mai importante festivaluri și ceremonii de premiere din lume.</p>
            <div class="idle-hint">
                <span class="idle-hint-pill">🏆 Selectează un an pentru toate festivalurile</span>
                <span class="idle-hint-pill">🌴 Selectează un premiu pentru toate edițiile</span>
                <span class="idle-hint-pill">🎯 Selectează ambele pentru categorii detaliate</span>
            </div>
        </div>`;
}

/* ─── SMART MATCH (folosește enrich-ul dacă există) ─────────── */
async function smartMatch(filmTitle, festivalYear, nom = {}, categoryHint = null, festivalKey = '') {
    if (!filmTitle || filmTitle === '(film necunoscut)') return null;

    let mediaHint = nom._mediaHint || categoryHint || 'unknown';
    if (mediaHint === 'unknown' && isMovieOnlyFestival(festivalKey)) mediaHint = 'movie';
    const preferTV = mediaHint === 'tv';
    const preferMovie = mediaHint === 'movie';

    const enrichedId = nom.tmdb_id || nom.tmdbId;
    if (enrichedId) {
        const emType = nom.media_type || (preferTV ? 'tv' : 'movie');
        return {
            id: enrichedId,
            title: nom.tmdb_title || nom.film || filmTitle,
            original_title: nom.original_title || null,
            release_date: nom.release_date || null,
            poster_path: nom.poster_path || null,
            backdrop_path: nom.backdrop_path || null,
            vote_average: nom.vote_average || 0,
            vote_count: nom.vote_count || 0,
            popularity: nom.popularity || 0,
            media_type: emType,
            overview: nom.overview_ro || '',
            _enriched: true,
        };
    }

    const titleNorm = normStr(filmTitle);
    const cacheKey = `${titleNorm}|${festivalYear}|${mediaHint}`;
    if (searchMemoryCache.has(cacheKey)) return searchMemoryCache.get(cacheKey);

    function normalizeResult(r, type) {
        if (type === 'movie') return { ...r, media_type:'movie', title: r.title || r.original_title, original_title: r.original_title || r.title, release_date: r.release_date || null };
        return { ...r, media_type:'tv', title: r.name || r.original_name, original_title: r.original_name || r.name, release_date: r.first_air_date || null, first_air_date: r.first_air_date || null };
    }
    async function searchByType(type, years) {
        for (const y of years) {
            const params = new URLSearchParams({ api_key: TMDB_KEY, query: filmTitle, language:'en-US', include_adult:'false' });
            if (y) {
                if (type === 'movie') params.set('primary_release_year', String(y));
                else params.set('first_air_date_year', String(y));
            }
            const d = await cachedFetch(`${TMDB_BASE}/search/${type}?${params}`, tmdbCache);
            const results = d?.results || [];
            if (results.length) return results.map(r => normalizeResult(r, type));
        }
        return [];
    }
    async function searchMulti() {
        const params = new URLSearchParams({ api_key: TMDB_KEY, query: filmTitle, language:'en-US', include_adult:'false' });
        const d = await cachedFetch(`${TMDB_BASE}/search/multi?${params}`, tmdbCache);
        return (d?.results || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv')
            .map(r => normalizeResult(r, r.media_type));
    }
    function scoreCandidate(c) {
        let score = 0;
        const tNorm = normStr(c.title || '');
        const oNorm = normStr(c.original_title || c.original_name || '');
        if (tNorm && (tNorm === titleNorm || oNorm === titleNorm)) score += 1000;
        else if (tNorm && (tNorm.includes(titleNorm) || titleNorm.includes(tNorm))) score += 250;
        else if (oNorm && (oNorm.includes(titleNorm) || titleNorm.includes(oNorm))) score += 200;
        const y = c.release_date ? parseInt(c.release_date.slice(0,4), 10) : null;
        if (y) {
            if (y === festivalYear - 1) score += 400;
            else if (y === festivalYear) score += 250;
            else if (Math.abs(y - festivalYear) <= 2) score += 100;
            if (c.media_type === 'tv' && y <= festivalYear && y >= festivalYear - 8) score += 150;
        }
        score += Math.min(c.popularity || 0, 100) * 2;
        if (preferTV) score += c.media_type === 'tv' ? 500 : -300;
        else if (preferMovie) score += c.media_type === 'movie' ? 500 : -300;
        return score;
    }

    let candidates = [];
    const years = [festivalYear - 1, festivalYear, null];
    if (preferMovie) {
        candidates = await searchByType('movie', years);
        if (!candidates.length) candidates = await searchByType('tv', years);
    } else if (preferTV) {
        candidates = await searchByType('tv', years);
        if (!candidates.length) candidates = await searchByType('movie', years);
    } else {
        candidates = await searchMulti();
        if (!candidates.length) {
            const [mRes, tRes] = await Promise.all([ searchByType('movie', years), searchByType('tv', years) ]);
            candidates = [...mRes, ...tRes];
        }
    }

    let best = null;
    if (candidates.length) {
        let bestScore = -Infinity;
        for (const c of candidates) {
            const s = scoreCandidate(c);
            if (s > bestScore) { bestScore = s; best = c; }
        }
    }
    searchMemoryCache.set(cacheKey, best);
    return best;
}

function deduplicateFilms(nominations) {
    const map = new Map();
    for (const nom of nominations) {
        if (!nom.film) continue;
        const key = normStr(nom.film);
        const hint = nom._mediaHint || 'unknown';
        let entry = map.get(key);
        if (!entry) { entry = { ...nom, _tvCount: 0, _movieCount: 0 }; map.set(key, entry); }
        else {
            if (nom.castigator) entry.castigator = true;
            for (const f of ['tmdb_id','media_type','tmdb_title','poster_path','backdrop_path','vote_average','vote_count','release_date','popularity','persoana','overview_ro','trailer_key','person_id','person_profile_path']) {
                if (entry[f] === undefined && nom[f] !== undefined) entry[f] = nom[f];
            }
        }
        if (hint === 'tv') entry._tvCount++;
        else if (hint === 'movie') entry._movieCount++;
    }
    for (const entry of map.values()) {
        if (entry._tvCount > entry._movieCount) entry._mediaHint = 'tv';
        else if (entry._movieCount > entry._tvCount) entry._mediaHint = 'movie';
        else entry._mediaHint = 'unknown';
        delete entry._tvCount; delete entry._movieCount;
    }
    return [...map.values()];
}

/* ═══════════════════ LISTING VIEW ═══════════════════ */
async function renderListingView(year, festival, silent = false) {
    const vp = document.getElementById('app-viewport');
    if (!silent) {
        let msg = '';
        if (year && festival) msg = `Se pregătesc categoriile pentru ${getFestMeta(festival).label} ${year}...`;
        else if (year) msg = `Se caută titlurile din arhiva anului ${year}...`;
        else if (festival) msg = `Se caută toate edițiile ${getFestMeta(festival).label} din arhivă...`;
        vp.innerHTML = `<div id="listing-rendered">${msg ? `<div class="context-msg"><div class="context-dot"></div><span>${msg}</span></div>` : ''}</div>`;
    } else {
        if (!document.getElementById('listing-rendered')) vp.innerHTML = '<div id="listing-rendered"></div>';
    }
    const container = document.getElementById('listing-rendered') || vp;
    if (year && festival) await renderScenarioC(container, year, festival);
    else if (year && !festival) await renderScenarioA(container, year);
    else if (!year && festival) await renderScenarioB(container, festival);
}

function createRowShell(title, count, rowId, onClickHeader) {
    const div = document.createElement('div');
    div.className = 'festival-row';
    div.innerHTML = `
        <div class="row-header">
            <span class="row-title">${title}</span>
            <span class="row-count">${count} titluri</span>
            <span class="row-arrow">→</span>
        </div>
        <div class="row-scroll-wrap">
            <button class="scroll-btn scroll-btn-left" aria-label="Înapoi">&#8249;</button>
            <div class="row-films" id="${rowId}"></div>
            <button class="scroll-btn scroll-btn-right" aria-label="Înainte">&#8250;</button>
        </div>`;
    div.querySelector('.row-header').addEventListener('click', onClickHeader);
    _bindScrollBtns(div, rowId);
    return div;
}
function createRowShellSimple(rowId) {
    const div = document.createElement('div');
    div.className = 'row-scroll-wrap';
    div.innerHTML = `
        <button class="scroll-btn scroll-btn-left" aria-label="Înapoi">&#8249;</button>
        <div class="row-films" id="${rowId}"></div>
        <button class="scroll-btn scroll-btn-right" aria-label="Înainte">&#8250;</button>`;
    _bindScrollBtns(div, rowId);
    return div;
}
function createMessageRow(title, text) {
    const div = document.createElement('div');
    div.className = 'festival-row';
    div.innerHTML = `
        <div class="row-header" style="cursor:default"><span class="row-title">${title}</span></div>
        <p style="color:var(--text-muted);font-size:13px;font-style:italic;padding:2px 0 18px">${esc(text)}</p>`;
    return div;
}
function _bindScrollBtns(container, rowId) {
    const getRow = () => document.getElementById(rowId);
    container.querySelector('.scroll-btn-left').addEventListener('click', (e) => {
        e.stopPropagation(); getRow()?.scrollBy({ left: -520, behavior:'smooth' });
    });
    container.querySelector('.scroll-btn-right').addEventListener('click', (e) => {
        e.stopPropagation(); getRow()?.scrollBy({ left: 520, behavior:'smooth' });
    });
}

async function renderScenarioA(container, year) {
    const festKeys = window.dbMap?.[year] || [];
    for (const festKey of festKeys) {
        const data = await loadFestivalData(year, festKey);
        if (!data) continue;
        const meta = getFestMeta(festKey);
        const title = `${meta.emoji} ${meta.label} ${year}`;
        if (data.mesaj) { container.appendChild(createMessageRow(title, data.mesaj)); continue; }
        const allNoms = [];
        for (const cat of (data.categorii || [])) {
            const hint = categoryMediaHint(cat.nume);
            for (const nom of (cat.nominalizari || [])) allNoms.push({ ...nom, _mediaHint: hint });
        }
        const unique = deduplicateFilms(allNoms);
        if (!unique.length) continue;
        const rowId = `row-a-${festKey}-${year}`;
        const rowEl = createRowShell(title, unique.length, rowId,
            () => navigateTo({ view:'listing', year, festival:festKey, movieId:null, mediaType:'movie', actorId:null, scrollY:0 }));
        container.appendChild(rowEl);
        renderSkeletons(rowId, unique.length, 'M');
        await loadAndRenderFilms(rowId, unique, data.an, 'M', false, false, null, festKey);
    }
}
async function renderScenarioB(container, festKey) {
    const years = Object.keys(window.dbMap || {}).sort((a, b) => b - a);
    const meta = getFestMeta(festKey);
    let renderedAny = false;
    for (const year of years) {
        const data = await loadFestivalData(year, festKey);
        if (!data || data.mesaj) continue;
        const allNoms = [];
        for (const cat of (data.categorii || [])) {
            const hint = categoryMediaHint(cat.nume);
            for (const nom of (cat.nominalizari || [])) allNoms.push({ ...nom, _mediaHint: hint });
        }
        const unique = deduplicateFilms(allNoms);
        if (!unique.length) continue;
        renderedAny = true;
        const rowId = `row-b-${festKey}-${year}`;
        const rowEl = createRowShell(`${meta.emoji} ${meta.label} ${data.an}`, unique.length, rowId,
            () => navigateTo({ view:'listing', year, festival:festKey, movieId:null, mediaType:'movie', actorId:null, scrollY:0 }));
        container.appendChild(rowEl);
        renderSkeletons(rowId, unique.length, 'M');
        await loadAndRenderFilms(rowId, unique, data.an, 'M', false, false, null, festKey);
    }
    if (!renderedAny) container.appendChild(createMessageRow(`${meta.emoji} ${meta.label}`, `Nu există date disponibile pentru ${meta.label}.`));
}
async function renderScenarioC(container, year, festKey) {
    const data = await loadFestivalData(year, festKey);
    const meta = getFestMeta(festKey);
    if (!data) {
        container.innerHTML += `<p style="color:var(--text-muted);padding:60px 0;text-align:center;font-size:1.1rem">Nu există date pentru ${meta.label} ${year}.<br><span style="font-size:.85rem;color:var(--text-dim)">Adaugă fișierul database/${year}/${festKey}.js</span></p>`;
        return;
    }
    container.querySelector('.context-msg')?.remove();
    const hdr = document.createElement('div');
    hdr.className = 'fest-sticky-header';
    hdr.innerHTML = `<span class="fest-sticky-emoji">${meta.emoji}</span><span class="fest-sticky-name">${meta.label} ${data.an}</span>`;
    container.appendChild(hdr);
    if (data.mesaj) {
        const p = document.createElement('p');
        p.style.cssText = 'color:var(--text-muted);font-size:1rem;font-style:italic;padding:40px 0;text-align:center';
        p.textContent = data.mesaj; container.appendChild(p); return;
    }
    if (!data.categorii || !data.categorii.length) {
        const p = document.createElement('p');
        p.style.cssText = 'color:var(--text-muted);font-size:1rem;font-style:italic;padding:40px 0;text-align:center';
        p.textContent = `Nu există categorii pentru ${meta.label} ${data.an}.`; container.appendChild(p); return;
    }
    for (let i = 0; i < data.categorii.length; i++) {
        const cat = data.categorii[i];
        const size = getCardSize(cat.nume);
        const rowId = `row-c-${year}-${i}`;
        const hint = categoryMediaHint(cat.nume);
        const section = document.createElement('div');
        section.className = 'category-section';
        section.innerHTML = `<div class="category-title">${esc(cat.nume)}</div>`;
        const rowShell = createRowShellSimple(rowId);
        section.appendChild(rowShell);
        container.appendChild(section);
        const sorted = [...(cat.nominalizari || [])].sort((a, b) =>
            (a.castigator === b.castigator) ? 0 : a.castigator ? -1 : 1
        ).map(nom => ({ ...nom, _mediaHint: hint }));
        renderSkeletons(rowId, sorted.length, size);
        await loadAndRenderFilms(rowId, sorted, data.an, size, true, true, hint, festKey);
    }
}

function renderSkeletons(rowId, count, size = 'M') {
    const row = document.getElementById(rowId);
    if (!row) return;
    row.innerHTML = '';
    for (let i = 0; i < Math.min(count, 10); i++) {
        const sk = document.createElement('div');
        sk.className = `movie-card skeleton size-${size}`;
        sk.innerHTML = `<div class="card-poster skeleton-base sk-poster"></div><div class="card-info"><div class="skeleton-base sk-line" style="margin-bottom:5px"></div><div class="skeleton-base sk-line short"></div></div>`;
        row.appendChild(sk);
    }
}

async function loadAndRenderFilms(rowId, nominations, festYear, size, showPerson, showWinner, categoryHint = null, festivalKey = '') {
    const row = document.getElementById(rowId);
    if (!row) return;
    const myToken = `${Date.now()}-${Math.random()}`;
    row.dataset.renderToken = myToken;
    row.innerHTML = '';
    const isStale = () => {
        const current = document.getElementById(rowId);
        return !current || current.dataset.renderToken !== myToken;
    };
    if (!showWinner) {
        const BATCH = 4;
        const allResults = [];
        for (let i = 0; i < nominations.length; i += BATCH) {
            if (isStale()) return;
            const batch = nominations.slice(i, i + BATCH);
            const batchResults = await Promise.all(batch.map(nom =>
                smartMatch(nom.film, festYear, nom, categoryHint, festivalKey).then(tmdbMovie => ({ nom, tmdbMovie }))
            ));
            allResults.push(...batchResults);
        }
        if (isStale()) return;
        for (let i = allResults.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [allResults[i], allResults[j]] = [allResults[j], allResults[i]];
        }
        for (const { nom, tmdbMovie } of allResults) {
            if (isStale()) return;
            renderFilmCard(rowId, nom, tmdbMovie, size, showPerson, false);
        }
    } else {
        const BATCH = 4;
        for (let i = 0; i < nominations.length; i += BATCH) {
            if (isStale()) return;
            const batch = nominations.slice(i, i + BATCH);
            await Promise.all(batch.map(nom =>
                smartMatch(nom.film, festYear, nom, categoryHint, festivalKey).then(tmdbMovie => {
                    if (isStale()) return;
                    renderFilmCard(rowId, nom, tmdbMovie, size, showPerson, true);
                })
            ));
        }
    }
}

function renderFilmCard(rowId, nom, tmdbMovie, size, showPerson, showWinner) {
    const row = document.getElementById(rowId);
    if (!row) return;
    const card = document.createElement('div');
    card.className = `movie-card size-${size}`;
    const winnerBadge = (showWinner && nom.castigator) ? '<span class="winner-badge">🏆 CÂȘTIGĂTOR</span>' : '';
    const isUnknownFilm = !nom.film || nom.film === '(film necunoscut)';
    if (isUnknownFilm && !tmdbMovie) {
        const displayTitle = nom.persoana || nom.film || 'Premiu special';
        card.innerHTML = `
            <div class="card-poster">
                <div class="card-no-poster"><i class="fas fa-trophy" style="color:var(--accent)"></i><span>Premiu special</span></div>
                ${winnerBadge}
            </div>
            <div class="card-info">
                <div class="card-title">${esc(displayTitle)}</div>
                <div class="card-meta"><span>Onorific</span></div>
            </div>`;
        if (showWinner && nom.castigator) {
            const firstNonWinner = [...row.children].find(c => !c.querySelector('.winner-badge'));
            row.insertBefore(card, firstNonWinner || null);
        } else row.appendChild(card);
        return;
    }
    const posterUrl = tmdbMovie?.poster_path ? `${IMG_BASE}w${size === 'L' ? '342' : '185'}${tmdbMovie.poster_path}` : null;
    const yr = tmdbMovie?.release_date ? tmdbMovie.release_date.slice(0,4) : '';
    const rating = tmdbMovie?.vote_average ? tmdbMovie.vote_average.toFixed(1) : null;
    const movieId = tmdbMovie?.id || null;
    const mediaType = tmdbMovie?.media_type || (nom._mediaHint === 'tv' ? 'tv' : 'movie');
    const personHtml = (showPerson && nom.persoana)
        ? (nom.person_id
            ? `<div class="card-person" style="cursor:pointer" onclick="event.stopPropagation(); openActor(${nom.person_id})">${esc(nom.persoana)}</div>`
            : `<div class="card-person">${esc(nom.persoana)}</div>`)
        : '';
    card.innerHTML = `
        <div class="card-poster">
            ${posterUrl ? `<img src="${posterUrl}" alt="${esc(nom.film)}" loading="lazy">` : `<div class="card-no-poster"><i class="fas fa-film"></i><span>${esc(nom.film)}</span></div>`}
            ${winnerBadge}
            <div class="card-hover-overlay">
                <div class="hover-ratings">
                    ${rating ? `<span class="hover-rat-item">⭐ ${rating}</span>` : ''}
                    ${mediaType === 'tv' ? `<span class="hover-rat-item">📺 SERIAL</span>` : ''}
                </div>
            </div>
        </div>
        <div class="card-info">
            <div class="card-title">${esc(nom.film)}</div>
            ${personHtml}
            <div class="card-meta">
                <span>${yr}</span>
                ${rating ? `<span class="card-rating-star">★ ${rating}</span>` : ''}
            </div>
        </div>`;
    if (movieId) {
        card.style.cursor = 'pointer';
        card.addEventListener('click', () => navigateTo({ view:'film', movieId, mediaType, actorId:null }));
    }
    if (showWinner && nom.castigator) {
        const firstNonWinner = [...row.children].find(c => !c.querySelector('.winner-badge'));
        row.insertBefore(card, firstNonWinner || null);
    } else row.appendChild(card);
}

/* ═══════════════════ FILM / SERIAL OVERLAY (cu cache chunk) ═══ */
function applyOmdbObject(omdb) {
    const placeholder = document.getElementById('omdb-ratings-placeholder');
    if (!placeholder || !omdb) return;
    let html = '';
    if (omdb.imdb_rating && omdb.imdb_rating !== 'N/A') {
        const votes = omdb.imdb_votes ? parseInt(String(omdb.imdb_votes).replace(/,/g,''), 10).toLocaleString() : '';
        html += `<div class="rating-badge imdb"><span class="rb-source">IMDb</span><span class="rb-value">${omdb.imdb_rating}</span>${votes ? `<span class="rb-sub">${votes} voturi</span>` : ''}</div>`;
    }
    if (omdb.rt_rating) html += `<div class="rating-badge rt"><span class="rb-source">🍅 Tomatometer</span><span class="rb-value">${omdb.rt_rating}</span></div>`;
    if (omdb.metacritic_rating) html += `<div class="rating-badge meta"><span class="rb-source">Metacritic</span><span class="rb-value">${String(omdb.metacritic_rating).split('/')[0]}</span><span class="rb-sub">/ 100</span></div>`;
    placeholder.outerHTML = html || '';
    if (omdb.awards && omdb.awards !== 'N/A') {
        const body = document.querySelector('.film-body');
        if (body && !body.querySelector('.awards-text')) {
            const awd = document.createElement('div');
            awd.className = 'awards-text';
            awd.textContent = `🏆 ${omdb.awards}`;
            body.insertBefore(awd, body.firstChild);
        }
    }
}

async function renderFilmOverlay(movieId, mediaType = 'movie') {
    const isTV = mediaType === 'tv';
    const endpoint = isTV ? 'tv' : 'movie';
    const overlay = document.getElementById('film-overlay');
    const content = document.getElementById('film-overlay-content');
    overlay.scrollTop = 0;
    content.innerHTML = `
        <div style="position:relative">
            <div class="overlay-close-bar">
                <button class="btn-home-overlay" onclick="goHome()"><i class="fas fa-home"></i> HOME</button>
                <button class="btn-close-overlay" onclick="closeFilmOverlay()">✕</button>
            </div>
            <div class="overlay-backdrop" style="background:var(--bg-lighter)"></div>
            <div class="film-header-block">
                <div class="film-poster-wrap"><div style="width:200px;height:300px;border-radius:10px;border:2px solid var(--accent);background:linear-gradient(90deg,#1e1e1e 25%,#2a2a2a 50%,#1e1e1e 75%);background-size:600px 100%;animation:shimmer 1.4s infinite"></div></div>
                <div class="film-meta-wrap" style="padding-top:80px">
                    <div style="height:34px;width:280px;border-radius:4px;margin-bottom:14px;background:linear-gradient(90deg,#1e1e1e 25%,#2a2a2a 50%,#1e1e1e 75%);background-size:600px 100%;animation:shimmer 1.4s infinite"></div>
                    <div class="loading-inline"><i class="fas fa-circle-notch fa-spin" style="color:var(--accent)"></i>Se încarcă datele ${isTV ? 'serialului' : 'filmului'}...</div>
                </div>
            </div>
        </div>`;

    // 1) Încercăm cache-ul local enrich-uit
    await ensureMediaChunk(movieId);
    let movie = window.tmdbMediaCache?.[`${mediaType}_${movieId}`] || null;
    let movieRo = null, movieEn = null;

    if (movie) {
        movieRo = { ...movie, overview: movie.overview_ro || movie.overview || '' };
        movieEn = { ...movie, overview: movie.overview_en || '' };
    } else {
        // 2) Fallback: TMDB live
        const append = 'videos,credits,images,similar,external_ids';
        const [ro, en] = await Promise.all([
            cachedFetch(`${TMDB_BASE}/${endpoint}/${movieId}?api_key=${TMDB_KEY}&language=ro-RO&append_to_response=${append}`, tmdbCache),
            cachedFetch(`${TMDB_BASE}/${endpoint}/${movieId}?api_key=${TMDB_KEY}&language=en-US&append_to_response=${append}`, tmdbCache)
        ]);
        movieRo = ro; movieEn = en;
        movie = ro || en;
    }

    if (!movie) {
        content.innerHTML = `<div style="padding:80px 40px;text-align:center;color:var(--text-muted)"><i class="fas fa-exclamation-circle" style="color:var(--accent);font-size:2.5rem;display:block;margin-bottom:16px"></i>Nu s-au putut încărca datele.<br><br><button class="btn-home-overlay" onclick="closeFilmOverlay()">← Înapoi</button></div>`;
        return;
    }

    const displayTitle = movie.title || movie.name || '';
    const originalTitle = movie.original_title || movie.original_name || '';
    const releaseDate = movie.release_date || movie.first_air_date || null;
    const releaseYear = releaseDate ? parseInt(releaseDate.slice(0, 4)) : null;

    const overviewRo = movieRo?.overview || '';
    const overviewEn = movieEn?.overview || '';
    const useRo = overviewRo.trim().length > 0;
    const overview = useRo ? overviewRo : overviewEn;
    const overviewLang = useRo ? '' : ' (EN)';

    const allVideos = movie.videos?.results || [];
    const trailer = allVideos.find(v => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'))
        || allVideos.find(v => v.site === 'YouTube');

    const cast = (movie.credits?.cast || []).slice(0, 16);
    const backdrops = (movie.images?.backdrops || []).slice(0, 8);
    const similar = (movie.similar?.results || []).filter(m => m.poster_path || m.backdrop_path).slice(0, 12);
    const imdbId = movie.external_ids?.imdb_id;

    const posterUrl = movie.poster_path ? `${IMG_BASE}w342${movie.poster_path}` : null;
    const backdropUrl = movie.backdrop_path ? `${IMG_BASE}w1280${movie.backdrop_path}` : null;

    const genres = (movie.genres || []).map(g => `<span class="film-tag">${g.name}</span>`).join('');
    const yearTag = releaseYear ? `<span class="film-tag">${releaseYear}</span>` : '';
    let runtimeTags = '';
    if (isTV) {
        if (movie.number_of_seasons) runtimeTags += `<span class="film-tag">📺 ${movie.number_of_seasons} sezon${movie.number_of_seasons > 1 ? 'e' : ''}</span>`;
        if (movie.number_of_episodes) runtimeTags += `<span class="film-tag">${movie.number_of_episodes} episoade</span>`;
        if (Array.isArray(movie.episode_run_time) && movie.episode_run_time.length) runtimeTags += `<span class="film-tag">⏱ ~${movie.episode_run_time[0]}m / episod</span>`;
    } else if (movie.runtime) {
        runtimeTags = `<span class="film-tag">⏱ ${Math.floor(movie.runtime/60)}h ${movie.runtime%60}m</span>`;
    }

    const ownNoms = await getOwnNominations(displayTitle, releaseYear, mediaType);
    const ownNomsHtml = ownNoms.length ? `
        <div class="own-noms-block">
            <div class="section-title">Nominalizări în colecția mea</div>
            ${ownNoms.map(n => {
                const fKey = normStr(n.festival).replace(/\s+/g, '');
                const fMeta = getFestMeta(fKey);
                return `<div class="nom-row ${n.castigator ? 'nom-winner' : ''}"><span class="nom-fest">${fMeta.emoji} ${n.festival} ${n.an}</span><span class="nom-cat">${esc(n.categorie)}${n.persoana ? ` · <em>${esc(n.persoana)}</em>` : ''}</span>${n.castigator ? '<span class="nom-win-badge">🏆 CÂȘTIGAT</span>' : ''}</div>`;
            }).join('')}
        </div>` : '';

    const shortOv = overview.length > 320 ? overview.slice(0, 320) + '…' : overview;
    const overviewHtml = overview.length > 320
        ? `<p class="film-overview" id="ov-text">${esc(shortOv)}</p><button class="read-more-btn" onclick="toggleOverview()">Citește mai mult ↓</button>`
        : `<p class="film-overview">${esc(overview)}</p>`;

    const trailerHtml = trailer ? `
        <div class="trailer-wrap">
            <div class="section-title">${isTV ? 'Trailer Serial' : 'Trailer Oficial'}</div>
            <div class="trailer-box" onclick="window.open('https://www.youtube.com/watch?v=${trailer.key}','_blank')">
                <div class="trailer-thumb-wrap"><img src="https://img.youtube.com/vi/${trailer.key}/mqdefault.jpg" alt="" loading="lazy"><div class="trailer-play-icon"><i class="fab fa-youtube"></i></div></div>
                <div class="trailer-label"><p>${esc(trailer.name) || 'Trailer'}</p><span>Deschide pe YouTube →</span></div>
            </div>
        </div>` : '';

    const similarMediaType = isTV ? 'tv' : 'movie';

    content.innerHTML = `
        <div style="position:relative">
            <div class="overlay-close-bar">
                <button class="btn-home-overlay" onclick="goHome()"><i class="fas fa-home"></i> HOME</button>
                <button class="btn-close-overlay" onclick="closeFilmOverlay()">✕</button>
            </div>
            <div class="overlay-backdrop">${backdropUrl ? `<img src="${backdropUrl}" alt="">` : ''}<div class="backdrop-gradient"></div></div>
            <div class="film-header-block">
                <div class="film-poster-wrap">${posterUrl ? `<img src="${posterUrl}" alt="${esc(displayTitle)}">` : `<div style="width:200px;height:300px;background:var(--bg-lighter);border-radius:10px;border:2px solid var(--accent);display:flex;align-items:center;justify-content:center;font-size:3rem;color:var(--text-dim)">🎬</div>`}</div>
                <div class="film-meta-wrap">
                    <div id="film-logo-area"><h1 class="film-title-text">${esc(displayTitle)}</h1></div>
                    ${originalTitle && originalTitle !== displayTitle ? `<div class="film-original-title">${esc(originalTitle)}</div>` : ''}
                    <div class="film-tags">${yearTag}${isTV ? '<span class="film-tag">📺 SERIAL TV</span>' : ''}${runtimeTags}${genres}</div>
                    <div class="ratings-row" id="ratings-row">
                        ${movie.vote_average ? `<div class="rating-badge tmdb"><span class="rb-source">TMDB</span><span class="rb-value">${movie.vote_average.toFixed(1)}</span><span class="rb-sub">${(movie.vote_count||0).toLocaleString()} voturi</span></div>` : ''}
                        <span id="omdb-ratings-placeholder" style="display:contents"></span>
                    </div>
                </div>
            </div>
            <div class="film-body">
                ${overviewLang ? `<div class="lang-note" style="font-size:.75rem;color:var(--text-dim);margin-bottom:4px">📖 Descriere în engleză</div>` : ''}
                ${overviewHtml}
                ${ownNomsHtml}
                ${trailerHtml}
                ${backdrops.length ? `<div><div class="section-title">Imagini</div><div class="gallery-scroll">${backdrops.map(b => `<img class="gallery-img" src="${IMG_BASE}w500${b.file_path}" loading="lazy" onclick="window.open('${IMG_BASE}original${b.file_path}','_blank')" alt="">`).join('')}</div></div>` : ''}
                ${cast.length ? `<div><div class="section-title">Distribuție</div><div class="cast-scroll">${cast.map(a => `<div class="actor-card" onclick="openActor(${a.id})">${a.profile_path ? `<img src="${IMG_BASE}w185${a.profile_path}" alt="${esc(a.name)}" loading="lazy">` : `<div class="actor-no-photo"><i class="fas fa-user"></i></div>`}<div class="actor-name">${esc(a.name)}</div><div class="actor-char">${esc(a.character||'')}</div></div>`).join('')}</div></div>` : ''}
                ${similar.length ? `<div><div class="section-title">${isTV ? 'Seriale Similare' : 'Filme Similare'}</div><div class="similar-scroll">${similar.map(m => `<div class="similar-card" onclick="navigateTo({view:'film',movieId:${m.id},mediaType:'${m.media_type || similarMediaType}',actorId:null})"><img src="${IMG_BASE}w185${m.poster_path || m.backdrop_path}" alt="${esc(m.title || m.name || '')}" loading="lazy"><p>${esc(m.title || m.name || '')}</p></div>`).join('')}</div></div>` : ''}
                <div style="height:50px"></div>
            </div>
        </div>`;

    window._fullOverview = overview;

    // OMDb / Fanart din cache sau live
    if (movie.omdb) {
        applyOmdbObject(movie.omdb);
    } else if (imdbId) {
        loadOmdbData(imdbId);
    }

    if (movie.fanart_logo) {
        const area = document.getElementById('film-logo-area');
        if (area) area.innerHTML = `<img class="film-logo-fanart" src="${movie.fanart_logo}" alt="">`;
    } else {
        loadFanartLogo(movieId, mediaType);
    }

    if (backdropUrl) applyVibrantBackground(backdropUrl);
    else if (posterUrl) applyVibrantBackground(posterUrl);
}

function toggleOverview() {
    const el = document.getElementById('ov-text');
    const btn = el?.nextElementSibling;
    if (!el || !btn) return;
    if (el.dataset.expanded) { el.textContent = (window._fullOverview||'').slice(0,320) + '…'; btn.textContent = 'Citește mai mult ↓'; delete el.dataset.expanded; }
    else { el.textContent = window._fullOverview||''; btn.textContent = 'Restrânge ↑'; el.dataset.expanded = '1'; }
}

async function loadOmdbData(imdbId) {
    const data = await cachedFetch(`https://www.omdbapi.com/?i=${imdbId}&apikey=${OMDB_KEY}`, omdbCache);
    if (!data || data.Response === 'False') return;
    const ratings = {};
    (data.Ratings || []).forEach(r => { ratings[r.Source] = r.Value; });
    applyOmdbObject({
        imdb_rating: data.imdbRating,
        imdb_votes: data.imdbVotes,
        rt_rating: ratings['Rotten Tomatoes'],
        metacritic_rating: ratings['Metacritic'] || data.Metascore,
        awards: data.Awards,
    });
}

async function loadFanartLogo(tmdbId, mediaType = 'movie') {
    if (!FANART_KEY) return;
    const isTV = mediaType === 'tv';
    const url = isTV ? `https://webservice.fanart.tv/v3/tv/${tmdbId}?api_key=${FANART_KEY}` : `https://webservice.fanart.tv/v3/movies/${tmdbId}?api_key=${FANART_KEY}`;
    const data = await cachedFetch(url, fanartCache);
    if (!data) return;
    const logos = isTV ? (data.clearlogo || data.hdtvlogo || []) : (data.movielogo || data.clearlogo || []);
    const enLogo = logos.find(l => l.lang === 'en') || logos[0];
    if (!enLogo?.url) return;
    const area = document.getElementById('film-logo-area');
    if (area) area.innerHTML = `<img class="film-logo-fanart" src="${enLogo.url}" alt="">`;
}

async function applyVibrantBackground(imageUrl) {
    if (typeof Vibrant === 'undefined') return;
    try {
        const palette = await new Vibrant(imageUrl, { colorCount: 64 }).getPalette();
        const swatch = palette.DarkMuted || palette.Muted || palette.DarkVibrant;
        if (!swatch) return;
        const overlay = document.getElementById('film-overlay');
        if (overlay) overlay.style.background = `linear-gradient(160deg, ${swatch.getHex()}cc 0%, #080808 35%)`;
    } catch {}
}
function openActor(actorId) { navigateTo({ view:'actor', actorId }); }

/* ═══════════════════ ACTOR OVERLAY (cu cache chunk) ═══════════ */
async function renderActorOverlay(actorId) {
    const overlay = document.getElementById('actor-overlay');
    const content = document.getElementById('actor-overlay-content');
    overlay.scrollTop = 0;
    content.innerHTML = `<div style="position:relative;padding-top:70px;padding-left:28px"><div class="overlay-close-bar"><button class="btn-home-overlay" onclick="goHome()"><i class="fas fa-home"></i> HOME</button><button class="btn-close-overlay" onclick="closeActorOverlay()">✕</button></div><div class="loading-inline" style="padding:60px 0"><i class="fas fa-circle-notch fa-spin" style="color:var(--accent)"></i>Se încarcă datele actorului...</div></div>`;

    await ensurePeopleChunk(actorId);
    let person = window.tmdbPeopleCache?.[String(actorId)] || null;
    let personRo = null, personEn = null;

    if (person) {
        personRo = { ...person, biography: person.biography || '' };
        personEn = { ...person, biography: '' };
    } else {
        const [ro, en] = await Promise.all([
            cachedFetch(`${TMDB_BASE}/person/${actorId}?api_key=${TMDB_KEY}&language=ro-RO&append_to_response=movie_credits,tv_credits,images`, tmdbCache),
            cachedFetch(`${TMDB_BASE}/person/${actorId}?api_key=${TMDB_KEY}&language=en-US&append_to_response=movie_credits,tv_credits,images`, tmdbCache)
        ]);
        personRo = ro; personEn = en;
        person = ro || en;
    }

    if (!person) {
        content.innerHTML = `<div style="padding:80px 40px;text-align:center;color:var(--text-muted)">Nu s-au putut încărca datele actorului.<br><br><button class="btn-home-overlay" onclick="closeActorOverlay()">← Înapoi</button></div>`;
        return;
    }

    const bioRo = personRo?.biography || '';
    const bioEn = personEn?.biography || '';
    const useRoBio = bioRo.trim().length > 0;
    const bio = useRoBio ? bioRo : bioEn;
    const bioLang = useRoBio ? '' : ' (EN)';
    const shortBio = bio.length > 500 ? bio.slice(0, 500) + '…' : bio;

    const photos = (person.images?.profiles || []).slice(0, 8);
    const photoUrl = person.profile_path ? `${IMG_BASE}w342${person.profile_path}` : null;

    const rawMovies = Array.isArray(person.movie_credits) ? person.movie_credits : (person.movie_credits?.cast || []);
    const rawTv = Array.isArray(person.tv_credits) ? person.tv_credits : (person.tv_credits?.cast || []);

    const seen = new Set();
    const movies = rawMovies
        .filter(m => { if (!m.id || seen.has(m.id)) return false; seen.add(m.id); return m.poster_path; })
        .sort((a,b)=>(b.popularity||0)-(a.popularity||0)).slice(0,30);

    const seenTv = new Set();
    const tvShows = rawTv
        .filter(t => { if (!t.id || seenTv.has(t.id)) return false; seenTv.add(t.id); return t.poster_path; })
        .sort((a,b)=>(b.popularity||0)-(a.popularity||0)).slice(0,20);

    const bday = person.birthday ? new Date(person.birthday).toLocaleDateString('ro-RO',{day:'numeric',month:'long',year:'numeric'}) : null;
    const deathday = person.deathday ? new Date(person.deathday).toLocaleDateString('ro-RO',{day:'numeric',month:'long',year:'numeric'}) : null;

    content.innerHTML = `
        <div style="position:relative">
            <div class="overlay-close-bar">
                <button class="btn-home-overlay" onclick="goHome()"><i class="fas fa-home"></i> HOME</button>
                <button class="btn-close-overlay" onclick="closeActorOverlay()">✕</button>
            </div>
            <div class="actor-header-block">
                <div class="actor-photo-wrap">${photoUrl ? `<img src="${photoUrl}" alt="${esc(person.name)}">` : `<div class="actor-photo-placeholder"><i class="fas fa-user"></i></div>`}</div>
                <div class="actor-info-block">
                    <h1 class="actor-name-title">${esc(person.name)}</h1>
                    <div class="actor-facts">
                        ${bday ? `<div class="actor-fact"><i class="fas fa-birthday-cake"></i> ${bday}${deathday ? ' — ' + deathday : ''}</div>` : ''}
                        ${person.place_of_birth ? `<div class="actor-fact"><i class="fas fa-map-marker-alt"></i> ${esc(person.place_of_birth)}</div>` : ''}
                        ${person.known_for_department ? `<div class="actor-fact"><i class="fas fa-film"></i> ${esc(person.known_for_department)}</div>` : ''}
                    </div>
                    ${bioLang ? `<div class="lang-note" style="font-size:.72rem;color:var(--text-dim);margin-bottom:4px">📖 Biografie în engleză</div>` : ''}
                    <p class="actor-bio-text" id="actor-bio-text">${esc(shortBio)}</p>
                    ${bio.length > 500 ? `<button class="read-more-btn" onclick="toggleActorBio()">Citește mai mult ↓</button>` : ''}
                </div>
            </div>
            ${photos.length > 1 ? `<div class="filmography-section"><div class="section-title">Galerie Foto</div><div class="gallery-scroll">${photos.map(p => `<img class="gallery-img" src="${IMG_BASE}w342${p.file_path}" loading="lazy" onclick="window.open('${IMG_BASE}original${p.file_path}','_blank')" alt="">`).join('')}</div></div>` : ''}
            ${movies.length ? `<div class="filmography-section"><div class="section-title">Filmografie — Filme</div><div class="filmography-scroll">${movies.map(m => `<div class="filmo-card" onclick="openFilmFromActor(${m.id}, 'movie')"><img src="${IMG_BASE}w185${m.poster_path}" alt="${esc(m.title||'')}" loading="lazy"><p>${esc(m.title||'')}</p><span>${m.release_date ? m.release_date.slice(0,4) : ''}</span></div>`).join('')}</div></div>` : ''}
            ${tvShows.length ? `<div class="filmography-section"><div class="section-title">Filmografie — Seriale</div><div class="filmography-scroll">${tvShows.map(t => `<div class="filmo-card" onclick="openFilmFromActor(${t.id}, 'tv')"><img src="${IMG_BASE}w185${t.poster_path}" alt="${esc(t.name || t.title || '')}" loading="lazy"><p>${esc(t.name || t.title || '')}</p><span>${(t.first_air_date || t.release_date || '').slice(0,4)}</span></div>`).join('')}</div></div>` : ''}
            <div style="height:60px"></div>
        </div>`;
    window._fullActorBio = bio;
}

function toggleActorBio() {
    const el = document.getElementById('actor-bio-text');
    const btn = el?.nextElementSibling;
    if (!el || !btn) return;
    if (el.dataset.expanded) { el.textContent = (window._fullActorBio||'').slice(0,500) + '…'; btn.textContent = 'Citește mai mult ↓'; delete el.dataset.expanded; }
    else { el.textContent = window._fullActorBio||''; btn.textContent = 'Restrânge ↑'; el.dataset.expanded = '1'; }
}
function openFilmFromActor(movieId, mediaType = 'movie') {
    navigateTo({ view:'film', movieId, mediaType, actorId:null });
}

async function getOwnNominations(filmTitle, releaseYear, mediaType = 'movie') {
    const normalTitle = normStr(filmTitle);
    const results = [];
    const allYears = Object.keys(window.dbMap || {}).sort((a,b)=>b-a);
    const windowYears = mediaType === 'tv' ? 8 : 3;
    const yearsToScan = releaseYear ? allYears.filter(y => Math.abs(Number(y) - releaseYear) <= windowYears) : allYears;
    const tasks = [];
    for (const year of yearsToScan) {
        for (const fest of (window.dbMap[year] || [])) {
            tasks.push(loadFestivalData(year, fest).then(data => ({ year, fest, data })));
        }
    }
    const loaded = await Promise.all(tasks);
    for (const { data } of loaded) {
        if (!data || !data.categorii) continue;
        for (const cat of data.categorii) {
            for (const nom of (cat.nominalizari || [])) {
                if (normStr(nom.film) === normalTitle) {
                    results.push({ festival: data.festival, an: data.an, categorie: cat.nume, castigator: nom.castigator, persoana: nom.persoana || null });
                }
            }
        }
    }
    return results;
}

document.addEventListener('wheel', (e) => {
    const row = e.target.closest('.row-films,.gallery-scroll,.cast-scroll,.similar-scroll,.filmography-scroll,.videos-list');
    if (!row) return;
    e.preventDefault();
    row.scrollLeft += e.deltaY * 1.5;
}, { passive: false });

document.addEventListener('DOMContentLoaded', () => {
    const sel = document.getElementById('year-select');
    if (window.dbMap) {
        Object.keys(window.dbMap).sort((a,b)=>b-a).forEach(year => {
            const opt = document.createElement('option');
            opt.value = year; opt.textContent = year; sel.appendChild(opt);
        });
    }
    history.replaceState({ view:'idle',year:null,festival:null,movieId:null,mediaType:'movie',actorId:null,scrollY:0 }, '');
    renderIdleView();
    initCustomScrollbar();
});

function initCustomScrollbar() {
    const hideStyle = document.createElement('style');
    hideStyle.textContent = `html { scrollbar-width: none; } html::-webkit-scrollbar { display: none; }`;
    document.head.appendChild(hideStyle);
    const track = document.createElement('div');
    track.id = 'custom-scrollbar-track';
    const thumb = document.createElement('div');
    thumb.id = 'custom-scrollbar-thumb';
    track.appendChild(thumb);
    document.body.appendChild(track);
    function updateThumb() {
        const docH = document.documentElement.scrollHeight;
        const winH = window.innerHeight;
        const scrollY = window.scrollY;
        const trackH = track.offsetHeight;
        if (docH <= winH) { track.style.opacity = '0'; return; }
        track.style.opacity = '1';
        const thumbH = Math.max(40, (winH / docH) * trackH);
        const thumbTop = (scrollY / (docH - winH)) * (trackH - thumbH);
        thumb.style.height = thumbH + 'px';
        thumb.style.top = thumbTop + 'px';
    }
    window.addEventListener('scroll', updateThumb, { passive: true });
    window.addEventListener('resize', updateThumb);
    const observer = new MutationObserver(updateThumb);
    observer.observe(document.getElementById('app-viewport'), { childList: true, subtree: true });
    updateThumb();
    let isDragging = false, dragStartY = 0, dragStartScroll = 0;
    thumb.addEventListener('mousedown', (e) => { isDragging = true; dragStartY = e.clientY; dragStartScroll = window.scrollY; document.body.style.userSelect = 'none'; thumb.style.transition = 'none'; e.preventDefault(); });
    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const docH = document.documentElement.scrollHeight, winH = window.innerHeight, trackH = track.offsetHeight, thumbH = thumb.offsetHeight;
        const ratio = (docH - winH) / (trackH - thumbH);
        window.scrollTo({ top: dragStartScroll + (e.clientY - dragStartY) * ratio });
    });
    document.addEventListener('mouseup', () => { if (!isDragging) return; isDragging = false; document.body.style.userSelect = ''; thumb.style.transition = ''; });
    track.addEventListener('click', (e) => {
        if (e.target === thumb) return;
        const rect = track.getBoundingClientRect();
        const ratio = (e.clientY - rect.top) / track.offsetHeight;
        const docH = document.documentElement.scrollHeight, winH = window.innerHeight;
        window.scrollTo({ top: ratio * (docH - winH), behavior: 'smooth' });
    });
    let touchStartY = 0, touchStartScroll = 0;
    thumb.addEventListener('touchstart', (e) => { touchStartY = e.touches[0].clientY; touchStartScroll = window.scrollY; e.preventDefault(); }, { passive: false });
    thumb.addEventListener('touchmove', (e) => {
        const docH = document.documentElement.scrollHeight, winH = window.innerHeight, trackH = track.offsetHeight, thumbH = thumb.offsetHeight;
        const ratio = (docH - winH) / (trackH - thumbH);
        window.scrollTo({ top: touchStartScroll + (e.touches[0].clientY - touchStartY) * ratio });
        e.preventDefault();
    }, { passive: false });
}