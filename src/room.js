// Raum-Logik für eine Klasse: Anmeldung, Stationen (Teams), drei Schichten, Übergabe und Siegerehrung.
// Diese Datei kennt weder Cloudflare noch Node. Der Server-Adapter
// (src/worker.js für Cloudflare, server/local.mjs für den Laptop) reicht Verbindungen und Speicher herein.
import { THEMEN } from '../public/js/inhalte.js';
import {
  inhalte, STANDARD_CFG, TEAM_GROESSEN, DAUERN, SCHWIERIGKEIT, stufe, verblasstMs, ANWEISUNGEN, SCHICHTEN, VORLAUF_START, GNADE, WAHLEN, WAHL_SEKUNDEN, WAHL_PLUS, wahlMax,
  teamAnzahl, mischen, ohneStufen, hatZustand, STOER_WAHL, STOERUNGEN, STOER_ABSTAND, EREIGNIS_VORLAUF, EREIGNIS_DAUER, EREIGNIS_BONUS, ereignisPlan,
  PAUSE_OK, PAUSE_VERPASST, PAUSE_VERPASST_SIT, PUNKTE_TREFFER, PUNKTE_FEHLGRIFF,
  zielPunkte, prozent, teamsBilden, proHandy, pool, pultVerteilen, startZustand, neueAufgabe, trefferSuchen, zieleText, stationName, COMPUTER, MED_AJ,
  istBlatt, gruppenPause, ASSESS_WAHL, stufeK, KENNEN_MS, kennenSchritte, gleichzeitigJetzt,
} from '../public/js/regeln.js';

export const MAX_PLAYERS = 60;
// Failsafe: Eine Person, die nicht mitspielt, soll ihre Station nicht lahmlegen (Aufgaben laufen zwar nach 15–40 s ab,
// aber jede Aufgabe mit ihren Knöpfen geht verloren und die Station wartet). Wer HELFER_RUHE_MS nichts getippt hat und an
// HELFER_VERPASST verpassten Aufgaben beteiligt war, bekommt unauffällig einen Helfer: Er bedient ihre Knöpfe, wenn eine
// Aufgabe sie braucht (nach HELFER_ANTEIL der Aufgabenzeit, mindestens HELFER_MIN_MS; ohne Punkte), und sie bekommt keine
// eigenen Aufgaben, auf die alle warten müssten. Tippt sie wieder etwas, spielt sie normal weiter.
// Kennenlernen: Fehlen nur noch wenige (höchstens ein Viertel), geht es KENNEN_WARTEN_MS nach dem letzten „fertig“ los.
export const HELFER_RUHE_MS = 30000, HELFER_VERPASST = 2, HELFER_ANTEIL = 0.4, HELFER_MIN_MS = 5000, HELFER_EREIGNIS_MS = 4000, HELFER_NACHHER_MS = 10000, KENNEN_WARTEN_MS = 20000;
// Was das Handy über ein Bedienelement wissen muss (ohne Anweisungen und Lösungen)
export function pultSicht(c) {
  const v = { id: c.id, art: c.art, name: c.name, stufen: c.stufen, thema: c.thema };
  for (const k of ['knopf', 'sekunden', 'anzahl', 'min', 'max', 'hinweis', 'zeiten', 'titel', 'skalen', 'nummern', 'zahlen']) if (c[k] != null) v[k] = c[k];
  // Medikamente: Wirkstoffe mit ihren Dosen (welche Zeitpunkte üblich sind, bleibt auf dem Server)
  if (c.wirkstoffe) v.wirkstoffe = c.wirkstoffe.map(w => ({ name: w.name, dosen: w.dosen }));
  // Prophylaxen: Maßnahmen mit ihrer Einheit (welche Zahlen üblich sind, bleibt auf dem Server)
  if (c.massnahmen) v.massnahmen = c.massnahmen.map(m => ({ name: m.name, einheit: m.einheit }));
  return v;
}
const NAME_RE = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ' -]{0,15}$/;

export function cleanName(first, initial) {
  first = String(first || '').trim().replace(/\s+/g, ' ');
  initial = String(initial || '').trim();
  if (!NAME_RE.test(first)) return null;
  // Anfangsbuchstabe des Nachnamens ist freiwillig (nötig nur, wenn es den Vornamen schon gibt)
  if (initial && !/^[A-Za-zÀ-ÖØ-öø-ÿ]$/.test(initial)) return null;
  if (!initial && first.length < 2) return null;
  const cap = s => s.charAt(0).toLocaleUpperCase('de-DE') + s.slice(1);
  return cap(first) + (initial ? ' ' + initial.toLocaleUpperCase('de-DE') + '.' : '');
}
const int = (v, lo, hi, def) => {
  v = Number(v);
  return Number.isInteger(v) && v >= lo && v <= hi ? v : def;
};

export function cleanCfg(c, old) {
  c = c || {}; old = old || STANDARD_CFG;
  const pick = (v, list, def) => list.includes(v) ? v : def;
  const alle = THEMEN.map(t => t.id);
  let themen = Array.isArray(c.themen) ? [...new Set(c.themen.filter(t => alle.includes(t)))] : null;
  if (!themen || !themen.length) themen = Array.isArray(old.themen) ? old.themen.filter(t => alle.includes(t)) : [];
  if (!themen.length) themen = alle;
  return {
    groesse: pick(Number(c.groesse), TEAM_GROESSEN, pick(Number(old.groesse), TEAM_GROESSEN, STANDARD_CFG.groesse)),
    dauer: pick(Number(c.dauer), DAUERN, pick(Number(old.dauer), DAUERN, STANDARD_CFG.dauer)),
    schwierigkeit: pick(c.schwierigkeit, Object.keys(SCHWIERIGKEIT), pick(old.schwierigkeit, Object.keys(SCHWIERIGKEIT), STANDARD_CFG.schwierigkeit)),
    anweisungen: pick(c.anweisungen, Object.keys(ANWEISUNGEN), pick(old.anweisungen, Object.keys(ANWEISUNGEN), STANDARD_CFG.anweisungen)),
    themen,
    wahl: pick(c.wahl, Object.keys(WAHLEN), pick(old.wahl, Object.keys(WAHLEN), STANDARD_CFG.wahl)),
    stoerungen: pick(c.stoerungen, Object.keys(STOER_WAHL), pick(old.stoerungen, Object.keys(STOER_WAHL), STANDARD_CFG.stoerungen)),
    medAJ: pick(Number(c.medAJ), Object.keys(MED_AJ).map(Number), pick(Number(old.medAJ), Object.keys(MED_AJ).map(Number), STANDARD_CFG.medAJ)),
    assessment: pick(c.assessment, Object.keys(ASSESS_WAHL), pick(old.assessment, Object.keys(ASSESS_WAHL), STANDARD_CFG.assessment)),
  };
}

export function freshState(code) {
  return {
    v: 1, code, teacherKey: null, created: 0, updated: 0,
    phase: 'lobby', // lobby | wahl (Stationen selbst wählen) | teams | schicht | uebergabe | ende
    cfg: cleanCfg({}),
    players: {},
    order: [],   // pids in Anmelde-Reihenfolge
    teams: [],   // Stationen
    teamModus: 'zufall', // wie die Stationen entstanden sind: 'selbst' (gewählt) oder 'zufall'
    wahl: null,  // während der Wahl: { endAt }
    spiel: null, // laufende bzw. letzte Schicht
    stat: {},    // Situationen: wie oft gezeigt, erledigt, verpasst (für „Das war knifflig“)
    nr: 0,       // zählt die Schichten, damit alte Nachrichten nicht zählen
    aid: 0,      // fortlaufende Nummer der Aufgaben
  };
}
const leer3 = () => [0, 0, 0];
const neueStats = () => ({ tr: 0, fg: 0, ok: 0, vp: 0 }); // tr = Treffer (für andere erledigt), fg = Fehlgriffe, ok/vp = eigene Aufgaben erledigt/verpasst
function neuesTeam(s) {
  return { s, pids: [], punkte: leer3(), ziel: leer3(), ok: leer3(), fg: leer3(), vp: leer3(), run: null };
}

// Rangliste einer Schicht k (nur Stationen, die mitgespielt haben)
export function rangliste(teams, k) {
  return teams.map((t, i) => i).filter(i => teams[i].ziel[k] > 0)
    .sort((a, b) => (prozent(teams[b].punkte[k], teams[b].ziel[k]) - prozent(teams[a].punkte[k], teams[a].ziel[k])) || (teams[b].ok[k] - teams[a].ok[k]) || (a - b));
}
// Gesamtpunkte: Summe der Prozente aller Schichten bis k
export function gesamt(t, k) {
  let sum = 0;
  for (let j = 0; j <= k; j++) if (t.ziel[j] > 0) sum += prozent(t.punkte[j], t.ziel[j]);
  return sum;
}
export function gesamtRangliste(teams, k) {
  const okSum = t => t.ok.slice(0, k + 1).reduce((a, b) => a + b, 0);
  return teams.map((t, i) => i).filter(i => teams[i].ziel.slice(0, k + 1).some(z => z > 0))
    .sort((a, b) => (gesamt(teams[b], k) - gesamt(teams[a], k)) || (okSum(teams[b]) - okSum(teams[a])) || (a - b));
}

