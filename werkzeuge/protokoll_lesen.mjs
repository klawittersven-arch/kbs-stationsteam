// Stationsteam-Protokoll lesbar machen (Fehlersuche).
//   node werkzeuge/protokoll_lesen.mjs Stationsteam-Protokoll_ABCDE_2026-12-14_1602.json      → Auffälligkeiten + Übersicht
//   node werkzeuge/protokoll_lesen.mjs Datei.json --zeitleiste [--station 2] [--schicht 1]     → zusätzlich die Zeitleiste
// Das Protokoll kommt vom Beamer: „Sitzung“ → „📋 Protokoll herunterladen (Fehlersuche)“.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SCHICHT = ['Frühdienst', 'Spätdienst', 'Nachtdienst'];

// Auswertung (auch für Tests): { hinweise: [Text], nichtBenachrichtigt: [...], personen: {pid: {...}}, stationen: [...] }
export function auswerten(P) {
  const E = P.eintraege || [];
  const name = pid => (P.namen && P.namen[pid]) || (pid ? '(' + String(pid).slice(0, 6) + ')' : '–');
  const hinweise = [], nichtBenachrichtigt = [];
  const online = new Map();                 // pid → verbunden?
  const personen = {};
  const per = pid => personen[pid] || (personen[pid] = { name: name(pid), auf: 0, zu: 0, geraet: new Set(), treffer: 0, fehlgriff: 0, ignoriert: 0, verpasst: 0, zeitNichts: 0, laengsteLuecke: 0 });
  let schicht = null;                       // aktuelle Schicht { k, startAt, schwierigkeit }
  const offeneAufgaben = new Map();         // aufgabe-id → { pid, t, text }
  const letzteFrei = new Map();             // pid → Zeitpunkt, seit dem die Person keine Aufgabe hat
  const stationen = {};
  const st = (team, k) => { const key = team + '|' + k; return stationen[key] || (stationen[key] = { team, k, treffer: 0, fehlgriff: 0, verpasst: 0, aufgaben: 0 }); };

  for (let i = 0; i < E.length; i++) {
    const e = E[i];
    if (e.verbindung === 'auf' && e.pid) {
      online.set(e.pid, true); const p = per(e.pid); p.auf++; if (e.geraet) p.geraet.add(e.geraet);
      if (schicht && ![...offeneAufgaben.values()].some(a => a.pid === e.pid)) letzteFrei.set(e.pid, e.t);   // Wartezeit zählt erst ab jetzt
    }
    if (e.verbindung === 'zu' && e.pid) { online.set(e.pid, false); per(e.pid).zu++; letzteFrei.delete(e.pid); }
    if (e.schicht !== undefined) { schicht = { k: e.schicht, startAt: e.startAt, schwierigkeit: e.schwierigkeit }; letzteFrei.clear(); for (const l of e.stationen || []) for (const pid of l) letzteFrei.set(pid, e.startAt); }
    if (e.schichtEnde !== undefined) { schicht = null; offeneAufgaben.clear(); letzteFrei.clear(); }
    if (e.aufgabe !== undefined && e.ziele) {
      offeneAufgaben.set(e.aufgabe, { pid: e.pid, t: e.t, text: e.text });
      if (schicht) st(e.team, schicht.k).aufgaben++;
      // Hat das Handy von seiner neuen Aufgabe erfahren? Der Server schickt den Stand sofort (in derselben Verarbeitung,
      // also nach wenigen Millisekunden). Was erst später kommt, ist eine zufällige Rettung durch eine andere Aktion.
      if (online.get(e.pid) !== false) {
        let ok = false;
        for (let j = i + 1; j < E.length && E[j].t <= e.t + 250; j++) if (E[j].push !== undefined && (E[j].an || []).includes(e.pid)) { ok = true; break; }
        if (!ok) nichtBenachrichtigt.push({ t: e.t, pid: e.pid, text: e.text });
      }
      // Lange ohne Aufgabe (nur „Mittel“ und „Schwer“: dort hat normalerweise jede Person immer eine Aufgabe)
      const frei = letzteFrei.get(e.pid);
      if (frei !== undefined && schicht && ['mittel', 'schwer'].includes(schicht.schwierigkeit)) {
        const luecke = e.startAt - Math.max(frei, schicht.startAt);
        const p = per(e.pid); p.laengsteLuecke = Math.max(p.laengsteLuecke, luecke);
        if (luecke > 20000) hinweise.push(SCHICHT[schicht.k] + ': ' + name(e.pid) + ' war ' + Math.round(luecke / 1000) + ' s ohne Aufgabe (bis ' + zeit(e.t) + ')');
      }
      letzteFrei.delete(e.pid);
    }
    if (e.erg === 'treffer') { if (!e.helfer) per(e.pid).treffer++; if (schicht) st(e.team, schicht.k).treffer++; const a = offeneAufgaben.get(e.aufgabe); if (a) { offeneAufgaben.delete(e.aufgabe); letzteFrei.set(a.pid, e.t); } }
    if (e.erg === 'fehlgriff') { per(e.pid).fehlgriff++; if (schicht) st(e.team, schicht.k).fehlgriff++; }
    if (e.erg === 'ignoriert' && e.grund !== 'steht-schon-so') { per(e.pid).ignoriert++; if (e.grund === 'nicht-auf-pult') per(e.pid).altesPult = (per(e.pid).altesPult || 0) + 1; }
    if (e.verpasst !== undefined) { per(e.pid).verpasst++; if (schicht) st(e.team, schicht.k).verpasst++; offeneAufgaben.delete(e.verpasst); letzteFrei.set(e.pid, e.t); }
    if (e.zeit === 'nichts') per(e.pid).zeitNichts++;
    // Failsafe: Helfer für Personen, die nicht mitspielen
    if (e.helfer === 'an') { const p = per(e.pid); p.helferAn = (p.helferAn || 0) + 1; hinweise.push('🛟 ' + zeit(e.t) + ' ' + name(e.pid) + ' hat ' + Math.round((e.ruhe || 0) / 1000) + ' s nichts getippt – ein Helfer übernimmt unauffällig'); }
    if (e.helfer === 'aus') hinweise.push('🛟 ' + zeit(e.t) + ' ' + name(e.pid) + ' spielt wieder mit (Helfer aus)');
    if (e.erg === 'treffer' && e.helfer) { const p = per(e.pid); p.geholfen = (p.geholfen || 0) + 1; }
    if (e.kennenHelfer) hinweise.push('🛟 ' + zeit(e.t) + ' Kennenlernen beendet, ohne auf ' + e.kennenHelfer.map(name).join(', ') + ' zu warten');
  }
  for (const n of nichtBenachrichtigt) hinweise.unshift('⚠️ ' + zeit(n.t) + ' ' + name(n.pid) + ' hat von der neuen Aufgabe „' + n.text + '“ nichts erfahren (Handy hing evtl.)');
  for (const [pid, p] of Object.entries(personen)) {
    if (p.zu >= 5) hinweise.push('Verbindung ' + p.name + ' (' + [...p.geraet].join(', ') + '): ' + p.zu + '× getrennt');
    if (p.altesPult) hinweise.push('⚠️ ' + p.name + ': ' + p.altesPult + '× ein Element bedient, das nicht mehr auf dem Pult war (Handy zeigte ein altes Pult)');
    else if (p.ignoriert >= 5) hinweise.push(p.name + ': ' + p.ignoriert + ' Klicks zählten nicht (z. B. vor dem Start oder nach dem Schichtende)');
  }
  return { hinweise, nichtBenachrichtigt, personen, stationen: Object.values(stationen) };
}

