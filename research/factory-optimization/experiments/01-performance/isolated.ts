import { usesPareto } from '../../../../packages/domain/searchDuration';
import type { Catalog, Plan, ProductionVariant, ProductionVariants, Result } from '../../../../packages/domain/types';
import { canRefine, hasSolution } from '../../../../packages/domain/types';
import { parsePlan } from '../../../../packages/domain/validation';
import { confirmFirstTier, emptyResult, solve } from '../../../../packages/solver/solve';
import { solvePareto } from '../../../../packages/solver/pareto';
import { findWorkingPlans } from '../../../../packages/solver/workingPlans';
import { memoizedHighs } from '../../../../packages/solver/memoizedHighs';
import { messageOf, msg, type Message } from '../../../../packages/domain/messages';

const SHARED_TIER_FRACTION = 0.9;

export type { ProductionVariant, ProductionVariants } from '../../../../packages/domain/types';
export type VariantProgress = (report: ProductionVariants, pending: ProductionVariant['id'][]) => void;
export interface VariantsMessage { report: ProductionVariants; pending: ProductionVariant['id'][]; done: boolean; requestId: string; error?: Message }

export function solveVariants(catalog: Catalog, input: Plan, rawHighs: Parameters<typeof solve>[2], deadline = performance.now() + 25000, onProgress?: VariantProgress, previous?: ProductionVariants): ProductionVariants {
  if (usesPareto(input)) return solvePareto(catalog, input, rawHighs, deadline, onProgress && (report => onProgress(report, [])), previous);
  const lab=globalThis.lab, mode=lab.mode
  const adaptive=mode.includes('time')
  const highs=memoizedHighs({solve:(...args)=>experiment(rawHighs,...args)})
  const maximum = structuredClone(input);
  const economy = structuredClone(input);
  const resources = structuredClone(input);
  const simple = structuredClone(input);
  const variants: ProductionVariant[] = [
    { id: 'maximum', label: msg(input.mode === 'maximize' && !input.batch ? 'variants.maximum' : 'variants.compact'), plan: maximum, result: emptyResult('timeout', msg('result.timeout')) },
    { id: 'economy', label: msg('variants.economy'), plan: economy, result: emptyResult('timeout', msg('result.timeout')) },
    { id: 'resources', label: msg('variants.resources'), plan: resources, result: emptyResult('timeout', msg('result.timeout')) },
    { id: 'simple', label: msg('variants.simple'), plan: simple, result: emptyResult('timeout', msg('result.timeout')) },
  ];
  try { parsePlan(input); }
  catch (error) {
    for (const variant of variants) variant.result = emptyResult('error', messageOf(error, msg('variants.invalidPlan')));
    return { variants, equivalent: false };
  }
  maximum.settings.objective = 'smooth-power';
  maximum.settings.outputSlack = 0;
  delete maximum.settings.smoothPowerExtraMachines;
  delete maximum.settings.resourcesFirst;
  delete maximum.settings.recipesFirst;
  economy.settings.objective = 'smooth-power';
  economy.settings.outputSlack = input.mode === 'maximize' && !input.batch ? input.settings.variantOptions?.outputLoss ?? 10 : 0;
  economy.settings.smoothPowerExtraMachines = input.settings.variantOptions?.extraMachines ?? 0;
  delete economy.settings.resourcesFirst;
  delete economy.settings.recipesFirst;
  resources.settings.objective = 'smooth-power';
  resources.settings.outputSlack = economy.settings.outputSlack;
  resources.settings.resourcesFirst = true;
  delete resources.settings.smoothPowerExtraMachines;
  delete resources.settings.recipesFirst;
  simple.settings.objective = 'smooth-power';
  simple.settings.outputSlack = economy.settings.outputSlack;
  simple.settings.recipesFirst = { extraPercent: input.settings.variantOptions?.simplerExtraPercent ?? 10 };
  delete simple.settings.smoothPowerExtraMachines;
  delete simple.settings.resourcesFirst;
  if (previous && (previous.variants.length !== variants.length || variants.some((v, i) => JSON.stringify(v.plan) !== JSON.stringify(previous!.variants[i].plan)))) previous = undefined;
  if (previous) for (const [i, v] of variants.entries()) v.result = previous.variants[i].result;
  const report: ProductionVariants = { variants, equivalent: false, pass: (previous?.pass ?? 0) + 1 };
  if (previous?.workingPlans) report.workingPlans = structuredClone(previous.workingPlans);
  const remaining = variants.filter(v => !previous || !hasSolution(v.result) || canRefine(v.result));
  const sharing = (input.mode === 'target' || !!input.batch) && !input.settings.beltRouting?.enabled
    ? remaining.filter(v => v.id !== 'resources') : [];
  const sharesFirstTier = sharing.length > 1;
  if (sharesFirstTier) remaining.splice(0, remaining.length, ...remaining.filter(v => v.id === 'resources'), ...sharing);
  const refresh = (pending: string[]) => {
    for (const [i, variant] of variants.entries()) {
      variant.sameAs = variants.slice(0, i).find(other => !other.sameAs
        && !other.result.searchProgress === !variant.result.searchProgress && equivalentResults(other.result, variant.result))?.id;
    }
    report.equivalent = !pending.length && variants.slice(1).every(v => v.sameAs === 'maximum')
      && variants.every(v => !v.result.searchProgress);
    onProgress?.(structuredClone(report), pending);
  };
  if (!report.workingPlans?.length) {
    const now = performance.now();
    findWorkingPlans(catalog, maximum, highs, now + Math.min(4500, (deadline - now) * .18), working => {
      (report.workingPlans ??= []).push(working);
      refresh(remaining.map(v => v.id));
    });
  }

  lab.phase='prep'
  prepare(catalog,maximum,report,rawHighs,deadline,working=>{
    (report.workingPlans??=[]).push(working)
    refresh(remaining.map(v=>v.id))
  })
  let queueStart = performance.now(), queued = 0;
  for (const [index, variant] of remaining.entries()) {
    lab.phase=variant.id
    if (sharesFirstTier && variant === sharing[0]) {
      lab.phase='shared'


      const now = performance.now();
      confirmFirstTier(catalog, variant.plan, highs, now + (deadline - now) * SHARED_TIER_FRACTION);
      lab.phase=variant.id
      queueStart = performance.now(); queued = 0;
    }

    const span = Math.max(0, deadline - queueStart);
    let until = index === remaining.length - 1 ? deadline : queueStart + span * ++queued / remaining.length;
    if(adaptive && variant.id==='resources' && lab.hard)until=queueStart+span*.09
    const result = solve(catalog, variant.plan, highs, until, { retainConfirmed: true });
    const last = variant.result.searchProgress, next = result.searchProgress;
    if (!hasSolution(variant.result) || hasSolution(result) && (!next || !last
      || next.completedTiers > last.completedTiers
      || next.completedTiers === last.completedTiers && (next.currentCost ?? Infinity) < (last.currentCost ?? Infinity))) variant.result = result;
    else if (next?.stopped && next.completedTiers === last?.completedTiers) variant.result = stopRefinement(variant.result, result.message, next.stopped);
    if (variant.id !== 'maximum') variant.result = enforceVariantOutputLoss(input, variants[0].result, variant.result);
    refresh(remaining.slice(index + 1).map(v => v.id));
  }
  if (!remaining.length) refresh([]);
  return report;
}

