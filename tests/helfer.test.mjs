// Failsafe: Wer nicht mitspielt, legt seine Station nicht lahm.  node --test tests/helfer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomLogic, HELFER_RUHE_MS, KENNEN_WARTEN_MS } from '../src/room.js';
import { rng, KENNEN_MS, hatZustand, inhalte } from '../public/js/regeln.js';
import { auswerten } from '../werkzeuge/protokoll_lesen.mjs';

const I = inhalte();

function makeRoom(seed = 7) {
  let t = 1_000_000, saved = null;
  const conns = [], log = [];
  const logic = new RoomLogic({
    load: async () => saved, save: async s => { saved = structuredClone(s); }, wipe: async () => { saved = null; },
    conns: () => conns, setMeta: (c, m) => { c.meta = m; }, now: () => t, random: rng(seed),
    protokoll: e => log.push({ t, ...e }),
  });
  const conn = () => { const c = { meta: {}, ws: {}, inbox: [], send(o) { this.inbox.push(o); }, sendRaw(s) { this.inbox.push(JSON.parse(s)); }, close() {} }; conns.push(c); return c; };
  return { logic, conn, log, tick: ms => { t += ms; }, now: () => t, msg: (c, o) => logic.message(c, JSON.stringify(o)) };
}
async function klasse(R, n, cfg = {}) {
  const T = R.conn();
  await R.logic.open(T, { code: 'ABCDE', role: 'teacher', key: 'k'.repeat(20) });
  const P = [];
  for (let i = 0; i < n; i++) {
    const c = R.conn(); c.pid = 'spieler' + String(i).padStart(3, '0');
    await R.logic.open(c, { code: 'ABCDE', role: 'player', pid: c.pid });
    await R.msg(c, { t: 'join', first: 'Name' + 'abcdefghijklmnopqrstuvwxyz'[i], initial: 'K' });
    P.push(c);
  }
  await R.msg(T, { t: 'teams-bilden', cfg: { groesse: 4, dauer: 180, schwierigkeit: 'schwer', anweisungen: 'steigend', stoerungen: 'aus', wahl: 'zufall', ...cfg } });
  return { T, P };
}
// Wer hat dieses Element auf dem Pult?
const besitzerVon = (t, id) => Object.keys(t.run.pult).find(pid => (t.run.pult[pid] || []).includes(id));

// Eine Sekunde spielen: Aktive erledigen jede offene Aufgabe nach „reaktion“ ms (wenn sie den Knopf haben)
async function sekunde(R, T, P, aktiv, reaktion = 3000) {
  const s = R.logic.s, sp = s.spiel;
  R.tick(1000);
  if (s.phase === 'schicht' && sp.kennen && sp.kennen.aktiv) {
    for (const c of P) if (aktiv(c.pid) && !sp.kennen.fertig[c.pid] && R.now() > sp.kennen.beginn + reaktion) await R.msg(c, { t: 'kennen', nr: sp.nr });
  }
  if (s.phase === 'schicht' && sp.open) {
    for (const t of s.teams) {
      if (!t.run) continue;
      for (const a of Object.values(t.run.auf)) {
        if (!a || R.now() < a.startAt + reaktion || R.now() > a.endAt) continue;
        const z = a.ziele.find(z => aktiv(besitzerVon(t, z[0])));
        if (!z) continue;
        const c = I.byId.get(z[0]);
        if (c && hatZustand(c) && t.run.zustand[z[0]] === z[1]) continue;
        await R.msg(P.find(x => x.pid === besitzerVon(t, z[0])), { t: 'tun', nr: sp.nr, c: z[0], w: z[1] });
      }
    }
    for (const e of sp.ereignisse || []) if (R.now() > e.startAt + reaktion && R.now() < e.endAt)
      for (const c of P) if (aktiv(c.pid) && !e.done[c.pid]) await R.msg(c, { t: 'ereignis', nr: sp.nr, eid: e.eid });
  }
  await R.msg(T, { t: 'tick' });
}

