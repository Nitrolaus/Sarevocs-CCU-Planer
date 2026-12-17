import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const sessionEventLabels = {
  'app-start': 'Planer gestartet.',
  'vault-ready': 'Geschützter Sitzungsspeicher ist bereit.',
  'vault-unavailable': 'Windows-Verschlüsselung oder Ordnerschutz ist nicht verfügbar.',
  'quit-start': 'Vollständiges Beenden begonnen.',
  'quit-complete': 'Sitzungsbereinigung beim Beenden abgeschlossen.',
  'quit-failed': 'Beim Beenden ist ein Fehler aufgetreten.',
  'remember-on': 'Anmeldung mit aktivierter Sitzungsspeicherung geöffnet.',
  'remember-off': 'Anmeldung mit ausgeschalteter Sitzungsspeicherung geöffnet.',
  'load-missing': 'Für das gewählte Profil war keine gespeicherte Sitzung vorhanden.',
  'load-ready': 'Geschützte Sitzung mit gültigen lokalen Anmeldemerkmalen gelesen.',
  'load-no-auth': 'Gespeicherte Sitzung enthielt keine aktuell gültigen Anmeldemerkmale.',
  'load-unreadable': 'Sitzungsdatei konnte nicht vollständig gelesen werden.',
  'load-decrypt-failed': 'Windows konnte die gespeicherte Sitzung nicht entschlüsseln.',
  'load-invalid': 'Entschlüsselte Sitzung hat ein ungültiges Format oder gehört zu einem anderen Profil.',
  'load-key-renewal-failed': 'Erneutes Speichern nach Schlüsselwechsel fehlgeschlagen.',
  'restore-start': 'Automatische Wiederverbindung begonnen.',
  'restore-injection-failed': 'Gespeicherte Sitzung konnte nicht in das RSI-Fenster übernommen werden.',
  'restore-connected': 'Hangar erfolgreich mit der gespeicherten Anmeldung gelesen.',
  'restore-auth-required': 'RSI verlangte beim Wiederverbinden eine Anmeldung.',
  'restore-consent-required': 'RSI zeigte eine Cookie-Auswahl. Die gespeicherte Anmeldung wurde nicht verworfen.',
  'login-prompt-pending': 'Anmeldefeld im Hangar erkannt. Der Planer wartet auf den Seitenaufbau.',
  'restore-unavailable': 'Prüfung der gespeicherten Sitzung war nicht möglich.',
  'restore-timeout': 'Zeitüberschreitung bei der Prüfung der gespeicherten Sitzung.',
  'restore-cancelled': 'Automatische Wiederverbindung abgebrochen.',
  'save-saved': 'Geprüfte Sitzung wurde verschlüsselt gespeichert.',
  'save-readback-verified': 'Verschlüsselte Sitzungsdatei wurde zurückgelesen und erfolgreich entschlüsselt.',
  'save-readback-failed': 'Die Rückleseprüfung der verschlüsselten Sitzungsdatei ist fehlgeschlagen.',
  'save-checkpoint': 'Bestätigte Anmeldung wurde unabhängig von den ergänzenden Hangardaten gesichert.',
  'save-auth-renewed': 'Erneuerte Anmeldung wurde mit einer frischen RSI-Antwort demselben Konto zugeordnet.',
  'storage-access-denied': 'Zugriff auf Sitzungsdatei verweigert (EACCES/EPERM).',
  'storage-busy': 'Sitzungsdatei ist vorübergehend gesperrt (EBUSY/EAGAIN/ETXTBSY).',
  'storage-full': 'Auf dem Laufwerk ist kein Speicherplatz frei (ENOSPC).',
  'storage-readonly': 'Sitzungsspeicher ist schreibgeschützt (EROFS).',
  'storage-missing': 'Datei oder übergeordneter Ordner ist nicht vorhanden (ENOENT).',
  'restore-retry': 'Ein vorübergehender Verbindungsfehler wird einmal automatisch erneut geprüft.',
  'save-not-requested': 'Sitzung wurde ohne neue Speicherung geschlossen.',
  'save-missing-handle': 'RSI-Kontozuordnung fehlte zum Speichern.',
  'save-identity-conflict': 'Widersprüchliche Kontonamen. Keine neue Sitzung gespeichert.',
  'save-identity-unavailable': 'Die Kontoprüfung war vorübergehend nicht möglich. Keine neue Sitzung gespeichert.',
  'save-profile-mismatch': 'RSI-Kontozuordnung passte nicht zum lokalen Profil.',
  'save-missing-auth': 'Zum Speichern lag keine bestätigte Anmeldung vor.',
  'save-auth-changed': 'Anmeldemerkmale wechselten während der Prüfung.',
  'save-failed': 'Geprüfte Sitzung konnte nicht sicher gespeichert werden.',
  'session-removed': 'Die gespeicherte Sitzung wurde auf Benutzerwunsch gelöscht.',
  'profile-unbound': 'Ausgewähltes lokales Profil hat noch keine bestätigte RSI-Kontozuordnung.',
  'profile-handle-bound': 'Ausgewähltes lokales Profil ist einem RSI-Konto zugeordnet.',
  'profile-manual-bound': 'Ausgewähltes lokales Profil verwendet eine manuell bestätigte Zuordnung.',
  'identity-dom-found': 'RSI-Kontoname auf der angezeigten Seite eindeutig erkannt.',
  'identity-dom-missing': 'Auf der angezeigten RSI-Seite fehlt das Kontonamenfeld.',
  'identity-dom-ambiguous': 'Die angezeigte RSI-Seite enthält widersprüchliche Kontonamen.',
  'identity-profile-mismatch': 'Erkannte RSI-Identität passt nicht zur bestehenden Profilzuordnung.',
  'identity-check-start': 'Frische Kontoprüfung über die feste RSI-Hangarseite begonnen.',
  'identity-check-retry': 'Vorübergehender Fehler. Kontoprüfung nach dem Hangarabruf einmal wiederholt.',
  'identity-conflict': 'Die Kontohinweise widersprechen sich. Die bisherige Zuordnung bleibt erhalten.',
  'auth-empty-supplement': 'Neben der Anmeldung wurde ein leeres Zusatzmerkmal erkannt.',
  'identity-check-no-auth': 'Frische Kontoprüfung ohne gültige Anmeldemerkmale beendet.',
  'identity-response-unreadable': 'Frische RSI-Antwort war nicht als sichere Kontoprüfung verwendbar.',
  'identity-response-missing': 'Auch die frische RSI-Antwort enthielt keinen eindeutigen Kontonamen.',
  'identity-response-mismatch': 'Frische RSI-Antwort bestätigte nicht das erwartete Konto.',
  'identity-response-verified': 'Frische RSI-Antwort bestätigte das Konto bei unveränderter Anmeldung.',
  'identity-auth-changed': 'Anmeldemerkmale wechselten während der frischen Kontoprüfung.',
  'identity-check-failed': 'Frische Kontoprüfung konnte nicht abgeschlossen werden.',
  'auth-missing': 'RSI hat keine aktuell nutzbaren Anmeldemerkmale bereitgestellt.',
  'auth-temporary': 'RSI-Anmeldemerkmale gelten nur für die laufende Browsersitzung.',
  'auth-persistent': 'RSI hat Anmeldemerkmale mit Ablaufzeitpunkt bereitgestellt.',
  'hangar-load-start': 'Wechsel von der Anmeldung zur Hangarseite begonnen.',
  'hangar-dom-ready': 'Das Hauptdokument der Hangarseite ist geladen.',
  'hangar-load-complete': 'Vollständiger Ladevorgang der Hangarseite beendet.',
  'hangar-resources-pending': 'Hangardokument ist geladen, Zusatzressourcen sind noch offen.',
  'hangar-resources-stopped': 'Lesbarer Hangar erkannt; ausstehende Zusatzressourcen beendet.',
  'hangar-recognition-timeout': 'Hangarerkennung nach 60 Sekunden ohne lesbaren Bestand beendet.',
  'hangar-read-start': 'Strukturiertes Lesen der Hangarseiten begonnen.',
  'hangar-read-complete': 'Hangarseiten vollständig gelesen; ergänzende Prüfungen folgen.',
  'hangar-read-failed': 'Hangarseiten konnten nicht vollständig und sicher gelesen werden.',
  'save-start': 'Speicherung der bestätigten Anmeldung begonnen.',
  'save-encrypted': 'Windows-Verschlüsselung der neuen Anmeldung abgeschlossen.',
  'save-temp-verified': 'Verschlüsselte Zwischendatei geschrieben und erfolgreich zurückgelesen.',
  'save-committed': 'Geprüfte Sitzungsdatei an ihren endgültigen Platz übernommen.',
  'load-start': 'Lesen der gespeicherten Sitzungsdatei begonnen.',
  'diagnostic-requested': 'Bugreport-Vorschau für das aktuell ausgewählte Profil angefordert.',
  'diagnostic-session-present': 'Beim Erstellen des Bugreports ist eine Sitzungsdatei für dieses Profil vorhanden.',
  'diagnostic-session-missing': 'Beim Erstellen des Bugreports fehlt die Sitzungsdatei für dieses Profil.',
  'diagnostic-session-unreadable': 'Sitzungsdatei oder ihr Verzeichnis konnten beim Bugreport nicht sicher geprüft werden.',
  'diagnostic-window-open': 'Für das ausgewählte Profil ist noch ein RSI-Fenster geöffnet.',
  'diagnostic-window-closed': 'Für das ausgewählte Profil ist kein RSI-Fenster geöffnet.',
  'diagnostic-profile-unavailable': 'Das ausgewählte lokale Profil konnte beim Erstellen des Bugreports nicht geprüft werden.',
} as const;

