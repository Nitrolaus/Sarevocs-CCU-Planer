import type {ChainPlan,ChainPool,ChainStep} from './chain';
import {analyseReservations,availableForTarget,blockingPlanResources,type ReservablePlan,type ReservationTarget,type ResourceClaim} from './reservations';
import {searchChains,type SearchInput,type SearchResult} from './search';
import type {CatalogueShip,TargetOffer} from '../market/model';
import type {PricingSnapshot} from '../pricing/model';
import {purchasePriceReader,type PurchasePriceReader} from './shopping-list';
import {additionalCost} from './costs';
import {withStartBase} from './bases';

export type AdvisorTarget={slot:number;target:CatalogueShip;existing:ReservablePlan|null;manual:boolean;baseKey?:string|null};
export type AdvisorInput={inventoryComplete?:boolean;pool:ChainPool;targets:AdvisorTarget[];offers:readonly TargetOffer[];current:boolean;display:PricingSnapshot};
export type AdvisorRow={slot:number;target:CatalogueShip;before:ReservablePlan|null;plan:ChainPlan|null;status:'preserved'|'alternative'|'no-path'|'limit'|'upstream'|'base-required'|'base-conflict';conflicts:ResourceClaim[];search:SearchResult|null};
export type PortfolioAdvice={rows:AdvisorRow[];complete:boolean;reason:'none'|'input'|'limit'|'no-path'};
type Limits={maxOperations?:number;maxMs?:number;totalMs?:number};
const claim=(row:AdvisorRow):ReservationTarget=>({slot:row.slot,targetId:row.target.id,name:row.target.name,plan:row.plan});
/** Rebuild an existing route from current exact physical resources. Invalid/locked/stale anchors are never reserved as a valid plan. */
export function canonicalPlan(value:ReservablePlan|null,target:CatalogueShip,pool:ChainPool):ChainPlan|null{
 if(!value?.base||value.steps.length>100)return null;
 const base=pool.bases.find(b=>b.key===value.base!.key);if(!base)return null;
 let cursor=base.model;const seen=new Set([cursor.key]),used=new Set<string>(),steps:ChainStep[]=[];
 for(const step of value.steps){
  if(step.from.key!==cursor.key||seen.has(step.to.key)||step.purchaseQuote)return null;
  if(step.kind==='owned'){
   const ccu=pool.ccus.find(c=>c.key===step.ccu?.key);if(!ccu||used.has(ccu.key)||ccu.from.key!==cursor.key||ccu.to.key!==step.to.key)return null;
   steps.push({key:ccu.key,kind:'owned',from:ccu.from,to:ccu.to,ccu});used.add(ccu.key);cursor=ccu.to;
  }else if(step.kind==='purchase'&&step.validity!=='invalid'&&cursor.nominalUsd!==null&&step.to.nominalUsd!==null&&step.to.nominalUsd>cursor.nominalUsd){
   const to=step.to;steps.push({...step,from:cursor,to,validity:'unverified'});cursor=to;
  }else return null;
  seen.add(cursor.key);
 }
 if(cursor.key!=='matrix:'+target.id)return null;
 return {base,target,steps,ownedCount:used.size,gapCount:steps.length-used.size,additionalMinor:steps.length===used.size?0:null,applicabilityConfirmed:base.identityConfirmed&&steps.every(s=>s.kind==='owned'&&s.ccu?.applicabilityConfirmed)};
}
function validTargets(targets:AdvisorTarget[]){return targets.length>0&&targets.length<=3&&new Set(targets.map(t=>t.slot)).size===targets.length&&new Set(targets.map(t=>t.target.id)).size===targets.length&&targets.every(t=>Number.isInteger(t.slot)&&t.slot>=0&&t.slot<3&&Number.isInteger(t.target.id)&&t.target.id>0);}
/** Lexicographic priority: target slot 1 owns resources before 2, then 3. Not a fleet-total minimum. */
export function advisePortfolio(input:AdvisorInput,limits:Limits={}):PortfolioAdvice{
 if(!validTargets(input.targets))return {rows:[],complete:false,reason:'input'};
 const rows:AdvisorRow[]=[],start=Date.now();let upstream=false;
 for(const entry of [...input.targets].sort((a,b)=>a.slot-b.slot)){
  const blocked=analyseReservations(rows.map(claim)).resources,scoped=withStartBase(input.pool,entry.baseKey),free=availableForTarget(scoped,blocked),existing=canonicalPlan(entry.existing,entry.target,scoped),conflicts=blockingPlanResources(entry.existing,blocked);
  const row:AdvisorRow={slot:entry.slot,target:entry.target,before:entry.existing,plan:null,status:'no-path',conflicts,search:null};rows.push(row);
  if(upstream){row.status='upstream';continue;}
  if(!scoped.bases.length){row.status='base-required';upstream=true;continue;}
  if(!free.bases.length){row.status='base-conflict';row.conflicts=blocked.filter(c=>c.kind==='base'&&c.key===entry.baseKey);upstream=true;continue;}
  // A valid manual design is a user constraint; only conflicting/invalid lower designs are replaced in the preview.
  if(entry.manual&&existing&&!conflicts.length){row.plan=existing;row.status='preserved';continue;}
  const remaining=(limits.totalMs??7000)-(Date.now()-start);
  if(remaining<=0){row.status='limit';upstream=true;continue;}
  const result=searchChains({...input,pool:free,target:entry.target},{observedPrices:true,maxVariants:1,maxOperations:limits.maxOperations,maxMs:Math.min(remaining,limits.maxMs??2500)});row.search=result;
  if(result.bestProven&&result.plans[0]){row.plan=result.plans[0].plan;row.status='alternative';}
  else {row.status=result.reason==='none'?'no-path':'limit';upstream=true;}
 }
 const complete=rows.every(r=>r.plan!==null)&&analyseReservations(rows.map(claim)).conflicts.length===0;
 return {rows,complete,reason:complete?'none':rows.some(r=>r.status==='limit')?'limit':'no-path'};
}

