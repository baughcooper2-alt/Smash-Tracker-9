// Ranked doubles data: collects real Smash Ultimate doubles results from the start.gg API, rates every duo with
// Glicko-2 and serves the leaderboard to the tracker. The start.gg key never leaves the server.
//
// Environment variables (Vercel → Settings → Environment Variables):
//   STARTGG_API_KEY            start.gg developer token (start.gg → profile → Developer Settings)
//   SUPABASE_URL               same project as cloud sync
//   SUPABASE_SERVICE_ROLE_KEY  server-only key (or SUPABASE_SECRET_KEY); the results go in a private Storage bucket
//                              called "ranked" that the function creates itself. Never sent to browsers.
//   CRON_SECRET                optional; Vercel sends it with the Monday cron call
//   RANKED_LOOKBACK_DAYS       optional, how far back the first collection goes (default 120)
//   RANKED_MIN_TEAMS           optional, smallest event collected automatically (default 8 teams)
//
// GET  /api/ranked                       → the public leaderboard payload
// GET  /api/ranked?cron=1                → Monday 6:00 AM ET update (from vercel.json)
// POST /api/ranked {action:'refresh'}    → update if due (or {force:true} for the manual button)
// POST /api/ranked {action:'link', slug} → add one start.gg event (or every doubles event of a tournament)
// POST /api/ranked {action:'player', slug} → look up a start.gg player id from a profile link or user slug
'use strict';
const crypto = require('crypto');
const C = require('../ranked-core.js');

const SSBU = 1386;
const PRIORITY = ['Midnight Mashers', 'Fusion Academy', 'Doubles With Marquito'];
const BUDGET_MS = Number(process.env.RANKED_BUDGET_MS) || 40000;
const PUBLIC_DAYS = 365;      // sets and placements sent to browsers (all-time records and ratings use everything)
const SSBU_LAUNCH = Math.floor(Date.parse('2018-12-01T00:00:00Z') / 1000);
const BACKFILL_FLOOR = Math.floor(Date.parse(process.env.RANKED_BACKFILL_FROM || '2018-12-01') / 1000) || SSBU_LAUNCH;
const BACKFILL_STEP = 30 * 86400;
const BUCKET = 'ranked';
const NA_COUNTRIES = ['US', 'CA', 'MX', 'PR'];
const SOUTH_AMERICA_TZ = /America\/(Sao_Paulo|Argentina|Buenos_Aires|Santiago|Bogota|Lima|Caracas|La_Paz|Montevideo|Asuncion|Guayaquil|Cayenne|Paramaribo|Guyana|Fortaleza|Recife|Belem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Boa_Vista|Rio_Branco|Araguaina|Maceio|Bahia|Santarem|Noronha|Punta_Arenas)/;

const env = process.env;
const LOOKBACK_DAYS = Number(env.RANKED_LOOKBACK_DAYS) || 120;
const MIN_TEAMS = Number(env.RANKED_MIN_TEAMS) || 8;

// ---------- storage: one Supabase table, three rows (raw results, public payload, run lock) ----------
function store() {
  if (env.RANKED_LOCAL_STORE) {
    // Local testing only: a folder of JSON files instead of Supabase.
    const fs = require('fs'), path = require('path');
    return {
      ok: true,
      get: async (id) => { try { return JSON.parse(fs.readFileSync(path.join(env.RANKED_LOCAL_STORE, id + '.json'), 'utf8')); } catch (e) { return null; } },
      put: async (id, data) => { fs.mkdirSync(env.RANKED_LOCAL_STORE, {recursive: true}); fs.writeFileSync(path.join(env.RANKED_LOCAL_STORE, id + '.json'), JSON.stringify(data)); }
    };
  }
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '';
  if (!url || !key) return {ok: false, get: async () => null, put: async () => { throw new Error('Supabase service key not set'); }};
  // A private Supabase Storage bucket the function creates itself, so there is nothing to set up by hand.
  // New-style secret keys (sb_secret_…) go in the apikey header only; legacy service_role JWTs in both.
  const auth = /^sb_/.test(key) ? {apikey: key} : {apikey: key, Authorization: 'Bearer ' + key};
  const obj = (id) => url + '/storage/v1/object/' + BUCKET + '/' + encodeURIComponent(id) + '.json';
  let bucketReady = false;
  const ensureBucket = async () => {
    if (bucketReady) return;
    const r = await fetch(url + '/storage/v1/bucket', {method: 'POST', headers: {...auth, 'Content-Type': 'application/json'}, body: JSON.stringify({id: BUCKET, name: BUCKET, public: false})});
    const t = r.ok ? '' : await r.text();
    if (!r.ok && !/already exists|Duplicate|409/i.test(t + r.status)) throw new Error('Could not create the ranked storage bucket (' + r.status + '): ' + t.slice(0, 120));
    bucketReady = true;
  };
  return {
    ok: true,
    get: async (id) => {
      // Storage serves files through a cache; a unique query string makes every read fresh.
      const r = await fetch(obj(id) + '?fresh=' + Date.now() + Math.random().toString(36).slice(2), {headers: {...auth, 'cache-control': 'no-cache'}, cache: 'no-store'});
      if (r.ok) return await r.json();
      const t = await r.text();
      if (r.status === 404 || r.status === 400 && /not.?found|Bucket not found/i.test(t)) return null;
      throw new Error('Storage read failed (' + r.status + '): ' + t.slice(0, 120));
    },
    put: async (id, data) => {
      await ensureBucket();
      const r = await fetch(obj(id), {method: 'POST', headers: {...auth, 'Content-Type': 'application/json', 'x-upsert': 'true', 'cache-control': 'max-age=0'}, body: JSON.stringify(data)});
      if (!r.ok) throw new Error('Storage write failed (' + r.status + '): ' + (await r.text()).slice(0, 120));
    }
  };
}