test('Failsafe: Wer nichts tippt, bekommt unauffällig einen Helfer – ohne Punkte, die Station läuft weiter', async () => {
  const R = makeRoom(11);
  const { T, P } = await klasse(R, 4);
  const s = R.logic.s;
  await R.msg(T, { t: 'schicht-start' });
  const t = s.teams[0], passiv = P[3].pid;
  assert.equal(t.pids.length, 4);
  const aktiv = pid => pid !== passiv;
  let an = null;
  while (R.now() < s.spiel.endAt - 20000) {
    await sekunde(R, T, P, aktiv);
    if (!an && t.run.helfer && t.run.helfer[passiv]) an = R.now();
    if (an) assert.ok(!t.run.auf[passiv] || t.run.auf[passiv].startAt < an, 'mit Helfer: keine neuen eigenen Aufgaben');
  }
  assert.ok(an, 'Helfer ist angesprungen');
  assert.ok(an - s.spiel.startAt <= 100000, 'nach spätestens 100 s: ' + (an - s.spiel.startAt));
  assert.ok(an - s.spiel.startAt >= HELFER_RUHE_MS, 'nicht vor 30 s Ruhe');
  const k = s.spiel.k;
  const hilfe = R.log.filter(e => e.erg === 'treffer' && e.helfer);
  const echt = R.log.filter(e => e.erg === 'treffer' && !e.helfer && e.team === 0);
  assert.ok(hilfe.length >= 3, 'der Helfer hat Knöpfe bedient: ' + hilfe.length);
  assert.ok(hilfe.every(e => e.pid === passiv && e.t >= an));
  assert.equal(t.ok[k], echt.length, 'Helfer-Treffer zählen nicht für die Punkte');
  assert.equal(t.fg[k], 0, 'keine Fehlgriffe');
  assert.ok(!R.log.some(e => e.helfer === 'an' && e.pid !== passiv), 'nur die passive Person');
  // Verpasst wird nach dem Helfer kaum noch etwas
  const verpasstDanach = R.log.filter(e => e.verpasst !== undefined && e.team === 0 && e.t > an + 30000).length;
  assert.ok(verpasstDanach <= 1, 'nach dem Helfer läuft die Station: ' + verpasstDanach + ' verpasst');
  // Die Person tippt wieder: Helfer aus, sie bekommt wieder Aufgaben
  const id = t.run.pult[passiv][0];
  await R.msg(P[3], { t: 'tun', nr: s.spiel.nr, c: id, w: 0 });
  assert.ok(!t.run.helfer[passiv], 'Helfer aus');
  assert.ok(R.log.some(e => e.helfer === 'aus' && e.pid === passiv));
  // Das Lese-Werkzeug zeigt den Helfer
  const A = auswerten({ eintraege: R.log, namen: { [passiv]: 'Named K.' } });
  assert.ok(A.hinweise.some(h => h.startsWith('🛟') && h.includes('Named K.') && h.includes('Helfer übernimmt')), A.hinweise.join(' | '));
  assert.equal(A.personen[passiv].geholfen, hilfe.length);
});

test('Failsafe: Tippt die Person direkt nach dem Helfer doch noch, ist das kein Fehlgriff', async () => {
  const R = makeRoom(12);
  const { T, P } = await klasse(R, 4);
  const s = R.logic.s;
  await R.msg(T, { t: 'schicht-start' });
  const t = s.teams[0], passiv = P[2].pid;
  let geholfen = null;
  while (!geholfen && R.now() < s.spiel.endAt) {
    await sekunde(R, T, P, pid => pid !== passiv);
    geholfen = R.log.find(e => e.erg === 'treffer' && e.helfer);
  }
  assert.ok(geholfen, 'der Helfer hat etwas bedient');
  const k = s.spiel.k, fg = t.fg[k], punkte = t.punkte[k];
  await R.msg(P[2], { t: 'tun', nr: s.spiel.nr, c: geholfen.tun, w: geholfen.w });
  assert.equal(t.fg[k], fg, 'kein Fehlgriff');
  assert.ok(t.punkte[k] >= punkte, 'keine Minuspunkte');
  assert.ok(R.log.some(e => e.erg === 'nach-helfer' || (e.erg === 'ignoriert' && e.pid === passiv)));
});

