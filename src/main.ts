import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { InventoryStore } from './storage/database';
import { APP_NAME, APP_VERSION, UserError, type ImportCandidate, type Preview } from './domain/model';
import { giveawayShip } from './domain/giveaway';
import { MAX_FILE_BYTES, parseImport } from './importers/files';
import { RsiLogin, type SessionSaveResult } from './importers/rsi';
import { readConcierge } from './importers/rsi-concierge';
import type { ObservedConciergeRank } from './domain/concierge';
import { requestHello } from './main/windows-hello';
import { SessionReports, reserveMailAttempt } from './diagnostics/session-report';
import { sendSessionMail } from './main/report-mail';
import { connectionLines } from './diagnostics/technical-report';
import { readWithPledgeConsent } from './main/pledge-consent';
import { ConnectionDiagnostics } from './diagnostics/connection';
import { SessionHistory } from './diagnostics/session-history';
import { commandSchema } from './main/commands';
import { runtimePaths } from './main/paths';
import { DesktopLifecycle } from './main/desktop-lifecycle';
import { SessionVault } from './security/session-vault';
import { hasAuthenticationCookie } from './security/rsi-cookies';
import { LastSeenStore } from './storage/last-seen';
import { GiveawayOriginsStore } from './storage/giveaway-origins';
import { BackgroundInventory } from './main/background-inventory';
import { InventoryRefresh } from './main/inventory-refresh';
import {PlannerDraftStore} from './planner/draft-store';
import {APP_USER_MODEL_ID,taskbarDetails} from './main/taskbar-details';
import {PlannerPriorityStore} from './planner/priority-store';
import {CcuExclusionStore} from './planner/exclusion-store';
import {ccuKeysIn} from './planner/exclusions';
import {packageBasis,samePackageBasis} from './planner/package-shares';
import { UpgradeHistoryReader } from './importers/upgrade-history';
import { mayReadObservedRevision, mayReadUpgradeHistory, purchaseCandidates } from './main/upgrade-history-access';
import { MarketService } from './market/service';
import { TableWidthStore } from './main/table-widths';
import { LoanerService } from './loaners/service';
import {LoanerReviews} from './loaners/reviews';
import { publicClient, publicMarketReader, publicPoundHistoryReader, publicShopPriceReader } from './market/transport';
import { PricingService } from './pricing/service';
import { safeRsiShipUrl } from './market/ship-link';
import { openRsiUpgrades } from './market/upgrade-link';
import { openRsiHelp } from './main/rsi-help';
import { openHelpResource, readHelpDocument } from './main/help-resources';
import { RELEASES_API_URL, ReleaseUpdates } from './main/release-updates';
import {PaintService} from './paints/service';
import {publicPaintReader} from './paints/transport';
import {readPaintCatalogue} from './paints/source';
import {ReportService} from './export/service';
import {FleetYardsService} from './export/fleetyards-service';
import {excelReport} from './export/excel';
import {pdfReport,closeReportWindows} from './export/pdf';
import {reportTarget} from './export/save';
import {FairNewsStore, fairInstallationTime} from './market/fair-news';

const dataArg = process.argv.find(x => x.startsWith('--data-dir='))?.slice('--data-dir='.length);
const paths = runtimePaths({ packaged: app.isPackaged, cwd: process.cwd(), localAppData: process.env.LOCALAPPDATA, override: dataArg });
const dataDir = paths.inventory;
for (const directory of [paths.inventory, paths.electron, paths.session, paths.crashes]) fs.mkdirSync(directory, { recursive: true });
app.setPath('userData', paths.electron);
app.setPath('sessionData', paths.session);
app.setPath('crashDumps', paths.crashes);
app.setName(APP_NAME);
app.setAppUserModelId(APP_USER_MODEL_ID);
const single = app.requestSingleInstanceLock();
if (!single) app.quit();
let shuttingDown = false;
let shutdownComplete = false;
const desktop = single ? new DesktopLifecycle({ name: APP_NAME, icon: path.join(__dirname, 'tray.ico'),
  closeToTray: () => pricing?.snapshot().settings.windowClose !== 'quit',
  isQuitting: () => shuttingDown, shutdownComplete: () => shutdownComplete }) : null;