// ---------- start.gg ----------
function sgKey() { return env.STARTGG_API_KEY || env.STARTGG_TOKEN || ''; }
let lastCall = 0, calls = 0, hardStop = Infinity;
// Every wait and request must end before the run's hard stop: Vercel kills a function at maxDuration (60 s),
// and a run killed mid-wait saves nothing and never hands on to the next run.
function stopped() { const e = new Error('start.gg rate limit'); e.rateLimited = true; return e; }
async function gql(query, variables) {
  // start.gg allows 80 requests a minute; stay under it.
  const wait = lastCall + 1100 - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  for (let attempt = 0; attempt < 3; attempt++) {
    const room = hardStop - Date.now();
    if (room < 4000) throw stopped();
    lastCall = Date.now(); calls++;
    let r;
    try { r = await fetch('https://api.start.gg/gql/alpha', {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + sgKey()}, body: JSON.stringify({query, variables}), signal: AbortSignal.timeout(Math.min(25000, room - 2000))}); }
    catch (e) { if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw stopped(); throw e; }
    if (r.status === 429 || (r.status >= 500 && attempt < 2)) {
      const pause = (r.status === 429 ? 8000 : 3000) * (attempt + 1);
      if (Date.now() + pause > hardStop - 4000) throw stopped();
      await new Promise(res => setTimeout(res, pause)); continue;
    }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error('start.gg API error ' + r.status + (j && j.message ? ': ' + j.message : ''));
    if (j.errors && !j.data) throw new Error('start.gg: ' + (j.errors[0] && j.errors[0].message || 'query failed'));
    if (j.errors && /complexity/i.test(JSON.stringify(j.errors))) throw new Error('start.gg: query too complex');
    return j.data;
  }
  const e = new Error('start.gg rate limit'); e.rateLimited = true; throw e;
}

const Q_TOURNAMENTS = `query($p:Int,$f:TournamentPageFilter,$s:String){ tournaments(query:{page:$p,perPage:20,sortBy:$s,filter:$f}){ pageInfo{totalPages}
  nodes{ id name slug startAt endAt isOnline countryCode timezone registrationClosesAt isRegistrationOpen url(relative:false)
    events(filter:{videogameId:[${SSBU}]}){ id name slug type numEntrants state isOnline startAt entryFee teamRosterSize{minPlayers maxPlayers} } } } }`;
const Q_SETS = `query($id:ID,$p:Int){ event(id:$id){ id sets(page:$p,perPage:30,sortType:STANDARD,filters:{state:[3]}){ pageInfo{totalPages}
  nodes{ id completedAt winnerId displayScore slots{ entrant{ id name participants{ player{ id gamerTag } } } standing{ stats{ score{ value } } } }
    games{ winnerId } } } } }`;
const Q_STANDINGS = `query($id:ID,$p:Int){ event(id:$id){ standings(query:{page:$p,perPage:100}){ pageInfo{totalPages} nodes{ placement entrant{ id participants{ player{ id } } } } } } }`;
const Q_EVENT = `query($slug:String){ event(slug:$slug){ id name slug type numEntrants state isOnline startAt teamRosterSize{maxPlayers} videogame{id}
  tournament{ id name slug isOnline countryCode timezone startAt } } }`;
const Q_TOURNAMENT = `query($slug:String){ tournament(slug:$slug){ id name slug startAt isOnline countryCode timezone
  events(filter:{videogameId:[${SSBU}]}){ id name slug type numEntrants state isOnline startAt teamRosterSize{maxPlayers} } } }`;
const Q_PLAYER = `query($slug:String){ user(slug:$slug){ player{ id gamerTag } } }`;
const Q_PLAYER_ID = `query($id:ID!){ player(id:$id){ id gamerTag } }`;

