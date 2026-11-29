import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SessionHistory, MAX_SESSION_HISTORY_ENTRIES, sessionHistoryLine, type SessionHistoryEvent } from '../src/diagnostics/session-history';

const version = '0.3.137';
const secret = 'SYNTHETIC_SECRET_OUTSIDE_SCHEMA';
function fixture() {
  fs.mkdirSync('work/temp', { recursive: true });
  return fs.mkdtempSync(path.resolve('work/temp/session-history-'));
}

test('Reopening retains only the bounded allowlisted journal across starts', () => {
  const dir = fixture();
  const first = new SessionHistory(dir, version);
  for (let i = 0; i < MAX_SESSION_HISTORY_ENTRIES+11; i++) first.record('app-start');
  first.record('save-saved');
  first.record('quit-complete');
  const next = new SessionHistory(dir, version);
  next.record('app-start');
  next.record('load-ready');
  assert.equal(next.entries().length, MAX_SESSION_HISTORY_ENTRIES);
  assert.deepEqual(next.entries().slice(-4).map(entry => entry.event), ['save-saved','quit-complete','app-start','load-ready']);
  assert.deepEqual(fs.readdirSync(dir), ['sitzungsverlauf.json']);
});

test('Technical start and profile tags correlate reopening without names or local IDs',()=>{
 const dir=fixture(),first=new SessionHistory(dir,version),id='22222222-2222-4222-8222-222222222222';
 first.record('save-start',{profileId:id});
 first.record('save-readback-verified',{profileId:id,elapsedMs:24});
 const next=new SessionHistory(dir,version);
 next.record('load-start',{profileId:id});
 next.record('load-ready',{profileId:'33333333-3333-4333-8333-333333333333'});
 const rows=next.entries();
 assert.match(rows[0]!.run!,/^[a-f0-9]{8}$/);
 assert.equal(rows[0]!.run,rows[1]!.run);assert.notEqual(rows[0]!.run,rows[2]!.run);
 assert.equal(rows[0]!.profile,rows[2]!.profile);assert.notEqual(rows[0]!.profile,rows[3]!.profile);
 assert.equal(rows[1]!.elapsedMs,24);
 const lines=rows.map(sessionHistoryLine).join('\n');
 assert.match(lines,/Profil [a-f0-9]{12}/);assert.match(lines,/Dauer 24 ms/);
 assert.doesNotMatch(lines,/22222222-2222|33333333-3333/);
 assert.doesNotMatch(fs.readFileSync(path.join(dir,'sitzungsverlauf.json'),'utf8'),/22222222-2222|33333333-3333/);
});

test('Unexpected context and contaminated technical fields cannot export private values',()=>{
 const dir=fixture(),history=new SessionHistory(dir,version);
 history.record('identity-check-failed',{profileId:secret,elapsedMs:Infinity,cookie:secret,url:secret} as unknown as Parameters<SessionHistory['record']>[1]);
 const row=history.entries()[0]!;
 assert.equal(row.profile,undefined);assert.equal(row.elapsedMs,undefined);
 const contaminated={...row,run:secret,profile:secret,elapsedMs:secret,cookie:secret};
 const line=sessionHistoryLine(contaminated as unknown as typeof row)!;
 assert.doesNotMatch(line,/SYNTHETIC|Infinity|cookie/);
 assert.equal(sessionHistoryLine({...row,event:'constructor'} as unknown as typeof row),null);
});

test('Unknown data in memory or a modified journal never enters the preview or subsequent writes', () => {
  const dir = fixture(), log = new SessionHistory(dir, version), file = path.join(dir, 'sitzungsverlauf.json');
  const at = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify([
    { at, version, event: 'load-missing', user: secret, path: secret },
    { at, version: secret, event: 'app-start' },
    { at: secret, version, event: 'app-start' },
    { at, version, event: secret }, { at, version, event: 'toString' },
    { at: '2000-01-01T00:00:00.000Z', version, event: 'quit-failed' },
  ]));
  assert.deepEqual(log.entries(), [{ at, version, event: 'load-missing' }]);
  for (const bad of [secret, '__proto__', { event: 'save-saved', cookie: secret }]) log.record(bad as SessionHistoryEvent);
  log.record('restore-unavailable');
  assert.deepEqual(log.entries().map(r => r.event), ['load-missing', 'restore-unavailable']);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(secret));
});

test('Unwritable destination leaves application lifecycle operations available', () => {
  const dir = fixture(), invalid = path.join(dir, 'file');
  fs.writeFileSync(invalid, 'sample');
  const log = new SessionHistory(invalid, version);
  assert.doesNotThrow(() => log.record('save-saved'));
  assert.deepEqual(log.entries(), []);
  assert.equal(fs.readFileSync(invalid, 'utf8'), 'sample');
});
