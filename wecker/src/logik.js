// Ablauf alle 10 Minuten: Gibt es bei Garmin ein neues Training? Dann den Abruf auf GitHub starten.
// Ohne gueltigen Garmin-Schluessel: jede Stunde starten (Reserve ueber den bisherigen Weg).
const GARMIN = 'https://personal.connectapi.garmin.com';
const GITHUB = 'https://api.github.com/repos/huwy7/sport-coach/actions/workflows/garmin.yml';
const FEST = [9 * 60, 20 * 60 + 30]; // 9:00 und 20:30 Schweizer Zeit: Schlaf, HRV, Gewicht
const RESERVE_VON = 5 * 60, RESERVE_BIS = 23 * 60;
const VERSUCHE = 3;

export function ortszeit(jetzt) {
  const t = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Zurich', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(jetzt).map((p) => [p.type, p.value]));
  return { tag: `${t.year}-${t.month}-${t.day}`, minute: Number(t.hour) * 60 + Number(t.minute) };
}

const holen = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) });

async function garminToken(env, speicher, jetzt, neu) {
  const alt = await speicher.get('token');
  if (!neu && alt && alt.bis > jetzt) return alt.wert;
  const a = await holen(`${GARMIN}/personalapitoken-service/personal-api/personal-api-key/token`, {
    method: 'POST', headers: { Authorization: `ApiKey ${env.GARMIN_SCHLUESSEL.trim()}`, Accept: '*/*' },
  });
  if (!a.ok) throw new Error(`Garmin-Schluessel abgelehnt (${a.status})`);
  const text = await a.text();
  const wert = text.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)?.[0];
  if (!wert) throw new Error('Garmin-Antwort ohne Zugang');
  await speicher.put('token', { wert, bis: jetzt + 20 * 3600e3 });
  return wert;
}

export async function trainings(env, speicher, jetzt) {
  for (const neu of [false, true]) {
    const token = await garminToken(env, speicher, jetzt, neu);
    const a = await holen(`${GARMIN}/activitylist-service/activities/search/activities?start=0&limit=20`, {
      headers: { Authorization: `Bearer ${token}`, Accept: '*/*' },
    });
    if (a.status === 401 && !neu) continue;
    if (!a.ok) throw new Error(`Garmin-Liste nicht lesbar (${a.status})`);
    const liste = await a.json();
    if (!Array.isArray(liste)) throw new Error('Garmin-Liste hat eine andere Form');
    return liste.map((x) => String(x.activityId)).filter((id) => /^\d+$/.test(id));
  }
}

const github = (env, pfad, init = {}) => holen(GITHUB + pfad, {
  ...init, headers: {
    Authorization: `Bearer ${env.GITHUB_SCHLUESSEL.trim()}`, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'runlab-wecker',
  },
});

async function starten(env, speicher, jetzt, grund, versuch = 1) {
  const a = await github(env, '/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
  if (!a.ok) throw new Error(`GitHub-Start abgelehnt (${a.status})`);
  await speicher.put('lauf', { seit: jetzt, versuch });
  console.log(`Abruf gestartet: ${grund}`);
}

// Ist der letzte Abruf fehlgeschlagen, nochmals starten (hoechstens 3 Versuche)
async function nachsehen(env, speicher, jetzt) {
  const lauf = await speicher.get('lauf');
  if (!lauf) return false;
  const ab = new Date(lauf.seit - 60e3).toISOString().slice(0, 19) + 'Z';
  const a = await github(env, `/runs?event=workflow_dispatch&per_page=1&created=${encodeURIComponent('>=' + ab)}`);
  if (!a.ok) return false;
  const r = (await a.json()).workflow_runs?.[0];
  if (r && r.status !== 'completed') return false;
  await speicher.delete('lauf');
  if (r?.conclusion === 'success' || lauf.versuch >= VERSUCHE) return false;
  await starten(env, speicher, jetzt, 'letzter Abruf fehlgeschlagen', lauf.versuch + 1);
  return true;
}

export async function runde(env, speicher, jetzt = Date.now()) {
  if (!env.GITHUB_SCHLUESSEL) return console.error('GITHUB_SCHLUESSEL fehlt');
  const { tag, minute } = ortszeit(jetzt);
  let ids = null;
  if (env.GARMIN_SCHLUESSEL) {
    try { ids = await trainings(env, speicher, jetzt); } catch (e) { console.error(`${e.message}, Reserve aktiv`); }
  } else console.log('GARMIN_SCHLUESSEL fehlt, Reserve aktiv');

  let grund = null;
  const bekannt = await speicher.get('bekannt');
  if (ids && (!bekannt || ids.some((id) => !bekannt.includes(id)))) grund = 'neues Training';
  const faellig = FEST.filter((m) => minute >= m).pop();
  const fest = faellig === undefined ? null : `${tag} ${faellig}`;
  if (!grund && fest && (await speicher.get('fest')) !== fest) grund = 'fester Termin';
  const stunde = `${tag} ${Math.floor(minute / 60)}`;
  if (!grund && !ids && minute >= RESERVE_VON && minute < RESERVE_BIS && (await speicher.get('stunde')) !== stunde) grund = 'Reserve, stuendlich';

  if (!grund) { await nachsehen(env, speicher, jetzt); return; }
  await starten(env, speicher, jetzt, grund);
  // Erst merken, wenn GitHub den Start angenommen hat
  if (ids) await speicher.put('bekannt', [...new Set([...ids, ...(bekannt ?? [])])].slice(0, 200));
  if (fest) await speicher.put('fest', fest);
  await speicher.put('stunde', stunde);
}
