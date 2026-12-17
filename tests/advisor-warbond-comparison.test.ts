import assert from 'node:assert/strict';
import test from 'node:test';
import type { CatalogueShip, TargetOffer } from '../src/market/model';
import { advisePurchase, type AdvisorInput } from '../src/planner/advisor';
import { searchChains } from '../src/planner/search';
import { SHOP_PRICE_MAX_AGE } from '../src/market/shop-prices';
import type { ChainBase, ChainModel, ChainPlan, OwnedCcu } from '../src/planner/chain';

// Synthetic MSRP ladder in USD cents. The highest eligible starts for E and F are C and D.
const A = 1, C = 3, D = 4, E = 5, F = 6;
const name = (id: number) => 'TEST ' + String.fromCharCode(64 + id);
const model = (id: number): ChainModel => ({
  key: 'matrix:' + id, name: name(id), nominalUsd: id * 5000, catalogueConfirmed: true
});
const ship = (id: number): CatalogueShip => ({
  id, name: name(id), chassisId: null, manufacturer: 'TEST', manufacturerCode: 'T',
  status: 'unknown', focus: '', length: null
});
const base = (key: string): ChainBase => ({
  key, pledgeId: key, childId: key, model: model(A), pledgeName: 'Synthetic',
  insurance: { kind: 'lti', evidence: 'Synthetic' }, protected: true, released: false,
  multiShip: false, identityConfirmed: false
});
const owned = (key: string, from: number, to: number): OwnedCcu => ({
  key, pledgeId: key, instanceId: key, from: model(from), to: model(to),
  warbond: true, protected: true, applicabilityConfirmed: false
});

function fixture() {
  const at = new Date().toISOString();
  const offer = (id: number, warbondMinor: number): TargetOffer => ({
    key: 'offer:' + id, name: 'Upgrade to ' + name(id), targetName: name(id), toShipId: id, toSkuId: id,
    regularMinor: id * 5000, warbondMinor, warbond: true, currency: 'USD', taxBasis: 'net',
    verification: 'target-observation', firstSeenAt: at, lastSeenAt: at, change: 'current',
    previousRegularMinor: null, previousWarbondMinor: null
  });
  const toE = offer(E, 15500), toF = offer(F, 22500);
  const input: AdvisorInput = {
    pool: {
      bases: [base('b1')], ccus: [owned('AC', A, C), owned('AD', A, D), owned('EF', E, F)],
      ignored: 0, limited: false,
      values: {
        schemaVersion: 1, source: 'rsi-from-ships', fetchedAt: at, currency: 'USD', taxBasis: 'net',
        items: [A, C, D, E, F].map(id => ({ id, name: name(id), minor: id * 5000 }))
      }
    },
    targets: [{ slot: 0, target: ship(F), existing: null, manual: false, baseKey: 'b1' }],
    offers: [toE, toF], current: true,
    display: {
      settings: { schemaVersion: 1, language: 'de', currency: 'USD', taxMode: 'net', vatBasisPoints: 0 },
      configured: true, settingsError: false, rate: null, pending: false, rateError: false
    }
  };
  return { input, toE, toF };
}

function compare(input: AdvisorInput, offer: TargetOffer) {
  const advice = advisePurchase(input, offer);
  assert.equal(advice.complete, true);
  assert.equal(advice.rows.length, 1);
  const row = advice.rows[0]!;
  assert.ok(row.best?.proven && row.best.plan && row.best.withoutPlan);
  return { row, best: row.best, withPlan: row.best.plan, withoutPlan: row.best.withoutPlan };
}

const route = (plan: ChainPlan) => plan.steps.map(step =>
  step.kind === 'owned' ? step.ccu?.key : step.from.name + '→' + step.to.name);