export class RoomLogic {
  /**
   * @param {object} io  Adapter:
   *   io.load() -> Promise<state|null>
   *   io.save(state) -> Promise
   *   io.wipe() -> Promise
   *   io.conns() -> Array<{meta, ws, send(obj), sendRaw(str), close(code, reason)}>
   *   io.setMeta(conn, meta)
   *   io.now() -> ms
   *   io.random() -> Zahl zwischen 0 und 1 (wahlweise, für Tests)
   */
  constructor(io) { this.io = io; this.s = null; this.r = io.random || Math.random; }

  // ---------- Protokoll (Fehlersuche): Der Adapter speichert die Einträge (io.protokoll ist freiwillig)
  notieren(e) {
    const f = this.io.protokoll;
    if (!f) return;
    try { f({ t: this.io.now(), ...e }); } catch (x) { /* Protokoll darf das Spiel nie stören */ }
  }
  // Einem Handy seinen Stand schicken (und im Protokoll vermerken)
  sendYou(conn, pid, grund) {
    conn.send(this.youMsg(pid));
    this.notieren({ push: 'einzeln', an: [pid], grund });
  }

  async state(code) {
    if (!this.s) this.s = (await this.io.load()) || freshState(code);
    return this.s;
  }
  async persist() { this.s.updated = this.io.now(); await this.io.save(this.s); }

  // ---------- Verbindungen
  async open(conn, q) {
    const s = await this.state(q.code);
    const role = q.role === 'teacher' ? 'teacher' : 'player';
    if (role === 'teacher') {
      const key = String(q.key || '');
      if (key.length < 12 || key.length > 64) return this.reject(conn, 'bad-key');
      if (!s.teacherKey) { s.teacherKey = key; s.created = this.io.now(); await this.persist(); }
      else if (s.teacherKey !== key) return this.reject(conn, 'code-taken');
      this.io.setMeta(conn, { role: 'teacher' });
      this.notieren({ verbindung: 'beamer' });
      conn.send(this.roomMsg());
    } else {
      const pid = String(q.pid || '');
      if (!/^[a-z0-9]{8,24}$/.test(pid)) return this.reject(conn, 'bad-pid');
      if (!s.teacherKey) return this.reject(conn, 'no-room');
      this.io.setMeta(conn, { role: 'player', pid });
      this.notieren({ pid, verbindung: 'auf', geraet: q.geraet ? String(q.geraet).slice(0, 40) : undefined });
      // Wieder da (z. B. nach dem Neuladen): eine neue Aufgabe bekommen
      const p = s.players[pid];
      const ch = p && s.phase === 'schicht' ? this.sweep(s) : new Set();
      if (ch.size) await this.persist();
      if (ch.has('alle')) return this.pushAll();
      this.sendYou(conn, pid, 'verbunden');
      if (p && p.team >= 0) this.pushTeam(s.teams[p.team], pid);
      // Hat das Aufräumen (sweep) bei anderen Stationen Aufgaben ersetzt, müssen auch deren Handys das erfahren
      for (const i of ch) if (!p || i !== p.team) this.pushTeam(s.teams[i]);
      this.pushTeachers();
    }
  }
  reject(conn, why) {
    this.notieren({ verbindung: 'abgelehnt', grund: why });
    try { conn.send({ t: 'error', why }); conn.close(4001, why); } catch (e) {}
  }
  async close(conn) {
    const m = conn.meta || {};
    if (m.role !== 'player') { if (m.role === 'teacher') this.notieren({ verbindung: 'beamer-zu' }); return; }
    const s = await this.state();
    this.notieren({ pid: m.pid, verbindung: 'zu' });
    this.closing = conn.ws;
    try {
      const p = s.players[m.pid];
      if (p && p.team >= 0) this.pushTeam(s.teams[p.team]);
      this.pushTeachers();
    } finally { this.closing = null; }
  }

  // ---------- Nachrichten
  async message(conn, raw) {
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    if (!msg || typeof msg.t !== 'string') return;
    const m = conn.meta || {};
    const s = await this.state();
    if (msg.t === 'sync') { conn.send({ t: 'sync', c: msg.c, s: this.io.now() }); return; }
    if (m.role === 'teacher') return this.teacherMsg(conn, msg, s);
    if (m.role === 'player') return this.playerMsg(conn, msg, s, m.pid);
  }

  async teacherMsg(conn, msg, s) {
    if (msg.t !== 'tick') {
      const e = { lehrer: String(msg.t).slice(0, 20) };
      if (msg.pid) e.pid = String(msg.pid).slice(0, 24);
      if (msg.team != null) e.team = msg.team;
      if (msg.modus) e.modus = String(msg.modus).slice(0, 10);
      if (msg.cfg && typeof msg.cfg === 'object') e.cfg = cleanCfg(msg.cfg, s.cfg);
      this.notieren(e);
    }
    switch (msg.t) {
      case 'cfg': {
        s.cfg = cleanCfg(msg.cfg, s.cfg);
        await this.persist(); this.pushTeachers(); return;
      }
      case 'kick': {
        const pid = String(msg.pid || ''); if (!s.players[pid]) return;
        this.entfernen(s, pid);
        await this.persist(); this.pushAll(); return;
      }
      case 'kennen-ende': {
        // Ultra leicht bis Leicht: Die Lehrkraft startet den Dienst, auch wenn noch nicht alle ihre Knöpfe ausprobiert haben
        if (s.phase !== 'schicht' || !s.spiel || !s.spiel.kennen || !s.spiel.kennen.aktiv) return;
        this.kennenEnde(s);
        await this.persist(); this.pushAll(); return;
      }
      case 'computer': {
        // Testlauf allein: drei Computer-Mitspieler dazu (nur in der Anmeldung) oder alle wieder entfernen
        if (msg.an) {
          if (s.phase !== 'lobby') return;
          const namen = new Set(Object.values(s.players).map(p => p.name));
          for (const name of COMPUTER.namen) {
            if (namen.has(name) || s.order.length >= MAX_PLAYERS) continue;
            const pid = 'robo' + Array.from({ length: 12 }, () => Math.floor(this.r() * 36).toString(36)).join('');
            s.players[pid] = { name, at: this.io.now(), team: -1, st: null, sum: null, zuletzt: null, zugeteilt: false, bot: true };
            s.order.push(pid);
          }
        } else {
          for (const pid of s.order.filter(x => s.players[x] && s.players[x].bot)) this.entfernen(s, pid);
        }
        await this.persist(); this.pushAll(); return;
      }
      case 'teams-bilden': {
        if (!['lobby', 'wahl', 'teams', 'uebergabe', 'ende'].includes(s.phase)) return;
        if (msg.cfg) s.cfg = cleanCfg(msg.cfg, s.cfg);
        const pids = s.order.filter(p => s.players[p]);
        if (!pids.length) return conn.send({ t: 'error', why: 'no-players' });
        const modus = WAHLEN[msg.modus] ? msg.modus : s.cfg.wahl;
        for (const pid of s.order) { s.players[pid].team = -1; s.players[pid].zugeteilt = false; }
        s.spiel = null; s.teamModus = modus;
        if (modus === 'selbst') {
          // Leere Stationen anlegen, die SuS wählen selbst
          s.teams = Array.from({ length: teamAnzahl(pids.length, s.cfg.groesse) }, (_, i) => neuesTeam(i));
          s.wahl = { endAt: this.io.now() + WAHL_SEKUNDEN * 1000 };
          s.phase = 'wahl';
          // Computer-Mitspieler wählen sofort (jeweils die kleinste Station)
          for (const pid of pids) if (s.players[pid].bot) this.inTeam(s, pid, this.kleinste(s));
        } else {
          s.teams = teamsBilden(pids, s.cfg.groesse, this.r).map((list, i) => { const t = neuesTeam(i); t.pids = list; return t; });
          s.teams.forEach((t, i) => t.pids.forEach(pid => { s.players[pid].team = i; }));
          s.wahl = null; s.phase = 'teams';
        }
        await this.persist(); this.pushAll(); return;
      }
      case 'wahl-plus': {
        if (s.phase !== 'wahl' || !s.wahl) return;
        s.wahl.endAt = Math.max(s.wahl.endAt, this.io.now()) + WAHL_PLUS * 1000;
        await this.persist(); this.pushAll(); return;
      }
      case 'verteilen': {
        if (s.phase !== 'wahl') return;
        this.verteilen(s);
        await this.persist(); this.pushAll(); return;
      }
      case 'verschieben': {
        if (!['wahl', 'teams', 'uebergabe'].includes(s.phase)) return;
        const pid = String(msg.pid || ''), ti = int(msg.team, 0, s.teams.length - 1, -1);
        const p = s.players[pid]; if (!p || ti < 0 || p.team === ti) return;
        this.ausTeam(s, pid); this.inTeam(s, pid, ti);
        p.zugeteilt = s.phase !== 'wahl'; // von der Lehrkraft gesetzt: muss sich evtl. umsetzen
        await this.persist(); this.pushAll(); return;
      }
      case 'schicht-start': case 'nochmal': {
        let k;
        if (msg.t === 'nochmal') { if (s.phase !== 'ende') return; k = 0; }
        else if (s.phase === 'teams') k = 0;
        else if (s.phase === 'uebergabe' && s.spiel && s.spiel.k < 2) k = s.spiel.k + 1;
        else return;
        if (msg.cfg) s.cfg = cleanCfg(msg.cfg, s.cfg);
        if (!s.teams.some(t => t.pids.some(pid => s.players[pid]))) return conn.send({ t: 'error', why: 'no-players' });
        this.startSchicht(s, k);
        await this.persist(); this.pushAll(); return;
      }
      case 'tick': {
        // Der Beamer meldet sich jede Sekunde: Ende der Stationswahl, abgelaufene Aufgaben ersetzen, Schichtende prüfen
        if (s.phase === 'wahl') return this.wahlEnde(s);
        if (s.phase !== 'schicht') return;
        const ch = this.sweep(s);
        for (const i of this.computerZug(s)) ch.add(i);
        for (const i of this.helferZug(s)) ch.add(i);
        if (!ch.size) return;
        await this.persist();
        if (ch.has('alle') || s.phase !== 'schicht') this.pushAll(); else { for (const i of ch) this.pushTeam(s.teams[i]); this.pushTeachers(); }
        return;
      }
      case 'schicht-ende': {
        // Die Lehrkraft beendet die Schicht vorzeitig
        if (s.phase !== 'schicht' || !s.spiel || msg.nr !== s.spiel.nr) return;
        this.schichtSchliessen(s);
        await this.persist(); this.pushAll(); return;
      }
      case 'to-lobby': {
        s.phase = 'lobby'; s.teams = []; s.spiel = null; s.stat = {}; s.wahl = null;
        for (const pid of s.order) { const p = s.players[pid]; p.team = -1; p.st = null; p.sum = null; p.zuletzt = null; p.zugeteilt = false; }
        await this.persist(); this.pushAll(); return;
      }
      case 'wipe': {
        for (const c of this.io.conns()) { try { c.send({ t: 'ended' }); c.close(4000, 'ended'); } catch (e) {} }
        this.s = null; await this.io.wipe(); return;
      }
    }
  }

