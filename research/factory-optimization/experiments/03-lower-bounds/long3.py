from core3 import *
tag,tool,source,lim,secs,rand,*args=sys.argv[1:]
lim=int(lim);secs=float(secs);rand=int(rand)
extra=[] if source=='plain' else [({int(i):a for i,a in g.items()},rhs,inf) for g,rhs in json.loads((base/(source+'.cuts')).read_text())]
if lim:extra.append(({i:1 for i in C},-inf,lim))
witness=seed if not args else json.loads((base/('verified-'+args[0]+'.json')).read_text(encoding='utf8'))
meta=dict(limit=lim,source=source,solver=tool,random=rand)
t=time.perf_counter()
if tool.startswith('scip'):
 from pyscipopt import Model,quicksum
 s=Model()
 s.hideOutput()
 s.setLogfile(str(base/(tag+'.txt')))
 s.setRealParam('numerics/feastol',1e-8)
 s.setIntParam('randomization/randomseedshift',rand)
 s.setRealParam('limits/time',secs)
 s.setIntParam('display/freq',1000)
 xx=[s.addVar(name=v,vtype='I' if i in C else 'C',lb=lb[i],ub=ub[i] if ub[i]<inf else None) for i,v in enumerate(cols)]
 for g,l,u in rows+extra:
  if not g:continue
  expr=quicksum(x*xx[i] for i,x in g.items())
  if l==u:s.addCons(expr==u)
  else:
   if u<inf:s.addCons(expr<=u)
   if l>-inf:s.addCons(expr>=l)
 if tool!='scipfeas':s.setObjective(quicksum(xx[i] for i in C),'minimize')
 if lim>=witness['m'] or not lim:
  sol=s.createSol()
  for i,v in enumerate(cols):s.setSolVal(sol,xx[i],witness['raw'][v])
  print('seed accepted',s.addSol(sol),flush=True)
 s.optimize()
 m=s.getNSols()>0
 result=dict(meta,tag=tag,status=str(s.getStatus()),elapsed=time.perf_counter()-t,solve=s.getSolvingTime(),dual=s.getDualbound() if abs(s.getDualbound())<1e10 else None,nodes=s.getNNodes(),m=round(sum(s.getVal(xx[i]) for i in C)) if m else None)
 if m:result['counts']={cols[i]:round(s.getVal(xx[i])) for i in C}
 print({k:v for k,v in result.items() if k!='counts'},flush=True)
 (base/(tag+'.json')).write_text(json.dumps(result))
else:
 h=model()
 for g,l,u in extra:add(h,g,l,u)
 h.setOptionValue('random_seed',rand)
 h.setOptionValue('mip_feasibility_tolerance',1e-8)
 if tool=='feas':h.changeColsCost(N,I,np.zeros(N))
 if tool=='dual':h.setOptionValue('mip_heuristic_effort',.005)
 if lim>=witness['m'] or not lim:
  h.setSolution(N,I,[witness['raw'][v] for v in cols])
 run(h,secs,tag,meta,t)