function stopRefinement(kept: Result, message: Message, stopped: 'numeric'): Result {
  return { ...kept, message, modelNotes: kept.modelNotes?.map(note => note.code === kept.message.code ? message : note),
    searchProgress: { ...kept.searchProgress!, stopped } };
}

export function enforceVariantOutputLoss(input: Plan, maximum: Result, economy: Result): Result {
  if (!input.settings.beltRouting?.enabled || input.mode !== 'maximize' || input.batch || !hasSolution(maximum) || !hasSolution(economy)) return economy;
  const weights = input.targets.map(target => target.weight / target.scale);
  const weightScale = Math.max(...weights), proportionScale = Math.max(...input.targets.map(target => target.rate));
  const scores = (result: Result) => {
    const rates = input.targets.map(target => result.products.find(product => product.itemId === target.itemId)?.rate ?? 0);
    if (input.policy === 'weighted') return [rates.reduce((sum, rate, i) => sum + rate * (weights[i] / weightScale), 0)];
    if (input.policy === 'proportional') return [Math.min(...rates.map((rate, i) => rate * (proportionScale / input.targets[i].rate)))];
    return rates;
  };
  const baseline = scores(maximum), actual = scores(economy), fraction = 1 - (input.settings.variantOptions?.outputLoss ?? 10) / 100;



  if (baseline.some((value, i) => !Number.isFinite(value + actual[i]) || actual[i] < value * fraction - (1e-8 + Math.abs(value) * 1e-8))) {
    return emptyResult('timeout', msg('variants.outputLossUnconfirmed'));
  }
  return economy;
}

