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

test('three-month seasons and custom lengths', () => {
  const s = C.seasonOf(Date.parse('2026-11-15T12:00:00Z'), 3);
  assert.strictEqual(s.name, 'Season 4');
  assert.strictEqual(new Date(s.start).toISOString(), '2026-10-01T04:00:00.000Z');
  assert.strictEqual(new Date(s.end).toISOString(), '2027-01-01T05:00:00.000Z');
  assert.strictEqual(C.seasonOf(Date.parse('2027-02-01T12:00:00Z'), 3).name, 'Season 5');
  assert.strictEqual(C.seasonOf(Date.parse('2026-11-15T12:00:00Z'), 1).name, 'Season 11');
});

function games(results, start, gap) {
  return results.map((w, i) => ({id: i + 1, ts: start + i * gap, mode: 'doubles', result: w ? 'W' : 'L', margin: w ? 2 : 1, me: 'a', partner: 'b'}));
}
const ST = C.settingsOf({});
const bench = {median: 1100, sorted: Array.from({length: 100}, (_, i) => 900 + i * 4)};
const T0 = Date.parse('2026-10-02T12:00:00Z');

test('more Quickplay wins give a higher estimate; only doubles games count', () => {
  const hi = C.ourHistory(games(Array.from({length: 60}, (_, i) => i % 10 < 7), T0, 3600e3), ST, bench, null).pts.pop().r;
  const lo = C.ourHistory(games(Array.from({length: 60}, (_, i) => i % 10 < 4), T0, 3600e3), ST, bench, null).pts.pop().r;
  assert.ok(hi > lo);
  const solo = games([1, 1, 1], T0, 3600e3).map(m => ({...m, mode: 'solo'}));
  assert.strictEqual(C.ourHistory(solo, ST, bench, null).pts.length, 0);
});

test('a 70% Quickplay win rate is not treated like a 70% tournament record', () => {
  const H = C.ourHistory(games(Array.from({length: 300}, (_, i) => i % 10 < 7), T0, 3600e3), ST, bench, null);
  const est = H.pts.pop().r;
  const undamped = H.anchor + 400 * Math.log10(0.7 / 0.3);
  assert.ok(est < undamped - 50, 'damped estimate ' + est + ' vs undamped ' + undamped);
});

test('without verified sets the estimate stays a range with at most medium confidence', () => {
  const p = C.ourHistory(games(Array.from({length: 400}, (_, i) => i % 3 !== 0), T0, 1800e3), ST, bench, null).pts.pop();
  assert.ok(p.sig >= 90);
  assert.notStrictEqual(C.confidenceOf(p.sig, p.vn, ST).level, 'High');
});

test('verified sets pull the estimate toward the verified rating and tighten the range', () => {
  const M = games(Array.from({length: 80}, (_, i) => i % 2 === 0), T0, 3600e3);
  const plain = C.ourHistory(M, ST, bench, null).pts.pop();
  const ver = {r: 1500, rd: 60, n: 30, hist: [], sets: Array.from({length: 30}, (_, i) => ({ts: Math.floor(T0 / 1000) + i, won: true}))};
  const withVer = C.ourHistory(M, ST, bench, ver).pts.pop();
  assert.ok(withVer.r > plain.r + 100);
  assert.ok(withVer.sig < plain.sig);
});

test('a new season softly resets toward the baseline instead of wiping progress', () => {
  const s4 = games(Array(40).fill(1), Date.parse('2026-12-01T12:00:00Z'), 3600e3);
  const s5 = games([1], Date.parse('2027-01-05T12:00:00Z'), 3600e3).map(m => ({...m, id: 999}));
  const H = C.ourHistory(s4.concat(s5), ST, bench, null);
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
});

console.log(n + ' tests passed');