export { purchaseCandidates, type PurchaseCandidate } from './warbond-tier';
import { purchaseCandidates, type PurchaseCandidate } from './warbond-tier';
export type PurchasePath = {
  slot:number; target:CatalogueShip; plan:ChainPlan|null; withoutPlan:ChainPlan|null;
  withoutUsd:number|null; withUsd:number|null; benefitUsd:number|null;
  withoutMinor:number|null; withMinor:number|null; benefitMinor:number|null;
  proven:boolean; reason:'none'|'limit'|'no-path'|'priority'|'basis'; reservedFor:string[];
};
export type PurchaseRow = {
  candidate:PurchaseCandidate; entryMinor:number|null; paths:PurchasePath[]; best:PurchasePath|null;
  status:'useful'|'equal'|'covered'|'unhelpful'|'unproven';
};
export type PurchaseAdvice = {
  rows:PurchaseRow[]; complete:boolean; reason:'none'|'stale'|'identity'|'input'|'limit'|'no-candidates'|'inventory';
  tierUsd:number|null; discountUsd:number|null; offerKey:string; sourceAt:string|null; fallbackUsd:boolean;
};

function remainingUsd(plan:ChainPlan|null, read:PurchasePriceReader):number|null {
  if (!plan) return null;
  let total=0;
  for (const step of plan.steps) {
    if (step.kind==='owned') continue;
    const price=read(step);
    if (price.kind==='open') return null;
    total+=price.usdMinor;
  }
  return total;
}

