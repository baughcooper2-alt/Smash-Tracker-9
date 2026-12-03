// Checks for the ranked maths. Run with: node tests/ranked-core.test.js
'use strict';
const assert = require('assert');
const C = require('../ranked-core.js');
let n = 0;
function test(name, fn) { fn(); n++; console.log('ok', n, '-', name); }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' expected ' + b + ' got ' + a);

test('Glicko-2 matches Glickman\'s worked example', () => {
  const r = C.glickoPeriod({r: 1500, rd: 200, vol: 0.06}, [{r: 1400, rd: 30, s: 1}, {r: 1550, rd: 100, s: 0}, {r: 1700, rd: 300, s: 0}]);
  near(r.r, 1464.06, 0.05, 'rating'); near(r.rd, 151.52, 0.05, 'rd'); near(r.vol, 0.05999, 0.00001, 'volatility');
});

test('inactive period only widens uncertainty', () => {
  const r = C.glickoPeriod({r: 1200, rd: 80, vol: 0.06}, []);
  assert.strictEqual(r.r, 1200); assert.ok(r.rd > 80);
});

test('beating a stronger team gains more; losing to a weaker team costs more', () => {
  const me = {r: 1000, rd: 100, vol: 0.06};
  const upset = C.glickoPeriod(me, [{r: 1300, rd: 80, s: 1}]).r - 1000;
  const easy = C.glickoPeriod(me, [{r: 800, rd: 80, s: 1}]).r - 1000;
  assert.ok(upset > easy && easy > 0);
  const badLoss = 1000 - C.glickoPeriod(me, [{r: 800, rd: 80, s: 0}]).r;
  const fairLoss = 1000 - C.glickoPeriod(me, [{r: 1300, rd: 80, s: 0}]).r;
  assert.ok(badLoss > fairLoss && fairLoss > 0);
});

test('team rating is order independent within a week and new teams start at 1000', () => {
  const t = Math.floor(Date.parse('2026-11-03T20:00:00Z') / 1000);
  const sets = [{ts: t, a: 'A', b: 'B', w: 'A'}, {ts: t + 60, a: 'B', b: 'C', w: 'C'}, {ts: t + 120, a: 'A', b: 'C', w: 'A'}];
  const x = C.rateTeams(sets).teams, y = C.rateTeams(sets.slice().reverse()).teams;
  ['A', 'B', 'C'].forEach(k => near(x[k].r, y[k].r, 1e-9));
  assert.ok(x.A.r > 1000 && x.B.r < 1000);
  assert.strictEqual(C.rateTeams([]).weeks.length, 0);
});

test('duo identity uses both player ids, in any order, and never merges different partners', () => {
  assert.strictEqual(C.duoKey(5, 3), C.duoKey('3', '5'));
  assert.notStrictEqual(C.duoKey(1, 2), C.duoKey(1, 3));
});

test('provisional divisions match the spec table', () => {
  const d = C.divisions(C.PROVISIONAL), at = (r) => C.divisionOf(r, d).label;
  assert.strictEqual(at(0), 'Bronze I'); assert.strictEqual(at(799), 'Bronze III'); assert.strictEqual(at(800), 'Silver I');
  assert.strictEqual(at(999), 'Silver III'); assert.strictEqual(at(1000), 'Gold I'); assert.strictEqual(at(1199), 'Gold III');
  assert.strictEqual(at(1200), 'Platinum I'); assert.strictEqual(at(1400), 'Diamond I'); assert.strictEqual(at(1600), 'Master I');
  assert.strictEqual(at(1800), 'Grandmaster'); assert.strictEqual(at(1999), 'Grandmaster'); assert.strictEqual(at(2000), 'Elite'); assert.strictEqual(at(2600), 'Elite');
  assert.strictEqual(C.rangeLabel(1290, 1420, d), 'Platinum II – Diamond I');
  const g = C.divisionOf(1050, d); assert.strictEqual(g.next.label, 'Gold II'); assert.strictEqual(g.toNext, 17);
});

