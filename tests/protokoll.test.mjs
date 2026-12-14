// Protokoll zur Fehlersuche:  node --test tests/protokoll.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomLogic } from '../src/room.js';
import { Protokoll, LOG_BLOCK, kurzGeraet, exportieren } from '../src/protokoll.js';
import { rng, GNADE, ohneStufen, inhalte, stationName } from '../public/js/regeln.js';
import { auswerten } from '../werkzeuge/protokoll_lesen.mjs';

const I = inhalte();

// Nachbau des Durable-Object-Speichers
function speicher() {
  const m = new Map();
  return {
    m,
    get: async k => structuredClone(m.get(k)),
    put: async (k, v) => { if (k && typeof k === 'object') { for (const [a, b] of Object.entries(k)) m.set(a, structuredClone(b)); } else m.set(k, structuredClone(v)); },
    list: async (o = {}) => { let k = [...m.keys()].filter(x => !o.prefix || x.startsWith(o.prefix)).sort(); if (o.reverse) k.reverse(); if (o.limit) k = k.slice(0, o.limit); return new Map(k.map(x => [x, structuredClone(m.get(x))])); },
  };
}

test('Protokoll: Blöcke, Neustart, Reihenfolge', async () => {
  const sp = speicher();
  let uhr = 0;
  const p1 = new Protokoll(sp, () => uhr);
  await p1.laden();
  for (let i = 0; i < 250; i++) { p1.notieren({ t: i }); uhr += 100; await p1.sichern(); }
  const geschrieben = [...sp.m.keys()].filter(k => k.startsWith('log:')).length;
  await p1.sichern(true);
  const p2 = new Protokoll(sp, () => uhr);          // Neustart: Arbeitsspeicher leer
  await p2.laden();
  for (let i = 250; i < 520; i++) { p2.notieren({ t: i }); uhr += 100; await p2.sichern(); }
  const alle = await p2.alle();
  assert.equal(alle.length, 520);
  assert.ok(alle.every((e, i) => e.t === i), 'Reihenfolge');
  assert.equal([...sp.m.keys()].filter(k => k.startsWith('log:')).length, Math.ceil(520 / LOG_BLOCK));
  assert.ok(geschrieben >= 1, 'zwischendurch gespeichert');
  p2.vergessen();
  p2.notieren({ t: 999 });               // ohne laden(): nichts (z. B. nach dem Löschen)
  assert.equal((await new Protokoll(sp).alle()).length, 520);
});

test('Protokoll spart Schreibvorgänge, wichtige Einträge sofort', async () => {
  const sp = speicher();
  let uhr = 0, puts = 0;
  const put = sp.put; sp.put = async (...a) => { puts++; return put(...a); };
  const p = new Protokoll(sp, () => uhr);
  await p.laden();
  for (let i = 0; i < 300; i++) { p.notieren({ t: uhr, tun: 'x' }); uhr += 100; await p.sichern(); }   // 30 s Klicks
  assert.ok(puts <= 12, 'höchstens alle 3 s gespeichert (' + puts + ')');
  const vorher = puts;
  p.notieren({ t: uhr, lehrer: 'schicht-ende' }); await p.sichern();
  assert.equal(puts, vorher + 1, 'wichtiger Eintrag sofort');
  assert.equal((await p.alle()).length, 301);
});

test('Gerät kurz beschreiben', () => {
  assert.equal(kurzGeraet('Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36'), 'Android 13 Samsung 23');
  assert.equal(kurzGeraet('Mozilla/5.0 (iPhone; CPU iPhone OS 17_1_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1'), 'iOS 17.1 Safari 17');
  assert.equal(kurzGeraet(''), '?');
});

