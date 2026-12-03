// Pro tab: tournament results and set results. Start a set here (optionally at a named tournament); the games you
// log on the Session tab count toward it until one side wins. Results from start.gg or anywhere else can be entered
// one set at a time. Loaded by index.html, which hands it the app's games and a place to save (state key `ranked`,
// synced like the rest; the key name is kept from the old Ranked tab so earlier results carry over).
(function () {
  'use strict';
  let api = null, root = null, bannerEl = null;
  let tf = null, draft = null, filter = 'all', seenMatch = null, memo = {};

  // ---------- helpers ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
  const key = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const clean = (x, n) => String(x || '').trim().replace(/\s+/g, ' ').slice(0, n);
  const day = (ts) => ts ? new Date(ts).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}) : '—';
  const when = (ts) => ts ? new Date(ts).toLocaleString(undefined, {weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : '—';
  const isoDay = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const need = (bo) => Math.floor((bo || 3) / 2) + 1;
  const pctOf = (w, n) => n ? Math.round(w / n * 100) + '%' : '—';
  const R = () => (api && api.ranked) || {};
  const ST = () => R().settings || {};
  function save(patch) { if (api) api.save(patch); }
  function setSettings(patch) { save({settings: {...ST(), ...patch}}); }

  // ---------- the data: logged sets (games tagged with a set id) plus results entered by hand ----------
  function model() {
    const M = (api && api.matches) || [], r = R();
    if (memo.m && memo.M === M && memo.r === r) return memo.m;
    const st = r.settings || {}, tours = st.tourSets || {}, a = r.activeSet;
    const by = {};
    M.forEach(m => {
      if (!m.set) return;
      const S = by[m.set] || (by[m.set] = {id: m.set, vs: '', bo: m.bo || 3, mode: m.mode, games: [], w: 0, l: 0});
      S.games.push(m); if (m.result === 'W') S.w++; else S.l++;
      if (m.vs) S.vs = m.vs;
    });
    const sets = Object.values(by).map(S => {
      const n = need(S.bo), live = !!(a && a.id === S.id);
      return {...S, ts: S.games[S.games.length - 1].ts, first: S.games[0].ts, done: S.w >= n || S.l >= n, live,
        vs: S.vs || (live ? a.vs : '') || '', tour: tours[S.id] || (live && a.tour) || '', won: S.w > S.l};
    });
    (st.manual || []).forEach(x => {
      const w = Number(x.w) || 0, l = Number(x.l) || 0;
      if (!x || !x.ts || w === l) return;
      sets.push({id: x.id, vs: x.vs || '', bo: 2 * Math.max(w, l) - 1, w, l, ts: x.ts, first: x.ts, done: true, manual: true, tour: x.tour || 'Tournament', won: w > l, games: []});
    });
    sets.sort((x, y) => y.ts - x.ts);
    const done = sets.filter(S => S.done);
    const T = {};
    done.filter(S => S.tour).forEach(S => { const k = key(S.tour); (T[k] = T[k] || {name: S.tour, S: []}).S.push(S); });
    const tourList = Object.values(T).map(x => ({...x, last: x.S[0].ts, first: x.S[x.S.length - 1].ts, w: x.S.filter(S => S.won).length,
      gw: x.S.reduce((s, S) => s + S.w, 0), gl: x.S.reduce((s, S) => s + S.l, 0)})).sort((a, b) => b.last - a.last);
    const opps = [];
    sets.concat(M.filter(m => m.vs).slice(-200).reverse().map(m => ({vs: m.vs}))).forEach(S => { if (S.vs && !opps.some(o => key(o) === key(S.vs))) opps.push(S.vs); });
    ((api && api.players) || []).forEach(p => { if (p && !opps.some(o => key(o) === key(p))) opps.push(p); });
    const m = {sets, done, tourList, opps, a: a && a.id ? a : null};
    memo = {m, M, r};
    return m;
  }
  function liveScore(a) {
    const G = ((api && api.matches) || []).filter(x => x.set === a.id), w = G.filter(x => x.result === 'W').length;
    return {w, l: G.length - w, n: G.length, need: need(a.bo)};
  }

  // ---------- styles (the app's own colors, so light and dark themes both work) ----------
  const CSS = `
.pro{max-width:1300px;margin:0 auto;padding:18px clamp(12px,3vw,26px) 110px;display:flex;flex-direction:column;gap:16px;color:var(--ink,#17140f)}
.pro-card{padding:16px;display:flex;flex-direction:column;gap:12px}
.pro-h{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.pro-h .rule{flex:1;height:1px;background:currentColor;opacity:.08;min-width:20px}
.pro-sub{font-size:11px;font-weight:600;opacity:.6}
.pro-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:16px;align-items:start}
.pro-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.pro-tile{border:1px solid var(--line,rgba(23,20,15,.09));border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:2px;background:var(--card,#fff)}
.pro-tile .l{font-size:9.5px;font-weight:800;letter-spacing:.18em;opacity:.6}
.pro-tile .v{font-weight:900;font-size:clamp(20px,3vw,26px);line-height:1.1}
.pro-tile .s{font-size:11px;font-weight:600;opacity:.6}
.pro-list{display:flex;flex-direction:column;gap:6px}
.pro-li{display:flex;align-items:center;gap:10px;padding:9px 11px;border:1px solid var(--line,rgba(23,20,15,.09));border-radius:10px;font-size:12.5px;flex-wrap:wrap}
.pro-li .grow{flex:1 1 160px;min-width:0}
.pro-li .t{font-weight:900}.pro-li .d{font-size:11.5px;font-weight:600;opacity:.6}
.pro-res{font-weight:900;min-width:58px}.pro-res.w{color:var(--green,#1f9254)}.pro-res.l{color:var(--holly,#d4283a)}.pro-res.u{opacity:.5}
.pro-btn{border:1px solid var(--line,rgba(23,20,15,.15));background:var(--card,#fff);color:inherit;border-radius:8px;padding:7px 12px;font:inherit;font-size:11.5px;font-weight:900;letter-spacing:.05em;cursor:pointer}
.pro-btn:hover{border-color:currentColor}
.pro-btn.go{background:#17140f;color:#fff;border-color:#17140f}
.pro-btn.gold{background:var(--gold,#f2c14e);color:#17140f;border-color:var(--gold,#f2c14e)}
.pro-btn.sm{padding:4px 9px;font-size:10.5px}
.pro-btn.on{background:var(--gold,#f2c14e);color:#17140f;border-color:var(--gold,#f2c14e)}
.pro-seg{display:inline-flex;border:1px solid var(--line,rgba(23,20,15,.15));border-radius:8px;overflow:hidden}
.pro-seg button{background:none;border:0;color:inherit;padding:7px 11px;font:inherit;font-weight:900;font-size:11px;letter-spacing:.06em;cursor:pointer}
.pro-seg button.on{background:var(--gold,#f2c14e);color:#17140f}
.pro-in{border:1px solid var(--line,rgba(23,20,15,.15));background:var(--card,#fff);color:inherit;border-radius:8px;padding:8px 10px;font:inherit;font-size:13px;font-weight:700;min-width:0;width:100%;box-sizing:border-box}
.pro-lab{display:flex;flex-direction:column;gap:4px;font-size:10px;font-weight:800;letter-spacing:.14em;opacity:.85}
.pro-chips{display:flex;gap:6px;flex-wrap:wrap}
.pro-kick{font-size:10px;font-weight:800;letter-spacing:.14em;opacity:.65}
.pro-empty{padding:18px;text-align:center;font-weight:700;font-size:13px;opacity:.6;line-height:1.5}
.pro-msg{font-size:12px;font-weight:700;opacity:.75}
.pro-tour{border:1px solid var(--line,rgba(23,20,15,.09));border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px}
.pro-live{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:12px 14px;border-radius:12px;background:#17140f;color:#fff}
.pro-live .sc{font-weight:900;font-size:30px;letter-spacing:.02em}
.pro-live .pro-btn{background:transparent;color:#fff;border-color:rgba(255,255,255,.35)}
.pro-banner{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:9px 14px;border-radius:12px;background:#17140f;color:#fff;font-size:12.5px;font-weight:700}
.pro-banner b{font-weight:900}.pro-banner .sc{font-weight:900;font-size:20px;margin-left:auto}
.pro-banner .pro-btn{background:transparent;color:#fff;border-color:rgba(255,255,255,.35)}
:root[data-theme="dark"] .pro-live,:root[data-theme="dark"] .pro-banner{background:#2a2b34}
:root[data-theme="dark"] .pro-btn.go{background:#ececf1;color:#17140f;border-color:#ececf1}
`;
  function injectCss() {
    if (document.getElementById('pro-style')) return;
    const el = document.createElement('style'); el.id = 'pro-style'; el.textContent = CSS; document.head.appendChild(el);
  }
  function card(title, sub, body, color) {
    return `<section class="ui-card pro-card"><div class="pro-h"><span class="sm-title" style="border-left-color:${color || '#3b2bb5'}">${title}</span><span class="rule"></span>${sub ? `<span class="pro-sub">${sub}</span>` : ''}</div>${body}</section>`;
  }
  const res = (S) => S.done ? `<span class="pro-res ${S.won ? 'w' : 'l'}">${S.won ? 'W' : 'L'} ${S.w}–${S.l}</span>` : `<span class="pro-res u">${S.live ? 'LIVE' : '—'} ${S.w}–${S.l}</span>`;

  // ---------- pieces ----------
  function tiles(m) {
    const D = m.done, w = D.filter(S => S.won).length, gw = D.reduce((s, S) => s + S.w, 0), gl = D.reduce((s, S) => s + S.l, 0);
    const TD = D.filter(S => S.tour), tw = TD.filter(S => S.won).length;
    const t = (l, v, s) => `<div class="pro-tile"><span class="l">${l}</span><span class="v">${v}</span><span class="s">${s}</span></div>`;
    return `<div class="pro-tiles">${t('SETS', w + '–' + (D.length - w), pctOf(w, D.length) + ' won')}${t('GAMES IN SETS', gw + '–' + gl, pctOf(gw, gw + gl) + ' won')}${t('TOURNAMENTS', m.tourList.length, m.tourList[0] ? 'last: ' + esc(m.tourList[0].name) : 'none yet')}${t('TOURNAMENT SETS', tw + '–' + (TD.length - tw), pctOf(tw, TD.length) + ' won')}</div>`;
  }
  function playCard(m) {
    const a = m.a;
    if (a) {
      const sc = liveScore(a);
      return card('Set in progress', 'log games on the Session tab', `<div class="pro-live"><div style="flex:1 1 200px;min-width:0"><div class="pro-kick" style="color:#fff">${a.tour ? '🏆 ' + esc(a.tour).toUpperCase() + ' · ' : ''}BEST OF ${a.bo} · FIRST TO ${sc.need}</div><div style="font-weight:900;font-size:17px">vs ${esc(a.vs || 'opponent')}</div></div><span class="sc">${sc.w}–${sc.l}</span><button class="pro-btn" data-act="session">GO TO SESSION</button><button class="pro-btn" data-act="endset">END SET</button></div>`, '#d4283a');
    }
    const d = draft || (draft = {vs: '', bo: ST().setBo || 3, tour: '', isTour: false});
    const tours = m.tourList.map(x => x.name);
    const chips = m.opps.slice(0, 10).map(x => `<button class="pro-btn sm ${key(d.vs) === key(x) ? 'on' : ''}" data-act="pick" data-v="${esc(x)}">${esc(x)}</button>`).join('');
    return card('Play a set', 'games logged on the Session tab count toward it', `<label class="pro-lab">OPPONENT<input class="pro-in" data-in="d_vs" maxlength="40" placeholder="Team or players" value="${esc(d.vs)}"></label>${chips ? `<div class="pro-chips">${chips}</div>` : ''}
<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center"><span class="pro-seg">${[3, 5, 7].map(b => `<button data-act="bo" data-v="${b}" class="${d.bo === b ? 'on' : ''}">BO${b}</button>`).join('')}</span>
<span class="pro-seg"><button data-act="ttype" data-v="0" class="${d.isTour ? '' : 'on'}">FRIENDLY</button><button data-act="ttype" data-v="1" class="${d.isTour ? 'on' : ''}">🏆 TOURNAMENT</button></span></div>
${d.isTour ? `<label class="pro-lab">TOURNAMENT<input class="pro-in" data-in="d_tour" maxlength="40" placeholder="e.g. Midnight Mashers 52" value="${esc(d.tour)}"></label>${tours.length ? `<div class="pro-chips">${tours.slice(0, 6).map(x => `<button class="pro-btn sm ${key(d.tour) === key(x) ? 'on' : ''}" data-act="tpick" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}` : ''}
<div><button class="pro-btn go" data-act="start">START SET</button>${d.msg ? ` <span class="pro-msg" style="margin-left:8px">${esc(d.msg)}</span>` : ''}</div>`, '#d4283a');
  }
  function addCard(m) {
    const f = tf || (tf = {tour: '', date: isoDay(Date.now()), vs: '', w: 2, l: 0});
    const chips = (list, k) => list.slice(0, 6).map(x => `<button class="pro-btn sm ${key(f[k]) === key(x) ? 'on' : ''}" data-act="tfpick" data-k="${k}" data-v="${esc(x)}">${esc(x)}</button>`).join('');
    const score = (k) => `<span class="pro-seg">${[0, 1, 2, 3, 4].map(x => `<button data-act="tfscore" data-k="${k}" data-v="${x}" class="${Number(f[k]) === x ? 'on' : ''}">${x}</button>`).join('')}</span>`;
    const tours = m.tourList.map(x => x.name);
    return card('Add a tournament result', 'from start.gg or anywhere else · one set at a time', `<label class="pro-lab">TOURNAMENT<input class="pro-in" data-in="tf_tour" maxlength="40" placeholder="e.g. Midnight Mashers 52" value="${esc(f.tour)}"></label>${tours.length ? `<div class="pro-chips">${chips(tours, 'tour')}</div>` : ''}
<label class="pro-lab" style="max-width:200px">DATE<input class="pro-in" type="date" data-in="tf_date" value="${esc(f.date)}"></label>
<label class="pro-lab">OPPONENT<input class="pro-in" data-in="tf_vs" maxlength="40" placeholder="Team or players" value="${esc(f.vs)}"></label>${m.opps.length ? `<div class="pro-chips">${chips(m.opps, 'vs')}</div>` : ''}
<div style="display:flex;gap:16px;flex-wrap:wrap;align-items:center"><div><div class="pro-kick" style="margin-bottom:4px">GAMES WE WON</div>${score('w')}</div><div><div class="pro-kick" style="margin-bottom:4px">GAMES THEY WON</div>${score('l')}</div></div>
<div><button class="pro-btn gold" data-act="tfadd">＋ ADD SET</button>${f.msg ? ` <span class="pro-msg" style="margin-left:8px">${esc(f.msg)}</span>` : ''}</div>`, '#f2a300');
  }
  function setRow(S, showTour) {
    const where = S.manual ? 'entered' : (S.games.length + ' game' + (S.games.length === 1 ? '' : 's') + ' logged' + (S.mode === 'solo' ? ' · 1v1' : ''));
    const btns = S.manual ? `<button class="pro-btn sm" data-act="tfdel" data-k="${esc(S.id)}">DELETE</button>`
      : S.done ? (ST().tourSets || {})[S.id] ? `<button class="pro-btn sm" data-act="untour" data-k="${esc(S.id)}">NOT A TOURNAMENT</button>` : `<button class="pro-btn sm" data-act="tour" data-k="${esc(S.id)}">🏆 MARK AS TOURNAMENT</button>` : '';
    return `<div class="pro-li">${res(S)}<div class="grow"><div class="t">vs ${esc(S.vs || 'opponent')}${showTour && S.tour ? ' · 🏆 ' + esc(S.tour) : ''}</div><div class="d">${S.manual ? day(S.ts) : when(S.ts)} · Bo${S.bo} · ${where}${!S.done && !S.live ? ' · unfinished' : ''}</div></div>${btns}</div>`;
  }
  function toursCard(m) {
    const L = m.tourList;
    const body = L.length ? `<div class="pro-list" style="gap:10px">${L.map(x => `<div class="pro-tour"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline"><b style="font-size:15px">🏆 ${esc(x.name)}</b><span class="pro-sub">${day(x.first)}${isoDay(x.first) !== isoDay(x.last) ? ' – ' + day(x.last) : ''} · sets <b>${x.w}–${x.S.length - x.w}</b> · games ${x.gw}–${x.gl}</span></div><div class="pro-list">${x.S.map(S => setRow(S, false)).join('')}</div></div>`).join('')}</div>`
      : '<div class="pro-empty">No tournament results yet.<br>Add them above, or play a set in 🏆 TOURNAMENT mode.</div>';
    return card('Tournament results', L.length + ' tournament' + (L.length === 1 ? '' : 's'), body, '#3b2bb5');
  }
  function setsCard(m) {
    const S = m.sets.filter(x => filter === 'tour' ? x.tour : filter === 'other' ? !x.tour : true);
    const seg = `<span class="pro-seg">${[['all', 'ALL'], ['tour', 'TOURNAMENT'], ['other', 'FRIENDLY']].map(([k, l]) => `<button data-act="filter" data-v="${k}" class="${filter === k ? 'on' : ''}">${l}</button>`).join('')}</span>`;
    const body = `<div>${seg}</div>${S.length ? `<div class="pro-list">${S.slice(0, 60).map(x => setRow(x, true)).join('')}</div>${S.length > 60 ? `<div class="pro-sub">Showing the latest 60 of ${S.length}.</div>` : ''}` : '<div class="pro-empty">No sets yet. Start one above.</div>'}`;
    return card('Set results', 'every set, newest first', body, '#13a0a0');
  }
  function oppCard(m) {
    const O = {};
    m.done.forEach(S => { const k = key(S.vs) || '—'; const o = O[k] || (O[k] = {name: S.vs || 'opponent', w: 0, l: 0, gw: 0, gl: 0, last: 0}); S.won ? o.w++ : o.l++; o.gw += S.w; o.gl += S.l; o.last = Math.max(o.last, S.ts); });
    const L = Object.values(O).sort((a, b) => (b.w + b.l) - (a.w + a.l) || b.last - a.last);
    if (!L.length) return '';
    return card('Set record by opponent', 'finished sets only', `<div class="pro-list">${L.slice(0, 15).map(o => `<div class="pro-li"><span class="pro-res ${o.w >= o.l ? 'w' : 'l'}">${o.w}–${o.l}</span><div class="grow"><div class="t">${esc(o.name)}</div><div class="d">games ${o.gw}–${o.gl} · last ${day(o.last)}</div></div></div>`).join('')}</div>`, '#c2185b');
  }

  // ---------- drawing ----------
  function paint() {
    if (!root || !root.isConnected || !api) return;
    injectCss();
    const m = model();
    const focus = document.activeElement && root.contains(document.activeElement) && document.activeElement.dataset.in ? {k: document.activeElement.dataset.in, s: document.activeElement.selectionStart} : null;
    root.innerHTML = `<div class="pro">
<section class="ui-card" style="padding:18px;display:flex;flex-direction:column;gap:12px;border-top:3px solid #3b2bb5"><div style="display:flex;flex-direction:column;gap:6px"><span class="sm-title big" style="align-self:flex-start;border-left-color:#3b2bb5">PRO</span><span style="font-size:12.5px;font-weight:600;line-height:1.45;opacity:.7">Your tournament and set results. Start a set below, then log its games on the Session tab. Results from start.gg or anywhere else can be added by hand.</span></div>${tiles(m)}</section>
<div class="pro-two">${playCard(m)}${addCard(m)}</div>
${toursCard(m)}
<div class="pro-two">${setsCard(m)}${oppCard(m)}</div></div>`;
    if (focus) { const el = root.querySelector(`[data-in="${focus.k}"]`); if (el) { el.focus(); try { el.setSelectionRange(focus.s, focus.s); } catch (e) {} } }
  }
  function paintBanner() {
    if (!bannerEl || !bannerEl.isConnected || !api) return;
    injectCss();
    const a = model().a;
    if (!a) { bannerEl.innerHTML = ''; bannerEl.style.display = 'none'; return; }
    const sc = liveScore(a), other = api.mode !== (a.mode || 'doubles');
    bannerEl.style.display = '';
    bannerEl.innerHTML = `<div class="pro-banner"><span>${a.tour ? '🏆 <b>' + esc(a.tour) + '</b> · ' : '<b>SET</b> · '}vs <b>${esc(a.vs || 'opponent')}</b> · best of ${a.bo} · first to ${sc.need}${other ? ' · <b>switch to ' + ((a.mode || 'doubles') === 'doubles' ? '2V2' : '1V1') + ' to count games</b>' : ''}</span><span class="sc">${sc.w}–${sc.l}</span><button class="pro-btn sm" data-act="pro">PRO TAB</button><button class="pro-btn sm" data-act="endset">END SET</button></div>`;
  }

  // ---------- actions ----------
  function endSet() {
    const a = R().activeSet, sc = a ? liveScore(a) : {n: 0};
    if (sc.n && !confirm('End this set now? It will show as unfinished.')) return;
    save({queue: 'quick', activeSet: null});
    api.toast(sc.n ? 'SET ENDED' : 'SET CANCELLED');
  }
  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || !root || !root.contains(b)) return;
    const a = b.dataset.act, v = b.dataset.v, k = b.dataset.k;
    if (a === 'filter') { filter = v; return paint(); }
    if (a === 'session') return api.go('session');
    if (a === 'endset') return endSet();
    if (a === 'pick') { draft = {...draft, vs: v, msg: ''}; return paint(); }
    if (a === 'bo') { draft = {...draft, bo: Number(v)}; return paint(); }
    if (a === 'ttype') { draft = {...draft, isTour: v === '1', msg: ''}; return paint(); }
    if (a === 'tpick') { draft = {...draft, tour: v, msg: ''}; return paint(); }
    if (a === 'start') {
      const vsRaw = clean(draft.vs, 40), tname = draft.isTour ? clean(draft.tour, 40) : '';
      if (!vsRaw) { draft = {...draft, msg: 'Type or pick an opponent.'}; return paint(); }
      if (draft.isTour && !tname) { draft = {...draft, msg: 'Name the tournament.'}; return paint(); }
      const m = model(), vs = m.opps.find(x => key(x) === key(vsRaw)) || vsRaw, tour = tname && (m.tourList.find(x => key(x.name) === key(tname)) || {}).name || tname;
      const id = 's' + Date.now(), bo = draft.bo || 3, mode = api.mode === 'solo' ? 'solo' : 'doubles';
      // One save: the set and (for a tournament set) its tournament, so the two can't race each other.
      save({queue: 'set', activeSet: {id, vs, bo, mode, ...(tour ? {tour} : {})}, settings: {...ST(), setBo: bo, ...(tour ? {tourSets: {...(ST().tourSets || {}), [id]: tour}} : {})}});
      draft = null;
      api.toast((tour ? tour.toUpperCase() + ' · ' : 'SET ') + 'VS ' + vs.toUpperCase() + ' · BEST OF ' + bo);
      return;
    }
    if (a === 'tour') {
      const prev = (model().tourList[0] || {}).name || '';
      const name = clean(prompt('Which tournament was this set played at?', prev), 40);
      if (name) setSettings({tourSets: {...(ST().tourSets || {}), [k]: name}});
      return;
    }
    if (a === 'untour') { const t = {...(ST().tourSets || {})}; delete t[k]; setSettings({tourSets: t}); return; }
    if (a === 'tfpick') { tf = {...tf, [k]: v, msg: ''}; return paint(); }
    if (a === 'tfscore') { tf = {...tf, [k]: Number(v), msg: ''}; return paint(); }
    if (a === 'tfadd') {
      const tour = clean(tf.tour, 40), vsRaw = clean(tf.vs, 40), w = Number(tf.w) || 0, l = Number(tf.l) || 0;
      if (!tour) { tf = {...tf, msg: 'Name the tournament.'}; return paint(); }
      if (!vsRaw) { tf = {...tf, msg: 'Who did you play?'}; return paint(); }
      if (w === l) { tf = {...tf, msg: 'A set needs a winner.'}; return paint(); }
      const dt = /^\d{4}-\d{2}-\d{2}$/.test(tf.date) ? tf.date : isoDay(Date.now());
      const [y, mo, d] = dt.split('-').map(Number), base = new Date(y, mo - 1, d, 12).getTime();
      const manual = (ST().manual || []).slice(), sameDay = manual.filter(x => isoDay(x.ts) === dt).length;
      const m = model(), vs = m.opps.find(x => key(x) === key(vsRaw)) || vsRaw, tName = (m.tourList.find(x => key(x.name) === key(tour)) || {}).name || tour;
      manual.push({id: 'm' + Date.now(), tour: tName, ts: base + sameDay * 60000, vs, w, l});
      tf = {...tf, vs: '', w: 2, l: 0, msg: 'Added: ' + (w > l ? 'W ' : 'L ') + w + '–' + l + ' vs ' + vs + '.'};
      setSettings({manual});
      return;
    }
    if (a === 'tfdel') { if (!confirm('Delete this tournament set?')) return; setSettings({manual: (ST().manual || []).filter(x => x.id !== k)}); return; }
  }
  function onInput(e) {
    const el = e.target, k = el.dataset && el.dataset.in;
    if (!k) return;
    if (k.startsWith('tf_')) tf = {...(tf || {}), [k.slice(3)]: el.value, msg: ''};
    if (k.startsWith('d_')) draft = {...(draft || {}), [k.slice(2)]: el.value, msg: ''};
  }
  function onBannerClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'pro') api.go('pro');
    if (b.dataset.act === 'endset') endSet();
  }
  // A set closes itself once one side has won (whichever device logged the game); a fresh set game gets a score toast.
  function closeIfDecided() {
    const a = R().activeSet;
    if (!a || !a.id) return null;
    const sc = liveScore(a);
    if (sc.w >= sc.need || sc.l >= sc.need) { save({queue: 'quick', activeSet: null}); return sc; }
    return null;
  }
  function afterGame(mt, closed) {
    const a = R().activeSet || (closed && closed.a);
    if (!mt.set || !a || a.id !== mt.set) return;
    const sc = closed ? closed.sc : liveScore(a), vs = String(a.vs || 'opponent').toUpperCase();
    setTimeout(() => api.toast(closed ? (sc.w > sc.l ? 'SET WON ' : 'SET LOST ') + sc.w + '–' + sc.l + ' VS ' + vs : 'SET VS ' + vs + ' · ' + sc.w + '–' + sc.l + ' · FIRST TO ' + sc.need), 4300);
  }
  const lastId = (M) => (M && M.length ? M[M.length - 1].id : null);

  // ---------- public interface ----------
  window.SmashPro = {
    init(a) { api = a; seenMatch = lastId(a.matches); injectCss(); },
    update(a) {
      const prev = api;
      api = a;
      if (prev && prev.matches === a.matches && prev.ranked === a.ranked && prev.players === a.players) { if (prev.mode !== a.mode) paintBanner(); return; }
      if (!prev || prev.matches !== a.matches) {
        const id = lastId(a.matches);
        const act = R().activeSet, sc = closeIfDecided(), closed = sc ? {a: act, sc} : null;
        if (id && id !== seenMatch) { const mt = a.matches[a.matches.length - 1]; seenMatch = id; if (prev && Date.now() - mt.ts < 120000) afterGame(mt, closed); }
        else seenMatch = id;
        if (sc) return;
      }
      paint(); paintBanner();
    },
    mount(el) { root = el; el.addEventListener('click', onClick); el.addEventListener('input', onInput); paint(); },
    mountBanner(el) { bannerEl = el; el.addEventListener('click', onBannerClick); paintBanner(); },
    _model: () => model()
  };
})();