let mainWindow: BrowserWindow | null = null;
let store: InventoryStore;
let background: BackgroundInventory;
let inventoryRefresh: InventoryRefresh;
let plannerDrafts:PlannerDraftStore;
let plannerPriorities:PlannerPriorityStore;
let ccuExclusions:CcuExclusionStore;
let market: MarketService;
let paints:PaintService;
let loaners: LoanerService;
let loanerReviews:LoanerReviews;
let pricing: PricingService;
let selectedAccountId: string | null = null;
const lastSeen = new LastSeenStore(path.join(dataDir, 'LetzterStand'));
const giveawayOrigins = new GiveawayOriginsStore(path.join(dataDir, 'Giveaway-Herkunft'));
type InteractiveTask = { controller: AbortController; done: Promise<void>; finish: () => void; previous?: Promise<void> };
const interactive = new Map<string, InteractiveTask>();
const revokingSessions = new Map<string, Promise<void>>();
const sessionBusy = (id: string) => interactive.has(id) || revokingSessions.has(id);
let selectionEpoch = 0;
let rankRead: AbortController | undefined;
let pledgeRead: AbortController | undefined;
function cancelConciergeReads() {
  rankRead?.abort();
  pledgeRead?.abort();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('ccu:conceal-pledge');
  }
}
const reports=new ReportService();let reportSaving=false;
const fleetYards=new FleetYardsService();
function beginInteractive(id: string): InteractiveTask {
  if (revokingSessions.has(id)) throw new UserError('Die gespeicherte RSI-Sitzung wird gerade gelöscht.');
  const previous = interactive.get(id); previous?.controller.abort();
  let finish = () => {};
  const done = new Promise<void>(resolve => { finish = resolve; });
  const task = { controller: new AbortController(), done, finish, previous: previous?.done };
  interactive.set(id, task); return task;
}
function ensureInteractive(id: string, task: InteractiveTask) {
  if (shuttingDown || task.controller.signal.aborted || interactive.get(id) !== task) throw new UserError('Verbindung beendet.');
}
async function prepareInteractive(id: string, task: InteractiveTask) {
  await task.previous;
  ensureInteractive(id, task);
  await upgradeHistory.close(id);
  ensureInteractive(id, task);
  await background.cancel(id);
  ensureInteractive(id, task);
}
function finishInteractive(id: string, task: InteractiveTask) {
  if (interactive.get(id) === task) interactive.delete(id);
  task.finish();
}
async function stopProfile(id: string) {
  if (id === selectedAccountId) cancelConciergeReads();
  const task = interactive.get(id); task?.controller.abort();
  await upgradeHistory.close(id);
  await background.cancel(id);
  await login.close(id);
  await task?.done;
}
const vault = new SessionVault(paths.vault, safeStorage, paths.session);
const sessionHistory = new SessionHistory(path.join(paths.crashes, 'Sitzung'), APP_VERSION);
let poundHistory: ReturnType<typeof publicPoundHistoryReader> | undefined;
const connectionDiagnostics = new ConnectionDiagnostics(path.join(paths.crashes, 'Verbindung'), APP_VERSION);
const login = new RsiLogin(vault, connectionDiagnostics,
  path.join(__dirname, 'app.ico'), (id, identity) => lastSeen.canRemember(store.account(id), identity),
  undefined, undefined, () => (poundHistory ??= publicPoundHistoryReader())(), sessionHistory);
