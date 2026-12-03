// Ranked tab: the duo's rank from the tournament results you enter, placements, rival rankings, weekly recaps,
// the global doubles leaderboard, team comparison, the tournament calendar and ranked achievements.
// Loaded by index.html, which hands it the app's games and a place to save ranked settings (synced like the rest).
// All maths lives in ranked-core.js; this file only draws and animates.
(function () {
  'use strict';
  const C = window.RankedCore;
  const VIEWS = [['overview', 'OVERVIEW'], ['tournaments', 'TOURNAMENTS'], ['board', 'RIVAL RANKINGS'], ['seasons', 'SEASONS'], ['recaps', 'RECAPS'],
    ['achievements', 'ACHIEVEMENTS'], ['method', 'HOW IT WORKS'], ['settings', 'SETTINGS']];

  let api = null, root = null, view = 'overview';
  let memo = {}, boardF = {q: ''}, tf = null;
  let seenMatch = null, overlay = null, tickT = null, firstPaint = true;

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

  // Updates land Monday 6:00 AM ET. If the server's cron didn't run (or this isn't Vercel), opening the app after that time triggers it.

  // ---------- the model: everything the screens show, recomputed only when games, settings or data change ----------
  function model() {
    const matches = (api && api.matches) || [], st = ST(), key = JSON.stringify(st);
    if (memo.m && memo.matches === matches && memo.key === key) return memo.m;
    const bench = null, ver = null, team = null, ourKey = null;
    const floors = C.tierFloors(st, bench), divs = C.divisions(floors);
    const H = C.ourHistory(matches, st, bench, null, {tourSets: st.tourSets || {}, manual: st.manual || []});
    const track = C.divisionTrack(H.pts, divs);
    const G = H.games.map(g => ({ts: g.ts, won: g.result === 'W', diff: g.result === 'W' ? (Number(g.margin) || 0) : -(Number(g.margin) || 0), m: g, q: C.queueOf(g, st), season: C.periodOf(g.ts, st).id}));
    const Rr = H.pts.filter(p => p.won != null);
    const m = {st, bench, floors, divs, ver, team, H, track, ourKey, G, Rr};
    memo = {m, matches, key};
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
<div class="rk-sm" style="margin-top:6px">${m.H.tMode ? 'No tournament results yet. Add results on the TOURNAMENTS tab, or play sets in TOURNAMENT mode on the Session tab. Your first 10 are placements.' : m.G.length ? 'Your logged games are all Quick Play. Switch the Session tab to RANKED (or play a SET) to start your 10 placement matches.' : 'Log ranked 2v2 games or sets to play your 10 placement matches.'}</div></div></div>${placementPips(m, n)}</div>${banners}</section>`;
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
<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${m.H.tMode ? '<span class="rk-pill ver">TOURNAMENT RESULTS</span>' : '<span class="rk-pill est">ALL RANKED GAMES</span>'}
<span class="rk-pill">CONFIDENCE ${confBars(n.conf)} ${esc(n.conf.level.toUpperCase())}</span></div>
${n.placing ? '' : `<div class="rk-sm" style="margin-top:8px">${est ? 'Estimated rank: <b style="color:#fff">' + esc(n.range) + '</b>' : 'Rank range: <b style="color:#fff">' + esc(n.range) + '</b>'}</div>`}
</div></div>
${n.placing ? placementPips(m, n) : `<div><div style="display:flex;justify-content:space-between;font-size:11px;font-weight:900;letter-spacing:.1em;color:var(--rk-dim);margin-bottom:6px"><span>${esc(d.label.toUpperCase())}</span><span>${d.next ? (n.divLive.index > d.index ? 'PROMOTION SECURED' : num(Math.max(0, d.next.min - last.r)) + ' TO ' + esc(d.next.label.toUpperCase())) : 'TOP DIVISION'}</span></div>${progress(d, Math.max(d.min, Math.min(last.r, d.max == null ? last.r : d.max - 0.01)))}</div>`}
<div class="rk-grid" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr))">
<div class="rk-stat"><span>Rating</span><b>${num(last.r)}</b><em>${num(last.lo)}–${num(last.hi)}</em></div>
<div class="rk-stat"><span>This week</span><b style="color:${n.weekly > 0 ? 'var(--rk-green)' : n.weekly < 0 ? 'var(--rk-red)' : '#fff'}">${n.weekly == null ? '—' : sign(n.weekly)}</b><em>since Monday</em></div>
<div class="rk-stat"><span>${n.sea.allTime ? 'Rated record' : 'Season record'}</span><b>${pct(n.seasonPct)}</b><em>${n.sw}–${n.sl} rated</em></div>
<div class="rk-stat"><span>Highest rank</span><b style="font-size:17px">${n.peak ? esc(n.peak.label) : '—'}</b><em>${n.peakAt ? dayShort(n.peakAt) : 'after placements'}</em></div>
</div></div>
<div style="display:flex;flex-direction:column;gap:12px;min-width:0">${banners}
<div class="rk-sm" style="line-height:1.5">${tourCount(m) ? `<b style="color:#fff">${tourCount(m)}</b> tournament set${tourCount(m) === 1 ? '' : 's'} counted` : 'No tournament results yet'} · add results on the <a href="#" data-act="view" data-v="tournaments" class="rk-link">Tournaments</a> tab.</div>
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
${card('Rival ladder', 'everyone you\u2019ve played by name, with their record and rating', ladderCard(m))}
${card('Duo performance', 'every logged doubles game, Quick Play and photo-logged ones included', perfStats(m))}
<div class="rk-two">${card('Character combinations', 'most played', combos(m, 10))}${card('Tournament results', 'what your rank is built from', tourSummary(m))}</div>`;
  }

  function ladderCard(m) {
    const L = Object.entries(m.H.rivals).map(([k, v]) => ({k, ...v})).sort((a, b) => b.r - a.r);
    const recent = m.H.setLog.slice(-8).reverse(), tours = ST().tourSets || {};
    if (!L.length) return '<div class="rk-empty">Tag a rival under PLAYING AGAINST for ranked games, or play a SET from the Session tab. Every rated game or set against them moves your rating and theirs.</div>';
    return `<div class="rk-tblwrap" data-noswipe><table class="rk-table"><tr><th>RIVAL</th><th>RATING</th><th>GAMES · SETS</th><th>US vs THEM</th></tr>${L.map(x => `<tr><td><b>${esc(x.name)}</b></td><td><b>${num(x.r)}</b><div class="rk-sm">${esc(C.divisionOf(x.r, m.divs).label)}</div></td><td>${x.g} · ${x.s}</td><td>${x.ourW}–${x.ourL}</td></tr>`).join('')}</table></div>
${recent.length ? `<div class="rk-kicker" style="margin:10px 0 6px">RECENT SETS${m.H.tMode ? ' · MARK THE ONES PLAYED AT A TOURNAMENT' : ''}</div><div class="rk-list">${recent.map(p => `<div class="rk-li"><b style="color:${p.won ? 'var(--rk-green)' : 'var(--rk-red)'}">${p.won ? 'W' : 'L'} ${p.S.w}–${p.S.l}</b><div class="grow"><div class="t">vs ${esc(p.S.vs || 'opponent')} · Bo${p.S.bo}${tours[p.S.id] ? ' · 🏆 ' + esc(tours[p.S.id]) : ''}</div><div class="d">${when(p.ts)}</div></div><b>${p.unrated ? '<span class="rk-sm">rival record only</span>' : sign(p.delta)}</b>${m.H.tMode ? (tours[p.S.id] ? `<button class="rk-btn ghost" style="padding:4px 8px;font-size:10px" data-act="untour" data-k="${esc(p.S.id)}"><span>NOT A TOURNAMENT</span></button>` : `<button class="rk-btn gold" style="padding:4px 8px;font-size:10px" data-act="tour" data-k="${esc(p.S.id)}"><span>🏆 TOURNAMENT SET</span></button>`) : ''}</div>`).join('')}</div>` : ''}`;
  }

  // ---------- tournaments: results you enter (from start.gg or anywhere else) plus TOURNAMENT-mode sets ----------
  function tourResults(m) { return m.H.pts.filter(p => p.kind === 'set' && p.set && p.set.tour); }
  function tourCount(m) { return tourResults(m).length; }
  function tourGroups(m) {
    const g = {};
    tourResults(m).forEach(p => { const k = C.nameKey(p.set.tour); (g[k] = g[k] || {name: p.set.tour, P: []}).P.push(p); });
    return Object.values(g).map(x => ({...x, first: x.P[0].ts, last: x.P[x.P.length - 1].ts, w: x.P.filter(p => p.won).length, d: x.P.reduce((a, p) => a + p.delta, 0)})).sort((a, b) => b.last - a.last);
  }
  function tourSummary(m) {
    const G = tourGroups(m);
    if (!G.length) return `<div class="rk-empty">No tournament results yet.<br>Add them on the <a href="#" data-act="view" data-v="tournaments" class="rk-link">Tournaments</a> tab, or play sets in TOURNAMENT mode on the Session tab.</div>`;
    return `<div class="rk-list">${G.slice(0, 6).map(x => `<div class="rk-li"><b>${x.w}–${x.P.length - x.w}</b><div class="grow"><div class="t">🏆 ${esc(x.name)}</div><div class="d">${day(x.last)} · ${x.P.length} set${x.P.length === 1 ? '' : 's'}</div></div><b style="color:${x.d >= 0 ? 'var(--rk-green)' : 'var(--rk-red)'}">${sign(x.d)}</b></div>`).join('')}</div>`;
  }
  const isoDay = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  function viewTournaments(m) {
    const st = m.st, f = tf || (tf = {tour: '', date: isoDay(Date.now()), vs: '', w: 2, l: 0});
    const tours = [], opps = [];
    tourGroups(m).forEach(x => { if (!tours.includes(x.name)) tours.push(x.name); });
    Object.values(m.H.rivals).sort((a, b) => b.last - a.last).forEach(x => { if (!opps.includes(x.name)) opps.push(x.name); });
    const chips = (list, key) => list.slice(0, 6).map(x => `<button class="rk-btn ${C.nameKey(f[key]) === C.nameKey(x) ? 'gold' : 'ghost'}" style="padding:4px 9px;font-size:10.5px" data-act="tfpick" data-k="${key}" data-v="${esc(x)}"><span>${esc(x)}</span></button>`).join('');
    const score = (k) => `<span class="rk-seg" data-noswipe>${[0, 1, 2, 3, 4].map(x => `<button data-act="tfscore" data-k="${k}" data-v="${x}" class="${Number(f[k]) === x ? 'on' : ''}">${x}</button>`).join('')}</span>`;
    const form = `<div class="rk-list" style="gap:10px">
<label class="rk-sm" style="display:flex;flex-direction:column;gap:4px">TOURNAMENT<input class="rk-in" data-in="tf_tour" maxlength="40" placeholder="e.g. Midnight Mashers 52" value="${esc(f.tour)}"></label>${tours.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${chips(tours, 'tour')}</div>` : ''}
<label class="rk-sm" style="display:flex;flex-direction:column;gap:4px;max-width:200px">DATE<input class="rk-in" type="date" data-in="tf_date" value="${esc(f.date)}"></label>
<label class="rk-sm" style="display:flex;flex-direction:column;gap:4px">OPPONENT TEAM<input class="rk-in" data-in="tf_vs" maxlength="40" placeholder="Team or players" value="${esc(f.vs)}"></label>${opps.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${chips(opps, 'vs')}</div>` : ''}
<div style="display:flex;gap:16px;flex-wrap:wrap;align-items:center"><div><div class="rk-kicker" style="margin-bottom:4px">GAMES WE WON</div>${score('w')}</div><div><div class="rk-kicker" style="margin-bottom:4px">GAMES THEY WON</div>${score('l')}</div></div>
<div><button class="rk-btn gold" data-act="tfadd"><span>＋ ADD SET</span></button>${f.msg ? ` <span class="rk-sm" style="margin-left:8px">${esc(f.msg)}</span>` : ''}</div></div>`;
    const G = tourGroups(m), manualIds = new Set((st.manual || []).map(x => x.id));
    const list = G.length ? `<div class="rk-list" style="gap:12px">${G.map(x => `<div class="rk-card" style="background:#0f1226;margin:0"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline"><b style="font-size:15px">🏆 ${esc(x.name)}</b><span class="rk-sm">${day(x.first)}${isoDay(x.first) !== isoDay(x.last) ? ' – ' + day(x.last) : ''} · ${x.w}–${x.P.length - x.w} · <b style="color:${x.d >= 0 ? 'var(--rk-green)' : 'var(--rk-red)'}">${sign(x.d)}</b></span></div>
<div class="rk-list" style="margin-top:8px">${x.P.map(p => `<div class="rk-li"><b style="color:${p.won ? 'var(--rk-green)' : 'var(--rk-red)'}">${p.won ? 'W' : 'L'} ${p.set.w}–${p.set.l}</b><div class="grow"><div class="t">vs ${esc(p.set.vs || 'opponent')}</div><div class="d">${p.set.manual ? 'entered' : 'logged in the app'} · they were ${num(p.oppR)}</div></div><b>${sign(p.delta)}</b>${p.set.manual && manualIds.has(p.set.id) ? `<button class="rk-btn ghost" style="padding:4px 8px;font-size:10px" data-act="tfdel" data-k="${esc(p.set.id)}"><span>DELETE</span></button>` : ''}</div>`).join('')}</div></div>`).join('')}</div>` : '<div class="rk-empty">No tournament results yet.</div>';
    return `${card('Add a tournament result', 'one set at a time · from start.gg or anywhere else', form)}${card('Your tournaments', `${tourCount(m)} set${tourCount(m) === 1 ? '' : 's'} counted toward your rank`, list)}`;
  }

  // ---------- leaderboard ----------
  // Rivals ranked by their record against us. The order uses a smoothed win rate, (their wins + 3) / (games + 6),
  // so one lucky game doesn't put a rival on top; we sit at the 50% line, so a rival above us has beaten us
  // more often than we've beaten them.
  function viewBoard(m, n) {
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
<td>${rec(tw, tl)}</td><td><b>${pct(tw / (tw + tl))}</b></td><td>${e.g} result${e.g === 1 ? '' : 's'}</td><td class="rk-hide-sm">${d ? `<b>${num(e.r)}</b><div class="rk-sm">${esc(d.label)}</div>` : '—'}</td><td class="rk-hide-sm">—</td></tr>`;
      }
      const x = e.x, d = C.divisionOf(x.r, m.divs), ahead = e.sc > .5;
      return `<tr class="rk-rival"><td><span class="rk-pos">${e.pos}</span></td><td style="white-space:normal"><b>${esc(x.name)}</b>${ahead ? ' <span class="rk-pill" style="padding:1px 7px;font-size:9.5px;background:rgba(228,32,45,.25);border-color:rgba(228,32,45,.6)">HAS OUR NUMBER</span>' : ''}</td>
<td>${rec(x.ourL, x.ourW)}</td><td><b>${pct(x.ourL / e.g)}</b></td><td>${x.g} game${x.g === 1 ? '' : 's'} · ${x.s} set${x.s === 1 ? '' : 's'}</td><td class="rk-hide-sm"><b>${num(x.r)}</b><div class="rk-sm">${esc(d.label)}</div></td><td class="rk-hide-sm">${dayShort(x.last)}</td></tr>`;
    }).join('');
    const head = '<tr><th>POS</th><th>TEAM</th><th>W–L vs US</th><th>WIN % vs US</th><th>PLAYED</th><th class="rk-hide-sm">RATING</th><th class="rk-hide-sm">LAST</th></tr>';
    const filters = `<div class="rk-flt"><input type="search" placeholder="Search rivals" value="${esc(boardF.q)}" data-in="q" style="flex:1 1 180px"></div>`;
    return card('Rival rankings', `${L.length} rival${L.length === 1 ? '' : 's'} · ranked by their wins and losses against us`, `${filters}
<div class="rk-sm" style="margin-bottom:6px">Each rival's W–L is from their side: ranked games and sets they won and lost against us (Quick Play games don't count). Ranked by win rate against us, smoothed so a rival with one lucky win doesn't jump to the top; ties go to whoever has played us more. Rivals above our row have beaten us more often than we've beaten them. RATING is their ladder rating from the same games.</div>
${L.length ? `<div class="rk-tblwrap" data-noswipe><table class="rk-table">${head}${body || '<tr><td colspan="7" class="rk-empty">No rivals match.</td></tr>'}</table></div>` : '<div class="rk-empty">No rivals yet. Tag a rival under PLAYING AGAINST for ranked games, or play a SET from the Session tab.</div>'}`);
  }

  // ---------- compare ----------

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
<div class="rk-stat"><span>Rating change</span><b style="color:${x.gain >= 0 ? 'var(--rk-green)' : 'var(--rk-red)'}">${sign(x.gain)}</b><em></em></div></div>
${x.achs.length ? `<div class="rk-sm" style="margin-top:8px">Achievements: ${x.achs.map(esc).join(' · ')}</div>` : ''}
<div style="margin-top:8px"><div class="rk-kicker" style="margin-bottom:6px">WEEKLY REPORTS</div><div style="display:flex;gap:6px;flex-wrap:wrap">${weeksIn(m, s).map(w => `<button class="rk-btn ghost" data-act="recap" data-v="${w}" style="padding:6px 10px;font-size:10.5px"><span>${dayShort(w)}</span></button>`).join('')}</div></div></div>`;
    };
    return card('Ranked seasons', `${m.st.seasonMonths}-month seasons · soft reset: each season starts 40% of the way back toward 1,000`, `<div class="rk-list" style="gap:12px">${list.map((s, i) => one(s, i === 0)).join('')}</div>`);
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
<div class="rk-stat"><span>Longest streak</span><b>${d.streak}</b><em>wins in a row</em></div></div>`,
      `<div class="rk-kicker" style="margin-bottom:8px">BEST CHARACTER COMBINATION</div><div style="display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap">${comb}</div>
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
    const st = m.st;
    return card('How the ranking works', 'methodology', `<div class="rk-method">
<p class="rk-p">This is a simulated ranked mode for the two of you. It is <b>not an official Nintendo ranking</b>, and nothing is downloaded: every result comes from what you log or enter.</p>
<h3>What counts toward your rank</h3>
<p class="rk-p">${m.H.tMode ? 'Only <b>tournament results</b> (the default): sets you add on the TOURNAMENTS tab (from start.gg or anywhere else), sets played in <b>TOURNAMENT</b> mode on the Session tab, and sets marked as tournament sets on the Overview. You start unranked at <b>1,000</b> and your first 10 results are placements. Ranked games and casual sets still count toward rival records but move nobody\u2019s rating.' : 'Every ranked game and set (Settings → WHAT COUNTS TOWARD YOUR RANK). Ranked games are rated against a baseline team at <b>' + num(m.H.anchor) + '</b>, with the stock margin scaling the swing.'}</p>
<h3>How a set is rated</h3>
<p class="rk-p">Elo: points = K × 1.5 × (result − expected), with K = ${m.H.K} (twice that for placements) and ×1.25 for a sweep. The expected result comes from your rating and your opponent\u2019s. Opponents are tracked by name: a new one starts at your rating and moves the other way when you play them (double swings for their first 10 results), so beating someone who has beaten you a lot pays more. Everything is replayed from your logs, so editing or deleting a result recalculates it.</p>
<h3>Confidence</h3>
<p class="rk-p">The range is ± an uncertainty that starts large and shrinks with rated results. <b>Low</b>: ±150 or more. <b>Medium</b>: under ±150. <b>High</b>: under ±90 with at least ${st.minVerified} tournament sets.</p>
<h3>Divisions</h3>
<p class="rk-p">${st.thresholdMode === 'custom' ? 'Custom thresholds set in Settings.' : 'Provisional thresholds: Bronze 0, Silver 800, Gold 1,000, Platinum 1,200, Diamond 1,400, Master 1,600, Grandmaster 1,800, Elite 2,000.'} Current floors: ${m.floors.map((f, i) => esc(C.TIERS[i].name) + ' ' + num(f)).join(' · ')}. Each tier splits into three divisions, and a demotion needs you to drop 15 points below the floor.</p>
<h3>Rival rankings</h3>
<p class="rk-p">Rivals are ranked by their win–loss record against you (ranked games and sets, not Quick Play), using a smoothed win rate so one lucky win doesn\u2019t top the board. Rivals above your row have beaten you more often than you\u2019ve beaten them.</p></div>`);
  }


  // ---------- settings ----------
  function viewSettings(m) {
    const st = m.st, r = (k, v, l) => `<button data-act="set" data-k="${k}" data-v="${v}" class="${String(st[k]) === String(v) ? 'on' : ''}">${l}</button>`;
    const custom = (st.custom || C.PROVISIONAL).map((v, i) => `<label class="rk-sm" style="display:inline-flex;flex-direction:column;gap:3px">${esc(C.TIERS[i].name)}<input type="number" class="rk-in" style="width:90px" data-in="thr" data-i="${i}" value="${v}" ${i === 0 ? 'disabled' : ''}></label>`).join('');
    return card('Ranked settings', 'saved and synced with your other settings', `<div class="rk-list" style="gap:14px">
<div><div class="rk-kicker" style="margin-bottom:6px">WHAT COUNTS TOWARD YOUR RANK</div><span class="rk-seg" data-noswipe>${r('rankFrom', 'tournament', 'TOURNAMENT RESULTS ONLY')}${r('rankFrom', 'all', 'ALL RANKED GAMES & SETS')}</span><div class="rk-sm" style="margin-top:4px">${st.rankFrom === 'all' ? 'Every ranked game and set moves your rank (the old way).' : 'Only tournament results move your rank: results you add on the TOURNAMENTS tab (from start.gg or anywhere else), sets played in TOURNAMENT mode, and sets marked as tournament sets on the Overview. You start unranked at 1000. Other ranked games and sets still count toward rival records.'}</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">RANK THRESHOLDS</div><span class="rk-seg" data-noswipe>${r('thresholdMode', 'provisional', 'PROVISIONAL')}${r('thresholdMode', 'custom', 'CUSTOM')}</span>
${st.thresholdMode === 'custom' ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${custom}</div><div class="rk-sm" style="margin-top:4px">Floors must go up from tier to tier. Each tier splits into three equal divisions (Grandmaster and Elite don't).</div>` : ''}
<div class="rk-sm" style="margin-top:6px">Current floors: ${m.floors.map((f, i) => esc(C.TIERS[i].name) + ' ' + num(f)).join(' · ')}</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">RATING SWING PER GAME</div><span class="rk-seg" data-noswipe>${r('swing', 'low', 'LOW (K 16)')}${r('swing', 'normal', 'NORMAL (K 24)')}${r('swing', 'high', 'HIGH (K 32)')}</span><div class="rk-sm" style="margin-top:4px">Placements swing twice as much; sets and tournament sets 1.5×. A bigger stock margin multiplies it further.</div></div>
<div><div class="rk-kicker" style="margin-bottom:6px">GAMES LOGGED BEFORE THE RANKED / QUICK PLAY SWITCH</div><span class="rk-seg" data-noswipe>${r('legacyRanked', true, 'COUNT AS RANKED')}${r('legacyRanked', false, 'COUNT AS QUICK PLAY')}</span></div>
<div><div class="rk-kicker" style="margin-bottom:6px">DEFAULT SET LENGTH</div><span class="rk-seg" data-noswipe>${[3, 5, 7].map(x => r('setBo', x, 'BEST OF ' + x)).join('')}</span></div>
<div><div class="rk-kicker" style="margin-bottom:6px">RANKING</div><span class="rk-seg" data-noswipe>${r('seasonMode', 'alltime', 'ALL-TIME (NO RESETS)')}${r('seasonMode', 'seasons', 'SEASONS FROM DEC 1')}</span>
${st.seasonMode === 'seasons' ? `<div style="margin-top:8px"><span class="rk-seg" data-noswipe>${[1, 2, 3, 4, 6].map(x => r('seasonMonths', x, x + ' MO')).join('')}</span></div><div class="rk-sm" style="margin-top:4px">Seasons start December 1; each one starts from your last rating moved 40% back toward the baseline, with 10 new placements.</div>` : '<div class="rk-sm" style="margin-top:4px">One continuous rank from your first ranked game. Placements happen once.</div>'}</div>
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
        if (L) { (L.won ? SND.up : SND.down)(); return toastCard(`<div style="flex:1"><div class="rk-kicker">${L.won ? 'SET WON' : 'SET LOST'} ${L.S.w}–${L.S.l} vs ${esc(String(L.S.vs || 'OPPONENT').toUpperCase())}</div><div class="rk-big" style="font-size:20px">Rank unchanged</div><div class="rk-sm">Counted in your rival record. Only tournament results change your rank.</div></div>`); }
      }
      if (m.H.tMode && C.queueOf(match, m.st) === 'ranked') return toastCard(`<div style="flex:1"><div class="rk-kicker">${match.result === 'W' ? 'WIN' : 'LOSS'}${match.vs ? ' vs ' + esc(String(match.vs).toUpperCase()) : ''}</div><div class="rk-big" style="font-size:20px">Rank unchanged</div><div class="rk-sm">${match.vs ? 'Counted in your rival record. ' : ''}Only tournament results change your rank.</div></div>`);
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
    const body = view === 'board' ? viewBoard(m, n) : view === 'tournaments' ? viewTournaments(m) : view === 'seasons' ? viewSeasons(m, n) : view === 'recaps' ? viewRecaps(m)
      : view === 'achievements' ? viewAchievements() : view === 'method' ? viewMethod(m) : view === 'settings' ? viewSettings(m) : viewOverview(m, n);
    const focus = document.activeElement && root.contains(document.activeElement) && document.activeElement.dataset.in ? {k: document.activeElement.dataset.in, i: document.activeElement.dataset.i, s: document.activeElement.selectionStart} : null;
    root.innerHTML = `<div class="rk ${firstPaint ? '' : 'rk-noanim'}">${hero(m, n)}
<nav class="rk-tabs" data-noswipe>${VIEWS.filter(([k]) => k !== 'seasons' || m.st.seasonMode === 'seasons').map(([k, l]) => `<button data-act="view" data-v="${k}" class="${view === k ? 'on' : ''}"><span>${l}</span></button>`).join('')}</nav>${body}
<div class="rk-sm" style="text-align:center">Smash Tracker Ranked is a fan-made simulation. Ratings and ranks are estimates, not official Nintendo rankings.</div></div>`;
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
    if (a === 'chart') { save({chart: v}); firstPaint = true; return; }
    if (a === 'recap') return openRecap(Number(v));
    if (a === 'set') { const cur = ST()[k]; let val = v; if (typeof cur === 'number') val = Number(v); if (typeof cur === 'boolean') val = v === 'true'; if (k === 'thresholdMode' && v === 'custom' && !R().settings?.custom) setSettings({custom: model().floors.slice()}); setSettings({[k]: val}); return; }
    if (a === 'tour') {
      const prev = Object.values(ST().tourSets || {}).pop() || '';
      const name = String(prompt('Which tournament was this set played at?', prev) || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (name) setSettings({tourSets: {...(ST().tourSets || {}), [k]: name}});
      return;
    }
    if (a === 'tfpick') { tf = {...tf, [k]: v, msg: ''}; return paint(); }
    if (a === 'tfscore') { tf = {...tf, [k]: Number(v), msg: ''}; return paint(); }
    if (a === 'tfadd') {
      const clean = (x, n) => String(x || '').trim().replace(/\s+/g, ' ').slice(0, n);
      const tour = clean(tf.tour, 40), vs = clean(tf.vs, 40), w = Number(tf.w) || 0, l = Number(tf.l) || 0;
      if (!tour) { tf = {...tf, msg: 'Name the tournament.'}; return paint(); }
      if (!vs) { tf = {...tf, msg: 'Who did you play?'}; return paint(); }
      if (w === l) { tf = {...tf, msg: 'A set needs a winner.'}; return paint(); }
      const dt = /^\d{4}-\d{2}-\d{2}$/.test(tf.date) ? tf.date : isoDay(Date.now());
      const [y, mo, d] = dt.split('-').map(Number), base = new Date(y, mo - 1, d, 12).getTime();
      const manual = (ST().manual || []).slice(), sameDay = manual.filter(x => isoDay(x.ts) === dt).length;
      const known = Object.values(model().H.rivals).map(x => x.name).find(x => C.nameKey(x) === C.nameKey(vs));
      manual.push({id: 'm' + Date.now(), tour, ts: base + sameDay * 60000, vs: known || vs, w, l});
      setSettings({manual});
      tf = {...tf, vs: '', w: 2, l: 0, msg: 'Added: ' + (w > l ? 'W ' : 'L ') + w + '–' + l + ' vs ' + (known || vs) + '.'};
      return;
    }
    if (a === 'tfdel') { if (!confirm('Delete this tournament set?')) return; setSettings({manual: (ST().manual || []).filter(x => x.id !== k)}); return; }
    if (a === 'untour') { const t = {...(ST().tourSets || {})}; delete t[k]; setSettings({tourSets: t}); return; }
    if (a === 'replay') { const rv = {...(R().revealed || {})}; delete rv[now(model()).sea.id]; save({revealed: rv}); return; }
  }
  function onInput(e) {
    const el = e.target, k = el.dataset && el.dataset.in;
    if (!k) return;
    if (k.startsWith('tf_')) { tf = {...(tf || {}), [k.slice(3)]: el.value, msg: ''}; return; }
    if (k === 'q') { boardF.q = el.value; clearTimeout(onInput.t); onInput.t = setTimeout(paint, 180); }
  }
  function onChange(e) {
    const el = e.target, k = el.dataset && el.dataset.in;
    if (!k) return;
    if (k === 'thr') {
      const c = (ST().custom || C.PROVISIONAL).slice(); c[Number(el.dataset.i)] = Number(el.value) || 0;
      if (!c.every((x, i) => i === 0 || x > c[i - 1])) { api.toast('THRESHOLDS MUST GO UP'); return paint(); }
      setSettings({custom: c});
    }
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
      info = `<span class="info"><b>Counts toward rival records.</b> Your rank only moves on tournament results${n.last ? ' · ' + esc(n.div.label) + ' · ' + num(n.last.r) : ' · unranked'}</span>`;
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
      api = a; injectCss();
      try { localStorage.removeItem('stocklog.ranked.pub'); } catch (e) {} // old downloaded start.gg data
      seenMatch = latestDoublesId(a.matches);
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
    },
    _model: () => model(), _now: () => now(model())
  };
  function latestDoublesId(M) { for (let i = (M || []).length - 1; i >= 0; i--) if (M[i].mode === 'doubles') return M[i].id; return null; }
  window.SmashRanked = SmashRanked;
})();
