import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readHangarPages } from '../src/importers/hangar-read';
import { RSI_PAGE_PROBE, rsiFetchPageProbe } from '../src/importers/rsi-page';
import { observedCcuInventoryKnown } from '../src/planner/inventory-coverage';
import { analyseReservations } from '../src/planner/reservations';
import { warbondStock } from '../src/planner/warbond-offers';

const hangar = 'https://robertsspaceindustries.com/en/account/pledges';
const query = (n: number) => '?page=' + n + '&pagesize=10';
const link = (n: number, role = '', href = query(n)) => ({
  textContent: String(n), getAttribute: () => href,
  matches: (selector: string) => selector.startsWith('.pager a') ||
    (role === 'active' ? selector.startsWith('.active') : !!role && selector.startsWith('a[rel~="' + role + '"')),
});
const first = [link(1, 'active'), link(2, 'next')];
const back = [link(1, 'prev'), link(2, 'active')];
function extract(n: number, count: number, links: ReturnType<typeof link>[], live = false) {
  const children = Array.from({ length: count }, (_, i) => ({
    tagName: 'LI', querySelectorAll: () => [],
    querySelector: (selector: string) => selector === '.js-pledge-id' ? { value: 'synthetic-' + n + '-' + i }
      : selector === '.js-pledge-name' ? { value: 'Synthetic item' } : null,
  }));
  const document = { querySelectorAll: (selector: string) => selector === '.list-items' ? [{ children, contains: () => false }]
    : selector.includes('.pager-wrapper a') ? links : [] };
  return runInNewContext(RSI_PAGE_PROBE, { URL, document, location: { href: hangar + (live ? '' : query(n)) } });
}
async function read(pages: unknown[], requests: number[], initial = pages[0]) {
  return readHangarPages({
    accountId: '11111111-1111-4111-8111-111111111111', initial, restartAtFirst: false,
    assertActive: () => {}, sleep: async () => {},
    loadPage: async n => { requests.push(n); return pages[n - 1]; },
  });
}

test('a rejected numbered link cannot turn the verified back link into a final page or prove missing stock', async () => {
  for (const suffix of ['', '&filter=all', '&page=3', '#fragment']) {
    const middle = extract(2, 10, [...back, link(3, '', query(3) + suffix)]);
    assert.equal(middle.ok, true);
    assert.equal(middle.activePage, 2);
    assert.equal(middle.navigation, suffix ? 'uncertain' : 'next');
    assert.equal(middle.totalPages, undefined);
    const requests: number[] = [];
    const { candidate } = await read([extract(1, 10, first), middle, extract(3, 1, [])], requests);
    assert.deepEqual(requests, [1, 2, 3]);
    assert.equal(candidate.document.pledges.length, 21);
    assert.equal(candidate.completeness, 'partial');
    assert.equal(candidate.document.scope.exportComplete, false);
    const complete = observedCcuInventoryKnown(candidate);
    assert.equal(complete, !suffix);
    if (suffix) assert.equal(candidate.hangarRead, undefined);
    const stock = warbondStock({ fromId: 1, toId: 2 }, { catalogue: [], pledges: candidate.document.pledges, ccus: [],
      inventoryKnown: true, complete, reservations: analyseReservations([]), reservationsReady: true, excluded: [] });
    assert.equal(stock.state, suffix ? 'unknown' : 'missing');
    const script = rsiFetchPageProbe(3, hangar + query(2) + suffix);
    assert.ok(script.includes('fetch(' + JSON.stringify(hangar + query(3)) + ','));
  }
});

test('a full verified end needs no extra page, an uncertain end cannot accept a repeated page', async () => {
  const requests: number[] = [];
  const page1 = extract(1, 10, first);
  const { candidate } = await read([page1, extract(2, 10, back)], requests);
  assert.deepEqual(requests, [1, 2]);
  assert.equal(candidate.document.pledges.length, 20);
  assert.equal(observedCcuInventoryKnown(candidate), true);
  const uncertain = extract(2, 10, [...back, link(3, 'next', query(3) + '&filter=all')]);
  for (const repeated of [uncertain, extract(2, 10, [])]) {
    const calls: number[] = [];
    await assert.rejects(read([page1, uncertain, repeated], calls),
      { page: 3, failure: repeated === uncertain ? 'pagination-conflict' : 'duplicate-page' });
    assert.deepEqual(calls, [1, 2, 3]);
  }
});

test('short ambiguous pages and contradictory last links do not grant coverage', async () => {
  const invalid = link(3, '', 'https://example.invalid/account/pledges' + query(3));
  const short = extract(1, 2, [link(1, 'active'), invalid], true);
  assert.equal(observedCcuInventoryKnown((await read([short], [])).candidate), false);
  const cases = [
    { links: [invalid], more: false },
    { links: [link(2, 'next')], more: false },
    { links: [link(1, 'last')], more: false },
    { links: [link(3, '', query(1))], more: false },
    { links: [link(2, 'last'), link(3, 'last')], more: true },
    { links: [link(2, 'last'), link(3)], more: true },
    { links: [invalid, link(3, 'next')], more: true },
  ];
  for (const { links, more } of cases) {
    const requests: number[] = [];
    const { candidate } = await read([extract(1, 10, first), extract(2, 2, [...back, ...links]), extract(3, 1, [])], requests);
    assert.equal(observedCcuInventoryKnown(candidate), false);
    assert.deepEqual(requests, more ? [1, 2, 3] : [1, 2]);
  }
});

test('a later page advertised earlier cannot disappear or be empty at a successful end', async () => {
  const page1 = extract(1, 10, [...first, link(3)]);
  const calls: number[] = [];
  const early = await read([page1, extract(2, 2, back)], calls);
  assert.deepEqual(calls, [1, 2]);
  assert.equal(observedCcuInventoryKnown(early.candidate), false);
  const empty = { ok: true, handle: null, pledges: [] };
  await assert.rejects(read([page1, extract(2, 10, []), empty], []), { page: 3, failure: 'pagination-conflict' });
  const live = extract(1, 10, [...first, link(3, '', query(3) + '&filter=all')], true);
  const refreshed = await read([extract(1, 10, first), extract(2, 2, back)], [], live);
  assert.equal(observedCcuInventoryKnown(refreshed.candidate), false);
});
