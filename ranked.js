// Ranked tab: the duo's rank, real competitive benchmarks from start.gg, placements, seasons, weekly recaps,
// the global doubles leaderboard, team comparison, the tournament calendar and ranked achievements.
// Loaded by index.html, which hands it the app's games and a place to save ranked settings (synced like the rest).
// All maths lives in ranked-core.js; this file only draws and animates.
(function () {
  'use strict';
  const C = window.RankedCore;
  const PUB_KEY = 'stocklog.ranked.pub';
  const VIEWS = [['overview', 'OVERVIEW'], ['board', 'LEADERBOARD'], ['compare', 'COMPARE'], ['seasons', 'SEASONS'], ['recaps', 'RECAPS'],
    ['calendar', 'CALENDAR'], ['achievements', 'ACHIEVEMENTS'], ['method', 'HOW IT WORKS'], ['settings', 'SETTINGS']];

  let api = null, root = null, pub = null, U = null, net = {state: 'idle', msg: ''}, view = 'overview';
  let memo = {}, boardF = {board: (() => { try { return localStorage.getItem('stocklog.rankedBoard') === 'rivals' ? 'rivals' : 'sgg'; } catch (e) { return 'sgg'; } })(), win: 'all', region: 'all', type: 'all', min: null, q: '', limit: 50}, cmpKey = null, cmpQ = '', openTeam = null;
  let calF = 'all', seenMatch = null, overlay = null, pollT = null, tickT = null, firstPaint = true, linkMsg = '', playerMsg = {};

  // ---------- helpers ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
  const pct = (x, d) => x == null || !isFinite(x) ? '—' : (x * 100).toFixed(d == null ? 0 : d) + '%';
  const num = (x) => x == null || !isFinite(x) ? '—' : Math.round(x).toLocaleString();
  const sign = (x) => x == null || !isFinite(x) ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(Math.round(x));
  const day = (ts) => ts ? new Date(ts).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}) : '—';
  const dayShort = (ts) => ts ? new Date(ts).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) : '—';
  const when = (ts) => ts ? new Date(ts).toLocaleString(undefined, {weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '—';
  const ago = (ts) => { if (!ts) return 'never'; const s = (Date.now() - ts) / 1000; if (s < 90) return 'just now'; if (s < 5400) return Math.round(s / 60) + ' min ago'; if (s < 129600) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; };
  const R = () => (api && api.ranked) || {};
  const ST = () => C.settingsOf(R().settings);
  function save(patch) { if (api) api.save(patch); }
  function setSettings(patch) { save({settings: {...(R().settings || {}), ...patch}}); }

  // ---------- data: /api/ranked, cached on this device ----------
  function loadCache() {
    try { const c = JSON.parse(localStorage.getItem(PUB_KEY) || 'null'); if (c && c.pub) { pub = c.pub; U = C.unpack(pub); } } catch (e) {}
  }
  function storePub(p) {
    pub = p; U = C.unpack(p); memo = {};
    try { localStorage.setItem(PUB_KEY, JSON.stringify({at: Date.now(), pub: p})); } catch (e) {}
  }
  async function fetchPub() {
    net = {state: 'loading', msg: 'Connecting…'};
    try {
      const r = await fetch('api/ranked', {cache: 'no-store'});
      const ct = r.headers.get('content-type') || '';
      if (!r.ok || !/json/.test(ct)) throw new Error(r.status === 404 ? 'The ranked data service isn’t deployed here (needs the Vercel site).' : 'Data service error ' + r.status);
      const p = await r.json();
      if (p.meta && p.meta.status === 'setup') { net = {state: 'setup', msg: 'Not set up yet: add ' + (p.meta.missing || []).join(' and ') + ' in Vercel (see SYNC-SETUP.md).'}; }
      else if (p.meta && p.meta.status === 'error') { net = {state: 'error', msg: p.meta.error || 'Last update failed'}; }
      else net = {state: 'ok', msg: ''};
      if (p.teams && (p.teams.length || !pub)) storePub(p); else if (pub) pub.meta = {...pub.meta, ...p.meta};
      maybeAutoRefresh();
    } catch (e) {
      net = {state: 'offline', msg: (e && e.message && !/fetch/i.test(e.message) ? e.message : 'Can’t reach the ranked data service.') + (pub ? ' Showing the last saved results.' : '')};
    }
    paint();
  }
  async function post(body) {
    const r = await fetch('api/ranked', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const ct = r.headers.get('content-type') || '';
    if (!/json/.test(ct)) throw new Error(r.status === 404 ? 'The ranked data service isn’t deployed here.' : 'Data service error ' + r.status);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }
  async function refreshNow(force) {
    if (net.state === 'refreshing') return;
    net = {state: 'refreshing', msg: 'Checking start.gg for new results…'};
    paint();
    try {
      const j = await post({action: 'refresh', force: !!force});
      if (j.status === 'busy') net = {state: 'ok', msg: 'An update is already running. Results appear when it finishes.'};
      else if (j.status === 'up to date') net = {state: 'ok', msg: force ? 'Already refreshed in the last 15 minutes.' : 'Up to date.'};
      else if (j.status === 'error') net = {state: 'error', msg: (j.meta && j.meta.error) || 'Update failed'};
      else net = {state: 'ok', msg: j.status === 'collecting' ? 'Collecting results… this continues in the background.' : 'Updated.'};
      const keep = net;
      await fetchPub();
      if (net.state === 'ok' && !net.msg) { net = keep; paint(); }
      if (j.status === 'collecting' || (j.meta && j.meta.backfilling)) schedulePoll();
    } catch (e) {
      net = {state: 'error', msg: e.message + (pub ? ' Previous results are kept.' : '')};
      paint();
    }
  }
  function schedulePoll() { clearTimeout(pollT); pollT = setTimeout(() => { if (pub && pub.meta && (pub.meta.status === 'collecting' || pub.meta.queue || pub.meta.backfilling)) refreshNow(false); }, pub && pub.meta && pub.meta.status !== 'collecting' ? 240000 : 60000); }
  // Updates land Monday 6:00 AM ET. If the server's cron didn't run (or this isn't Vercel), opening the app after that time triggers it.
  function maybeAutoRefresh() {
    const st = ST(), m = (pub && pub.meta) || {};
    if (net.state === 'setup' || st.refresh === 'manual' || maybeAutoRefresh.done) return;
    const slot = C.lastUpdateSlot(Date.now());
    const due = st.refresh === 'daily' ? (!m.lastRunAt || Date.now() - m.lastRunAt > 86400e3) : (!m.slot || m.slot < slot);
    if (due || m.status === 'collecting' || m.queue || (m.backfilling && Date.now() - (m.lastRunAt || 0) > 180e3)) { maybeAutoRefresh.done = true; refreshNow(st.refresh === 'daily' && !due ? false : st.refresh === 'daily'); }
  }

  // ---------- the model: everything the screens show, recomputed only when games, settings or data change ----------
  function model() {
    const matches = (api && api.matches) || [], st = ST(), key = JSON.stringify(st);
    if (memo.m && memo.matches === matches && memo.pub === pub && memo.key === key) return memo.m;
    const bench = U ? C.benchmark(U, st.minSets) : null;
    const floors = C.tierFloors(st, bench), divs = C.divisions(floors);
    const ourKey = st.p1 && st.p2 ? C.duoKey(st.p1, st.p2) : null;
    const team = U && ourKey ? U.byKey[ourKey] : null;
    let ver = null;
    if (team) {
      const sets = U.sets.filter(s => s.a === team.i || s.b === team.i).map(s => {
        const mine = s.a === team.i, oppI = mine ? s.b : s.a, won = (s.w === 0) === mine;
        return {ts: s.ts, won, opp: U.teams[oppI], ev: U.events[s.e], gs: mine ? [s.ga, s.gb] : [s.gb, s.ga], g1lost: s.g1 >= 0 && ((s.g1 === 0) !== mine)};
      }).sort((a, b) => a.ts - b.ts);
      const places = U.places.filter(p => p.t === team.i).map(p => ({ev: U.events[p.e], e: p.e, place: p.place}));
      ver = {r: team.r, rd: team.rd, n: sets.length, hist: team.hist.map(h => [h[0] * 1000, h[1]]), sets, places, team};
    }
    // What the ladder needs from the verified data: each set against the opponent's current rating, and each
    // event's finish with the field's ratings (for the placement bonus).
    const core = ver ? {sets: ver.sets.map(x => ({ts: x.ts, won: x.won, oppR: x.opp.r, ga: x.gs[0], gb: x.gs[1], evId: x.ev.id})),
      events: Object.fromEntries(ver.places.map(p => [p.ev.id, {place: p.place, field: U.places.filter(q => q.e === p.e && q.t !== team.i).map(q => U.teams[q.t].r)}]))} : null;
    const links = st.rivalLinks || {};
    const H = C.ourHistory(matches, st, bench, core, {rivalSeed: (k) => links[k] && U && U.byKey[links[k]] ? U.byKey[links[k]].r : null, tourSets: st.tourSets || {}});
    const track = C.divisionTrack(H.pts, divs);
    const G = H.games.map(g => ({ts: g.ts, won: g.result === 'W', diff: g.result === 'W' ? (Number(g.margin) || 0) : -(Number(g.margin) || 0), m: g, q: C.queueOf(g, st), season: C.periodOf(g.ts, st).id}));
    const Rr = H.pts.filter(p => p.won != null);
    const m = {st, bench, floors, divs, ver, team, H, track, ourKey, G, Rr};
    memo = {m, matches, pub, key};
    return m;
  }
  const sorted = (b) => (b && b.sorted) || [];
  function percentile(r, m) { return m.bench && m.bench.size >= 20 ? C.percentileOf(sorted(m.bench), r) : null; }

  function now(m) {
    const P = m.H.pts, last = P[P.length - 1] || null, t = Date.now(), sea = C.periodOf(t, m.st);
    const inSeason = m.Rr.filter(p => p.season === sea.id), seasonGames = m.G.filter(g => g.season === sea.id);
    const placedRaw = inSeason.length, placed = Math.min(10, placedRaw);
    const wk = C.weekStart(t), before = P.filter(p => p.ts < wk), wkStart = before.length ? before[before.length - 1].r : null;
    const idx = last ? m.track[last.i] : null;
    const div = last ? (idx != null ? {...m.divs[idx], next: m.divs[idx + 1] || null} : C.divisionOf(last.r, m.divs)) : null;
    const conf = last ? C.confidenceOf(last.sig, last.vn, m.st) : null;
    let peakIdx = null, peakAt = null;
    m.track.forEach((d, i) => { if (d != null && (peakIdx == null || d > peakIdx)) { peakIdx = d; peakAt = P[i].ts; } });
    const sw = inSeason.filter(p => p.won).length;
    return {last, sea, inSeason, seasonGames, placed, placing: placedRaw < 10, div, divLive: last ? C.divisionOf(last.r, m.divs) : null, conf,
      weekly: last && wkStart != null ? last.r - wkStart : null, seasonPct: inSeason.length ? sw / inSeason.length : null, sw, sl: inSeason.length - sw,
      peak: peakIdx != null ? m.divs[peakIdx] : null, peakAt, pct: last ? percentile(last.r, m) : null,
      pctLo: last ? percentile(last.lo, m) : null, pctHi: last ? percentile(last.hi, m) : null,
      range: last ? C.rangeLabel(last.lo, last.hi, m.divs) : null, exact: conf && conf.level === 'High'};
  }

  // ---------- emblems ----------
  let gid = 0;
  function emblem(d, size, opts) {
    const o = opts || {}, t = d ? d.tier : C.TIERS[0], ti = d ? d.ti : 0, sub = d ? d.sub : 0, id = 'rkg' + (++gid);
    const s = size || 96, dim = o.unknown;
    const c1 = dim ? '#5b6078' : t.c1, c2 = dim ? '#23263a' : t.c2, glow = dim ? 'transparent' : t.glow;
    const chev = t.subs > 1 ? Array.from({length: sub + 1}, (_, i) => `<path d="M38 ${84 - i * 7} L50 ${78 - i * 7} L62 ${84 - i * 7}" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" opacity=".95"/>`).join('') : '';
    const wings = ti >= 5 && !dim ? `<path d="M14 34 C2 40 2 58 12 66 C10 56 14 48 22 44 Z M86 34 C98 40 98 58 88 66 C90 56 86 48 78 44 Z" fill="url(#${id}a)" opacity=".9"/>` : '';
    const crown = ti === 6 && !dim ? `<path d="M34 16 L40 6 L45 14 L50 3 L55 14 L60 6 L66 16 Z" fill="#ffd23c" stroke="#7a4b00" stroke-width="1.2"/>` : '';
    const star = ti === 7 && !dim ? `<g class="rk-spin" style="transform-origin:50px 50px"><circle cx="50" cy="50" r="47" fill="none" stroke="url(#${id}a)" stroke-width="2" stroke-dasharray="6 5"/></g><path d="M50 2 L54 12 L50 9 L46 12 Z" fill="#fff"/>` : '';
    const shape = ti <= 1 ? 'M50 10 L82 22 L78 62 Q72 82 50 94 Q28 82 22 62 L18 22 Z'
      : ti <= 3 ? 'M50 8 L84 26 L84 64 L50 94 L16 64 L16 26 Z'
      : 'M50 6 L74 16 L90 40 L80 72 L50 96 L20 72 L10 40 L26 16 Z';
    const gem = ti <= 1 ? 'M50 30 L64 44 L50 62 L36 44 Z' : ti <= 3 ? 'M50 26 L66 40 L60 60 L40 60 L34 40 Z' : 'M50 22 L68 36 L64 58 L50 68 L36 58 L32 36 Z';
    return `<svg class="rk-emb${o.anim ? ' rk-emb-anim' : ''}" width="${s}" height="${s}" viewBox="0 0 100 100" style="--glow:${glow}" aria-label="${esc(d ? d.label : 'Unranked')}">
<defs><linearGradient id="${id}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".5" stop-color="${c1}" stop-opacity=".7"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<clipPath id="${id}c"><path d="${shape}"/></clipPath></defs>
${star}${wings}<path d="${shape}" fill="url(#${id}a)" stroke="${dim ? '#8a8fa8' : '#fff'}" stroke-opacity=".55" stroke-width="2.5"/>
<path d="${shape}" fill="none" stroke="#000" stroke-opacity=".35" stroke-width="1" transform="translate(50 50) scale(.86) translate(-50 -50)"/>
<path d="${gem}" fill="url(#${id}b)" stroke="#fff" stroke-opacity=".7" stroke-width="1.5"/>
${dim ? '<text x="50" y="52" text-anchor="middle" font-size="22" font-weight="900" fill="#c8cbe0">?</text>' : ''}
<g clip-path="url(#${id}c)"><rect class="rk-shine" x="-60" y="0" width="40" height="100" fill="url(#${id}s)" transform="skewX(-20)"/></g>
${chev}${crown}</svg>`;
  }

  // ---------- sounds (rank up / down, placement reveal) ----------
  let actx = null;
  function tone(seq) {
    if (!api || !api.soundOn() || !ST().sounds) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = actx.currentTime + 0.02;
      seq.forEach(([f, at, dur, type, vol]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = type || 'triangle'; o.frequency.setValueAtTime(f, t0 + at);
        g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(vol || 0.16, t0 + at + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t0 + at + dur);
        o.connect(g); g.connect(actx.destination); o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
      });
    } catch (e) {}
  }
  const SND = {
    up: () => tone([[523, 0, .18], [659, .1, .18], [784, .2, .2], [1047, .32, .5, 'square', .1], [1319, .32, .5, 'triangle', .12]]),
    down: () => tone([[392, 0, .25], [330, .18, .25], [262, .36, .5, 'sawtooth', .08]]),
    reveal: () => tone([[196, 0, .12], [247, .12, .12], [294, .24, .12], [392, .36, .12], [494, .48, .12], [587, .6, .7, 'square', .1], [784, .6, .9, 'triangle', .14]]),
    pip: (w) => tone(w ? [[660, 0, .12], [880, .08, .2]] : [[300, 0, .15], [220, .1, .25]]),
    tick: () => tone([[1200, 0, .05, 'square', .05]])
  };

  // ---------- CSS ----------
  const CSS = `
.rk-modebar{--rk-gold:#ffd23c;--rk-green:#2fe08a;--rk-red:#ff3b55;--rk-dim:rgba(232,235,255,.62);display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;padding:10px 14px;border-radius:14px;color:#fff;
  background:linear-gradient(120deg,#1a1f3d,#0b0d1a);border:1px solid rgba(255,210,60,.3);box-shadow:0 10px 24px -16px rgba(0,0,0,.6);font-size:12.5px;font-weight:700}
.rk-modebar .rk-seg{display:inline-flex;background:#05060c;border:1px solid rgba(255,255,255,.16);border-radius:8px;overflow:hidden;transform:skewX(-10deg)}
.rk-modebar .rk-seg button{background:none;border:0;color:#cfd3ef;padding:8px 12px;font-weight:900;font-size:11.5px;letter-spacing:.08em;cursor:pointer}
.rk-modebar .rk-seg button > span{display:inline-block;transform:skewX(10deg)}
.rk-modebar .rk-seg button.on.r{background:var(--rk-gold);color:#141414}.rk-modebar .rk-seg button.on.q{background:#5b6078;color:#fff}.rk-modebar .rk-seg button.on.s{background:#e4202d;color:#fff}.rk-modebar .rk-seg button.on.t{background:#7b5cff;color:#fff}
.rk-modebar .info{flex:1 1 220px;min-width:0;color:rgba(232,235,255,.85);line-height:1.4}.rk-modebar .info b{color:#fff}
.rk-modebar .chip{background:#262b4d;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:999px;padding:5px 10px;font-weight:800;font-size:11px;cursor:pointer}
.rk-modebar .chip.on{background:var(--rk-gold);color:#141414}
.rk-modebar input{background:#05060c;color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:7px 9px;font:inherit;font-size:12.5px;min-width:0;width:150px}
.rk-modebar .go{background:var(--rk-gold);color:#141414;border:0;border-radius:6px;padding:8px 12px;font-weight:900;font-size:11.5px;letter-spacing:.06em;cursor:pointer;transform:skewX(-10deg)}
.rk-modebar .go.ghost{background:#262b4d;color:#fff}
.rk-modebar .score{font-size:20px;font-weight:900;font-style:italic;color:var(--rk-gold)}
.rk-ov,.rk-toast{--rk-bg:#0d0f1c;--rk-card:#161a2e;--rk-card2:#1d2240;--rk-line:rgba(255,255,255,.09);--rk-text:#f2f3fb;--rk-dim:rgba(232,235,255,.62);--rk-gold:#ffd23c;--rk-red:#ff3b55;--rk-green:#2fe08a;--rk-blue:#4ea2ff}
.rk{--rk-bg:#0d0f1c;--rk-card:#161a2e;--rk-card2:#1d2240;--rk-line:rgba(255,255,255,.09);--rk-text:#f2f3fb;--rk-dim:rgba(232,235,255,.62);--rk-gold:#ffd23c;--rk-red:#ff3b55;--rk-green:#2fe08a;--rk-blue:#4ea2ff;
  color:var(--rk-text);max-width:1500px;margin:0 auto;padding:18px clamp(12px,3vw,26px) 24px;display:flex;flex-direction:column;gap:16px;font-feature-settings:"tnum"}
.rk *{box-sizing:border-box}
.rk-card{background:linear-gradient(160deg,var(--rk-card2),var(--rk-card));border:1px solid var(--rk-line);border-radius:16px;padding:16px;position:relative;overflow:hidden;box-shadow:0 18px 40px -24px rgba(0,0,0,.7)}
.rk-plate{display:inline-flex;align-items:center;gap:8px;background:#05060c;color:#fff;padding:6px 16px 6px 12px;transform:skewX(-14deg);border-left:4px solid var(--rk-gold);font-weight:900;letter-spacing:.12em;font-size:12px;text-transform:uppercase}
.rk-plate > span{transform:skewX(14deg);display:inline-block}
.rk-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.rk-h .rk-sub{font-size:11.5px;color:var(--rk-dim);font-weight:600}
.rk-hero{background:radial-gradient(ellipse at 18% 0%,rgba(78,162,255,.28),transparent 55%),radial-gradient(ellipse at 100% 100%,rgba(255,59,85,.22),transparent 55%),linear-gradient(135deg,#141834,#0a0c18 70%);
  border:1px solid rgba(255,210,60,.25);border-radius:20px;padding:20px;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:18px;position:relative;overflow:hidden}
.rk-hero::before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(115deg,rgba(255,255,255,.035) 0 2px,transparent 2px 14px);pointer-events:none}
.rk-hero > *{position:relative}
@media (max-width:900px){.rk-hero{grid-template-columns:1fr}}
.rk-rankbox{display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.rk-emb{filter:drop-shadow(0 0 14px var(--glow)) drop-shadow(0 6px 10px rgba(0,0,0,.5));flex:none;overflow:visible}
.rk-emb-anim{animation:rkFloat 3.4s ease-in-out infinite}
.rk-emb .rk-shine{animation:rkShine 3.2s ease-in-out infinite}
.rk-spin{animation:rkSpin 9s linear infinite}
@keyframes rkFloat{50%{transform:translateY(-5px)}}
@keyframes rkShine{0%{transform:skewX(-20deg) translateX(0)}60%,100%{transform:skewX(-20deg) translateX(190px)}}
@keyframes rkSpin{to{transform:rotate(360deg)}}
.rk-tier{font-size:clamp(28px,4.2vw,44px);font-weight:900;font-style:italic;letter-spacing:-.01em;line-height:1;text-shadow:0 2px 0 #000,0 0 22px var(--glow)}
.rk-kicker{font-size:10.5px;font-weight:900;letter-spacing:.2em;color:var(--rk-dim);text-transform:uppercase}
.rk-big{font-size:30px;font-weight:900;font-style:italic;line-height:1}
.rk-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:900;letter-spacing:.08em;background:rgba(255,255,255,.08);border:1px solid var(--rk-line);white-space:nowrap}
.rk-pill.est{border-style:dashed;border-color:rgba(255,210,60,.6);color:var(--rk-gold)}
.rk-pill.ver{background:rgba(47,224,138,.14);border-color:rgba(47,224,138,.5);color:var(--rk-green)}
.rk-conf{display:inline-flex;gap:3px;vertical-align:middle}.rk-conf i{width:14px;height:6px;border-radius:2px;background:rgba(255,255,255,.15);transform:skewX(-14deg)}.rk-conf i.on{background:var(--rk-gold)}
.rk-bar{height:12px;border-radius:7px;background:rgba(255,255,255,.08);overflow:hidden;position:relative;transform:skewX(-14deg)}
.rk-bar > b{position:absolute;inset:0 auto 0 0;border-radius:7px;background:linear-gradient(90deg,var(--c2,#555),var(--c1,#fff));box-shadow:0 0 12px var(--glow,#fff);animation:rkGrow 1.1s cubic-bezier(.2,.8,.2,1) both}
.rk-bar > b::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(90deg,transparent 0 10px,rgba(255,255,255,.18) 10px 12px);animation:rkSlide 1.6s linear infinite}
@keyframes rkGrow{from{width:0 !important}}
@keyframes rkSlide{to{background-position:24px 0}}
.rk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.rk-stat{background:rgba(255,255,255,.04);border:1px solid var(--rk-line);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;min-width:0}
.rk-stat b{font-size:22px;font-weight:900;font-style:italic;line-height:1.05}
.rk-stat span{font-size:10px;font-weight:900;letter-spacing:.14em;color:var(--rk-dim);text-transform:uppercase}
.rk-stat em{font-style:normal;font-size:11px;color:var(--rk-dim);font-weight:600}
.rk-tabs{display:flex;gap:6px;overflow-x:auto;padding:4px 2px 6px;scrollbar-width:none}
.rk-tabs::-webkit-scrollbar{display:none}
.rk-tabs button{flex:none;transform:skewX(-14deg);background:#1c2142;color:#cfd3ef;border:1px solid var(--rk-line);border-radius:5px;padding:8px 13px;font-weight:900;font-size:11.5px;letter-spacing:.08em;cursor:pointer}
.rk-tabs button > span{display:inline-block;transform:skewX(14deg)}
.rk-tabs button.on{background:var(--rk-gold);color:#141414;box-shadow:0 0 0 2px #05060c,0 0 16px rgba(255,210,60,.45)}
.rk-btn{transform:skewX(-14deg);background:#e4202d;color:#fff;border:0;border-radius:5px;padding:9px 15px;font-weight:900;font-size:12px;letter-spacing:.08em;cursor:pointer;box-shadow:0 4px 0 #7a0d16}
.rk-btn > span{display:inline-block;transform:skewX(14deg)}
.rk-btn.ghost{background:#262b4d;box-shadow:0 4px 0 #0c0e1d}
.rk-btn.gold{background:var(--rk-gold);color:#141414;box-shadow:0 4px 0 #8a6a00}
.rk-btn:active{transform:skewX(-14deg) translateY(2px);box-shadow:none}
.rk-btn[disabled]{opacity:.5;cursor:default}
.rk-status{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;font-size:12px;font-weight:700;color:var(--rk-dim)}
.rk-dot{width:9px;height:9px;border-radius:50%;display:inline-block;background:#888;box-shadow:0 0 8px currentColor}
.rk-dot.ok{background:var(--rk-green);color:var(--rk-green)}.rk-dot.err{background:var(--rk-red);color:var(--rk-red)}.rk-dot.wait{background:var(--rk-gold);color:var(--rk-gold);animation:rkBlink 1s infinite}
@keyframes rkBlink{50%{opacity:.3}}
.rk-msg{padding:10px 12px;border-radius:10px;font-size:12.5px;font-weight:700;line-height:1.4;background:rgba(255,210,60,.1);border:1px solid rgba(255,210,60,.35);color:#ffe9a6}
.rk-msg.err{background:rgba(255,59,85,.12);border-color:rgba(255,59,85,.45);color:#ffc2cb}
.rk-banners{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.rk-banner{position:relative;border-radius:12px;overflow:hidden;min-height:92px;display:flex;align-items:flex-end;padding:10px;background:linear-gradient(120deg,var(--pc),#0a0c18);border:1px solid rgba(255,255,255,.14)}
.rk-banner::before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(115deg,rgba(255,255,255,.07) 0 3px,transparent 3px 12px)}
.rk-banner .rk-port{position:absolute;right:-6px;bottom:0;height:110%;opacity:.95}
.rk-banner .rk-port img{height:100%;width:auto;display:block;filter:drop-shadow(0 4px 8px rgba(0,0,0,.6))}
.rk-banner .rk-port .rk-ini{width:78px;height:78px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:26px;background:rgba(0,0,0,.35);margin:6px}
.rk-banner .rk-who{position:relative;background:#fff;color:#141414;padding:3px 12px;transform:skewX(-14deg);font-weight:900;font-size:14px;letter-spacing:.04em}
.rk-banner .rk-who > span{display:inline-block;transform:skewX(14deg)}
.rk-banner small{position:absolute;left:10px;top:8px;font-size:10px;font-weight:900;letter-spacing:.16em;color:rgba(255,255,255,.85)}
.rk-pips{display:flex;gap:6px;flex-wrap:wrap}
.rk-pip{width:30px;height:30px;transform:skewX(-14deg);border-radius:5px;background:rgba(255,255,255,.07);border:1px dashed rgba(255,255,255,.25);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:12px}
.rk-pip > span{transform:skewX(14deg)}
.rk-pip.w{background:linear-gradient(160deg,#2fe08a,#0f8a52);border:0;color:#04120a}
.rk-pip.l{background:linear-gradient(160deg,#ff5d72,#a3112a);border:0}
.rk-pip.v{box-shadow:0 0 0 2px var(--rk-gold)}
.rk-pip.new{animation:rkPop .6s cubic-bezier(.2,1.6,.4,1) both}
@keyframes rkPop{from{transform:skewX(-14deg) scale(0)}}
.rk-table{width:100%;border-collapse:separate;border-spacing:0 5px;font-size:12.5px}
.rk-table th{font-size:10px;letter-spacing:.14em;color:var(--rk-dim);text-align:left;font-weight:900;padding:0 8px;white-space:nowrap}
.rk-table td{background:rgba(255,255,255,.035);padding:8px;white-space:nowrap}
.rk-table tr td:first-child{border-radius:10px 0 0 10px}.rk-table tr td:last-child{border-radius:0 10px 10px 0}
.rk-table tr.rk-row{cursor:pointer;transition:transform .18s ease,background .18s ease}
.rk-table tr.rk-row:hover td{background:rgba(255,255,255,.08)}
.rk-table tr.rk-us td{background:rgba(255,210,60,.13);border-top:1px dashed rgba(255,210,60,.6);border-bottom:1px dashed rgba(255,210,60,.6)}
.rk-table tr.rk-usv td{background:rgba(47,224,138,.14)}
.rk-table tr.rk-rival td{background:rgba(228,32,45,.12);border-top:1px dashed rgba(228,32,45,.5);border-bottom:1px dashed rgba(228,32,45,.5)}
.rk-table tr.anim{animation:rkRowIn .45s cubic-bezier(.2,.8,.2,1) both}
@keyframes rkRowIn{from{opacity:0;transform:translateX(-14px)}}
.rk-tblwrap{overflow-x:auto;margin:0 -4px;padding:0 4px}
.rk-pos{font-weight:900;font-style:italic;font-size:15px}
.rk-mv{font-size:11px;font-weight:900}.rk-mv.up{color:var(--rk-green)}.rk-mv.dn{color:var(--rk-red)}.rk-mv.nw{color:var(--rk-blue)}
.rk-form{display:inline-flex;gap:2px}.rk-form i{width:7px;height:14px;transform:skewX(-14deg);background:var(--rk-red);border-radius:1px}.rk-form i.w{background:var(--rk-green)}
.rk-flt{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.rk-flt select,.rk-flt input,.rk-in{background:#0b0d1a;color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:8px 10px;font:inherit;font-size:12.5px;font-weight:700;min-width:0}
.rk-seg{display:inline-flex;background:#0b0d1a;border:1px solid rgba(255,255,255,.14);border-radius:8px;overflow:hidden}
.rk-boardsw{display:flex;max-width:100%;width:fit-content}.rk-boardsw button{flex:1 1 auto;white-space:nowrap}@media (max-width:520px){.rk-boardsw{width:100%}.rk-boardsw button{flex:1 1 50%;padding-left:6px;padding-right:6px;font-size:10.5px;letter-spacing:.03em}}
.rk-seg button{background:none;border:0;color:#cfd3ef;padding:7px 10px;font-weight:900;font-size:11px;letter-spacing:.06em;cursor:pointer}
.rk-seg button.on{background:var(--rk-gold);color:#141414}
.rk-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
@media (max-width:900px){.rk-two{grid-template-columns:1fr}}
.rk-cmp{display:grid;grid-template-columns:1fr auto 1fr;gap:6px 10px;align-items:center;font-size:12.5px}
.rk-cmp .l{text-align:right}.rk-cmp .mid{font-size:10px;font-weight:900;letter-spacing:.14em;color:var(--rk-dim);text-align:center;min-width:110px}
.rk-cbar{height:9px;border-radius:5px;background:rgba(255,255,255,.07);position:relative;overflow:hidden;margin-top:3px}
.rk-cbar b{position:absolute;top:0;bottom:0;border-radius:5px;animation:rkGrow .9s cubic-bezier(.2,.8,.2,1) both}
.rk-cmp .l .rk-cbar b{right:0;background:linear-gradient(270deg,#ffd23c,#c98a00)}
.rk-cmp .r .rk-cbar b{left:0;background:linear-gradient(90deg,#4ea2ff,#2357d6)}
.rk-cmp .win{color:var(--rk-gold);font-weight:900}
.rk-list{display:flex;flex-direction:column;gap:6px}
.rk-li{display:flex;align-items:center;gap:10px;padding:9px 11px;background:rgba(255,255,255,.04);border:1px solid var(--rk-line);border-radius:10px;font-size:12.5px;flex-wrap:wrap}
.rk-li .grow{flex:1 1 180px;min-width:0}
.rk-li .t{font-weight:900}.rk-li .d{color:var(--rk-dim);font-size:11.5px;font-weight:600}
.rk-ach{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.rk-achc{display:flex;gap:10px;align-items:center;padding:12px;border-radius:12px;background:rgba(255,255,255,.04);border:1px solid var(--rk-line)}
.rk-achc.on{background:linear-gradient(135deg,rgba(255,210,60,.18),rgba(255,255,255,.03));border-color:rgba(255,210,60,.45)}
.rk-achc .ic{width:42px;height:42px;flex:none;border-radius:10px;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;transform:skewX(-10deg);background:#262b4d;color:#8a8fa8}
.rk-achc.on .ic{background:linear-gradient(160deg,#ffe27a,#b07a00);color:#2b1d00;box-shadow:0 0 14px rgba(255,210,60,.5)}
.rk-p{font-size:13px;line-height:1.55;color:#d9dcf2;margin:0 0 10px}
.rk-p b{color:#fff}
.rk-method h3{font-size:14px;font-weight:900;letter-spacing:.04em;margin:16px 0 6px;color:var(--rk-gold)}
.rk-chart{width:100%;height:auto;display:block}
.rk-chart text{font:700 10px system-ui,sans-serif;fill:rgba(232,235,255,.6)}
.rk-legend{display:flex;gap:12px;flex-wrap:wrap;font-size:11px;font-weight:700;color:var(--rk-dim);margin-top:6px}
.rk-legend i{display:inline-block;width:12px;height:4px;border-radius:2px;margin-right:5px;vertical-align:middle}
.rk-empty{padding:22px;text-align:center;color:var(--rk-dim);font-weight:700;font-size:13px;line-height:1.5}
.rk-ov{position:fixed;inset:0;z-index:120;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(3,4,10,.82);backdrop-filter:blur(6px);animation:rkFade .25s ease both}
@keyframes rkFade{from{opacity:0}}
.rk-ovc{width:100%;max-width:560px;max-height:calc(100vh - 32px);overflow:auto;background:radial-gradient(ellipse at 50% 0%,rgba(255,210,60,.18),transparent 60%),linear-gradient(160deg,#1a1f3d,#0b0d1a);border:1px solid rgba(255,210,60,.35);border-radius:22px;padding:22px;color:#fff;text-align:center;position:relative;animation:rkRise .45s cubic-bezier(.2,1.2,.3,1) both}
@keyframes rkRise{from{transform:translateY(30px) scale(.94);opacity:0}}
.rk-ovc .rk-x{position:absolute;z-index:3;right:12px;top:10px;background:none;border:0;color:#fff;font-size:22px;cursor:pointer;opacity:.7}
.rk-burst{position:absolute;left:50%;top:150px;width:10px;height:10px;pointer-events:none}
.rk-burst i{position:absolute;width:6px;height:16px;border-radius:2px;background:var(--rk-gold);animation:rkShoot 1.2s cubic-bezier(.1,.8,.3,1) both}
@keyframes rkShoot{from{transform:rotate(var(--a)) translateY(0) scale(1);opacity:1}to{transform:rotate(var(--a)) translateY(-190px) scale(.3);opacity:0}}
.rk-cycle{animation:rkCycle .16s steps(1) infinite}
.rk-reveal{animation:rkReveal 1s cubic-bezier(.2,1.5,.4,1) both}
@keyframes rkReveal{0%{transform:scale(2.4) rotate(-12deg);opacity:0;filter:brightness(4)}60%{opacity:1}100%{transform:none;filter:none}}
.rk-demote{animation:rkDemote 1.2s ease both}
@keyframes rkDemote{0%{transform:translateY(-10px);filter:brightness(1.6)}30%{transform:translateX(-6px) rotate(-4deg)}45%{transform:translateX(6px) rotate(3deg)}60%{transform:translateX(-3px)}100%{transform:none;filter:saturate(.7)}}
.rk-count{animation:rkCountIn .5s cubic-bezier(.2,1.4,.4,1) both}
@keyframes rkCountIn{from{transform:scale(.4);opacity:0}}
.rk-toast{position:fixed;left:50%;bottom:calc(92px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:115;min-width:min(420px,calc(100vw - 32px));background:linear-gradient(160deg,#1a1f3d,#0b0d1a);border:1px solid rgba(255,210,60,.4);border-radius:16px;padding:12px 16px;color:#fff;box-shadow:0 20px 50px -10px rgba(0,0,0,.7);display:flex;gap:12px;align-items:center;animation:rkToastIn .45s cubic-bezier(.2,1.3,.3,1) both;cursor:pointer}
@keyframes rkToastIn{from{transform:translate(-50%,40px);opacity:0}}
.rk-recap .rk-slide{animation:rkSlideIn .5s cubic-bezier(.2,.9,.3,1) both}
@keyframes rkSlideIn{from{opacity:0;transform:translateX(40px)}}
.rk-recap .rk-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.rk-noanim *{animation-duration:0s !important;animation-delay:0s !important}
.rk-noanim .rk-emb-anim,.rk-noanim .rk-shine,.rk-noanim .rk-spin,.rk-noanim .rk-dot.wait,.rk-noanim .rk-bar > b::after{animation-duration:revert !important}
.rk-cd{font-variant-numeric:tabular-nums;font-weight:900}
.rk-team-drawer{margin-top:10px}
.rk-link{color:#8fc3ff;font-weight:800;text-decoration:none}
.rk-link:hover{text-decoration:underline}
.rk-sm{font-size:11px;color:var(--rk-dim);font-weight:600}
.rk-tabs{scroll-margin-top:12px}
@media (max-width:760px){.rk{padding-bottom:110px}.rk-stat b{font-size:18px}.rk-hero{padding:14px}.rk-tier{font-size:30px}.rk-banners{grid-template-columns:1fr 1fr}.rk-table{font-size:12px}.rk-hide-sm{display:none}}
@media (prefers-reduced-motion:reduce){.rk *{animation:none !important;transition:none !important}}
`;
  function injectCss() {
    if (document.getElementById('rk-style')) return;
    const el = document.createElement('style'); el.id = 'rk-style'; el.textContent = CSS; document.head.appendChild(el);
  }

  // ---------- pieces ----------
  function portrait(id, big) {
    if (!id) return '';
    const img = api.imgOf(id), name = api.nameOf(id);
    return img ? `<img src="${esc(img)}" alt="${esc(name)}" title="${esc(name)}">` : `<span class="rk-ini" style="background:${esc(api.colorOf(id))};${big ? '' : 'width:28px;height:28px;font-size:12px;margin:0'}">${esc(String(name || '?').slice(0, 1))}</span>`;
  }
  function confBars(c) { return `<span class="rk-conf">${[1, 2, 3].map(i => `<i class="${c && c.score >= i ? 'on' : ''}"></i>`).join('')}</span>`; }
  function progress(d, r) {
    if (!d) return '';
    const dd = C.divisionOf(r, memo.m.divs);
    return `<div class="rk-bar" style="--c1:${dd.tier.c1};--c2:${dd.tier.c2};--glow:${dd.tier.glow}"><b style="width:${Math.round(dd.progress * 100)}%"></b></div>`;
  }
  function topLabel(p) { if (p == null) return '—'; if (p >= 0.5) return 'Top ' + Math.max(0.1, Math.round((1 - p) * 1000) / 10) + '%'; const k = Math.max(1, Math.round(p * 100)); return k + suffix(k) + ' percentile'; }
  function favCombo(list, field) {
    const c = {}; list.forEach(p => { const id = p.m[field]; if (id) c[id] = (c[id] || 0) + 1; });
    return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || null;
  }
  function statusStrip(m) {
    const meta = (pub && pub.meta) || {};
    const st = net.state === 'refreshing' || net.state === 'loading' || meta.status === 'collecting' ? 'wait' : net.state === 'ok' && meta.status !== 'error' ? 'ok' : 'err';
    const label = net.state === 'setup' ? 'NOT SET UP' : net.state === 'offline' ? 'OFFLINE' : st === 'wait' ? (meta.status === 'collecting' ? 'COLLECTING' : 'UPDATING') : st === 'ok' ? 'CONNECTED' : 'API ERROR';
    return `<section class="rk-card" style="padding:12px 16px">
<div class="rk-status"><span><span class="rk-dot ${st}"></span> START.GG · ${label}</span>
<span>Last update: <b style="color:#fff">${meta.refreshedAt ? when(meta.refreshedAt) : 'never'}</b></span>
<span><b style="color:#fff">${num(meta.tournaments || 0)}</b> tournaments</span><span><b style="color:#fff">${num(meta.teams || 0)}</b> ranked teams</span>
<span><b style="color:#fff">${num(m.bench ? m.bench.size : 0)}</b> in benchmark</span>
${meta.queue ? `<span>${num(meta.queue)} events still to collect</span>` : ''}
${meta.backfill && !meta.backfill.finished ? `<span><span class="rk-dot wait"></span> Adding older history · back to ${esc(new Date(meta.backfill.to).toLocaleDateString(undefined, {month: 'short', year: 'numeric'}))} (goal: Dec 2018)</span>` : meta.backfill && meta.backfill.finished ? '<span>History complete back to Dec 2018</span>' : ''}
<span style="flex:1"></span>
<button class="rk-btn ghost" data-act="refresh" ${net.state === 'refreshing' ? 'disabled' : ''}><span>⟳ REFRESH COMPETITIVE DATA</span></button></div>
${net.msg ? `<div class="rk-msg ${net.state === 'error' || net.state === 'offline' || net.state === 'setup' ? 'err' : ''}" style="margin-top:10px">${esc(net.msg)}</div>` : ''}
${meta.status === 'error' && meta.error && net.state !== 'error' ? `<div class="rk-msg err" style="margin-top:10px">Last update failed ${ago(meta.errorAt)}: ${esc(meta.error)}. Previously collected results are kept.</div>` : ''}
</section>`;
  }

  // ---------- hero ----------
  function hero(m, n) {
    const last = n.last, sea = n.sea, left = sea.end - Date.now();
    const pool = n.seasonGames.length ? n.seasonGames : m.G.slice(-50), meFav = favCombo(pool, 'me'), paFav = favCombo(pool, 'partner');
    const banners = `<div class="rk-banners">
<div class="rk-banner" style="--pc:#d4283a"><small>P1</small><div class="rk-port">${portrait(meFav, true)}</div><div class="rk-who"><span>COOPER</span></div></div>
<div class="rk-banner" style="--pc:#1f6fd0"><small>P2</small><div class="rk-port">${portrait(paFav, true)}</div><div class="rk-who"><span>NATHAN</span></div></div></div>`;
    if (!last) {
      return `<section class="rk-hero"><div style="display:flex;flex-direction:column;gap:14px"><div class="rk-rankbox">${emblem(null, 120, {unknown: true, anim: true})}
<div><div class="rk-kicker">${sea.allTime ? 'ALL-TIME RANK' : esc(sea.name)} · DOUBLES</div><div class="rk-tier" style="--glow:#8a8fa8">UNRANKED</div>
<div class="rk-sm" style="margin-top:6px">${m.H.tMode ? 'No tournament results yet. Your rank comes only from start.gg results (add your players in Settings) and sets played in TOURNAMENT mode on the Session tab. Your first 10 are placements.' : m.G.length ? 'Your logged games are all Quick Play. Switch the Session tab to RANKED (or play a SET) to start your 10 placement matches.' : 'Log ranked 2v2 games or sets to play your 10 placement matches.'}</div></div></div>${placementPips(m, n)}</div>${banners}</section>`;
    }
    const d = n.placing ? null : n.div;
    const glow = d ? d.tier.glow : '#8a8fa8';
    const rankLine = n.placing ? 'PLACEMENTS' : esc(d.label.toUpperCase());
    const est = !n.exact;
    return `<section class="rk-hero">
<div style="display:flex;flex-direction:column;gap:14px;min-width:0">
<div class="rk-rankbox">${emblem(d, 128, {unknown: n.placing, anim: true})}
<div style="min-width:0;flex:1"><div class="rk-kicker">${sea.allTime ? 'ALL-TIME RANK · DOUBLES' : esc(sea.name) + ' · DOUBLES · <span class="rk-cd" data-cd="' + sea.end + '">' + countdown(left) + '</span> LEFT'}</div>
<div class="rk-tier" style="--glow:${glow}">${rankLine}</div>
<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${est ? '<span class="rk-pill est">ESTIMATED</span>' : '<span class="rk-pill ver">VERIFIED</span>'}
<span class="rk-pill">CONFIDENCE ${confBars(n.conf)} ${esc(n.conf.level.toUpperCase())}</span></div>
${n.placing ? '' : `<div class="rk-sm" style="margin-top:8px">${est ? 'Estimated rank: <b style="color:#fff">' + esc(n.range) + '</b>' : 'Rank range: <b style="color:#fff">' + esc(n.range) + '</b>'}</div>`}
</div></div>
${n.placing ? placementPips(m, n) : `<div><div style="display:flex;justify-content:space-between;font-size:11px;font-weight:900;letter-spacing:.1em;color:var(--rk-dim);margin-bottom:6px"><span>${esc(d.label.toUpperCase())}</span><span>${d.next ? (n.divLive.index > d.index ? 'PROMOTION SECURED' : num(Math.max(0, d.next.min - last.r)) + ' TO ' + esc(d.next.label.toUpperCase())) : 'TOP DIVISION'}</span></div>${progress(d, Math.max(d.min, Math.min(last.r, d.max == null ? last.r : d.max - 0.01)))}</div>`}
<div class="rk-grid" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr))">
<div class="rk-stat"><span>Rating</span><b>${num(last.r)}</b><em>${num(last.lo)}–${num(last.hi)}</em></div>
<div class="rk-stat"><span>This week</span><b style="color:${n.weekly > 0 ? 'var(--rk-green)' : n.weekly < 0 ? 'var(--rk-red)' : '#fff'}">${n.weekly == null ? '—' : sign(n.weekly)}</b><em>since Monday</em></div>
<div class="rk-stat"><span>Percentile</span><b>${topLabel(n.pct)}</b><em>${n.pct == null ? 'needs ' + 20 + '+ benchmark teams' : 'estimated · ' + topLabel(n.pctHi) + ' to ' + topLabel(n.pctLo)}</em></div>
<div class="rk-stat"><span>${n.sea.allTime ? 'Rated record' : 'Season record'}</span><b>${pct(n.seasonPct)}</b><em>${n.sw}–${n.sl} rated</em></div>
<div class="rk-stat"><span>Highest rank</span><b style="font-size:17px">${n.peak ? esc(n.peak.label) : '—'}</b><em>${n.peakAt ? dayShort(n.peakAt) : 'after placements'}</em></div>
</div></div>
<div style="display:flex;flex-direction:column;gap:12px;min-width:0">${banners}
<div class="rk-sm" style="line-height:1.5">${m.ver ? `Verified duo on start.gg: <b style="color:#fff">${esc(m.ver.team.n1)} & ${esc(m.ver.team.n2)}</b> · ${m.ver.n} sets · verified rating ${num(m.ver.r)} ± ${num(m.ver.rd)}` : 'No verified tournament sets yet. Add your start.gg players in Settings so your results count automatically.'}</div>
<div class="rk-sm">Simulated ranked mode · not an official Nintendo ranking.</div></div></section>`;
  }
  function countdown(ms) {
    if (ms <= 0) return '0D 00:00';
    const d = Math.floor(ms / 86400e3), h = Math.floor(ms / 3600e3) % 24, mi = Math.floor(ms / 60e3) % 60;
    return d + 'D ' + String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
  }
  // First 10 rated results of the season (ranked games, sets and tournament sets in time order).
  const KIND = {ranked: 'RANKED GAME', set: 'SET', verified: 'TOURNAMENT SET'};
  function placementList(m, n) {
    return n.inSeason.slice(0, 10).map(p => ({ts: p.ts, won: p.won, v: p.kind === 'verified', s: p.kind === 'set', p}));
  }
  function placementPips(m, n, fresh, compact) {
    const L = placementList(m, n);
    return `<div>${compact ? '' : `<div class="rk-kicker" style="margin-bottom:8px">PLACEMENT MATCHES · ${L.length} / 10</div>`}<div class="rk-pips">${Array.from({length: 10}, (_, i) => {
      const x = L[i];
      return `<div class="rk-pip ${x ? (x.won ? 'w' : 'l') : ''} ${x && x.v ? 'v' : ''} ${fresh && i === L.length - 1 ? 'new' : ''}" title="${x ? KIND[x.p.kind] + ' · ' + day(x.ts) : 'Not played'}"><span>${x ? (x.won ? 'W' : 'L') : i + 1}</span></div>`;
    }).join('')}</div>${compact ? '' : '<div class="rk-sm" style="margin-top:6px">Gold frame = tournament set. Your rank is revealed after result 10.</div>'}</div>`;
  }

  // ---------- overview ----------
  function chart(m, mode) {
    const P = m.H.pts;
    if (P.length < 2) return '<div class="rk-empty">The ranking graph appears after a couple of rated results.</div>';
    const sea = C.periodOf(Date.now(), m.st);
    let pts = mode === 'season' ? P.filter(p => p.season === sea.id) : P;
    if (pts.length < 2) pts = P.slice(-30);
    const step = Math.max(1, Math.ceil(pts.length / 260));
    const S = pts.filter((p, i) => i % step === 0 || i === pts.length - 1);
    const W = 800, Hh = 250, pad = 34;
    let lo = Math.min(...S.map(p => p.lo)), hi = Math.max(...S.map(p => p.hi));
    lo = Math.floor((lo - 30) / 50) * 50; hi = Math.ceil((hi + 30) / 50) * 50;
    const t0 = S[0].ts, t1 = S[S.length - 1].ts || t0 + 1;
    const x = (t) => pad + (W - pad - 8) * (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)), y = (r) => 10 + (Hh - 30) * (1 - (r - lo) / (hi - lo));
    const line = S.map((p, i) => (i ? 'L' : 'M') + x(p.ts).toFixed(1) + ' ' + y(p.r).toFixed(1)).join(' ');
    const band = S.map((p, i) => (i ? 'L' : 'M') + x(p.ts).toFixed(1) + ' ' + y(p.hi).toFixed(1)).join(' ') + ' ' + S.slice().reverse().map(p => 'L' + x(p.ts).toFixed(1) + ' ' + y(p.lo).toFixed(1)).join(' ') + ' Z';
    const divLines = m.divs.filter(d => d.min > lo && d.min < hi).map(d => `<line x1="${pad}" x2="${W - 8}" y1="${y(d.min)}" y2="${y(d.min)}" stroke="${d.tier.c1}" stroke-opacity="${d.sub === 0 ? .45 : .15}" stroke-dasharray="${d.sub === 0 ? '0' : '3 4'}"/>${d.sub === 0 || (hi - lo) < 500 ? `<text x="${W - 10}" y="${y(d.min) - 3}" text-anchor="end" style="fill:${d.tier.c1}">${esc(d.label)}</text>` : ''}`).join('');
    const ticks = [];
    const span = t1 - t0, tickN = 5;
    for (let i = 0; i <= tickN; i++) { const t = t0 + span * i / tickN; ticks.push(`<text x="${x(t)}" y="${Hh - 4}" text-anchor="middle">${dayShort(t)}</text>`); }
    const seaLines = m.H.seasons.filter(s => s.start > t0 && s.start < t1).map(s => `<line x1="${x(s.start)}" x2="${x(s.start)}" y1="8" y2="${Hh - 20}" stroke="#ffd23c" stroke-opacity=".5" stroke-dasharray="2 3"/><text x="${x(s.start) + 4}" y="20" style="fill:#ffd23c">${esc(s.name)}</text>`).join('');
    const yl = [lo, (lo + hi) / 2, hi].map(r => `<text x="${pad - 4}" y="${y(r) + 3}" text-anchor="end">${Math.round(r)}</text>`).join('');
    const lastP = S[S.length - 1];
    return `<svg class="rk-chart" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Rating history">
${divLines}${seaLines}<path d="${band}" fill="rgba(78,162,255,.16)"/><path d="${line}" fill="none" stroke="#ffd23c" stroke-width="2.4" stroke-linejoin="round" style="stroke-dasharray:4000;stroke-dashoffset:4000;animation:rkDraw 1.6s ease forwards"/>
<circle cx="${x(lastP.ts)}" cy="${y(lastP.r)}" r="5" fill="#ffd23c" stroke="#000"/>${yl}${ticks.join('')}</svg>
<style>@keyframes rkDraw{to{stroke-dashoffset:0}}</style>
<div class="rk-legend"><span><i style="background:#ffd23c"></i>Rating after each ranked game, set and tournament set</span><span><i style="background:rgba(78,162,255,.5)"></i>Uncertainty range</span><span><i style="background:#fff;opacity:.4"></i>Division lines</span></div>`;
  }
  function perfStats(m) {
    const P = m.G;
    if (!P.length) return '<div class="rk-empty">No doubles games yet.</div>';
    const wr = (L) => L.length ? L.filter(p => p.won).length / L.length : null;
    const sea = C.periodOf(Date.now(), m.st), S = P.filter(p => p.season === sea.id);
    const W = P.filter(p => p.won).length;
    let best = 0, run = 0; P.forEach(p => { run = p.won ? run + 1 : 0; best = Math.max(best, run); });
    const wins = P.filter(p => p.won), avgRem = wins.length ? C.mean(wins.map(p => Number(p.m.margin) || 0)) : null;
    const last50 = wr(P.slice(-50)), prev50 = P.length >= 100 ? wr(P.slice(-100, -50)) : null;
    const tiles = [
      ['Lifetime win %', pct(wr(P)), W + '–' + (P.length - W)], sea.allTime ? ['Ranked win %', pct(wr(P.filter(p => p.q !== 'quick'))), P.filter(p => p.q !== 'quick').length + ' ranked / set games'] : ['Season win %', pct(wr(S)), S.length + ' games'],
      ['Last 10', pct(wr(P.slice(-10))), Math.min(10, P.length) + ' games'], ['Last 25', pct(wr(P.slice(-25))), Math.min(25, P.length) + ' games'],
      ['Last 50', pct(last50), Math.min(50, P.length) + ' games'], ['Last 100', pct(wr(P.slice(-100))), Math.min(100, P.length) + ' games'],
      ['Games played', num(P.length), P.filter(p => p.q === 'quick').length + ' Quick Play · ' + P.filter(p => p.q !== 'quick').length + ' ranked / set'], ['Wins / losses', W + ' / ' + (P.length - W), ''],
      ['Avg stock diff', (C.mean(P.map(p => p.diff)) >= 0 ? '+' : '') + C.mean(P.map(p => p.diff)).toFixed(2), 'per game'],
      ['Stocks left in wins', avgRem == null ? '—' : avgRem.toFixed(2), 'team average'], ['Avg damage dealt', '—', 'not tracked by the logger'],
      ['Longest win streak', String(best), 'doubles'],
      ['Trend', prev50 == null ? '—' : (last50 - prev50 >= 0 ? '+' : '−') + Math.abs(Math.round((last50 - prev50) * 100)) + ' pts', 'last 50 vs the 50 before']
    ];
    return `<div class="rk-grid">${tiles.map(t => `<div class="rk-stat"><span>${t[0]}</span><b>${t[1]}</b><em>${t[2]}</em></div>`).join('')}</div>`;
  }
  function combos(m, limit) {
    const c = {};
    m.G.forEach(p => { const k = [p.m.me, p.m.partner].join('|'); const x = c[k] || (c[k] = {me: p.m.me, pa: p.m.partner, w: 0, n: 0, last: 0}); x.n++; if (p.won) x.w++; x.last = p.ts; });
    const L = Object.values(c).sort((a, b) => b.n - a.n).slice(0, limit || 10);
    if (!L.length) return '<div class="rk-empty">No doubles games yet.</div>';
    return `<div class="rk-tblwrap" data-noswipe><table class="rk-table"><tr><th>COOPER + NATHAN</th><th>GAMES</th><th>W–L</th><th>WIN %</th><th class="rk-hide-sm">LAST</th></tr>${L.map(x => `<tr><td><span style="display:inline-flex;gap:6px;align-items:center">${portraitSm(x.me)}${portraitSm(x.pa)}<b>${esc(api.nameOf(x.me))} + ${esc(api.nameOf(x.pa))}</b></span></td><td>${x.n}</td><td>${x.w}–${x.n - x.w}</td><td><b>${pct(x.w / x.n)}</b></td><td class="rk-hide-sm">${dayShort(x.last)}</td></tr>`).join('')}</table></div>`;
  }
  function portraitSm(id) { const img = api.imgOf(id); return img ? `<img src="${esc(img)}" style="width:26px;height:26px;object-fit:cover;border-radius:6px">` : `<span style="width:26px;height:26px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;font-weight:900;font-size:11px;background:${esc(api.colorOf(id))}">${esc(String(api.nameOf(id) || '?').slice(0, 1))}</span>`; }
  function promoHistory(m) {
    const P = m.H.pts, ev = [];
    let prev = null, prevSeason = null;
    m.track.forEach((d, i) => {
      if (P[i].season !== prevSeason) { prevSeason = P[i].season; prev = null; }
      if (d == null) return;
      if (prev == null) ev.push({ts: P[i].ts, type: 'placed', to: m.divs[d], season: P[i].season});
      else if (d !== prev) ev.push({ts: P[i].ts, type: d > prev ? 'up' : 'down', from: m.divs[prev], to: m.divs[d]});
      prev = d;
    });
    if (!ev.length) return '<div class="rk-empty">Promotions and demotions show up here after placements.</div>';
    return `<div class="rk-list">${ev.slice(-14).reverse().map(e => `<div class="rk-li">${emblem(e.to, 34)}<div class="grow"><div class="t" style="color:${e.type === 'up' ? 'var(--rk-green)' : e.type === 'down' ? 'var(--rk-red)' : 'var(--rk-gold)'}">${e.type === 'up' ? '▲ PROMOTED' : e.type === 'down' ? '▼ DEMOTED' : '◆ PLACED'} · ${esc(e.to.label)}</div><div class="d">${e.from ? 'from ' + esc(e.from.label) + ' · ' : esc(e.season) + ' · '}${day(e.ts)}</div></div></div>`).join('')}</div>`;
  }
  function placementCard(m, n) {
    const L = placementList(m, n);
    if (!L.length) return '<div class="rk-empty">Your first 10 doubles results of the season are your placement matches.</div>';
    return `${placementPips(m, n)}<div class="rk-list" style="margin-top:10px">${L.map((x, i) => `<div class="rk-li"><b style="width:22px">${i + 1}</b><span class="rk-pill ${x.v ? 'ver' : ''}">${KIND[x.p.kind]}</span><div class="grow"><div class="t" style="color:${x.won ? 'var(--rk-green)' : 'var(--rk-red)'}">${x.won ? 'WIN' : 'LOSS'} · ${esc(resultLine(x.p))}</div><div class="d">${when(x.ts)}</div></div><b>${sign(x.p.delta)}</b></div>`).join('')}</div>`;
  }
  function verifiedCard(m) {
    if (!m.ver) return `<div class="rk-empty">No verified tournament results yet.<br>Set your start.gg players in <a href="#" data-act="view" data-v="settings" class="rk-link">Settings</a>, then link events you played from the <a href="#" data-act="view" data-v="calendar" class="rk-link">Calendar</a>.</div>`;
    const v = m.ver;
    return `<div class="rk-grid"><div class="rk-stat"><span>Verified rating</span><b>${num(v.r)}</b><em>± ${num(v.rd)} (Glicko-2)</em></div><div class="rk-stat"><span>Sets</span><b>${v.n}</b><em>${v.sets.filter(s => s.won).length}–${v.sets.filter(s => !s.won).length}</em></div>
<div class="rk-stat"><span>Events</span><b>${new Set(v.sets.map(s => s.ev.id)).size}</b><em>${v.places.length ? 'best: ' + Math.min(...v.places.map(p => p.place)) + suffix(Math.min(...v.places.map(p => p.place))) : ''}</em></div></div>
<div class="rk-list" style="margin-top:10px">${v.sets.slice(-8).reverse().map(s => `<div class="rk-li"><b style="color:${s.won ? 'var(--rk-green)' : 'var(--rk-red)'}">${s.won ? 'W' : 'L'} ${s.gs[0]}–${s.gs[1]}</b><div class="grow"><div class="t">vs ${esc(s.opp.name || s.opp.n1 + ' / ' + s.opp.n2)} <span class="rk-sm">(${num(s.opp.r)})</span></div><div class="d">${esc(s.ev.tName)} · ${day(s.ts * 1000)}</div></div></div>`).join('')}</div>`;
  }
  // One line describing a rated result.
  function resultLine(p) {
    if (p.kind === 'ranked') return (p.m ? api.nameOf(p.m.me) + ' + ' + api.nameOf(p.m.partner) + ' · ' : '') + (p.won ? 'won by ' : 'lost by ') + Math.abs(p.diff || 0) + ' stock' + (Math.abs(p.diff || 0) === 1 ? '' : 's');
    if (p.kind === 'set') return 'vs ' + (p.set.vs || 'opponent') + ' · ' + p.set.w + '–' + p.set.l + ' (Bo' + p.set.bo + ') · they were ' + Math.round(p.oppR);
    if (p.kind === 'verified') return 'vs a ' + Math.round(p.oppR) + ' team · ' + (p.v.ga != null ? p.v.ga + '–' + p.v.gb : '');
    return p.label;
  }
  function suffix(n) { const j = n % 10, k = n % 100; return j === 1 && k !== 11 ? 'st' : j === 2 && k !== 12 ? 'nd' : j === 3 && k !== 13 ? 'rd' : 'th'; }
  function card(title, sub, body, extra) { return `<section class="rk-card"${extra || ''}><div class="rk-h"><span class="rk-plate"><span>${title}</span></span>${sub ? `<span class="rk-sub">${sub}</span>` : ''}</div>${body}</section>`; }

  function viewOverview(m, n) {
    const r = R();
    return `${card('Ranking history', 'every doubles game · uncertainty shaded', `<div class="rk-flt"><span class="rk-seg" data-noswipe>${['season', 'all'].map(k => `<button data-act="chart" data-v="${k}" class="${(r.chart || 'all') === k ? 'on' : ''}">${k === 'season' ? 'THIS SEASON' : 'ALL TIME'}</button>`).join('')}</span></div>${chart(m, r.chart || 'all')}`)}
<div class="rk-two">${card('Placement matches', esc(n.sea.name), placementCard(m, n))}${card('Promotions & demotions', 'with a small buffer before a demotion', promoHistory(m))}</div>
${card('Rival ladder', 'Elo for the people you play, from your ranked games and sets against them', ladderCard(m))}
${card('Duo performance', 'every logged doubles game, Quick Play and photo-logged ones included', perfStats(m))}
<div class="rk-two">${card('Character combinations', 'most played', combos(m, 10))}${card('Verified tournament results', 'start.gg', verifiedCard(m))}</div>`;
  }

  let linkFor = null, linkQ = '';
  function ladderCard(m) {
    const L = Object.entries(m.H.rivals).map(([k, v]) => ({k, ...v})).sort((a, b) => b.r - a.r);
    const links = ST().rivalLinks || {};
    const recent = m.H.setLog.slice(-8).reverse(), tours = ST().tourSets || {};
    if (!L.length) return '<div class="rk-empty">Tag a rival under PLAYING AGAINST for ranked games, or play a SET from the Session tab. Every rated game or set against them moves your rating and theirs.</div>';
    const sugg = linkFor && U && linkQ.trim() ? U.teams.filter(t => (t.n1 + ' ' + t.n2 + ' ' + t.name).toLowerCase().includes(linkQ.trim().toLowerCase())).sort((a, b) => b.r - a.r).slice(0, 6) : [];
    const board = U ? boardRows({...m}) : [];
    return `<div class="rk-tblwrap" data-noswipe><table class="rk-table"><tr><th>RIVAL</th><th>RATING</th><th>GAMES · SETS</th><th>US vs THEM</th><th>ON LEADERBOARD</th><th>START.GG</th></tr>${L.map(x => {
      const t = links[x.k] && U ? U.byKey[links[x.k]] : null;
      return `<tr><td><b>${esc(x.name)}</b></td><td><b>${num(x.r)}</b><div class="rk-sm">${esc(C.divisionOf(x.r, m.divs).label)}</div></td><td>${x.g} · ${x.s}</td><td>${x.ourW}–${x.ourL}</td><td>${board.length ? '~' + (board.filter(y => y.t.r > x.r).length + 1) + ' of ' + board.length.toLocaleString() : '—'}</td><td>${t ? esc(t.n1 + ' & ' + t.n2) + ' <button class="rk-btn ghost" style="padding:4px 8px;font-size:10px" data-act="unlinkr" data-k="' + esc(x.k) + '"><span>UNLINK</span></button>' : `<button class="rk-btn ghost" style="padding:4px 8px;font-size:10px" data-act="linkr" data-k="${esc(x.k)}"><span>LINK</span></button>`}</td></tr>`;
    }).join('')}</table></div>
${linkFor ? `<div class="rk-card" style="background:#0f1226;margin-top:8px"><div class="rk-kicker" style="margin-bottom:6px">LINK ${esc(((m.H.rivals[linkFor] || {}).name || '').toUpperCase())} TO A START.GG DUO · THEIR TOURNAMENT RATING BECOMES THEIR STARTING RATING</div>
<div class="rk-flt"><input type="search" class="rk-in" placeholder="Search players or team" data-in="lq" value="${esc(linkQ)}" style="flex:1 1 220px"><button class="rk-btn ghost" data-act="linkr" data-k=""><span>CANCEL</span></button></div>
<div class="rk-list">${sugg.map(t => `<div class="rk-li" data-act="pickr" data-k="${esc(t.key)}" style="cursor:pointer">${emblem(C.divisionOf(t.r, m.divs), 26)}<div class="grow"><div class="t">${esc(t.n1)} & ${esc(t.n2)}</div><div class="d">${esc(t.name)} · ${num(t.r)}</div></div></div>`).join('') || (U ? '<div class="rk-sm">Type a gamer tag.</div>' : '<div class="rk-sm">Competitive data isn\u2019t loaded yet.</div>')}</div></div>` : ''}
${recent.length ? `<div class="rk-kicker" style="margin:10px 0 6px">RECENT SETS${m.H.tMode ? ' · MARK THE ONES PLAYED AT A TOURNAMENT' : ''}</div><div class="rk-list">${recent.map(p => `<div class="rk-li"><b style="color:${p.won ? 'var(--rk-green)' : 'var(--rk-red)'}">${p.won ? 'W' : 'L'} ${p.S.w}–${p.S.l}</b><div class="grow"><div class="t">vs ${esc(p.S.vs || 'opponent')} · Bo${p.S.bo}${tours[p.S.id] ? ' · 🏆 ' + esc(tours[p.S.id]) : ''}</div><div class="d">${when(p.ts)}</div></div><b>${p.unrated ? '<span class="rk-sm">rival record only</span>' : sign(p.delta)}</b>${m.H.tMode ? (tours[p.S.id] ? `<button class="rk-btn ghost" style="padding:4px 8px;font-size:10px" data-act="untour" data-k="${esc(p.S.id)}"><span>NOT A TOURNAMENT</span></button>` : `<button class="rk-btn gold" style="padding:4px 8px;font-size:10px" data-act="tour" data-k="${esc(p.S.id)}"><span>🏆 TOURNAMENT SET</span></button>`) : ''}</div>`).join('')}</div>` : ''}`;
  }

  // ---------- leaderboard ----------
  function filterSpec(m) {
    const t = Date.now(), sea = C.seasonOf(t, m.st.seasonMonths || 3);
    const since = boardF.win === 'season' ? sea.start : boardF.win === '30' ? t - 30 * 86400e3 : boardF.win === '90' ? t - 90 * 86400e3 : 0;
    return {since: since ? Math.floor(since / 1000) : 0, online: boardF.type, na: boardF.region === 'na'};
  }
  function boardRows(m) {
    if (!U) return [];
    const f = filterSpec(m), k = JSON.stringify(f);
    memo.rec = memo.rec || {};
    const rec = memo.rec[k] || (memo.rec[k] = C.teamRecords(U, f));
    const min = boardF.min == null ? m.st.minSets : boardF.min;
    const q = boardF.q.trim().toLowerCase();
    let rows = U.teams.filter(t => rec[t.i] && rec[t.i].n >= min).map(t => ({t, rec: rec[t.i]}));
    rows.sort((a, b) => b.t.r - a.t.r);
    // Position a week ago, from each team's weekly rating history.
    const wk = Math.floor(C.weekStart(Date.now()) / 1000);
    const prev = rows.map(x => { const h = x.t.hist.filter(e => e[0] < wk); return {x, r: h.length ? h[h.length - 1][1] : null}; }).filter(e => e.r != null).sort((a, b) => b.r - a.r);
    const pPos = new Map(); prev.forEach((e, i) => pPos.set(e.x.t.key, i + 1));
    rows.forEach((x, i) => { x.pos = i + 1; x.prev = pPos.get(x.t.key) || null; });
    if (q) rows = rows.filter(x => (x.t.name + ' ' + x.t.n1 + ' ' + x.t.n2).toLowerCase().includes(q));
    return rows;
  }
  function boardRow(x, m, cls) {
    const d = C.divisionOf(x.t.r, m.divs), mv = x.prev == null ? '<span class="rk-mv nw">NEW</span>' : x.prev > x.pos ? `<span class="rk-mv up">▲${x.prev - x.pos}</span>` : x.prev < x.pos ? `<span class="rk-mv dn">▼${x.pos - x.prev}</span>` : '<span class="rk-mv">—</span>';
    return `<tr class="rk-row ${cls || ''}" data-act="team" data-k="${esc(x.t.key)}"><td><span class="rk-pos">${x.pos}</span> ${mv}</td><td>${emblem(d, 30)}</td>
<td style="white-space:normal;min-width:150px"><b>${esc(x.t.n1)} & ${esc(x.t.n2)}</b>${x.rival ? ` <span class="rk-pill" style="padding:1px 7px;font-size:9.5px;background:rgba(228,32,45,.25);border-color:rgba(228,32,45,.6)">RIVAL · ${esc(x.rival.toUpperCase())}</span>` : ''}<div class="rk-sm">${esc(x.t.name || '')}</div></td>
<td><b>${num(x.t.r)}</b><div class="rk-sm">${esc(d.label)}</div></td><td>${x.rec.w}</td><td>${x.rec.l}</td><td>${pct(x.rec.pct)}</td><td>${x.rec.n}</td>
<td><span class="rk-form">${x.rec.form.map(w => `<i class="${w ? 'w' : ''}"></i>`).join('')}</span></td><td class="rk-hide-sm">${x.rec.eventCount}</td><td class="rk-hide-sm">${dayShort(x.rec.last * 1000)}</td></tr>`;
  }
  function usRow(m, n, rows) {
    if (!n.last) return '';
    if (m.ver && rows.some(x => x.t.key === m.ourKey)) return '';
    const r = n.last.r, pos = rows.filter(x => x.t.r > r).length + 1, d = C.divisionOf(r, m.divs);
    const P = m.Rr, w = P.filter(p => p.won).length;
    return `<tr class="rk-us"><td><span class="rk-pos">~${pos}</span></td><td>${emblem(d, 30)}</td><td style="white-space:normal"><b>COOPER & NATHAN</b><div><span class="rk-pill est" style="padding:2px 7px;font-size:9.5px">ESTIMATED · OUR RANKED RATING</span></div></td>
<td><b>${num(r)}</b><div class="rk-sm">${num(n.last.lo)}–${num(n.last.hi)}</div></td><td>${w}</td><td>${P.length - w}</td><td>${pct(w / P.length)}</td><td>${P.length} rated</td>
<td><span class="rk-form">${P.slice(-5).map(p => `<i class="${p.won ? 'w' : ''}"></i>`).join('')}</span></td><td class="rk-hide-sm">${m.ver ? new Set(m.ver.sets.map(s => s.ev.id)).size : 0}</td><td class="rk-hide-sm">${dayShort(P[P.length - 1].ts)}</td></tr>`;
  }
  // Two separate rankings: start.gg duos from real tournament sets, and our rivals rated from our games against them.
  function boardSwitch() {
    return `<div class="rk-seg rk-boardsw" data-noswipe style="margin-bottom:10px">${[['sgg', '🏆 START.GG RANKINGS'], ['rivals', '⚔ RIVAL RANKINGS']].map(([k, l]) => `<button data-act="board" data-v="${k}" class="${boardF.board === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  }
  // Rivals ranked by their record against us. The order uses a smoothed win rate, (their wins + 3) / (games + 6),
  // so one lucky game doesn't put a rival on top; we sit at the 50% line, so a rival above us has beaten us
  // more often than we've beaten them.
  function viewRivalBoard(m, n) {
    const links = ST().rivalLinks || {};
    const L = Object.entries(m.H.rivals).map(([k, v]) => ({k, ...v})).filter(x => x.ourW + x.ourL > 0);
    const q = boardF.q.trim().toLowerCase();
    const tw = L.reduce((a, x) => a + x.ourW, 0), tl = L.reduce((a, x) => a + x.ourL, 0);
    const rows = L.map(x => ({x, sc: (x.ourL + 3) / (x.ourW + x.ourL + 6), g: x.ourW + x.ourL, r: x.r}));
    if (L.length) rows.push({us: true, sc: .5, g: tw + tl, r: n.last ? n.last.r : null});
    rows.sort((a, b) => (b.sc - a.sc) || ((a.us ? 1 : 0) - (b.us ? 1 : 0)) || (b.g - a.g) || ((b.r || 0) - (a.r || 0)));
    rows.forEach((e, i) => { e.pos = i + 1; });
    const shown = rows.filter(e => !q || (e.us ? 'cooper nathan us' : e.x.name.toLowerCase()).includes(q));
    const rec = (w, l) => `<b style="color:var(--rk-green)">${w}</b>–<b style="color:var(--rk-red)">${l}</b>`;
    const body = shown.map(e => {
      if (e.us) {
        const d = e.r != null ? C.divisionOf(e.r, m.divs) : null;
        return `<tr class="rk-us"><td><span class="rk-pos">${e.pos}</span></td><td style="white-space:normal"><b>COOPER & NATHAN</b><div><span class="rk-pill est" style="padding:2px 7px;font-size:9.5px">US · RECORD vs ALL RIVALS</span></div></td>
<td>${rec(tw, tl)}</td><td><b>${pct(tw / (tw + tl))}</b></td><td>${e.g} result${e.g === 1 ? '' : 's'}</td><td class="rk-hide-sm">${d ? `<b>${num(e.r)}</b><div class="rk-sm">${esc(d.label)}</div>` : '—'}</td><td class="rk-hide-sm">—</td><td class="rk-hide-sm">—</td></tr>`;
      }
      const x = e.x, t = links[x.k] && U ? U.byKey[links[x.k]] : null, d = C.divisionOf(x.r, m.divs), ahead = e.sc > .5;
      return `<tr class="rk-rival"><td><span class="rk-pos">${e.pos}</span></td><td style="white-space:normal"><b>${esc(x.name)}</b>${ahead ? ' <span class="rk-pill" style="padding:1px 7px;font-size:9.5px;background:rgba(228,32,45,.25);border-color:rgba(228,32,45,.6)">HAS OUR NUMBER</span>' : ''}</td>
<td>${rec(x.ourL, x.ourW)}</td><td><b>${pct(x.ourL / e.g)}</b></td><td>${x.g} game${x.g === 1 ? '' : 's'} · ${x.s} set${x.s === 1 ? '' : 's'}</td><td class="rk-hide-sm"><b>${num(x.r)}</b><div class="rk-sm">${esc(d.label)}</div></td><td class="rk-hide-sm">${t ? esc(t.n1 + ' & ' + t.n2) : '—'}</td><td class="rk-hide-sm">${dayShort(x.last)}</td></tr>`;
    }).join('');
    const head = '<tr><th>POS</th><th>TEAM</th><th>W–L vs US</th><th>WIN % vs US</th><th>PLAYED</th><th class="rk-hide-sm">RATING</th><th class="rk-hide-sm">START.GG DUO</th><th class="rk-hide-sm">LAST</th></tr>';
    const filters = `<div class="rk-flt"><input type="search" placeholder="Search rivals" value="${esc(boardF.q)}" data-in="q" style="flex:1 1 180px"></div>`;
    return card('Rival rankings', `${L.length} rival${L.length === 1 ? '' : 's'} · ranked by their wins and losses against us`, `${boardSwitch()}${filters}
<div class="rk-sm" style="margin-bottom:6px">Each rival's W–L is from their side: ranked games and sets they won and lost against us (Quick Play games don't count). Ranked by win rate against us, smoothed so a rival with one lucky win doesn't jump to the top; ties go to whoever has played us more. Rivals above our row have beaten us more often than we've beaten them. RATING is their ladder rating from the same games.</div>
${L.length ? `<div class="rk-tblwrap" data-noswipe><table class="rk-table">${head}${body || '<tr><td colspan="8" class="rk-empty">No rivals match.</td></tr>'}</table></div>` : '<div class="rk-empty">No rivals yet. Tag a rival under PLAYING AGAINST for ranked games, or play a SET from the Session tab.</div>'}`);
  }
  function viewBoard(m, n) {
    if (boardF.board === 'rivals') return viewRivalBoard(m, n);
    if (!U || !U.teams.length) return card('Start.gg rankings', '', `${boardSwitch()}<div class="rk-empty">${net.state === 'setup' ? esc(net.msg) : 'No competitive data yet. Press REFRESH COMPETITIVE DATA once the data service is set up.'}</div>`);
    const rows = boardRows(m), shown = rows.slice(0, boardF.limit), pinned = R().pin !== false;
    const links = ST().rivalLinks || {}, linkedName = {};
    Object.entries(links).forEach(([k, key]) => { if (m.H.rivals[k]) linkedName[key] = m.H.rivals[k].name; });
    rows.forEach(x => { x.rival = linkedName[x.t.key] || null; });
    const us = usRow(m, n, rows);
    // Our estimated row, slotted in by rating.
    const extras = [];
    if (us && n.last) extras.push({r: n.last.r, html: us});
    let body = '', ei = 0;
    const flush = (above) => { while (ei < extras.length && (above == null || extras[ei].r > above)) { const e = extras[ei++]; body += e.html; } };
    shown.forEach((x) => {
      flush(x.t.r);
      body += boardRow(x, m, (x.t.key === m.ourKey ? 'rk-usv ' : '') + (firstPaint || memo.animBoard ? 'anim' : ''));
    });
    if (shown.length === rows.length) flush(null);
    const usPos = n.last ? rows.filter(x => x.t.r > n.last.r).length : -1;
    const filters = `<div class="rk-flt">
<input type="search" placeholder="Search players or team" value="${esc(boardF.q)}" data-in="q" style="flex:1 1 180px">
<span class="rk-seg" data-noswipe>${[['all', 'ALL-TIME']].concat(m.st.seasonMode === 'seasons' ? [['season', 'SEASON']] : []).concat([['30', '30 D'], ['90', '90 D']]).map(([k, l]) => `<button data-act="bf" data-f="win" data-v="${k}" class="${boardF.win === k ? 'on' : ''}">${l}</button>`).join('')}</span>
<span class="rk-seg" data-noswipe>${[['all', 'WORLD'], ['na', 'N. AMERICA']].map(([k, l]) => `<button data-act="bf" data-f="region" data-v="${k}" class="${boardF.region === k ? 'on' : ''}">${l}</button>`).join('')}</span>
<span class="rk-seg" data-noswipe>${[['all', 'ALL'], ['online', 'ONLINE'], ['offline', 'OFFLINE']].map(([k, l]) => `<button data-act="bf" data-f="type" data-v="${k}" class="${boardF.type === k ? 'on' : ''}">${l}</button>`).join('')}</span>
<label class="rk-sm">MIN SETS <input type="number" min="1" max="99" value="${boardF.min == null ? m.st.minSets : boardF.min}" data-in="min" style="width:62px"></label>
<button class="rk-btn ${pinned ? 'gold' : 'ghost'}" data-act="pin"><span>${pinned ? '📌 OUR TEAM PINNED' : '📌 PIN OUR TEAM'}</span></button></div>`;
    const head = '<tr><th>POS</th><th></th><th>DUO</th><th>RATING</th><th>W</th><th>L</th><th>WIN %</th><th>SETS</th><th>FORM</th><th class="rk-hide-sm">EVENTS</th><th class="rk-hide-sm">LAST</th></tr>';
    const sticky = pinned && us && (usPos >= shown.length || boardF.q) ? `<div style="position:sticky;bottom:${window.innerWidth <= 760 ? 96 : 8}px;z-index:4;margin-top:6px;background:#0d0f1c;border-radius:12px;box-shadow:0 -10px 24px -8px rgba(0,0,0,.7)"><table class="rk-table">${us}</table></div>` : '';
    memo.animBoard = false;
    return card('Start.gg rankings', `${rows.length.toLocaleString()} teams · rated from real tournament sets · tap a team for details`, `${boardSwitch()}${filters}
<div class="rk-sm" style="margin-bottom:6px">Ratings use every collected set back to Dec 2018. ALL-TIME shows each duo's full record; the 30/90-day, region and online/offline filters use the last year of sets. Gold dashed row = where your ranked rating would place you (an estimate, not a tournament result). A RIVAL tag marks a rival you've linked to a start.gg duo; all your rivals are ranked on RIVAL RANKINGS.</div>
<div class="rk-tblwrap" data-noswipe><table class="rk-table">${head}${body || '<tr><td colspan="11" class="rk-empty">No teams match these filters.</td></tr>'}</table></div>
${rows.length > shown.length ? `<div style="text-align:center;margin-top:8px"><button class="rk-btn ghost" data-act="more"><span>SHOW MORE (${(rows.length - shown.length).toLocaleString()} LEFT)</span></button></div>` : ''}${sticky}
${openTeam ? teamDrawer(m) : ''}`);
  }
  function teamDetail(t) {
    const sets = U.sets.filter(s => s.a === t.i || s.b === t.i).map(s => { const mine = s.a === t.i; return {ts: s.ts, won: (s.w === 0) === mine, opp: U.teams[mine ? s.b : s.a], ev: U.events[s.e], gs: mine ? [s.ga, s.gb] : [s.gb, s.ga]}; }).sort((a, b) => b.ts - a.ts);
    const places = U.places.filter(p => p.t === t.i).map(p => ({ev: U.events[p.e], place: p.place})).sort((a, b) => b.ev.ts - a.ev.ts);
    return {sets, places};
  }
  function teamDrawer(m) {
    const t = U.byKey[openTeam];
    if (!t) return '';
    const D = teamDetail(t), d = C.divisionOf(t.r, m.divs);
    return `<div class="rk-card rk-team-drawer" style="background:#0f1226"><div class="rk-rankbox">${emblem(d, 64)}<div style="flex:1;min-width:0"><div class="rk-big" style="font-size:22px">${esc(t.n1)} & ${esc(t.n2)}</div><div class="rk-sm">${esc(t.name || '')} · ${esc(d.label)} · rating ${num(t.r)} ± ${num(t.rd)} · peak ${t.peak == null ? '—' : num(t.peak)}</div></div>
<button class="rk-btn gold" data-act="cmp" data-k="${esc(t.key)}"><span>COMPARE WITH US</span></button><button class="rk-btn ghost" data-act="team" data-k=""><span>CLOSE</span></button></div>
<div class="rk-two" style="margin-top:10px"><div><div class="rk-kicker" style="margin-bottom:6px">TOURNAMENTS</div><div class="rk-list">${D.places.slice(0, 10).map(p => `<div class="rk-li"><b>${p.place}${suffix(p.place)}</b><div class="grow"><div class="t">${esc(p.ev.tName)}</div><div class="d">${esc(p.ev.name)} · ${p.ev.teams} teams · ${p.ev.online ? 'online' : 'offline'} · ${day(p.ev.ts * 1000)}</div></div><a class="rk-link" target="_blank" rel="noopener" href="https://www.start.gg/${esc(p.ev.slug)}">start.gg ↗</a></div>`).join('') || '<div class="rk-sm">No placements collected.</div>'}</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">RECENT SETS</div><div class="rk-list">${D.sets.slice(0, 10).map(s => `<div class="rk-li"><b style="color:${s.won ? 'var(--rk-green)' : 'var(--rk-red)'}">${s.won ? 'W' : 'L'} ${s.gs[0]}–${s.gs[1]}</b><div class="grow"><div class="t">vs ${esc(s.opp.n1)} & ${esc(s.opp.n2)} <span class="rk-sm">(${num(s.opp.r)})</span></div><div class="d">${esc(s.ev.tName)} · ${dayShort(s.ts * 1000)}</div></div></div>`).join('')}</div></div></div></div>`;
  }

  // ---------- compare ----------
  function ourCompareStats(m, n) {
    const P = m.G, w = P.filter(p => p.won).length, t = Date.now();
    const r30 = P.filter(p => p.ts >= t - 30 * 86400e3), blocks = [];
    for (let b = Math.max(0, P.length - 100); b + 10 <= P.length; b += 10) blocks.push(P.slice(b, b + 10).filter(p => p.won).length / 10);
    const snaps = Object.values(R().snaps || {}).sort((a, b) => a.wk - b.wk).slice(-5);
    const weekly = snaps.length >= 2 ? (snaps[snaps.length - 1].r - snaps[0].r) / (snaps.length - 1) : null;
    return {rating: n.last ? n.last.r : null, pct: P.length ? w / P.length : null, games: P.length, exp: m.ver ? new Set(m.ver.sets.map(s => s.ev.id)).size : 0,
      recent: r30.length ? r30.filter(p => p.won).length / r30.length : null, recentN: r30.length, cons: blocks.length >= 3 ? Math.round(100 * (1 - Math.min(1, C.stdev(blocks) / 0.5))) : null,
      peak: n.peak, weekly};
  }
  function theirStats(m, t) {
    const all = (memo.rec && memo.rec['{"since":0,"online":"all","na":false}']) || C.teamRecords(U, {since: 0, online: 'all', na: false});
    const r30 = C.teamRecords(U, {since: Math.floor((Date.now() - 30 * 86400e3) / 1000)})[t.i];
    const rec = all[t.i] || {w: 0, l: 0, n: 0, pct: null, eventCount: 0, consistency: null};
    const h = t.hist, weekly = h.length >= 2 ? (h[h.length - 1][1] - h[Math.max(0, h.length - 5)][1]) / Math.min(4, h.length - 1) : null;
    return {rating: t.r, pct: rec.pct, games: rec.n, exp: rec.eventCount, recent: r30 ? r30.pct : null, recentN: r30 ? r30.n : 0, cons: rec.consistency, peak: t.peak != null ? C.divisionOf(t.peak, m.divs) : null, weekly, peakR: t.peak};
  }
  function viewCompare(m, n) {
    if (!U || !U.teams.length) return card('Compare', '', '<div class="rk-empty">Competitive data is needed to compare. Refresh it first.</div>');
    const q = cmpQ.trim().toLowerCase();
    const sugg = q ? U.teams.filter(t => (t.n1 + ' ' + t.n2 + ' ' + t.name).toLowerCase().includes(q)).sort((a, b) => b.r - a.r).slice(0, 8) : [];
    const picker = `<div class="rk-flt"><input type="search" placeholder="Find a duo by player or team name" value="${esc(cmpQ)}" data-in="cq" style="flex:1 1 240px"></div>
${sugg.length ? `<div class="rk-list" style="margin-bottom:10px">${sugg.map(t => `<div class="rk-li" data-act="cmp" data-k="${esc(t.key)}" style="cursor:pointer">${emblem(C.divisionOf(t.r, m.divs), 28)}<div class="grow"><div class="t">${esc(t.n1)} & ${esc(t.n2)}</div><div class="d">${esc(t.name)} · ${num(t.r)}</div></div></div>`).join('')}</div>` : ''}`;
    const t = cmpKey && U.byKey[cmpKey];
    if (!t) return card('Compare our duo', 'pick any real duo from the leaderboard or search', picker + '<div class="rk-empty">Choose a team to compare side by side.</div>');
    const a = ourCompareStats(m, n), b = theirStats(m, t);
    const row = (label, va, vb, fmt, better, max) => {
      const fa = va == null ? '—' : fmt(va), fb = vb == null ? '—' : fmt(vb);
      const mx = max || Math.max(Math.abs(va || 0), Math.abs(vb || 0), 1e-9);
      const wa = va == null ? 0 : Math.max(0, Math.min(100, Math.abs(va) / mx * 100)), wb = vb == null ? 0 : Math.max(0, Math.min(100, Math.abs(vb) / mx * 100));
      const win = va == null || vb == null || better == null ? 0 : (better === 'hi' ? Math.sign(va - vb) : Math.sign(vb - va));
      return `<div class="l"><span class="${win > 0 ? 'win' : ''}">${fa}</span><div class="rk-cbar"><b style="width:${wa}%"></b></div></div><div class="mid">${label}</div><div class="r"><span class="${win < 0 ? 'win' : ''}">${fb}</span><div class="rk-cbar"><b style="width:${wb}%"></b></div></div>`;
    };
    const dA = n.last ? C.divisionOf(n.last.r, m.divs) : null, dB = C.divisionOf(t.r, m.divs);
    const body = `<div class="rk-cmp" style="margin-bottom:12px"><div class="l" style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">${emblem(dA, 70, {unknown: !dA})}<b>COOPER & NATHAN</b><span class="rk-pill est">ESTIMATED</span></div><div class="mid" style="font-size:22px;font-style:italic;color:#fff">VS</div>
<div class="r" style="display:flex;flex-direction:column;align-items:flex-start;gap:4px">${emblem(dB, 70)}<b>${esc(t.n1)} & ${esc(t.n2)}</b><span class="rk-pill ver">VERIFIED</span></div>
${row('RATING', a.rating, b.rating, num, 'hi')}
${row('WIN %', a.pct, b.pct, x => pct(x), null, 1)}
${row('GAMES / SETS', a.games, b.games, num, null)}
${row('EVENTS PLAYED', a.exp, b.exp, num, 'hi')}
${row('LAST 30 DAYS', a.recent, b.recent, x => pct(x), null, 1)}
${row('CONSISTENCY', a.cons, b.cons, x => x + '/100', 'hi', 100)}
${row('HIGHEST RANK', a.peak ? a.peak.index : null, b.peak ? b.peak.index : null, x => esc(m.divs[x].label), 'hi', m.divs.length - 1)}
${row('WEEKLY CHANGE', a.weekly, b.weekly, sign, 'hi')}</div>
<div class="rk-sm" style="margin-bottom:12px">Our win % is from all logged doubles games; theirs is from tournament sets. They are not the same thing, so win % and games are shown without a winner.</div>
<div class="rk-kicker" style="margin-bottom:6px">WHERE BOTH SIT AMONG ${num(m.bench ? m.bench.size : 0)} BENCHMARK TEAMS</div>${distChart(m, [[a.rating, '#ffd23c', 'Us (est.)'], [b.rating, '#4ea2ff', t.n1 + ' & ' + t.n2]])}
<div class="rk-kicker" style="margin:14px 0 6px">INSIGHTS</div><div class="rk-list">${insights(m, n, a, b, t).map(s => `<div class="rk-li"><span>💡</span><div class="grow">${s}</div></div>`).join('')}</div>
${t.hist.length >= 2 ? `<div class="rk-kicker" style="margin:14px 0 6px">THEIR WEEKLY RATING</div>${miniLine(t.hist.map(h => h[1]), '#4ea2ff')}` : ''}`;
    return card('Compare our duo', 'side by side with a real competitive team', picker + body);
  }
  function miniLine(vals, color) {
    const W = 1100, Hh = 130, lo = Math.min(...vals) - 10, hi = Math.max(...vals) + 10;
    const d = vals.map((v, i) => (i ? 'L' : 'M') + (10 + (W - 20) * i / Math.max(1, vals.length - 1)).toFixed(1) + ' ' + (8 + (Hh - 16) * (1 - (v - lo) / (hi - lo))).toFixed(1)).join(' ');
    return `<svg class="rk-chart" viewBox="0 0 ${W} ${Hh}"><path d="${d}" fill="none" stroke="${color}" stroke-width="2.4"/><text x="10" y="${Hh - 2}">${Math.round(vals[0])}</text><text x="${W - 10}" y="12" text-anchor="end">${Math.round(vals[vals.length - 1])}</text></svg>`;
  }
  function distChart(m, marks) {
    const S = sorted(m.bench);
    if (S.length < 10) return '<div class="rk-sm">Not enough benchmark teams for a distribution yet.</div>';
    const lo = Math.floor(Math.min(S[0], ...marks.map(x => x[0] || S[0])) / 50) * 50, hi = Math.ceil(Math.max(S[S.length - 1], ...marks.map(x => x[0] || 0)) / 50) * 50;
    const bins = 24, w = (hi - lo) / bins, cnt = Array(bins).fill(0);
    S.forEach(r => { cnt[Math.min(bins - 1, Math.floor((r - lo) / w))]++; });
    const mx = Math.max(...cnt), W = 1000, Hh = 180, x = (r) => 20 + (W - 40) * (r - lo) / (hi - lo);
    const bars = cnt.map((c, i) => { const d = C.divisionOf(lo + w * (i + .5), m.divs); const h = (Hh - 40) * c / mx; return `<rect x="${x(lo + w * i) + 1}" y="${Hh - 22 - h}" width="${(W - 40) / bins - 2}" height="${h}" fill="${d.tier.c2}" opacity=".85" rx="2" style="animation:rkFade .6s ${i * 0.02}s both"/>`; }).join('');
    const mk = marks.filter(x => x[0] != null).map(([r, c, l], i) => `<line x1="${x(r)}" x2="${x(r)}" y1="12" y2="${Hh - 22}" stroke="${c}" stroke-width="3"/><text x="${x(r)}" y="${10 + i * 0}" text-anchor="middle" style="fill:${c}">${esc(l)} · ${topLabel(C.percentileOf(S, r))}</text>`).join('');
    return `<svg class="rk-chart" viewBox="0 0 ${W} ${Hh}">${bars}${mk}<text x="20" y="${Hh - 6}">${lo}</text><text x="${W - 20}" y="${Hh - 6}" text-anchor="end">${hi}</text></svg>`;
  }
  function insights(m, n, a, b, t) {
    const out = [], S = sorted(m.bench);
    if (m.bench && m.bench.pcts.length >= 20 && a.pct != null) {
      const p = C.percentileOf(m.bench.pcts, a.pct);
      out.push(`Your overall doubles win % (${pct(a.pct)}) is higher than <b>${Math.min(99, Math.floor(p * 100))}%</b> of tracked competitive teams' set win %. Quickplay opponents are usually easier, so this isn't a like-for-like comparison.`);
    }
    if (a.rating != null && b.rating != null) {
      const pr = C.winProb(a.rating, n.last.sig, b.rating, t.rd);
      out.push(`On ratings alone, your estimated chance of winning a set against ${esc(t.n1)} & ${esc(t.n2)} is <b>${Math.round(pr * 100)}%</b>${n.last.vn < m.st.minVerified ? ' (low confidence: few tournament sets so far)' : ''}.`);
    }
    const P = m.G;
    if (P.length >= 100) {
      const w1 = P.slice(-50).filter(p => p.won).length / 50, w0 = P.slice(-100, -50).filter(p => p.won).length / 50, d = Math.round((w1 - w0) * 100);
      if (d) out.push(`Your recent win % has ${d > 0 ? 'increased' : 'dropped'} by <b>${Math.abs(d)} points</b> (last 50 games vs the 50 before).`);
    }
    const snaps = Object.values(R().snaps || {}).sort((x, y) => x.wk - y.wk);
    if (snaps.length >= 2 && n.last) {
      const old = snaps[Math.max(0, snaps.length - 5)];
      if (old.sig != null && n.last.sig < old.sig - 5) out.push('Your ranking confidence is improving: the uncertainty range has narrowed by <b>' + Math.round(old.sig - n.last.sig) + '</b> points since ' + dayShort(old.wk) + '.');
    }
    const need = Math.max(0, m.st.minVerified - (m.ver ? m.ver.n : 0));
    if (need) out.push(`You need <b>${need} more verified ${need === 1 ? 'set' : 'sets'}</b> to establish a reliable competitive rating.`);
    if (S.length >= 20 && b.rating != null) out.push(`${esc(t.n1)} & ${esc(t.n2)} are rated higher than <b>${Math.min(99, Math.floor(C.percentileOf(S, b.rating) * 100))}%</b> of benchmark teams.`);
    return out;
  }

  // ---------- seasons ----------
  function seasonSummary(m, s) {
    const A = m.H.pts.filter(p => p.season === s.id), P = A.filter(p => p.won != null);
    if (!A.length) return null;
    const idx = A.map(p => m.track[p.i]).filter(x => x != null);
    const first = idx.length ? m.divs[idx[0]] : null, cur = idx.length ? m.divs[idx[idx.length - 1]] : null, peak = idx.length ? m.divs[Math.max(...idx)] : null;
    const w = P.filter(p => p.won).length, startR = s.startR, endR = A[A.length - 1].r;
    const achs = Object.entries(R().ach || {}).filter(([, ts]) => ts >= s.start && ts < s.end).map(([id]) => (C.ACH.find(a => a[0] === id) || [])[1]).filter(Boolean);
    const snap = Object.values(R().snaps || {}).filter(x => x.wk >= s.start && x.wk < s.end).sort((a, b) => a.wk - b.wk).pop();
    return {P, first, cur, peak, w, l: P.length - w, gain: endR - startR, startR, endR, achs, finalPct: snap ? snap.pct : null, ended: Date.now() >= s.end};
  }
  function viewSeasons(m, n) {
    const list = m.H.seasons.slice().reverse();
    if (!list.length) return card('Seasons', '', '<div class="rk-empty">Seasons begin with your first doubles game.</div>');
    const one = (s, big) => {
      const x = seasonSummary(m, s);
      if (!x) return '';
      return `<div class="rk-card" style="background:#0f1226"><div class="rk-rankbox">${emblem(x.cur, big ? 90 : 60, {unknown: !x.cur, anim: big})}<div style="flex:1;min-width:0">
<div class="rk-kicker">${esc(s.name)} · ${dayShort(s.start)} – ${dayShort(s.end - 12 * 3600e3)} ${x.ended ? '· FINAL' : '· <span class="rk-cd" data-cd="' + s.end + '">' + countdown(s.end - Date.now()) + '</span> LEFT'}</div>
<div class="rk-big" style="font-size:${big ? 30 : 22}px">${x.cur ? esc(x.cur.label.toUpperCase()) : 'IN PLACEMENTS'}</div></div></div>
<div class="rk-grid" style="margin-top:10px"><div class="rk-stat"><span>Starting rank</span><b style="font-size:16px">${x.first ? esc(x.first.label) : '—'}</b><em>after placements · from ${num(x.startR)}</em></div>
<div class="rk-stat"><span>${x.ended ? 'Final rank' : 'Current rank'}</span><b style="font-size:16px">${x.cur ? esc(x.cur.label) : '—'}</b><em>${num(x.endR)}</em></div>
<div class="rk-stat"><span>Peak rank</span><b style="font-size:16px">${x.peak ? esc(x.peak.label) : '—'}</b><em></em></div>
<div class="rk-stat"><span>Record</span><b>${x.w}–${x.l}</b><em>${x.P.length ? pct(x.w / x.P.length) : '—'} · rated</em></div>
<div class="rk-stat"><span>Rating change</span><b style="color:${x.gain >= 0 ? 'var(--rk-green)' : 'var(--rk-red)'}">${sign(x.gain)}</b><em></em></div>
<div class="rk-stat"><span>${x.ended ? 'Final placement' : 'Percentile'}</span><b style="font-size:16px">${x.finalPct != null ? topLabel(x.finalPct) : '—'}</b><em>${x.finalPct != null ? 'estimated' : 'no snapshot'}</em></div></div>
${x.achs.length ? `<div class="rk-sm" style="margin-top:8px">Achievements: ${x.achs.map(esc).join(' · ')}</div>` : ''}
<div style="margin-top:8px"><div class="rk-kicker" style="margin-bottom:6px">WEEKLY REPORTS</div><div style="display:flex;gap:6px;flex-wrap:wrap">${weeksIn(m, s).map(w => `<button class="rk-btn ghost" data-act="recap" data-v="${w}" style="padding:6px 10px;font-size:10.5px"><span>${dayShort(w)}</span></button>`).join('')}</div></div></div>`;
    };
    return card('Ranked seasons', `${m.st.seasonMonths}-month seasons · soft reset: each season starts 40% of the way back toward the benchmark baseline`, `<div class="rk-list" style="gap:12px">${list.map((s, i) => one(s, i === 0)).join('')}</div>`);
  }
  function weeksIn(m, s) {
    const set = new Set();
    m.H.pts.forEach(p => { if (p.season === s.id) set.add(C.weekStart(p.ts)); });
    m.G.forEach(g => { if (g.ts >= s.start && g.ts < s.end) set.add(C.weekStart(g.ts)); });
    return Array.from(set).sort((a, b) => b - a);
  }

  // ---------- weekly recaps ----------
  function recapData(m, wk) {
    const P = m.H.pts, end = wk + 7 * 86400e3, W = m.G.filter(p => p.ts >= wk && p.ts < end), RW = P.filter(p => p.ts >= wk && p.ts < end);
    const before = P.filter(p => p.ts < wk), startR = before.length ? before[before.length - 1].r : (RW[0] ? m.H.anchor : null);
    const endR = RW.length ? RW[RW.length - 1].r : startR;
    const dIdx = (i) => i == null ? null : m.divs[i];
    const prevDiv = before.length ? dIdx(m.track[before[before.length - 1].i]) : null, curDiv = RW.length ? dIdx(m.track[RW[RW.length - 1].i]) : prevDiv;
    const w = W.filter(p => p.won).length;
    const c = {};
    W.forEach(p => { const k = p.m.me + '|' + p.m.partner; const x = c[k] || (c[k] = {me: p.m.me, pa: p.m.partner, w: 0, n: 0}); x.n++; if (p.won) x.w++; });
    const best = Object.values(c).filter(x => x.n >= 2).sort((a, b) => (b.w / b.n - a.w / a.n) || (b.n - a.n))[0] || Object.values(c).sort((a, b) => b.w - a.w)[0] || null;
    let run = 0, streak = 0; W.forEach(p => { run = p.won ? run + 1 : 0; streak = Math.max(streak, run); });
    const snaps = R().snaps || {}, sNow = snaps[C.weekKey(wk)], sPrev = snaps[C.weekKey(wk - 7 * 86400e3)];
    const pEnd = sNow ? sNow.pct : endR != null ? percentile(endR, m) : null, pStart = sPrev ? sPrev.pct : startR != null ? percentile(startR, m) : null;
    const cmp = m.bench && m.bench.pcts.length >= 20 && W.length ? C.percentileOf(m.bench.pcts, w / W.length) : null;
    const nd = endR != null ? C.divisionOf(endR, m.divs) : null;
    return {wk, end, W, RW, w, l: W.length - w, startR, endR, prevDiv, curDiv, best, streak, pEnd, pStart, cmp, nd, fromSnap: !!sNow};
  }
  function viewRecaps(m) {
    const P = m.G;
    if (!P.length) return card('Weekly recaps', '', '<div class="rk-empty">Recaps appear after your first week of doubles.</div>');
    const weeks = Array.from(new Set(P.map(p => C.weekStart(p.ts)))).sort((a, b) => b - a);
    return card('Weekly ranked recaps', 'a new one every Monday at 6:00 AM ET', `<div class="rk-list">${weeks.map(wk => { const d = recapData(m, wk); const cur = wk === C.weekStart(Date.now()); return `<div class="rk-li" data-act="recap" data-v="${wk}" style="cursor:pointer">${emblem(d.curDiv, 34, {unknown: !d.curDiv})}<div class="grow"><div class="t">Week of ${day(wk)}${cur ? ' · IN PROGRESS' : ''}</div><div class="d">${d.W.length} games · ${d.w}–${d.l} · ${d.RW.length ? sign(d.endR - d.startR) + ' rating' : 'no rated games'}</div></div><span class="rk-btn ghost" style="padding:6px 10px;font-size:10.5px"><span>VIEW ▸</span></span></div>`; }).join('')}</div>`);
  }
  function openRecap(wk) {
    const m = model(), d = recapData(m, wk);
    const comb = d.best ? `${portraitSm(d.best.me)}${portraitSm(d.best.pa)} <b>${esc(api.nameOf(d.best.me))} + ${esc(api.nameOf(d.best.pa))}</b> <span class="rk-sm">${d.best.w}–${d.best.n - d.best.w}</span>` : '—';
    const slides = [
      `<div class="rk-kicker">WEEKLY RANKED RECAP</div><div class="rk-big" style="font-size:28px;margin:6px 0">WEEK OF ${esc(day(wk).toUpperCase())}</div>
<div style="display:flex;justify-content:center;align-items:center;gap:14px;margin:14px 0">${emblem(d.prevDiv, 74, {unknown: !d.prevDiv})}<span style="font-size:26px;font-weight:900">→</span>${emblem(d.curDiv, 96, {unknown: !d.curDiv, anim: true})}</div>
<div class="rk-sm">${d.prevDiv ? esc(d.prevDiv.label) : 'Unranked'} → <b style="color:#fff">${d.curDiv ? esc(d.curDiv.label) : 'Unranked'}</b></div>`,
      `<div class="rk-grid"><div class="rk-stat"><span>Games</span><b class="rk-count" data-count="${d.W.length}">${d.W.length}</b></div><div class="rk-stat"><span>W–L</span><b>${d.w}–${d.l}</b></div>
<div class="rk-stat"><span>Win %</span><b>${pct(d.W.length ? d.w / d.W.length : null)}</b></div><div class="rk-stat"><span>Rating</span><b style="color:${d.endR - d.startR >= 0 ? 'var(--rk-green)' : 'var(--rk-red)'}">${sign(d.endR - d.startR)}</b><em>${num(d.startR)} → ${num(d.endR)}</em></div>
<div class="rk-stat"><span>Longest streak</span><b>${d.streak}</b><em>wins in a row</em></div><div class="rk-stat"><span>Percentile</span><b style="font-size:17px">${topLabel(d.pEnd)}</b><em>${d.pStart != null && d.pEnd != null ? (d.pEnd >= d.pStart ? '▲ ' : '▼ ') + Math.abs(Math.round((d.pEnd - d.pStart) * 1000) / 10) + ' pts' : ''}${d.fromSnap ? '' : ' · vs today’s benchmark'}</em></div></div>`,
      `<div class="rk-kicker" style="margin-bottom:8px">BEST CHARACTER COMBINATION</div><div style="display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap">${comb}</div>
<div class="rk-kicker" style="margin:16px 0 8px">VS TRACKED COMPETITIVE TEAMS</div><div class="rk-p">${d.cmp != null ? `This week's win % beat <b>${Math.round(d.cmp * 100)}%</b> of benchmark teams' tournament set win %. (Quickplay is easier than brackets.)` : 'Not enough benchmark data for a comparison yet.'}</div>
<div class="rk-kicker" style="margin:16px 0 8px">NEXT RANK</div>${d.nd && d.nd.next ? `${progress(d.nd, d.endR)}<div class="rk-sm" style="margin-top:6px">${num(d.nd.toNext)} points to ${esc(d.nd.next.label)}</div>` : '<div class="rk-sm">Top division.</div>'}`
    ];
    let i = 0;
    const draw = () => {
      showOverlay(`<div class="rk-ovc rk-recap"><button class="rk-x" data-act="close">×</button><div class="rk-slide" style="min-height:270px;display:flex;flex-direction:column;justify-content:center">${slides[i]}</div>
<div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px"><button class="rk-btn ghost" data-act="rprev" ${i === 0 ? 'disabled' : ''}><span>◂ BACK</span></button>
<span class="rk-pips">${slides.map((_, k) => `<span style="width:22px;height:5px;border-radius:3px;background:${k === i ? 'var(--rk-gold)' : 'rgba(255,255,255,.2)'}"></span>`).join('')}</span>
<button class="rk-btn gold" data-act="${i === slides.length - 1 ? 'close' : 'rnext'}"><span>${i === slides.length - 1 ? 'DONE' : 'NEXT ▸'}</span></button></div></div>`, {
        rnext: () => { i = Math.min(slides.length - 1, i + 1); SND.tick(); draw(); }, rprev: () => { i = Math.max(0, i - 1); draw(); }
      });
    };
    draw();
  }

  // ---------- calendar ----------
  function viewCalendar() {
    const up = (U && U.upcoming) || [], marks = R().marks || {}, t = Date.now() / 1000;
    let L = up.filter(u => u.start >= t - 86400 * 2);
    if (calF === 'na') L = L.filter(u => u.na); else if (calF === 'online') L = L.filter(u => u.online); else if (calF === 'offline') L = L.filter(u => !u.online); else if (calF === 'mine') L = up.filter(u => marks[u.id]);
    const markBtn = (u, k, label) => `<button class="rk-btn ${marks[u.id] === k ? 'gold' : 'ghost'}" style="padding:6px 9px;font-size:10px" data-act="mark" data-k="${u.id}" data-v="${k}"><span>${label}</span></button>`;
    const list = L.length ? `<div class="rk-list">${L.map(u => `<div class="rk-li"><div class="grow"><div class="t">${esc(u.name)}${u.prio ? ' <span class="rk-pill est" style="padding:1px 6px;font-size:9px">FEATURED</span>' : ''}</div>
<div class="d">${esc(u.event)} · ${when(u.start * 1000)} · ${u.online ? 'Online' : 'Offline'}${u.na ? ' · N. America' : ''} · ${u.fee == null ? 'Fee: see page' : u.fee ? 'Entry $' + u.fee : 'Free entry'} · ${u.teams} teams registered${u.regClose ? ' · registration closes ' + when(u.regClose * 1000) : ''}</div></div>
<div style="display:flex;gap:5px;flex-wrap:wrap">${markBtn(u, 'interested', 'INTERESTED')}${markBtn(u, 'registered', 'REGISTERED')}${markBtn(u, 'completed', 'COMPLETED')}${marks[u.id] === 'completed' ? `<button class="rk-btn" style="padding:6px 9px;font-size:10px" data-act="link" data-v="${esc(u.slug)}"><span>CONNECT RESULTS</span></button>` : ''}
<a class="rk-btn ghost" style="padding:6px 9px;font-size:10px;text-decoration:none" target="_blank" rel="noopener" href="${esc(/^https:\/\//.test(u.url || '') ? u.url : 'https://www.start.gg/' + (u.slug || ''))}"><span>REGISTER ↗</span></a></div></div>`).join('')}</div>` : `<div class="rk-empty">${up.length ? 'Nothing matches this filter.' : 'Upcoming tournaments load with the competitive data.'}</div>`;
    return card('Tournament calendar', 'upcoming Smash Ultimate doubles on start.gg', `<div class="rk-flt"><span class="rk-seg" data-noswipe>${[['all', 'ALL'], ['na', 'N. AMERICA'], ['online', 'ONLINE'], ['offline', 'OFFLINE'], ['mine', 'MARKED']].map(([k, l]) => `<button data-act="cal" data-v="${k}" class="${calF === k ? 'on' : ''}">${l}</button>`).join('')}</span></div>${list}`)
      + card('Connect a result', 'played a doubles event on start.gg? link it and your sets count as verified', `<div class="rk-flt"><input class="rk-in" placeholder="start.gg link, e.g. start.gg/tournament/…/event/…" data-in="link" style="flex:1 1 280px" value="${esc(R().linkDraft || '')}"><button class="rk-btn gold" data-act="link"><span>LINK EVENT</span></button></div>${linkMsg ? `<div class="rk-msg">${esc(linkMsg)}</div>` : ''}<div class="rk-sm">Your sets are matched by your start.gg player IDs (Settings), so a different team name still counts and a different partner never does.</div>`);
  }

  // ---------- achievements ----------
  function evalAchievements(m, n) {
    const A = m.H.pts, P = m.Rr, got = {}, divAt = (ti) => { for (let i = 0; i < A.length; i++) { const d = m.track[i]; if (d != null && m.divs[d].ti >= ti) return A[i].ts; } return null; };
    // First Rank: the first season with 10 results.
    const bySeason = {}; for (const p of P) { bySeason[p.season] = (bySeason[p.season] || 0) + 1; if (bySeason[p.season] === 10) { got.first = p.ts; break; } }
    const g = divAt(2), d = divAt(4), r = divAt(5);
    if (g) got.gold = g; if (d) got.diamond = d; if (r) got.road = r;
    let run = 0, wins = 0;
    for (const p of P) { run = p.won ? run + 1 : 0; if (p.won) wins++; if (run >= 10 && !got.ten) got.ten = p.ts; if (wins >= 50 && !got.w50) got.w50 = p.ts; if (wins >= 100 && !got.w100) got.w100 = p.ts; }
    if (m.ver && m.ver.sets.length) {
      const v = m.ver;
      got.debut = v.sets[0].ts * 1000;
      const champ = v.places.filter(p => p.place === 1).sort((a, b) => a.ev.ts - b.ev.ts)[0]; if (champ) got.champs = champ.ev.ts * 1000;
      const giant = v.sets.find(s => s.won && s.opp.r - v.r >= 150); if (giant) got.giant = giant.ts * 1000;
      const cb = v.sets.find(s => s.won && s.g1lost); if (cb) got.comeback = cb.ts * 1000;
      if (v.n >= m.st.minVerified && m.bench && m.bench.size >= 20) {
        const p = C.percentileOf(sorted(m.bench), v.r), t = Date.now();
        if (p >= 0.75) got.top25 = t; if (p >= 0.9) got.top10 = t; if (p >= 0.99) got.top1 = t;
      }
    }
    return got;
  }
  function checkAchievements(m, n) {
    const have = R().ach || null, got = evalAchievements(m, n), add = {};
    Object.keys(got).forEach(k => { if (!have || !have[k]) add[k] = got[k]; });
    if (!Object.keys(add).length) return;
    save({ach: {...(have || {}), ...add}});
    if (have) Object.keys(add).forEach((k, i) => setTimeout(() => { const a = C.ACH.find(x => x[0] === k); if (a) api.toast('🏆 RANKED · ' + a[1].toUpperCase()); }, 5200 + i * 2600));
  }
  function viewAchievements() {
    const have = R().ach || {};
    return card('Ranked achievements', `${Object.keys(have).length} of ${C.ACH.length} unlocked · percentile and tournament ones need verified results`, `<div class="rk-ach">${C.ACH.map(([id, name, desc]) => `<div class="rk-achc ${have[id] ? 'on' : ''}"><div class="ic"><span style="transform:skewX(10deg)">${have[id] ? '★' : '🔒'}</span></div><div style="min-width:0"><div style="font-weight:900;font-size:13px">${esc(name)}</div><div class="rk-sm">${esc(desc)}</div>${have[id] ? `<div class="rk-sm" style="color:var(--rk-gold)">Unlocked ${day(have[id])}</div>` : ''}</div></div>`).join('')}</div>`);
  }

  // ---------- methodology ----------
  function viewMethod(m) {
    const meta = (pub && pub.meta) || {}, st = m.st;
    return card('How the ranking works', 'methodology', `<div class="rk-method">
<p class="rk-p">This is a simulated ranked mode. It is <b>not an official Nintendo ranking</b>. It uses two separate ratings.</p>
<h3>1. Verified Competitive Rating (real tournaments)</h3>
<p class="rk-p">Every completed doubles set from collected start.gg events is rated with <b>Glicko-2</b>, one rating period per week. A new duo starts at <b>1,000 ± 350</b>. Each set counts once (sets, never single games). The expected result depends on both teams' ratings and their uncertainty, so beating a stronger team gains more than beating a weaker one, and losing to a weaker team costs more. Uncertainty shrinks as a team plays more sets and grows again while it's inactive. Duos are identified by their two start.gg <b>player IDs</b>, so a renamed team stays the same duo and a different partner is always a different duo. Disqualifications are ignored.</p>
<h3>2. Your ranked rating (Elo)</h3>
<p class="rk-p"><b>What counts toward your rank</b> (Settings): by default only real tournament results. That means your start.gg sets and placings (found from your start.gg players), and sets played in <b>TOURNAMENT</b> mode on the Session tab or marked as tournament sets on the Overview tab. You start unranked at 1000, like every start.gg team, and your first 10 rated results are placements. Ranked games and casual sets still count toward rival records, but they don't move anyone's rating. Switch the setting to ALL RANKED GAMES & SETS to rate everything the way described below.</p>
<p class="rk-p">The Session tab has four modes. <b>QUICK PLAY</b> games are tracked in every stat but never change your rank. <b>RANKED</b> games are rated like Elo: each one counts as a game against an average Quick Play team rated at the baseline (<b>${num(m.H.anchor)}</b>), so the more you win the less each win is worth. Points per game = K × margin × (result − expected), with K = ${m.H.K} (twice that for your 10 placement results each season) and the margin multiplier from World Football Elo's goal-difference rule: win or lose by 1 stock ×1, by 2 ×1.5, by 3 or more ×(11 + stocks)/8 (a six-stock is ×2.1). <b>SET</b> games are best-of sets against a named opponent: when the set ends it's rated against that opponent's own ladder rating (×1.5, ×1.25 for a sweep), and their rating moves the other way. Ranked games tagged to a rival (PLAYING AGAINST, or named when the app asks) are rated against that rival's rating the same way, with the stock-margin multiplier, and theirs moves the other way. A new rival starts at your rating, or at their start.gg duo's rating if you link them, and swings double for their first 10 results against you. So if a rival has beaten you a lot, their rating has climbed and beating them next time pays more. <b>TOURNAMENT</b> works like SET with a tournament name. Rivals get their own RIVAL RANKINGS board on the Leaderboard tab, separate from the start.gg rankings and ranked by their win–loss record against you; they're estimates from your games only, not tournament results. <b>Tournament sets</b> from start.gg are rated against the opposing duo's current Glicko-2 rating (×1.5, ×1.25 for a sweep), and each event adds a finish bonus of 10·log2(expected place ÷ actual place), capped at ±15, where the expected place comes from how many teams in the field are rated above you. Everything is replayed from your match log, so editing or deleting a game recalculates it.</p>
<p class="rk-p" style="opacity:.75">How the baseline is set: Quick Play opponents are anonymous, so every ranked game is rated against one baseline team: the benchmark median (<b>${m.bench && m.bench.median != null ? num(m.bench.median) : 'n/a'}</b>) minus a Quick Play offset of <b>${st.qpOffset}</b>, because the average Quick Play team is weaker than the average bracket team (1,000 until there's a benchmark). Winning 70% of ranked games settles you about 150 points above the baseline. The rank is all-time by default; if you switch to seasons in Settings, each season starts from the last season's rating moved 40% back toward the baseline.</p>
<p class="rk-p">With ${st.minVerified}+ tournament sets and a narrow range, your rank shows as one division; otherwise it shows as a range (e.g. Platinum II – Diamond I).</p>
<h3>Confidence</h3>
<p class="rk-p">The range is ± an uncertainty that starts large, shrinks with rated results (a set counts like 3 ranked games, a tournament set like 10), and grows when results swing between blocks of 10. Without ${st.minVerified} verified sets it never drops below ±90. <b>Low</b>: ±150 or more. <b>Medium</b>: under ±150. <b>High</b>: under ±90 with enough verified sets.</p>
<h3>Percentile</h3>
<p class="rk-p">Your percentile is the share of <b>${num(m.bench ? m.bench.size : 0)} benchmark teams</b> (teams with at least ${st.minSets} collected sets) rated below your estimated rating. The range uses the low and high ends of your rating range. Percentile achievements only use your verified rating.</p>
<h3>Divisions</h3>
<p class="rk-p">${st.thresholdMode === 'calibrated' ? 'Calibrated to the data: tier floors sit at fixed percentiles of the benchmark (Silver 20%, Gold 40%, Platinum 60%, Diamond 75%, Master 87%, Grandmaster 95%, Elite 98.5%).' : st.thresholdMode === 'custom' ? 'Custom thresholds set in Settings.' : 'Provisional thresholds: Bronze 0, Silver 800, Gold 1,000, Platinum 1,200, Diamond 1,400, Master 1,600, Grandmaster 1,800, Elite 2,000.'} Current floors: ${m.floors.map((f, i) => esc(C.TIERS[i].name) + ' ' + num(f)).join(' · ')}. You need 10 placement results before a rank shows (once all-time, or each season in seasons mode), and a demotion needs you to drop 15 points below the division floor.</p>
<h3>Data sources</h3>
<p class="rk-p">start.gg public tournament data: every Smash Ultimate tournament is scanned for doubles events (2-player teams) with at least ${meta.minTeams || 8} teams, plus every event of the featured series (${esc((meta.priority || ['Midnight Mashers', 'Fusion Academy', 'Doubles With Marquito']).join(', '))}) and anything you link. Results from the last ${meta.lookbackDays || 120} days on the first run, then each week's new events, are kept for 400 days. Collected so far: <b>${num(meta.tournaments || 0)} tournaments, ${num(meta.events || 0)} events, ${num(meta.sets || 0)} sets, ${num(meta.teams || 0)} duos</b>.</p>
<h3>Why ratings change after a weekly update</h3>
<p class="rk-p">Every Monday at 6:00 AM ET new events are collected and <b>all</b> ratings are recalculated from scratch in date order. New results for any team you've played (or for teams they played) move their rating, which moves the benchmark median, your baseline, the percentile and, in calibrated mode, the division thresholds. Your own games don't change; how they compare does.</p>
<h3>Quickplay vs tournaments</h3>
<p class="rk-p">Quickplay matches you with similar-strength teams by Global Smash Power, games are single stocks-to-zero with items and stages you don't pick, and opponents are often random pairs. Tournament sets are best-of-3 or 5 against registered duos who practise together. That's why Quickplay results are damped and the estimate stays a range until verified sets back it up.</p></div>`);
  }

  // ---------- settings ----------
  function viewSettings(m) {
    const st = m.st, r = (k, v, l) => `<button data-act="set" data-k="${k}" data-v="${v}" class="${String(st[k]) === String(v) ? 'on' : ''}">${l}</button>`;
    const players = [['p1', 'COOPER'], ['p2', 'NATHAN']].map(([k, who]) => `<div class="rk-li"><b style="width:76px">${who}</b><div class="grow"><input class="rk-in" style="width:100%" placeholder="start.gg profile link or player id" data-in="${k}draft" value="${esc((R().drafts || {})[k] || '')}">
<div class="rk-sm" style="margin-top:4px">${st[k] ? 'Linked: <b style="color:#fff">' + esc(st[k + 'Tag'] || '?') + '</b> (player ' + esc(st[k]) + ')' : 'Not linked'}${playerMsg[k] ? ' · ' + esc(playerMsg[k]) : ''}</div></div><button class="rk-btn gold" data-act="findp" data-k="${k}"><span>FIND</span></button>${st[k] ? `<button class="rk-btn ghost" data-act="clearp" data-k="${k}"><span>CLEAR</span></button>` : ''}</div>`).join('');
    const custom = (st.custom || C.PROVISIONAL).map((v, i) => `<label class="rk-sm" style="display:inline-flex;flex-direction:column;gap:3px">${esc(C.TIERS[i].name)}<input type="number" class="rk-in" style="width:90px" data-in="thr" data-i="${i}" value="${v}" ${i === 0 ? 'disabled' : ''}></label>`).join('');
    return card('Ranked settings', 'saved and synced with your other settings', `<div class="rk-list" style="gap:14px">
<div><div class="rk-kicker" style="margin-bottom:6px">WHAT COUNTS TOWARD YOUR RANK</div><span class="rk-seg" data-noswipe>${r('rankFrom', 'tournament', 'START.GG + TOURNAMENT SETS')}${r('rankFrom', 'all', 'ALL RANKED GAMES & SETS')}</span><div class="rk-sm" style="margin-top:4px">${st.rankFrom === 'all' ? 'Every ranked game and set moves your rank (the old way).' : 'Only your start.gg sets and placings, and sets you play in TOURNAMENT mode (or mark as tournament sets on the Overview), move your rank. You start unranked at 1000, like every start.gg team. Other ranked games and sets still count toward rival records.'}</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">YOUR START.GG PLAYERS</div><div class="rk-list">${players}</div><div class="rk-sm" style="margin-top:6px">Paste your start.gg profile links (start.gg/user/…). Your verified sets are found by these IDs.</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">RANK THRESHOLDS</div><span class="rk-seg" data-noswipe>${r('thresholdMode', 'provisional', 'PROVISIONAL')}${r('thresholdMode', 'calibrated', 'CALIBRATED TO DATA')}${r('thresholdMode', 'custom', 'CUSTOM')}</span>
${st.thresholdMode === 'custom' ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${custom}</div><div class="rk-sm" style="margin-top:4px">Floors must go up from tier to tier. Each tier splits into three equal divisions (Grandmaster and Elite don't).</div>` : ''}
<div class="rk-sm" style="margin-top:6px">Current floors: ${m.floors.map((f, i) => esc(C.TIERS[i].name) + ' ' + num(f)).join(' · ')}</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">RATING SWING PER GAME</div><span class="rk-seg" data-noswipe>${r('swing', 'low', 'LOW (K 16)')}${r('swing', 'normal', 'NORMAL (K 24)')}${r('swing', 'high', 'HIGH (K 32)')}</span><div class="rk-sm" style="margin-top:4px">Placements swing twice as much; sets and tournament sets 1.5×. A bigger stock margin multiplies it further.</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">GAMES LOGGED BEFORE THE RANKED / QUICK PLAY SWITCH</div><span class="rk-seg" data-noswipe>${r('legacyRanked', true, 'COUNT AS RANKED')}${r('legacyRanked', false, 'COUNT AS QUICK PLAY')}</span></div>
<div><div class="rk-kicker" style="margin-bottom:6px">DEFAULT SET LENGTH</div><span class="rk-seg" data-noswipe>${[3, 5, 7].map(x => r('setBo', x, 'BEST OF ' + x)).join('')}</span></div>
<div><div class="rk-kicker" style="margin-bottom:6px">RANKING</div><span class="rk-seg" data-noswipe>${r('seasonMode', 'alltime', 'ALL-TIME (NO RESETS)')}${r('seasonMode', 'seasons', 'SEASONS FROM DEC 1')}</span>
${st.seasonMode === 'seasons' ? `<div style="margin-top:8px"><span class="rk-seg" data-noswipe>${[1, 2, 3, 4, 6].map(x => r('seasonMonths', x, x + ' MO')).join('')}</span></div><div class="rk-sm" style="margin-top:4px">Seasons start December 1; each one starts from your last rating moved 40% back toward the baseline, with 10 new placements.</div>` : '<div class="rk-sm" style="margin-top:4px">One continuous rank from your first ranked game. Placements happen once.</div>'}</div>
<div><div class="rk-kicker" style="margin-bottom:6px">MINIMUM VERIFIED SETS FOR A RELIABLE RATING</div><span class="rk-seg" data-noswipe>${[5, 10, 15, 25].map(x => r('minVerified', x, String(x))).join('')}</span></div>
<div><div class="rk-kicker" style="margin-bottom:6px">MINIMUM SETS FOR A BENCHMARK TEAM</div><span class="rk-seg" data-noswipe>${[3, 5, 8, 12].map(x => r('minSets', x, String(x))).join('')}</span></div>
<div><div class="rk-kicker" style="margin-bottom:6px">DATA REFRESH</div><span class="rk-seg" data-noswipe>${r('refresh', 'weekly', 'WEEKLY · MON 6 AM ET')}${r('refresh', 'daily', 'DAILY')}${r('refresh', 'manual', 'MANUAL ONLY')}</span><div class="rk-sm" style="margin-top:4px">The server updates every Monday at 6:00 AM ET. Daily also checks for new results when you open the app (at most once a day).</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">QUICKPLAY OFFSET</div><span class="rk-seg" data-noswipe>${[0, 50, 100, 150, 200].map(x => r('qpOffset', x, String(x))).join('')}</span><div class="rk-sm" style="margin-top:4px">How far below the benchmark median the average Quickplay team sits.</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">AFTER EACH DOUBLES GAME</div><span class="rk-seg" data-noswipe>${r('afterGame', true, 'SHOW RANK UPDATE')}${r('afterGame', false, 'OFF')}</span>
<span class="rk-seg" style="margin-left:6px">${r('sounds', true, 'RANK SOUNDS ON')}${r('sounds', false, 'OFF')}</span></div>
<div><button class="rk-btn ghost" data-act="replay"><span>REPLAY PLACEMENT REVEAL</span></button></div></div>`);
  }

  // ---------- overlays ----------
  let ovActs = {};
  function showOverlay(html, acts) {
    closeOverlay(true);
    ovActs = acts || {};
    overlay = document.createElement('div');
    overlay.className = 'rk-ov'; overlay.setAttribute('data-noswipe', '');
    overlay.innerHTML = html;
    overlay.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (e.target === overlay) return closeOverlay();
      if (!b) return;
      const a = b.dataset.act;
      if (a === 'close') return closeOverlay();
      if (ovActs[a]) ovActs[a](b);
    });
    document.body.appendChild(overlay);
  }
  function closeOverlay(silent) { if (overlay) { overlay.remove(); overlay = null; } if (!silent && ovActs.onClose) ovActs.onClose(); ovActs = {}; }
  function burst() { return `<div class="rk-burst">${Array.from({length: 18}, (_, i) => `<i style="--a:${i * 20}deg;animation-delay:${(i % 3) * 0.05}s;background:${['#ffd23c', '#fff', '#4ea2ff', '#ff3b55'][i % 4]}"></i>`).join('')}</div>`; }

  function reveal() {
    const m = model(), n = now(m);
    if (!n.last || n.placing) return;
    const d = n.div;
    let k = 0;
    showOverlay(`<div class="rk-ovc"><div class="rk-kicker">PLACEMENTS COMPLETE · ${esc(n.sea.name.toUpperCase())}</div><div id="rk-rv" style="margin:18px auto;width:150px;height:150px">${emblem(m.divs[0], 150, {unknown: true})}</div><div id="rk-rvt" class="rk-big" style="min-height:36px">…</div><div id="rk-rvb"></div></div>`, {onClose: () => save({revealed: {...(R().revealed || {}), [n.sea.id]: Date.now()}})});
    const box = overlay.querySelector('#rk-rv'), txt = overlay.querySelector('#rk-rvt'), more = overlay.querySelector('#rk-rvb');
    const order = m.divs.map((x, i) => i).filter(i => i <= d.index);
    const steps = Math.min(16, order.length * 2);
    const spin = setInterval(() => {
      if (!overlay) return clearInterval(spin);
      const pick = m.divs[order[Math.floor(Math.random() * order.length)]];
      box.innerHTML = emblem(pick, 150); txt.textContent = pick.label.toUpperCase(); SND.tick();
      if (++k >= steps) {
        clearInterval(spin);
        box.innerHTML = `<div class="rk-reveal">${emblem(d, 150, {anim: true})}</div>`;
        txt.innerHTML = `<span class="rk-tier" style="--glow:${d.tier.glow}">${esc(d.label.toUpperCase())}</span>`;
        SND.reveal();
        more.innerHTML = `${burst()}<div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin:10px 0"><span class="rk-pill ${n.exact ? 'ver' : 'est'}">${n.exact ? 'VERIFIED' : 'ESTIMATED'}</span><span class="rk-pill">CONFIDENCE ${confBars(n.conf)} ${esc(n.conf.level.toUpperCase())}</span><span class="rk-pill">${topLabel(n.pct)}</span></div>
<div class="rk-p" style="text-align:left">Range: <b>${esc(n.range)}</b> (${num(n.last.lo)}–${num(n.last.hi)}). ${placementExplain(m, n)}</div><button class="rk-btn gold" data-act="close"><span>LET'S GO</span></button>`;
      }
    }, 140);
  }
  function placementExplain(m, n) {
    const L = placementList(m, n), w = L.filter(x => x.won).length, v = L.filter(x => x.v).length, st = L.filter(x => x.s).length;
    return `You went <b>${w}–${L.length - w}</b> in placements${st || v ? ` (${[st ? st + ' set' + (st === 1 ? '' : 's') : '', v ? v + ' tournament set' + (v === 1 ? '' : 's') : ''].filter(Boolean).join(', ')})` : ''}. Placement results swing twice as hard as normal ones. Ranked games are rated like Elo against an average Quick Play team (${num(m.H.anchor)}), with bigger stock wins worth more; sets are rated against your opponent's own rating, and tournament sets against the real team's rating. That puts you at <b>${num(n.last.r)}</b>. ${n.pct != null ? `That's an estimated <b>${topLabel(n.pct)}</b> among ${num(m.bench.size)} tracked competitive teams.` : ''} See HOW IT WORKS for the details.`;
  }

  // Small card after a doubles game: placement pips, or the rating change with promotion / demotion.
  function afterGame(match) {
    const m = model(), n = now(m), P = m.H.pts, i = P.findIndex(p => p.id === match.id && p.kind !== 'bonus');
    if (i < 0) {
      if (match.mode !== 'doubles') return;
      const S = match.rq === 'set' && m.H.openSets.find(x => x.id === match.set);
      if (S) { const need = Math.floor(S.bo / 2) + 1; SND.pip(match.result === 'W'); return toastCard(`<div style="flex:1"><div class="rk-kicker">SET vs ${esc(String(S.vs || 'OPPONENT').toUpperCase())} · BEST OF ${S.bo}</div><div class="rk-big" style="font-size:28px">${S.w}–${S.l}</div><div class="rk-sm">First to ${need} · rated when the set ends</div></div>`); }
      if (m.H.tMode && match.rq === 'set') {
        const L = m.H.setLog.find(x => x.unrated && x.S.games.some(g => g.id === match.id));
        if (L) { (L.won ? SND.up : SND.down)(); return toastCard(`<div style="flex:1"><div class="rk-kicker">${L.won ? 'SET WON' : 'SET LOST'} ${L.S.w}–${L.S.l} vs ${esc(String(L.S.vs || 'OPPONENT').toUpperCase())}</div><div class="rk-big" style="font-size:20px">Rank unchanged</div><div class="rk-sm">Counted in your rival record. Only start.gg results and TOURNAMENT sets change your rank.</div></div>`); }
      }
      if (m.H.tMode && C.queueOf(match, m.st) === 'ranked') return toastCard(`<div style="flex:1"><div class="rk-kicker">${match.result === 'W' ? 'WIN' : 'LOSS'}${match.vs ? ' vs ' + esc(String(match.vs).toUpperCase()) : ''}</div><div class="rk-big" style="font-size:20px">Rank unchanged</div><div class="rk-sm">${match.vs ? 'Counted in your rival record. ' : ''}Only start.gg results and TOURNAMENT sets change your rank.</div></div>`);
      if (C.queueOf(match, m.st) === 'quick') return toastCard(`<div style="flex:1"><div class="rk-kicker">QUICK PLAY</div><div class="rk-big" style="font-size:20px">Rank unchanged</div><div class="rk-sm">Switch to RANKED on the Session tab to play for points.</div></div>`);
      return;
    }
    const p = P[i], delta = p.delta;
    const dNew = m.track[i], dOld = i > 0 && P[i - 1].season === p.season ? m.track[i - 1] : null;
    const L = placementList(m, n), isPlacement = p.season === n.sea.id && L.some(x => x.p && x.p.id === p.id);
    if (isPlacement && L.length < 10) {
      SND.pip(p.won);
      return toastCard(`<div style="flex:1"><div class="rk-kicker">PLACEMENT ${L.length} / 10</div><div style="margin-top:6px">${placementPips(m, n, true, true)}</div><div class="rk-sm" style="margin-top:4px">${10 - L.length} to go · rank reveal after match 10</div></div>`);
    }
    if (isPlacement && L.length === 10 && !(R().revealed || {})[n.sea.id]) return setTimeout(reveal, 200);
    if (dNew != null && dOld != null && dNew !== dOld) return promo(m.divs[dOld], m.divs[dNew], dNew > dOld);
    const d = dNew != null ? m.divs[dNew] : C.divisionOf(p.r, m.divs);
    const head = p.kind === 'set' ? (p.won ? 'SET WON ' : 'SET LOST ') + p.set.w + '–' + p.set.l + ' vs ' + String(p.set.vs || 'opponent').toUpperCase() : (p.won ? 'WIN' : 'LOSS') + (p.diff ? ' BY ' + Math.abs(p.diff) : '');
    if (p.kind === 'set') (p.won ? SND.up : SND.down)();
    toastCard(`${emblem(d, 54)}<div style="flex:1;min-width:0"><div class="rk-kicker">${esc(d.label.toUpperCase())} · ${esc(head)}</div>
<div style="display:flex;align-items:baseline;gap:8px"><span class="rk-big rk-count" style="color:${delta == null ? '#fff' : delta >= 0 ? 'var(--rk-green)' : 'var(--rk-red)'}">${delta == null ? num(p.r) : sign(delta)}</span><span class="rk-sm">rating ${num(p.r)}</span></div>
<div style="margin-top:6px">${progress(d, Math.max(d.min, Math.min(p.r, d.max == null ? p.r : d.max - 0.01)))}</div></div>`);
  }
  let toastEl = null, toastT = null;
  function toastCard(html) {
    if (toastEl) toastEl.remove();
    toastEl = document.createElement('div'); toastEl.className = 'rk-toast'; toastEl.innerHTML = html;
    toastEl.addEventListener('click', () => { toastEl.remove(); toastEl = null; if (api) api.go('ranked'); });
    document.body.appendChild(toastEl);
    clearTimeout(toastT); toastT = setTimeout(() => { if (toastEl) { toastEl.remove(); toastEl = null; } }, 5200);
  }
  function promo(from, to, up) {
    (up ? SND.up : SND.down)();
    showOverlay(`<div class="rk-ovc">${up ? burst() : ''}<div class="rk-kicker" style="color:${up ? 'var(--rk-green)' : 'var(--rk-red)'}">${up ? '▲ PROMOTED' : '▼ DEMOTED'}</div>
<div style="display:flex;justify-content:center;align-items:center;gap:14px;margin:18px 0"><div style="opacity:.55;filter:grayscale(${up ? .3 : 0})">${emblem(from, 70)}</div><span style="font-size:28px;font-weight:900">→</span><div class="${up ? 'rk-reveal' : 'rk-demote'}">${emblem(to, 130, {anim: up})}</div></div>
<div class="rk-tier" style="--glow:${to.tier.glow}">${esc(to.label.toUpperCase())}</div><div class="rk-sm" style="margin:8px 0 14px">${up ? 'Welcome to ' + esc(to.label) + '. Keep it going!' : 'Win a few back and you’ll be climbing again.'}</div>
<button class="rk-btn gold" data-act="close"><span>${up ? 'NICE' : 'RUN IT BACK'}</span></button></div>`);
    setTimeout(() => { if (overlay && /PROMOTED|DEMOTED/.test(overlay.textContent)) closeOverlay(); }, 7000);
  }

  // Weekly snapshot (rating, range and percentile at the end of each week) so recaps keep the numbers they had.
  function saveSnapshots(m) {
    const P = m.H.pts;
    if (!P.length) return;
    const snaps = R().snaps || {}, add = {}, thisWk = C.weekStart(Date.now());
    const last = {};
    P.forEach(p => { const wk = C.weekStart(p.ts); last[wk] = p; });
    Object.keys(last).map(Number).forEach(wk => {
      const k = C.weekKey(wk);
      if (snaps[k] && wk < thisWk) return;
      const p = last[wk];
      const val = {wk, r: Math.round(p.r), sig: Math.round(p.sig), pct: percentile(p.r, m), bench: m.bench ? m.bench.size : 0, div: m.track[p.i] != null ? m.divs[m.track[p.i]].label : null, at: Date.now()};
      if (!snaps[k] || snaps[k].r !== val.r || snaps[k].pct !== val.pct) add[k] = val;
    });
    if (Object.keys(add).length) save({snaps: {...snaps, ...add}});
  }

  // Monday recap: the first time the app opens after Monday 6:00 AM ET, show last week's recap once.
  function mondayRecap(m) {
    const slot = C.lastUpdateSlot(Date.now()), seen = R().recapSeen || 0;
    if (seen >= slot) return;
    const lastWk = C.weekStart(slot) - 7 * 86400e3;
    const had = m.G.some(p => p.ts >= lastWk && p.ts < lastWk + 7 * 86400e3);
    save({recapSeen: slot});
    if (had && seen) setTimeout(() => { if (!overlay) openRecap(lastWk); }, 2500);
  }

  // ---------- painting ----------
  function paint() {
    if (!root || !root.isConnected) return;
    const m = model(), n = now(m), r = R();
    const body = view === 'board' ? viewBoard(m, n) : view === 'compare' ? viewCompare(m, n) : view === 'seasons' ? viewSeasons(m, n) : view === 'recaps' ? viewRecaps(m)
      : view === 'calendar' ? viewCalendar() : view === 'achievements' ? viewAchievements() : view === 'method' ? viewMethod(m) : view === 'settings' ? viewSettings(m) : viewOverview(m, n);
    const focus = document.activeElement && root.contains(document.activeElement) && document.activeElement.dataset.in ? {k: document.activeElement.dataset.in, i: document.activeElement.dataset.i, s: document.activeElement.selectionStart} : null;
    root.innerHTML = `<div class="rk ${firstPaint ? '' : 'rk-noanim'}">${hero(m, n)}${statusStrip(m)}
<nav class="rk-tabs" data-noswipe>${VIEWS.filter(([k]) => k !== 'seasons' || m.st.seasonMode === 'seasons').map(([k, l]) => `<button data-act="view" data-v="${k}" class="${view === k ? 'on' : ''}"><span>${l}</span></button>`).join('')}</nav>${body}
<div class="rk-sm" style="text-align:center">Smash Tracker Ranked is a fan-made simulation. Ratings and ranks are estimates, not official Nintendo rankings. Tournament data: start.gg public API.</div></div>`;
    firstPaint = false;
    if (focus) { const el = root.querySelector(`[data-in="${focus.k}"]${focus.i != null ? `[data-i="${focus.i}"]` : ''}`); if (el) { el.focus(); try { el.setSelectionRange(focus.s, focus.s); } catch (e) {} } }
    if (!n.placing && n.last && !(r.revealed || {})[n.sea.id] && !overlay) setTimeout(reveal, 400);
  }
  function animateNext() { const el = root && root.querySelector('.rk'); if (el) el.classList.remove('rk-noanim'); }

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || !root.contains(b)) return;
    const a = b.dataset.act, v = b.dataset.v, k = b.dataset.k;
    if (b.tagName === 'A' && b.getAttribute('href') === '#') e.preventDefault();
    if (a === 'view') { view = v; firstPaint = true; paint(); try { const nav = root.querySelector('.rk-tabs'); if (nav) nav.scrollIntoView({block: 'start', behavior: 'smooth'}); } catch (er) {} return; }
    if (a === 'refresh') return refreshNow(true);
    if (a === 'chart') { save({chart: v}); firstPaint = true; return; }
    if (a === 'board') { boardF.board = v === 'rivals' ? 'rivals' : 'sgg'; boardF.q = ''; boardF.limit = 50; try { localStorage.setItem('stocklog.rankedBoard', boardF.board); } catch (e) {} memo.animBoard = true; firstPaint = true; return paint(); }
    if (a === 'bf') { boardF[b.dataset.f] = v; boardF.limit = 50; memo.animBoard = true; firstPaint = true; return paint(); }
    if (a === 'more') { boardF.limit += 50; return paint(); }
    if (a === 'pin') { save({pin: R().pin === false}); return; }
    if (a === 'team') { openTeam = k || null; paint(); if (k) setTimeout(() => { const d = root.querySelector('.rk-team-drawer'); if (d) d.scrollIntoView({block: 'nearest', behavior: 'smooth'}); }, 30); return; }
    if (a === 'cmp') { cmpKey = k; cmpQ = ''; view = 'compare'; firstPaint = true; return paint(); }
    if (a === 'recap') return openRecap(Number(v));
    if (a === 'cal') { calF = v; return paint(); }
    if (a === 'mark') { const mk = {...(R().marks || {})}; if (mk[k] === v) delete mk[k]; else mk[k] = v; save({marks: mk}); return; }
    if (a === 'link') return linkEvent(v || R().linkDraft || '');
    if (a === 'set') { const cur = ST()[k]; let val = v; if (typeof cur === 'number') val = Number(v); if (typeof cur === 'boolean') val = v === 'true'; if (k === 'thresholdMode' && v === 'custom' && !R().settings?.custom) setSettings({custom: model().floors.slice()}); setSettings({[k]: val}); return; }
    if (a === 'findp') return findPlayer(k);
    if (a === 'clearp') { setSettings({[k]: '', [k + 'Tag']: ''}); return; }
    if (a === 'linkr') { linkFor = k || null; linkQ = ''; return paint(); }
    if (a === 'pickr') { setSettings({rivalLinks: {...(ST().rivalLinks || {}), [linkFor]: k}}); linkFor = null; return; }
    if (a === 'tour') {
      const prev = Object.values(ST().tourSets || {}).pop() || '';
      const name = String(prompt('Which tournament was this set played at?', prev) || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (name) setSettings({tourSets: {...(ST().tourSets || {}), [k]: name}});
      return;
    }
    if (a === 'untour') { const t = {...(ST().tourSets || {})}; delete t[k]; setSettings({tourSets: t}); return; }
    if (a === 'unlinkr') { const l = {...(ST().rivalLinks || {})}; delete l[k]; setSettings({rivalLinks: l}); return; }
    if (a === 'replay') { const rv = {...(R().revealed || {})}; delete rv[now(model()).sea.id]; save({revealed: rv}); return; }
  }
  function onInput(e) {
    const el = e.target, k = el.dataset && el.dataset.in;
    if (!k) return;
    if (k === 'q') { boardF.q = el.value; boardF.limit = 50; clearTimeout(onInput.t); onInput.t = setTimeout(paint, 180); }
    else if (k === 'cq') { cmpQ = el.value; clearTimeout(onInput.t); onInput.t = setTimeout(paint, 180); }
    else if (k === 'lq') { linkQ = el.value; clearTimeout(onInput.t); onInput.t = setTimeout(paint, 180); }
  }
  function onChange(e) {
    const el = e.target, k = el.dataset && el.dataset.in;
    if (!k) return;
    if (k === 'min') { boardF.min = Math.max(1, Math.min(99, Number(el.value) || 1)); paint(); }
    else if (k === 'link') save({linkDraft: el.value});
    else if (k === 'p1draft' || k === 'p2draft') save({drafts: {...(R().drafts || {}), [k.slice(0, 2)]: el.value}});
    else if (k === 'thr') {
      const c = (ST().custom || C.PROVISIONAL).slice(); c[Number(el.dataset.i)] = Number(el.value) || 0;
      if (!c.every((x, i) => i === 0 || x > c[i - 1])) { api.toast('THRESHOLDS MUST GO UP'); return paint(); }
      setSettings({custom: c});
    }
  }
  async function findPlayer(k) {
    const inp = root.querySelector(`[data-in="${k}draft"]`), val = (inp ? inp.value : '').trim();
    if (!val) { playerMsg[k] = 'paste a profile link first'; return paint(); }
    // Search players already in the collected data by gamer tag first; no server call needed.
    if (U && !/start\.gg|^user\/|^\d+$|^[0-9a-f]{8}$/i.test(val)) {
      const hits = Object.entries(U.players).filter(([, tag]) => String(tag).toLowerCase() === val.toLowerCase());
      if (hits.length === 1) { setSettings({[k]: hits[0][0], [k + 'Tag']: hits[0][1]}); playerMsg[k] = 'found in collected data'; return; }
      if (hits.length > 1) { playerMsg[k] = hits.length + ' players use that tag; paste the profile link instead'; return paint(); }
    }
    playerMsg[k] = 'looking up…'; paint();
    try { const j = await post({action: 'player', slug: val}); setSettings({[k]: j.id, [k + 'Tag']: j.tag}); playerMsg[k] = 'linked'; }
    catch (er) { playerMsg[k] = er.message; paint(); }
  }
  async function linkEvent(slug) {
    if (!slug) { linkMsg = 'Paste a start.gg event or tournament link.'; return paint(); }
    linkMsg = 'Adding the event and collecting its sets…'; paint();
    try {
      const j = await post({action: 'link', slug});
      linkMsg = j.status === 'busy' ? 'An update is running. Try again in a minute.' : j.status === 'error' ? 'Could not add it: ' + ((j.meta && j.meta.error) || 'error') : 'Linked. ' + (j.status === 'collecting' ? 'Sets are still being collected.' : 'Results are in.');
      await fetchPub();
    } catch (er) { linkMsg = er.message; paint(); }
  }

  // ---------- Session tab: RANKED / QUICK PLAY / SET switch ----------
  let modeEl = null, setDraft = null;
  function setScore(a) {
    const G = ((api && api.matches) || []).filter(x => x.set === a.id), w = G.filter(x => x.result === 'W').length;
    return {w, l: G.length - w, n: G.length, need: Math.floor((a.bo || 3) / 2) + 1};
  }
  function paintMode() {
    if (!modeEl || !modeEl.isConnected || !api) return;
    injectCss();
    const r = R(), q = r.queue || 'ranked', a = r.activeSet, st = ST();
    if (api.mode && api.mode !== 'doubles') { modeEl.innerHTML = `<div class="rk-modebar"><span class="info">Ranked mode is for 2v2. 1v1 games are tracked as usual.</span></div>`; return; }
    const m = model(), n = now(m);
    const tMode = st.rankFrom !== 'all', isTour = q === 'set' && (a && a.id ? !!a.tour : !!(setDraft && setDraft.tour));
    const on = (k) => k === 'set' ? q === 'set' && !isTour : k === 'tour' ? isTour : q === k;
    const seg = `<span class="rk-seg" data-noswipe>${[['ranked', 'RANKED', 'r'], ['quick', 'QUICK PLAY', 'q'], ['set', 'SET', 's'], ['tour', 'TOURNAMENT', 't']].map(([k, l, c]) => `<button data-mact="q" data-v="${k}" class="${c} ${on(k) ? 'on' : ''}"><span>${l}</span></button>`).join('')}</span>`;
    let info = '';
    if (q === 'set' && a && a.id) {
      const sc = setScore(a);
      info = `<span class="info">${a.tour ? `🏆 <b>${esc(a.tour)}</b> · ` : 'SET '}vs <b>${esc(a.vs || 'opponent')}</b> · best of ${a.bo} · first to ${sc.need}${a.tour && tMode ? ' · counts toward your rank' : ''}</span><span class="score">${sc.w}–${sc.l}</span><button class="go ghost" data-mact="endset">END SET</button>`;
    } else if (q === 'set') {
      const d = setDraft || (setDraft = {vs: '', bo: st.setBo || 3});
      const tours = [];
      Object.values(st.tourSets || {}).reverse().forEach(x => { if (x && !tours.includes(x)) tours.push(x); });
      const tourIn = d.tour ? `<input data-min="tname" placeholder="Tournament name" maxlength="40" value="${esc(d.tname || '')}">${tours.slice(0, 3).map(x => `<button class="chip ${d.tname === x ? 'on' : ''}" data-mact="tpick" data-v="${esc(x)}">${esc(x)}</button>`).join('')}` : '';
      const names = [];
      (api.players || []).concat(Object.values(m.H.rivals).map(x => x.name)).forEach(x => { if (x && !names.some(y => C.nameKey(y) === C.nameKey(x))) names.push(x); });
      info = `${d.tour ? `<span class="info">🏆 <b>Tournament set</b> · counts toward your rank</span>${tourIn}` : ''}<span class="info">Who are you playing?</span>${names.slice(0, 10).map(x => `<button class="chip ${C.nameKey(d.vs) === C.nameKey(x) ? 'on' : ''}" data-mact="pick" data-v="${esc(x)}">${esc(x)}</button>`).join('')}
<input data-min="vs" placeholder="Opponent name" maxlength="24" value="${esc(d.vs)}"><span class="rk-seg" data-noswipe>${[3, 5, 7].map(b => `<button data-mact="bo" data-v="${b}" class="s ${d.bo === b ? 'on' : ''}"><span>BO${b}</span></button>`).join('')}</span><button class="go" data-mact="start">${d.tour ? 'START TOURNAMENT SET' : 'START SET'}</button>`;
    } else if (q === 'ranked' && tMode) {
      info = `<span class="info"><b>Counts toward rival records.</b> Your rank only moves on start.gg results and TOURNAMENT sets${n.last ? ' · ' + esc(n.div.label) + ' · ' + num(n.last.r) : ' · unranked'}</span>`;
    } else if (q === 'ranked') {
      info = `<span class="info"><b>Counts toward your rank.</b> ${n.last && !n.placing ? esc(n.div.label) + ' · ' + num(n.last.r) : 'Placements ' + n.placed + '/10'} · bigger stock wins earn more</span>`;
    } else info = `<span class="info"><b>Just for fun.</b> Tracked in your stats, rank doesn't change.</span>`;
    modeEl.innerHTML = `<div class="rk-modebar">${seg}${info}</div>`;
  }
  function onModeClick(e) {
    const b = e.target.closest('[data-mact]');
    if (!b) return;
    const a = b.dataset.mact, v = b.dataset.v, r = R();
    if (a === 'q') {
      if (r.queue === 'set' && r.activeSet && v !== 'set') { const sc = setScore(r.activeSet); if (sc.n && !confirm('End the set against ' + r.activeSet.vs + ' now? An unfinished set isn\u2019t rated.')) return; }
      if ((v === 'set' || v === 'tour') && r.queue === 'set' && r.activeSet && r.activeSet.id) return;
      setDraft = v === 'tour' ? {vs: '', bo: ST().setBo || 3, tour: true, tname: ''} : null;
      save({queue: v === 'tour' ? 'set' : v, activeSet: v === 'set' || v === 'tour' ? r.activeSet || null : null}); return;
    }
    if (a === 'tpick') { setDraft = {...(setDraft || {vs: '', bo: ST().setBo || 3, tour: true}), tname: v}; return paintMode(); }
    if (a === 'pick') { setDraft = {...(setDraft || {bo: ST().setBo || 3}), vs: v}; return paintMode(); }
    if (a === 'bo') { setDraft = {...(setDraft || {vs: ''}), bo: Number(v)}; return paintMode(); }
    if (a === 'start') {
      const inp = modeEl.querySelector('[data-min="vs"]'), raw = String((inp && inp.value) || (setDraft && setDraft.vs) || '').trim().replace(/\s+/g, ' ').slice(0, 24);
      if (!raw) { api.toast('TYPE OR PICK AN OPPONENT'); return; }
      const m = model(), known = (api.players || []).concat(Object.values(m.H.rivals).map(x => x.name)).find(x => C.nameKey(x) === C.nameKey(raw));
      const vs = known || raw, bo = (setDraft && setDraft.bo) || ST().setBo || 3;
      const tIn = modeEl.querySelector('[data-min="tname"]'), tname = setDraft && setDraft.tour ? String((tIn && tIn.value) || setDraft.tname || '').trim().replace(/\s+/g, ' ').slice(0, 40) : '';
      if (setDraft && setDraft.tour && !tname) { api.toast('NAME THE TOURNAMENT'); return; }
      const id = 's' + Date.now(), set = {id, vs, bo, prev: r.queue === 'quick' ? 'quick' : 'ranked', ...(tname ? {tour: tname} : {})};
      // One save: the set and (for a tournament set) its tournament, so the two can't race each other.
      save({queue: 'set', activeSet: set, ...(tname ? {settings: {...(R().settings || {}), tourSets: {...(ST().tourSets || {}), [id]: tname}}} : {})});
      setDraft = null;
      api.toast((tname ? tname.toUpperCase() + ' · ' : 'SET ') + 'vs ' + vs.toUpperCase() + ' · BEST OF ' + bo);
      return;
    }
    if (a === 'endset') {
      const sc = r.activeSet ? setScore(r.activeSet) : {n: 0};
      if (sc.n && !confirm('End this set now? An unfinished set isn\u2019t rated.')) return;
      save({queue: (r.activeSet && r.activeSet.prev) || 'ranked', activeSet: null});
      api.toast(sc.n ? 'SET ENDED · NOT RATED' : 'SET CANCELLED');
    }
  }
  function onModeInput(e) {
    if (e.target.dataset.min === 'vs') setDraft = {...(setDraft || {bo: ST().setBo || 3}), vs: e.target.value};
    if (e.target.dataset.min === 'tname') setDraft = {...(setDraft || {vs: '', bo: ST().setBo || 3, tour: true}), tname: e.target.value};
  }
  // A set that just reached its winning game closes itself and the switch goes back to the previous mode.
  function closeFinishedSet() {
    const r = R(), a = r.activeSet;
    if (!a || !a.id) return;
    const sc = setScore(a);
    if (sc.w >= sc.need || sc.l >= sc.need) save({queue: a.prev || 'ranked', activeSet: null});
  }

  // ---------- public interface ----------
  const SmashRanked = {
    init(a) {
      api = a; injectCss(); loadCache();
      seenMatch = latestDoublesId(a.matches);
      fetchPub();
      clearInterval(tickT);
      tickT = setInterval(() => { if (root && root.isConnected) root.querySelectorAll('[data-cd]').forEach(el => { el.textContent = countdown(Number(el.dataset.cd) - Date.now()); }); }, 30000);
      setTimeout(() => { if (!api) return; const m = model(); checkAchievements(m, now(m)); saveSnapshots(m); mondayRecap(m); }, 1500);
    },
    update(a) {
      const prev = api;
      api = a;
      const changed = !prev || prev.matches !== a.matches || prev.ranked !== a.ranked;
      if (!changed) { if (prev && (prev.mode !== a.mode || prev.players !== a.players)) paintMode(); return; }
      // A freshly logged doubles game: show the ranked update after the results screen.
      const id = latestDoublesId(a.matches);
      if (id && id !== seenMatch) {
        const mt = a.matches.find(x => x.id === id);
        seenMatch = id;
        if (mt && Date.now() - mt.ts < 120000 && ST().afterGame) setTimeout(() => afterGame(mt), 4300);
        if (prev) setTimeout(() => { const m = model(); checkAchievements(m, now(m)); saveSnapshots(m); }, 4600);
      } else if (prev && prev.matches !== a.matches) seenMatch = id;
      if (!prev || prev.matches !== a.matches) closeFinishedSet();
      paint(); paintMode();
    },
    mountMode(el) {
      modeEl = el;
      el.addEventListener('click', onModeClick);
      el.addEventListener('input', onModeInput);
      paintMode();
    },
    refreshMode() { paintMode(); },
    mount(el) {
      root = el; firstPaint = true;
      el.addEventListener('click', onClick);
      el.addEventListener('input', onInput);
      el.addEventListener('change', onChange);
      paint();
      if (net.state === 'idle' || (Date.now() - (SmashRanked._lastFetch || 0) > 300000)) { SmashRanked._lastFetch = Date.now(); fetchPub(); }
    },
    _model: () => model(), _now: () => now(model())
  };
  function latestDoublesId(M) { for (let i = (M || []).length - 1; i >= 0; i--) if (M[i].mode === 'doubles') return M[i].id; return null; }
  window.SmashRanked = SmashRanked;
})();
