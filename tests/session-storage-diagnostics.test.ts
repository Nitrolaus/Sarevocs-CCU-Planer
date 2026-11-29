import test from 'node:test';
import assert from 'node:assert/strict';
import { recordSessionStorageError, type SessionHistoryEvent } from '../src/diagnostics/session-history';

test('storage diagnostics retain only allowlisted error categories', () => {
  const events: SessionHistoryEvent[] = [];
  const history = {record: (event: SessionHistoryEvent) => { events.push(event); return true; }};
  for (const code of ['EACCES','EPERM','EBUSY','EAGAIN','ETXTBSY','ENOSPC','EROFS','ENOENT','UNRECOGNIZED','__proto__']) {
    recordSessionStorageError(history, {code,message:'SYNTHETIC_SECRET',path:'SYNTHETIC_PRIVATE_PATH',cookie:'SYNTHETIC_TOKEN'});
  }
  assert.deepEqual(events, ['storage-access-denied','storage-access-denied','storage-busy','storage-busy','storage-busy',
    'storage-full','storage-readonly','storage-missing']);
  assert.doesNotMatch(JSON.stringify(events),/SYNTHETIC|UNRECOGNIZED|__proto__/);
});