  async playerMsg(conn, msg, s, pid) {
    const now = this.io.now();
    // Die Testansicht zeigt die Handys der Computer-Mitspieler nur an
    if (s.players[pid] && s.players[pid].bot && msg.t !== 'zeit') return;
    if (['join', 'leave', 'waehle', 'kennen', 'ereignis'].includes(msg.t)) this.notieren({ pid, spieler: msg.t, team: msg.t === 'waehle' ? msg.team : undefined });
    switch (msg.t) {
      case 'join': {
        const name = cleanName(msg.first, msg.initial);
        if (!name) return conn.send({ t: 'error', why: 'bad-name' });
        let p = s.players[pid];
        // Gleicher Name schon im Spiel (anderes Handy, anderer Browser …)? Neue Handy-Seiten (ask) fragen nach:
        // „Bist du das?“ – Ja (confirm) → dieses Handy übernimmt den vorhandenen Eintrag samt Stand.
        // Ältere Handy-Seiten ohne ask bekommen wie bisher einen eigenen Eintrag („Anna K. 2“).
        const klein = name.toLocaleLowerCase('de-DE');
        const gleich = !p && msg.ask === true ? Object.keys(s.players).find(x => s.players[x].name.toLocaleLowerCase('de-DE') === klein) : null;
        if (gleich && msg.confirm !== true) return conn.send({ t: 'error', why: 'name-taken', name: s.players[gleich].name });
        if (gleich) {
          pid = gleich; p = s.players[pid];
          this.io.setMeta(conn, { ...(conn.meta || {}), role: 'player', pid });
          conn.send({ t: 'adopt', pid });
          this.notieren({ pid, spieler: 'adopt' });
        }
        if (!p) {
          if (s.order.length >= MAX_PLAYERS) return conn.send({ t: 'error', why: 'full' });
          let shown = name, n = 2;
          const taken = new Set(Object.values(s.players).map(x => x.name));
          while (taken.has(shown)) shown = name + ' ' + (n++);
          p = s.players[pid] = { name: shown, at: now, team: -1, st: null, sum: null, zuletzt: null, zugeteilt: false };
          s.order.push(pid);
          // Nachzügler bei zufälligen Stationen: in die kleinste Station. Beim Selbst-Wählen wählen sie selbst.
          if (s.phase !== 'lobby' && s.phase !== 'wahl' && s.teams.length && s.teamModus !== 'selbst') {
            this.inTeam(s, pid, this.kleinste(s));
            p.zugeteilt = true;
          }
        }
        await this.persist();
        this.sendYou(conn, pid, 'angemeldet');
        if (p.team >= 0) this.pushTeam(s.teams[p.team], pid);
        this.pushTeachers(); return;
      }
      case 'leave': {
        // „Nicht ich?“: Name freigeben, solange noch keine Schicht läuft
        const p = s.players[pid]; if (!p) return;
        if (!['lobby', 'wahl', 'teams'].includes(s.phase)) return;
        const ti = p.team;
        this.ausTeam(s, pid);
        delete s.players[pid]; s.order = s.order.filter(x => x !== pid);
        await this.persist(); this.sendYou(conn, pid, 'abgemeldet');
        if (s.phase === 'wahl') this.pushAll();
        else { if (ti >= 0) this.pushTeam(s.teams[ti]); this.pushTeachers(); }
        return;
      }
      case 'waehle': {
        // Station selbst wählen: während der Wahl (wechseln erlaubt) oder später als Nachzügler ohne Station
        const p = s.players[pid]; if (!p) return;
        const ti = int(msg.team, 0, s.teams.length - 1, -1); if (ti < 0 || p.team === ti) return;
        const spaeter = s.teamModus === 'selbst' && p.team < 0 && ['teams', 'schicht', 'uebergabe', 'ende'].includes(s.phase);
        if (s.phase !== 'wahl' && !spaeter) return;
        if (this.voll(s, ti)) { conn.send({ t: 'error', why: 'voll' }); this.sendYou(conn, pid, 'voll'); return; }
        this.ausTeam(s, pid); this.inTeam(s, pid, ti);
        p.zugeteilt = false;
        await this.persist(); this.pushAll(); return;
      }
      case 'tun': {
        const r = this.tun(s, pid, msg.c, msg.w, msg.nr);
        if (!r) { this.notieren({ pid, tun: String(msg.c || '').slice(0, 30), w: msg.w, erg: 'ignoriert', grund: this.warumIgnoriert(s, pid, msg.c, msg.w, msg.nr) }); return; }
        if (r.tat) conn.send(r.tat);
        await this.persist();
        if (r.ch.has('alle') || s.phase !== 'schicht') { this.pushAll(); return; }
        this.pushTeam(r.t);
        for (const i of r.ch) if (s.teams[i] !== r.t) this.pushTeam(s.teams[i]);
        this.pushTeachers();
        return;
      }
      case 'ereignis': {
        // Eine Person hat beim Ereignis mitgemacht. Hat es die ganze Station geschafft: Bonus
        const sp = s.spiel, p = s.players[pid];
        if (!p || s.phase !== 'schicht' || !sp || !sp.open || msg.nr !== sp.nr || p.team < 0) return;
        const e = (sp.ereignisse || []).find(x => x.eid === msg.eid);
        if (!e || now < e.startAt - 500 || now > e.endAt + GNADE || e.done[pid]) return;
        this.aktiv(s, pid);
        const t = this.ereignisTun(s, pid, e);
        await this.persist(); this.pushTeam(t); this.pushTeachers(); return;
      }
      case 'kennen': {
        // Ultra leicht bis Leicht: Diese Person hat alle neuen Knöpfe einmal ausprobiert
        const sp = s.spiel, p = s.players[pid];
        if (!p || s.phase !== 'schicht' || !sp || !sp.kennen || !sp.kennen.aktiv || msg.nr !== sp.nr || p.team < 0 || sp.kennen.fertig[pid]) return;
        sp.kennen.fertig[pid] = now;
        this.aktiv(s, pid);
        if (this.alleKennen(s)) this.kennenEnde(s);
        await this.persist(); this.pushAll(); return;
      }
      case 'zeit': {
        // Das Handy meldet: Meine Aufgabe (oder die Stationswahl) ist abgelaufen
        if (s.phase === 'wahl') return this.wahlEnde(s);
        if (s.phase !== 'schicht' || !s.spiel || msg.nr !== s.spiel.nr) return;
        const ch = this.sweep(s);
        for (const i of this.helferZug(s)) ch.add(i);
        this.notieren({ pid, zeit: ch.size ? [...ch] : 'nichts' });
        // Schon aufgeräumt (z. B. vom Takt des Beamers)? Dann bekommt dieses Handy trotzdem den aktuellen Stand –
        // falls ihm eine Nachricht gefehlt hat, hängt es so nicht.
        if (!ch.size) { this.sendYou(conn, pid, 'zeit'); return; }
        await this.persist();
        if (ch.has('alle')) this.pushAll(); else { for (const i of ch) this.pushTeam(s.teams[i]); this.pushTeachers(); }
        const p = s.players[pid];
        if (!ch.has('alle') && !(p && ch.has(p.team))) this.sendYou(conn, pid, 'zeit');
        return;
      }
    }
  }

