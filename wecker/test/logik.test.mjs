import test from 'node:test';
import assert from 'node:assert/strict';
import { runde, ortszeit } from '../src/logik.js';
const JWT = 'eyJa.eyJb.c-d';
function welt({ ids = [1, 2], garmin = 200, gh = 204, lauf = 'success' } = {}) {
  const w = { ids, garmin, gh, lauf, starts: 0, tokens: 0, liste401: 0, m: new Map() };
  w.sp = { get: async (k) => structuredClone(w.m.get(k)), put: async (k, v) => void w.m.set(k, v), delete: async (k) => w.m.delete(k) };
  globalThis.fetch = async (u, i = {}) => {
    if (u.includes('/token')) { w.tokens++; assert.equal(i.headers.Authorization, 'ApiKey g'); return new Response(JSON.stringify({ t: JWT }), { status: w.garmin }); }
    if (u.includes('activitylist')) { assert.equal(i.headers.Authorization, `Bearer ${JWT}`); if (w.liste401-- > 0) return new Response('', { status: 401 }); return Response.json(w.ids.map((activityId) => ({ activityId }))); }
    if (u.endsWith('/dispatches')) { if (w.gh === 204) w.starts++; return new Response(null, { status: w.gh }); }
    if (u.includes('/runs?')) return Response.json({ workflow_runs: [{ status: 'completed', conclusion: w.lauf }] });
    throw new Error(u);
  };
  return w;
}
const env = { GITHUB_SCHLUESSEL: 'h\n', GARMIN_SCHLUESSEL: 'g\n' };
const T = (s) => Date.parse(s);
test('Sommer- und Winterzeit', () => {
  assert.equal(ortszeit(T('2026-12-26T06:40Z')).minute, 460); assert.equal(ortszeit(T('2027-07-01T05:40Z')).minute, 460);
  assert.deepEqual(ortszeit(T('2026-12-26T23:10Z')), { tag: '2026-12-27', minute: 10 });
});
test('neues Training startet genau einmal', async () => {
  const w = welt(); await runde(env, w.sp, T('2026-12-28T05:00Z')); assert.equal(w.starts, 1);
  await runde(env, w.sp, T('2026-12-28T05:10Z')); await runde(env, w.sp, T('2026-12-28T05:20Z')); assert.equal(w.starts, 1);
  w.ids = [3, 1, 2]; await runde(env, w.sp, T('2026-12-28T06:40Z')); assert.equal(w.starts, 2);
  await runde(env, w.sp, T('2026-12-28T06:50Z')); assert.equal(w.starts, 2); assert.equal(w.tokens, 1);
});
test('ein ganzer Tag: ein Training, zwei feste Termine', async () => {
  const w = welt(); await runde(env, w.sp, T('2026-12-27T22:50Z')); w.starts = 0;
  for (let i = 0; i < 144; i++) { if (i === 45) w.ids = [9, 1, 2]; await runde(env, w.sp, T('2026-12-27T23:00Z') + i * 6e5); }
  assert.equal(w.starts, 3);
});
test('Schluessel abgelaufen oder fehlt: stuendlich, nachts Ruhe', async () => {
  for (const [e, g] of [[env, 401], [{ GITHUB_SCHLUESSEL: 'h' }, 200]]) {
    const w = welt({ garmin: g }); w.m.set('fest', '2026-12-27 1230');
    for (let i = 0; i < 144; i++) await runde(e, w.sp, T('2026-12-27T23:00Z') + i * 6e5);
    assert.ok(w.starts >= 18 && w.starts <= 20, String(w.starts));
  }
});
test('GitHub lehnt ab: Training bleibt offen', async () => {
  const w = welt({ gh: 500 }); await assert.rejects(runde(env, w.sp, T('2026-12-28T05:00Z')));
  w.gh = 204; await runde(env, w.sp, T('2026-12-28T05:10Z')); assert.equal(w.starts, 1);
});
test('fehlgeschlagener Abruf: hoechstens drei Versuche', async () => {
  const w = welt({ lauf: 'failure' }); for (let i = 0; i < 12; i++) await runde(env, w.sp, T('2026-12-28T04:00Z') + i * 6e5);
  assert.equal(w.starts, 3);
});
test('alter Zugang abgelaufen: einmal erneuern', async () => {
  const w = welt(); await runde(env, w.sp, T('2026-12-28T05:00Z')); w.liste401 = 1;
  await runde(env, w.sp, T('2026-12-28T05:10Z')); assert.equal(w.tokens, 2); assert.equal(w.starts, 1);
});
