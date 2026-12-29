import c from '../../../../packages/game-data/catalog.json'
import {largeOrder} from '../../../../tests/largeOrderFixture'
import {createDefaultPlan} from '../../../../packages/domain/defaults'
import {createHighs} from '../../../../packages/solver/highs'
import {solveVariants as original} from '../../../../packages/solver/variants'
import {validateResult} from '../../../../packages/solver/validate'
import {writeFileSync} from 'node:fs'
const [mode,round,name]=process.argv.slice(2)
const h=await createHighs()
const now=()=>performance.now()
const machines=r=>r.steps.reduce((s,x)=>s+x.installedMachines,0)+Math.round(r.sinkPower/30)
const ctx=globalThis.lab={mode,notes:[],machines}
const solveVariants=mode==='stock'?original:(await import('./isolated')).solveVariants
 const p=name==='control'?largeOrder(c):createDefaultPlan(c)
 if(name!=='control'){
 p.mode='target'
 p.targets=['ballistic-warp-drive','ai-expansion-server','biochemical-sculptor','nuclear-pasta','thermal-propulsion-rocket','turbo-motor'].map(itemId=>({itemId,rate:1,scale:1,weight:1}))
 p.sources=c.items.filter(i=>i.raw).map(({id})=>({id,itemId:id,kind:'flow',limit:10000,count:1,purity:1,clock:100,minerId:''}))
 Object.assign(p.settings,{beltId:'belt6',pipeId:'pipe2',allowSink:true})
 if(name==='all')p.settings.enabledRecipeIds=c.recipes.map(r=>r.id)
 }

const calls=[],events=[],t=now()
const report=solveVariants(c,p,{solve(lp,opt,s){
const a=now(),v=h.solve(lp,opt,s),b=now()
calls.push([Math.round(a-t),Math.round(b-a),lp.split('Generals\n')[1]?.trim().split('\n')[0].split(' ').length||0,(lp.match(/^ c\d+:/gm)||[]).length,!!s,v.Status,v.ObjectiveValue,lp.split('\n')[1].length,ctx.phase])
return v}},t+Number(process.env.LAB_MS??25000),r=>events.push([Math.round(now()-t),r.workingPlans?.length||0,...r.variants.map(v=>v.result.status)]))
const ms=Math.round(now()-t)
function stat({id,plan,result:r,sameAs}){
 const {status,power,searchProgress:progress,machineBudget:budget}=r
 if(!['optimal','approximate'].includes(status))return {id,status,msg:r.message.code}
 const v=validateResult(c,plan,r)
 if(v.errors.length)throw Error(JSON.stringify(v.errors))
 return {id,status,power,m:machines(r),recipes:new Set(r.steps.map(s=>s.recipeId)).size,err:v.maxBalanceError,progress,budget,sameAs,msg:r.message.code,resources:r.resources.map(s=>[s.itemId,s.rate])}
}
const results=report.variants.map(stat),work=(report.workingPlans??[]).map(stat)
const data={mode,round,name,ms,events,results,work,calls,notes:ctx.notes}
writeFileSync('runs/'+mode+'-'+round+'-'+name+'.json',JSON.stringify(data))
console.log(mode,round,name,ms,events[0]?.[0],results.map(x=>x.m??x.status).join('/'),ctx.notes)
