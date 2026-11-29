import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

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
  'restore-auth-required': 'RSI verlangte beim Wiederverbinden eine Anmeldung oder Bestätigung.',
  'restore-unavailable': 'Prüfung der gespeicherten Sitzung war nicht möglich.',
  'restore-timeout': 'Zeitüberschreitung bei der Prüfung der gespeicherten Sitzung.',
  'restore-cancelled': 'Automatische Wiederverbindung abgebrochen.',
  'save-saved': 'Geprüfte Sitzung wurde verschlüsselt gespeichert.',
  'save-readback-verified': 'Verschlüsselte Sitzungsdatei wurde zurückgelesen und erfolgreich entschlüsselt.',
  'save-readback-failed': 'Die Rückleseprüfung der verschlüsselten Sitzungsdatei ist fehlgeschlagen.',
  'save-checkpoint': 'Bestätigte Anmeldung wurde vor dem vollständigen Hangarabruf gesichert.',
  'save-auth-renewed': 'Erneuerte Anmeldung wurde mit einer frischen RSI-Antwort demselben Konto zugeordnet.',
  'storage-access-denied': 'Zugriff auf Sitzungsdatei verweigert (EACCES/EPERM).',
  'storage-busy': 'Sitzungsdatei ist vorübergehend gesperrt (EBUSY/EAGAIN/ETXTBSY).',
  'storage-full': 'Auf dem Laufwerk ist kein Speicherplatz frei (ENOSPC).',
  'storage-readonly': 'Sitzungsspeicher ist schreibgeschützt (EROFS).',
  'storage-missing': 'Datei oder übergeordneter Ordner ist nicht vorhanden (ENOENT).',
  'restore-retry': 'Ein vorübergehender Verbindungsfehler wird einmal automatisch erneut geprüft.',
  'save-not-requested': 'Sitzung wurde ohne neue Speicherung geschlossen.',
  'save-missing-handle': 'RSI-Kontozuordnung fehlte zum Speichern.',
  'save-profile-mismatch': 'RSI-Kontozuordnung passte nicht zum lokalen Profil.',
  'save-missing-auth': 'Zum Speichern lag keine bestätigte Anmeldung vor.',
  'save-auth-changed': 'Anmeldemerkmale wechselten während der Prüfung.',
  'save-failed': 'Geprüfte Sitzung konnte nicht sicher gespeichert werden.',
  'session-removed': 'Die gespeicherte Sitzung wurde auf Benutzerwunsch gelöscht.',
} as const;

export type SessionHistoryEvent = keyof typeof sessionEventLabels;
export type SessionHistoryEntry = { at: string; version: string; event: SessionHistoryEvent };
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
const maxEntries = 64;
const maxBytes = 16384;
const retention = 14 * 24 * 60 * 60 * 1000;

export class SessionHistory {
  private readonly file: string;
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
        result.push({ at: row.at, version: row.version, event: row.event });
      }
      return result;
    } catch { return []; }
  }

  record(event: SessionHistoryEvent): void {
    if (!validEvent(event) || !validVersion(this.version)) return;
    let pending: string | undefined;
    try {
      fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      if (!fs.lstatSync(this.directory).isDirectory()) return;
      const rows = this.entries().slice(1 - maxEntries);
      rows.push({ at: new Date().toISOString(), version: this.version, event });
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