  // Ein Bedienelement wurde bedient (von einem Handy oder einem Computer-Mitspieler).
  // Rückgabe: null (ungültig, nichts geändert) oder { t: Station, ch: geänderte Stationen, tat: Rückmeldung fürs Handy }
  tun(s, pid, cid, wert, nr, helfer = false) {
    const sp = s.spiel, p = s.players[pid], now = this.io.now();
    if (!p || s.phase !== 'schicht' || !sp || !sp.open || nr !== sp.nr) return null;
    if (now < sp.startAt - 300 || now > sp.endAt + GNADE) return null;
    const t = s.teams[p.team]; if (!t || !t.run) return null;
    const id = String(cid || '');
    if (!(t.run.pult[pid] || []).includes(id)) return null;
    if (!helfer && !p.bot) this.aktiv(s, pid);   // tippt wieder: kein Helfer mehr nötig
    const c = inhalte().byId.get(id); if (!c) return null;
    // Medikamente, Prophylaxen: Eine Kombination, die es so nicht gibt (z. B. falscher Zeitpunkt), kommt als stufen.length an: immer ein Fehlgriff
    const w = ohneStufen(c) ? 0 : int(wert, 0, c.stufen.length - (istBlatt(c) ? 0 : 1), -1);
    if (w < 0) return null;
    if (helfer && !trefferSuchen(t.run.auf, id, w, now)) return null;   // der Helfer greift nie daneben
    if (hatZustand(c)) {
      if (t.run.zustand[id] === w) return null; // steht schon so
      t.run.zustand[id] = w;
    }
    const ch = this.sweep(s);
    if (s.phase !== 'schicht') return { t, ch, tat: null };
    const k = sp.k, holder = trefferSuchen(t.run.auf, id, w, now);
    let tat;
    if (holder) {
      const a = t.run.auf[holder], h = s.players[holder];
      this.notieren({ pid, tun: id, w, erg: 'treffer', team: p.team, fuer: holder, aufgabe: a.id, bot: p.bot ? 1 : undefined, helfer: helfer ? 1 : undefined });
      if (!helfer) {   // Der Helfer bringt keine Punkte – er sorgt nur dafür, dass es weitergeht
        t.punkte[k] += PUNKTE_TREFFER; t.ok[k]++;
        p.st.tr++; p.sum.tr++; h.st.ok++; h.sum.ok++;
        if (a.sid && s.stat[a.sid]) s.stat[a.sid].ok[k]++;
      }
      if (helfer) {   // merken: tippt die Person gleich danach doch noch selbst, ist das kein Fehlgriff
        const g = (t.run.geholfen || (t.run.geholfen = [])).filter(x => now - x.at < HELFER_NACHHER_MS);
        g.push({ pid, c: id, w, at: now }); t.run.geholfen = g;
      }
      h.zuletzt = { id: a.id, ok: true, von: holder === pid ? '' : p.name, text: a.text, art: a.art, loesung: a.tipp };
      t.run.auf[holder] = null;
      (t.run.frei || (t.run.frei = {}))[holder] = now;
      if (sp.gleichzeitig) this.nachruecken(s, t, this.online(), this.abstand(sp, now));
      else this.aufgabeGeben(s, t, holder, PAUSE_OK, this.online());
      if (!t.run.hundert && prozent(t.punkte[k], t.ziel[k]) >= 100) t.run.hundert = now;
      tat = { t: 'tat', nr: sp.nr, c: id, w, ok: true, fuer: holder === pid ? '' : h.name };
    } else if (!helfer && (t.run.geholfen || []).some(x => x.pid === pid && x.c === id && x.w === w && now - x.at < HELFER_NACHHER_MS)) {
      // Der Helfer war eben schneller: zählt nicht als Fehlgriff (aber auch nicht doppelt)
      t.run.geholfen = t.run.geholfen.filter(x => !(x.pid === pid && x.c === id && x.w === w));
      tat = { t: 'tat', nr: sp.nr, c: id, w, ok: true, fuer: '' };
      this.notieren({ pid, tun: id, w, erg: 'nach-helfer', team: p.team });
    } else {
      t.punkte[k] += PUNKTE_FEHLGRIFF; t.fg[k]++;
      p.st.fg++; p.sum.fg++;
      tat = { t: 'tat', nr: sp.nr, c: id, w, ok: false };
      this.notieren({ pid, tun: id, w, erg: 'fehlgriff', team: p.team, offen: Object.values(t.run.auf).filter(Boolean).map(x => x.id), bot: p.bot ? 1 : undefined });
    }
    return { t, ch, tat };
  }

  // Für das Protokoll: Warum hat tun() einen Klick nicht gezählt?
  warumIgnoriert(s, pid, cid, wert, nr) {
    const sp = s.spiel, p = s.players[pid], now = this.io.now();
    if (!p) return 'unbekannt';
    if (s.phase !== 'schicht' || !sp || !sp.open) return 'keine-schicht';
    if (nr !== sp.nr) return 'alte-schicht';
    if (now < sp.startAt - 300) return 'zu-frueh';
    if (now > sp.endAt + GNADE) return 'zu-spaet';
    const t = s.teams[p.team];
    if (!t || !t.run) return 'keine-station';
    const id = String(cid || '');
    if (!(t.run.pult[pid] || []).includes(id)) return 'nicht-auf-pult';   // Handy zeigt ein altes Pult?
    const c = inhalte().byId.get(id);
    if (c && hatZustand(c) && t.run.zustand[id] === Number(wert)) return 'steht-schon-so';
    return 'ungueltig';
  }

  // Beim Ereignis mitgemacht. Hat es die ganze Station geschafft: Bonus. Rückgabe: die Station
  ereignisTun(s, pid, e, helfer = false) {
    const sp = s.spiel, p = s.players[pid], now = this.io.now();
    e.done[pid] = now;
    this.notieren({ pid, ereignisMit: e.eid, team: p.team, helfer: helfer ? 1 : undefined });
    const t = s.teams[p.team], ti = p.team, on = this.online(), k = sp.k;
    const pflicht = t.pids.filter(x => on.has(x) || e.done[x]);
    if (!e.bonus[ti] && pflicht.length && pflicht.every(x => e.done[x])) {
      const bonus = Math.max(2, Math.round(t.ziel[k] * EREIGNIS_BONUS));
      e.bonus[ti] = bonus;
      t.punkte[k] += bonus;
      if (t.run && !t.run.hundert && prozent(t.punkte[k], t.ziel[k]) >= 100) t.run.hundert = now;
    }
    return t;
  }

  // ---------- Computer-Mitspieler (Testlauf allein)
  // Läuft mit jedem Takt des Beamers (jede Sekunde). Jede Aufgabe, deren Element ein Computer-Mitspieler hat,
  // erledigt er nach 2–4 Sekunden (Situationen etwas später). Manchmal greift er erst daneben oder vergisst sie.
  // Rückgabe: Set der geänderten Stationen
  computerZug(s) {
    const ch = new Set(), sp = s.spiel;
    if (s.phase !== 'schicht' || !sp || !sp.open) return ch;
    const now = this.io.now(), I = inhalte();
    const zwischen = ([lo, hi]) => lo + Math.floor(this.r() * (hi - lo + 1));
    // Kennenlernen: Computer-Mitspieler sind nach ein paar Sekunden fertig
    if (sp.kennen && sp.kennen.aktiv) {
      sp.kennen.bot = sp.kennen.bot || {};
      for (const t of s.teams) for (const b of t.run ? t.pids.filter(pid => s.players[pid] && s.players[pid].bot) : []) {
        if (sp.kennen.fertig[b]) continue;
        if (!sp.kennen.bot[b]) sp.kennen.bot[b] = now + zwischen([3000, 9000]);
        if (now >= sp.kennen.bot[b]) { sp.kennen.fertig[b] = now; ch.add('alle'); }
      }
      if (ch.size && this.alleKennen(s)) this.kennenEnde(s);
      return ch;
    }
    const melden = (pid, tat) => { if (tat) for (const c of this.io.conns()) if ((c.meta || {}).pid === pid) c.send(tat); };
    s.teams.forEach((t, i) => {
      const run = t.run;
      if (!run || s.phase !== 'schicht') return;
      const bots = t.pids.filter(pid => s.players[pid] && s.players[pid].bot && run.pult[pid]);
      if (!bots.length) return;
      run.cpu = run.cpu || {};
      const offen = new Set();
      for (const [holder, a] of Object.entries(run.auf)) {
        if (!a || !s.players[holder]) continue;
        offen.add(String(a.id));
        let plan = run.cpu[a.id];
        if (!plan) {
          // Welcher Computer-Mitspieler hat ein passendes Element? (Sonst ist der Mensch dran.)
          let bot = null, ziel = null;
          for (const z of a.ziele) { bot = bots.find(b => run.pult[b].includes(z[0])); if (bot) { ziel = z; break; } }
          if (!bot) { run.cpu[a.id] = { aus: true }; continue; }
          const x = this.r(), vg = COMPUTER.vergessen[a.art] || 0;
          plan = run.cpu[a.id] = {
            bot, z: ziel.slice(), at: Math.max(now, a.startAt) + zwischen(a.art === 's' ? COMPUTER.situation : COMPUTER.direkt),
            art: x < vg ? 'vergessen' : x < vg + COMPUTER.fehlgriff ? 'fehlgriff' : 'ok',
          };
        }
        if (plan.aus || plan.fertig || now < plan.at) continue;
        if (plan.art === 'vergessen') { plan.fertig = true; continue; }
        if (plan.art === 'fehlgriff') {
          // Erst daneben (ein Element, das gerade niemand braucht), kurz danach richtig
          plan.art = 'ok'; plan.at = now + zwischen([1200, 2500]);
          const falsch = this.falscherGriff(run, plan.bot, I);
          if (falsch) { const r = this.tun(s, plan.bot, falsch[0], falsch[1], sp.nr); if (r) { melden(plan.bot, r.tat); for (const j of r.ch) ch.add(j); ch.add(i); } }
          continue;
        }
        plan.fertig = true;
        const r = this.tun(s, plan.bot, plan.z[0], plan.z[1], sp.nr);
        if (r) { melden(plan.bot, r.tat); for (const j of r.ch) ch.add(j); ch.add(i); }
        if (s.phase !== 'schicht') return;
      }
      for (const id of Object.keys(run.cpu)) if (!offen.has(id)) delete run.cpu[id];
      // Gemeinsames Ereignis: Computer-Mitspieler machen nach ein paar Sekunden mit
      for (const e of sp.ereignisse || []) {
        if (now < e.startAt || now > e.endAt) continue;
        e.cpu = e.cpu || {};
        for (const b of bots) {
          if (e.done[b]) continue;
          if (!e.cpu[b]) e.cpu[b] = e.startAt + zwischen(COMPUTER.ereignis);
          if (now >= e.cpu[b]) { this.ereignisTun(s, b, e); ch.add(i); }
        }
      }
    });
    return ch;
  }
  // Ein Griff daneben: ein Element des Computer-Mitspielers, das gerade keine Aufgabe braucht
  falscherGriff(run, pid, I) {
    const gebraucht = new Set();
    for (const a of Object.values(run.auf)) if (a) for (const z of a.ziele) gebraucht.add(z[0]);
    const frei = (run.pult[pid] || []).filter(id => !gebraucht.has(id) && I.byId.has(id));
    if (!frei.length) return null;
    const c = I.byId.get(frei[Math.floor(this.r() * frei.length)]);
    if (ohneStufen(c)) return [c.id, 0];
    const werte = c.stufen.map((_, w) => w).filter(w => !hatZustand(c) || w !== run.zustand[c.id]);
    return werte.length ? [c.id, werte[Math.floor(this.r() * werte.length)]] : null;
  }

