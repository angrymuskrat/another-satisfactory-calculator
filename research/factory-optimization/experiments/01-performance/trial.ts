import c from '../../../../packages/game-data/catalog.json'
import {largeOrder} from '../../../../tests/largeOrderFixture'
import {createHighs} from '../../../../packages/solver/highs'
import {buildModel} from '../../../../packages/solver/build'
import {effectivePlan} from '../../../../packages/domain/availability'
const h=await createHighs()
for(const thin of [false,true,true,false]){
 const p=effectivePlan(c,largeOrder(c))
 if(p.settings.powerLimit!=null||p.settings.peakPowerLimit!=null||p.settings.selfSupply)throw Error()
 const {model,machineCount,power,peakPower,sourceVariables:bSources,recipeVariables}=buildModel(c,p)
 const aux=new Set([...power.keys(),...peakPower.keys()])
 for(const r of recipeVariables){aux.delete(r.variable);aux.delete(r.countVariable)}
 for(const s of bSources){aux.delete(s.variable);aux.delete(s.countVariable)}
 if(thin){
 model.constraints=model.constraints.filter(row=>{
 if(![...row.expression.keys()].some(v=>aux.has(v)))return true
 if(row.operator!=='>='||row.rhs!==0||![...row.expression].some(([v,x])=>aux.has(v)&&x===1))throw Error(JSON.stringify([...row.expression]))
 return false})
 for(const v of aux)model.variables.delete(v)
 }
 const lp=model.serialize(machineCount),t=performance.now()
 const v=h.solve(lp,{time_limit:20,output_flag:false,log_to_console:false,primal_feasibility_tolerance:1e-8,dual_feasibility_tolerance:1e-8,mip_rel_gap:1e-9,mip_abs_gap:1e-8,mip_feasibility_tolerance:1e-10})
 console.log(JSON.stringify([thin,model.constraints.length,model.variables.size,lp.length,Math.round(performance.now()-t),v.Status,v.ObjectiveValue]))
}
