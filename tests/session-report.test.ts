import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { SessionReports } from '../src/diagnostics/session-report';
import { commandSchema } from '../src/main/commands';
import { ConnectionDiagnostics } from '../src/diagnostics/connection';
import { connectionLines } from '../src/diagnostics/technical-report';
import type { SessionHistoryEntry } from '../src/diagnostics/session-history';

const start: SessionHistoryEntry = {at:'2026-11-28T20:00:00.000Z', version:'0.3.137', event:'app-start'};
const pin = '5791';
test('the reviewed snapshot alone determines the body and the recipient', async () => {
  const rows = [{...start, cookie:'personal-example', user:'personal-example'}];
  const sent: string[] = [];
  let tech = 'Technik vor der Vorschau';
  const reports = new SessionReports('0.3.137', () => rows, async body => { sent.push(body); return 'submitted'; }, () => [tech]);
  const preview = reports.preview();
  assert.equal(preview.recipient, 'ccubot@pm.me');
  assert.equal(preview.subject, 'CCU-Planer - Bugreport');
  assert.match(preview.text, /Planer gestartet/);
  assert.doesNotMatch(preview.text, /personal-example|5791/);
  rows[0]!.event = 'quit-complete';
  tech = 'Technik nach der Vorschau';
  assert.equal((await reports.send(preview.id, '0000')).status, 'invalid-pin');
  assert.deepEqual(sent, []);
  assert.equal((await reports.send(preview.id, pin)).status, 'submitted');
  assert.deepEqual(sent, [preview.text]);
  assert.match(preview.text, /Technik vor der Vorschau/);
  assert.equal((await reports.send(preview.id, pin)).status, 'expired');
  const valid = {action:'sessionReport.send', id:preview.id, pin};
  assert.ok(commandSchema.safeParse(valid).success);
  for (const addition of [{body:'arbitrary'}, {recipient:'example@example.invalid'}, {attachment:'secret'}]) {
    assert.equal(commandSchema.safeParse({...valid, ...addition}).success, false);
  }
});

test('expired, superseded and concurrent sends never hand off another copy', async () => {
  let now = 100;
  let finish!: () => void;
  let count = 0;
  const reports = new SessionReports('0.3.137', () => [], async () => {
    count++;
    await new Promise<void>(resolve => { finish = resolve; });
    return 'cancelled';
  }, () => [], () => now);
  const first = reports.preview(), second = reports.preview();
  assert.equal((await reports.send(first.id, pin)).status, 'expired');
  now += 600_000;
  assert.equal((await reports.send(second.id, pin)).status, 'expired');
  const third = reports.preview();
  const sending = reports.send(third.id, pin);
  assert.equal((await reports.send(third.id, pin)).status, 'busy');
  finish();
  assert.equal((await sending).status, 'cancelled');
  assert.equal(count, 1);
});

test('five incorrect PINs throttle even a fresh preview', async () => {
  let now = 100;
  let calls = 0;
  const service = new SessionReports('0.3.137', () => [], async () => { calls++; return 'unavailable'; }, () => [], () => now);
  const token = service.preview().id;
  for (let i=0; i<5; i++) assert.equal((await service.send(token, '0000')).status, 'invalid-pin');
  assert.equal((await service.send(service.preview().id, pin)).status, 'pin-limited');
  assert.equal(calls, 0);
  now += 600_001;
  assert.equal((await service.send(service.preview().id, pin)).status, 'unavailable');
  assert.equal(calls, 1);
});

test('the bug report rebuilds allowlisted fields from a contaminated diagnostic file', () => {
  const root = path.resolve('work/temp');
  fs.mkdirSync(root, {recursive:true});
  const dir = fs.mkdtempSync(path.join(root, 'mail-technical-'));
  try {
    const diagnostics = new ConnectionDiagnostics(dir, '0.3.137');
    const row = {at:new Date().toISOString(), event:'http-error', target:'hangar', resource:'xhr',
      httpStatus:503, networkError:'ERR_SECRET_DEMO', cookie:'SECRET_TOKEN', account:'PERSONAL', url:'https://example.invalid/private'};
    fs.writeFileSync(diagnostics.file, JSON.stringify({schemaVersion:1, events:[row,{...row, target:'PERSONAL'}]}));
    const body = connectionLines(diagnostics).join('\n');
    assert.match(body, /HTTP 503/);
    assert.match(body, /ERR_OTHER/);
    assert.doesNotMatch(body, /SECRET|PERSONAL|example\.invalid|private/);
    assert.equal((body.match(/HTTP 503/g) ?? []).length, 1);
  } finally { fs.rmSync(dir, {recursive:true}); }
});

test('newly reviewed reports can follow immediately, including after a failure or restart', async () => {
  const sent: string[] = [];
  const create = () => new SessionReports('0.3.144', () => [], async body => {
    sent.push(body);
    if (sent.length === 2) throw new Error('offline');
    return 'submitted';
  }, () => [`Report ${sent.length + 1}`], () => 100);
  const reports = create();
  for (const [service, expected] of [[reports, 'submitted'], [reports, 'failed'],
    [reports, 'submitted'], [create(), 'submitted']] as const) {
    const preview = service.preview();
    const before = sent.length;
    assert.equal((await service.send(preview.id, pin)).status, expected);
    assert.equal((await service.send(preview.id, pin)).status, 'expired');
    assert.equal(sent.length, before + 1);
    assert.equal(sent.at(-1), preview.text);
  }
});
