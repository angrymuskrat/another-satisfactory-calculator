from core3 import *
from collections import defaultdict
from itertools import combinations
out=defaultdict(list)
needs=defaultdict(list)
for rid,f,v,k,ins,outs,bd in recipes:
 for o in outs:out[o['itemId']].append((idx[v],idx[f],k*o['amount'],o['amount']))
 for x in ins:needs[x['itemId']].append((idx[v],idx[f],x['amount']))
raw=set(i for i,v in data['sources'])
targets={a['itemId']:a['rate'] for a in data['p']['targets']}
items=[x for x in out if x not in raw]
groups={x:frozenset(r[0] for r in out[x]) for x in items}
def build(mode,limit=204):
 t=time.perf_counter()
 h=model(False)
 h.setOptionValue('presolve','off')
 add(h,{i:1 for i in C},u=limit)
 changes=[]
 def lp(g):
  a=np.zeros(N)
  for i,q in g.items():a[i]=q
  h.changeColsCost(N,I,a)
  h.run()
  if h.getModelStatus()!=hp.HighsModelStatus.kOptimal:raise ValueError(h.getModelStatus())
  return h.getObjectiveValue()
 def cut(g,rhs):
  add(h,g,l=rhs)
  changes.append([g,rhs])
 def total():return lp({i:1 for i in C})
 log={'initial':total()}
 if 'd' in mode:
  for j in items:
   g={v:1 for v in groups[j]}
   q=lp(g)
   if q>1e-6:cut(g,math.ceil(q-1e-6))
  log['demand']=total()
 if 'g' in mode:
  for j in items:
   g={f:amt for v,f,cap,amt in out[j]}
   d=lp(g)
   if d<1e-6:continue
   for scale in set(k for _,_,k,_ in out[j]):
    coeff={v:math.ceil(k/scale-1e-8) for v,_,k,_ in out[j]}
    rhs=math.ceil(d/scale-1e-6)
    if lp(coeff)<rhs-1e-6:cut(coeff,rhs)
  paired=0
  seen=set()
  for j in items:
   for v in groups[j]:
    for x in recipes[(v-1)//2][4]:
     if x['itemId'] in raw:continue
     combo=groups[j]|groups.get(x['itemId'],frozenset())
     if combo in seen:continue
     seen.add(combo)
     g={i:1 for i in combo}
     z=lp(g)
     if z>1e-6 and math.ceil(z-1e-6)>z+1e-6:cut(g,math.ceil(z-1e-6));paired+=1
  log['paired']=paired
  log['group']=total()
 if 'b' in mode:
  by=defaultdict(set)
  for rid,f,v,k,ins,outs,bd in recipes:by[bd].add(idx[v])
  sets=list(by.values())
  for j in items:
   neighborhood=set(groups[j])
   for v in groups[j]:
    for x in recipes[(v-1)//2][4]:
     if x['itemId'] not in raw:neighborhood.update(groups.get(x['itemId'],[]))
   if 2<=len(neighborhood)<=18:sets.append(neighborhood)
  count=0
  for s in sets:
   g={v:1 for v in s}
   z=lp(g)
   if z<1e-6:continue
   h.changeColsIntegrality(len(s),list(s),[1]*len(s))
   h.setOptionValue('time_limit',.12)
   h.run()
   d=h.getInfo().mip_dual_bound
   if h.getModelStatus()==hp.HighsModelStatus.kOptimal and d>z+1e-6:
    cut(g,math.ceil(d-1e-6));count+=1
   h.changeColsIntegrality(len(s),list(s),[0]*len(s))
   h.setOptionValue('time_limit',inf)
  log['localCuts']=count;log['blocks']=total()
 if 'r' in mode:
  z=total()
  s=h.getSolution()
  nr=0
  for i in C:
   if s.col_value[i]<1e-7 and s.col_dual[i]>1e-6:
    top=math.floor((limit-z+1e-5)/s.col_dual[i])
    if top<limit:
     cut({i:-1},-top);nr+=1
  log['rc']=nr
  fixes=0
  for i in C:
   top=math.floor(-lp({i:-1})+1e-6)
   if top==0:fixes+=1
   cut({i:-1},-top)
  log['zero']=fixes;log['bounds']=total()
 log['cuts']=len(changes)
 log['lp']=total()
 log['prep']=time.perf_counter()-t
 return changes,log
if __name__=='__main__':
 tag,mode,seconds=sys.argv[1:4]
 start=time.perf_counter()
 changes,log=build(mode)
 print(tag,log,flush=True)
 h=model()
 add(h,{i:1 for i in C},u=204)
 for a,v in changes:
  assert sum(seed['raw'][cols[i]]*q for i,q in a.items())>=v-1e-5
  add(h,a,l=v)
 (base/(tag+'.cuts')).write_text(json.dumps(changes))
 run(h,float(seconds)-log['prep'],tag,log,start)