export type SessionHistoryEvent = keyof typeof sessionEventLabels;
export type SessionHistoryEntry = { at: string; version: string; event: SessionHistoryEvent; run?: string; profile?: string; elapsedMs?: number };
export type SessionHistoryContext = { profileId?: string; elapsedMs?: number };
export type SessionHistorySink = Pick<SessionHistory, 'record'>;
export function recordSessionStorageError(history: SessionHistorySink | undefined, error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  const events: Record<string, SessionHistoryEvent> = {
    EACCES: 'storage-access-denied', EPERM: 'storage-access-denied',
    EBUSY: 'storage-busy', EAGAIN: 'storage-busy', ETXTBSY: 'storage-busy',
    ENOSPC: 'storage-full', EROFS: 'storage-readonly', ENOENT: 'storage-missing',
  };
  if (typeof code === 'string' && Object.hasOwn(events, code)) history?.record(events[code]!);
}
const validEvent = (value: unknown): value is SessionHistoryEvent => typeof value === 'string' && Object.hasOwn(sessionEventLabels, value);
const validVersion = (value: unknown): value is string => typeof value === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value);
export const MAX_SESSION_HISTORY_ENTRIES = 160;
const maxEntries = MAX_SESSION_HISTORY_ENTRIES;
const maxBytes = 65536;
const retention = 14 * 24 * 60 * 60 * 1000;

