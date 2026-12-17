import { BrowserWindow, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { allowedRsiNavigation, evaluateRsiSessionRequest, insecureRsiTransport, isPledgesPage, isRsiLoginPage, rsiCaptchaFrame, rsiReturnCandidate, RSI_HANGAR_URL, RSI_LOGIN_URL, RSI_ORIGIN } from '../main/policy';
import { id as referenceSchema, UserError, type ImportCandidate } from '../domain/model';
import { HangarPageError, readHangarPages, type HangarRefreshProgress } from './hangar-read';
import { SessionVault, type StoredCookie } from '../security/session-vault';
import { captureRsiCookie, hasAuthenticationCookie, isAuthenticationCookieName, loginSessionProof, purchaseSessionProof } from '../security/rsi-cookies';
import { isDeepStrictEqual } from 'node:util';
import { connectionResource, connectionTarget, diagnosticLabel, networkErrorName, protectNavigationWarnings, HANGAR_OBSERVATIONS, type ConnectionEvent, type DiagnosticSink } from '../diagnostics/connection';
import type { SessionHistorySink, SessionHistoryEvent, SessionHistoryContext } from '../diagnostics/session-history';
import { RSI_PAGE_PROBE, RSI_CONNECTION_PROBE, RSI_IDENTITY_PROBE, rsiFetchPageProbe } from './rsi-page';
import { CREDIT_URL, CREDIT_CSRF_PROBE, readStoreCredit } from './rsi-credit';
import { buybackFetchProbe, buybackPageUrl, isBuybackListRead, readBuybacks } from './rsi-buyback';
import { poundRateFor, type PoundRate } from '../pricing/pound-history';
import { readPurchases } from './rsi-purchases';
import { readConcierge } from './rsi-concierge';
import type { ObservedConciergeRank } from '../domain/concierge';
import { MAX_FILE_BYTES } from './files';
export { RSI_PAGE_PROBE, RSI_CONNECTION_PROBE } from './rsi-page';

export type LoginStatus = { state: 'closed' | 'login-required' | 'page-ready' | 'restricted' | 'error'; message: string; progress?: HangarRefreshProgress };
export type BackgroundRestoreCode = 'auth-required' | 'consent-required' | 'unavailable' | 'cancelled';
export class BackgroundRestoreError extends UserError {
  constructor(readonly code: BackgroundRestoreCode, readonly retryable = false) {
    super(code === 'auth-required' ? 'Gespeicherte RSI-Anmeldung wird nicht akzeptiert. Bitte ausdrücklich neu verbinden.' :
      code === 'consent-required' ? 'RSI bittet um eine Cookie-Auswahl. Die gespeicherte Anmeldung bleibt erhalten.' :
      code === 'cancelled' ? 'Hintergrundprüfung beendet.' : 'Gespeicherte RSI-Anmeldung konnte im Hintergrund nicht geprüft werden.');
  }
}
type RsiIdentity = ImportCandidate['document']['account'];
type SessionSaveIssue = 'missing-handle' | 'identity-conflict' | 'identity-unavailable' | 'profile-mismatch' | 'missing-auth' | 'auth-changed';
export type SessionSaveResult = 'saved' | 'failed' | 'not-requested' | SessionSaveIssue;
type RsiSession = { session: Electron.Session; remember: boolean; closing: boolean;
  verified?: { identity: RsiIdentity; cookies: StoredCookie[] }; saveIssue?: SessionSaveIssue;
  saved?: { identity: RsiIdentity; cookies: StoredCookie[] }; saveTask?: Promise<boolean>;
  checkpointAttempted?: boolean; restoredAuthProof?: string;
  identityLookup?: 'missing' | 'unavailable' | 'retryable' | 'profile-mismatch';
  identityRetryAt?: number; identityConflict?: boolean; emptySupplementDiagnosed?: boolean;
  pendingLogin?: { revision: number; since: number };
  authDiagnosed?: SessionHistoryEvent;
  pendingResourcesDiagnosed?: number; hangarStarted?: number;
  closeTask: Promise<SessionSaveResult> | null; failure: string | null;
  automatic: boolean; returnPending: object | null; hangarTransitioned: boolean;
  background: boolean; hideHangar: boolean; loginDocument: boolean; navigationRevision: number; documentReadyRevision?: number;
  restoreFailure: BackgroundRestoreCode | null; restoreRetryable?: boolean; buybackListUrl?: string };
type ConnectionAttempt = { cancelled: boolean; done: Promise<void>; finish: () => void; timedOut?: boolean };
type RestoreAttempt = ConnectionAttempt & { timedOut: boolean };
type RankObservation = { signal: AbortSignal; accept: (rank: ObservedConciergeRank) => void };
export class RsiLogin {
  private windows = new Map<string, BrowserWindow>();
  private statuses = new Map<string, LoginStatus>();
  private frozen = new Set<string>();
  private observedPurchaseSessions = new WeakMap<ImportCandidate, string>();
  private connecting = new Set<string>();
  private attempts = new Map<string, ConnectionAttempt>();
  private sessions = new Map<string, RsiSession>();
  private restores = new Map<string, { attempt: RestoreAttempt; task: Promise<ImportCandidate | null> }>();
  private stopping = false;
  constructor(private vault: SessionVault, private diagnostics?: DiagnosticSink, private icon?: string,
    private canRemember: (id: string, identity: RsiIdentity) => boolean = () => false,
    private creditTransport = async () => session.fromPartition('credit-read-' + randomUUID(), {cache: false}),
    private purchaseReader = readPurchases,
    private readPoundHistory?: () => Promise<ReadonlyMap<string,PoundRate>>,
    private history?: SessionHistorySink) { protectNavigationWarnings(); }
  private record(event: ConnectionEvent): string {
    let saved = false;
    try { saved = this.diagnostics?.record(event) ?? false; } catch { /* Diagnostics must not break login or cleanup. */ }
    return `RSI-Verbindung nicht möglich (${diagnosticLabel(event)}). ` + (saved ? 'Fehlercode lokal gespeichert.' : 'Fehlercode konnte nicht lokal gespeichert werden.');
  }
  private trace(accountId: string, event: SessionHistoryEvent, context: SessionHistoryContext = {}) {
    try { this.history?.record(event, {...context, profileId:accountId}); } catch { /* Diagnostics never interrupt login. */ }
  }
  private scopedHistory(accountId: string): SessionHistorySink | undefined {
    return this.history ? {record:(event,context)=>this.trace(accountId,event,context)} : undefined;
  }
  private traceAuth(accountId: string, state: RsiSession, cookies: StoredCookie[]) {
    const event = !hasAuthenticationCookie(cookies) ? 'auth-missing' : cookies.some(cookie =>
      isAuthenticationCookieName(cookie.name) && cookie.value.length > 0 && cookie.session !== true && (cookie.expirationDate ?? 0) > Date.now()/1000)
      ? 'auth-persistent' : 'auth-temporary';
    if (!state.emptySupplementDiagnosed && event !== 'auth-missing' &&
        cookies.some(c => isAuthenticationCookieName(c.name) && !c.value)) {
      state.emptySupplementDiagnosed = true;
      this.trace(accountId, 'auth-empty-supplement');
    }
    if (state.authDiagnosed !== event) {state.authDiagnosed=event;this.trace(accountId,event);}
  }
  recordDiagnostics(accountId: string) {
    let presence:'present'|'missing'|'unreadable'='unreadable';
    try{presence=this.vault.presence(accountId);}catch{/* A failed diagnostic must not block the report. */}
    this.trace(accountId,presence==='present'?'diagnostic-session-present':presence==='missing'?'diagnostic-session-missing':'diagnostic-session-unreadable');
    this.trace(accountId,this.windows.has(accountId)?'diagnostic-window-open':'diagnostic-window-closed');
  }
  private queueHangarReturn(state: RsiSession) {
    if (state.returnPending) return;
    state.returnPending = {};
    this.record({ event: 'login-return-pending', target: 'rsi-other', resource: 'mainFrame' });
  }
  private documentReady(state: RsiSession, win: BrowserWindow) {
    return !win.webContents.isLoadingMainFrame() || state.documentReadyRevision === state.navigationRevision;
  }
  private async observeHangar(accountId: string, state: RsiSession, win: BrowserWindow, current: () => void): Promise<unknown> {
    const contents = win.webContents, url = contents.getURL(), revision = state.navigationRevision;
    current();
    if (!isPledgesPage(url) || !this.documentReady(state, win)) return 'list-missing';
    // WebContents execution waits for every resource to finish. After DOM readiness,
    // inspect only the actual main frame, without opening blocked resource paths.
    const loading = contents.isLoadingMainFrame();
    if (loading && state.pendingResourcesDiagnosed !== revision) {
      state.pendingResourcesDiagnosed=revision;
      this.trace(accountId, 'hangar-resources-pending');
    }
    const frame = contents.mainFrame;
    if (loading && frame.url !== url) throw new UserError('Hangarseite während der Prüfung gewechselt. Keine Übernahme.');
    const observation = await (loading ? frame.executeJavaScript(RSI_CONNECTION_PROBE) : contents.executeJavaScript(RSI_CONNECTION_PROBE));
    current();
    if (state.navigationRevision !== revision || contents.getURL() !== url || (loading && frame.url !== url)) {
      throw new UserError('Hangarseite während der Prüfung gewechselt. Keine Übernahme.');
    }
    // The hangar can initially contain a sign-in form while the authenticated
    // view hydrates. A real redirect to the sign-in URL is handled separately.
    if (observation === 'login') {
      if (state.pendingLogin?.revision !== revision) {
        state.pendingLogin = { revision, since: performance.now() };
        this.trace(accountId, 'login-prompt-pending');
      }
      if (performance.now() - state.pendingLogin.since < 1200) return 'list-missing';
    } else state.pendingLogin = undefined;
    // Stop only the already parsed, structurally recognized hangar document's
    // remaining resources. Consent and authentication pages continue normally.
    if (observation === 'ready' && loading) {contents.stop();this.trace(accountId,'hangar-resources-stopped');}
    return observation;
  }
  async settings(accountId: string) {
    const status = await this.vault.status(accountId);
    return { ...status, sessionOpen: this.windows.has(accountId), error: this.sessions.get(accountId)?.failure ?? status.error };
  }
  private async cookies(isolated: Electron.Session): Promise<StoredCookie[]> {
    return (await isolated.cookies.get({})).map(captureRsiCookie).filter((c): c is StoredCookie => c !== null);
  }
  private async saveVerified(accountId: string, state: RsiSession, assertActive = () => {}) {
    const verified = state.verified;
    if (state.identityConflict || !verified || !this.canRemember(accountId, verified.identity)) return false;
    if (isDeepStrictEqual(state.saved, verified)) return true;
    const stillAssigned = () => {
      assertActive();
      if (state.identityConflict || !this.canRemember(accountId, verified.identity)) {
        this.trace(accountId, 'save-profile-mismatch');
        throw new UserError('Das RSI-Konto gehört nicht mehr zum ausgewählten Profil.');
      }
    };
    const task = this.vault.save(accountId, verified.cookies, this.scopedHistory(accountId), stillAssigned);
    state.saveTask = task;
    try {
      const saved = await task;
      if (saved) state.saved = verified;
      return saved;
    } finally { if (state.saveTask === task) state.saveTask = undefined; }
  }
  private markIdentityConflict(accountId: string, state: RsiSession) {
    if (!state.identityConflict) this.trace(accountId, 'identity-conflict');
    state.identityConflict = true;
    state.saveIssue = 'identity-conflict';
    state.verified = undefined;
  }
  private async checkpointLogin(accountId: string, state: RsiSession, win: BrowserWindow, current: () => void, ready: boolean) {
    if (state.identityConflict || state.checkpointAttempted || !(state.remember || state.background)) return;
    const url = win.webContents.getURL(), revision = state.navigationRevision;
    const check = () => {
      current();
      if (state.closing || this.stopping || win.isDestroyed()) throw new UserError('Verbindung beendet.');
      if (state.navigationRevision !== revision || win.webContents.getURL() !== url || !isPledgesPage(url)) {
        throw new UserError('Seite während der Prüfung gewechselt oder Fenster geschlossen. Keine Übernahme.');
      }
    };
    check();
    const before = await this.cookies(state.session);
    this.traceAuth(accountId,state,before);
    const proof = loginSessionProof(before);
    if (!proof) return;
    const observed = await win.webContents.executeJavaScriptInIsolatedWorld(1, [{code: RSI_IDENTITY_PROBE}]);
    check();
    const handle = referenceSchema.safeParse(observed?.handle);
    let expected: RsiIdentity | null = null;
    if (!handle.success) {
      // A partially rendered page must not consume the fallback request.
      if (!ready) return;
      const missing = observed?.handle === null && !observed.identityConflict;
      this.trace(accountId, missing ? 'identity-dom-missing' : 'identity-dom-ambiguous');
      if (!missing) { this.markIdentityConflict(accountId, state); return; }
    } else {
      if (handle.data.startsWith('rsi-local:') || state.background && proof === state.restoredAuthProof) return;
      expected = { reference: handle.data, identityKind: 'rsi-handle' };
      this.trace(accountId, 'identity-dom-found');
      if (!this.canRemember(accountId, expected)) {
        state.identityLookup = 'profile-mismatch';
        state.checkpointAttempted = true;
        this.trace(accountId,'identity-profile-mismatch');
        return;
      }
    }
    const latest = await this.cookies(state.session);
    check();
    if (proof !== loginSessionProof(latest)) return;
    state.checkpointAttempted = true;
    const verified = await this.readVerifiedIdentity(accountId, state, win, expected, url, check);
    check();
    // A verified login survives an independent hangar read failure. While a
    // structured read is in progress, first check all pages for contradictions.
    if (verified) state.verified = verified;
  }
  private async persistCheckpoint(accountId: string, state: RsiSession, check: () => void) {
    if (!state.verified || state.identityConflict || state.saveIssue) return;
    const proof = loginSessionProof(state.verified.cookies);
    const latest = await this.cookies(state.session);
    check();
    if (!proof || proof !== loginSessionProof(latest)) {
      state.verified = undefined;
      state.saveIssue = 'auth-changed';
      return;
    }
    try {
      if (await this.saveVerified(accountId, state, check)) this.trace(accountId, 'save-checkpoint');
    } catch { check(); this.trace(accountId, 'save-failed'); }
  }
  private async readVerifiedCookies(accountId: string, state: RsiSession, win: BrowserWindow,
    identity: RsiIdentity, startUrl: string, check: () => void): Promise<StoredCookie[] | null> {
    return (await this.readVerifiedIdentity(accountId,state,win,identity,startUrl,check))?.cookies ?? null;
  }
  private async readVerifiedIdentity(accountId: string, state: RsiSession, win: BrowserWindow,
    expected: RsiIdentity | null, startUrl: string, check: () => void, retry = false): Promise<RsiSession['verified'] | null> {
    if (state.identityConflict) return null;
    const started=Date.now();
    this.trace(accountId,'identity-check-start');
    state.identityLookup = 'unavailable';
    for (let attempt = 0; attempt < (retry ? 1 : 2); attempt++) {
      try {
        check();
        const before = await this.cookies(state.session);
        check();
        const proof = loginSessionProof(before);
        if (!proof || expected && expected.identityKind !== 'rsi-handle') {this.trace(accountId,'identity-check-no-auth');return null;}
        const page = await win.webContents.executeJavaScriptInIsolatedWorld(1, [{ code: rsiFetchPageProbe(1, startUrl, true) }]);
        check();
        if (page?.identityConflict === true) { this.markIdentityConflict(accountId,state); return null; }
        const handle = referenceSchema.safeParse(page?.handle);
        if (page?.ok !== true) {
          const missing=page?.ok===false && page.handle===null && !Object.hasOwn(page,'failure');
          if (missing) state.identityLookup = 'missing';
          else if (!retry && attempt === 0 && !expected && page?.retryable === true) {
            state.identityLookup = 'retryable';
            state.identityRetryAt = performance.now() + Math.max(1000, page.retryAfterMs ?? 0);
          }
          this.trace(accountId,missing?'identity-response-missing':'identity-response-unreadable',{elapsedMs:Date.now()-started});
          return null;
        }
        if (!handle.success || handle.data.startsWith('rsi-local:')) {this.trace(accountId,'identity-response-missing');return null;}
        if (expected && handle.data !== expected.reference) {
          this.trace(accountId,'identity-response-mismatch');
          this.markIdentityConflict(accountId,state);
          return null;
        }
        const identity: RsiIdentity = {reference:handle.data,identityKind:'rsi-handle'};
        if (!this.canRemember(accountId, identity)) {
          state.identityLookup = 'profile-mismatch';
          this.trace(accountId,'identity-profile-mismatch');
          return null;
        }
        const after = await this.cookies(state.session);
        check();
        if (proof === loginSessionProof(after)) {
          state.identityLookup = undefined;
          this.trace(accountId,'identity-response-verified',{elapsedMs:Date.now()-started});
          return {identity,cookies:after};
        }
        this.trace(accountId,'identity-auth-changed');
      } catch { check();this.trace(accountId,'identity-check-failed',{elapsedMs:Date.now()-started});return null; }
    }
    return null;
  }
  status(accountId: string): LoginStatus { return this.statuses.get(accountId) ?? { state: 'closed', message: 'Noch keine RSI-Anmeldung geprüft.' }; }
  purchaseSessionFor(candidate: ImportCandidate) { return this.observedPurchaseSessions.get(candidate); }
  private async cancelRestore(accountId: string) {
    const restore = this.restores.get(accountId);
    if (!restore) return;
    restore.attempt.cancelled = true;
    const [closing] = await Promise.allSettled([this.closeSession(accountId, true), restore.attempt.done]);
    if (closing!.status === 'rejected') throw closing!.reason;
  }
  resume(accountId: string, parent: BrowserWindow): Promise<ImportCandidate | null> {
    const current = this.restores.get(accountId);
    if (current) return current.task;
    if (this.stopping || parent.isDestroyed()) return Promise.reject(new BackgroundRestoreError('cancelled'));
    // A background check never takes ownership of an existing user window.
    if (this.windows.has(accountId) || this.attempts.has(accountId)) return Promise.reject(new BackgroundRestoreError('unavailable'));
    let finish = () => {};
    const done = new Promise<void>(resolve => { finish = resolve; });
    const attempt: RestoreAttempt = { cancelled: false, timedOut: false, done, finish };
    this.attempts.set(accountId, attempt);
    // Defer work until both registries exist, including cancellation before vault.load finishes.
    this.trace(accountId, 'restore-start');
    const task = Promise.resolve().then(() => this.restoreSaved(accountId, parent, attempt)).then(candidate => {
      if (candidate) this.trace(accountId, 'restore-connected');
      return candidate;
    }, error => {
      if (attempt.timedOut) this.trace(accountId, 'restore-timeout');
      else if (error instanceof BackgroundRestoreError) this.trace(accountId, `restore-${error.code}`);
      else this.trace(accountId, 'restore-unavailable');
      throw error;
    });
    this.restores.set(accountId, { attempt, task });
    return task;
  }
  private async restoreSaved(accountId: string, parent: BrowserWindow, attempt: RestoreAttempt): Promise<ImportCandidate | null> {
    let deadline = Infinity;
    const active = () => {
      if (attempt.cancelled || this.stopping || parent.isDestroyed()) throw new BackgroundRestoreError('cancelled');
      if (attempt.timedOut || Date.now() >= deadline) {
        attempt.timedOut = true;
        throw new BackgroundRestoreError('unavailable');
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let candidate: ImportCandidate | null = null;
    let failure: BackgroundRestoreError | null = null;
    try {
      active();
      const restored = await this.vault.load(accountId, false, this.scopedHistory(accountId));
      active();
      if (hasAuthenticationCookie(restored)) {
        deadline = Date.now() + 60000;
        timer = setTimeout(() => {
          attempt.timedOut = true;
          void this.closeSession(accountId, true).catch(() => {});
        }, 60000);
        await this.openWindow(accountId, parent, true, false, attempt, restored);
        active();
        const win = this.windows.get(accountId), state = this.sessions.get(accountId);
        if (!win || !state) throw new BackgroundRestoreError('unavailable');
        while (true) {
          active();
          if (state.restoreFailure) throw new BackgroundRestoreError(state.restoreFailure, state.restoreRetryable);
          if (state.closing || win.isDestroyed()) throw new BackgroundRestoreError('cancelled');
          const status = this.status(accountId);
          if (['restricted', 'error'].includes(status.state)) throw new BackgroundRestoreError('unavailable', state.restoreRetryable);
          const url = win.webContents.getURL();
          if (this.documentReady(state, win) && url && url !== 'about:blank') {
            if (!isPledgesPage(url)) throw new BackgroundRestoreError(isRsiLoginPage(url) ? 'auth-required' : 'unavailable');
            const observation: unknown = await this.observeHangar(accountId,state, win, active);
            active();
            if (observation === 'consent') throw new BackgroundRestoreError('consent-required');
            if (observation === 'login') throw new BackgroundRestoreError('auth-required');
            if (observation === 'upgrade-fields') throw new BackgroundRestoreError('unavailable');
            if (observation === 'ready') {
              // Only the initial hidden session check has a deadline. A valid large hangar may take longer.
              clearTimeout(timer); timer=undefined; deadline=Infinity;
              candidate = await this.probe(accountId);
              active();
              if (state.restoreFailure) throw new BackgroundRestoreError(state.restoreFailure);
              // A completed background read may also save its final verified cookies.
              state.remember = true;
              break;
            }
            if (!state.pendingLogin && !win.webContents.isLoadingMainFrame()) await this.checkpointLogin(accountId, state, win, active, false);
          }
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      }
    } catch (error) {
      failure = error instanceof BackgroundRestoreError ? error : new BackgroundRestoreError('unavailable');
    } finally {
      deadline = Infinity;
      clearTimeout(timer);
      try { await this.closeSession(accountId, !candidate || !!failure || attempt.cancelled || attempt.timedOut || this.stopping); }
      catch { failure = new BackgroundRestoreError('unavailable'); }
      if (this.attempts.get(accountId) === attempt) this.attempts.delete(accountId);
      if (this.restores.get(accountId)?.attempt === attempt) this.restores.delete(accountId);
      attempt.finish();
    }
    active();
    if (failure) {
      this.statuses.set(accountId, { state: failure.code === 'auth-required' || failure.code === 'consent-required' ? 'login-required' : 'error', message: failure.message });
      throw failure;
    }
    if (!candidate) return null;
    this.statuses.set(accountId, { state: 'page-ready', message: 'Gespeicherte RSI-Anmeldung geprüft. Live-Vorschau noch nicht übernommen.' });
    return candidate;
  }
  async open(accountId: string, parent: BrowserWindow, remember: boolean, automatic = false, attempt?: ConnectionAttempt) {
    await this.cancelRestore(accountId);
    return this.openWindow(accountId, parent, remember, automatic, attempt);
  }
  private async openWindow(accountId: string, parent: BrowserWindow, remember: boolean, automatic = false, attempt?: ConnectionAttempt, restoredBackground?: StoredCookie[], hideHangar = false) {
    const background = restoredBackground !== undefined;
    const ensureActive = () => { if (attempt?.cancelled || attempt?.timedOut || this.stopping || parent.isDestroyed()) throw new UserError('Verbindung beendet.'); };
    ensureActive();
    const old = this.windows.get(accountId);
    if (old && !old.isDestroyed()) {
      if (background) throw new BackgroundRestoreError('unavailable');
      const existing = this.sessions.get(accountId);
      if (!existing?.closing && existing?.remember === remember) {
        existing.hideHangar = hideHangar;
        if (automatic) {
          existing.automatic = true; existing.returnPending = null; existing.hangarTransitioned = false;
          if (isRsiLoginPage(old.webContents.getURL())) this.frozen.delete(accountId);
          this.statuses.set(accountId, { state: 'login-required', message: 'Offenes RSI-Fenster wird geprüft.' });
        }
        if (hideHangar && isPledgesPage(old.webContents.getURL())) old.hide();
        else { if (old.isMinimized()) old.restore(); old.show(); old.focus(); }
        return this.status(accountId);
      }
      // Replacing a session for the user's changed persistence choice must not cancel the new attempt.
      await this.closeSession(accountId);
    }
    ensureActive();
    if (!background) this.trace(accountId, remember ? 'remember-on' : 'remember-off');
    const restored = restoredBackground ?? (remember ? await this.vault.load(accountId, true, this.scopedHistory(accountId)) : []);
    ensureActive();
    const isolated = session.fromPartition('rsi-' + randomUUID(), { cache: false });
    try {
      for (const cookie of restored) {
        ensureActive();
        await isolated.cookies.set({ url: 'https://' + cookie.domain.replace(/^\./, '') + cookie.path,
          name: cookie.name, value: cookie.value, path: cookie.path, secure: true, httpOnly: cookie.httpOnly,
          sameSite: cookie.sameSite, ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
          ...(cookie.expirationDate === undefined ? {} : { expirationDate: cookie.expirationDate }) });
      }
      ensureActive();
    } catch (error) {
      if (!attempt?.cancelled && !attempt?.timedOut && !this.stopping && !parent.isDestroyed()) this.trace(accountId, 'restore-injection-failed');
      await isolated.clearStorageData(); await isolated.clearCache(); throw error;
    }
    const state: RsiSession = { session: isolated, remember: background ? false : remember, closing: false, closeTask: null, failure: null,
      automatic, returnPending: null, hangarTransitioned: false, background, hideHangar,
      loginDocument: false, navigationRevision: 0, restoreFailure: null,
      restoredAuthProof: restoredBackground ? loginSessionProof(restoredBackground) : undefined };
    this.sessions.set(accountId, state);
    isolated.setPermissionCheckHandler(() => false);
    isolated.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    isolated.setDevicePermissionHandler(() => false);
    isolated.on('will-download', event => event.preventDefault());
    isolated.webRequest.onBeforeRequest((details, callback) => {
      const frame = details.frame;
      const loginPage = state.loginDocument && !!frame?.top && isRsiLoginPage(frame.top.url);
      const officialAuth = details.initiatorOrigin === RSI_ORIGIN && frame?.parent === null;
      const captchaOrigin = details.initiatorOrigin === 'https://www.recaptcha.net' && !!frame && rsiCaptchaFrame(frame.url);
      // Chromium reports the new subframe as the requester, but RSI as the initiator of its first navigation.
      const openingCaptchaFrame = details.initiatorOrigin === RSI_ORIGIN && details.resourceType === 'subFrame' && rsiCaptchaFrame(details.url);
      const phase = state.closing ? 'closed' : loginPage && (officialAuth || openingCaptchaFrame) ? 'login' : loginPage && captchaOrigin ? 'captcha' : 'read';
      const insecure = insecureRsiTransport(details.url), operation = evaluateRsiSessionRequest(details, phase);
      const listingRead = !state.closing && isBuybackListRead(details, state.buybackListUrl);
      const cancel = insecure || operation.blocked && !listingRead;
      callback({ cancel });
      if (cancel && !state.closing) this.record({ event: 'request-blocked', target: connectionTarget(details.url), resource: connectionResource(details.resourceType),
        reason: insecure ? 'insecure-transport' : operation.blocked && operation.detail === 'non-read-method' && !loginPage ? 'read-only' : 'protected-operation',
        ...(!insecure && operation.blocked ? { blockDetail: operation.detail } : {}) });
    });
    isolated.webRequest.onCompleted(details => {
      if (!state.closing && details.statusCode >= 400) this.record({ event: 'http-error', target: connectionTarget(details.url),
        resource: connectionResource(details.resourceType), httpStatus: details.statusCode });
    });
    isolated.webRequest.onErrorOccurred(details => {
      const networkError = networkErrorName(details.error);
      if (!state.closing && networkError !== 'ERR_ABORTED') this.record({ event: 'request-failed', target: connectionTarget(details.url),
        resource: connectionResource(details.resourceType), networkError });
    });
    const initialHangar = background || automatic && hasAuthenticationCookie(restored);
    const win = new BrowserWindow({ parent, width: 1100, height: 850, autoHideMenuBar: true, show: false, backgroundColor: '#111820',
      title: 'RSI-Anmeldung – getrennte Sitzung', icon: this.icon,
      webPreferences: { session: isolated, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        allowRunningInsecureContent: false, webviewTag: false, spellcheck: false, disableDialogs: background } });
    this.windows.set(accountId, win);
    let firstPaint = false;
    const showRsiPage = (url: string) => {
      if (background || state.closing || win.isDestroyed() || this.windows.get(accountId) !== win ||
          win.isVisible() || win.isMinimized() || !allowedRsiNavigation(url) ||
          (state.hideHangar && !isRsiLoginPage(url))) return;
      win.show(); // Electron's show() focuses the newly visible window.
    };
    win.once('ready-to-show', () => {
      firstPaint = true;
      showRsiPage(win.webContents.getURL());
    });
    win.on('page-title-updated', event => { event.preventDefault(); win.setTitle('RSI – https://robertsspaceindustries.com · ' + (remember ? 'Windows-geschützte Speicherung' : 'flüchtige Sitzung')); });
    this.statuses.set(accountId, { state: 'login-required', message: 'Bitte ausschließlich im offiziellen RSI-Fenster anmelden. Noch kein Bestand importiert.' });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('did-navigate', (_event, url) => {
      state.loginDocument = !background && isRsiLoginPage(url);
      state.returnPending = null;
      if (state.loginDocument) state.hangarTransitioned = false;
    });
    win.webContents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) { state.navigationRevision++; state.documentReadyRevision = undefined; }
      if (details.isMainFrame && !details.isSameDocument && isPledgesPage(details.url)) {
        state.hangarStarted=Date.now();this.trace(accountId,'hangar-load-start');
      }
      if (details.isMainFrame && allowedRsiNavigation(details.url)) state.returnPending = null;
    });
    win.webContents.on('dom-ready', () => {
      if (isPledgesPage(win.webContents.getURL())) {
        state.documentReadyRevision = state.navigationRevision;
        this.trace(accountId,'hangar-dom-ready',{elapsedMs:Date.now()-(state.hangarStarted??Date.now())});
      }
    });
    win.webContents.on('did-navigate-in-page', (_event, _url, main) => {
      if (main) state.returnPending = null;
    });
    const guard = (event: Electron.Event, url: string, _inPlace?: boolean, main = true) => {
      if (!main && state.loginDocument && rsiCaptchaFrame(url)) return;
      if (background && main && !isPledgesPage(url)) {
        event.preventDefault();
        state.restoreFailure = isRsiLoginPage(url) ? 'auth-required' : 'unavailable';
        return;
      }
      if (main && state.hideHangar && isPledgesPage(url)) win.hide();
      if (!allowedRsiNavigation(url)) {
        event.preventDefault();
        if (main && state.automatic && this.connecting.has(accountId) && !state.closing && !state.hangarTransitioned && rsiReturnCandidate(url)) {
          this.queueHangarReturn(state); return;
        }
        const message = this.record({ event: 'navigation-blocked', target: connectionTarget(url), resource: main ? 'mainFrame' : 'subFrame', reason: 'navigation-policy' });
        if (main) this.statuses.set(accountId, { state: 'restricted', message });
      }
    };
    win.webContents.on('will-navigate', guard);
    win.webContents.on('will-redirect', guard);
    win.webContents.on('will-attach-webview', event => event.preventDefault());
    // Lock only after a successful structured probe. A hangar URL may still show consent or login.
    win.webContents.on('before-input-event', (event, input) => {
      const scroll = !input.control && !input.alt && !input.meta && !input.shift &&
        ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(input.key);
      if (this.frozen.has(accountId) && !scroll) event.preventDefault();
    });
    win.webContents.on('before-mouse-event', (event, mouse) => {
      if (this.frozen.has(accountId) && mouse.type !== 'mouseWheel') event.preventDefault();
    });
    win.webContents.on('did-finish-load', () => {
      this.frozen.delete(accountId);
      const url = win.webContents.getURL();
      if (isPledgesPage(url)) {
        this.trace(accountId,'hangar-load-complete',{elapsedMs:Date.now()-(state.hangarStarted??Date.now())});
        if (state.hideHangar) win.hide();
        this.statuses.set(accountId, { state: 'login-required', message: 'Hangaradresse geladen. Cookie-Hinweis und Anmeldung abschließen, danach die Hangarseite prüfen.' });
      }
      // ready-to-show describes the initial document, not a later transition
      // from a hidden Hangar to the sign-in page in the same window.
      if (firstPaint || (initialHangar && isRsiLoginPage(url))) showRsiPage(url);
    });
    win.webContents.on('did-fail-load', (_e, code, _description, url, main) => {
      if (state.closing || code === -3) return;
      const message = this.record({ event: 'load-failed', target: connectionTarget(url), resource: main ? 'mainFrame' : 'subFrame', code, networkError: networkErrorName(code) });
      if (main) {
        state.restoreRetryable = new Set([-7, -21, -100, -101, -102, -104, -105, -106, -109, -118, -130, -137]).has(code);
        this.statuses.set(accountId, { state: 'error', message });
        showRsiPage(url);
      }
    });
    win.on('close', event => {
      if (state.closing) return;
      event.preventDefault(); void this.close(accountId).catch(() => {});
    });
    win.on('closed', () => {
      this.windows.delete(accountId); this.frozen.delete(accountId);
    });
    // Enter on the URL shared by password and MFA to avoid a route reload between them.
    void win.loadURL(initialHangar ? RSI_HANGAR_URL : RSI_LOGIN_URL).catch(() => {});
    return this.status(accountId);
  }
  async connect(accountId: string, parent: BrowserWindow, remember: boolean, options: {
    hideHangar?: boolean; signal?: AbortSignal; rankObservation?: RankObservation;
  } = {}): Promise<ImportCandidate> {
    let attempt: ConnectionAttempt | undefined;
    let aborted = options.signal?.aborted ?? false;
    let abortCleanup: Promise<SessionSaveResult | undefined> | undefined;
    let readinessTimer: ReturnType<typeof setTimeout> | undefined;
    let readinessFailure: UserError | undefined;
    let rejectReadiness = (_error: UserError) => {};
    const readinessDeadline = new Promise<never>((_resolve, reject) => { rejectReadiness = reject; });
    void readinessDeadline.catch(() => {});
    const waitForReadiness = <T>(work: Promise<T>): Promise<T> => Promise.race([work, readinessDeadline]);
    const pauseReadiness = () => { clearTimeout(readinessTimer); readinessTimer = undefined; };
    const awaitHangar = () => {
      if (readinessTimer || readinessFailure) return;
      readinessTimer = setTimeout(() => {
        readinessFailure = new UserError('Der Hangar wurde nach 60 Sekunden nicht lesbar. Dein bisheriger Bestand und eine bereits gespeicherte Anmeldung bleiben erhalten. Bitte später erneut versuchen.');
        this.record({ event:'connection-timeout', target:'hangar', resource:'mainFrame' });
        this.trace(accountId,'hangar-recognition-timeout');
        rejectReadiness(readinessFailure);
        void this.closeSession(accountId).catch(() => {});
      }, 60000);
    };
    const abort = () => {
      aborted = true;
      if (attempt) attempt.cancelled = true;
      const restore = this.restores.get(accountId);
      if (restore) restore.attempt.cancelled = true;
      if (attempt || restore) {
        abortCleanup = this.closeSession(accountId, true);
        void abortCleanup.catch(() => {}); // The finally block awaits and reports cleanup failures.
      }
    };
    const active = () => {
      if (aborted || options.signal?.aborted || attempt?.cancelled || this.stopping || parent.isDestroyed()) throw new UserError('Verbindung beendet.');
    };
    // Own the signal before cancellation of an earlier restore can yield.
    options.signal?.addEventListener('abort', abort, { once: true });
    let win: BrowserWindow | undefined;
    try {
      active();
      await this.cancelRestore(accountId);
      active();
      if (this.connecting.has(accountId)) throw new UserError('Verbindung läuft bereits.');
      this.connecting.add(accountId);
      let finish = () => {};
      const done = new Promise<void>(resolve => { finish = resolve; });
      attempt = { cancelled: false, done, finish }; this.attempts.set(accountId, attempt);
      await this.openWindow(accountId, parent, remember, true, attempt, undefined, options.hideHangar);
      active();
      win = this.windows.get(accountId);
      if (!win) throw new UserError('RSI-Fenster konnte nicht geöffnet werden.');
      const state = this.sessions.get(accountId);
      if (!state) throw new UserError('Verbindung beendet.');
      const activeWindow = win;
      const current = () => {
        if (readinessFailure) throw readinessFailure;
        active();
        if (state.closing || activeWindow.isDestroyed() || this.windows.get(accountId) !== activeWindow) throw new UserError('Verbindung beendet.');
      };
      let lastHangarAuth: StoredCookie[] = [];
      const openHangar = async (url: string, pending: RsiSession['returnPending']) => {
        const cookies = await this.cookies(state.session);
        current();
        const contents = activeWindow.webContents;
        if (state.returnPending !== pending || contents.getURL() !== url || contents.isLoadingMainFrame() ||
            ['restricted', 'error'].includes(this.status(accountId).state) || !hasAuthenticationCookie(cookies)) return;
        const auth = cookies.filter(c => isAuthenticationCookieName(c.name));
        // If RSI sent the user back to sign-in, a stale cookie must not cause the same redirect again.
        if (!auth.some(cookie => !lastHangarAuth.some(previous => previous.name === cookie.name &&
            previous.domain === cookie.domain && previous.path === cookie.path && previous.value === cookie.value))) return;
        lastHangarAuth = auth;
        state.returnPending = null; state.hangarTransitioned = true;
        awaitHangar();
        this.record({ event: 'hangar-transition', target: 'hangar', resource: 'mainFrame' });
        if (state.hideHangar) activeWindow.hide();
        let signInStarted = false;
        const observeSignIn = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
          if (details.isMainFrame && isRsiLoginPage(details.url)) signInStarted = true;
        };
        contents.on('did-start-navigation', observeSignIn);
        let documentLoaded = () => {};
        const document = new Promise<void>(resolve => {
          documentLoaded = () => {
            const url = contents.getURL();
            if (isPledgesPage(url) || isRsiLoginPage(url)) resolve();
          };
          contents.on('dom-ready', documentLoaded);
        });
        try { await waitForReadiness(Promise.race([activeWindow.loadURL(RSI_HANGAR_URL), document])); }
        catch (error) {
          current();
          // An official sign-in navigation can supersede our load. Other errors still surface.
          if (!signInStarted || (error as NodeJS.ErrnoException)?.code !== 'ERR_ABORTED') throw error;
        } finally { contents.removeListener('did-start-navigation', observeSignIn); contents.removeListener('dom-ready', documentLoaded); }
      };
      let loginPageOpened = false;
      let previousObservation: unknown;
      // Human-controlled login/consent remains open; automated hangar recognition is bounded.
      while (true) {
        current();
        const status = this.status(accountId);
        if (['restricted', 'error'].includes(status.state)) throw new UserError(status.message);
        const url = win.webContents.getURL();
        if (isRsiLoginPage(url)) pauseReadiness();
        else if (isPledgesPage(url) || state.hangarTransitioned) awaitHangar();
        const pending = state.returnPending;
        if (this.documentReady(state, win) && url && url !== 'about:blank') {
          if (pending) {
            await openHangar(url, pending);
          } else if (!allowedRsiNavigation(url)) {
            if (!state.hangarTransitioned && rsiReturnCandidate(url)) this.queueHangarReturn(state);
            else throw new UserError(this.record({ event: 'navigation-blocked', target: connectionTarget(url), resource: 'mainFrame', reason: 'navigation-policy' }));
          } else if (isPledgesPage(url)) {
            const observation: unknown = await waitForReadiness(this.observeHangar(accountId,state, win, current));
            current();
            if (observation === 'consent' || observation === 'login') pauseReadiness();
            if (!state.pendingLogin && observation !== 'ready' && observation !== 'consent' && !win.webContents.isLoadingMainFrame()) {
              await waitForReadiness(this.checkpointLogin(accountId, state, win, current, false));
            }
            const fixed = HANGAR_OBSERVATIONS.find(x => x === observation);
            if (fixed && fixed !== previousObservation) {
              this.record({ event: 'hangar-observation', target: 'hangar', resource: 'mainFrame', observation: fixed });
              previousObservation = fixed;
            }
            if (observation === 'upgrade-fields') throw new UserError('CCU-Daten im Hangar sind nicht eindeutig lesbar. Kein Bestand übernommen.');
            if (observation === 'consent' && state.hideHangar && !win.isVisible() && !win.isMinimized()) win.show();
            if (observation === 'ready') {
              pauseReadiness();
              if (state.hideHangar && win.isVisible()) win.hide();
              const candidate = await this.probe(accountId, options.rankObservation);
              current();
              if (remember) {
                const cookies = await this.cookies(win.webContents.session);
                current();
                if (!hasAuthenticationCookie(cookies)) candidate.warnings.unshift('Keine neue Anmeldung gespeichert: RSI hat keine erkannten Anmeldecookies bereitgestellt.');
              }
              current();
              return candidate;
            }
            if (observation === 'login') {
              if (loginPageOpened || state.hangarTransitioned) {
                this.record({ event: 'hangar-not-ready', target: 'hangar', resource: 'mainFrame' });
                throw new UserError('RSI gibt den Hangar noch nicht frei. Bitte später erneut versuchen.');
              }
              loginPageOpened = true;
              await win.loadURL(RSI_LOGIN_URL);
            }
          } else if (!isRsiLoginPage(url) && !state.hangarTransitioned) {
            // An allowed public/account route can be reached before RSI finishes authentication.
            await openHangar(url, null);
          }
        }
        // Passive DOM observation, never an authentication submission or repeated HTTP request.
        await waitForReadiness(new Promise(resolve => setTimeout(resolve, 750)));
      }
    } catch (error) {
      if (aborted || options.signal?.aborted || attempt?.cancelled) throw new UserError('Verbindung beendet.');
      if (!(error instanceof UserError)) {
        const status = this.status(accountId);
        if (['restricted', 'error'].includes(status.state)) throw new UserError(status.message);
        throw new UserError(this.record({ event: 'observation-failed', target: 'local', resource: 'mainFrame' }));
      }
      throw error;
    } finally {
      pauseReadiness();
      // A completed/failed observer does not own the user's RSI window.
      options.signal?.removeEventListener('abort', abort);
      try { if (abortCleanup) await abortCleanup; }
      finally {
        if (attempt) {
          this.connecting.delete(accountId);
          if (this.attempts.get(accountId) === attempt) this.attempts.delete(accountId);
          attempt.finish();
        }
      }
    }
  }
  async probe(accountId: string, rankObservation?: RankObservation): Promise<ImportCandidate> {
    const win = this.windows.get(accountId);
    if (!win || win.isDestroyed()) throw new UserError('Kein RSI-Fenster geöffnet. Erst manuell anmelden; bei Schutzabfragen Dateiimport verwenden.');
    if (!isPledgesPage(win.webContents.getURL())) {
      if (!allowedRsiNavigation(win.webContents.getURL())) throw new UserError('Keine zugelassene RSI-Anmeldeseite geöffnet.');
      this.frozen.delete(accountId);
      if (this.sessions.get(accountId)?.hideHangar) win.hide();
      await win.loadURL(RSI_HANGAR_URL);
    }
    if (!isPledgesPage(win.webContents.getURL())) throw new UserError('RSI hat noch keine Hangarseite geöffnet. Anmeldung zuerst abschließen.');
    const active = this.sessions.get(accountId);
    if (!active || active.closing) throw new UserError('Verbindung beendet.');
    const rejectConflict = (): never => {
      this.markIdentityConflict(accountId,active);
      throw new UserError('RSI zeigt unterschiedliche Kontonamen. Die bisherige Sitzung und der Bestand bleiben erhalten.');
    };
    if (active.identityConflict) rejectConflict();
    active.saveIssue = undefined;
    const startUrl = win.webContents.getURL();
    const navigationRevision = active.navigationRevision;
    const checkWindow = () => {
      if (win.isDestroyed() || this.sessions.get(accountId) !== active || active.closing || this.stopping ||
          this.attempts.get(accountId)?.cancelled || active.navigationRevision !== navigationRevision ||
          win.webContents.getURL() !== startUrl || !isPledgesPage(startUrl)) {
        throw new UserError('Seite während der Prüfung gewechselt oder Fenster geschlossen. Keine Übernahme.');
      }
    };
    const snapshot = await this.cookies(active.session).catch(() => []);
    this.traceAuth(accountId,active,snapshot);
    checkWindow();
    const auth = (items: StoredCookie[]) => items.filter(c => isAuthenticationCookieName(c.name))
      .map(c => [c.name, c.domain, c.hostOnly, c.path, c.value]).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    await this.checkpointLogin(accountId, active, win, checkWindow, true);
    if (active.identityConflict) rejectConflict();
    const raw = await win.webContents.executeJavaScript(RSI_PAGE_PROBE);
    checkWindow();
    if (!raw || raw.ok !== true) {
      if (raw?.reason !== 'cookie-consent') await this.persistCheckpoint(accountId, active, checkWindow);
      this.frozen.delete(accountId);
      this.statuses.set(accountId, { state: 'login-required', message: 'Anmeldung oder Cookie-Auswahl noch nicht abgeschlossen; kein Bestand importiert.' });
      if (raw?.reason === 'cookie-consent') throw new UserError('Bitte zuerst den Cookie-Hinweis im RSI-Fenster beantworten, zum Beispiel „Use necessary cookies only“. Danach Hangarseite erneut prüfen.');
      throw new UserError('Die Hangarliste ist noch nicht eindeutig lesbar. Kein Bestand übernommen.');
    }
    this.record({ event: 'hangar-observation', target: 'hangar', resource: 'xhr', observation: 'reading-pages' });
    const readStarted=Date.now();this.trace(accountId,'hangar-read-start');
    const {candidate,pagesRead}=await readHangarPages({accountId,initial:raw,restartAtFirst:!!new URL(startUrl).search,
      assertActive:checkWindow,loadPage:page=>win.webContents.executeJavaScriptInIsolatedWorld(1, [{ code: rsiFetchPageProbe(page,startUrl) }]),
      onProgress:progress=>this.statuses.set(accountId,{state:'page-ready',progress:{...progress,phase:'reading'},message:progress.waiting
        ? 'RSI benötigt eine Pause. Hangarlesen wird begrenzt erneut versucht.'
        : 'Lese Hangar: '+progress.pledgesRead+' Einträge auf '+progress.pagesRead+' Seiten.'})})
      .catch(async error => {
        if (error instanceof HangarPageError && error.failure === 'account-changed') {
          this.markIdentityConflict(accountId,active);
        } else {
          checkWindow();
          await this.persistCheckpoint(accountId, active, checkWindow);
        }
        const detail = error instanceof HangarPageError
          ? { hangarPage: error.page, hangarFailure: error.failure, httpStatus: error.httpStatus }
          : {};
        this.record({ event: 'hangar-observation', target: 'hangar', resource: 'xhr', observation: 'page-read-failed', ...detail });
        this.trace(accountId,'hangar-read-failed',{elapsedMs:Date.now()-readStarted});
        this.statuses.set(accountId, { state: 'error', message: error instanceof UserError
          ? error.message : 'Hangar konnte nicht vollständig gelesen werden.' });
        throw error;
      });
    this.trace(accountId,'hangar-read-complete',{elapsedMs:Date.now()-readStarted});
    checkWindow();
    const pageProgress = this.status(accountId).progress;
    const finishing = pageProgress ? { ...pageProgress, phase: 'finishing' as const } : undefined;
    this.statuses.set(accountId, {state:'page-ready',message:'Hangar gelesen. Prüfe ergänzende Daten.',progress:finishing});
    // A late name is useful, but a conflict in any view is terminal. Do not
    // change the account using a different session or one of several names.
    const account = candidate.document.account;
    const verified = active.verified;
    if (verified && account.identityKind === 'rsi-handle' && verified.identity.reference !== account.reference) rejectConflict();
    if (hasAuthenticationCookie(snapshot)) {
      const waiting = account.identityKind === 'manual-reference' && !verified && (active.remember || active.background);
      const deadline = performance.now() + (waiting ? 3000 : 0);
      while (true) {
        const view = await win.webContents.executeJavaScriptInIsolatedWorld(1, [{code: RSI_IDENTITY_PROBE}]);
        checkWindow();
        const read = referenceSchema.safeParse(view?.handle);
        if (read.success && !read.data.startsWith('rsi-local:')) {
          if ((account.identityKind === 'rsi-handle' && account.reference !== read.data) ||
              (verified && verified.identity.reference !== read.data)) rejectConflict();
          if (account.identityKind === 'manual-reference') {
            const observed: RsiIdentity = { reference: read.data, identityKind: 'rsi-handle' };
            const latest = await this.cookies(active.session);
            checkWindow();
            if (!this.canRemember(accountId,observed)) active.identityLookup = 'profile-mismatch';
            else if (isDeepStrictEqual(auth(snapshot), auth(latest))) {
              candidate.document.account = observed;
            }
          }
          break;
        }
        if (view?.handle !== null || view.identityConflict) rejectConflict();
        const remaining = deadline - performance.now();
        if (remaining <= 0) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(150, remaining)));
        checkWindow();
      }
      if (candidate.document.account.identityKind === 'manual-reference' && (active.remember || active.background)) {
        const proof = loginSessionProof(snapshot);
        const stable = async () => {
          const latest = await this.cookies(active.session);
          checkWindow();
          return !!proof && proof === loginSessionProof(latest);
        };
        // One bounded retry only for a transient response. Never replay a
        // sign-in, retry a conflicting identity or bypass a server wait period.
        let confirmed = verified;
        if (!confirmed && active.identityLookup === 'retryable' &&
            performance.now() >= (active.identityRetryAt ?? Infinity) && await stable()) {
          this.trace(accountId,'identity-check-retry');
          confirmed = await this.readVerifiedIdentity(accountId,active,win,null,startUrl,checkWindow,true) ?? undefined;
          checkWindow();
          if (active.identityConflict) rejectConflict();
          const current = await win.webContents.executeJavaScriptInIsolatedWorld(1,[{code:RSI_IDENTITY_PROBE}]);
          checkWindow();
          if (current?.identityConflict || (confirmed && current?.handle !== null &&
              current?.handle !== confirmed.identity.reference)) rejectConflict();
        }
        if (confirmed && proof === loginSessionProof(confirmed.cookies) && await stable() &&
            this.canRemember(accountId, confirmed.identity)) {
          candidate.document.account = confirmed.identity;
          active.verified = confirmed;
        }
      }
    }
    if (candidate.document.account.identityKind === 'rsi-handle') {
      if (active.identityLookup === 'profile-mismatch' && this.canRemember(accountId, candidate.document.account)) {
        rejectConflict();
      }
      await this.persistCheckpoint(accountId,active,checkWindow);
      checkWindow();
    }
    // A missing optional balance does not invalidate inventory or imply zero credits.
    try {
      const csrf: unknown = await win.webContents.executeJavaScriptInIsolatedWorld(1, [{code: CREDIT_CSRF_PROBE}]);
      if (typeof csrf === 'string' && csrf) {
        const cookies = await active.session.cookies.get({url: CREDIT_URL});
        checkWindow();
        const credit = await readStoreCredit(cookies, csrf, this.creditTransport);
        if (credit) candidate.document.storeCredit = credit;
      }
    } catch { /* Keep successful hangar data; no token, URL or response is logged. */ }
    const observeSupplement = (observation: ConnectionEvent['observation']) =>
      this.record({ event: 'hangar-observation', target: 'hangar', resource: 'xhr', observation });
    try {
      const read = await readBuybacks(async page => {
        active.buybackListUrl = buybackPageUrl(page);
        try { return await win.webContents.executeJavaScriptInIsolatedWorld(1, [{ code: buybackFetchProbe(page) }]); }
        finally { active.buybackListUrl = undefined; }
      }, checkWindow, observeSupplement);
      if (read) {
        const withBuybacks = { ...candidate.document, buybacks: read.entries, buybackObservation: read.observation };
        if (Buffer.byteLength(JSON.stringify(withBuybacks)) + 512 < MAX_FILE_BYTES) {
          candidate.document = withBuybacks;
          observeSupplement('buyback-read');
        } else observeSupplement('buyback-size-limit');
      }
    } catch { observeSupplement('buyback-page-unreadable'); }
    checkWindow();
    const identity = candidate.document.account;
    const matchedProfile = identity.identityKind === 'rsi-handle' && this.canRemember(accountId, identity);
    const manualReference = identity.identityKind === 'manual-reference';
    if (hasAuthenticationCookie(snapshot) && (matchedProfile || manualReference)) {
      this.statuses.set(accountId, {state:'page-ready',message:'Bestand gelesen. Prüfe belegte Kaufpreise.',progress:finishing});
      if (manualReference) observeSupplement('purchase-orders-only');
      try {
        const prices = await this.purchaseReader(active.session, candidate.document.pledges,
          manualReference ? null : identity.reference, checkWindow, undefined, observeSupplement);
        const pounds=[...prices].filter(([,receipt])=>receipt.status==='documented'&&receipt.currency==='GBP'&&receipt.purchaseDate);
        if(pounds.length&&this.readPoundHistory){
          try{
            const history=await this.readPoundHistory();
            checkWindow();
            for(const [id,receipt] of pounds){
              if(receipt.status!=='documented'||!receipt.purchaseDate)continue;
              const poundRate=poundRateFor(history,receipt.purchaseDate);
              if(poundRate)prices.set(id,{...receipt,poundRate});
            }
          }catch{ /* Keep the original GBP price if a public rate is unavailable. */ }
        }
        const latest = await this.cookies(active.session);
        checkWindow();
        if (!isDeepStrictEqual(auth(snapshot), auth(latest))) observeSupplement('purchase-auth-changed');
        else if (prices.size) {
          const document = { ...candidate.document, pledges: candidate.document.pledges.map(p => {
            const rsiPurchase = prices.get(p.pledgeId);
            return rsiPurchase ? { ...p, rsiPurchase } : p;
          }) };
          if (Buffer.byteLength(JSON.stringify(document)) + 512 < MAX_FILE_BYTES) {
            candidate.document = document;
            observeSupplement([...prices.values()].some(price => price.status === 'documented') ? 'purchase-matched' : 'purchase-no-match');
          }
        } else observeSupplement('purchase-no-match');
      } catch { /* Purchase data is optional and is never included in connection diagnostics. */ }
    }
    checkWindow();
    if (active.remember || active.background) {
      if (!hasAuthenticationCookie(snapshot)) active.saveIssue = 'missing-auth';
      else if (manualReference) {
        active.saveIssue = active.identityLookup === 'profile-mismatch' ? 'profile-mismatch'
          : active.identityLookup === 'unavailable' || active.identityLookup === 'retryable' ? 'identity-unavailable' : 'missing-handle';
      }
      else if (!matchedProfile) active.saveIssue = 'profile-mismatch';
      else {
        const latest = await this.cookies(active.session);
        checkWindow();
        if (isDeepStrictEqual(auth(snapshot), auth(latest))) active.verified = {identity, cookies: latest};
        else {
          const renewed = await this.readVerifiedCookies(accountId, active, win, identity, startUrl, checkWindow);
          checkWindow();
          if (renewed) {
            active.saveIssue = undefined;
            active.verified = { identity, cookies: renewed };
            this.trace(accountId, 'save-auth-renewed');
          } else active.saveIssue = active.identityConflict ? 'identity-conflict' : 'auth-changed';
        }
      }
    }
    // A user-authorized hangar read can report rank from the same temporary session.
    // Do not persist its cookies, and do not read the billing page here.
    if (rankObservation && (!active.remember || !active.verified) && !active.background && !rankObservation.signal.aborted &&
        (matchedProfile || manualReference) && hasAuthenticationCookie(snapshot)) {
      try {
        const latest = await this.cookies(active.session);
        checkWindow();
        if (isDeepStrictEqual(auth(snapshot), auth(latest))) {
          const rank = await readConcierge('rank', latest, rankObservation.signal);
          checkWindow();
          const current = await this.cookies(active.session);
          checkWindow();
          if (!rankObservation.signal.aborted && isDeepStrictEqual(auth(latest), auth(current)) &&
              (rank.status === 'loaded' || rank.status === 'no-rank')) rankObservation.accept(rank);
        }
      } catch { /* An optional rank never invalidates an otherwise successful hangar read. */ }
    }
    checkWindow();
    if (manualReference && hasAuthenticationCookie(snapshot)) {
      const latest = await this.cookies(active.session).catch(() => []);
      checkWindow();
      const proof = purchaseSessionProof(snapshot);
      if (proof && proof === purchaseSessionProof(latest)) this.observedPurchaseSessions.set(candidate, proof);
    }
    this.frozen.add(accountId);
    this.statuses.set(accountId, { state: 'page-ready', message: 'Hangar gelesen. Vorschau vor der lokalen Übernahme prüfen.' });
    this.record({ event: 'hangar-observation', target: 'hangar', resource: 'mainFrame', observation: 'preview-ready' });
    candidate.adapter = 'rsi-dom-probe/1';
    candidate.warnings = [`${pagesRead} Hangarseite(n) gelesen. Ergänzender Import; fehlende alte Gegenstände bleiben erhalten.`,
      ...(candidate.document.account.identityKind === 'manual-reference' ? ['RSI-Handle fehlt auf der Seite. Zuordnung zu diesem lokalen Profil bei jeder Übernahme ausdrücklich bestätigen; die Kontoidentität ist nicht automatisch nachgewiesen.'] : []),
      'Mehrseitenabschluss ist kein unabhängiger Vollständigkeitsnachweis. CCU-Anwendbarkeit bleibt ungeprüft. Kaufpreise hängen vom verfügbaren Beleg ab.', ...candidate.warnings.slice(2)];
    return candidate;
  }
  async close(accountId: string, discard = false) {
    const attempt = this.attempts.get(accountId); if (attempt) attempt.cancelled = true;
    const closing = this.closeSession(accountId, discard || !!attempt);
    if (!attempt) return closing;
    // Also finish a still-running restore before an application exit can terminate it.
    const [result] = await Promise.allSettled([closing, attempt.done]);
    if (result!.status === 'rejected') throw result!.reason;
    return result!.value;
  }
  private async closeSession(accountId: string, discard = false) {
    const state = this.sessions.get(accountId); if (!state) return;
    if (discard) state.remember = false;
    // Window close, app quit and reopen must all await the same complete save/cleanup.
    if (state.closeTask) return state.closeTask;
    state.closing = true;
    state.closeTask = this.finishClose(accountId, state);
    return state.closeTask;
  }
  private async finishClose(accountId: string, state: RsiSession): Promise<SessionSaveResult> {
    await state.saveTask?.catch(() => {});
    this.windows.get(accountId)?.webContents.stop();
    let result: SessionSaveResult = state.remember ? state.saveIssue ?? 'missing-auth' : 'not-requested';
    let saveFailed = false;
    if (state.remember && state.verified && !state.saveIssue) {
      try {
        result = !this.canRemember(accountId, state.verified.identity) ? 'profile-mismatch'
          : await this.saveVerified(accountId, state) ? 'saved' : 'missing-auth';
        state.failure = null;
      }
      catch { saveFailed = true; result = 'failed'; state.failure = 'Sitzung konnte beim Schließen nicht sicher gespeichert werden. Keine Klartext-Ersatzspeicherung.'; }
    }
    if (state.remember || !state.background) this.trace(accountId, saveFailed ? 'save-failed' : `save-${result}`);
    const failure = state.failure;
    this.windows.get(accountId)?.destroy();
    await state.session.clearStorageData(); await state.session.clearCache();
    this.sessions.delete(accountId);
    this.statuses.set(accountId, { state: failure ? 'error' : 'closed', message: failure ?? (state.remember ? result === 'saved' ? 'Anmeldecookies Windows-verschlüsselt gespeichert; Gültigkeit bestimmt RSI.' : 'Keine neue Anmeldung gespeichert.' : 'Fenster geschlossen; flüchtige Sitzung verworfen.') });
    return result;
  }
  async remove(accountId: string) {
    await this.close(accountId, true); await this.vault.remove(accountId);
    this.trace(accountId, 'session-removed');
    this.statuses.set(accountId, { state: 'closed', message: 'Gespeicherte Sitzung gelöscht. Neue RSI-Anmeldung erforderlich.' });
  }
  async shutdown() {
    this.stopping = true;
    const attempts = [...this.attempts.values()];
    for (const attempt of attempts) attempt.cancelled = true;
    const results = await Promise.allSettled([
      ...[...this.sessions.keys()].map(id => this.close(id)), ...attempts.map(attempt => attempt.done),
    ]);
    return results.every(r => r.status === 'fulfilled' && r.value !== 'failed');
  }
}
