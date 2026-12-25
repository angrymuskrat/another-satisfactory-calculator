import c from '../../../../packages/game-data/catalog.json'

import {createHighs} from '../../../../packages/solver/highs'
import {validateResult} from '../../../../packages/solver/validate'
import {writeFileSync} from 'node:fs'
import {buildModel} from '../../../../packages/solver/build'
import {parsePlan} from '../../../../packages/domain/validation'
import {solve as first} from './first'
const now=()=>performance.now()
const machines=r=>r.steps.reduce((s,x)=>s+x.installedMachines,0)+Math.round(r.sinkPower/30)
let lines=[]
const h=await createHighs({print:x=>lines.push(x),printErr:x=>lines.push(x)})
const p=JSON.parse(readFileSync('proof3/order.json','utf8'))
if(process.argv[2]==='partial'){
 const best=JSON.parse(readFileSync('proof3/partial.json','utf8'))
 for(const target of p.targets)target.rate=best.rate
}
const b=buildModel(c,parsePlan(p)),model=b.model
const key=model.serialize(b.machineCount)

import {readFileSync} from 'node:fs'
const path='proof3/'
const id=process.argv[2]??'seed'
if(id!=='partial'&&JSON.parse(readFileSync(path+'model.json','utf8')).key!==key)throw Error('model changed')
const candidate=JSON.parse(readFileSync(path+id+'.json','utf8'))
let raw,log=[]
const engine={solve(lp,opt,s){
 if(lp===key&&!raw){
 if(candidate){
 const fixed=Object.entries(candidate.counts).map(([v,n],i)=>' fix'+i+': + 1 '+v+' = '+n).join('\n')
 lp=lp.replace('\nBounds','\n'+fixed+'\nBounds')
 }
 const result=h.solve(lp,{...opt,random_seed:42,time_limit:15,output_flag:true,log_to_console:true},s)
 raw=Object.fromEntries(Object.entries(result.Columns??{}).map(([k,x])=>[k,x.Primal]))
 log=lines.slice(-23)
 return result
 }
 return h.solve(lp,opt,s)
}}
const result=first(c,p,engine,now()+25000,{retainConfirmed:true})
const check=validateResult(c,p,result)
if(check.errors.length||!raw||!model.accepts(raw)||!['optimal','approximate'].includes(result.status))throw Error(JSON.stringify([check.errors,result.message,log]))
const m=machines(result)
if(candidate&&m!==candidate.m)throw Error('count '+m)
writeFileSync(path+'verified-'+id+'.json',JSON.stringify({p,result,raw,check,m,log,counts:Object.fromEntries([...b.machineCount.keys()].map(k=>[k,Math.round(raw[k])]))}))
console.log(id,m,result.power,result.steps.length,check.maxBalanceError,log.slice(0,8))
