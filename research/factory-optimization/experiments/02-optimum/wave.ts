import c from '../../../../packages/game-data/catalog.json'
import {largeOrder} from '../../../../tests/largeOrderFixture'
import {createDefaultPlan} from '../../../../packages/domain/defaults'
import {createHighs} from '../../../../packages/solver/highs'
import {solveVariants as original} from '../../../../packages/solver/variants'
import {validateResult} from '../../../../packages/solver/validate'
import {writeFileSync} from 'node:fs'
import {buildModel} from '../../../../packages/solver/build'
import {parsePlan} from '../../../../packages/domain/validation'
import {findWorkingPlans} from '../../../../packages/solver/workingPlans'
import {dot} from '../../../../packages/solver/model'
import {solve as first} from './first'
const [mode,round,name,kind]=process.argv.slice(2)
const now=()=>performance.now()
const machines=r=>r.steps.reduce((s,x)=>s+x.installedMachines,0)+Math.round(r.sinkPower/30)
let lines=[]
const h=await createHighs({print:x=>lines.push(x),printErr:x=>lines.push(x)})
 const p=name==='control'?largeOrder(c):createDefaultPlan(c)
 if(name!=='control'){
 p.mode='target'
 p.targets=['ballistic-warp-drive','ai-expansion-server','biochemical-sculptor','nuclear-pasta','thermal-propulsion-rocket','turbo-motor'].map(itemId=>({itemId,rate:1,scale:1,weight:1}))
 p.sources=c.items.filter(i=>i.raw).map(({id})=>({id,itemId:id,kind:'flow',limit:10000,count:1,purity:1,clock:100,minerId:''}))
 Object.assign(p.settings,{beltId:'belt6',pipeId:'pipe2',allowSink:true})
 if(name==='all')p.settings.enabledRecipeIds=c.recipes.map(r=>r.id)
 }


