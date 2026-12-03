// Ranked doubles engine for the Ranked tab (also loadable in Node for the tests).
// No DOM, no network: divisions, Glicko-2 for real tournament sets, the estimated rating for our own
// Quickplay games, seasons, weekly recaps and ranked achievements. Every number the Ranked tab shows comes from here.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RankedCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- divisions ----------
  // Provisional thresholds from the spec. I < II < III inside a tier (Rocket League order).
  const TIERS = [
    {id: 'bronze', name: 'Bronze', min: 0, subs: 3, c1: '#e0a36b', c2: '#7a4520', glow: '#ff9f55'},
    {id: 'silver', name: 'Silver', min: 800, subs: 3, c1: '#eef2f7', c2: '#7d8899', glow: '#cfe0ff'},
    {id: 'gold', name: 'Gold', min: 1000, subs: 3, c1: '#ffe27a', c2: '#b07a00', glow: '#ffd23c'},
    {id: 'platinum', name: 'Platinum', min: 1200, subs: 3, c1: '#9ff3ea', c2: '#1d8c8f', glow: '#5ff0e0'},
    {id: 'diamond', name: 'Diamond', min: 1400, subs: 3, c1: '#a9d4ff', c2: '#2357d6', glow: '#62a8ff'},
    {id: 'master', name: 'Master', min: 1600, subs: 3, c1: '#e3b6ff', c2: '#7426c9', glow: '#c06bff'},
    {id: 'grandmaster', name: 'Grandmaster', min: 1800, subs: 1, c1: '#ff9aa6', c2: '#b0102a', glow: '#ff4d64'},
    {id: 'elite', name: 'Elite', min: 2000, subs: 1, c1: '#fff6c9', c2: '#e04bff', glow: '#ffe66b'}
  ];
  const PROVISIONAL = TIERS.map(t => t.min);
  // Calibrated mode puts the tier floors at these percentiles of the benchmark teams' ratings.
  const CAL_PCT = [0, 0.20, 0.40, 0.60, 0.75, 0.87, 0.95, 0.985];
  const ROMAN = ['I', 'II', 'III'];

  function tierFloors(settings, bench) {
    const s = settings || {};
    if (s.thresholdMode === 'custom' && Array.isArray(s.custom) && s.custom.length === TIERS.length) {
      const f = s.custom.map(Number);
      if (f.every((x, i) => isFinite(x) && (i === 0 || x > f[i - 1]))) return f;
    }
    if (s.thresholdMode === 'calibrated' && bench && bench.sorted && bench.sorted.length >= 40) {
      const a = bench.sorted, f = CAL_PCT.map(p => Math.round(quantile(a, p)));
      f[0] = 0;
      for (let i = 1; i < f.length; i++) if (f[i] <= f[i - 1]) f[i] = f[i - 1] + 25;
      return f;
    }
    return PROVISIONAL.slice();
  }

  // Every division (Bronze I … Elite) as one ordered list with its own floor and ceiling.
  function divisions(floors) {
    const out = [];
    TIERS.forEach((t, ti) => {
      const lo = floors[ti], hi = ti + 1 < TIERS.length ? floors[ti + 1] : null;
      for (let s = 0; s < t.subs; s++) {
        const a = hi == null ? lo : lo + (hi - lo) * s / t.subs, b = hi == null ? null : lo + (hi - lo) * (s + 1) / t.subs;
        out.push({tier: t, ti, sub: s, label: t.name + (t.subs > 1 ? ' ' + ROMAN[s] : ''), min: Math.round(a), max: b == null ? null : Math.round(b)});
      }
    });
    out.forEach((d, i) => { d.index = i; });
    return out;
  }
  function divisionOf(r, divs) {
    let d = divs[0];
    for (const x of divs) if (r >= x.min) d = x;
    const next = divs[d.index + 1] || null;
    const progress = d.max == null ? 1 : clamp((r - d.min) / (d.max - d.min), 0, 1);
    return {...d, next, progress, toNext: next ? Math.max(0, Math.ceil(next.min - r)) : 0};
  }
  function rangeLabel(lo, hi, divs) {
    const a = divisionOf(lo, divs), b = divisionOf(hi, divs);
    return a.index === b.index ? a.label : a.label + ' – ' + b.label;
  }

  // ---------- small maths ----------
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function quantile(sorted, p) {
    if (!sorted.length) return NaN;
    const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }
  function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
  function stdev(a) { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / (a.length - 1)); }
  // Share of sorted values strictly below x, counting ties as half.
  function percentileOf(sorted, x) {
    if (!sorted.length) return null;
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; }
    let eq = lo; while (eq < sorted.length && sorted[eq] === x) eq++;
    return (lo + (eq - lo) / 2) / sorted.length;
  }

  // ---------- Eastern time (weeks start Monday, updates land Monday 6:00 AM ET) ----------
  const TZ = 'America/New_York';
  let fmt = null;
  function etParts(ts) {
    fmt = fmt || new Intl.DateTimeFormat('en-US', {timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short'});
    const o = {};
    fmt.formatToParts(new Date(ts)).forEach(p => { o[p.type] = p.value; });
    return {y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(o.weekday)};
  }
  // UTC timestamp of a wall-clock time in Eastern time.
  function etToUtc(y, mo, d, h, mi) {
    let t = Date.UTC(y, mo - 1, d, h || 0, mi || 0);
    for (let i = 0; i < 3; i++) {
      const p = etParts(t), got = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
      t += Date.UTC(y, mo - 1, d, h || 0, mi || 0) - got;
    }
    return t;
  }
  // Monday 00:00 ET of the week holding ts.
  function weekStart(ts) {
    const p = etParts(ts), back = (p.wd + 6) % 7;
    const base = new Date(Date.UTC(p.y, p.mo - 1, p.d - back));
    return etToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), 0, 0);
  }
  // The most recent Monday 6:00 AM ET at or before ts.
  function lastUpdateSlot(ts) {
    const ws = weekStart(ts), p = etParts(ws), slot = etToUtc(p.y, p.mo, p.d, 6, 0);
    return slot <= ts ? slot : lastUpdateSlot(ws - 3600e3);
  }
  function weekKey(ts) { const p = etParts(weekStart(ts)); return p.y + '-' + String(p.mo).padStart(2, '0') + '-' + String(p.d).padStart(2, '0'); }

  // ---------- seasons: blocks of N months (3 by default) starting December 1 ----------
  // Season 1 starts December 1, 2026 (then March, June, September, December…). Earlier blocks are preseasons.
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function seasonOf(ts, months) {
    const n = Math.max(1, Math.min(12, Math.round(months || 3)));
    const p = etParts(ts), rel = (p.y - 2026) * 12 + (p.mo - 1) - 11, idx = Math.floor(rel / n);
    const startM = 11 + idx * n, endM = startM + n;
    const sy = 2026 + Math.floor(startM / 12), sm = ((startM % 12) + 12) % 12;
    const start = etToUtc(sy, sm + 1, 1, 0, 0);
    const end = etToUtc(2026 + Math.floor(endM / 12), ((endM % 12) + 12) % 12 + 1, 1, 0, 0);
    return idx >= 0 ? {idx, id: 'S' + (idx + 1), name: 'Season ' + (idx + 1), start, end, months: n}
      : {idx, id: 'P' + (-idx), name: 'Preseason ' + MON[sm] + ' ' + sy, start, end, months: n};
  }

  // The ranking period a result belongs to: one all-time period (the default), or 3-month seasons from December 1.
  const ALL_TIME = {idx: 0, id: 'ALL', name: 'All-time', start: 0, end: Infinity, months: 0, allTime: true};
  function periodOf(ts, st) { return st && st.seasonMode === 'seasons' ? seasonOf(ts, st.seasonMonths) : ALL_TIME; }

  // ---------- Glicko-2 (team ratings from real tournament sets) ----------
  // Ratings live on a 1000-centred scale: a new team starts at 1000 ± 350. One rating period = one week.
  const G_SCALE = 173.7178, G_BASE = 1000, TAU = 0.5;
  function g(phi) { return 1 / Math.sqrt(1 + 3 * phi * phi / (Math.PI * Math.PI)); }
  function E(mu, muj, phij) { return 1 / (1 + Math.exp(-g(phij) * (mu - muj))); }
  function glickoPeriod(p, games) {
    // p: {r, rd, vol}; games: [{r, rd, s}] (s = 1 win, 0 loss). Returns the new {r, rd, vol}.
    const mu = (p.r - G_BASE) / G_SCALE, phi = p.rd / G_SCALE;
    if (!games.length) {
      const phiS = Math.sqrt(phi * phi + p.vol * p.vol);
      return {r: p.r, rd: Math.min(350, phiS * G_SCALE), vol: p.vol};
    }
    let vInv = 0, dSum = 0;
    games.forEach(o => {
      const muj = (o.r - G_BASE) / G_SCALE, phij = o.rd / G_SCALE, gj = g(phij), e = E(mu, muj, phij);
      vInv += gj * gj * e * (1 - e); dSum += gj * (o.s - e);
    });
    const v = 1 / vInv, delta = v * dSum, a = Math.log(p.vol * p.vol);
    const f = (x) => { const ex = Math.exp(x); return ex * (delta * delta - phi * phi - v - ex) / (2 * Math.pow(phi * phi + v + ex, 2)) - (x - a) / (TAU * TAU); };
    let A = a, B;
    if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
    else { let k = 1; while (f(a - k * TAU) < 0 && k < 60) k++; B = a - k * TAU; }
    let fA = f(A), fB = f(B), it = 0;
    while (Math.abs(B - A) > 1e-6 && it++ < 100) {
      const C = A + (A - B) * fA / (fB - fA), fC = f(C);
      if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
      B = C; fB = fC;
    }
    const vol = Math.exp(A / 2), phiS = Math.sqrt(phi * phi + vol * vol);
    const phiN = 1 / Math.sqrt(1 / (phiS * phiS) + 1 / v), muN = mu + phiN * phiN * dSum;
    return {r: muN * G_SCALE + G_BASE, rd: Math.max(30, Math.min(350, phiN * G_SCALE)), vol};
  }
  function winProb(ra, rda, rb, rdb) {
    const ph = Math.sqrt(rda * rda + rdb * rdb) / G_SCALE;
    return E((ra - G_BASE) / G_SCALE, (rb - G_BASE) / G_SCALE, ph);
  }

  // Rate every team from sets: [{ts, a, b, w}] where a/b are team keys and w is the winning key.
  // Runs week by week so the result never depends on the order sets arrived in. Returns {teams:{key:{r,rd,vol,peak,hist}}}.
  function rateTeams(sets, opts) {
    const o = opts || {}, histWeeks = o.histWeeks || 12;
    const T = {}, get = (k) => T[k] || (T[k] = {r: G_BASE, rd: 350, vol: 0.06, peak: null, hist: [], n: 0, lastWeek: null});
    const byWeek = new Map();
    sets.slice().sort((x, y) => x.ts - y.ts).forEach(s => {
      const wk = weekStart(s.ts * 1000);
      if (!byWeek.has(wk)) byWeek.set(wk, []);
      byWeek.get(wk).push(s);
    });
    const weeks = Array.from(byWeek.keys()).sort((a, b) => a - b);
    weeks.forEach(wk => {
      const list = byWeek.get(wk), games = {};
      list.forEach(s => {
        const A = get(s.a), B = get(s.b);
        (games[s.a] = games[s.a] || []).push({r: A.r, rd: A.rd, s: s.w === s.a ? 1 : 0});
        (games[s.b] = games[s.b] || []).push({r: B.r, rd: B.rd, s: s.w === s.b ? 1 : 0});
      });
      const next = {};
      Object.keys(games).forEach(k => {
        const t = T[k];
        // Inactive weeks since this team last played widen its uncertainty before this week's games count.
        let p = {r: t.r, rd: t.rd, vol: t.vol};
        if (t.lastWeek != null) { const gap = Math.max(0, Math.round((wk - t.lastWeek) / 604800e3) - 1); for (let i = 0; i < Math.min(gap, 30); i++) p = glickoPeriod(p, []); }
        next[k] = glickoPeriod(p, games[k]);
      });
      Object.keys(next).forEach(k => {
        const t = T[k];
        Object.assign(t, next[k]);
        t.n += games[k].length; t.lastWeek = wk;
        // Peak only counts once the rating has settled a little.
        if (t.rd < 160 && (t.peak == null || t.r > t.peak)) t.peak = t.r;
        t.hist.push([wk, Math.round(t.r)]);
        if (t.hist.length > histWeeks) t.hist.shift();
      });
    });
    return {teams: T, weeks};
  }

  // ---------- tournament data helpers (shared by server and browser) ----------
  // A duo is the two start.gg player ids, sorted. Different partners are always different duos.
  function duoKey(a, b) { const x = [String(a), String(b)].sort(); return x[0] + '-' + x[1]; }

  // Unpacks the compact public payload from /api/ranked into easy objects, with per-team records for a filter.
  function unpack(pub) {
    if (!pub || !Array.isArray(pub.teams)) return null;
    const ev = (pub.events || []).map(e => ({id: e[0], name: e[1], tName: e[2], slug: e[3], ts: e[4], online: !!e[5], na: !!e[6], teams: e[7], prio: e[8] || 0}));
    const teams = pub.teams.map((t, i) => ({i, key: t[0], p1: t[1], p2: t[2], name: t[3], r: t[4], rd: t[5], peak: t[6], hist: t[7] || [], n1: (pub.players || {})[t[1]] || '?', n2: (pub.players || {})[t[2]] || '?',
      agg: t[8] != null ? {w: t[8], l: t[9], ev: t[10], last: t[11], best: t[12]} : null}));
    const sets = (pub.sets || []).map(s => ({ts: s[0], a: s[1], b: s[2], w: s[3], e: s[4], ga: s[5], gb: s[6]}));
    const places = (pub.places || []).map(p => ({e: p[0], t: p[1], place: p[2]}));
    const byKey = {};
    teams.forEach(t => { byKey[t.key] = t; });
    return {meta: pub.meta || {}, events: ev, teams, sets, places, byKey, upcoming: pub.upcoming || [], players: pub.players || {}};
  }

  // Records for every team under a filter: {since, until, online: 'all'|'online'|'offline', na: bool}.
  function teamRecords(U, f) {
    const flt = f || {}, rec = U.teams.map(() => null);
    const evOk = U.events.map(e => (flt.online === 'online' ? e.online : flt.online === 'offline' ? !e.online : true) && (!flt.na || e.na));
    U.sets.forEach(s => {
      if (!evOk[s.e]) return;
      if (flt.since && s.ts < flt.since) return;
      if (flt.until && s.ts >= flt.until) return;
      [[s.a, s.w === 0], [s.b, s.w === 1]].forEach(([t, won]) => {
        const r = rec[t] || (rec[t] = {w: 0, l: 0, gw: 0, gl: 0, events: new Set(), last: 0, form: [], evW: {}, na: 0, nn: 0});
        if (won) r.w++; else r.l++;
        r.events.add(s.e);
        r.last = Math.max(r.last, s.ts);
        r.form.push([s.ts, won ? 1 : 0]);
        const ew = r.evW[s.e] || (r.evW[s.e] = [0, 0]); ew[0] += won ? 1 : 0; ew[1]++;
        if (U.events[s.e].na) r.na++; else r.nn++;
      });
      const ra = rec[s.a], rb = rec[s.b];
      ra.gw += s.ga || 0; ra.gl += s.gb || 0; rb.gw += s.gb || 0; rb.gl += s.ga || 0;
    });
    // All-time with no other filter: use each duo's full record from the server (detailed sets only cover the last year).
    if (!flt.since && !flt.until && (!flt.online || flt.online === 'all') && !flt.na) U.teams.forEach(t => {
      if (!t.agg) return;
      const r = rec[t.i] || (rec[t.i] = {w: 0, l: 0, gw: 0, gl: 0, events: new Set(), last: 0, form: [], evW: {}, na: 0, nn: 0});
      r.w = t.agg.w; r.l = t.agg.l; r.allEvents = t.agg.ev; r.last = Math.max(r.last, t.agg.last); r.best = t.agg.best;
    });
    rec.forEach(r => {
      if (!r) return;
      r.form.sort((a, b) => a[0] - b[0]);
      r.form = r.form.slice(-5).map(x => x[1]);
      r.n = r.w + r.l;
      r.pct = r.n ? r.w / r.n : 0;
      const ev = Object.values(r.evW).filter(x => x[1] >= 2).map(x => x[0] / x[1]);
      r.consistency = ev.length >= 2 ? Math.round(100 * (1 - Math.min(1, stdev(ev) / 0.5))) : null;
      r.eventCount = r.allEvents != null ? r.allEvents : r.events.size;
    });
    return rec;
  }

  // Benchmark = teams with at least minSets sets in the data. Sorted ratings for percentiles and calibration.
  function benchmark(U, minSets) {
    const all = teamRecords(U, {});
    const list = U.teams.filter(t => all[t.i] && all[t.i].n >= (minSets || 5));
    const sorted = list.map(t => t.r).sort((a, b) => a - b);
    const pcts = list.map(t => all[t.i].pct).sort((a, b) => a - b);
    return {list, sorted, pcts, size: list.length, median: sorted.length ? quantile(sorted, 0.5) : null, all};
  }

  // ---------- our duo: Quickplay games -> Estimated Doubles Rating ----------
  const DEFAULTS = {
    thresholdMode: 'provisional', custom: PROVISIONAL.slice(), seasonMonths: 3, minVerified: 10, minSets: 5,
    seasonMode: 'alltime', rankFrom: 'tournament', refresh: 'weekly', qpOffset: 100, swing: 'normal', legacyRanked: true, setBo: 3, afterGame: true, sounds: true, p1: '', p2: '', p1Tag: '', p2Tag: ''
  };
  function settingsOf(s) { return Object.assign({}, DEFAULTS, s || {}); }

  // The Quickplay opponent baseline: Quickplay matchmaking pairs us with teams around our own skill, but the
  // average Quickplay team is weaker than the average bracket team, so the baseline sits qpOffset below the
  // benchmark median (1000 when there's no benchmark yet).
  function qpAnchor(bench, st) { return (bench && bench.median != null ? bench.median : 1000) - (st.qpOffset || 0) * (bench && bench.median != null ? 1 : 0); }

  // ---------- the duo's Elo ladder ----------
  // Replayed from the match log every time (so edits and deletes stay consistent). Rated results:
  //  - Ranked games: every opponent counts as an average Quickplay team rated at the baseline; the stock margin
  //    scales the swing (like World Football Elo uses goal difference). Quick Play games never move the rating.
  //  - Set games against named opponents: a best-of set rated against that opponent's own ladder rating, which
  //    moves too (zero-sum), seeded from their start.gg rating when linked.
  //  - Verified tournament sets: rated against the opponent duo's current Glicko-2 rating, plus a bonus or penalty
  //    for finishing above or below where the ratings say you should have.
  const SWING = {low: 16, normal: 24, high: 32};
  function movMult(n) { n = Math.abs(Number(n) || 0); return n <= 1 ? 1 : n === 2 ? 1.5 : (11 + n) / 8; }
  function expected(r, opp) { return 1 / (1 + Math.pow(10, (opp - r) / 400)); }
  function nameKey(n) { return String(n || '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  // Which queue a logged doubles game belongs to. Games logged before the mode switch existed follow the setting.
  function queueOf(m, st) { return m.rq || (st.legacyRanked === false ? 'quick' : 'ranked'); }

  function ourHistory(matches, st, bench, ver, opts) {
    const o = opts || {};
    const games = (matches || []).filter(m => m && m.mode === 'doubles' && (m.result === 'W' || m.result === 'L')).slice().sort((a, b) => (a.ts - b.ts) || (a.id - b.id));
    const anchor = qpAnchor(bench, st), K = SWING[st.swing] || SWING.normal;
    // rankFrom 'tournament' (the default): only tournament results change the rating: entered results (o.manual),
    // sets marked as played at a tournament (o.tourSets: set id -> tournament name) and any verified sets. It starts at 1000.
    // Other ranked games and sets still count toward rival records. rankFrom 'all': every ranked game and set.
    const tMode = st.rankFrom !== 'all', tour = o.tourSets || {}, start = tMode ? 1000 : anchor;
    // Build the timeline of rated items.
    const items = [], sets = {}, openSets = [];
    games.forEach(m => {
      const q = queueOf(m, st);
      if (q === 'ranked') items.push({kind: 'ranked', ts: m.ts, m});
      else if (q === 'set' && m.set) (sets[m.set] = sets[m.set] || {id: m.set, bo: m.bo || 3, vs: m.vs || '', games: []}).games.push(m);
    });
    Object.values(sets).forEach(S => {
      const need = Math.floor((S.bo || 3) / 2) + 1;
      let w = 0, l = 0, end = null;
      S.games.forEach(m => { if (end) return; if (m.result === 'W') w++; else l++; if (w >= need || l >= need) end = m; });
      S.w = w; S.l = l;
      S.tour = tour[S.id] || '';
      if (end) items.push({kind: 'set', ts: end.ts, m: end, S, won: w > l});
      else openSets.push(S);
    });
    // Tournament results entered by hand (from start.gg or anywhere else): one set each, always a tournament set.
    (o.manual || []).forEach(x => {
      const w = Math.max(0, Number(x.w) || 0), l = Math.max(0, Number(x.l) || 0);
      if (!x || w === l || !x.ts) return;
      const S = {id: x.id, bo: 2 * Math.max(w, l) - 1, vs: x.vs || '', w, l, tour: x.tour || 'Tournament', games: [], manual: true};
      items.push({kind: 'set', ts: x.ts, m: {id: x.id, ts: x.ts, manual: true}, S, won: w > l});
    });
    const vsets = ver && ver.sets ? ver.sets : [];
    const lastOfEvent = {};
    vsets.forEach(v => { if (!lastOfEvent[v.evId] || v.ts > lastOfEvent[v.evId]) lastOfEvent[v.evId] = v.ts; });
    vsets.forEach(v => items.push({kind: 'verified', ts: v.ts * 1000, v}));
    if (ver && ver.events) Object.keys(ver.events).forEach(id => {
      const e = ver.events[id];
      if (lastOfEvent[id] != null && e.place && e.field && e.field.length >= 4) items.push({kind: 'bonus', ts: lastOfEvent[id] * 1000 + 1, e});
    });
    items.sort((a, b) => (a.ts - b.ts) || (a.kind === 'bonus') - (b.kind === 'bonus'));

    const pts = [], seasons = [], rivals = {}, setLog = [];
    // Rivals: everyone you've played by name (ranked games tagged to them, or sets). A new one starts at your
    // current rating (or their linked start.gg duo's rating) and is placed quickly by double swings for 10 results.
    const rival = (key, name) => rivals[key] || (rivals[key] = {name: String(name || 'Unnamed').trim(), r: (o.rivalSeed && o.rivalSeed(key)) || r, n: 0, g: 0, s: 0, ourW: 0, ourL: 0, last: 0, linked: !!(o.rivalSeed && o.rivalSeed(key))});
    let r = start, cur = null, last = null, nRanked = 0, nSet = 0, nVer = 0, placedInSeason = 0;
    const ring = [];
    const finishSeason = () => { if (cur) { cur.last = last; seasons.push(cur); } };
    items.forEach(it => {
      if (tMode && (it.kind === 'ranked' || (it.kind === 'set' && !it.S.tour))) {
        // Not a tournament result: the rival's record counts, nobody's rating moves.
        const won = it.kind === 'set' ? it.won : it.m.result === 'W', S = it.S;
        const key = it.kind === 'set' ? nameKey(S.vs) || 'unnamed' : nameKey(it.m.vs);
        if (!key) return;
        const rv = rival(key, it.kind === 'set' ? S.vs || 'Unnamed' : it.m.vs);
        if (it.kind === 'set') { rv.s++; setLog.push({S, ts: it.ts, won, delta: 0, oppR: rv.r, unrated: true}); } else rv.g++;
        if (won) rv.ourW++; else rv.ourL++; rv.last = it.ts;
        return;
      }
      const sea = periodOf(it.ts, st);
      if (!cur || cur.id !== sea.id) {
        if (cur) { finishSeason(); r = 0.6 * r + 0.4 * start; }
        cur = {...sea, startR: r, games: 0, w: 0, peak: null};
        placedInSeason = 0;
      }
      const placement = it.kind !== 'bonus' && placedInSeason < 10;
      const k = placement ? K * 2 : K;
      let delta = 0, won = null, label = '', diff = 0, oppR = null, extra = {};
      if (it.kind === 'ranked') {
        won = it.m.result === 'W'; diff = won ? (Number(it.m.margin) || 0) : -(Number(it.m.margin) || 0);
        const key = nameKey(it.m.vs);
        if (key) {
          // A game against a named rival is rated against that rival's own rating, and theirs moves the other way.
          const rv = rival(key, it.m.vs), e = expected(r, rv.r), mv = movMult(it.m.margin);
          oppR = rv.r;
          delta = k * mv * ((won ? 1 : 0) - e);
          rv.r += (rv.n < 10 ? K * 2 : K) * mv * ((won ? 0 : 1) - (1 - e));
          rv.n++; rv.g++; if (won) rv.ourW++; else rv.ourL++; rv.last = it.ts;
          label = 'Ranked game vs ' + rv.name; extra = {rival: key};
        } else {
          oppR = anchor;
          delta = k * movMult(it.m.margin) * ((won ? 1 : 0) - expected(r, oppR));
          label = 'Ranked game';
        }
        nRanked++;
      } else if (it.kind === 'set') {
        const S = it.S, key = nameKey(S.vs) || 'unnamed';
        const rv = rival(key, S.vs || 'Unnamed');
        won = it.won; oppR = rv.r;
        const mult = Math.min(S.w, S.l) === 0 ? 1.25 : 1, e = expected(r, rv.r);
        delta = k * 1.5 * mult * ((won ? 1 : 0) - e);
        const kr = rv.n < 10 ? K * 2 : K * 1.5;
        rv.r += kr * mult * ((won ? 0 : 1) - (1 - e));
        rv.n++; rv.s++; if (won) rv.ourW++; else rv.ourL++; rv.last = it.ts;
        label = (S.tour ? 'Tournament set vs ' : 'Set vs ') + (S.vs || 'opponent') + ' ' + S.w + '–' + S.l + (S.tour ? ' · ' + S.tour : '');
        // Tournament sets carry the weight start.gg sets used to (they count toward a High confidence).
        if (S.tour) nVer++; else nSet++;
        extra = {set: S};
        setLog.push({S, ts: it.ts, won, delta: 0, oppR});
      } else if (it.kind === 'verified') {
        const v = it.v; won = v.won; oppR = v.oppR;
        const mult = v.ga != null && v.gb != null && Math.min(v.ga, v.gb) === 0 && Math.max(v.ga, v.gb) >= 2 ? 1.25 : 1;
        delta = k * 1.5 * mult * ((won ? 1 : 0) - expected(r, oppR));
        label = 'Tournament set'; nVer++;
        extra = {v};
      } else {
        const e = it.e, expectPlace = 1 + e.field.filter(x => x > r).length;
        delta = clamp(Math.round(10 * Math.log2(expectPlace / e.place)), -15, 15);
        label = 'Tournament finish ' + e.place + ' (expected ~' + expectPlace + ')';
        extra = {e, expectPlace};
      }
      r += delta;
      if (setLog.length && it.kind === 'set') setLog[setLog.length - 1].delta = delta;
      if (won != null) { ring.push(won ? 1 : 0); if (ring.length > 60) ring.shift(); placedInSeason++; cur.games++; if (won) cur.w++; }
      // Uncertainty: shrinks with rated results (sets and verified sets count more), grows with swingy results.
      const nEff = Math.min(nRanked, 400) + 3 * nSet + 10 * nVer;
      const blocks = [];
      for (let b = 0; b + 10 <= ring.length; b += 10) blocks.push(ring.slice(b, b + 10).reduce((x, y) => x + y, 0) / 10);
      const wv = nVer / (nVer + 15);
      let sig = 30 + 290 / Math.sqrt(1 + nEff / 30) + (blocks.length >= 3 ? stdev(blocks) * 120 : 35) * (1 - wv);
      if (nVer < (st.minVerified || 10)) sig = Math.max(sig, 90);
      const p = {i: pts.length, ts: it.ts, id: it.m ? it.m.id : null, kind: it.kind, label, won, diff, delta, oppR, r, lo: r - sig, hi: r + sig, sig, season: sea.id, vn: nVer, m: it.m || null, ...extra};
      pts.push(p); last = p;
      if (placedInSeason >= 10 && (cur.peak == null || r > cur.peak)) cur.peak = r;
    });
    finishSeason();
    return {pts, seasons, anchor, start, tMode, games, rivals, setLog, openSets, K};
  }

  // Division with a small demotion buffer, so one loss on a boundary doesn't flip the rank back and forth.
  function divisionTrack(pts, divs, buffer) {
    const buf = buffer == null ? 15 : buffer, out = [];
    let curIdx = null, season = null, placed = 0;
    pts.forEach(p => {
      if (p.season !== season) { season = p.season; placed = 0; curIdx = null; }
      if (p.kind !== 'bonus') placed++;
      const raw = divisionOf(p.r, divs).index;
      if (placed < 10) { out.push(null); return; }
      if (curIdx == null) curIdx = raw;
      else if (raw > curIdx) curIdx = raw;
      else if (raw < curIdx && p.r < divs[curIdx].min - buf) curIdx = raw;
      out.push(curIdx);
    });
    return out;
  }

  function confidenceOf(sig, vn, st) {
    const enough = vn >= (st.minVerified || 10);
    if (enough && sig < 90) return {level: 'High', score: 3};
    if (sig < 150) return {level: 'Medium', score: 2};
    return {level: 'Low', score: 1};
  }

  // ---------- ranked achievements ----------
  const ACH = [
    ['first', 'First Rank', 'Finish your placement matches'],
    ['gold', 'Welcome to Gold', 'Reach Gold'],
    ['diamond', 'Diamond Duo', 'Reach Diamond'],
    ['road', 'Road to Elite', 'Reach Master'],
    ['ten', 'Ten Straight Wins', 'Win 10 doubles games in a row'],
    ['w50', 'Fifty Ranked Victories', 'Win 50 ranked doubles games'],
    ['w100', 'Hundred Ranked Victories', 'Win 100 ranked doubles games'],
    ['debut', 'Competitive Debut', 'Play a verified tournament set'],
    ['champs', 'Tournament Champions', 'Win a tracked doubles tournament'],
    ['giant', 'Giant Slayers', 'Beat a verified team rated 150+ above you'],
    ['comeback', 'Comeback Kings', 'Win a verified set after dropping game 1'],
    ['top25', 'Top 25%', 'Verified rating in the top 25% of benchmark teams'],
    ['top10', 'Top 10%', 'Verified rating in the top 10% of benchmark teams'],
    ['top1', 'Top 1%', 'Verified rating in the top 1% of benchmark teams']
  ];

  return {TIERS, PROVISIONAL, CAL_PCT, DEFAULTS, ACH, tierFloors, divisions, divisionOf, rangeLabel, clamp, quantile, mean, stdev, percentileOf,
    etParts, etToUtc, weekStart, weekKey, lastUpdateSlot, seasonOf, periodOf, glickoPeriod, winProb, rateTeams, duoKey, unpack, teamRecords, benchmark,
    settingsOf, qpAnchor, ourHistory, movMult, expected, nameKey, queueOf, SWING, divisionTrack, confidenceOf, G_BASE};
});