  // ---------- Failsafe (siehe HELFER_… oben)
  // Diese Person tippt wieder (oder macht beim Kennenlernen/Ereignis mit): Zähler zurück, Helfer weg
  aktiv(s, pid) {
    const p = s.players[pid]; if (!p) return;
    p.tippAt = this.io.now(); p.leerVerpasst = 0;
    const t = p.team >= 0 ? s.teams[p.team] : null;
    if (t && t.run && t.run.helfer && t.run.helfer[pid]) { delete t.run.helfer[pid]; this.notieren({ team: p.team, pid, helfer: 'aus' }); }
  }
  // Eine Aufgabe ist verpasst: Wer daran beteiligt war und lange nichts getippt hat, bekommt ggf. einen Helfer.
  // Gezählt wird, wer einen gebrauchten Knopf hatte und selbst ruhig war – und die Person mit der Aufgabe nur, wenn die
  // Knopf-Besitzer gerade aktiv waren (dann hat sie die Aufgabe wohl nicht laut vorgelesen).
  passivPruefen(s, t, a, holder, now) {
    const run = t.run, sp = s.spiel;
    const ruhe = x => now - Math.max((s.players[x] && s.players[x].tippAt) || 0, sp.startAt);
    const besitzer = new Set();
    for (const z of a.ziele) for (const [pid, ids] of Object.entries(run.pult)) if (ids.includes(z[0]) && pid !== holder) besitzer.add(pid);
    const beteiligt = [...besitzer].filter(x => ruhe(x) >= HELFER_RUHE_MS * 2 / 3);
    if (!beteiligt.length && ruhe(holder) >= HELFER_RUHE_MS * 2 / 3) beteiligt.push(holder);
    for (const x of beteiligt) {
      const q = s.players[x];
      if (!q || q.bot || (run.helfer && run.helfer[x])) continue;
      q.leerVerpasst = (q.leerVerpasst || 0) + 1;
      if (q.leerVerpasst >= HELFER_VERPASST && ruhe(x) >= HELFER_RUHE_MS) {
        // Nie die letzte Person der Station, die noch ohne Helfer spielt (sonst gäbe es gar keine Aufgaben mehr)
        const on = this.online();
        if (!t.pids.some(pid => pid !== x && on.has(pid) && s.players[pid] && !(run.helfer && run.helfer[pid]))) continue;
        (run.helfer || (run.helfer = {}))[x] = now;
        this.notieren({ team: s.teams.indexOf(t), pid: x, helfer: 'an', ruhe: ruhe(x) });
      }
    }
  }
  // Der Helfer bedient die Knöpfe von Personen mit Helfer (und macht bei Ereignissen für sie mit). Rückgabe: geänderte Stationen
  helferZug(s) {
    const ch = new Set(), sp = s.spiel;
    if (s.phase !== 'schicht' || !sp || !sp.open || (sp.kennen && sp.kennen.aktiv)) return ch;
    const now = this.io.now(), I = inhalte();
    s.teams.forEach((t, i) => {
      const run = t.run;
      if (!run || !run.helfer || !Object.keys(run.helfer).length || s.phase !== 'schicht') return;
      for (const [, a] of Object.entries(run.auf)) {
        if (!a || now > a.endAt || now < a.startAt + Math.max(HELFER_MIN_MS, (a.endAt - a.startAt) * HELFER_ANTEIL)) continue;
        for (const z of a.ziele) {
          const owner = Object.keys(run.pult).find(pid => (run.pult[pid] || []).includes(z[0]));
          if (!owner || !run.helfer[owner] || !s.players[owner]) continue;
          const c = I.byId.get(z[0]);
          if (c && hatZustand(c) && run.zustand[z[0]] === z[1]) continue;
          const r = this.tun(s, owner, z[0], z[1], sp.nr, true);
          if (r) { for (const j of r.ch) ch.add(j); ch.add(i); break; }
        }
        if (s.phase !== 'schicht') return;
      }
      for (const e of sp.ereignisse || []) {
        if (now < e.startAt + HELFER_EREIGNIS_MS || now > e.endAt) continue;
        for (const pid of t.pids) if (run.helfer[pid] && !e.done[pid] && s.players[pid]) { this.ereignisTun(s, pid, e, true); ch.add(i); }
      }
    });
    return ch;
  }
  // Kennenlernen: Fehlen nur noch wenige und ist schon eine Weile niemand mehr fertig geworden, geht es los
  kennenFastFertig(s, now) {
    const sp = s.spiel, on = this.online();
    const alle = s.teams.flatMap(t => t.run ? t.pids.filter(pid => on.has(pid) && (t.run.pult[pid] || []).length) : []);
    const offen = alle.filter(pid => !sp.kennen.fertig[pid]);
    if (!offen.length || alle.length - offen.length < 1 || offen.length > Math.max(1, Math.floor(alle.length / 4))) return false;
    const letzte = Math.max(sp.kennen.beginn || 0, ...Object.values(sp.kennen.fertig));
    if (now - letzte < KENNEN_WARTEN_MS) return false;
    for (const pid of offen) sp.kennen.fertig[pid] = now;
    this.notieren({ kennenHelfer: offen });
    return true;
  }

  // ---------- Stationen
  entfernen(s, pid) {
    this.ausTeam(s, pid);
    delete s.players[pid]; s.order = s.order.filter(p => p !== pid);
    for (const c of this.io.conns()) if ((c.meta || {}).pid === pid) c.send({ t: 'kicked' });
  }
  inTeam(s, pid, ti) {
    const p = s.players[pid], t = s.teams[ti];
    if (!p || !t) return;
    if (!t.pids.includes(pid)) t.pids.push(pid);
    p.team = ti;
    const sp = s.spiel;
    if (s.phase !== 'schicht' || !sp || !sp.open) return;
    // Mitten in der Schicht: eigenes Pult aus den noch freien Bedienelementen und eine Aufgabe
    const now = this.io.now(), k = sp.k, I = inhalte();
    if (!p.st) p.st = neueStats();
    if (!p.sum) p.sum = neueStats();
    if (!t.run) t.run = { pult: {}, zustand: {}, auf: {}, letzte: {}, kuerzlich: [], verpasst: [], hundert: 0 };
    const benutzt = new Set(Object.values(t.run.pult).flat());
    const andere = Object.values(t.run.pult).map(l => l.length);
    const kk = Math.max(1, andere.length ? Math.max(...andere) : proHandy(k, 1, I.katalog.length, sp.schwierigkeit));
    const ids = pultVerteilen([pid], kk, pool(sp.themen, I.katalog, this.r, benutzt, sp.medAJ, sp.gruppenAus || [], sp.assessment), this.r, stufe(sp.schwierigkeit).maxListen)[pid];
    t.run.pult[pid] = ids;
    (t.run.neu || (t.run.neu = {}))[pid] = ids;
    Object.assign(t.run.zustand, startZustand(ids, I.byId, this.r));
    t.run.auf[pid] = null;
    const rest = Math.max(0, sp.endAt - Math.max(now, sp.startAt));
    if (!sp.gleichzeitig || t.pids.length <= sp.gleichzeitig) t.ziel[k] += zielPunkte(1, rest, sp.anteil, sp.zielF || sp.tempoF);
    if (sp.kennen && sp.kennen.aktiv) return; // erst nach dem Kennenlernen
    if (sp.gleichzeitig) this.nachruecken(s, t, this.online(), Math.max(1500, sp.startAt - now + 500));
    else this.aufgabeGeben(s, t, pid, Math.max(1500, sp.startAt - now + 500), this.online());
  }