test('a $25 D→F Warbond loses to $5 C→E followed by an owned E→F', () => {
  const { input, toF } = fixture();
  const { row, best, withPlan, withoutPlan } = compare(input, toF);
  assert.equal(row.candidate.ship.id, D);
  assert.equal(row.status, 'unhelpful');
  assert.deepEqual([best.withoutUsd, best.withUsd, best.benefitUsd], [500, 2500, -2000]);
  assert.deepEqual(route(withoutPlan), ['AC', 'TEST C→TEST E', 'EF']);
  assert.deepEqual(route(withPlan), ['AD', 'TEST D→TEST F']);
});

test('a $5 C→E Warbond saves $20 against the next best $25 Warbond route', () => {
  const { input, toE } = fixture();
  const { row, best, withPlan, withoutPlan } = compare(input, toE);
  assert.equal(row.candidate.ship.id, C);
  assert.equal(row.status, 'useful');
  assert.deepEqual([best.withoutUsd, best.withUsd, best.benefitUsd], [2500, 500, 2000]);
  assert.deepEqual(route(withoutPlan), ['AD', 'TEST D→TEST F']);
  assert.deepEqual(route(withPlan), ['AC', 'TEST C→TEST E', 'EF']);
});

test('both routes pay the same $5 Warbond for a second purchase E→F', () => {
  const { input, toE, toF } = fixture();
  input.pool.ccus = input.pool.ccus.filter(ccu => ccu.key !== 'EF');
  toF.warbondMinor = 25500;
  const { best, withPlan, withoutPlan } = compare(input, toE);
  assert.deepEqual([best.withoutUsd, best.withUsd, best.benefitUsd], [5500, 1000, 4500]);
  assert.deepEqual(route(withoutPlan), ['AD', 'TEST D→TEST E', 'TEST E→TEST F']);
  assert.deepEqual(route(withPlan), ['AC', 'TEST C→TEST E', 'TEST E→TEST F']);
});

test('the first target reserves one A→C for its cheaper Warbond route, leaving any second copy free', () => {
  const { input, toF } = fixture();
  input.pool.bases.push(base('b2'));
  input.targets = [
    { slot: 0, target: ship(E), existing: null, manual: false, baseKey: 'b1' },
    { slot: 1, target: ship(F), existing: null, manual: false, baseKey: 'b2' }
  ];
  const single = compare(input, toF);
  assert.equal(single.best.slot, 1);
  assert.equal(single.row.status, 'useful');
  assert.deepEqual([single.best.withoutUsd, single.best.withUsd, single.best.benefitUsd], [5000, 2500, 2500]);
  assert.deepEqual(route(single.withoutPlan), ['AD', 'TEST D→TEST E', 'EF']);

  input.pool.ccus.push(owned('AC2', A, C));
  const duplicate = compare(input, toF);
  assert.equal(duplicate.best.slot, 1);
  assert.equal(duplicate.row.status, 'unhelpful');
  assert.deepEqual([duplicate.best.withoutUsd, duplicate.best.withUsd, duplicate.best.benefitUsd], [500, 2500, -2000]);
  const reserved = duplicate.row.paths.find(path => path.slot === 0)?.withoutPlan?.steps[0]?.ccu?.key;
  const available = duplicate.withoutPlan.steps[0]?.ccu?.key;
  assert.deepEqual(new Set([reserved, available]), new Set(['AC', 'AC2']));
});