const b=buildModel(c,parsePlan(p)),model=b.model
const key=model.serialize(b.machineCount)
const has=k=>mode.split('+').includes(k)
const calls=[],events=[],meta:any={},early=[]
const t=now(),deadline=t+Number(process.env.LAB_MS??(kind==='solo'?60000:25000))
let used=false,cap=Infinity
function recordWork(w){
 const v=validateResult(c,p,w.result)
 if(v.errors.length)throw Error('bad seed')
 cap=Math.min(cap,machines(w.result))
}
function run(lp,opt,s,label){
 lines=[]
 const a=now(),v=h.solve(lp,opt,s),end=now()
 const num=(tag)=>Number(lines.find(x=>x.trim().startsWith(tag+' '))?.trim().split(/\s+/).slice(-1)[0])
 calls.push({at:Math.round(a-t),ms:Math.round(end-a),label,status:v.Status,obj:v.ObjectiveValue,rows:(lp.match(/^ c\d+:/gm)||[]).length})
 if(label==='search'){
 Object.assign(meta,{primal:num('Primal bound'),dual:num('Dual bound'),nodes:num('Nodes'),status:v.Status,ms:end-a,at:a-t,logs:lines.filter(x=>/bound +[-.0-9]|Gap +[0-9]|Nodes +[0-9]|ERROR|WARNING/.test(x)).slice(-10)})
 }
 return v
}
const engine={solve(lp,opt,s){
 if(used||lp!==key)return run(lp,opt,s,used?'after':'before')
 used=true
 const start=now(),stop=start+opt.time_limit*1000
 const o={...opt,output_flag:true,log_to_console:true}
 if(has('seed'))o.random_seed=42; if(has('off'))o.presolve='off'
 if(has('gap'))o.mip_abs_gap=.99
 if(has('lean'))Object.assign(o,{mip_heuristic_effort:.01,mip_detect_symmetry:false})
 if(has('rich'))Object.assign(o,{mip_heuristic_effort:.2,mip_allow_restart:false})
 if(has('cap')&&Number.isFinite(cap)){
 meta.cap=cap
 model.constrain(b.machineCount,'<=',cap)
 }
 const omitted=[],orig=model.constraints
 if(has('lazy')){
 if(p.settings.powerLimit!=null||p.settings.peakPowerLimit!=null||p.settings.selfSupply)throw Error('power')
 const avgs=new Set(b.power.keys())
 for(const r of b.recipeVariables){avgs.delete(r.variable);avgs.delete(r.countVariable)}
 for(const x of b.sourceVariables)avgs.delete(x.variable)
 avgs.delete(b.sinkCount)
 const seen=new Set()
 model.constraints=orig.filter(row=>{
 const [v,z]=row.expression.entries().next().value??[]
 if(!avgs.has(v)||z!==1||row.operator!=='>='||row.rhs!==0)return true
 if(!seen.has(v)){seen.add(v);return true}
 omitted.push(row);return false
 })
 meta.omitted=omitted.length
 }
 const text=has('cap')||has('lazy')?model.serialize(b.machineCount):lp
 o.time_limit=Math.max(.01,(stop-now())/1000)
 const v=run(text,o,s,'search')
 model.constraints=orig
 const values=Object.fromEntries(Object.entries(v.Columns??{}).map(([k,x])=>[k,x.Primal]))
 if(has('lazy')&&Object.keys(values).length){
 const peak=new Set(b.peakPower.keys())
 let added=0
 for(const rows of [omitted,orig.filter(r=>peak.has(r.expression.keys().next().value)&&r.operator==='>='&&r.rhs===0)]){
 const updates=new Map()
 for(const row of rows){
 const [id,coef]=row.expression.entries().next().value
 const deficit=-dot(row.expression,values)
 if(deficit>0&&coef===1)updates.set(id,Math.max(updates.get(id)??0,deficit))
 }
 for(const [id,d] of updates){values[id]+=d;v.Columns[id].Primal=values[id];added++}
 }
 meta.added=added
 }
 meta.accept=model.accepts(values)
 if(has('lazy')&&Object.keys(values).length&&!meta.accept)throw Error('incomplete lift')
 if(v.Status==='Optimal'&&has('gap')&&!(Math.round(v.ObjectiveValue)-meta.dual<.99999))throw Error('gap')
 meta.searchDone=now()-t
 return v
}}
let report
if(kind==='solo'){
 if(has('cap'))findWorkingPlans(c,p,engine,Math.min(t+4500,deadline),w=>{recordWork(w);early.push(w)})
 const result=first(c,p,engine,deadline,{retainConfirmed:true})
 report={variants:[{id:'maximum',plan:p,result}],workingPlans:early}
}else{
 report=original(c,p,engine,deadline,r=>{
 events.push([Math.round(now()-t),r.workingPlans?.length||0,...r.variants.map(v=>v.result.status)])
 if(has('cap')&&!used)for(const w of r.workingPlans??[])recordWork(w)
 })
}
const ms=Math.round(now()-t)
function stat({id,plan,result:r,sameAs}){
 const {status,power,searchProgress:progress,machineBudget:budget}=r
 if(!['optimal','approximate'].includes(status))return {id,status,msg:r.message.code}
 const v=validateResult(c,plan,r)
 if(v.errors.length)throw Error(JSON.stringify(v.errors))
 return {id,status,power,m:machines(r),recipes:new Set(r.steps.map(s=>s.recipeId)).size,err:v.maxBalanceError,progress,budget,sameAs,msg:r.message.code,resources:r.resources.map(s=>[s.itemId,s.rate])}
}
const results=report.variants.map(stat),work=(report.workingPlans??[]).map(stat)

const proof=meta.status==='Optimal'&&calls.find(x=>x.label==='after')?.status==='Optimal'&&results[0].m===Math.round(meta.primal)&&(kind==='solo'?!results[0].progress:results[0].progress?.machineMinimum!=null||results[1].budget!=null)
const data={mode,round,name,kind,ms,events,results,work,calls,meta,proof}
if(!used)throw Error('shared tier missed')
writeFileSync('proofs/'+[kind,mode,round,name].join('-')+'.json',JSON.stringify(data))
console.log(kind,mode,round,name,ms,meta.status,meta.dual,meta.primal,proof,results.map(x=>x.m??x.status).join('/'))