  ausTeam(s, pid) {
    const p = s.players[pid];
    if (!p || p.team < 0) return;
    const t = s.teams[p.team];
    p.team = -1;
    if (!t) return;
    t.pids = t.pids.filter(x => x !== pid);
    const run = t.run, sp = s.spiel;
    if (!run) return;
    const weg = new Set(run.pult[pid] || []);
    delete run.pult[pid]; delete run.auf[pid]; delete run.letzte[pid];
    for (const id of weg) delete run.zustand[id];
    if (s.phase === 'schicht' && sp && sp.open) {
      const now = this.io.now(), k = sp.k;
      const rest = Math.max(0, sp.endAt - Math.max(now, sp.startAt));
      if (!sp.gleichzeitig || t.pids.length < sp.gleichzeitig) t.ziel[k] = t.pids.length ? Math.max(2, t.ziel[k] - zielPunkte(1, rest, sp.anteil, sp.zielF || sp.tempoF)) : t.ziel[k];
      // Aufgaben, deren Bedienelemente weg sind, ersetzen (ohne Strafe)
      for (const [h, a] of Object.entries(run.auf)) {
        if (!a || !a.ziele.some(z => weg.has(z[0]))) continue;
        a.ziele = a.ziele.filter(z => !weg.has(z[0]));
        if (a.ziele.length) { a.tipp = zieleText(a.ziele, inhalte().byId); continue; }
        run.auf[h] = null;
        if (!sp.gleichzeitig) this.aufgabeGeben(s, t, h, 600, this.online());
      }
      if (sp.gleichzeitig && !(sp.kennen && sp.kennen.aktiv)) this.nachruecken(s, t, this.online(), 600);
    }
  }

  kleinste(s, ohne = -1) {
    let best = -1;
    s.teams.forEach((t, i) => { if (i !== ohne && (best < 0 || t.pids.length < s.teams[best].pids.length)) best = i; });
    return best;
  }
  // Station voll? (Die kleinste Station nimmt immer noch jemanden auf)
  voll(s, ti) {
    const n = s.order.filter(pid => s.players[pid]).length;
    const len = s.teams[ti].pids.length;
    return len >= wahlMax(n, s.teams.length) && len > Math.min(...s.teams.map(t => t.pids.length));
  }
  async wahlEnde(s) {
    if (s.phase !== 'wahl' || !s.wahl || this.io.now() < s.wahl.endAt) return;
    this.verteilen(s);
    await this.persist(); this.pushAll();
  }
  // Ende der Wahl: Wer keine Station hat, kommt in die kleinste. Leere Stationen fallen weg, niemand bleibt allein.
  verteilen(s) {
    for (const pid of mischen(s.order.filter(p => s.players[p] && s.players[p].team < 0), this.r)) {
      this.inTeam(s, pid, this.kleinste(s));
      s.players[pid].zugeteilt = true;
    }
    while (s.teams.length > 1) {
      const leer = s.teams.findIndex(t => !t.pids.length);
      if (leer >= 0) { this.teamEntfernen(s, leer); continue; }
      const allein = s.teams.findIndex(t => t.pids.length === 1);
      if (allein < 0) break;
      const pid = s.teams[allein].pids[0];
      this.ausTeam(s, pid);
      this.inTeam(s, pid, this.kleinste(s, allein));
      s.players[pid].zugeteilt = true;
    }
    s.wahl = null; s.phase = 'teams';
  }
  teamEntfernen(s, ti) {
    s.teams.splice(ti, 1);
    s.teams.forEach((t, i) => t.pids.forEach(pid => { if (s.players[pid]) s.players[pid].team = i; }));
  }

  // ---------- Schichten
  startSchicht(s, k) {
    const now = this.io.now(), cfg = s.cfg, I = inhalte();
    if (k === 0) {
      s.stat = {};
      for (const t of s.teams) Object.assign(t, { punkte: leer3(), ziel: leer3(), ok: leer3(), fg: leer3(), vp: leer3() });
      for (const pid of s.order) s.players[pid].sum = neueStats();
    }
    s.nr++;
    const anteil = (ANWEISUNGEN[cfg.anweisungen] || ANWEISUNGEN.steigend).anteil[k];
    const sk = stufeK(cfg.schwierigkeit, k), tempoF = sk.f;
    const sp = s.spiel = {
      nr: s.nr, k, startAt: now + VORLAUF_START, endAt: now + VORLAUF_START + cfg.dauer * 1000, open: true,
      anteil, tempoF, dauer: cfg.dauer, themen: cfg.themen.slice(), anweisungen: cfg.anweisungen, medAJ: cfg.medAJ, schwierigkeit: cfg.schwierigkeit,
      gruppenAus: gruppenPause(cfg.themen, k), // Listen-Themen: abwechselnd Pause, wenn mehr als zwei an sind
      assessment: cfg.assessment,
      zielF: sk.fZiel, gleichzeitig: sk.gleichzeitig, nacheinander: sk.plan, abstand: sk.abstand, // Ultra leicht bis Leicht: Aufgaben nacheinander
    };
    // Ultra leicht, Sehr leicht, Leicht: Vor jedem Dienst probiert jede Person ihre neuen Knöpfe aus
    // (vor dem Frühdienst höchstens KENNEN_MS, danach die Hälfte; wer fertig ist, wartet auf die anderen)
    if (stufe(cfg.schwierigkeit).kennenlernen) {
      sp.kennen = { aktiv: true, k, beginn: now, bisAt: now + (k === 0 ? KENNEN_MS : KENNEN_MS / 2), fertig: {} };
      sp.startAt = sp.kennen.bisAt + VORLAUF_START;
      sp.endAt = sp.startAt + cfg.dauer * 1000;
    }
    for (const pid of s.order) { const p = s.players[pid]; p.st = neueStats(); p.zuletzt = null; p.leerVerpasst = 0; if (!p.sum) p.sum = neueStats(); }
    const on = this.online();
    for (const t of s.teams) {
      t.pids = t.pids.filter(pid => s.players[pid]);
      t.punkte[k] = 0; t.ok[k] = 0; t.fg[k] = 0; t.vp[k] = 0;
      t.ziel[k] = t.pids.length ? zielPunkte(sp.gleichzeitig ? Math.min(sk.mittel, t.pids.length) : t.pids.length, cfg.dauer * 1000, anteil, sp.zielF) : 0;
      const vorher = (k > 0 && t.run && t.run.pult) || {}; // Pulte der letzten Schicht (für „neue Knöpfe“)
      t.run = null;
      if (!t.pids.length) continue;
      const kk = proHandy(k, t.pids.length, I.katalog.length, cfg.schwierigkeit);
      const pult = pultVerteilen(t.pids, kk, pool(cfg.themen, I.katalog, this.r, undefined, cfg.medAJ, sp.gruppenAus, cfg.assessment), this.r, stufe(cfg.schwierigkeit).maxListen);
      t.run = { pult, zustand: startZustand(Object.values(pult).flat(), I.byId, this.r), auf: {}, letzte: {}, kuerzlich: [], verpasst: [], hundert: 0 };
      for (const pid of t.pids) t.run.auf[pid] = null;
      t.run.frei = {};
      // Neue Knöpfe dieser Schicht; wer keine hat, muss nichts ausprobieren
      t.run.neu = Object.fromEntries(t.pids.map(pid => [pid, (pult[pid] || []).filter(id => !(vorher[pid] || []).includes(id))]));
      if (sp.kennen) { for (const pid of t.pids) if (!t.run.neu[pid].length) sp.kennen.fertig[pid] = now; }
      else this.ersteAufgaben(s, t, on);
    }
    // Ab dem Spätdienst: gemeinsame Ereignisse und Störungen auf einzelnen Handys
    sp.ereignisse = [];
    if (k >= 1 && cfg.stoerungen === 'an') {
      ereignisPlan(k, cfg.dauer, this.r).forEach((e, j) => {
        const at = sp.startAt + Math.round(cfg.dauer * 1000 * e.anteil);
        sp.ereignisse.push({ eid: j + 1, art: e.art, at, startAt: at + EREIGNIS_VORLAUF, endAt: at + EREIGNIS_VORLAUF + EREIGNIS_DAUER, aktiv: false, done: {}, bonus: {} });
      });
      for (const t of s.teams) if (t.run) t.run.stoer = this.stoerPlan(s, t);
    }
    // Hat niemand neue Knöpfe, geht es gleich los
    this.notieren({ schicht: k, nr: sp.nr, startAt: sp.startAt, endAt: sp.endAt, kennen: !!sp.kennen, schwierigkeit: cfg.schwierigkeit, dauer: cfg.dauer, anweisungen: cfg.anweisungen, stoerungen: cfg.stoerungen, stationen: s.teams.map(t => t.pids.slice()) });
    if (sp.kennen && this.alleKennen(s)) this.kennenEnde(s);
    s.phase = 'schicht';
  }

