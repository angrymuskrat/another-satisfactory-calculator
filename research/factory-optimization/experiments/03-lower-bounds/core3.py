import sys,os,time,json,math,pathlib

os.environ['OPENBLAS_NUM_THREADS']='1'
from pathlib import Path
import numpy as np
import highspy as hp
base=Path('proof3')
data=json.loads((base/'model.json').read_text(encoding='utf8'))
seed=json.loads((base/'verified-seed.json').read_text(encoding='utf8'))
recipes=data['recipes']
aux={f'v{int(r[1][1:])+offset}' for r in recipes for offset in (2,3)}
assert len(aux)==552 and not data['p']['settings']['powerLimit'] and not data['p']['settings'].get('selfSupply')
cols=[v for v in data['vars'] if v not in aux]
idx={v:i for i,v in enumerate(cols)}
C=[idx[v] for v in data['obj']]
assert set(data['obj'].values())=={1} and len(C)==277
N=len(cols)
I=np.arange(N,dtype=np.int32)
obj=np.array([data['obj'].get(v,0.) for v in cols],float)
rows=[]
inf=hp.kHighsInf
for a,op,rhs in data['rows']:
 if aux.intersection(a):
  assert op=='>=' and rhs==0 and next(iter(a)) in aux and a[next(iter(a))]==1
  continue
 rows.append(({idx[v]:x for v,x in a.items() if x},-inf if op=='<=' else rhs,inf if op=='>=' else rhs))
lb=np.zeros(N)
ub=np.array([inf if data['vars'][v]['upper'] is None else data['vars'][v]['upper'] for v in cols])
def model(integer=True):
 h=hp.Highs()
 for k,v in dict(output_flag=False,threads=1,primal_feasibility_tolerance=1e-8,dual_feasibility_tolerance=1e-8,mip_feasibility_tolerance=1e-10,mip_rel_gap=1e-9,mip_abs_gap=1e-8).items():assert h.setOptionValue(k,v)==hp.HighsStatus.kOk
 h.addVars(N,lb,ub)
 h.changeColsCost(N,I,obj)
 for a,l,u in rows:h.addRow(l,u,len(a),list(a),list(a.values()))
 if integer:h.changeColsIntegrality(len(C),C,[1]*len(C))
 return h
def add(h,g,l=-inf,u=inf):
 assert h.addRow(l,u,len(g),list(g),list(g.values()))==hp.HighsStatus.kOk
def run(h,seconds,tag,meta,start):
 h.setOptionValue('time_limit',max(.02,seconds))
 h.setOptionValue('log_file',str(base/(tag+'.txt')))
 h.setOptionValue('log_to_console',False)
 h.setOptionValue('output_flag',True)
 h.run()
 info=h.getInfo()
 sol=h.getSolution()
 ok=sol.value_valid and info.primal_solution_status==2
 result=dict(meta,tag=tag,status=h.modelStatusToString(h.getModelStatus()),elapsed=time.perf_counter()-start,solve=h.getRunTime(),dual=info.mip_dual_bound if math.isfinite(info.mip_dual_bound) else None,nodes=info.mip_node_count,m=round(obj@sol.col_value[:N]) if ok else None)
 if ok:result['counts']={cols[i]:round(sol.col_value[i]) for i in C}
 print({k:v for k,v in result.items() if k!='counts'},flush=True)
 (base/(tag+'.json')).write_text(json.dumps(result))
 return result