function isDoubles(e) {
  const rs = e.teamRosterSize;
  if (rs && rs.maxPlayers === 2) return true;
  return e.type === 5 && !rs && /doub|dubs|2v2|duo|dobles|duplas|teams/i.test(e.name || '');
}
function prioOf(name) { const n = (name || '').toLowerCase(); return PRIORITY.some(p => n.includes(p.toLowerCase())) ? 2 : 0; }
function isNA(t) {
  if (t.countryCode) return NA_COUNTRIES.includes(t.countryCode);
  return !!(t.timezone && /^America\//.test(t.timezone) && !SOUTH_AMERICA_TZ.test(t.timezone));
}
function eventRecord(t, e) {
  const online = e.isOnline != null ? !!e.isOnline : !!t.isOnline;
  return {id: e.id, name: e.name, tName: t.name, slug: e.slug || (t.slug + '/event/'), ts: e.startAt || t.startAt, online, na: isNA(t), teams: e.numEntrants || 0, prio: prioOf(t.name) + (isNA(t) ? 1 : 0)};
}

// ---------- refresh pipeline ----------
async function refresh(st, raw, opts, deadline) {
  const now = Math.floor(Date.now() / 1000);
  raw.queue = raw.queue || []; raw.done = raw.done || {}; raw.events = raw.events || {}; raw.sets = raw.sets || [];
  raw.players = raw.players || {}; raw.names = raw.names || {}; raw.places = raw.places || []; raw.snaps = raw.snaps || [];
  // A new update window: discover everything since the last one (with a few days' overlap for late results).
  // Restarts only for a new Monday slot (or a manual refresh once the last scan finished), never mid-scan.
  if (!raw.disc || (opts.slot && raw.disc.slot !== opts.slot && raw.disc.done) || (opts.force && raw.disc.done) || (opts.slot && raw.disc.slot == null)) {
    const from = raw.discoveredTo ? raw.discoveredTo - 3 * 86400 : now - LOOKBACK_DAYS * 86400;
    raw.disc = {from, to: now, page: 1, prio: 0, upcoming: 1, upList: [], slot: opts.slot || null, done: false};
    if (!raw.firstFrom) raw.firstFrom = from;
  }
  const left = () => deadline - Date.now();
  const enqueue = (t, e, back) => {
    if (!isDoubles(e) || raw.done[e.id] || raw.queue.some(q => q.id === e.id)) return;
    if (e.state && e.state !== 'COMPLETED') return;
    const rec = eventRecord(t, e);
    if (rec.teams < MIN_TEAMS && !rec.prio) return;
    raw.events[e.id] = rec;
    raw.queue.push({id: e.id, prio: rec.prio, teams: rec.teams, ...(back ? {back: true} : {})});
  };
  // 1. Priority series by name, then every Smash Ultimate tournament in the window.
  const d = raw.disc;
  while (d.prio < PRIORITY.length && left() > 20000) {
    const data = await gql(Q_TOURNAMENTS, {p: 1, s: 'startAt desc', f: {past: true, videogameIds: [SSBU], name: PRIORITY[d.prio], afterDate: d.from, beforeDate: d.to}});
    ((data.tournaments || {}).nodes || []).forEach(t => (t.events || []).forEach(e => enqueue(t, e)));
    d.prio++;
  }
  // start.gg sometimes won't serve a deep page (it answers null). Then the search restarts just below the oldest
  // tournament already seen, so nothing in between is skipped.
  while (d.page && left() > 20000) {
    const data = await gql(Q_TOURNAMENTS, {p: d.page, s: 'startAt desc', f: {past: true, videogameIds: [SSBU], afterDate: d.from, beforeDate: d.upper || d.to}});
    const T = data.tournaments;
    if (!T) {
      if (d.minSeen && d.minSeen > d.from && d.minSeen < (d.upper || d.to) && (d.restarts = (d.restarts || 0) + 1) < 50) { d.upper = d.minSeen + 1; d.page = 1; continue; }
      d.page = 0; break;
    }
    const nodes = T.nodes || [];
    nodes.forEach(t => { if (t.startAt) d.minSeen = Math.min(d.minSeen || Infinity, t.startAt); (t.events || []).forEach(e => enqueue(t, e)); });
    d.page = nodes.length && d.page < ((T.pageInfo || {}).totalPages || 0) ? d.page + 1 : 0;
  }
  // 2. Upcoming doubles events for the calendar (next 60 days).
  while (d.upcoming && left() > 20000) {
    const data = await gql(Q_TOURNAMENTS, {p: d.upcoming, s: 'startAt asc', f: {upcoming: true, videogameIds: [SSBU], afterDate: now - 3600, beforeDate: now + 45 * 86400}});
    const T = data.tournaments || {nodes: [], pageInfo: {}}, nodes = T.nodes || [];
    nodes.forEach(t => (t.events || []).forEach(e => {
      if (!isDoubles(e)) return;
      d.upList.push({id: e.id, tid: t.id, name: t.name, event: e.name, url: t.url || ('https://www.start.gg/' + t.slug), slug: e.slug, start: e.startAt || t.startAt,
        regClose: t.registrationClosesAt || null, regOpen: !!t.isRegistrationOpen, online: e.isOnline != null ? !!e.isOnline : !!t.isOnline, na: isNA(t),
        fee: e.entryFee != null ? e.entryFee : null, teams: e.numEntrants || 0, prio: prioOf(t.name)});
    }));
    d.upcoming = nodes.length && d.upcoming < Math.min(20, (T.pageInfo || {}).totalPages || 0) ? d.upcoming + 1 : 0;
  }
  if (d.upcoming === 0 && !d.upDone) {
    // The generic scan only reaches the next week or so; name searches find doubles further out.
    d.upNames = d.upNames || 0;
    const names = PRIORITY.concat(['Doubles', 'Dubs', '2v2']);
    while (d.upNames < names.length) {
      if (left() < 20000) return raw;
      const name = names[d.upNames++];
      const data = await gql(Q_TOURNAMENTS, {p: 1, s: 'startAt asc', f: {upcoming: true, videogameIds: [SSBU], name, afterDate: now - 3600, beforeDate: now + 60 * 86400}});
      ((data.tournaments || {}).nodes || []).forEach(t => (t.events || []).forEach(e => {
        if (!isDoubles(e) || d.upList.some(u => u.id === e.id)) return;
        d.upList.push({id: e.id, tid: t.id, name: t.name, event: e.name, url: t.url || ('https://www.start.gg/' + t.slug), slug: e.slug, start: e.startAt || t.startAt,
          regClose: t.registrationClosesAt || null, regOpen: !!t.isRegistrationOpen, online: e.isOnline != null ? !!e.isOnline : !!t.isOnline, na: isNA(t),
          fee: e.entryFee != null ? e.entryFee : null, teams: e.numEntrants || 0, prio: prioOf(t.name)});
      }));
    }
    d.upDone = true;
    raw.upcoming = d.upList.filter(u => (u.start || 0) >= now - 86400 && (u.start || 0) <= now + 60 * 86400).sort((a, b) => (b.prio - a.prio) || (b.na - a.na) || (b.teams - a.teams) || (a.start - b.start)).slice(0, 80).sort((a, b) => a.start - b.start);
  }
  if (!d.page && d.prio >= PRIORITY.length && d.upDone && !d.done) { raw.discoveredTo = d.to; d.done = true; d.upper = null; d.minSeen = null; }
  // 3. Results: linked events first, then the priority series, North America, then the biggest events.
  raw.queue.sort((a, b) => ((a.back ? 1 : 0) - (b.back ? 1 : 0)) || ((b.linked ? 10 : 0) + b.prio - (a.linked ? 10 : 0) - a.prio) || (b.teams - a.teams));
  while (raw.queue.length && left() > 12000) {
    const q = raw.queue[0];
    await collectEvent(raw, q, deadline);
    if (q.page === -1) { raw.queue.shift(); raw.done[q.id] = now; }
  }
  // 4. All-time backfill: once everything current is in, walk back a month at a time to Smash Ultimate's launch,
  //    newest first. Each month's events are collected before the next month is searched.
  if (d.done && !raw.queue.length) {
    const b = raw.back || (raw.back = {to: raw.firstFrom || d.from, page: 1, finished: false});
    // Search and collect in turns until this run's time is up (most pages of a month hold no doubles events).
    while ((!b.finished || raw.queue.length) && left() > 20000) {
    while (!b.finished && !raw.queue.length && left() > 20000) {
      const from = Math.max(BACKFILL_FLOOR, b.to - BACKFILL_STEP), upper = b.upper || b.to;
      const data = await gql(Q_TOURNAMENTS, {p: b.page, s: 'startAt desc', f: {past: true, videogameIds: [SSBU], afterDate: from, beforeDate: upper}});
      const T = data.tournaments;
      if (!T && b.minSeen && b.minSeen > from && b.minSeen < upper) { b.upper = b.minSeen + 1; b.page = 1; continue; }
      const nodes = (T && T.nodes) || [];
      nodes.forEach(t => { if (t.startAt) b.minSeen = Math.min(b.minSeen || Infinity, t.startAt); (t.events || []).forEach(e => enqueue(t, e, true)); });
      if (T && nodes.length && b.page < ((T.pageInfo || {}).totalPages || 0)) b.page++;
      else { b.to = from; b.page = 1; b.upper = null; b.minSeen = null; if (from <= BACKFILL_FLOOR) b.finished = true; }
    }
    while (raw.queue.length && left() > 12000) {
      const q = raw.queue[0];
      await collectEvent(raw, q, deadline);
      if (q.page === -1) { raw.queue.shift(); raw.done[q.id] = now; }
    }
    }
  }
  return raw;
}

function teamOf(entrant) {
  const ps = (entrant && entrant.participants || []).map(p => p.player && p.player.id).filter(Boolean);
  return ps.length === 2 && ps[0] !== ps[1] ? C.duoKey(ps[0], ps[1]) : null;
}
async function collectEvent(raw, q, deadline) {
  q.page = q.page || 1;
  while (q.page > 0 && deadline - Date.now() > 8000) {
    const data = await gql(Q_SETS, {id: q.id, p: q.page});
    const ev = data.event;
    if (!ev) { q.page = -1; return; }
    const S = ev.sets || {nodes: [], pageInfo: {totalPages: 0}}, info = raw.events[q.id] || {ts: 0};
    (S.nodes || []).forEach(s => {
      if (!s.slots || s.slots.length !== 2 || !s.winnerId) return;
      if (/DQ/i.test(s.displayScore || '')) return;
      const sc = s.slots.map(x => x.standing && x.standing.stats && x.standing.stats.score ? x.standing.stats.score.value : null);
      if (sc.some(v => v != null && v < 0)) return;
      const ka = teamOf(s.slots[0].entrant), kb = teamOf(s.slots[1].entrant);
      if (!ka || !kb || ka === kb) return;
      const ea = s.slots[0].entrant.id, eb = s.slots[1].entrant.id;
      const w = s.winnerId === ea ? 0 : s.winnerId === eb ? 1 : -1;
      if (w < 0) return;
      let ga = sc[0], gb = sc[1];
      if (ga == null || gb == null) { ga = (s.games || []).filter(x => x.winnerId === ea).length; gb = (s.games || []).filter(x => x.winnerId === eb).length; }
      // Some brackets report only the winner (e.g. "W - L"); the set still counts, the game score doesn't.
      if (!(ga >= 0) || !(gb >= 0)) { ga = 0; gb = 0; }
      const first = (s.games || [])[0], g1 = first ? (first.winnerId === ea ? 0 : first.winnerId === eb ? 1 : -1) : -1;
      const ts = s.completedAt || info.ts;
      raw.sets.push([ts, ka, kb, w, q.id, ga, gb, g1, s.id]);
      [s.slots[0].entrant, s.slots[1].entrant].forEach((en, i) => {
        (en.participants || []).forEach(p => { if (p.player) raw.players[p.player.id] = p.player.gamerTag; });
        const k = i ? kb : ka, prev = raw.names[k];
        if (!prev || prev[1] <= ts) raw.names[k] = [en.name, ts];
      });
    });
    q.page = S.nodes && S.nodes.length && q.page < (S.pageInfo.totalPages || 0) ? q.page + 1 : 0;
  }
  if (q.page !== 0) return;
  // Final placements.
  let p = 1;
  while (p && deadline - Date.now() > 4000) {
    const data = await gql(Q_STANDINGS, {id: q.id, p});
    const St = data.event && data.event.standings;
    if (!St) break;
    (St.nodes || []).forEach(n => { const k = teamOf(n.entrant); if (k) raw.places.push([q.id, k, n.placement]); });
    p = St.nodes && St.nodes.length && p < (St.pageInfo.totalPages || 0) ? p + 1 : 0;
  }
  q.page = -1;
}

// ---------- public payload ----------
function buildPublic(raw, meta) {
  const now = Math.floor(Date.now() / 1000), cut = now - PUBLIC_DAYS * 86400;
  // Everything collected is kept for all-time ratings and records; only duplicates are dropped
  // (an event collected twice keeps one copy of each set).
  const seen = new Set();
  raw.sets = raw.sets.filter(s => !seen.has(s[8]) && seen.add(s[8]));
  const allEv = new Set(raw.sets.map(s => s[4]));
  const pSeen = new Set();
  raw.places = raw.places.filter(p => { const k = p[0] + '|' + p[1]; if (pSeen.has(k) || !allEv.has(p[0])) return false; pSeen.add(k); return true; });
  Object.keys(raw.events).forEach(id => { if (!allEv.has(Number(id)) && !raw.queue.some(q => String(q.id) === id)) delete raw.events[id]; });
  const rated = C.rateTeams(raw.sets.map(s => ({ts: s[0], a: s[1], b: s[2], w: s[3] === 0 ? s[1] : s[2]})), {histWeeks: 12});
  // All-time record per duo: wins, losses, events, last set, best finish.
  const agg = {};
  const A = (k) => agg[k] || (agg[k] = {w: 0, l: 0, ev: new Set(), last: 0, best: null});
  raw.sets.forEach(s => { const a = A(s[1]), b = A(s[2]); if (s[3] === 0) { a.w++; b.l++; } else { b.w++; a.l++; } a.ev.add(s[4]); b.ev.add(s[4]); a.last = Math.max(a.last, s[0]); b.last = Math.max(b.last, s[0]); });
  raw.places.forEach(p => { const a = agg[p[1]]; if (a && (a.best == null || p[2] < a.best)) a.best = p[2]; });
  // Browsers get recent sets in detail (for 30/90-day, online/offline and region filters) and every duo that
  // played recently or has 5+ sets all-time.
  const recent = raw.sets.filter(s => s[0] >= cut);
  const active = new Set(); recent.forEach(s => { active.add(s[1]); active.add(s[2]); });
  const keys = Object.keys(rated.teams).filter(k => active.has(k) || (agg[k] && agg[k].w + agg[k].l >= 5)), idx = {};
  keys.forEach((k, i) => { idx[k] = i; });
  const pubSets = recent.filter(s => idx[s[1]] != null && idx[s[2]] != null);
  const usedEv = new Set(pubSets.map(s => s[4]));
  const evIds = Array.from(usedEv), evIdx = {};
  evIds.forEach((id, i) => { evIdx[id] = i; });
  const players = {};
  const teams = keys.map(k => {
    const t = rated.teams[k], [p1, p2] = k.split('-'), g = agg[k] || {w: 0, l: 0, ev: new Set(), last: 0, best: null};
    players[p1] = raw.players[p1] || '?'; players[p2] = raw.players[p2] || '?';
    return [k, p1, p2, (raw.names[k] || [''])[0], Math.round(t.r), Math.round(t.rd), t.peak == null ? null : Math.round(t.peak), t.hist.map(h => [Math.round(h[0] / 1000), h[1]]),
      g.w, g.l, g.ev.size, g.last, g.best];
  });
  const events = evIds.map(id => { const e = raw.events[id] || {}; return [id, e.name || '', e.tName || '', e.slug || '', e.ts || 0, e.online ? 1 : 0, e.na ? 1 : 0, e.teams || 0, e.prio || 0]; });
  const sets = pubSets.map(s => [s[0], idx[s[1]], idx[s[2]], s[3], evIdx[s[4]], s[5], s[6], s[7]]);
  const places = raw.places.filter(p => idx[p[1]] != null && evIdx[p[0]] != null).map(p => [evIdx[p[0]], idx[p[1]], p[2]]);
  const tournaments = new Set(Array.from(allEv).map(id => (raw.events[id] || {}).tName)).size;
  const oldest = raw.sets.reduce((m, s) => Math.min(m, s[0]), Infinity);
  const b = raw.back || null;
  return {meta: {...meta, tournaments, events: allEv.size, teams: Object.keys(rated.teams).length, sets: raw.sets.length, queue: raw.queue.length,
    publicDays: PUBLIC_DAYS, oldest: isFinite(oldest) ? oldest * 1000 : null,
    backfill: b ? {to: b.to * 1000, finished: !!b.finished, floor: BACKFILL_FLOOR * 1000} : null,
    discovering: !!(raw.disc && !raw.disc.done), lookbackDays: LOOKBACK_DAYS, minTeams: MIN_TEAMS,
    priority: PRIORITY, snaps: (raw.snaps || []).slice(-26)}, teams, players, events, sets, places, upcoming: raw.upcoming || []};
}

// ---------- handler ----------
// A backfill run that hasn't been heard from for 3 minutes has stalled and may be restarted.
function recentRun(meta) { return meta.lastRunAt && Date.now() - meta.lastRunAt < 180e3; }
// Vercel's waitUntil (what @vercel/functions uses under the hood): keeps the function running after the response.
function waitUntil(promise) {
  try {
    const ctx = globalThis[Symbol.for('@vercel/request-context')];
    const c = ctx && typeof ctx.get === 'function' ? ctx.get() : null;
    if (c && typeof c.waitUntil === 'function') { c.waitUntil(promise); return true; }
  } catch (e) {}
  return false;
}
function send(res, code, obj, cache) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', cache || 'no-store');
  res.end(JSON.stringify(obj));
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  return await new Promise(resolve => {
    let b = ''; req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

async function runUpdate(S, req, opts) {
  const started = Date.now(), deadline = started + BUDGET_MS;
  const lock = await S.get('lock');
  if (lock && lock.until > Date.now() && lock.token !== opts.token && !(opts.prev && lock.token === opts.prev)) return {status: 'busy'};
  const token = opts.token || crypto.randomBytes(12).toString('hex');
  await S.put('lock', {until: Date.now() + BUDGET_MS + 15000, token});
  let raw = (await S.get('raw')) || {}, pub = await S.get('public'), error = null;
  const prevMeta = (pub && pub.meta) || {};
  calls = 0; hardStop = deadline;
  try {
    if (opts.link) await linkEvent(raw, opts.link);
    await refresh(null, raw, {slot: opts.slot, force: opts.force}, deadline);
  } catch (e) {
    // Hitting start.gg's rate limit just ends this run early; the next run carries on where it stopped.
    if (!(e && e.rateLimited)) error = String(e && e.message || e);
  }
  // Current results (this week's window) decide the status; the all-time backfill runs on in the background.
  const mainBusy = !!((raw.queue || []).some(q => !q.back) || (raw.disc && !raw.disc.done));
  const backBusy = !!(raw.disc && raw.disc.done && !(raw.back && raw.back.finished));
  const busy = mainBusy || backBusy;
  const nowMs = Date.now();
  // Weekly leaderboard snapshot once a full update has finished.
  if (!mainBusy && !error && opts.slot && !(raw.snaps || []).some(x => x.slot === opts.slot && x.at > nowMs - 6 * 3600e3)) {
    raw.snaps = (raw.snaps || []).filter(x => x.slot !== opts.slot);
    const tmp = buildPublic(raw, {});
    const U = C.unpack(tmp), B = C.benchmark(U, 5);
    raw.snaps.push({slot: opts.slot, at: nowMs, teams: U.teams.length, bench: B.size, median: B.median == null ? null : Math.round(B.median),
      p75: B.sorted.length ? Math.round(C.quantile(B.sorted, 0.75)) : null, p90: B.sorted.length ? Math.round(C.quantile(B.sorted, 0.9)) : null,
      top: B.list.slice().sort((a, b) => b.r - a.r).slice(0, 10).map(t => [t.key, t.r])});
  }
  const meta = {
    status: error ? 'error' : mainBusy ? 'collecting' : 'ok', backfilling: backBusy,
    error: error || null, errorAt: error ? nowMs : null,
    refreshedAt: error ? (prevMeta.refreshedAt || null) : (mainBusy ? (prevMeta.refreshedAt || null) : nowMs),
    slot: mainBusy || error ? (prevMeta.slot || null) : (opts.slot || prevMeta.slot || null),
    lastRunAt: nowMs, apiCalls: calls, apiOk: !error, collectingSince: mainBusy ? (prevMeta.collectingSince || started) : null
  };
  // Save what was collected first, then hand on, then rebuild the public payload: rebuilding takes longer as the
  // data grows, and a run that hit Vercel's 60-second cut-off before handing on used to end the whole chain.
  await S.put('raw', raw);
  // Large collections take many runs; hand the rest to a fresh invocation. The lock goes straight to the next
  // run's token (no release in between, which a lagging storage read could hand to the next run instead).
  const chain = busy && !error && (opts.hop || 0) < 1500 && req && req.headers && req.headers.host;
  if (chain) {
    const proto = req.headers['x-forwarded-proto'] || 'https', next = crypto.randomBytes(12).toString('hex');
    await S.put('lock', {until: Date.now() + 20000, token: next});
    // The next invocation answers at once and keeps working in the background, so this one only waits for that answer.
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), Math.max(3000, Math.min(10000, started + 50000 - Date.now())));
    try { await fetch(proto + '://' + req.headers.host + '/api/ranked', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'continue', token: next, prev: token, hop: (opts.hop || 0) + 1, slot: opts.slot}), signal: ctl.signal}); } catch (e) {}
    clearTimeout(timer);
  }
  // While only the backfill is running, the full rebuild happens every few runs; in between, just the status.
  const rebuild = !chain || mainBusy || !pub || (opts.hop || 0) % 4 === 0;
  if (!raw.sets && pub) {
    // Nothing collected (key missing or API down): keep the last payload, only the status changes.
    pub.meta = {...pub.meta, ...meta, refreshedAt: prevMeta.refreshedAt || null};
  } else if (rebuild) pub = buildPublic(raw, meta);
  else pub.meta = {...pub.meta, ...meta, queue: (raw.queue || []).length};
  await S.put('public', pub);
  if (!chain) await S.put('lock', {until: 0, token: ''});
  return {status: meta.status, meta: pub.meta};
}