test('Failsafe: Wenn alle mitspielen, springt nie ein Helfer an (alle Schwierigkeiten, auch langsam)', async () => {
  for (const [schwierigkeit, reaktion] of [['ultraleicht', 8000], ['leicht', 6000], ['mittel', 5000], ['schwer', 4000]]) {
    const R = makeRoom(20 + reaktion);
    const { T, P } = await klasse(R, 8, { schwierigkeit, stoerungen: 'an' });
    const s = R.logic.s;
    for (let k = 0; k < 3; k++) {
      await R.msg(T, { t: k ? 'schicht-start' : 'schicht-start' });
      while (s.phase === 'schicht' && R.now() < s.spiel.endAt + 3000) await sekunde(R, T, P, () => true, reaktion);
      if (s.phase === 'schicht') await R.msg(T, { t: 'schicht-ende', nr: s.spiel.nr });
    }
    assert.ok(!R.log.some(e => e.helfer === 'an'), schwierigkeit + ': kein Helfer');
    assert.ok(!R.log.some(e => e.kennenHelfer), schwierigkeit + ': Kennenlernen nicht abgekürzt');
  }
});

test('Failsafe: Die letzte Person einer Station bekommt nie einen Helfer (sonst gäbe es keine Aufgaben mehr)', async () => {
  const R = makeRoom(13);
  const { T, P } = await klasse(R, 2, { groesse: 2 });
  const s = R.logic.s;
  await R.msg(T, { t: 'schicht-start' });
  const t = s.teams[0];
  assert.equal(t.pids.length, 2);
  while (R.now() < s.spiel.endAt) await sekunde(R, T, P, () => false);
  assert.ok(Object.keys(t.run.helfer || {}).length <= 1, 'höchstens eine Person mit Helfer');
  assert.ok(t.pids.some(pid => !(t.run.helfer || {})[pid]));
});

test('Failsafe beim Kennenlernen: Fehlen nur noch wenige, geht es 20 s nach dem Letzten los – sonst wird gewartet', async () => {
  // 8 Personen, 1 tippt nicht: Start 20 s nach dem letzten „fertig“ statt nach 60 s
  const R = makeRoom(14);
  const { T, P } = await klasse(R, 8, { schwierigkeit: 'leicht' });
  const s = R.logic.s;
  await R.msg(T, { t: 'schicht-start' });
  const sp = s.spiel;
  assert.ok(sp.kennen && sp.kennen.aktiv, 'mit Kennenlernen');
  const beginn = sp.kennen.beginn;
  while (sp.kennen.aktiv && R.now() < beginn + KENNEN_MS + 5000) await sekunde(R, T, P, pid => pid !== P[5].pid, 4000);
  assert.ok(!sp.kennen.aktiv, 'Kennenlernen vorbei');
  const ende = R.log.find(e => e.kennenHelfer);
  assert.ok(ende && ende.kennenHelfer.includes(P[5].pid), 'nicht mehr auf die eine Person gewartet');
  assert.ok(ende.t - beginn <= 5000 + KENNEN_WARTEN_MS + 2000, 'nach ' + (ende.t - beginn) + ' ms');
  // 8 Personen, 4 tippen nicht: Es wird bis zum Ende der Kennenlern-Zeit gewartet
  const R2 = makeRoom(15);
  const k2 = await klasse(R2, 8, { schwierigkeit: 'leicht' });
  await R2.msg(k2.T, { t: 'schicht-start' });
  const sp2 = R2.logic.s.spiel, faul = new Set(k2.P.slice(0, 4).map(c => c.pid));
  while (sp2.kennen.aktiv && R2.now() < sp2.kennen.beginn + KENNEN_MS + 5000) await sekunde(R2, k2.T, k2.P, pid => !faul.has(pid), 4000);
  assert.ok(!R2.log.some(e => e.kennenHelfer), 'kein Abkürzen, wenn viele fehlen');
  assert.ok(R2.now() >= sp2.kennen.beginn + KENNEN_MS, 'volle Kennenlern-Zeit');
});
