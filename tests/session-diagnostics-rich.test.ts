import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SessionReports } from '../src/diagnostics/session-report';
import { MAX_SESSION_HISTORY_ENTRIES,type SessionHistoryEntry } from '../src/diagnostics/session-history';
import { SessionVault } from '../src/security/session-vault';

const start:SessionHistoryEntry={at:'2026-11-29T10:00:00.000Z',version:'0.3.139',event:'app-start'};

test('one reviewed email contains correlated stages and excludes contaminated fields',async()=>{
 const canary='SYNTHETIC_PRIVATE_REPORT_VALUE';
 const rows=[{...start,event:'identity-dom-missing',run:'1234abcd',profile:'1234abcd5678',elapsedMs:12,cookie:canary,handle:canary},
   {...start,event:'identity-response-verified',run:'8765abcd',profile:'1234abcd5678',elapsedMs:24},
   {...start,event:'load-ready',run:canary,profile:canary,elapsedMs:canary}] as unknown as SessionHistoryEntry[];
 const sent:string[]=[];
 const service=new SessionReports('0.3.139',()=>rows,async body=>{sent.push(body);return 'submitted';},()=> 'ready',()=>[]);
 const preview=service.preview();
 assert.match(preview.text,/Start 1234abcd/);assert.match(preview.text,/Start 8765abcd/);
 assert.match(preview.text,/Profil 1234abcd5678/);assert.match(preview.text,/Dauer 24 ms/);
 assert.match(preview.text,/Kontonamenfeld/);assert.match(preview.text,/bestätigte das Konto/);
 assert.doesNotMatch(preview.text,/SYNTHETIC_PRIVATE_REPORT_VALUE|5791/);
 assert.equal((await service.send(preview.id,'5791')).status,'submitted');
 assert.equal((await service.send(preview.id,'5791')).status,'expired');
 assert.deepEqual(sent,[preview.text]);
});

test('a dense multi-start journal retains newest events within the single-mail byte budget',()=>{
 const base=Date.parse(start.at);
 const rows=Array.from({length:MAX_SESSION_HISTORY_ENTRIES},(_,i)=>({...start,at:new Date(base+i).toISOString(),
   event:i===MAX_SESSION_HISTORY_ENTRIES-1?'quit-complete':'hangar-recognition-timeout',run:'1234abcd',profile:'1234abcd5678',elapsedMs:86_400_000} as SessionHistoryEntry));
 const lines=Array.from({length:48},(_,i)=>new Date(base-1000+i).toISOString()+'  request-blocked · rsi-service · xhr · protected-operation');
 const service=new SessionReports('0.3.139',()=>rows,async()=> 'submitted',()=> 'ready',()=>lines);
 const before=[...lines],preview=service.preview();
 assert.ok(Buffer.byteLength(preview.text,'utf8')<=30_000);
 assert.match(preview.text,/Ältere Ereignisse/);assert.match(preview.text,/Sitzungsbereinigung beim Beenden abgeschlossen/);
 service.preview();assert.deepEqual(lines,before,'A preview must not mutate the source log');
});

test('report presence checks never decrypt, prepare or create a session',()=>{
 fs.mkdirSync('work/temp',{recursive:true});
 const directory=fs.mkdtempSync(path.resolve('work/temp/session-presence-'));
 const id='22222222-2222-4222-8222-222222222222';
 const unexpected=async()=>{throw new Error('DIAGNOSTIC_MUST_NOT_USE_ENCRYPTION');};
 const vault=new SessionVault(directory,{isAsyncEncryptionAvailable:unexpected,encryptStringAsync:unexpected,decryptStringAsync:unexpected});
 assert.equal(vault.presence(id),'missing');assert.deepEqual(fs.readdirSync(directory),[]);
 const file=path.join(directory,id+'.session.enc');
 fs.writeFileSync(file,'SYNTHETIC_UNREADABLE_CIPHERTEXT');
 assert.equal(vault.presence(id),'present');
 fs.writeFileSync(file,'');assert.equal(vault.presence(id),'unreadable');
});