  // Die ersten Aufgaben einer Station kommen leicht versetzt, damit nicht alle gleichzeitig rufen
  ersteAufgaben(s, t, on) {
    const sp = s.spiel, vor = Math.max(300, sp.startAt - this.io.now());
    if (sp.gleichzeitig) this.nachruecken(s, t, on, vor + Math.floor(this.r() * 1500));
    else for (const pid of t.pids) if (on.has(pid)) this.aufgabeGeben(s, t, pid, vor + Math.floor(this.r() * 1500), on);
  }
  // Ultra leicht bis Leicht: nur so viele Aufgaben gleichzeitig pro Station. Einen freien Platz bekommt, wer am längsten keine Aufgabe hatte
  nachruecken(s, t, on, pause) {
    const sp = s.spiel, run = t.run;
    if (!run || !sp || !sp.gleichzeitig) return false;
    const frei = run.frei || (run.frei = {});
    let platz = this.gleichzeitig(sp, this.io.now()) - t.pids.filter(pid => run.auf[pid]).length, neu = false;
    const reihe = t.pids.filter(pid => s.players[pid] && on.has(pid) && !run.auf[pid] && (run.pult[pid] || []).length && !(run.helfer && run.helfer[pid]))
      .sort((a, b) => (frei[a] || 0) - (frei[b] || 0));
    for (const pid of reihe) {
      if (platz <= 0) break;
      this.aufgabeGeben(s, t, pid, pause, on);
      if (run.auf[pid]) { platz--; neu = true; }
    }
    return neu;
  }
  // Wie viele Aufgaben gerade gleichzeitig laufen dürfen (z. B. im Nachtdienst erst eine, später zwei)
  gleichzeitig(sp, now) {
    if (!sp.nacheinander) return sp.gleichzeitig;
    return gleichzeitigJetzt(sp.nacheinander, Math.max(0, Math.min(1, (now - sp.startAt) / Math.max(1, sp.endAt - sp.startAt))));
  }
  // Pause zwischen zwei Aufgaben (Ultra leicht bis Leicht): wird im Lauf der Schicht kürzer
  abstand(sp, now) {
    if (!sp.abstand) return PAUSE_OK;
    const [a, b] = sp.abstand, x = Math.max(0, Math.min(1, (now - sp.startAt) / Math.max(1, sp.endAt - sp.startAt)));
    return Math.round(a + (b - a) * x);
  }
  // Kennenlernen: Haben alle verbundenen Personen ihre Knöpfe ausprobiert?
  alleKennen(s) {
    const sp = s.spiel, on = this.online();
    const alle = s.teams.flatMap(t => t.run ? t.pids.filter(pid => on.has(pid) && (t.run.pult[pid] || []).length) : []);
    return alle.length > 0 && alle.every(pid => sp.kennen.fertig[pid]);
  }
  // Kennenlernen vorbei: Countdown, dann beginnt der Frühdienst
  kennenEnde(s) {
    const sp = s.spiel, now = this.io.now();
    if (!sp || !sp.kennen || !sp.kennen.aktiv) return;
    sp.kennen.aktiv = false;
    this.notieren({ kennenEnde: sp.nr });
    const vorher = sp.startAt;
    sp.startAt = Math.min(sp.startAt, now + VORLAUF_START);
    sp.endAt = sp.startAt + sp.dauer * 1000;
    // Ereignisse und Störungen rücken mit nach vorn
    const d = sp.startAt - vorher;
    if (d) {
      for (const e of sp.ereignisse || []) { e.at += d; e.startAt += d; e.endAt += d; }
      for (const t of s.teams) for (const x of (t.run && t.run.stoer) || []) x.at += d;
    }
    const on = this.online();
    for (const t of s.teams) if (t.run) this.ersteAufgaben(s, t, on);
  }

  // Störungen einer Station: alle 30–60 Sekunden auf einem zufälligen Handy, nicht während eines Ereignisses
  stoerPlan(s, t) {
    const sp = s.spiel, plan = [], arten = Object.keys(STOERUNGEN);
    const rand = (lo, hi) => lo + Math.floor(this.r() * (hi - lo + 1));
    for (let at = sp.startAt + rand(12000, 22000); at < sp.endAt - 12000; at += rand(...STOER_ABSTAND)) {
      const e = sp.ereignisse.find(x => at > x.at - 4000 && at < x.endAt + 3000);
      if (e) { at = e.endAt + rand(3000, 8000); if (at >= sp.endAt - 12000) break; } // nach dem Ereignis
      const pid = t.pids[Math.floor(this.r() * t.pids.length)];
      const ids = mischen(t.run.pult[pid] || [], this.r).slice(0, rand(1, 2));
      if (!ids.length) continue;
      plan.push({ sid: plan.length + 1, pid, at, art: arten[Math.floor(this.r() * arten.length)], ziele: ids });
    }
    return plan;
  }
  aktivesEreignis(sp, zeit) { return (sp.ereignisse || []).find(e => zeit >= e.at - 500 && zeit < e.endAt); }

  aufgabeGeben(s, t, pid, pause, on) {
    const run = t.run, sp = s.spiel, I = inhalte(), now = this.io.now();
    if (!run || !sp || !sp.open) return;
    if (run.helfer && run.helfer[pid]) { run.auf[pid] = null; return; }   // Failsafe: keine eigenen Aufgaben, auf die alle warten
    // Während eines Ereignisses gibt es keine neuen Aufgaben: die nächste kommt danach
    const ev = this.aktivesEreignis(sp, now + pause);
    if (ev) pause = ev.endAt - now + 800;
    if (now + pause > sp.endAt - 1500) { run.auf[pid] = null; return; } // kurz vor Schluss: nichts Neues mehr
    s.aid++;
    const a = neueAufgabe({
      pult: run.pult, zustand: run.zustand, auf: run.auf, holder: pid, online: on, anteil: sp.anteil, k: sp.k, tempoF: sp.tempoF, ohneAb: stufe(sp.schwierigkeit).ohneAb,
      byId: I.byId, situationen: I.situationen, kuerzlich: run.kuerzlich, letzte: run.letzte[pid], r: this.r, now, pause, id: s.aid,
    });
    run.auf[pid] = a;
    if (!a) return;
    this.notieren({ team: s.teams.indexOf(t), pid, aufgabe: a.id, art: a.art, text: a.text, ziele: a.ziele, startAt: a.startAt, endAt: a.endAt, online: on.has(pid) });
    run.letzte[pid] = a.ziele[0][0];
    if (a.sid) {
      run.kuerzlich.push(a.sid);
      if (run.kuerzlich.length > 10) run.kuerzlich.shift();
      const sit = I.situationen.find(x => x.sid === a.sid);
      const st = s.stat[a.sid] || (s.stat[a.sid] = { t: a.text, l: sit ? zieleText(sit.ziele, I.byId) : a.tipp, n: leer3(), ok: leer3(), vp: leer3() });
      st.n[sp.k]++;
    }
  }

  // Abgelaufene Aufgaben ersetzen, fehlende verteilen, Schichtende prüfen.
  // Rückgabe: Set der geänderten Stationen (oder 'alle')
  sweep(s) {
    const ch = new Set(), sp = s.spiel;
    if (s.phase !== 'schicht' || !sp || !sp.open) return ch;
    const now = this.io.now();
    if (now >= sp.endAt) { this.schichtSchliessen(s); ch.add('alle'); return ch; }
    // Kennenlernen: noch keine Aufgaben; vorbei, wenn alle fertig sind oder die Zeit um ist
    if (sp.kennen && sp.kennen.aktiv) {
      if (now >= sp.kennen.bisAt || this.alleKennen(s)) { this.kennenEnde(s); ch.add('alle'); }
      else if (this.kennenFastFertig(s, now)) { this.kennenEnde(s); ch.add('alle'); }
      return ch;
    }
    const on = this.online(), k = sp.k;
    // Ein Ereignis beginnt: laufende Aufgaben pausieren (ihre Zeit verlängert sich um die Dauer des Ereignisses)
    for (const e of sp.ereignisse || []) {
      if (e.aktiv || now < e.at) continue;
      e.aktiv = true;
      this.notieren({ ereignis: e.eid, art: e.art });
      const plus = Math.max(0, e.endAt - now) + 800;
      for (const t of s.teams) if (t.run) for (const a of Object.values(t.run.auf)) if (a && a.endAt > now - GNADE) a.endAt += plus;
      ch.add('alle');
    }
    s.teams.forEach((t, i) => {
      const run = t.run; if (!run) return;
      for (const pid of t.pids) {
        const a = run.auf[pid], p = s.players[pid];
        if (!p) continue;
        if (a && now > a.endAt + GNADE) {
          t.vp[k]++; p.st.vp++; p.sum.vp++;
          this.notieren({ team: i, pid, verpasst: a.id });
          this.passivPruefen(s, t, a, pid, now);
          if (a.sid) {
            if (s.stat[a.sid]) s.stat[a.sid].vp[k]++;
            if (!run.verpasst.some(v => v.sid === a.sid)) run.verpasst.push({ sid: a.sid, text: a.text, loesung: a.tipp });
          }
          p.zuletzt = { id: a.id, ok: false, text: a.text, art: a.art, loesung: a.tipp };
          run.auf[pid] = null;
          (run.frei || (run.frei = {}))[pid] = now;
          if (sp.gleichzeitig) this.nachruecken(s, t, on, a.art === 's' ? PAUSE_VERPASST_SIT : PAUSE_VERPASST);
          else if (on.has(pid)) this.aufgabeGeben(s, t, pid, a.art === 's' ? PAUSE_VERPASST_SIT : PAUSE_VERPASST, on);
          ch.add(i);
        } else if (!a && on.has(pid) && now < sp.endAt - 2000 && !sp.gleichzeitig) {
          this.aufgabeGeben(s, t, pid, Math.max(300, sp.startAt - now), on);
          if (run.auf[pid]) ch.add(i);
        }
      }
      if (sp.gleichzeitig && now < sp.endAt - 2000 && this.nachruecken(s, t, on, Math.max(300, sp.startAt - now))) ch.add(i);
    });
    return ch;
  }

  schichtSchliessen(s) {
    const sp = s.spiel;
    if (!sp || !sp.open) return;
    sp.open = false; sp.endedAt = this.io.now();
    this.notieren({ schichtEnde: sp.k, nr: sp.nr });
    for (const t of s.teams) if (t.run) for (const pid of Object.keys(t.run.auf)) t.run.auf[pid] = null;
    s.phase = sp.k >= 2 ? 'ende' : 'uebergabe';
  }

