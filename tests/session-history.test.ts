import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SessionHistory, type SessionHistoryEvent } from '../src/diagnostics/session-history';

const version = '0.3.137';
const secret = 'SYNTHETIC_SECRET_OUTSIDE_SCHEMA';
function fixture() {
  fs.mkdirSync('work/temp', { recursive: true });
  return fs.mkdtempSync(path.resolve('work/temp/session-history-'));
}

test('A fresh process can read only the last 64 allowlisted session events', () => {
  const dir = fixture();
  const first = new SessionHistory(dir, version);
  for (let i = 0; i < 75; i++) first.record('app-start');
  first.record('save-saved');
  first.record('quit-complete');
  const next = new SessionHistory(dir, version);
  next.record('app-start');
  next.record('load-ready');
  assert.equal(next.entries().length, 64);
  assert.deepEqual(next.entries().slice(-4).map(entry => entry.event), ['save-saved','quit-complete','app-start','load-ready']);
  assert.deepEqual(fs.readdirSync(dir), ['sitzungsverlauf.json']);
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