test('native amounts determine the winning route, without converting shop prices a second time', () => {
  const { input, toE, toF } = fixture();
  const at = Date.now(), fetchedAt = new Date(at).toISOString();
  const quote = (fromId: number, toId: number, minor: number) => ({
    fromId, toId, edition: 'warbond' as const, checkedAt: at,
    amount: { minor, currency: 'EUR' as const, taxMode: 'gross' as const, vatBasisPoints: 1900 }
  });
  input.display = { ...input.display,
    settings: { ...input.display.settings, currency: 'EUR', taxMode: 'gross', vatBasisPoints: 1900 },
    rate: { source: 'ECB', sourceDate: fetchedAt.slice(0, 10), usdPerEurMicros: 1100000, fetchedAt },
    shopPrices: [quote(C, E, 590), quote(D, F, 559)]
  };
  const original = structuredClone(input);
  const { row, best } = compare(input, toF);
  assert.deepEqual([row.status,row.entryMinor,best.withoutMinor,best.withMinor,best.benefitMinor],['useful',559,590,559,31]);
  assert.equal(best.benefitUsd, -2000);
  assert.equal(compare(input, toE).row.status, 'unhelpful');
  const workbench = searchChains({ ...input,target:ship(F) }, { observedPrices:true });
  assert.equal(workbench.plans[0]?.score[0],best.withMinor);
  assert.deepEqual(input, original);
  input.display.shopPrices = [quote(C, E, 559), quote(D, F, 559)];
  assert.equal(compare(input, toE).row.status, 'equal');
  input.display.shopPrices = [quote(C, E, 590), {...quote(D, F, 559), checkedAt: at-SHOP_PRICE_MAX_AGE}];
  assert.equal(compare(input, toF).row.status, 'unhelpful');
});

test('prices round per step and paid inventory is never taxed again', () => {
  const { input, toE, toF } = fixture();
  input.pool.ccus = input.pool.ccus.filter(c=>c.key!=='EF');
  toE.warbondMinor=15502;
  toF.warbondMinor=25502;
  input.display.settings={...input.display.settings,taxMode:'gross',vatBasisPoints:1900};
  const {best}=compare(input,toE);
  assert.equal(best.withUsd,1004);
  assert.equal(best.withMinor,1194); // 2 × round(5.02 × 1.19), not round(10.04 × 1.19)
  assert.equal(best.withoutMinor,5950+597);
  assert.equal(best.benefitMinor,5353);
});

test('a standard purchase of the same pair remains an alternative to the specific Warbond', () => {
  const {input, toE} = fixture();
  input.pool.ccus=input.pool.ccus.filter(c=>c.key!=='AD');
  input.targets[0]!.target=ship(E);
  const {best}=compare(input,toE);
  assert.deepEqual([best.withoutMinor,best.withMinor,best.benefitMinor],[10000,500,9500]);
  input.display.shopPrices=[{fromId:C,toId:E,edition:'standard',checkedAt:Date.now(),
    amount:{minor:7550,currency:'USD',taxMode:'net',vatBasisPoints:0}}];
  assert.equal(compare(input,toE).best.withoutMinor,7550);
});

test('no saving is inferred for an incomplete hangar, stale offer, or unlisted feeder', () => {
  const {input, toE, toF} = fixture();
  const uncertain=advisePurchase({...input,inventoryComplete:false},toE);
  assert.equal(uncertain.reason,'inventory');
  assert.deepEqual(uncertain.rows,[]);
  assert.equal(advisePurchase({...input,offers:[toF]},toE).reason,'stale');
  assert.equal(advisePurchase(input,{...toE,warbondMinor:15501}).reason,'stale');
  assert.equal(advisePurchase(input,{...toE,toSkuId:123}).reason,'stale');
  input.pool.ccus=input.pool.ccus.filter(c=>c.key!=='AC');
  const row=advisePurchase(input,toE).rows[0]!;
  assert.equal(row.paths[0]!.plan,null);
  assert.equal(row.paths[0]!.benefitMinor,null);
  assert.notEqual(row.status,'useful');
});

