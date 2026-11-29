import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {BackgroundInventory} from '../src/main/background-inventory';
import {LastSeenStore} from '../src/storage/last-seen';
import type {Account} from '../src/domain/model';
import {demoDocument} from './fixtures';
import {parseImport} from '../src/importers/files';

test('only an explicit transient restoration failure reaches the retry scheduler', async () => {
  const account:Account={id:randomUUID(),name:'Synthetic',mode:'real',reference:null,identityKind:null,identityStatus:'unbound',lastComplete:null};
  for(const [code,retryable,expected] of [['unavailable',true,true],['unavailable',false,false],['auth-required',true,false],['cancelled',true,false]] as const){
    const cache=new LastSeenStore(path.resolve('work/temp/background-retry',randomUUID()));
    const coordinator=new BackgroundInventory(cache,()=>account,async()=>{throw Object.assign(new Error('Synthetic'),{code,retryable});},async()=>{});
    await coordinator.refresh(account.id);
    assert.equal(coordinator.snapshot(account.id).retryable===true,expected);
    await coordinator.shutdown();
  }
});

test('a failed hangar read preserves the cached view independently of sign-in state', () => {
  const account:Account={id:randomUUID(),name:'Synthetic',mode:'real',reference:null,identityKind:null,identityStatus:'unbound',lastComplete:null};
  const cache=new LastSeenStore(path.resolve('work/temp/background-retry',randomUUID()));
  const document=demoDocument();
  document.dataMode='real';
  document.account={reference:'rsi-local:'+account.id,identityKind:'manual-reference'};
  const saved=cache.save(account,parseImport(JSON.stringify(document)));
  const coordinator=new BackgroundInventory(cache,()=>account,async()=>null,async()=>{});
  coordinator.readUnavailable(account.id);
  const snapshot=coordinator.snapshot(account.id);
  assert.equal(snapshot.status,'unavailable');
  assert.equal(snapshot.revision,saved.revision);
  assert.deepEqual(snapshot.view?.document,saved.document);
  assert.deepEqual(cache.load(account)?.document,saved.document);
});