function equivalentResults(a: Result, b: Result): boolean {
  if (!hasSolution(a) || !hasSolution(b)) return false;

  const actual = (result: Result) => ({
    products: result.products, steps: result.steps, resources: result.resources,
    surplus: result.surplus, exports: result.exports ?? [], somersloops: result.somersloops ?? 0,
    power: result.power, installedPower: result.installedPower, sinkPower: result.sinkPower,
  });
  return close(actual(a), actual(b));
}

function close(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 + Math.max(Math.abs(a), Math.abs(b)) * 1e-8;
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => close(value, b[i]));
  const left = Object.entries(a); const right = b as Record<string, unknown>;
  return left.length === Object.keys(right).length && left.every(([key, value]) => Object.hasOwn(right, key) && close(value, right[key]));
}


import {buildModel} from '../../../../packages/solver/build'
import {effectivePlan} from '../../../../packages/domain/availability'
import {validateResult} from '../../../../packages/solver/validate'
import {dot} from '../../../../packages/solver/model'
const lab=globalThis.lab, now=()=>performance.now()
function prepare(c,p,report,h,deadline,publish){
 const b=lab.b=buildModel(c,effectivePlan(c,parsePlan(p)))
 lab.lp=b.model.serialize(b.machineCount)
 lab.hard=b.recipeVariables.filter(r=>r.recipe.alternate).length>=30
 const work=report.workingPlans??[]
 const best=[...work].sort((a,b)=>lab.machines(a.result)-lab.machines(b.result))[0]
 if(!best)return
 if(validateResult(c,p,best.result).errors.length)throw Error('seed')
 lab.u=lab.machines(best.result)
 lab.notes.push({u:lab.u,hard:lab.hard})
 if(lab.mode.includes('union')&&work.length>=2){
 const ids=new Set(work.flatMap(w=>w.result.steps.map(r=>r.recipeId)))
 const restricted={...p,settings:{...p.settings,enabledRecipeIds:p.settings.enabledRecipeIds.filter(id=>ids.has(id))}}
 const result=solve(c,restricted,h,Math.min(deadline,now()+1800),{retainConfirmed:true})
 lab.notes.push({union:ids.size,status:result.status,m:hasSolution(result)?lab.machines(result):null})
 if(hasSolution(result)&&!validateResult(c,p,result).errors.length&&lab.machines(result)<lab.u){
 delete result.searchProgress
 result.status='approximate'
 lab.u=lab.machines(result)
 lab.cap=true
 publish({...best,id:'working-union',result})
 }
 }
 if(lab.mode.includes('greedy'))greedy(b,best.result,h,Math.min(deadline,now()+1600))
}
function cuts(b){
 const demand=new Map(b.targets.map(t=>[t.target.itemId,t.target.rate]))
 const sources=new Set(b.sourceVariables.map(s=>s.source.itemId))
 const by=new Map()
 for(const r of b.recipeVariables)for(const o of r.recipe.outputs){
 const list=by.get(o.itemId)??[]
 list.push([r,o.amount]);by.set(o.itemId,list)
 }
 for(let k=0;k<8;k++)for(const [id,q] of [...demand]){
 const list=by.get(id)
 if(!list||sources.has(id))continue
 for(const x of list[0][0].recipe.inputs){
 const amount=q*Math.min(...list.map(([r,a])=>(r.recipe.inputs.find(i=>i.itemId===x.itemId)?.amount??0)/a))
 if(amount>(demand.get(x.itemId)??0))demand.set(x.itemId,amount)
 }
 }
 let n=0
 for(const [id,q] of demand){
 const list=by.get(id)
 if(!list||sources.has(id))continue
 const min=Math.ceil(q/Math.max(...list.map(([r,a])=>r.capacity*a))-1e-8)
 if(min>0){b.model.constrain(new Map(list.map(([r])=>[r.countVariable,1])),'>=',min);n++}
 }
 lab.notes.push({cuts:n})
}
function experiment(h,lp,opt,s){
 if(lab.phase!=='shared'||lp!==lab.lp)return h.solve(lp,opt,s)
 const b=lab.b,limit=now()+opt.time_limit*1000
 lab.notes.push({shared:Math.round(opt.time_limit*1000)})
 if(lab.mode.includes('cuts'))cuts(b)
 if(lab.mode.includes('minus')&&lab.u){
 const stop=now()+Math.min(4500,opt.time_limit*350)
 for(let i=0;i<8&&stop>now()+100;i++){
 b.model.constrain(b.machineCount,'<=',lab.u-1)
 const probe=b.model.serialize(new Map())
 b.model.constraints.pop()
 const v=h.solve(probe,{...opt,time_limit:Math.max(.01,(stop-now())/1000)})
 const values=Object.fromEntries(Object.entries(v.Columns??{}).map(([k,x])=>[k,x.Primal]))
 const m=Math.round(dot(b.machineCount,values))
 lab.notes.push({probe:lab.u-1,status:v.Status,m})
 if(!b.model.accepts(values)||m>=lab.u)break
 lab.u=m;lab.cap=true
 }
 }
 if(lab.cap)b.model.constrain(b.machineCount,'<=',lab.u)
 const model=b.model.serialize(b.machineCount)
 return h.solve(model,{...opt,time_limit:Math.max(.01,(limit-now())/1000)},s)
}
function greedy(b,result,h,until){
 const active=result.steps.map(step=>{
 const r=b.recipeVariables.find(x=>x.recipe.id===step.recipeId)
 return {r,count:step.installedMachines,slack:step.installedMachines-step.cycles/r.capacity}
 }).sort((a,b)=>b.slack-a.slack)
 const counts=new Map(b.recipeVariables.map(r=>[r.countVariable,0]))
 if(b.sinkCount)counts.set(b.sinkCount,Math.round(result.sinkPower/30))
 for(const x of active)counts.set(x.r.countVariable,x.count)
 const n=b.model.constraints.length
 let tries=0,ok=0
 for(const {r,slack} of active){
 if(now()>=until-50||tries>=20||slack<.01)break
 tries++
 const id=r.countVariable
 counts.set(id,counts.get(id)-1)
 for(const [key,val] of counts)b.model.constrain(new Map([[key,1]]),'=',val)
 const lp=b.model.serialize(new Map(),false,true)
 const v=h.solve(lp,{time_limit:Math.max(.01,(until-now())/1000),output_flag:false,log_to_console:false,primal_feasibility_tolerance:1e-8,dual_feasibility_tolerance:1e-8})
 const values=Object.fromEntries(Object.entries(v.Columns??{}).map(([k,x])=>[k,x.Primal]))
 if(v.Status==='Optimal'&&b.model.accepts(values)){
 lab.u--;ok++;lab.cap=true
 }else counts.set(id,counts.get(id)+1)
 b.model.constraints.length=n
 }
 lab.notes.push({tries,ok,u:lab.u})
}
