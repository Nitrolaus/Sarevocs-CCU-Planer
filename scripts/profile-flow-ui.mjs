import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {pathToFileURL} from 'node:url';
const template=fs.readFileSync('scripts/inventory-values-ui.mjs','utf8'),marker='const checks=[],errors=[];let app;';assert.equal(template.split(marker).length,2);
let prefix=template.slice(0,template.indexOf(marker)).replaceAll('work/temp/inventory-values-ui','work/temp/profile-flow-ui');
prefix=prefix.replace("fs.writeFileSync(path.join(folder,'fixture.json')",String.raw`
let code=fs.readFileSync(path.join(folder,'fixture-main.cjs'),'utf8');
const statusAnchor="status: 'connected', revision, changed";assert.equal(code.split(statusAnchor).length,2);
code=code.replace(statusAnchor,"status: fixture.signInRequired || 'connected', revision, changed");
code=code.replace('  fixture.commands.push(copy(command));',
 '  fixture.commands.push(copy(command));'+
 "\n  if(command.action==='rsi.authorize'&&fixture.signInRequired){fixture.signInRequired=false;return {ok:true,data:{status:'connected',revision:fixture.views[command.accountId]?.revision??null,changed:false,sessionSave:fixture.sessionSave}};}"+
 "\n  if(command.action==='account.create'){if(fixture.failCreate)return {ok:false,error:'SYNTHETIC_CREATE_FAILED'};const finish=()=>{const id=require('node:crypto').randomUUID(),created={id,name:command.name,mode:command.mode,reference:null,identityKind:null,identityStatus:'unbound',lastComplete:null};fixture.state.accounts.push(created);fixture.inventories[id]={account:created,items:[],buybacks:[]};return {ok:true,data:copy(created)};};if(fixture.holdCreate)return new Promise(resolve=>{globalThis.finishCreate=()=>resolve(finish());});return finish();}"+
 "\n  if(command.action==='account.select'&&fixture.failSelect)return {ok:false,error:'SYNTHETIC_SELECT_FAILED'};"+
 "\n  if(command.action==='import.choose')return {ok:true,data:fixture.nextPreview??null};"+
 "\n  if(command.action==='import.cancel')return {ok:true,data:{cancelled:true}};"+
 "\n  if(command.action==='import.commit')return {ok:true,data:{repeated:false}};"
);fs.writeFileSync(path.join(folder,'fixture-main.cjs'),code);
fs.writeFileSync(path.join(folder,'fixture.json')`);
const body=String.raw`
const checks=[],errors=[];let app;const check=async(name,fn)=>{await fn();checks.push(name);console.log('PASS: '+name);};
try{
app=await _electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[path.join(folder,'fixture-main.cjs'),'--disable-gpu','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'],env});const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
const createProfileButton=page.getByRole('button',{name:'Benutzer anlegen',exact:true}),profile=page.locator('.profile-dialog'),input=profile.getByLabel('Profilname'),create=profile.getByRole('button',{name:'Profil anlegen',exact:true});await createProfileButton.waitFor();
await check('CREATE_PROFILE_NEXT_TO_STATUS_AND_STORE_CREDITS_IN_INVENTORY_HEADER',async()=>{
  const bar=page.locator('.connection-line'), headerActions=page.locator('main > header .inventory-header-actions');
  assert.equal(await bar.locator('.store-credit').count(),0);
  assert.equal(await headerActions.locator('.store-credit + .export-open').count(),1);
  for(const width of [1340,1050,890]){
    await page.setViewportSize({width,height:850});
    const status=await bar.getByRole('status').boundingBox(),button=await createProfileButton.boundingBox(),bounds=await bar.boundingBox();
    assert.ok(status&&button&&bounds&&button.x>=status.x+status.width&&button.x+button.width<=bounds.x+bounds.width+1);
    assert.ok(Math.abs(button.y+button.height/2-status.y-status.height/2)<2);
  }
  await page.setViewportSize({width:1340,height:850});
});
await check('PROFILE_DIALOG_IS_SHORT_DARK_FOCUSED_AND_CANCEL_DOES_NOT_CREATE',async()=>{await createProfileButton.click();await profile.waitFor({state:'visible'});assert.equal(await profile.locator('input').count(),1);assert.equal(await input.evaluate(e=>e===document.activeElement),true);assert.equal(await create.isDisabled(),true);await input.fill('   ');assert.equal(await create.isDisabled(),true);assert.equal(await profile.evaluate(e=>getComputedStyle(e).colorScheme),'dark');await page.keyboard.press('Escape');await profile.waitFor({state:'hidden'});assert.equal(await app.evaluate(()=>globalThis.fixture.commands.filter(c=>c.action==='account.create').length),0);});
await check('FAILED_CREATE_PRESERVES_NAME_AND_SHOWS_LOCAL_ERROR',async()=>{await app.evaluate(()=>{globalThis.fixture.failCreate=true;});await createProfileButton.click();await input.fill('Synthetic Hangar');await create.click();await profile.getByRole('alert').waitFor();assert.equal(await input.inputValue(),'Synthetic Hangar');assert.match(await profile.getByRole('alert').innerText(),/SYNTHETIC_CREATE_FAILED/);assert.equal(await create.isEnabled(),true);await app.evaluate(()=>{globalThis.fixture.failCreate=false;globalThis.fixture.holdCreate=true;});});
await check('DOUBLE_SUBMIT_CREATES_ONCE_AND_SUCCESS_CLOSES_AND_SELECTS_PROFILE',async()=>{const before=await app.evaluate(()=>globalThis.fixture.commands.filter(c=>c.action==='account.create').length);await input.press('Enter');await page.waitForFunction(()=>typeof document.querySelector('.profile-dialog button[type=submit]')?.disabled==='boolean'&&document.querySelector('.profile-dialog button[type=submit]').disabled);await page.evaluate(()=>{const form=document.querySelector('.profile-dialog form');form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});assert.equal(await app.evaluate(()=>globalThis.fixture.commands.filter(c=>c.action==='account.create').length),before+1);await app.evaluate(()=>globalThis.finishCreate());await profile.waitFor({state:'hidden'});assert.equal(await page.locator('dialog[open]').count(),0);await page.waitForFunction(()=>document.querySelector('select[aria-label="Lokales Kontoprofil"] option:checked')?.textContent==='Synthetic Hangar');await app.evaluate(()=>{globalThis.fixture.holdCreate=false;});await page.screenshot({path:path.join(folder,'profile-created.png')});});
await check('SELECTION_FAILURE_AFTER_CREATION_CLOSES_WITH_RECOVERABLE_PROFILE_IN_MENU',async()=>{await app.evaluate(()=>{globalThis.fixture.failSelect=true;});await createProfileButton.click();await input.fill('Synthetic Recoverable');await create.click();await profile.waitFor({state:'hidden'});await page.getByLabel('Lokales Kontoprofil',{exact:true}).getByRole('option',{name:'Synthetic Recoverable',exact:true}).waitFor({state:'attached'});assert.equal(await page.getByLabel('Lokales Kontoprofil',{exact:true}).getByRole('option',{name:'Synthetic Recoverable',exact:true}).count(),1);await page.getByRole('alert').filter({hasText:/Profil angelegt/}).waitFor();assert.equal(await app.evaluate(()=>globalThis.fixture.state.accounts.filter(a=>a.name==='Synthetic Recoverable').length),1);await app.evaluate(()=>{globalThis.fixture.failSelect=false;});});
await check('CANCELLED_CHOOSER_OPENS_NO_EMPTY_REVIEW_AND_REVIEW_REQUIRES_CONFIRMATION',async()=>{await page.getByRole('button',{name:'Datei importieren',exact:true}).click();await page.waitForFunction(()=>globalThis===window&&document.querySelectorAll('dialog[open]').length===0);await app.evaluate(()=>{globalThis.fixture.nextPreview={token:'synthetic-preview',accountId:globalThis.fixture.state.selectedAccountId,dataMode:'real',adapter:'sarevocs-json/1',reference:'synthetic-reference',completeness:'partial',pledges:[],buybacks:[],changes:{added:0,changed:0,missing:0,unchanged:0},warnings:[],bindingRequired:false};});await page.getByRole('button',{name:'Datei importieren',exact:true}).click();const review=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Bestand vor der Übernahme prüfen',exact:true})});await review.waitFor();const commit=review.getByRole('button',{name:'Geprüften Import übernehmen',exact:true});assert.equal(await commit.isDisabled(),true);await review.getByRole('checkbox').check();await commit.click();await review.waitFor({state:'hidden'});assert.equal(await page.locator('dialog[open]').count(),0);});
await check('FIRST_FILE_IMPORT_CREATES_PROFILE_THEN_CHOOSER_AND_LEAVES_NO_UNUSED_DIALOG',async()=>{await app.evaluate(()=>{globalThis.fixture.state.accounts=[];globalThis.fixture.state.selectedAccountId=null;globalThis.fixture.nextPreview=null;});await page.reload();await createProfileButton.waitFor();await page.getByRole('button',{name:'Datei importieren',exact:true}).click();await profile.waitFor({state:'visible'});await input.fill('Synthetic First Profile');const before=await app.evaluate(()=>globalThis.fixture.commands.filter(c=>c.action==='import.choose').length);await create.click();await profile.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelectorAll('dialog[open]').length===0);assert.equal(await app.evaluate(()=>globalThis.fixture.commands.filter(c=>c.action==='import.choose').length),before+1);});
await check('ENGLISH_PROFILE_AND_NO_LOGIN_OR_NETWORK',async()=>{await app.evaluate(()=>{globalThis.fixture.pricing.settings.language='en';});await page.getByRole('button',{name:'Create account profile',exact:true}).click();await page.getByText('Give your hangar a name.',{exact:true}).waitFor();await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await page.locator('dialog[open]').count(),0);const actions=await app.evaluate(()=>globalThis.fixture.commands.map(c=>c.action));assert.ok(!actions.some(a=>['rsi.open','rsi.connect','rsi.authorize','rsi.delete','rsi.refresh'].includes(a)));assert.equal(await app.evaluate(()=>globalThis.blockedRequests),0);assert.deepEqual(errors,[]);});
await check('COOKIE_PROMPT_AT_STARTUP_PRESERVES_INVENTORY_AND_WAITS_FOR_EXPLICIT_ACTION',async()=>{
  const accountId=await app.evaluate(()=>{
    const f=globalThis.fixture,id=Object.keys(f.views)[0];
    f.state.accounts=[f.inventories[id].account];f.state.selectedAccountId=id;
    f.signInRequired='consent-required';f.sessionSave='identity-unavailable';
    return id;
  });
  await page.reload();
  const bar=page.locator('.connection-line'),status=bar.getByRole('status');
  await bar.getByRole('button',{name:'Review cookies',exact:true}).waitFor();
  assert.match(await status.innerText(),/^Cookie preferences required/);
  await app.evaluate(()=>{globalThis.fixture.pricing.settings.language='de';});
  const review=bar.getByRole('button',{name:'Cookies prüfen',exact:true});
  await review.waitFor();
  assert.match(await status.innerText(),/^Cookie-Auswahl nötig · Stand /);
  await page.getByRole('button',{name:'Schiffe & Fahrzeuge',exact:true}).click();
  const cachedRow=page.locator('.ship-value-table tbody tr[data-pledge="1001"]').first();
  await cachedRow.waitFor();
  const interactiveCommands=()=>app.evaluate(()=>globalThis.fixture.commands.filter(c=>['rsi.authorize','rsi.open','rsi.connect','rsi.refresh','rsi.delete'].includes(c.action)));
  assert.deepEqual(await interactiveCommands(),[]);
  await review.click();
  const reason='RSI-Sitzung nicht gespeichert. Der Kontoname war vorübergehend nicht lesbar. Verbinde dich später erneut.';
  await page.locator('main .message').filter({hasText:reason}).waitFor();
  assert.deepEqual(await interactiveCommands(),[{action:'rsi.authorize',accountId,remember:true}]);
  assert.match(await status.innerText(),/^Verbunden · Sitzung nicht gespeichert · Stand /);
  assert.equal(await status.getAttribute('title'),reason);
  assert.equal(await cachedRow.isVisible(),true);
});
await check('CONNECTED_AND_SESSION_SAVED_ARE_REPORTED_SEPARATELY',async()=>{
  for(const [result,message] of [
    ['identity-conflict','RSI-Sitzung nicht gespeichert. RSI hat unterschiedliche Kontonamen angezeigt. Prüfe, mit welchem Konto du angemeldet bist.'],
    ['missing-handle','RSI-Sitzung nicht gespeichert. Der Kontoname war im RSI-Hangar nicht eindeutig lesbar.'],
    ['saved','RSI-Sitzung für den nächsten Programmstart gespeichert.'],
  ]){
    await app.evaluate(({},result)=>Object.assign(globalThis.fixture,{signInRequired:'auth-required',sessionSave:result}),result);
    await page.getByRole('button',{name:'Anmelden',exact:true}).click();
    const notice=page.locator('main .message');
    await notice.filter({hasText:message}).waitFor();
    const status=page.locator('.connection-status');
    assert.match(await status.innerText(),result==='saved'?/^Verbunden · Stand /:/^Verbunden · Sitzung nicht gespeichert · Stand /);
    assert.equal(await status.getAttribute('title'),result==='saved'?null:message);
  }
  assert.equal(await app.evaluate(()=>globalThis.blockedRequests),0);
  assert.deepEqual(errors,[]);
});
fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify({status:'PASS',version,packagedRenderer:!!packaged,checks,errors,syntheticOnly:true,newRsiLogin:false,realUserDataRead:false},null,2));console.log('REPORT: '+path.join(folder,'results.json'));
}catch(error){fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify({status:'FAIL',checks,error:String(error.stack),errors},null,2));console.log('REPORT: '+path.join(folder,'results.json'));throw error;}finally{if(app)await app.close();}
`;
const bootstrap=path.resolve('work/temp/profile-flow-ui/bootstrap-'+randomUUID()+'.mjs');fs.mkdirSync(path.dirname(bootstrap),{recursive:true});fs.writeFileSync(bootstrap,prefix+body);await import(pathToFileURL(bootstrap).href);
