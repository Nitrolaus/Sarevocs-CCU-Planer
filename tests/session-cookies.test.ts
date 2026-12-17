import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activePurchaseSessionProof, captureRsiCookie, hasAuthenticationCookie, loginSessionProof,
  officialCookie, purchaseSessionProof } from '../src/security/rsi-cookies';
import { insecureRsiTransport } from '../src/main/policy';
const base = { name: 'Rsi-Token', value: 'SYNTHETIC_ONLY', domain: '.robertsspaceindustries.com', path: '/account',
  secure: false, httpOnly: true, hostOnly: false, session: false, sameSite: 'strict' as const, expirationDate: Date.now() / 1000 + 3600 };
test('HTTPS-Cookie ohne Secure wird vollstaendig fuer HTTPS-Wiederherstellung uebernommen', () => {
  const saved = captureRsiCookie(base);
  assert.deepEqual(saved, { ...base, secure: true }); assert.equal(base.secure, false);
  assert.equal(officialCookie(saved!), true); assert.equal(hasAuthenticationCookie([saved!]), true);
});
test('Fremddomain, Ablauf und ungueltige Cookieattribute bleiben gesperrt', () => {
  for (const input of [{ ...base, domain: 'robertsspaceindustries.com.evil.test' }, { ...base, expirationDate: 1 },
    { ...base, path: '/\r\n' }, { ...base, expirationDate: Infinity }, { ...base, domain: undefined }]) assert.equal(captureRsiCookie(input), null);
});
test('Zustimmung und Geraetemerker zaehlen nicht als Anmeldung', () => {
  const saved = { ...base, secure: true };
  for (const c of [{ ...saved, name: 'CookieConsent' }, { ...saved, name: '_rsi_device' }, { ...saved, value: '' }, { ...saved, expirationDate: 1 }]) assert.equal(hasAuthenticationCookie([c]), false);
  assert.equal(hasAuthenticationCookie([{ ...saved, name: 'Rsi-Refresh-Token' }]), true);
});
test('Anmeldevergleich bindet auch leere Zusatztoken und deren Geltungsbereich', () => {
  const token = captureRsiCookie(base)!;
  const empty = { ...token, name: 'Rsi-Refresh-Token', value: '' };
  const proof = loginSessionProof([token, empty]);
  assert.ok(proof);
  assert.equal(loginSessionProof([empty, token, { ...token, name: 'CookieConsent' }]), proof);
  assert.notEqual(loginSessionProof([token]), proof);
  assert.notEqual(loginSessionProof([{ ...token, value: 'CHANGED' }, empty]), proof);
  for (const change of [{ value: 'FILLED' }, { name: 'Rsi-Access-Token' }, { path: '/' },
    { domain: 'robertsspaceindustries.com' }, { hostOnly: true }]) {
    const changed = loginSessionProof([token, { ...empty, ...change }]);
    assert.ok(changed);
    assert.notEqual(changed, proof);
  }
});
test('Anmeldung und Kauf brauchen ein befuelltes Token und verwerfen ungueltige Auth-Cookies', () => {
  const token = captureRsiCookie(base)!;
  const empty = { ...token, name: 'Rsi-Access-Token', value: '' };
  for (const proof of [loginSessionProof, purchaseSessionProof]) {
    assert.equal(proof([]), undefined);
    assert.equal(proof([empty, { ...token, name: '_rsi_device' }]), undefined);
    for (const invalid of [{ domain: 'example.test' }, { path: 'bad' }, { expirationDate: 1 }, { expirationDate: Infinity }]) {
      assert.equal(proof([token, { ...empty, ...invalid }]), undefined);
      assert.equal(proof([token, { ...empty, value: 'FILLED', ...invalid }]), undefined);
    }
  }
});
test('Kaufpruefung verlangt auch in der aktiven Sitzung vollstaendig befuellte Auth-Cookies', async () => {
  const token = captureRsiCookie(base)!;
  const refresh = { ...token, name: 'Rsi-Refresh-Token', value: '' };
  const session = { cookies: { get: async () => [token, refresh] } } as unknown as Electron.Session;
  assert.equal(purchaseSessionProof([token, refresh]), undefined);
  assert.equal(await activePurchaseSessionProof(session), undefined);
  refresh.value = 'FILLED';
  const proof = purchaseSessionProof([refresh, token]);
  assert.ok(proof);
  assert.equal(await activePurchaseSessionProof(session), proof);
});
test('Unverschluesselte HTTP- und WebSocket-Anfragen sind gesperrt', () => {
  for (const url of ['http://robertsspaceindustries.com/', 'ws://robertsspaceindustries.com/', 'invalid']) assert.equal(insecureRsiTransport(url), true);
  for (const url of ['https://robertsspaceindustries.com/', 'wss://robertsspaceindustries.com/']) assert.equal(insecureRsiTransport(url), false);
});