test('calibrated thresholds follow the benchmark distribution and stay increasing', () => {
  const sorted = Array.from({length: 500}, (_, i) => 700 + i).sort((a, b) => a - b);
  const f = C.tierFloors({thresholdMode: 'calibrated'}, {sorted});
  assert.strictEqual(f[0], 0);
  for (let i = 1; i < f.length; i++) assert.ok(f[i] > f[i - 1]);
  near(f[2], C.quantile(sorted, 0.40), 1);
  assert.deepStrictEqual(C.tierFloors({thresholdMode: 'calibrated'}, {sorted: [1, 2, 3]}), C.PROVISIONAL, 'too few teams falls back');
  assert.deepStrictEqual(C.tierFloors({thresholdMode: 'custom', custom: [0, 500, 400, 1, 2, 3, 4, 5]}, null), C.PROVISIONAL, 'bad custom falls back');
});

test('percentile counts teams below, ties as half', () => {
  assert.strictEqual(C.percentileOf([1, 2, 3, 4], 3), 0.625);
  assert.strictEqual(C.percentileOf([1, 2, 3, 4], 0), 0);
  assert.strictEqual(C.percentileOf([1, 2, 3, 4], 9), 1);
});

test('Monday 6:00 AM Eastern update slot (EST and EDT)', () => {
  assert.strictEqual(new Date(C.lastUpdateSlot(Date.parse('2026-12-02T15:00:00Z'))).toISOString(), '2026-11-30T11:00:00.000Z');
  assert.strictEqual(new Date(C.lastUpdateSlot(Date.parse('2026-07-06T09:59:00Z'))).toISOString(), '2026-06-29T10:00:00.000Z');
  assert.strictEqual(new Date(C.lastUpdateSlot(Date.parse('2026-07-06T10:00:00Z'))).toISOString(), '2026-07-06T10:00:00.000Z');
  assert.strictEqual(C.weekKey(Date.parse('2026-12-06T23:00:00Z')), '2026-11-30');
});

test('three-month seasons start December 1 (Season 1 = Dec 2026 – Feb 2027)', () => {
  const s = C.seasonOf(Date.parse('2026-12-02T12:00:00Z'), 3);
  assert.strictEqual(s.name, 'Season 1');
  assert.strictEqual(new Date(s.start).toISOString(), '2026-12-01T05:00:00.000Z');
  assert.strictEqual(new Date(s.end).toISOString(), '2027-03-01T05:00:00.000Z');
  assert.strictEqual(C.seasonOf(Date.parse('2026-12-01T05:00:00Z'), 3).name, 'Season 1', 'midnight Eastern on Dec 1');
  assert.strictEqual(C.seasonOf(Date.parse('2026-12-01T04:59:00Z'), 3).name, 'Preseason Sep 2026');
  assert.strictEqual(C.seasonOf(Date.parse('2027-03-15T12:00:00Z'), 3).name, 'Season 2');
  assert.strictEqual(C.seasonOf(Date.parse('2027-12-01T12:00:00Z'), 3).name, 'Season 5');
  assert.strictEqual(C.seasonOf(Date.parse('2026-07-04T12:00:00Z'), 3).name, 'Preseason Jun 2026');
  assert.strictEqual(C.seasonOf(Date.parse('2027-01-15T12:00:00Z'), 1).name, 'Season 2', 'monthly seasons also start Dec 1');
});

function games(results, start, gap, extra) {
  return results.map((w, i) => ({id: i + 1, ts: start + i * gap, mode: 'doubles', result: w ? 'W' : 'L', margin: w ? 2 : 1, me: 'a', partner: 'b', ...(extra || {})}));
}
const ST = C.settingsOf({rankFrom: 'all'});
const bench = {median: 1100, sorted: Array.from({length: 100}, (_, i) => 900 + i * 4)};
const T0 = Date.parse('2026-10-02T12:00:00Z');
const last = (H) => H.pts[H.pts.length - 1];

test('stock margin multiplier follows the World Football Elo goal-difference rule', () => {
  assert.strictEqual(C.movMult(1), 1); assert.strictEqual(C.movMult(2), 1.5); near(C.movMult(3), 1.75, 1e-9); near(C.movMult(6), 2.125, 1e-9);
  assert.strictEqual(C.movMult(0), 1);
});

