// Bekommt jedes Handy nach jeder Aktion den richtigen Stand?  node --test tests/push.test.mjs
// Zufallsspiel: Anmeldung, Stationen, drei Schichten mit richtigen und falschen Griffen, abgelaufenen Aufgaben,
// Kennenlernen, Ereignissen, Handys, die kurz die Verbindung verlieren, und dem Takt des Beamers.
// Nach jedem Schritt muss die letzte Nachricht jedes Handys dem entsprechen, was der Server gerade schicken würde.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomLogic } from '../src/room.js';
import { rng, GNADE, SCHWIERIGKEIT, ohneStufen, inhalte } from '../public/js/regeln.js';

const I = inhalte();

function raum(seed) {
  let t = 1_000_000, saved = null;
  const conns = [], log = [];
  const logic = new RoomLogic({
    load: async () => saved, save: async s => { saved = structuredClone(s); }, wipe: async () => { saved = null; },
    conns: () => conns, setMeta: (c, m) => { c.meta = m; }, now: () => t, random: rng(seed), protokoll: e => log.push(e),
  });
  const conn = (pid) => { const c = { pid, meta: {}, ws: {}, letzte: null, send(o) { if (o.t === 'you') this.letzte = o; }, sendRaw() {}, close() {} }; conns.push(c); return c; };
  return { logic, conn, conns, log, vor: ms => { t += ms; }, jetzt: () => t };
}

// Was das Handy anzeigt (ohne Uhrzeit; Platzierungen zeigt das Handy erst in der Übergabe)
function kern(m) {
  if (!m) return 'nichts';
  const x = structuredClone(m);
  delete x.now;
  if (x.phase === 'schicht' && x.team) { delete x.team.platz; delete x.team.von; delete x.team.gesamtPlatz; }
  return JSON.stringify(x);
}

// Welche Felder unterscheiden sich? (kurz, für die Fehlermeldung)
function unterschied(a, b, pfad = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return [pfad || '(ganz)'];
  const k = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...k].flatMap(x => unterschied(a[x], b[x], pfad ? pfad + '.' + x : x)).slice(0, 4);
}