test('full enumeration of 256 stock and feeder combinations agrees with both Warbond comparisons', () => {
  const nodes=[A,C,D,E,F];
  const copies=[[A,C],[A,D],[C,D],[E,F],[C,E],[D,F]] as const;
  for (let mask=0;mask<256;mask++) {
    const {input,toE,toF}=fixture();
    const active=copies.filter((_,bit)=>mask & (1<<bit));
    input.pool.ccus=active.map(([from,to])=>owned(from+'-'+to,from,to));
    input.pool.marketModels=nodes.map(model);
    const feeders=[C,D].filter((_,bit)=>mask & (64<<bit));
    input.offers=[toE,toF,...feeders.map(id=>({...toE,key:'standard:'+id,toShipId:id,toSkuId:id,
      targetName:name(id),regularMinor:id*5000,warbond:false,warbondMinor:null}))];
    for (const offer of [toE,toF]) {
      // Independent exhaustive walk. No search, price readers, pruning or cached results.
      let withEntry=Infinity,withoutEntry=Infinity;
      function walk(from:number,cost:number,used:boolean) {
        if (from===F) {
          if (used) withEntry=Math.min(withEntry,cost);
          else withoutEntry=Math.min(withoutEntry,cost);
          return;
        }
        for (const to of nodes) {
          if (to<=from) continue;
          if (active.some(([a,b])=>a===from&&b===to)) walk(to,cost,used);
          if (to===E||to===F||feeders.includes(to)) walk(to,cost+(to-from)*5000,used);
          if (from===C&&to===E) walk(E,cost+500,used||offer===toE);
          if (from===D&&to===F) walk(F,cost+2500,used||offer===toF);
        }
      }
      walk(A,0,false);
      const path=advisePurchase(input,offer).rows[0]!.paths[0]!;
      const id='mask '+mask+' '+offer.key;
      assert.equal(path.withoutMinor,withoutEntry,id);
      assert.equal(path.withMinor,Number.isFinite(withEntry)?withEntry:null,id);
      assert.equal(path.benefitMinor,Number.isFinite(withEntry)?withoutEntry-withEntry:null,id);
    }
  }
});

test('equally cheap reachable starts for the same Warbond must both report zero benefit', () => {
  const {input,toF}=fixture();
  const twin=7;
  input.pool.values!.items.push({id:twin,name:name(twin),minor:20000});
  input.pool.ccus.push({...owned('AG',A,twin),to:{...model(twin),nominalUsd:20000}});
  const advice=advisePurchase({...input,offers:[toF]},toF);
  assert.equal(advice.complete,true);
  assert.equal(advice.rows.length,2);
  for (const row of advice.rows) {
    assert.equal(row.status,'equal');
    assert.equal(row.best?.benefitMinor,0);
    assert.equal(row.best?.withoutMinor,2500);
    assert.equal(row.best?.withMinor,2500);
    assert.notEqual(row.best?.withoutPlan?.steps.at(-1)?.from.key,row.candidate.from.key);
  }
});

test('two distinct active SKUs for one pair do not borrow a shared shop quote', () => {
  const {input,toF}=fixture();
  const other={...toF,key:'other-sku',toSkuId:123,warbondMinor:23000};
  input.offers=[toF,other];
  input.display.shopPrices=[{fromId:D,toId:F,edition:'warbond',checkedAt:Date.now(),
    amount:{minor:2500,currency:'USD',taxMode:'net',vatBasisPoints:0}}];
  assert.equal(compare(input,other).best.benefitMinor,-500);
  assert.equal(compare(input,toF).best.benefitMinor,500);
});

test('the first slot recalculates an old automatic route but preserves a valid manual reservation', () => {
  const {input,toF}=fixture();
  const stale=searchChains({...input,target:ship(E),offers:input.offers.map(o=>({...o,warbond:false,warbondMinor:null}))},
    {observedPrices:true}).plans[0]!.plan;
  assert.equal(stale.steps[0]!.ccu?.key,'AD');
  input.pool.bases.push(base('b2'));
  input.targets=[{slot:0,target:ship(E),baseKey:'b1',manual:false,existing:stale},
    {slot:1,target:ship(F),baseKey:'b2',manual:false,existing:null}];
  assert.equal(compare(input,toF).best.benefitMinor,2500);
  input.targets[0]!.manual=true;
  assert.equal(advisePurchase(input,toF).rows[0]!.paths[1]!.plan,null);
});