test('ranked games: bigger wins earn more, and wins are worth less the higher you climb', () => {
  const base = games(Array.from({length: 20}, (_, i) => i % 2 === 0), T0, 3600e3);
  const by1 = last(C.ourHistory(base.concat(games([1], T0 + 30 * 3600e3, 1, {id: 99, margin: 1})), ST, bench, null)).delta;
  const by6 = last(C.ourHistory(base.concat(games([1], T0 + 30 * 3600e3, 1, {id: 99, margin: 6})), ST, bench, null)).delta;
  assert.ok(by6 > by1 * 2 && by1 > 0);
  const high = C.ourHistory(games(Array(40).fill(1), T0, 3600e3), ST, bench, null), low = C.ourHistory(games(Array(40).fill(0), T0, 3600e3), ST, bench, null);
  assert.ok(last(high).delta < high.pts[11].delta, 'later wins earn less');
  assert.ok(last(high).r > last(low).r);
});

test('Quick Play games are tracked but never move the rating', () => {
  const base = games(Array.from({length: 15}, (_, i) => i % 3 !== 0), T0, 3600e3);
  const a = C.ourHistory(base, ST, bench, null);
  const b = C.ourHistory(base.concat(games([1, 1, 1], T0 + 40 * 3600e3, 3600e3, {rq: 'quick'}).map((m, i) => ({...m, id: 100 + i}))), ST, bench, null);
  assert.strictEqual(last(a).r, last(b).r); assert.strictEqual(b.games.length, 18); assert.strictEqual(b.pts.length, 15);
  const legacy = C.ourHistory(base, C.settingsOf({rankFrom: 'all', legacyRanked: false}), bench, null);
  assert.strictEqual(legacy.pts.length, 0, 'games before the switch can count as Quick Play');
});

test('placements swing twice as hard as later results', () => {
  const H = C.ourHistory(games(Array(12).fill(1), T0, 3600e3), ST, bench, null);
  assert.ok(H.pts[9].delta > H.pts[10].delta * 1.6);
});

test('a set is rated once when decided, against the opponent, and moves them the other way', () => {
  const set = (res, id) => games(res, T0 + 50 * 3600e3, 600e3, {rq: 'set', set: id, bo: 3, vs: 'Jake'}).map((m, i) => ({...m, id: 200 + i + (id === 's2' ? 10 : 0), ts: m.ts + (id === 's2' ? 86400e3 : 0)}));
  const open = C.ourHistory(set([1, 0], 's1'), ST, bench, null);
  assert.strictEqual(open.pts.length, 0); assert.strictEqual(open.openSets.length, 1);
  const H = C.ourHistory(set([1, 0, 1, 1], 's1'), ST, bench, null);
  assert.strictEqual(H.pts.length, 1, 'game after the decider is ignored');
  const p = last(H), jake = H.rivals.jake;
  assert.strictEqual(p.kind, 'set'); assert.strictEqual(p.set.w, 2); assert.strictEqual(p.set.l, 1); assert.ok(p.delta > 0);
  assert.ok(jake.r < H.anchor && jake.ourW === 1);
  const sweep = C.ourHistory(set([1, 1], 's1'), ST, bench, null);
  assert.ok(last(sweep).delta > p.delta, 'a 2-0 earns more than a 2-1');
  const seeded = C.ourHistory(set([1, 0, 1], 's1'), ST, bench, null, {rivalSeed: () => 1400});
  assert.ok(last(seeded).delta > p.delta, 'beating a stronger (linked) opponent earns more');
});

test('ranked games against a named rival rate both sides, and beating a rival who has beaten you pays more', () => {
  const vsJake = (res, start) => games(res, start, 3600e3, {vs: 'Jake'});
  const fresh = C.ourHistory(vsJake([1], T0), ST, bench, null);
  const afterLosses = C.ourHistory(vsJake([0, 0, 0, 0, 0, 1], T0).map((m, i) => ({...m, id: 300 + i})), ST, bench, null);
  assert.ok(afterLosses.rivals.jake.r > afterLosses.anchor, 'rival climbs after beating us');
  assert.ok(last(afterLosses).delta > last(fresh).delta, 'win after losing streak pays more');
  assert.strictEqual(afterLosses.rivals.jake.g, 6); assert.strictEqual(afterLosses.rivals.jake.ourL, 5);
  const quick = C.ourHistory(vsJake([1, 1], T0).map(m => ({...m, rq: 'quick'})), ST, bench, null);
  assert.strictEqual(Object.keys(quick.rivals).length, 0, 'Quick Play games against a rival are not rated');
});

