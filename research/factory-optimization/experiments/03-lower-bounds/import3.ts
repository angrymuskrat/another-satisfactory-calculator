import c from '../../../../packages/game-data/catalog.json'
import {readFileSync,writeFileSync} from 'node:fs'
import {parseCatalogPlan} from '../../../../packages/domain/worldPlanValidation'
import {solveVariants} from '../../../../packages/solver/variants'
import {createHighs} from '../../../../packages/solver/highs'
import {validateResult} from '../../../../packages/solver/validate'
const root='proof3/'
const h=await createHighs()
const id=process.argv[2]??'better'
const {m,p,result}=JSON.parse(readFileSync(root+'verified-'+id+'.json','utf8'))
parseCatalogPlan(p,c)
const fixed=parseCatalogPlan({...p,name:(id==='partial'?'Неполный заказ · ':'Шесть продуктов · ')+m+' машины',expansion:'keep',lines:result.steps.map((s,i)=>{
const r=c.recipes.find(x=>x.id===s.recipeId)
const duty=s.cycles*r.seconds/(60*s.installedMachines*(s.clock/100))
if(duty>1.00000001)throw Error('duty')
return {id:'m'+i,name:r.name,recipeId:s.recipeId,count:s.installedMachines,clock:s.clock,somersloops:0,duty:Math.min(1,duty),locked:true}
})},c)

const path=root+(id==='partial'?'partial-factory-':'factory-')+m+'.json'
const text=JSON.stringify(fixed,null,2)
const exported=parseCatalogPlan(JSON.parse(text),c)
const t=performance.now()
const report=solveVariants(c,exported,h,t+Number(process.env.LAB_MS??25000))
if(report.variants.length!==4)throw Error('variants')
for(const v of report.variants){
 const r=v.result
 const check=validateResult(c,v.plan,r)
 const num=r.steps.reduce((n,x)=>n+x.installedMachines,0)+r.sinkPower/30
 console.log(v.id,r.status,r.message.code,num,r.power,check.maxBalanceError,check.errors.slice(0,1))
 if((r.status!=='optimal'||check.errors.length||num!==m||Math.abs(r.power-result.power)>1e-5))throw Error('invalid')
}
writeFileSync(path,text)
console.log(path,performance.now()-t)