  // ---------- Sicht auf den Raum
  online() {
    const set = new Set();
    for (const c of this.io.conns()) { const m = c.meta || {}; if (m.role === 'player' && c.ws !== this.closing) set.add(m.pid); }
    // Computer-Mitspieler sind immer da (auch ohne geöffnete Testansicht)
    if (this.s) for (const pid of this.s.order) if (this.s.players[pid] && this.s.players[pid].bot) set.add(pid);
    return set;
  }
  knifflig(k) {
    const list = Object.values(this.s.stat || {}).map(x => {
      const n = k == null ? x.n.reduce((a, b) => a + b, 0) : x.n[k];
      const vp = k == null ? x.vp.reduce((a, b) => a + b, 0) : x.vp[k];
      return { text: x.t, loesung: x.l, n, vp };
    }).filter(x => x.vp > 0);
    list.sort((a, b) => (b.vp - a.vp) || (b.vp / b.n - a.vp / a.n));
    return list.slice(0, 5);
  }
  teamSicht(t, i, on, mitPid) {
    const s = this.s, sp = s.spiel, k = sp ? sp.k : 0;
    return {
      i, s: t.s, name: stationName(t.s),
      mitglieder: t.pids.filter(pid => s.players[pid]).map(pid => ({ pid: mitPid ? pid : undefined, name: s.players[pid].name, online: on.has(pid), zugeteilt: !!s.players[pid].zugeteilt, bot: !!s.players[pid].bot })),
      punkte: t.punkte, ziel: t.ziel, ok: t.ok, fg: t.fg, vp: t.vp,
      prozent: t.ziel.map((z, j) => prozent(t.punkte[j], z)), gesamt: gesamt(t, k), hundert: t.run ? t.run.hundert : 0,
    };
  }
  roomMsg() {
    const s = this.s, on = this.online(), sp = s.spiel;
    const players = s.order.filter(p => s.players[p]).map(pid => ({ pid, name: s.players[pid].name, online: on.has(pid), team: s.players[pid].team, bot: !!s.players[pid].bot }));
    const k = sp ? sp.k : 0;
    return {
      t: 'room', code: s.code, phase: s.phase, cfg: s.cfg, now: this.io.now(), players,
      teamModus: s.teamModus, wahl: s.wahl, wahlMax: s.teams.length ? wahlMax(players.length, s.teams.length) : 0,
      teams: s.teams.map((t, i) => this.teamSicht(t, i, on, true)),
      spiel: sp ? { nr: sp.nr, k, startAt: sp.startAt, endAt: sp.endAt, open: sp.open, anteil: sp.anteil, dauer: sp.dauer, anweisungen: sp.anweisungen, schwierigkeit: sp.schwierigkeit || 'mittel',
        kennen: sp.kennen && sp.kennen.aktiv ? { k: sp.kennen.k || 0, bisAt: sp.kennen.bisAt, stand: s.teams.map(t => ({ fertig: t.pids.filter(x => sp.kennen.fertig[x]).length, von: t.pids.filter(x => on.has(x) || sp.kennen.fertig[x]).length })) } : null,
        ereignisse: (sp.ereignisse || []).map(e => ({ eid: e.eid, art: e.art, at: e.at, startAt: e.startAt, endAt: e.endAt,
          stand: s.teams.map((t, i) => ({ fertig: t.pids.filter(x => e.done[x]).length, von: t.pids.filter(x => on.has(x) || e.done[x]).length, bonus: e.bonus[i] || 0 })) })) } : null,
      rang: sp ? rangliste(s.teams, k) : [], gesamtRang: sp ? gesamtRangliste(s.teams, k) : [],
      knifflig: sp ? this.knifflig(k) : [], kniffligAlle: s.phase === 'ende' ? this.knifflig(null) : [],
      warnungen: inhalte().warnungen.slice(0, 8),
    };
  }
  youMsg(pid) {
    const s = this.s, p = s.players[pid] || null, sp = s.spiel, I = inhalte();
    const t = p && p.team >= 0 ? s.teams[p.team] : null;
    const on = this.online();
    const msg = { t: 'you', phase: s.phase, now: this.io.now(), me: null, team: null, spiel: null, pult: null, zustand: null, auf: null };
    if (!p) return msg;
    msg.me = { name: p.name, st: p.st, sum: p.sum, zuletzt: p.zuletzt, zugeteilt: !!p.zugeteilt, bot: !!p.bot };
    // Station wählen: während der Wahl, oder später als Nachzügler ohne Station
    if (s.phase === 'wahl' || (s.teamModus === 'selbst' && p.team < 0 && s.teams.length && ['teams', 'schicht', 'uebergabe', 'ende'].includes(s.phase))) {
      msg.wahl = {
        endAt: s.phase === 'wahl' && s.wahl ? s.wahl.endAt : 0, meine: p.team,
        max: wahlMax(s.order.filter(x => s.players[x]).length, s.teams.length),
        stationen: s.teams.map((t, i) => ({ i, s: t.s, name: stationName(t.s), namen: t.pids.map(x => s.players[x].name), voll: i !== p.team && this.voll(s, i) })),
      };
    }
    msg.schwierigkeit = s.cfg.schwierigkeit;
    if (sp) msg.spiel = { nr: sp.nr, k: sp.k, startAt: sp.startAt, endAt: sp.endAt, open: sp.open, dauer: sp.dauer, anteil: sp.anteil, anweisungen: sp.anweisungen, stoerungen: s.cfg.stoerungen, schwierigkeit: sp.schwierigkeit || 'mittel' };
    if (!t) return msg;
    msg.team = this.teamSicht(t, p.team, on, false);
    msg.team.mitglieder.forEach((m, j) => { m.ich = t.pids.filter(x => s.players[x])[j] === pid; });
    if (sp && (s.phase === 'uebergabe' || s.phase === 'ende' || s.phase === 'schicht')) {
      const r = rangliste(s.teams, sp.k), g = gesamtRangliste(s.teams, sp.k);
      msg.team.platz = r.indexOf(p.team) + 1; msg.team.von = r.length;
      msg.team.gesamtPlatz = g.indexOf(p.team) + 1;
      if (s.phase !== 'schicht') {
        msg.rang = g.map(i => ({ name: stationName(s.teams[i].s), s: s.teams[i].s, gesamt: gesamt(s.teams[i], sp.k), ich: i === p.team }));
        msg.verpasst = t.run ? t.run.verpasst : [];
      }
    }
    if (s.phase === 'schicht' && t.run && t.run.pult[pid]) {
      msg.pult = t.run.pult[pid].map(id => { const c = I.byId.get(id); return c ? pultSicht(c) : null; }).filter(Boolean);
      msg.zustand = {};
      for (const id of t.run.pult[pid]) if (id in t.run.zustand) msg.zustand[id] = t.run.zustand[id];
      const a = t.run.auf[pid];
      if (a) msg.auf = { id: a.id, art: a.art, text: a.text, tipp: a.art === 's' ? a.tipp : '', tippAb: stufe(sp.schwierigkeit).tippAb, selbst: !!a.selbst, startAt: a.startAt, endAt: a.endAt };
      msg.verblasst = verblasstMs(sp.k, sp.schwierigkeit);
      // Kennenlernen (Ultra leicht bis Leicht): für jeden neuen Knopf eine Anweisung zum Ausprobieren
      if (sp.kennen && sp.kennen.aktiv) msg.kennen = { k: sp.kennen.k || 0, bisAt: sp.kennen.bisAt, ich: !!sp.kennen.fertig[pid],
        fertig: t.pids.filter(x => sp.kennen.fertig[x]).length, von: t.pids.filter(x => on.has(x) || sp.kennen.fertig[x]).length,
        schritte: kennenSchritte((t.run.neu && t.run.neu[pid]) || t.run.pult[pid], t.run.zustand, I.byId) };
      // Störungen auf diesem Handy (mit Zeitpunkt) und gemeinsame Ereignisse mit dem Stand der eigenen Station
      msg.stoerungen = (t.run.stoer || []).filter(x => x.pid === pid).map(x => ({ sid: x.sid, at: x.at, art: x.art, ziele: x.ziele }));
      msg.ereignisse = (sp.ereignisse || []).map(e => ({ eid: e.eid, art: e.art, at: e.at, startAt: e.startAt, endAt: e.endAt, ich: !!e.done[pid],
        fertig: t.pids.filter(x => e.done[x]).length, von: t.pids.filter(x => on.has(x) || e.done[x]).length, bonus: e.bonus[p.team] || 0 }));
    }
    return msg;
  }
  pushTeachers() {
    if (!this.s) return;
    let msg = null;
    for (const c of this.io.conns()) if ((c.meta || {}).role === 'teacher') { msg = msg || JSON.stringify(this.roomMsg()); c.sendRaw(msg); }
  }
  pushTeam(t, ohne) {
    if (!this.s || !t) return;
    const set = new Set(t.pids), an = [];
    for (const c of this.io.conns()) { const m = c.meta || {}; if (m.role === 'player' && set.has(m.pid) && m.pid !== ohne) { c.send(this.youMsg(m.pid)); an.push(m.pid); } }
    this.notieren({ push: this.s.teams.indexOf(t), an });
  }
  pushPlayers() {
    if (!this.s) return;
    const an = [];
    for (const c of this.io.conns()) { const m = c.meta || {}; if (m.role === 'player') { c.send(this.youMsg(m.pid)); an.push(m.pid); } }
    this.notieren({ push: 'alle', an });
  }
  pushAll() { this.pushTeachers(); this.pushPlayers(); }
}
