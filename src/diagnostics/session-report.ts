import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_SESSION_HISTORY_ENTRIES, sessionHistoryLine, type SessionHistoryEntry } from './session-history';
import { runtimeVersions } from './technical-report';

export const reportRecipient = 'ccubot@pm.me';
export const reportSubject = 'CCU-Planer - Bugreport';
export type Delivery = 'activation' | 'throttled' | 'submitted' | 'cancelled' | 'unavailable' | 'failed';
type ReportStatus = Delivery | 'invalid-pin' | 'expired' | 'limited' | 'busy';
const tenMinutes = 10 * 60_000;

// Persist only the timestamp of the last handoff. Restarting the app does not clear the limit.
export function reserveMailAttempt(directory: string, now: number): 'ready' | 'limited' | 'failed' {
  const file = path.join(directory, 'letzter-diagnoseversand');
  const pending = path.join(directory, randomUUID() + '.tmp');
  let created = false;
  try {
    if (!fs.lstatSync(directory).isDirectory()) return 'failed';
    const previous = fs.lstatSync(file, {throwIfNoEntry:false});
    if (previous) {
      if (!previous.isFile() || previous.nlink !== 1 || previous.size > 16) return 'failed';
      const value = fs.readFileSync(file, 'ascii');
      if (!/^\d{1,15}$/.test(value)) return 'failed';
      if (now - Number(value) < tenMinutes) return 'limited';
    }
    const fd = fs.openSync(pending, 'wx', 0o600);
    created = true;
    try { fs.writeFileSync(fd, String(now)); } finally { fs.closeSync(fd); }
    fs.renameSync(pending, file);
    created = false;
    return 'ready';
  } catch { return 'failed'; }
  finally { if (created) try { fs.unlinkSync(pending); } catch { /* Disposable timestamp file. */ } }
}

export class SessionReports {
  private shown?: { id: string; text: string; expires: number };
  private wrongPins: number[] = [];
  private sending = false;
  constructor(
    private version: string,
    private entries: () => SessionHistoryEntry[],
    private deliver: (text: string) => Promise<Delivery>,
    private reserve: (now: number) => 'ready' | 'limited' | 'failed',
    private connectionLines: () => string[],
    private now: () => number = Date.now,
  ) {}

  preview() {
    const version = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(this.version) ? this.version : 'unbekannt';
    const events = [...this.connectionLines()];
    for (const row of this.entries().slice(-MAX_SESSION_HISTORY_ENTRIES)) {
      const line=sessionHistoryLine(row);
      if (line) events.push(line);
    }
    events.sort((a,b) => a.slice(0,24).localeCompare(b.slice(0,24)));
    if (!events.length) events.push('Noch keine Ereignisse verfügbar.');
    const id = randomUUID();
    const header=['CCU-Planer · Bugreport', 'Programmversion: ' + version, ...runtimeVersions(), '',
      'Start und Profil sind technische Kennungen ohne Kontonamen. Zeiten in UTC.',
      'Verlauf (alle Planerprofile dieses Windows-Benutzers)', ''];
    // A larger local journal must still fit in the single reviewed email attachment.
    const retained:string[]=[];
    let bytes=Buffer.byteLength(header.join('\r\n'),'utf8')+256;
    for(const line of [...events].reverse()){
      const size=Buffer.byteLength(line,'utf8')+2;
      if(bytes+size>30_000)break;
      retained.unshift(line);bytes+=size;
    }
    if(retained.length<events.length)header.push('Ältere Ereignisse wegen der Berichtsgröße ausgelassen.');
    const text = [...header,...retained].join('\r\n');
    this.shown = { id, text, expires: this.now() + tenMinutes };
    return { id, text, recipient: reportRecipient, subject: reportSubject };
  }

  async send(id: string, pin: string): Promise<{status: ReportStatus}> {
    if (this.sending) return {status:'busy'};
    const now = this.now();
    const shown = this.shown;
    if (!shown || shown.id !== id || now >= shown.expires) return {status:'expired'};
    this.wrongPins = this.wrongPins.filter(time => now - time < tenMinutes);
    if (this.wrongPins.length >= 5) return {status:'limited'};
    if (pin !== '5791') {
      this.wrongPins.push(now);
      return {status:'invalid-pin'};
    }
    const reservation = this.reserve(now);
    if (reservation !== 'ready') return {status:reservation};
    this.shown = undefined;
    this.sending = true;
    try { return {status:await this.deliver(shown.text)}; }
    catch { return {status:'failed'}; }
    finally { this.sending = false; }
  }
}