test('tournament sets use the opponent rating, and finishing above expectation adds a bonus', () => {
  const t = Math.floor(T0 / 1000);
  const vs = (oppR, won) => ({sets: [{ts: t, won, oppR, ga: won ? 2 : 1, gb: won ? 1 : 2, evId: 7}], events: {}});
  const strong = last(C.ourHistory([], ST, bench, vs(1400, true))).delta, weak = last(C.ourHistory([], ST, bench, vs(800, true))).delta;
  assert.ok(strong > weak && weak > 0);
  const badLoss = last(C.ourHistory([], ST, bench, vs(800, false))).delta, fairLoss = last(C.ourHistory([], ST, bench, vs(1400, false))).delta;
  assert.ok(badLoss < fairLoss && fairLoss < 0);
  const field = Array(15).fill(1300);
  const won = C.ourHistory([], ST, bench, {sets: [{ts: t, won: true, oppR: 1300, ga: 2, gb: 0, evId: 7}], events: {7: {place: 1, field}}});
  const b = last(won);
  assert.strictEqual(b.kind, 'bonus'); assert.ok(b.delta > 0 && b.delta <= 15);
  const flop = last(C.ourHistory([], ST, bench, {sets: [{ts: t, won: false, oppR: 900, ga: 0, gb: 2, evId: 7}], events: {7: {place: 13, field: Array(15).fill(900)}}}));
  assert.ok(flop.delta < 0 && flop.delta >= -15);
});

test('without enough tournament sets the rank stays a range with at most medium confidence', () => {
  const p = last(C.ourHistory(games(Array.from({length: 400}, (_, i) => i % 3 !== 0), T0, 1800e3), ST, bench, null));
  assert.ok(p.sig >= 90);
  assert.notStrictEqual(C.confidenceOf(p.sig, p.vn, ST).level, 'High');
});

test('all-time ranking (the default) never resets; seasons are optional', () => {
  const G = games(Array(40).fill(1), Date.parse('2026-11-01T12:00:00Z'), 3600e3).concat(games([1], Date.parse('2026-12-05T12:00:00Z'), 3600e3).map(m => ({...m, id: 999})));
  const H = C.ourHistory(G, ST, bench, null);
  assert.strictEqual(H.seasons.length, 1); assert.strictEqual(H.seasons[0].name, 'All-time');
  assert.ok(last(H).r > H.pts[39].r, 'keeps climbing across Dec 1');
  assert.strictEqual(C.periodOf(Date.now(), ST).id, 'ALL');
});

test('in seasons mode a new season softly resets toward the baseline instead of wiping progress', () => {
  const s4 = games(Array(40).fill(1), Date.parse('2026-11-01T12:00:00Z'), 3600e3);
  const s5 = games([1], Date.parse('2026-12-05T12:00:00Z'), 3600e3).map(m => ({...m, id: 999}));
  const H = C.ourHistory(s4.concat(s5), C.settingsOf({rankFrom: 'all', seasonMode: 'seasons'}), bench, null);
  const endS4 = H.pts[39].r, startS5 = H.seasons[1].startR;
  assert.ok(startS5 < endS4 && startS5 > H.anchor, 'soft reset between baseline and last rating');
  near(startS5, 0.6 * endS4 + 0.4 * H.anchor, 1e-6);
});

test('ranks only show after 10 placement results, and demotion needs a buffer', () => {
  const d = C.divisions(C.PROVISIONAL);
  const pts = [990, 995, 1001, 1003, 1005, 1007, 1009, 1010, 1011, 1012, 1003, 990, 980].map((r, i) => ({r, season: 'S4'}));
  const tr = C.divisionTrack(pts, d, 15);
  assert.ok(tr.slice(0, 9).every(x => x === null));
  assert.strictEqual(d[tr[9]].label, 'Gold I');
  assert.strictEqual(d[tr[11]].label, 'Gold I', 'within buffer stays');
  assert.strictEqual(d[tr[12]].label, 'Silver III', 'below buffer demotes');
});