function safeDetails(value: SessionHistoryEntry) {
  return {
    ...(typeof value.run === 'string' && /^[a-f0-9]{8}$/.test(value.run) ? {run:value.run} : {}),
    ...(typeof value.profile === 'string' && /^[a-f0-9]{12}$/.test(value.profile) ? {profile:value.profile} : {}),
    ...(typeof value.elapsedMs === 'number' && Number.isInteger(value.elapsedMs) && value.elapsedMs >= 0 && value.elapsedMs <= 86_400_000 ? {elapsedMs:value.elapsedMs} : {}),
  };
}
export function sessionHistoryLine(row: SessionHistoryEntry): string | null {
  if (!row || !validEvent(row.event) || !validVersion(row.version) || typeof row.at !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.at) || !Number.isFinite(Date.parse(row.at))) return null;
  const details=safeDetails(row);
  return row.at+'  ['+row.version+']  '+sessionEventLabels[row.event]+[
    details.run && 'Start '+details.run, details.profile && 'Profil '+details.profile,
    details.elapsedMs !== undefined && 'Dauer '+details.elapsedMs+' ms',
  ].filter(Boolean).map(value=>' · '+value).join('');
}

export class SessionHistory {
  private readonly file: string;
  private readonly run = randomUUID().slice(0,8);
  constructor(private directory: string, private version: string) {
    this.file = path.join(directory, 'sitzungsverlauf.json');
  }

  entries(): SessionHistoryEntry[] {
    try {
      if (!fs.lstatSync(this.directory).isDirectory()) return [];
      const stat = fs.lstatSync(this.file);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes) return [];
      const fd = fs.openSync(this.file, 'r');
      let bytes: Buffer;
      try {
        const size = fs.fstatSync(fd).size;
        if (size === 0 || size > maxBytes) return [];
        bytes = Buffer.alloc(size);
        if (fs.readSync(fd, bytes, 0, size, 0) !== size) return [];
      } finally { fs.closeSync(fd); }
      const rows: unknown = JSON.parse(bytes.toString('utf8'));
      if (!Array.isArray(rows)) return [];
      const oldest = Date.now() - retention;
      const result: SessionHistoryEntry[] = [];
      for (const row of rows.slice(-maxEntries)) {
        if (!row || !validEvent(row.event) || !validVersion(row.version) || typeof row.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.at)) continue;
        const time = Date.parse(row.at);
        if (!Number.isFinite(time) || time < oldest || time > Date.now() || new Date(time).toISOString() !== row.at) continue;
        result.push({ at: row.at, version: row.version, event: row.event, ...safeDetails(row) });
      }
      return result;
    } catch { return []; }
  }

  record(event: SessionHistoryEvent, context: SessionHistoryContext = {}): void {
    if (!validEvent(event) || !validVersion(this.version)) return;
    let pending: string | undefined;
    try {
      fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      if (!fs.lstatSync(this.directory).isDirectory()) return;
      const rows = this.entries().slice(1 - maxEntries);
      const profile = typeof context.profileId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(context.profileId)
        ? createHash('sha256').update('ccu-diagnostic-profile-v1\0'+context.profileId.toLowerCase()).digest('hex').slice(0,12) : undefined;
      const elapsedMs = typeof context.elapsedMs === 'number' && Number.isFinite(context.elapsedMs) && context.elapsedMs >= 0
        ? Math.min(86_400_000,Math.round(context.elapsedMs)) : undefined;
      rows.push({ at: new Date().toISOString(), version: this.version, event, run:this.run,
        ...(profile ? {profile} : {}), ...(elapsedMs !== undefined ? {elapsedMs} : {}) });
      const name = this.file + '.' + randomUUID() + '.tmp';
      const fd = fs.openSync(name, 'wx', 0o600);
      pending = name;
      try { fs.writeFileSync(fd, JSON.stringify(rows)); } finally { fs.closeSync(fd); }
      fs.renameSync(name, this.file);
      pending = undefined;
    } catch { /* Logging must never interrupt a save, restore or shutdown. */ }
    finally { if (pending) try { fs.unlinkSync(pending); } catch { /* Only this write's temporary file. */ } }
  }
}
