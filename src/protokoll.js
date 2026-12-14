// Protokoll zur Fehlersuche im Speicher des Durable Objects: Blöcke „log:00000“, „log:00001“ … mit je bis zu 200 Einträgen.
// Es wird mit dem Raum gelöscht (6 Stunden nach der letzten Änderung oder „Sitzung beenden und Daten jetzt löschen“).
export const LOG_BLOCK = 200;
export const LOG_MAX_BLOECKE = 300;   // höchstens 60 000 Einträge je Sitzung, danach wird nichts mehr protokolliert
// Speichern spart Schreibvorgänge (kostenloser Cloudflare-Tarif): höchstens alle 3 Sekunden oder ab 50 neuen Einträgen,
// sofort bei wichtigen Einträgen (Lehrkraft, Schichtbeginn/-ende, Verbindungen). Beim Herunterladen wird alles gespeichert.
export const LOG_ABSTAND_MS = 3000, LOG_MAX_OFFEN = 50;
const wichtig = e => !!(e.lehrer || e.verbindung || e.schicht !== undefined || e.schichtEnde !== undefined || e.kennenEnde !== undefined);

export class Protokoll {
  constructor(storage, jetzt = () => Date.now()) { this.storage = storage; this.jetzt = jetzt; this.b = null; this.zuletzt = 0; }
  schluessel(nr) { return 'log:' + String(nr).padStart(5, '0'); }
  // Letzten Block lesen (nach einem Neustart des Durable Objects ist der Arbeitsspeicher leer)
  async laden() {
    if (this.b) return;
    let nr = 0, e = [];
    const m = await this.storage.list({ prefix: 'log:', reverse: true, limit: 1 });
    for (const [k, v] of m) { nr = Number(k.slice(4)) || 0; e = Array.isArray(v) ? v : []; }
    this.b = { nr, e, offen: 0, wichtig: false, voll: false };
    if (e.length >= LOG_BLOCK) this.geschrieben(true);
  }
  notieren(eintrag) {
    if (!this.b || this.b.voll) return;
    this.b.e.push(eintrag);
    this.b.offen++;
    if (wichtig(eintrag)) this.b.wichtig = true;
  }
  geschrieben(immer) {
    if (!this.b || (!this.b.offen && !immer)) return;
    this.b.offen = 0; this.b.wichtig = false;
    if (this.b.e.length >= LOG_BLOCK) {
      if (this.b.nr + 1 >= LOG_MAX_BLOECKE) this.b.voll = true;
      else { this.b.nr++; this.b.e = []; }
    }
  }
  async sichern(erzwingen) {
    if (!this.b || !this.b.offen) return;
    const voll = this.b.e.length >= LOG_BLOCK;
    if (!erzwingen && !voll && !this.b.wichtig && this.b.offen < LOG_MAX_OFFEN && this.jetzt() - this.zuletzt < LOG_ABSTAND_MS) return;
    await this.storage.put(this.schluessel(this.b.nr), this.b.e);
    this.zuletzt = this.jetzt();
    this.geschrieben();
  }
  async alle() {
    await this.sichern(true);
    const m = await this.storage.list({ prefix: 'log:' });
    const aus = [];
    for (const [, v] of [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (Array.isArray(v)) aus.push(...v);
    return aus;
  }
  vergessen() { this.b = null; }
}

// Gerät kurz beschreiben (für „bei mir geht es technisch nicht“): z. B. „Android 13 Chrome 120“, „iOS 17.1 Safari 17“
export function kurzGeraet(ua) {
  ua = String(ua || '');
  const ios = ua.match(/(?:iPhone|iPad).*? OS (\d+)[_.](\d+)/);
  const os = ios ? 'iOS ' + ios[1] + '.' + ios[2] : /Android/.test(ua) ? 'Android ' + ((ua.match(/Android (\d+)/) || [])[1] || '') : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '?';
  const br = ua.match(/(SamsungBrowser|EdgA|Edg|OPR|Firefox|FxiOS|CriOS|Chrome|Version)\/(\d+)/) || [];
  const name = { Version: 'Safari', CriOS: 'Chrome', FxiOS: 'Firefox', EdgA: 'Edge', Edg: 'Edge', OPR: 'Opera', SamsungBrowser: 'Samsung' }[br[1]] || br[1] || '';
  return (os + ' ' + name + (br[2] ? ' ' + br[2] : '')).replace(/\s+/g, ' ').trim().slice(0, 40);
}

// Export für die Lehrkraft: Protokoll, Namen und Spielstand (ohne Lehrer-Schlüssel)
export function exportieren(s, eintraege, stationName, jetzt) {
  const namen = {};
  for (const [pid, p] of Object.entries(s.players || {})) namen[pid] = p.name + (p.bot ? ' 🤖' : '');
  const stand = { ...s };
  delete stand.teacherKey;
  return { ok: true, typ: 'stationsteam-protokoll', version: 1, code: s.code, exportiert: jetzt, namen, stationen: (s.teams || []).map(t => stationName(t.s)), eintraege, stand };
}