test('leaderboard records filter by time, online and region', () => {
  const pub = {meta: {}, players: {1: 'a', 2: 'b', 3: 'c', 4: 'd'}, teams: [['1-2', '1', '2', 'AB', 1100, 80, null, []], ['3-4', '3', '4', 'CD', 950, 80, null, []]],
    events: [[10, 'Doubles', 'Online Weekly', 's', 100, 1, 1, 16, 0], [11, 'Doubles', 'Local', 's', 200, 0, 0, 12, 0]],
    sets: [[150, 0, 1, 0, 0, 2, 1, 0], [250, 0, 1, 1, 1, 0, 2, 1]], places: [[0, 0, 1]], upcoming: []};
  const U = C.unpack(pub);
  const all = C.teamRecords(U, {});
  assert.deepStrictEqual([all[0].w, all[0].l], [1, 1]);
  assert.deepStrictEqual([C.teamRecords(U, {online: 'online'})[0].w, C.teamRecords(U, {online: 'online'})[0].l], [1, 0]);
  assert.strictEqual(C.teamRecords(U, {since: 200})[0].n, 1);
  assert.strictEqual(C.teamRecords(U, {na: true})[0].n, 1);
  // All-time records come from the server's full totals when present.
  pub.teams[0].push(40, 10, 12, 250, 1);
  const U2 = C.unpack(pub), all2 = C.teamRecords(U2, {});
  assert.deepStrictEqual([all2[0].w, all2[0].l, all2[0].n, all2[0].eventCount], [40, 10, 50, 12]);
  assert.strictEqual(C.teamRecords(U2, {online: 'online'})[0].n, 1, 'filtered views still use detailed sets');
});

test('by default only start.gg results and tournament sets change the rank', () => {
  const TS = C.settingsOf({});
  assert.strictEqual(TS.rankFrom, 'tournament');
  // Ranked games and a casual set: no rank at all, but the rival records still count.
  const casual = games([1, 0, 1], T0, 3600e3, {vs: 'Jake'}).concat(games([1, 1], T0 + 10 * 3600e3, 600e3, {rq: 'set', set: 's1', bo: 3, vs: 'Jake'}).map((m, i) => ({...m, id: 400 + i})));
  const H0 = C.ourHistory(casual, TS, bench, null);
  assert.strictEqual(H0.pts.length, 0, 'unranked: nothing rated');
  assert.deepStrictEqual([H0.rivals.jake.g, H0.rivals.jake.s, H0.rivals.jake.ourW, H0.rivals.jake.ourL], [3, 1, 3, 1]);
  assert.strictEqual(H0.rivals.jake.r, 1000, 'a casual result does not move the rival either');
  // The same set marked as played at a tournament is rated, from a 1000 start.
  const H1 = C.ourHistory(casual, TS, bench, null, {tourSets: {s1: 'Midnight Mashers 12'}});
  assert.strictEqual(H1.pts.length, 1);
  const p = last(H1);
  assert.strictEqual(p.kind, 'set'); assert.ok(p.delta > 0 && Math.abs(p.r - p.delta - 1000) < 1e-9);
  assert.ok(/Midnight Mashers 12/.test(p.label));
  // start.gg sets count too.
  const H2 = C.ourHistory(casual, TS, bench, {sets: [{ts: Math.floor((T0 + 20 * 3600e3) / 1000), won: true, oppR: 1100, ga: 2, gb: 1, evId: 9}], events: {}});
  assert.strictEqual(H2.pts.length, 1); assert.strictEqual(H2.pts[0].kind, 'verified');
});

test('entered tournament results are rated as tournament sets', () => {
  const TS = C.settingsOf({});
  const manual = [{id: 'm1', tour: 'Fusion Academy 41', ts: T0, vs: 'Jake', w: 2, l: 0}, {id: 'm2', tour: 'Fusion Academy 41', ts: T0 + 3600e3, vs: 'Twin Peaks', w: 1, l: 2}, {id: 'bad', ts: T0, vs: 'X', w: 1, l: 1}];
  const H = C.ourHistory([], TS, null, null, {manual});
  assert.strictEqual(H.pts.length, 2, 'a tied score is skipped');
  assert.ok(H.pts[0].won && H.pts[0].delta > 0 && !H.pts[1].won && H.pts[1].delta < 0);
  assert.strictEqual(H.pts[1].vn, 2, 'tournament sets count toward confidence');
  assert.deepStrictEqual([H.rivals.jake.ourW, H.rivals.jake.s], [1, 1]);
  assert.ok(/Fusion Academy 41/.test(H.pts[0].label));
});

console.log(n + ' tests passed');