/** Compare full routes in displayed cents. Keep net USD amounts separate for the original price evidence. */
export function advisePurchase(input:AdvisorInput,offer:TargetOffer,limits:Limits={}):PurchaseAdvice {
  const start=Date.now(), {pool,offers,display,current}=input;
  const candidates=purchaseCandidates(input,offer,start);
  const result:PurchaseAdvice={
    rows:[],complete:false,reason:candidates.reason,tierUsd:candidates.tier,
    discountUsd:offer.warbondMinor===null?null:offer.regularMinor-offer.warbondMinor,
    offerKey:offer.key,sourceAt:pool.values?.fetchedAt??null,fallbackUsd:false
  };
  if (candidates.reason!=='none') return result;
  if (input.inventoryComplete===false) return {...result,reason:'inventory'};
  if (!validTargets(input.targets)) return {...result,reason:'input'};
  if (!offers.some(o=>o.change!=='missing' && o.key===offer.key && o.toShipId===offer.toShipId && o.toSkuId===offer.toSkuId
    && o.targetName===offer.targetName && o.regularMinor===offer.regularMinor
    && o.warbond && o.warbondMinor===offer.warbondMinor)) return {...result,reason:'stale'};

  const targets=[...input.targets].sort((a,b)=>a.slot-b.slot);
  const prices=purchasePriceReader(offers,pool.values,current,start,display.shopPrices);
  const claims:ReservationTarget[]=[];
  let upstream=false, limited=false;
  function search(free:ChainPool,target:CatalogueShip,reader:PurchasePriceReader,requiredPurchase?:SearchInput['requiredPurchase']) {
    const remaining=(limits.totalMs??16000)-(Date.now()-start);
    if (remaining<=0) { limited=true; return null; }
    const found=searchChains({pool:free,target,offers,current,display,requiredPurchase},{
      observedPrices:reader,pricingAt:start,maxVariants:1,maxOperations:limits.maxOperations,
      maxMs:Math.min(remaining,limits.maxMs??1800)
    });
    result.fallbackUsd=found.fallbackUsd;
    if (!found.bestProven && found.reason!=='none') { limited=true; return null; }
    return found;
  }

  // Both searches must see the same ships, including candidate models absent from the hangar.
  const marketModels=[...(pool.marketModels??[]),...candidates.rows.map(c=>c.from),candidates.rows[0]!.to];
  // Reserve actual copies from the higher-priority plan once, before simulating any offer.
  const scopes=targets.map(entry=>{
    const blocked=analyseReservations(claims).resources;
    const free=availableForTarget(withStartBase({...pool,marketModels},entry.baseKey),blocked);
    const reason:PurchasePath['reason']|null=!free.bases.length?'basis':upstream?'priority':null;
    const currentBest=reason?null:search(free,entry.target,prices);
    const manual=entry.manual?canonicalPlan(entry.existing,entry.target,free):null;
    const plan=manual??currentBest?.plans[0]?.plan;
    if (!reason && plan) claims.push({slot:entry.slot,targetId:entry.target.id,name:entry.target.name,plan});
    else upstream=true;
    return {entry,free,reason,currentBest,reservedFor:[...new Set(blocked.map(c=>c.winner.name))]};
  });

  for (const candidate of candidates.rows) {
    const quote={key:offer.key+':'+candidate.ship.id,from:candidate.from,to:candidate.to,usdMinor:candidate.usdMinor};
    const without=purchasePriceReader(offers,pool.values,current,start,display.shopPrices,
      {offerKey:offer.key,fromKey:candidate.from.key});
    const paths:PurchasePath[]=scopes.map(({entry,free,reason,currentBest,reservedFor})=>{
      const {slot,target}=entry;
      // Reusing the best plan is safe unless removing the offer changes that plan or exposes a shop quote.
      const buysPair=currentBest?.plans[0]?.plan.steps.some(s=>s.kind==='purchase'
        && s.from.key===candidate.from.key && s.to.key===candidate.to.key);
      const hasQuote=display.shopPrices?.some(p=>p.fromId===candidate.ship.id && p.toId===offer.toShipId);
      const baseline=!reason && (buysPair||hasQuote)?search(free,target,without):currentBest;
      const required=reason?null:search(free,target,prices,quote);
      const regular=baseline?.plans[0], selected=required?.plans[0];
      const plan=selected?.plan??null, withoutPlan=regular?.plan??null;
      const withoutUsd=remainingUsd(withoutPlan,without), withUsd=remainingUsd(plan,prices);
      const withoutMinor=regular?.score[0]??null, withMinor=selected?.score[0]??null;
      const proven=!!baseline?.bestProven && !!required?.bestProven
        && baseline.comparisonCurrency===required.comparisonCurrency && baseline.comparisonTaxMode===required.comparisonTaxMode;
      return {slot,target,plan,withoutPlan,withoutUsd,withUsd,withoutMinor,withMinor,reservedFor,proven,
        benefitUsd:proven&&withoutUsd!==null&&withUsd!==null?withoutUsd-withUsd:null,
        benefitMinor:proven&&withoutMinor!==null&&withMinor!==null?withoutMinor-withMinor:null,
        reason:reason??(!baseline||!required?'limit':proven?'none':'no-path')};
    });
    // A lower slot may not claim the purchase while a higher slot's comparison is unresolved.
    const firstUnknown=paths.findIndex(p=>p.reason==='limit'||p.reason==='priority'||p.reason==='basis'||p.withMinor!==null&&!p.proven);
    const eligible=firstUnknown<0?paths:paths.slice(0,firstUnknown);
    const viable=eligible.filter(p=>p.proven && p.benefitMinor!==null);
    const best=viable.find(p=>p.benefitMinor!>0)??(firstUnknown<0?
      viable.sort((a,b)=>b.benefitMinor!-a.benefitMinor!)[0]??null:null);
    const entry=additionalCost({key:quote.key,kind:'purchase',from:quote.from,to:quote.to,purchaseQuote:quote},display,current,prices);
    const entryMinor=result.fallbackUsd?entry.usdMinor:entry.minor;
    result.rows.push({candidate,entryMinor,paths,best,status:best&&best.benefitMinor!>0?'useful':
      firstUnknown>=0?'unproven':best?.benefitMinor===0?'equal':paths.some(p=>p.withoutMinor===0)?'covered':'unhelpful'});
  }
  result.complete=!limited&&!upstream;
  result.reason=limited?'limit':'none';
  const rank=(row:PurchaseRow)=>row.status==='useful'?row.best!.slot:4;
  result.rows.sort((a,b)=>rank(a)-rank(b)||(b.best?.benefitMinor??-Infinity)-(a.best?.benefitMinor??-Infinity)
    ||a.candidate.ship.name.localeCompare(b.candidate.ship.name));
  return result;
}