async function zufallsspiel(seed, schwierigkeit, n = 9, passiv = 0, dauer = 60) {
  const R = raum(seed), zufall = rng(seed * 31 + 7);
  const pick = (a) => a[Math.floor(zufall() * a.length)];
  const msg = (c, o) => R.logic.message(c, JSON.stringify(o));
  const T = R.conn(null);
  await R.logic.open(T, { code: 'ABCDE', role: 'teacher', key: 'k'.repeat(20) });
  const spieler = [];
  for (let i = 0; i < n; i++) {
    const c = R.conn('spieler' + String(i).padStart(3, '0'));
    await R.logic.open(c, { code: 'ABCDE', role: 'player', pid: c.pid });
    await msg(c, { t: 'join', first: 'Name' + 'abcdefghijklmnop'[i], initial: 'K' });
    spieler.push(c);
  }
  await msg(T, { t: 'teams-bilden', cfg: { groesse: 3, dauer, schwierigkeit, anweisungen: 'steigend', stoerungen: 'an', wahl: 'zufall' } });
  const fehler = new Map();   // Art des Fehlers → erstes Beispiel
  let schritte = 0, letzterTick = 0;
  const offline = new Set(), gemeldet = new Set();

  async function pruefen(was) {
    for (const c of spieler) {
      if (offline.has(c.pid) || !R.logic.s.players[c.pid]) continue;
      const frisch = R.logic.youMsg(c.pid), soll = kern(frisch), ist = kern(c.letzte);
      if (soll !== ist) {
        if (!fehler.has(was)) fehler.set(was, { pid: c.pid, phase: R.logic.s.phase, unterschied: unterschied(JSON.parse(ist === 'nichts' ? '{}' : ist), JSON.parse(soll)) });
        c.letzte = frisch;   // für die weitere Suche „heilen“, damit jeder Fehler der richtigen Aktion zugeordnet wird
      }
    }
  }

  for (let k = 0; k < 3; k++) {
    await msg(T, { t: 'schicht-start' });
    await pruefen('Schicht starten');
    for (let i = 0; i < 4000 && R.logic.s.phase === 'schicht'; i++) {
      R.vor(80 + Math.floor(zufall() * 500));
      const now = R.jetzt();
      if (now - letzterTick >= 1000) { letzterTick = now; await msg(T, { t: 'tick' }); await pruefen('Takt des Beamers'); }
      const x = zufall();
      if (x < 0.03 && offline.size < 2) {          // Handy verliert die Verbindung
        const c = pick(spieler.filter(s => !offline.has(s.pid)));
        R.conns.splice(R.conns.indexOf(c), 1); offline.add(c.pid);
        await R.logic.close(c); await pruefen('Handy getrennt');
        continue;
      }
      if (x < 0.06 && offline.size) {               // … und verbindet sich neu
        const pid = pick([...offline]); offline.delete(pid);
        const alt = spieler.findIndex(s => s.pid === pid), c = R.conn(pid);
        spieler[alt] = c;
        await R.logic.open(c, { code: 'ABCDE', role: 'player', pid });
        await pruefen('Handy wieder verbunden');
        continue;
      }
      const c = pick(spieler.filter(s => !offline.has(s.pid)));
      if (spieler.indexOf(c) < passiv) continue;   // diese Person spielt nicht mit (Failsafe-Helfer)
      const y = c.letzte;
      if (!y || y.phase !== 'schicht' || !y.pult) continue;
      schritte++;
      if (y.kennen && !y.kennen.ich) { await msg(c, { t: 'kennen', nr: y.spiel.nr }); await pruefen('Kennenlernen fertig'); continue; }
      const e = (y.ereignisse || []).find(z => now >= z.startAt && now <= z.endAt && !z.ich);
      if (e && zufall() < 0.5) { await msg(c, { t: 'ereignis', nr: y.spiel.nr, eid: e.eid }); await pruefen('Ereignis mitgemacht'); continue; }
      if (y.auf && now > y.auf.endAt + GNADE + 150 && !gemeldet.has(c.pid + y.auf.id)) { gemeldet.add(c.pid + y.auf.id); await msg(c, { t: 'zeit', nr: y.spiel.nr }); await pruefen('Aufgabe abgelaufen (Handy meldet)'); continue; }
      // Richtig: eine offene Aufgabe in der Station, deren Element dieses Handy hat – sonst ein zufälliger Griff
      const s = R.logic.s, team = s.teams[s.players[c.pid].team];
      let ziel = null;
      if (zufall() < 0.65 && team && team.run) for (const a of Object.values(team.run.auf)) { if (!a) continue; const z = a.ziele.find(z => y.pult.some(p => p.id === z[0])); if (z) { ziel = z; break; } }
      if (!ziel) { const el = pick(y.pult), cc = I.byId.get(el.id); ziel = [el.id, ohneStufen(cc) ? 0 : Math.floor(zufall() * cc.stufen.length)]; }
      await msg(c, { t: 'tun', nr: y.spiel.nr, c: ziel[0], w: ziel[1] });
      await pruefen('Element bedient');
    }
    if (R.logic.s.phase === 'schicht') { await msg(T, { t: 'schicht-ende', nr: R.logic.s.spiel.nr }); }
    await pruefen('Schichtende');
  }
  return { fehler, schritte, helfer: R.log ? R.log.filter(e => e.erg === 'treffer' && e.helfer).length : 0 };
}

for (const schwierigkeit of Object.keys(SCHWIERIGKEIT)) {
  test('Alle Handys bleiben aktuell – ' + schwierigkeit, async () => {
    const alle = new Map();
    let schritte = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = await zufallsspiel(seed, schwierigkeit);
      schritte += r.schritte;
      for (const [was, bsp] of r.fehler) if (!alle.has(was)) alle.set(was, { seed, ...bsp });
    }
    assert.ok(schritte > 500, 'Zufallsspiel hat gespielt (' + schritte + ' Aktionen)');
    assert.deepEqual([...alle.entries()].map(([was, b]) => was + ' (seed ' + b.seed + ': ' + b.unterschied.join(', ') + ')'), [], 'veraltete Handys nach diesen Aktionen');
  });
}

test('Alle Handys bleiben aktuell – auch wenn zwei Personen nicht mitspielen und der Helfer übernimmt', async () => {
  const alle = new Map();
  let helfer = 0;
  for (const schwierigkeit of Object.keys(SCHWIERIGKEIT)) for (const seed of [6, 7]) {
    const r = await zufallsspiel(seed, schwierigkeit, 9, 2, 150);
    helfer += r.helfer;
    for (const [was, bsp] of r.fehler) if (!alle.has(was)) alle.set(was, { seed, schwierigkeit, ...bsp });
  }
  assert.deepEqual([...alle.entries()].map(([was, b]) => was + ' (' + b.schwierigkeit + ', seed ' + b.seed + ': ' + b.unterschied.join(', ') + ')'), [], 'veraltete Handys nach diesen Aktionen');
  assert.ok(helfer > 0, 'der Helfer hat übernommen');
});