// Eine Schicht „Mittel“ mit 9 Personen, Zufallsklicks und Verbindungsabbrüchen; liefert das Protokoll
async function spiel(seed, kaputt) {
  let t = 1_000_000, saved = null;
  const conns = [], log = [];
  const logic = new RoomLogic({
    load: async () => saved, save: async s => { saved = structuredClone(s); }, wipe: async () => {},
    conns: () => conns, setMeta: (c, m) => { c.meta = m; }, now: () => t, random: rng(seed), protokoll: e => log.push(e),
  });
  if (kaputt) {
    // Nachbau eines Fehlers: Station 1 wird 5 Sekunden lang nicht benachrichtigt
    const echt = logic.pushTeam.bind(logic);
    logic.pushTeam = (team, ohne) => { if (logic.s.phase === 'schicht' && logic.s.teams.indexOf(team) === 1 && t > 1_030_000 && t < 1_035_000) return; echt(team, ohne); };
  }
  const zufall = rng(seed + 100), pick = a => a[Math.floor(zufall() * a.length)];
  const conn = pid => { const c = { pid, meta: {}, ws: {}, letzte: null, send(o) { if (o.t === 'you') this.letzte = o; }, sendRaw() {}, close() {} }; conns.push(c); return c; };
  const msg = (c, o) => logic.message(c, JSON.stringify(o));
  const T = conn(null);
  await logic.open(T, { code: 'ABCDE', role: 'teacher', key: 'k'.repeat(20) });
  const P = [];
  for (let i = 0; i < 9; i++) { const c = conn('spieler' + String(i).padStart(3, '0')); await logic.open(c, { code: 'ABCDE', role: 'player', pid: c.pid, geraet: 'Android 14 Chrome 120' }); await msg(c, { t: 'join', first: 'Name' + 'abcdefghi'[i], initial: 'K' }); P.push(c); }
  await msg(T, { t: 'teams-bilden', cfg: { groesse: 3, dauer: 60, schwierigkeit: 'mittel', anweisungen: 'steigend', stoerungen: 'aus', wahl: 'zufall' } });
  await msg(T, { t: 'schicht-start' });
  let tick = 0;
  for (let i = 0; i < 3000 && logic.s.phase === 'schicht'; i++) {
    t += 100 + Math.floor(zufall() * 400);
    if (t - tick >= 1000) { tick = t; await msg(T, { t: 'tick' }); }
    const c = pick(P.filter(x => conns.includes(x)));
    if (zufall() < 0.02) { conns.splice(conns.indexOf(c), 1); await logic.close(c); const n = conn(c.pid); P[P.indexOf(c)] = n; t += 1500; await logic.open(n, { code: 'ABCDE', role: 'player', pid: n.pid }); continue; }
    const y = c.letzte;
    if (!y || !y.pult) continue;
    if (y.auf && t > y.auf.endAt + GNADE + 150) { await msg(c, { t: 'zeit', nr: y.spiel.nr }); continue; }
    const team = logic.s.teams[logic.s.players[c.pid].team];
    let ziel = null;
    if (zufall() < 0.7) for (const a of Object.values(team.run.auf)) { if (!a) continue; const z = a.ziele.find(z => y.pult.some(p => p.id === z[0])); if (z) { ziel = z; break; } }
    if (!ziel) { const el = pick(y.pult), cc = I.byId.get(el.id); ziel = [el.id, ohneStufen(cc) ? 0 : Math.floor(zufall() * cc.stufen.length)]; }
    await msg(c, { t: 'tun', nr: y.spiel.nr, c: ziel[0], w: ziel[1] });
  }
  return exportieren(logic.s, log, stationName, t);
}

test('Protokoll enthält Verbindungen, Schicht, Aufgaben, Klicks und Benachrichtigungen', async () => {
  const P = await spiel(3);
  const E = P.eintraege;
  assert.ok(E.some(e => e.verbindung === 'beamer'), 'Beamer verbunden');
  assert.ok(E.some(e => e.verbindung === 'auf' && e.geraet === 'Android 14 Chrome 120'), 'Handy mit Gerät');
  assert.ok(E.some(e => e.verbindung === 'zu'), 'Verbindungsabbruch');
  assert.ok(E.some(e => e.lehrer === 'teams-bilden' && e.cfg && e.cfg.schwierigkeit === 'mittel'), 'Lehrkraft mit Einstellungen');
  assert.ok(E.some(e => e.schicht === 0 && e.stationen.length === 3), 'Schichtbeginn mit Stationen');
  assert.ok(E.filter(e => e.aufgabe !== undefined && e.ziele).length > 50, 'Aufgaben');
  assert.ok(E.some(e => e.erg === 'treffer' && e.fuer) && E.some(e => e.erg === 'fehlgriff'), 'Treffer und Fehlgriffe');
  assert.ok(E.some(e => e.verpasst !== undefined), 'Verpasste Aufgaben');
  assert.ok(E.some(e => e.push === 'einzeln') && E.some(e => typeof e.push === 'number'), 'Benachrichtigungen');
  assert.ok(E.some(e => e.schichtEnde === 0), 'Schichtende');
  assert.ok(!('teacherKey' in P.stand), 'Lehrer-Schlüssel nicht im Export');
  assert.equal(Object.keys(P.namen).length, 9);
  assert.ok(E.every((e, i) => i === 0 || e.t >= E[i - 1].t), 'zeitlich sortiert');
});

test('Auswertung: Alle Handys erfahren von ihren Aufgaben – ein Nachbau des Fehlers wird erkannt', async () => {
  for (const seed of [1, 2, 3]) {
    const A = auswerten(await spiel(seed));
    assert.deepEqual(A.nichtBenachrichtigt, [], 'seed ' + seed + ': alle benachrichtigt');
  }
  const kaputt = auswerten(await spiel(1, true));
  assert.ok(kaputt.nichtBenachrichtigt.length >= 1, 'fehlende Benachrichtigung erkannt');
  assert.ok(kaputt.hinweise[0].includes('nichts erfahren'), kaputt.hinweise[0]);
});