function zeit(t) { const d = new Date(t); return d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' }); }

/* ---------- Aufruf von der Kommandozeile ---------- */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const datei = args.find(a => a.endsWith('.json'));
  if (!datei) { console.log('Aufruf: node werkzeuge/protokoll_lesen.mjs <Protokoll.json> [--zeitleiste] [--station 2] [--schicht 1]'); process.exit(1); }
  const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : null; };
  const P = JSON.parse(readFileSync(datei, 'utf8'));
  const A = auswerten(P);
  const name = pid => (P.namen && P.namen[pid]) || (pid ? '(' + String(pid).slice(0, 6) + ')' : '–');
  console.log('Protokoll ' + P.code + ' · exportiert ' + new Date(P.exportiert).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }) + ' · ' + P.eintraege.length + ' Einträge\n');
  console.log('AUFFÄLLIGKEITEN (' + A.hinweise.length + ')');
  for (const h of A.hinweise) console.log(' • ' + h);
  if (!A.hinweise.length) console.log(' – keine –');
  console.log('\nSTATIONEN');
  for (const s of A.stationen.sort((a, b) => a.k - b.k || a.team - b.team)) console.log(' ' + (SCHICHT[s.k] || s.k).padEnd(12) + (P.stationen[s.team] || 'Station ' + s.team).padEnd(16) + s.aufgaben + ' Aufgaben, ' + s.treffer + ' erledigt, ' + s.verpasst + ' verpasst, ' + s.fehlgriff + ' Fehlgriffe');
  console.log('\nPERSONEN');
  for (const p of Object.values(A.personen)) console.log(' ' + p.name.padEnd(18) + [...p.geraet].join(', ').padEnd(26) + p.treffer + ' Treffer, ' + p.fehlgriff + ' Fehlgriffe, ' + p.verpasst + ' verpasst, ' + (p.geholfen ? p.geholfen + '× Helfer, ' : '') + p.zu + '× getrennt' + (p.laengsteLuecke ? ', längste Lücke ' + Math.round(p.laengsteLuecke / 1000) + ' s' : ''));
  if (opt('zeitleiste')) {
    const nurSt = opt('station') !== null ? Number(opt('station')) : null, nurK = opt('schicht') !== null ? Number(opt('schicht')) : null;
    let k = null, mitglieder = [];
    console.log('\nZEITLEISTE');
    for (const e of P.eintraege) {
      if (e.schicht !== undefined) { k = e.schicht; mitglieder = nurSt !== null ? (e.stationen || [])[nurSt] || [] : []; }
      if (nurSt !== null && (e.push === 'einzeln' || e.push === 'alle') && !(e.an || []).some(pid => mitglieder.includes(pid))) continue;
      if (nurSt !== null && e.verbindung && e.pid && mitglieder.length && !mitglieder.includes(e.pid)) continue;
      if (nurK !== null && k !== nurK) continue;
      if (nurSt !== null && e.team !== undefined && e.team !== nurSt && e.push !== nurSt) continue;
      if (nurSt !== null && e.team === undefined && e.push === undefined && !e.lehrer && e.schicht === undefined && e.schichtEnde === undefined) continue;
      let z = zeit(e.t) + '.' + String(Math.floor((e.t % 1000) / 100)) + ' ';
      if (e.lehrer) z += '👩‍🏫 ' + e.lehrer + (e.pid ? ' ' + name(e.pid) : '') + (e.team !== undefined ? ' → Station ' + e.team : '');
      else if (e.verbindung) z += '📶 ' + (e.pid ? name(e.pid) : 'Beamer') + ': ' + e.verbindung + (e.geraet ? ' (' + e.geraet + ')' : '') + (e.grund ? ' ' + e.grund : '');
      else if (e.schicht !== undefined) z += '▶ ' + SCHICHT[e.schicht] + ' (' + e.schwierigkeit + ', ' + e.dauer + ' s' + (e.kennen ? ', mit Kennenlernen' : '') + ')';
      else if (e.schichtEnde !== undefined) z += '■ ' + SCHICHT[e.schichtEnde] + ' vorbei';
      else if (e.kennenEnde !== undefined) z += '▶ Kennenlernen vorbei';
      else if (e.aufgabe !== undefined && e.ziele) z += '📋 ' + (P.stationen[e.team] || e.team) + ': ' + name(e.pid) + ' bekommt „' + e.text + '“' + (e.online === false ? ' (offline!)' : '');
      else if (e.tun !== undefined) z += (e.helfer ? '🛟 Helfer für ' : '👆 ') + name(e.pid) + ' bedient ' + e.tun + (e.w !== undefined ? '=' + e.w : '') + ' → ' + e.erg + (e.grund ? ' (' + e.grund + ')' : '') + (e.fuer ? ' für ' + name(e.fuer) : '');
      else if (e.verpasst !== undefined) z += '⏰ ' + name(e.pid) + ' hat die Aufgabe verpasst';
      else if (e.zeit !== undefined) z += '⏱ ' + name(e.pid) + ' meldet „Zeit um“ → ' + (e.zeit === 'nichts' ? 'schon aufgeräumt' : 'aufgeräumt');
      else if (e.push !== undefined) z += '   ↳ Stand an ' + (e.push === 'alle' ? 'alle' : e.push === 'einzeln' ? 'einzeln' : (P.stationen[e.push] || e.push)) + ': ' + (e.an || []).map(name).join(', ') + (e.grund ? ' (' + e.grund + ')' : '');
      else if (e.ereignis !== undefined) z += '🚨 Ereignis ' + e.art;
      else if (e.helfer === 'an' || e.helfer === 'aus') z += '🛟 ' + name(e.pid) + (e.helfer === 'an' ? ': Helfer an (' + Math.round((e.ruhe || 0) / 1000) + ' s nichts getippt)' : ': spielt wieder mit, Helfer aus');
      else if (e.kennenHelfer) z += '🛟 Kennenlernen: nicht mehr gewartet auf ' + e.kennenHelfer.map(name).join(', ');
      else if (e.ereignisMit !== undefined) z += (e.helfer ? '🛟 Helfer macht für ' + name(e.pid) + ' beim Ereignis mit' : '🙋 ' + name(e.pid) + ' macht beim Ereignis mit');
      else if (e.spieler) z += '📱 ' + name(e.pid) + ': ' + e.spieler + (e.team !== undefined ? ' ' + e.team : '');
      else z += JSON.stringify(e);
      console.log(z);
    }
  }
}
