import c from '../../../../packages/game-data/catalog.json'
import {largeOrder} from '../../../../tests/largeOrderFixture'
import {createDefaultPlan} from '../../../../packages/domain/defaults'
import {createHighs} from '../../../../packages/solver/highs'
import {solveVariants} from '../../../../packages/solver/variants'
const h=await createHighs()
for(const name of process.argv.slice(2)){
 const p=name==='control'?largeOrder(c):createDefaultPlan(c)
 if(name!=='control'){
 p.mode='target'
 p.targets=['ballistic-warp-drive','ai-expansion-server','biochemical-sculptor','nuclear-pasta','thermal-propulsion-rocket','turbo-motor'].map(itemId=>({itemId,rate:1,scale:1,weight:1}))
 p.sources=c.items.filter(i=>i.raw).map(({id})=>({id,itemId:id,kind:'flow',limit:10000,count:1,purity:1,clock:100,minerId:''}))
 Object.assign(p.settings,{beltId:'belt6',pipeId:'pipe2',allowSink:true})
 if(name==='all')p.settings.enabledRecipeIds=c.recipes.map(r=>r.id)
 }
 const calls=[],events=[],now=()=>performance.now(),t=now()
 const report=solveVariants(c,p,{solve(lp,opt,s){
 const a=now(),v=h.solve(lp,opt,s),b=now()
 calls.push([Math.round(b-a),lp.split('Generals\n')[1]?.trim().split('\n')[0].split(' ').length||0,(lp.match(/^ c\d+:/gm)||[]).length,!!s,v.Status,v.ObjectiveValue])
 return v}},t+Number(process.env.LAB_MS??25000),r=>events.push([Math.round(now()-t),r.workingPlans?.length||0,...r.variants.map(v=>v.result.status)]))
 console.log(JSON.stringify({name,ms:Math.round(now()-t),recipes:p.settings.enabledRecipeIds.length,calls,events,results:report.variants.map(({result:r})=>[r.status,r.power,r.steps.length,r.maxBalanceError,r.searchProgress,r.message])}))
}