async function linkEvent(raw, slug) {
  const clean = String(slug || '').trim().replace(/^https?:\/\/(www\.)?(start\.gg|smash\.gg)\//i, '').replace(/\/(overview|standings|brackets).*$/, '').replace(/\/+$/, '');
  if (!/^tournament\/[\w-]+(\/event\/[\w-]+)?$/i.test(clean)) throw new Error('Paste a start.gg tournament or event link');
  raw.queue = raw.queue || []; raw.events = raw.events || {}; raw.done = raw.done || {};
  const add = (t, e) => {
    if (!isDoubles(e)) return 0;
    raw.events[e.id] = eventRecord(t, e);
    delete raw.done[e.id];
    raw.queue = raw.queue.filter(q => q.id !== e.id);
    raw.queue.unshift({id: e.id, prio: 9, teams: e.numEntrants || 0, linked: true});
    return 1;
  };
  let n = 0;
  if (/\/event\//.test(clean)) {
    const d = await gql(Q_EVENT, {slug: clean});
    if (!d.event) throw new Error('Event not found on start.gg');
    if (d.event.videogame && d.event.videogame.id !== SSBU) throw new Error('That event is not Smash Ultimate');
    n = add(d.event.tournament, d.event);
  } else {
    const d = await gql(Q_TOURNAMENT, {slug: clean});
    if (!d.tournament) throw new Error('Tournament not found on start.gg');
    (d.tournament.events || []).forEach(e => { n += add(d.tournament, e); });
  }
  if (!n) throw new Error('No Smash Ultimate doubles event found there');
}

module.exports = async (req, res) => {
  const S = store();
  try {
    const url = new URL(req.url, 'http://x'), q = url.searchParams;
    if (req.method === 'GET' && !q.get('cron')) {
      let pub = null, storeErr = null;
      try { pub = await S.get('public'); } catch (e) { storeErr = String(e && e.message || e); }
      const missing = [];
      if (!sgKey()) missing.push('STARTGG_API_KEY');
      if (!S.ok) missing.push('SUPABASE_SERVICE_ROLE_KEY');
      if (pub) return send(res, 200, {...pub, meta: {...pub.meta, missing}}, 'public, max-age=60, s-maxage=300');
      return send(res, 200, {meta: {status: missing.length ? 'setup' : storeErr ? 'error' : 'empty', missing, error: storeErr}, teams: [], sets: [], events: [], places: [], players: {}, upcoming: []}, 'no-store');
    }
    if (!sgKey() || !S.ok) return send(res, 503, {error: 'Ranked data is not set up: add STARTGG_API_KEY and SUPABASE_SERVICE_ROLE_KEY in Vercel, then redeploy.'});
    const slot = Math.floor(C.lastUpdateSlot(Date.now()));
    const pub = await S.get('public'), meta = (pub && pub.meta) || {};
    const due = !meta.slot || meta.slot < slot;
    if (req.method === 'GET') {
      // Vercel cron. Runs at 10:00 and 11:00 UTC on Mondays; only the one that lands after 6:00 AM ET does any work.
      if (env.CRON_SECRET && req.headers.authorization !== 'Bearer ' + env.CRON_SECRET) return send(res, 401, {error: 'unauthorized'});
      if (!due && !meta.queue && !meta.backfilling) return send(res, 200, {status: 'up to date'});
      return send(res, 200, await runUpdate(S, req, {slot}));
    }
    if (req.method !== 'POST') return send(res, 405, {error: 'method not allowed'});
    const body = await readBody(req), action = body.action || 'refresh';
    if (action === 'player') {
      const raw = String(body.slug || '').trim().replace(/^https?:\/\/(www\.)?(start\.gg|smash\.gg)\//i, '').replace(/\/+$/, '');
      if (/^\d+$/.test(raw)) { const d = await gql(Q_PLAYER_ID, {id: raw}); return send(res, d.player ? 200 : 404, d.player ? {id: String(d.player.id), tag: d.player.gamerTag} : {error: 'Player not found'}); }
      const m = raw.match(/^(?:user\/)?([0-9a-f]{6,12})(?:\/.*)?$/i);
      if (!m) return send(res, 400, {error: 'Paste a start.gg profile link (start.gg/user/…) or a player id'});
      const d = await gql(Q_PLAYER, {slug: 'user/' + m[1]});
      const p = d.user && d.user.player;
      return send(res, p ? 200 : 404, p ? {id: String(p.id), tag: p.gamerTag} : {error: 'Player not found'});
    }
    if (action === 'continue') {
      const lock = await S.get('lock');
      // Storage reads can lag a write by a moment, so the lock may still show the previous run's token.
      // A released or expired lock means no run holds it, so carrying on is safe too.
      const ok = body.token && (!lock || !lock.until || lock.until < Date.now() || lock.token === body.token || (body.prev && lock.token === body.prev));
      if (!ok) return send(res, 403, {error: 'stale continuation'});
      const work = runUpdate(S, req, {token: body.token, prev: body.prev, hop: Number(body.hop) || 0, slot: body.slot || meta.slot});
      // On Vercel, answer right away and finish in the background; elsewhere, just wait for it.
      if (waitUntil(work.catch(() => {}))) return send(res, 202, {status: 'continuing'});
      return send(res, 200, await work);
    }
    if (action === 'link') {
      return send(res, 200, await runUpdate(S, req, {link: body.slug, slot: meta.slot || slot}));
    }
    // refresh: when an update is due, when results are still being collected, or (manual button) at most every 15 minutes.
    const recent = meta.lastRunAt && Date.now() - meta.lastRunAt < 15 * 60e3;
    if (!due && !meta.queue && !meta.discovering && !(meta.backfilling && !recentRun(meta)) && !(body.force && !recent)) return send(res, 200, {status: 'up to date', meta});
    return send(res, 200, await runUpdate(S, req, {force: !!body.force && !due, slot}));
  } catch (e) {
    return send(res, 500, {error: String(e && e.message || e)});
  }
};
module.exports._test = {isDoubles, isNA, buildPublic, refresh, collectEvent, linkEvent, teamOf};
