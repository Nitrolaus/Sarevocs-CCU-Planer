import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { UserError } from '../domain/model';
import { protectSessionDirectory } from './directory';
import { recordSessionStorageError, type SessionHistorySink } from '../diagnostics/session-history';
import { cookieSchema, officialCookie, hasAuthenticationCookie, type StoredCookie } from './rsi-cookies';
export { officialCookie, type StoredCookie } from './rsi-cookies';
const accountIdSchema = z.uuid();
const capsuleSchema = z.object({ schemaVersion: z.literal(1), accountId: accountIdSchema,
  issuer: z.literal('https://robertsspaceindustries.com'), cookies: z.array(cookieSchema).max(500) }).strict();
export type Encryption = { isAsyncEncryptionAvailable(): Promise<boolean>; encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }> };
export class SessionVault {
  private preparation: Promise<void> | null = null;
  constructor(readonly directory: string, private encryption: Encryption, private keyDirectory?: string) {}
  private async ready(history?: SessionHistorySink) {
    if (!this.preparation) this.preparation = (async () => {
      if (this.keyDirectory) await protectSessionDirectory(this.keyDirectory, true);
      if (process.platform !== 'win32' || !await this.encryption.isAsyncEncryptionAvailable()) throw new UserError('Windows-Verschlüsselung nicht verfügbar. Es wird keine Sitzung gespeichert.');
      await protectSessionDirectory(this.directory);
    })().catch(error => { recordSessionStorageError(history, error); this.preparation = null; throw new UserError('Verschlüsselung oder geschützte Ordnerrechte nicht verfügbar. Es wird keine Sitzung gespeichert.'); });
    await this.preparation;
  }
  async prepare() { await this.ready(); }
  private file(accountId: string) {
    if (!accountIdSchema.safeParse(accountId).success) throw new UserError('Ungültiges Kontoprofil für den Anmeldespeicher.');
    return path.join(this.directory, accountId + '.session.enc');
  }
  presence(accountId:string):'present'|'missing'|'unreadable' {
    const file=this.file(accountId);
    try {const stat=fs.lstatSync(file);return stat.isFile()&&stat.size>0&&stat.size<=2*1024*1024?'present':'unreadable';}
    catch(error){return (error as NodeJS.ErrnoException)?.code==='ENOENT'?'missing':'unreadable';}
  }
  async status(accountId: string) {
    const file = this.file(accountId);
    const stored = fs.existsSync(file);
    try { await this.ready(); }
    catch { return { available: false, saved: false, stored, directory: this.directory, error: null }; }
    try {
      const record = await this.read(accountId);
      return { available: true, saved: hasAuthenticationCookie(record?.cookies ?? []), stored, directory: this.directory, error: null };
    } catch { return { available: true, saved: false, stored, directory: this.directory, error: 'Gespeicherte Anmeldung nicht lesbar. Die Datei bleibt erhalten.' }; }
  }
  async save(accountId: string, cookies: StoredCookie[], history?: SessionHistorySink, assertActive = () => {}) {
    const destination = this.file(accountId);history?.record('save-start');await this.ready(history); assertActive();
    const approved = cookies.filter(officialCookie);
    const capsule = capsuleSchema.parse({ schemaVersion: 1, accountId, issuer: 'https://robertsspaceindustries.com', cookies: approved });
    // Consent/device-only snapshots must neither create an alleged login nor overwrite a saved login.
    if (!hasAuthenticationCookie(capsule.cookies)) {history?.record('save-missing-auth');return false;}
    const plaintext = JSON.stringify(capsule);
    if (Buffer.byteLength(plaintext, 'utf8') > 1024 * 1024) throw new UserError('Sitzungsumfang unerwartet groß. Keine Speicherung.');
    const encrypted = await this.encryption.encryptStringAsync(plaintext);
    assertActive();
    if (!encrypted.length || encrypted.includes(Buffer.from(plaintext))) throw new UserError('Sitzungsverschlüsselung fehlgeschlagen. Keine Speicherung.');
    history?.record('save-encrypted');
    const temp = path.join(this.directory, accountId + '.' + randomUUID() + '.session.pending');
    try {
      const fd = fs.openSync(temp, 'wx');
      try { fs.writeFileSync(fd, encrypted); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      await this.verifyWrite(temp, plaintext, history);
      history?.record('save-temp-verified');
      assertActive();
      fs.renameSync(temp, destination);
      history?.record('save-committed');
      await this.verifyWrite(destination, plaintext, history);
      history?.record('save-readback-verified');
    } catch (error) {
      recordSessionStorageError(history, error);
      try { fs.unlinkSync(temp); } catch { /* A later explicit session deletion also removes pending copies. */ }
      throw error;
    }
    return true;
  }
  private async verifyWrite(file: string, plaintext: string, history?: SessionHistorySink) {
    try {
      const stored = fs.readFileSync(file);
      const decrypted = await this.encryption.decryptStringAsync(stored);
      if (decrypted.result !== plaintext) throw new UserError('Die gespeicherte Sitzung bestand die Rückleseprüfung nicht.');
    } catch (error) { history?.record('save-readback-failed'); throw error; }
  }
  async load(accountId: string, persistReEncryption = true, history?: SessionHistorySink): Promise<StoredCookie[]> {
    this.file(accountId);
    history?.record('load-start');
    try { await this.ready(history); }
    catch (error) { history?.record('vault-unavailable'); throw error; }
    try {
      const record = await this.read(accountId, history);
      if (!record) { history?.record('load-missing'); return []; }
      history?.record(hasAuthenticationCookie(record.cookies) ? 'load-ready' : 'load-no-auth');
      if (record.shouldReEncrypt && persistReEncryption) {
        try { await this.save(accountId, record.cookies, history); }
        catch (error) { history?.record('load-key-renewal-failed'); throw error; }
      }
      return record.cookies;
    } catch { throw new UserError('Gespeicherte Sitzung nicht lesbar oder nicht diesem Profil/Windows-Benutzer zugeordnet. Sitzung gezielt löschen und erneut bei RSI anmelden.'); }
  }
  private async read(accountId: string, history?: SessionHistorySink) {
    const file = this.file(accountId);
    let stage: 'load-unreadable' | 'load-decrypt-failed' | 'load-invalid' = 'load-unreadable';
    try {
      let entry: fs.Stats;
      try { entry = fs.lstatSync(file); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
      if (!entry.isFile()) throw new Error('Invalid file');
      const fd = fs.openSync(file, 'r'); let encrypted: Buffer;
      try {
        const size = fs.fstatSync(fd).size;
        if (size < 1 || size > 2 * 1024 * 1024) throw new Error('Invalid size');
        encrypted = Buffer.alloc(size);
        if (fs.readSync(fd, encrypted, 0, size, 0) !== size || fs.fstatSync(fd).size !== size) throw new Error('Changed file');
      } finally { fs.closeSync(fd); }
      stage = 'load-decrypt-failed';
      const decrypted = await this.encryption.decryptStringAsync(encrypted);
      stage = 'load-invalid';
      const capsule = capsuleSchema.parse(JSON.parse(decrypted.result));
      if (capsule.accountId !== accountId) throw new Error('Wrong account');
      const cookies = capsule.cookies.filter(officialCookie);
      return { cookies, shouldReEncrypt: decrypted.shouldReEncrypt };
    } catch (error) { recordSessionStorageError(history, error); history?.record(stage); throw error; }
  }
  async remove(accountId: string) {
    const file = this.file(accountId);
    if (!fs.existsSync(this.directory)) return;
    await protectSessionDirectory(this.directory);
    try {
      const pending = new RegExp(`^${accountId}\\.[0-9a-f-]{36}\\.session\\.pending$`, 'i');
      const paths = [file, ...fs.readdirSync(this.directory).filter(name => pending.test(name)).map(name => path.join(this.directory, name))];
      for (const candidate of paths) {
        try { fs.unlinkSync(candidate); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }
    } catch { throw new UserError('Gespeicherte Sitzung konnte nicht vollständig gelöscht werden.'); }
  }
}