// Read-only capsule load: a tooltip never saves, refreshes, or opens authentication.
const upgradeHistory = new UpgradeHistoryReader(id => vault.load(id, false));
const pending = new Map<string, { accountId: string; candidate: ImportCandidate; expires: number }>();
const uiFile = path.join(__dirname, 'renderer/index.html');
const uiUrl = pathToFileURL(uiFile).href;
function stage(accountId: string, candidate: ImportCandidate): Preview {
  for (const [key, p] of pending) if (p.expires < Date.now() || p.accountId === accountId) pending.delete(key);
  if (pending.size > 8) throw new UserError('Zu viele offene Vorschauen. Andere Vorschauen schließen.');
  const preview = store.preview(accountId, candidate); const token = randomUUID();
  pending.set(token, { accountId, candidate, expires: Date.now() + 15 * 60 * 1000 });
  return { ...preview, token };
}
async function start() {
  if (!single) return;
  sessionHistory.record('app-start');
  desktop!.initialize();
  // Protect the actual Local State directory before any window; inventory remains usable if protection fails.
  await vault.prepare().then(() => sessionHistory.record('vault-ready'), () => sessionHistory.record('vault-unavailable'));
  store = await InventoryStore.open(path.join(dataDir, 'inventory.sqlite'), fs.readFileSync(path.join(__dirname, 'sql-wasm.wasm')));
  const publicReader = publicMarketReader();
  const readReleases = publicClient(1024 * 1024);
  const releases = new ReleaseUpdates(APP_VERSION, signal => readReleases(RELEASES_API_URL, signal, false));
  let updatePromptOpen = false;
  const sessionReports = new SessionReports(APP_VERSION, () => sessionHistory.entries(),
    text => sendSessionMail(text),
    now => reserveMailAttempt(paths.crashes, now), () => connectionLines(connectionDiagnostics));
  void releases.check();
  app.once('before-quit', () => releases.close());
  const marketDirectory = path.join(dataDir, 'Marktdaten');
  const installedAt = fairInstallationTime(app.isPackaged ? process.execPath : null, Date.now());
  market = new MarketService(marketDirectory, publicReader, undefined, new FairNewsStore(marketDirectory, installedAt), publicShopPriceReader());
  const paintReader=publicPaintReader();paints=new PaintService(path.join(dataDir,'Marktdaten'),signal=>readPaintCatalogue(signal,paintReader));
  loaners = new LoanerService(path.join(dataDir, 'Marktdaten'), publicReader);
  loanerReviews=new LoanerReviews(path.join(dataDir,'Loanerbewertungen'));
  plannerDrafts=new PlannerDraftStore(path.join(dataDir,'Planungen'));
  plannerPriorities=new PlannerPriorityStore(path.join(dataDir,'Planungen'));
  ccuExclusions=new CcuExclusionStore(path.join(dataDir,'Planungen'));
  pricing = new PricingService(path.join(dataDir, 'Anzeige'), signal => publicReader('fx', signal));
  const tableWidths=new TableWidthStore(path.join(dataDir,'Anzeige'));
  mainWindow = new BrowserWindow({ width: 1440, height: 1000, minWidth: 1024, minHeight: 700, title: APP_NAME, show: false,
    icon: path.join(__dirname, 'app.ico'),
    backgroundColor: '#111820', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true,
      sandbox: true, webSecurity: true, webviewTag: false, spellcheck: false, partition: 'local-ui-' + randomUUID() } });
  const win = mainWindow;
  win.on('hide', cancelConciergeReads);
  win.on('minimize', cancelConciergeReads);
  win.on('closed', cancelConciergeReads);
  if(process.platform==='win32'&&app.isPackaged)win.setAppDetails(taskbarDetails(process.execPath,APP_NAME));
  selectedAccountId = lastSeen.selected(store.accounts());
  background = new BackgroundInventory(lastSeen, id => store.account(id), id => login.resume(id, win), id => login.close(id),
    candidate => login.purchaseSessionFor(candidate));
  inventoryRefresh = new InventoryRefresh(async (id, retried) => {
    if (retried) {
      const current = background.snapshot(id);
      if (current.status !== 'unavailable' || !current.retryable) return current;
      sessionHistory.record('restore-retry',{profileId:id});
    }
    await background.refresh(id);
    return background.snapshot(id);
  }, () => shuttingDown ? null : selectedAccountId, sessionBusy);
  desktop!.attachWindow(win);
  win.on('closed', () => { mainWindow = null; });
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  ipcMain.handle('ccu:command', async (event, raw: unknown) => {
    try {
      if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame || event.senderFrame.url !== uiUrl) {
        throw new UserError('Aufruf aus nicht zugelassener Oberfläche abgewiesen.');
      }
      const validation = commandSchema.safeParse(raw);
      if (!validation.success) throw new UserError('Ungültiger Anwendungsaufruf.');
      const cmd = validation.data;
      if (shuttingDown) throw new UserError('Programm wird beendet.');
      let data: unknown;
      switch (cmd.action) {
        case 'sessionReport.preview': {
          if(selectedAccountId)try{
            const account=store.account(selectedAccountId);
            sessionHistory.record('diagnostic-requested',{profileId:account.id});
            sessionHistory.record(account.reference===null?'profile-unbound':account.identityKind==='rsi-handle'?'profile-handle-bound':'profile-manual-bound',{profileId:account.id});
            login.recordDiagnostics(account.id);
          }catch{sessionHistory.record('diagnostic-profile-unavailable');}
          data=sessionReports.preview();break;
        }
        case 'sessionReport.send': data = await sessionReports.send(cmd.id, cmd.pin); break;
        case 'fleetyards.preview':{
          if(selectedAccountId!==cmd.accountId)throw new UserError('Exportprofil ist nicht mehr ausgewählt.');
          data=fleetYards.preview(store.inventory(cmd.accountId),background.snapshot(cmd.accountId).view??null,market.snapshot().catalogue?.ships??[],market.packageShares(cmd.accountId));break;
        }
        case 'fleetyards.save':{
          if(reportSaving)throw new UserError('Ein Export wird bereits gespeichert.');
          if(selectedAccountId!==cmd.accountId)throw new UserError('Exportprofil ist nicht mehr ausgewählt.');
          const json=fleetYards.file(cmd.accountId,cmd.token,cmd.selected,cmd.options),epoch=selectionEpoch;reportSaving=true;
          try{
            const target=await dialog.showSaveDialog(win,{title:'FleetYards-Export speichern',defaultPath:'FleetYards-Hangar.json',
              filters:[{name:'FleetYards JSON',extensions:['json']}],properties:['showOverwriteConfirmation']});
            if(target.canceled||!target.filePath){data={exported:false};break;}
            if(shuttingDown||selectedAccountId!==cmd.accountId||selectionEpoch!==epoch)throw new UserError('Profil wurde gewechselt oder Programm beendet. Export abgebrochen.');
            reportTarget(target.filePath,'json')(Buffer.from(json,'utf8'));fleetYards.remove(cmd.token);data={exported:true};
          }finally{reportSaving=false;}break;
        }
        case 'report.preview':
        case 'report.selection':{
          if(selectedAccountId!==cmd.accountId)throw new UserError('Exportprofil ist nicht mehr ausgewählt.');
          const kinds=cmd.action==='report.selection'?cmd.kinds:[cmd.kind],hasChain=kinds.includes('chain'),hasLoaners=kinds.includes('loaners');
          const targets=hasChain?market.targets(cmd.accountId):[],drafts=new Map(targets.flatMap(id=>{const d=id?plannerDrafts.load(cmd.accountId,id):null;return id&&d?[[id,d] as const]:[];}));
          const input={chain:hasChain?cmd.chain:undefined,inventory:store.inventory(cmd.accountId),observed:background.snapshot(cmd.accountId).view??null,
            market:market.snapshot(),display:pricing.snapshot(),excluded:hasChain?ccuExclusions.load(cmd.accountId):[],
            packageShares:hasChain?market.packageShares(cmd.accountId):undefined,targets,drafts,loaners:hasLoaners?loaners.snapshot().data:null};
          data=cmd.action==='report.preview'?reports.preview({...input,kind:cmd.kind}):
            await reports.selection(input,cmd.kinds,hasLoaners?loanerReviews.snapshot(cmd.accountId):undefined,cmd.filters);break;
        }
        case 'report.save':{
          if(reportSaving)throw new UserError('Ein Export wird bereits gespeichert.');
          if(selectedAccountId!==cmd.accountId)throw new UserError('Exportprofil ist nicht mehr ausgewählt.');
          const document=reports.get(cmd.accountId,cmd.token),epoch=selectionEpoch;reportSaving=true;
          try{
            const target=await dialog.showSaveDialog(win,{title:document.language==='en'?'Save export':'Export speichern',
              defaultPath:`Sarevocs-CCU-${(document.sections?.length??0)>1?'Auswahl':document.kind}-${document.createdAt.slice(0,10)}.${cmd.format}`,
              filters:[{name:cmd.format==='xlsx'?'Excel':'PDF',extensions:[cmd.format]}],properties:['showOverwriteConfirmation']});
            if(target.canceled||!target.filePath){data={exported:false};break;}
            const save=reportTarget(target.filePath,cmd.format);
            const buffer=cmd.format==='xlsx'?await excelReport(document):await pdfReport(document);
            if(shuttingDown||selectedAccountId!==cmd.accountId||selectionEpoch!==epoch)throw new UserError('Profil wurde gewechselt oder Programm beendet. Export abgebrochen.');
            save(buffer);reports.remove(cmd.token);data={exported:true};
          }finally{reportSaving=false;}break;
        }
        case 'market.status': data = market.snapshot(cmd.includeLastShopPrices); break;
        case 'market.fairSeen': market.markFairNoticeSeen(cmd.noticeId); data = market.snapshot(); break;
        case 'paints.status':data=paints.snapshot();break;
        case 'paints.refresh':void paints.refresh();data=paints.snapshot();break;
        case 'planner.draft':store.account(cmd.accountId);data=cmd.draft?plannerDrafts.save(cmd.accountId,cmd.targetId,cmd.draft):plannerDrafts.load(cmd.accountId,cmd.targetId);break;
        case 'planner.batch':store.account(cmd.accountId);data=plannerDrafts.saveBatch(cmd.accountId,cmd.entries);break;
        case 'planner.priorities':store.account(cmd.accountId);data=cmd.order?plannerPriorities.save(cmd.accountId,cmd.order):plannerPriorities.load(cmd.accountId);break;
        case 'planner.creditBudget': store.account(cmd.accountId); data = market.creditBudget(cmd.accountId, cmd.budget); break;
        case 'planner.packageShares': {
          if (cmd.accountId !== selectedAccountId) throw new UserError('Das Bestandsprofil wurde gewechselt.');
          store.account(cmd.accountId);
          const edit = cmd.edit;
          if (!edit) {
            data = market.packageShares(cmd.accountId);
            break;
          }
          const inventory = store.inventory(cmd.accountId);
          const observed = background.snapshot(cmd.accountId).view;
          const acceptedAt = inventory.items.reduce((latest, item) => Math.max(latest, Date.parse(item.importedAt) || 0),
            Date.parse(inventory.account.lastComplete ?? '') || 0);
          const accepted = inventory.items.find(item => item.availability === 'present' && item.pledge.pledgeId === edit.pledgeId);
          const basis = observed && Date.parse(observed.observedAt) > acceptedAt
            ? packageBasis(observed.document.pledges.find(pledge => pledge.pledgeId === edit.pledgeId), edit.childId,
              { kind:'rsi-hangar', observedAt:observed.observedAt })
            : packageBasis(accepted?.pledge, edit.childId, accepted?.source === 'rsi-dom-probe/1'
              ? { kind:'rsi-imports', observations:{ [accepted.pledge.pledgeId]:accepted.importedAt } } : undefined);
          if (!basis || !samePackageBasis(basis, edit)) throw new UserError('Der Paketkaufpreis oder die Startbasis hat sich geändert.');
          try { data = market.packageShares(cmd.accountId, edit); }
          catch { throw new UserError('Paketanteil konnte nicht gespeichert werden. Prüfe den Kaufpreis und die vergebenen Anteile.'); }
          break;
        }
        case 'planner.exclusions':store.account(cmd.accountId);data=ccuExclusions.load(cmd.accountId);break;
        case 'planner.exclude':{
          store.account(cmd.accountId);
          const accepted=store.inventory(cmd.accountId).items.filter(item=>item.availability==='present').map(item=>item.pledge);
          const observed=background.snapshot(cmd.accountId).view?.document.pledges??[];
          data=ccuExclusions.toggle(cmd.accountId,cmd.ccuKey,cmd.excluded,ccuKeysIn([...accepted,...observed]));break;
        }
        case 'loaners.status': data = loaners.snapshot(); break;
        case 'loaners.refresh': void loaners.refresh(); data = loaners.snapshot(); break;
        case 'loaners.reviews':store.account(cmd.accountId);data=loanerReviews.snapshot(cmd.accountId);break;
        case 'loaners.review':{
          store.account(cmd.accountId);
          try{data=loanerReviews.set(cmd.accountId,cmd.key,cmd.state);}catch{throw new UserError('Loaner-Bestätigung konnte nicht gespeichert werden. Vorherige Angaben bleiben erhalten.');}break;
        }
        case 'inventory.giveaways': {
          if (selectedAccountId !== cmd.accountId) throw new UserError('Das Bestandsprofil wurde gewechselt.');
          store.account(cmd.accountId);
          const edit = cmd.edit;
          if (edit) {
            const inventory = store.inventory(cmd.accountId);
            const observed = background.snapshot(cmd.accountId).view;
            const acceptedAt = inventory.items.reduce((latest, item) => Math.max(latest, Date.parse(item.importedAt) || 0),
              Date.parse(inventory.account.lastComplete ?? '') || 0);
            const pledges = observed && Date.parse(observed.observedAt) > acceptedAt ? observed.document.pledges :
              inventory.items.filter(item => item.availability === 'present').map(item => item.pledge);
            const pledge = pledges.find(item => item.pledgeId === edit.pledgeId);
            if (!pledge || !giveawayShip(pledge)) throw new UserError('Dieses Exemplar ist im ausgewählten Bestand nicht als Giveaway erkannt.');
          }
          try { data = edit ? giveawayOrigins.save(cmd.accountId, edit) : giveawayOrigins.snapshot(cmd.accountId); }
          catch { throw new UserError('Giveaway-Herkunft konnte lokal nicht gelesen oder gespeichert werden.'); }
          break;
        }
        case 'market.openUpgrades': data = await openRsiUpgrades(url => shell.openExternal(url)); break;
        case 'help.openRsi': data = await openRsiHelp(cmd.topic, url => shell.openExternal(url)); break;
        case 'help.openResource': data = await openHelpResource(cmd.resource, url => shell.openExternal(url)); break;
        case 'help.readDocument': data = await readHelpDocument(cmd.document, __dirname); break;
        case 'help.checkUpdate': data = await releases.check(); break;
        case 'help.openUpdate': {
          if (updatePromptOpen) { data = { opened: false }; break; }
          updatePromptOpen = true;
          try {
            const en = pricing.snapshot().settings.language === 'en';
            const result = await releases.open(cmd.tag, url => shell.openExternal(url), async () => {
              const answer = await dialog.showMessageBox(win, {
                type: 'warning',
                title: en ? 'Open update on GitHub?' : 'Update auf GitHub öffnen?',
                message: en ? 'The planner will close after GitHub opens.' : 'Der Planer wird beendet, sobald GitHub geöffnet ist.',
                detail: en ? 'This also closes the planner in the system tray.' : 'Dabei wird der Planer auch im Windows-Infobereich beendet.',
                buttons: en ? ['Cancel', 'Open GitHub and exit'] : ['Abbrechen', 'GitHub öffnen und beenden'],
                cancelId: 0, defaultId: 0, noLink: true,
              });
              return answer.response === 1 && !shuttingDown && !win.isDestroyed();
            });
            if (!result) throw new UserError('Diese Release-Version ist zurzeit nicht verfügbar.');
            data = result;
            if (result.opened) app.quit();
          } finally { updatePromptOpen = false; }
          break;
        }
        case 'pricing.status': data = pricing.snapshot(); break;
        case 'table.widths': data=tableWidths.get(cmd.table,cmd.widths);break;
        case 'pricing.save': data = pricing.save(cmd.settings); break;
        case 'market.openShip': {
          const observed = market.snapshot().catalogue?.ships.find(ship => ship.id === cmd.shipId)?.storeUrl;
          const target = safeRsiShipUrl(observed);
          if (!target) throw new UserError('Für dieses Schiff ist kein geprüfter RSI-Link verfügbar.');
          await shell.openExternal(target); data = { opened: true }; break;
        }
        case 'market.refresh': void market.refresh(); void pricing.refresh(); void loaners.refresh(); data = market.snapshot(); break;
        case 'market.checkOffers': void market.refreshForSelection(); data = market.snapshot(); break;
        case 'market.shopPrices': void market.checkShopPrices(cmd.pairs); data = null; break;
        case 'market.ccuQuote': data = await market.quoteShopPrice(cmd.pair); break;
        case 'market.targets': {
          store.account(cmd.accountId);
          data = cmd.ids ? market.setTargets(cmd.accountId, cmd.ids) : market.targets(cmd.accountId); break;
        }
        case 'state': data = { accounts: store.accounts(), selectedAccountId, dataDir, version: APP_VERSION, packaged: app.isPackaged,
          electron: process.versions.electron, node: process.versions.node }; break;
        case 'account.create': data = store.createAccount(cmd.name, cmd.mode); break;
        case 'account.select': {
          const account = store.account(cmd.accountId);
          const previous = selectedAccountId;
          cancelConciergeReads();
          lastSeen.select(account.id); selectedAccountId = account.id;
          const epoch = ++selectionEpoch;
          if (previous && previous !== account.id) interactive.get(previous)?.controller.abort();
          void (async () => {
            if (previous && previous !== account.id) await stopProfile(previous);
            if (shuttingDown || epoch !== selectionEpoch || selectedAccountId !== account.id) return;
            if (previous !== account.id) await stopProfile(account.id);
            if (!shuttingDown && epoch === selectionEpoch && selectedAccountId === account.id && !sessionBusy(account.id)) await background.refresh(account.id);
          })().catch(() => {});
          data = { selectedAccountId }; break;
        }
        case 'rsi.background': {
          store.account(cmd.accountId);
          const snapshot = background.snapshot(cmd.accountId, cmd.knownRevision);
          const progress = snapshot.status === 'connecting' || interactive.has(cmd.accountId)
            ? login.status(cmd.accountId).progress : undefined;
          data = { ...snapshot, ...(progress ? { progress } : {}) };
          break;
        }
        case 'rsi.refresh': store.account(cmd.accountId); if (!shuttingDown && !sessionBusy(cmd.accountId)) void background.refresh(cmd.accountId); data = background.snapshot(cmd.accountId); break;
        case 'rsi.conciergeRank':
        case 'rsi.pledgeTotal': {
          const id = cmd.accountId;
          const account = store.account(id);
          const epoch = selectionEpoch;
          const permitted = () => !shuttingDown && selectedAccountId === id && epoch === selectionEpoch &&
            account.mode === 'real' && !sessionBusy(id) && !win.isDestroyed() &&
            (cmd.action === 'rsi.conciergeRank' || win.isVisible() && !win.isMinimized());
          if (!permitted()) { data = { status: 'unavailable' }; break; }
          const controller = new AbortController();
          const current = () => permitted() && !controller.signal.aborted;
          if (cmd.action === 'rsi.conciergeRank') {
            rankRead?.abort();
            const observed = background.conciergeRank(id);
            if (observed) { data = observed; break; }
            rankRead = controller;
            try {
              const cookies = await vault.load(id, false);
              data = current() ? await readConcierge('rank', cookies, controller.signal) : { status: 'unavailable' };
              if (!current()) data = { status: 'unavailable' };
            } catch { data = { status: 'unavailable' }; }
            finally { if (rankRead === controller) rankRead = undefined; }
            break;
          }
          if (pledgeRead) { data = { status: 'cancelled' }; break; }
          pledgeRead = controller;
          try {
            const cookies = await vault.load(id, false);
            data = !current() ? { status: 'cancelled' } : !hasAuthenticationCookie(cookies) ? { status: 'session-required' }
              : await readWithPledgeConsent(current,
                () => requestHello(win, pricing.snapshot().settings.language, controller.signal),
                () => readConcierge('total', cookies, controller.signal));
          } catch { data = { status: 'unavailable' }; }
          finally { if (pledgeRead === controller) pledgeRead = undefined; }
          break;
        }
        case 'rsi.purchaseHistories': {
          const epoch = selectionEpoch, id = cmd.accountId;
          const current = () => {
            if (shuttingDown || selectionEpoch !== epoch || selectedAccountId !== id || sessionBusy(id)) return false;
            const snapshot = background.snapshot(id, cmd.revision);
            return snapshot.revision === cmd.revision && snapshot.status === 'connected';
          };
          const view = background.snapshot(id).view;
          data = { histories: {}, basePurchases: {} };
          if (!current() || !mayReadObservedRevision(selectedAccountId, store.inventory(id), view, cmd)) break;
          const identity = view.document.account;
          const owner = identity.identityKind === 'rsi-handle' ? identity.reference : null;
          const sessionProof = !owner && identity.reference === 'rsi-local:' + id ? background.purchaseSession(id, cmd.revision) : undefined;
          if (!owner && !sessionProof) break;
          const candidates = purchaseCandidates(view, market.snapshot().catalogue?.ships ?? []);
          const result = await upgradeHistory.readBatch(id, cmd.revision, candidates, {
            owner, sessionProof,
            assertActive() {
              if (!current() || sessionProof && background.purchaseSession(id, cmd.revision) !== sessionProof) throw Error('HISTORY_CONTEXT_CHANGED');
            },
          });
          if (!current() || sessionProof && background.purchaseSession(id, cmd.revision) !== sessionProof ||
              !mayReadObservedRevision(selectedAccountId, store.inventory(id), background.snapshot(id).view, cmd)) break;
          if (owner) background.rememberPurchaseHistories(id, cmd.revision, result.histories, result.basePurchases);
          data = result;
          break;
        }
        case 'rsi.upgradeHistory': {
          const epoch = selectionEpoch;
          const current = () => !shuttingDown && epoch === selectionEpoch && selectedAccountId === cmd.accountId &&
            !sessionBusy(cmd.accountId) && background.snapshot(cmd.accountId, cmd.revision).revision === cmd.revision;
          const permitted = () => current() &&
            mayReadUpgradeHistory(selectedAccountId, store.inventory(cmd.accountId), background.snapshot(cmd.accountId).view, cmd);
          if (!permitted()) { data = { status: 'unavailable', steps: [], partial: false }; break; }
          const view = background.snapshot(cmd.accountId).view;
          const saved = view?.appliedPurchaseHistories?.[cmd.pledgeId];
          if (saved) { data = saved; break; }
          const identity = view?.document.account;
          const sessionProof = cmd.lookupPurchases && identity?.identityKind === 'manual-reference' &&
            identity.reference === 'rsi-local:' + cmd.accountId ? background.purchaseSession(cmd.accountId, cmd.revision) : undefined;
          const purchaseCurrent = () => current() && (!sessionProof || background.purchaseSession(cmd.accountId, cmd.revision) === sessionProof);
          const purchaseLookup = cmd.lookupPurchases ? {
            owner: identity?.identityKind === 'rsi-handle' ? identity.reference : null, sessionProof,
            assertActive() { if (!purchaseCurrent()) throw new Error('HISTORY_CONTEXT_CHANGED'); },
          } : undefined;
          const result = await upgradeHistory.read(cmd.accountId, Number(cmd.pledgeId), cmd.revision, purchaseLookup);
          if (!permitted() || !purchaseCurrent()) { data = { status: 'cancelled', steps: [], partial: false }; break; }
          if (cmd.lookupPurchases && purchaseLookup?.owner) background.rememberAppliedPurchases(cmd.accountId, cmd.revision, cmd.pledgeId, result);
          data = result;
          break;
        }
        case 'inventory': data = store.inventory(cmd.accountId); break;
        case 'import.choose': {
          store.account(cmd.accountId);
          const selected = await dialog.showOpenDialog(win, { title: 'Hangar-JSON zur Vorschau auswählen', filters: [{ name: 'JSON-Dateien', extensions: ['json'] }], properties: ['openFile'] });
          if (selected.canceled || !selected.filePaths[0]) { data = null; break; }
          const selectedFile = selected.filePaths[0]; const fd = fs.openSync(selectedFile, 'r');
          try {
            const size = fs.fstatSync(fd).size;
            if (size > MAX_FILE_BYTES || size < 2) throw new UserError('Dateigröße ungültig. Maximal 20 MiB JSON.');
            // Fixed-size read also bounds a file growing after fstat.
            const buffer = Buffer.alloc(size); const count = fs.readSync(fd, buffer, 0, size, 0);
            if (count !== size || fs.fstatSync(fd).size !== size) throw new UserError('Datei wurde während des Lesens geändert.');
            data = stage(cmd.accountId, parseImport(buffer));
          } finally { fs.closeSync(fd); }
          break;
        }
        case 'import.demo': data = stage(cmd.accountId, parseImport(fs.readFileSync(path.join(__dirname, 'demo-inventory.json')))); break;
        case 'import.commit': {
          const p = pending.get(cmd.token);
          if (!p || p.accountId !== cmd.accountId || p.expires < Date.now()) throw new UserError('Vorschau abgelaufen oder gehört zu einem anderen Profil. Datei erneut prüfen.');
          data = store.commit(cmd.accountId, p.candidate, cmd.bindingConfirmed); pending.delete(cmd.token); break;
        }
        case 'import.cancel': pending.delete(cmd.token); data = null; break;
        case 'rsi.open': {
          if (store.account(cmd.accountId).mode !== 'real') throw new UserError('RSI-Anmeldung nur für ein Echtdaten-Profil öffnen.');
          const task = beginInteractive(cmd.accountId);
          const marker = { cancelled: false, done: task.done, finish: () => {} };
          const abort = () => { marker.cancelled = true; };
          task.controller.signal.addEventListener('abort', abort, { once: true });
          try {
            await prepareInteractive(cmd.accountId, task);
            data = await login.open(cmd.accountId, win, cmd.remember, false, marker);
            ensureInteractive(cmd.accountId, task);
          } finally { task.controller.signal.removeEventListener('abort', abort); finishInteractive(cmd.accountId, task); }
          break;
        }
        case 'rsi.connect': {
          if (store.account(cmd.accountId).mode !== 'real') throw new UserError('RSI-Verbindung nur für ein Echtdaten-Profil öffnen.');
          const task = beginInteractive(cmd.accountId);
          try {
            await prepareInteractive(cmd.accountId, task);
            const candidate = await login.connect(cmd.accountId, win, cmd.remember, { signal: task.controller.signal });
            ensureInteractive(cmd.accountId, task);
            data = stage(cmd.accountId, candidate);
            if (win.isVisible() && !win.isMinimized()) win.focus();
          } finally { finishInteractive(cmd.accountId, task); }
          break;
        }
        case 'rsi.authorize': {
          if (store.account(cmd.accountId).mode !== 'real') throw new UserError('RSI-Anmeldung nur für ein Echtdaten-Profil öffnen.');
          const task = beginInteractive(cmd.accountId);
          let sessionSave: SessionSaveResult | undefined;
          let readError: unknown;
          try {
            await prepareInteractive(cmd.accountId, task);
            let rank: ObservedConciergeRank | undefined;
            const candidate = await login.connect(cmd.accountId, win, cmd.remember, {
              hideHangar: true, signal: task.controller.signal,
              rankObservation: { signal: task.controller.signal, accept: value => { rank = value; } },
            });
            ensureInteractive(cmd.accountId, task);
            background.observe(cmd.accountId, candidate, rank);
          } catch (error) { readError = error;
          } finally { try { sessionSave = await login.close(cmd.accountId); } finally { finishInteractive(cmd.accountId, task); } }
          if (readError) {
            if (sessionSave !== 'saved') throw readError;
            background.readUnavailable(cmd.accountId);
          }
          data = { ...background.snapshot(cmd.accountId), sessionSave: sessionSave ?? 'not-requested',
            ...(readError ? {readError:readError instanceof UserError ? readError.message : 'Hangar konnte nicht vollständig gelesen werden.'} : {}) };
          if (win.isVisible() && !win.isMinimized()) win.focus();
          break;
        }
        case 'rsi.status': store.account(cmd.accountId); data = login.status(cmd.accountId); break;
        case 'rsi.probe': {
          store.account(cmd.accountId);
          if (revokingSessions.has(cmd.accountId)) throw new UserError('Die gespeicherte RSI-Sitzung wird gerade gelöscht.');
          data = stage(cmd.accountId, await login.probe(cmd.accountId)); break;
        }
        case 'rsi.close': store.account(cmd.accountId); await stopProfile(cmd.accountId); data = null; break;
        case 'rsi.settings': store.account(cmd.accountId); data = await login.settings(cmd.accountId); break;
        case 'rsi.delete': {
          const account = store.account(cmd.accountId);
          const answer = await dialog.showMessageBox(win, { type: 'question', buttons: ['Abbrechen', 'Gespeicherte Sitzung löschen'],
            defaultId: 0, cancelId: 0, title: 'RSI-Sitzung löschen', message: `Gespeicherte Anmeldung für „${account.name}“ löschen?`,
            detail: 'Das RSI-Fenster wird geschlossen. Beim nächsten Öffnen ist eine neue Anmeldung erforderlich. Inventar und Sicherungen bleiben erhalten.' });
          if (answer.response === 1) {
            let revocation = revokingSessions.get(cmd.accountId);
            if (!revocation) {
              revocation = Promise.resolve().then(async () => {
                await stopProfile(cmd.accountId);
                await login.remove(cmd.accountId);
              }).finally(() => revokingSessions.delete(cmd.accountId));
              revokingSessions.set(cmd.accountId, revocation);
            }
            await revocation;
          }
          data = { deleted: answer.response === 1 }; break;
        }
        case 'export': {
          const document = store.export(cmd.accountId);
          const target = await dialog.showSaveDialog(win, { title: 'Inventar exportieren – enthält Konto- und Bestandsdaten, keine Sitzungen',
            defaultPath: 'Sarevocs-CCU-Inventar.json', filters: [{ name: 'Inventar JSON', extensions: ['json'] }] });
          if (target.canceled || !target.filePath) { data = null; break; }
          const backup = store.backup(); fs.writeFileSync(target.filePath, JSON.stringify(document, null, 2) + '\n', { flag: 'wx' });
          data = { exported: true, backup }; break;
        }
      }
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: error instanceof UserError ? error.message : 'Vorgang fehlgeschlagen. Daten wurden nicht stillschweigend ersetzt. Datei, Schreibrechte und freien Speicher prüfen.' };
    }
  });
  await win.loadFile(uiFile);
  desktop!.ready();
  market.start();
  loaners.start();
  pricing.start();
  inventoryRefresh.start();
}
app.whenReady().then(start).catch(() => {
  desktop?.destroy(); store?.close();
  dialog.showErrorBox(APP_NAME, 'Lokale Datenbank oder Programmdateien konnten nicht geöffnet werden. Keine automatische Neuinitialisierung.'); app.exit(1);
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (!single || shutdownComplete) return;
  event.preventDefault();
  if (shuttingDown) return;
  sessionHistory.record('quit-start');
  shuttingDown = true; cancelConciergeReads(); pending.clear();reports.clear();fleetYards.clear();closeReportWindows();
  inventoryRefresh?.close();
  market?.close();
  paints?.close();
  loaners?.close();
  pricing?.close();
  for (const task of interactive.values()) task.controller.abort();
  const finishing = [...interactive.values()].map(task => task.done).concat([...revokingSessions.values()]);
  void Promise.all([background?.shutdown(), login.shutdown(), Promise.allSettled(finishing), upgradeHistory.shutdown()]).then(([, ok]) => {
    sessionHistory.record(ok ? 'quit-complete' : 'quit-failed');
    if (!ok) dialog.showErrorBox(APP_NAME, 'Mindestens eine Sitzung konnte nicht sicher gespeichert werden. Es gab keine Klartext-Ersatzspeicherung. Eine erneute RSI-Anmeldung kann erforderlich sein.');
  }, () => sessionHistory.record('quit-failed')).finally(() => { shutdownComplete = true; app.quit(); });
});
app.on('will-quit', () => { try { store?.close(); } finally { desktop?.destroy(); } });
