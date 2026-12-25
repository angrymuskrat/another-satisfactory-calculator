from core3 import *
budget=float(os.environ.get('LAB_SECONDS', 'inf'))
out=Path('proof4')
out.mkdir(exist_ok=True)
w=json.loads((base/'verified-better.json').read_text(encoding='utf8'))
x=np.array([w['raw'][v] for v in cols])
b={i:int(w['counts'][cols[i]]) for i in C}
A=[i for i in C if b[i]]
Z=[i for i in C if not b[i]]
assert len(A)==87 and 572 in A and len(Z)==190
for name in ['active203','swap4']:
 p=json.loads((base/(name+'.json')).read_text(encoding='utf8'))
 assert p['status']=='Optimal' and p['dual']>202.99
G={i:1 for i in C}
dg=[({int(i):a for i,a in g.items()},r) for g,r in json.loads((base/'dg.cuts').read_text(encoding='utf8'))]
def check(v):
 return float(max([max(l-sum(v[i]*a for i,a in g.items()),sum(v[i]*a for i,a in g.items())-u) for g,l,u in rows]+[max(lb-v),max(v-ub),max(abs(v[C]-np.round(v[C])))]))
assert check(x)<1e-6
def save(tag,d):
 (out/(tag+'.json')).write_text(json.dumps(d,allow_nan=False))
 print(tag,{k:v for k,v in d.items() if k not in ['v','details','cuts','failed']},flush=True)
def solve(h,tag,t,sec):
 for key,v in dict(time_limit=min(budget,float(sec)),log_to_console=False,log_file=str(out/(tag+'.txt')),output_flag=True,mip_feasibility_tolerance=1e-8).items():assert h.setOptionValue(key,v)==hp.HighsStatus.kOk
 h.run()
 f=h.getInfo()
 s=h.getSolution()
 v=np.array(s.col_value[:N]) if s.value_valid and f.primal_solution_status==2 else None
 d=dict(status=h.modelStatusToString(h.getModelStatus()),dual=f.mip_dual_bound if math.isfinite(f.mip_dual_bound) else None,nodes=f.mip_node_count,seconds=time.perf_counter()-t)
 if v is not None:d.update(value=h.getObjectiveValue(),v=v.tolist(),error=check(v),count=sum(float(v[i]) for i in C))
 return d,v
def rev():
 h=model(False)
 h.changeColsCost(N,I,np.zeros(N))
 h.addVar(0,inf)
 h.changeColCost(N,-1)
 for j in range(276,282):
  assert rows[j]==({j+290:1},1,1)
  h.changeRowBounds(j,0,0)
  h.changeCoeff(j,N,-1)
 return h
def reverse(sec):
 t=time.perf_counter()
 h=rev()
 for i in C:h.changeColBounds(i,b[i],b[i])
 h.run()
 assert abs(h.getObjectiveValue()+1)<1e-6
 best=0
 for i in A:
  h.changeColBounds(i,b[i]-1,b[i]-1)
  h.run()
  if h.getModelStatus()==hp.HighsModelStatus.kOptimal and -h.getObjectiveValue()>best:
   best=-h.getObjectiveValue();start=h.getSolution().col_value
  h.changeColBounds(i,b[i],b[i])
 h=rev()
 h.changeColsIntegrality(len(C),C,[1]*len(C))
 add(h,G,u=202)
 h.setSolution(N+1,np.arange(N+1,dtype=np.int32),start)
 d,v=solve(h,'reverse',t,sec)
 d.update(start=best)
 if v is not None:
  r=-d['value']
  z=v.copy();z[566:572]=1
  d['scaledError']=check(z)
  if r>=1:
   z=v/r;z[C]=v[C];d['fullError']=check(z)
 save('reverse',d)
def exclude(h):
 add(h,{i:1 for i in Z},l=1)
 for j,i in enumerate(A):
  y=N+2*j;q=y+1
  h.addVar(0,b[i]);h.addVar(0,1);h.changeColIntegrality(q,hp.HighsVarType.kInteger)
  add(h,{y:1,q:-b[i]},u=0)
  add(h,{i:1,y:1,q:202-b[i]},u=202)
 add(h,{N+2*j:1 for j in range(len(A))},l=6)
def direct(tag,sec):
 t=time.perf_counter()
 h=model()
 add(h,G,u=202)
 if tag!='baseline':exclude(h)
 d,v=solve(h,tag,t,sec)
 save(tag,d)
if __name__=='__main__' and sys.argv[1] in ('reverse','baseline','exclude'):
 tag=sys.argv[1];s=float(sys.argv[2])
 if tag=='reverse':reverse(s)
 else:direct(tag,s)
def strengthen(h):
 for g,r in dg:add(h,g,l=r)
def screen():
 t=time.perf_counter()
 h=model(False);strengthen(h);add(h,G,u=202)
 h.setOptionValue('presolve','off')
 tests=[]
 for i in Z:
  h.changeColBounds(i,1,202);h.run()
  assert h.getModelStatus()==hp.HighsModelStatus.kOptimal
  tests.append((h.getObjectiveValue(),int(i)))
  h.changeColBounds(i,0,inf)
 gone=[];details=[]
 for lp,i in sorted(tests,reverse=True):
  m=model();strengthen(m);add(m,G,u=202)
  for k in gone:m.changeColBounds(k,0,0)
  m.changeColBounds(i,1,202)
  m.setOptionValue('time_limit',budget/len(Z))
  m.setOptionValue('mip_feasibility_tolerance',1e-8)
  m.setOptionValue('mip_heuristic_effort',.001)
  m.run()
  status=m.modelStatusToString(m.getModelStatus())
  f=m.getInfo()
  if status=='Infeasible':gone.append(i)
  if f.primal_solution_status==2:save('candidate'+str(i),dict(v=m.getSolution().col_value))
  details.append(dict(i=i,recipe=recipes[i//2-1][0],lp=lp,status=status,dual=f.mip_dual_bound if math.isfinite(f.mip_dual_bound) else None,nodes=f.mip_node_count))
  if len(details)%20==0:print(len(details),gone,flush=True)
 save('screen',dict(seconds=time.perf_counter()-t,gone=gone,details=details,nodes=sum(r['nodes'] for r in details)))
def adaptive():
 t=time.perf_counter()
 h=model(False);strengthen(h);add(h,G,u=203)
 h.run();v=np.array(h.getSolution().col_value)
 S=set();details=[]
 for j,sec in enumerate([8,15,28,45,84]):
  sec=min(sec,budget*sec/180)
  frac=lambda i:abs(v[i]-round(v[i]))
  use=sorted((i for i in C if i not in S and frac(i)>1e-6),key=frac,reverse=True)[:36]
  if not use:break
  S.update(use)
  h=model(False);strengthen(h);add(h,G,u=203)
  h.changeColsIntegrality(len(S),sorted(S),[1]*len(S))
  h.setSolution(N,I,x)
  d,v=solve(h,'step'+str(j),t,sec)
  assert v is not None
  d.update(size=len(S),added=use)
  save('core'+str(j),d)
  details.append({k:v1 for k,v1 in d.items() if k!='v'})
 save('adaptive',dict(seconds=time.perf_counter()-t,details=details,nodes=sum(r['nodes'] for r in details),dual=max((r['dual'] for r in details),default=None)))
if __name__=='__main__' and sys.argv[1]=='screen':screen()
if __name__=='__main__' and sys.argv[1]=='adaptive':adaptive()
def benders(sec):
 t=time.perf_counter()
 sub=rev();sub.setOptionValue('presolve','off')
 master=model()
 master.deleteRows(len(rows),np.arange(len(rows),dtype=np.int32))
 master.deleteVars(N-len(C),np.array([i for i in I if i not in C],dtype=np.int32))
 mapping={i:j for j,i in enumerate(C)}
 def append(g,r):add(master,{mapping[i]:a for i,a in g.items()},l=r)

 for g,r in dg:append(g,r)
 add(master,{j:1 for j in range(len(C))},u=202)
 master.setOptionValue('mip_heuristic_effort',.01)
 master.setOptionValue('mip_feasibility_tolerance',1e-8)
 details=[];cuts=[];reason='budget';best=0
 while time.perf_counter()-t<sec:
  master.setOptionValue('time_limit',min(2.,max(.01,sec-time.perf_counter()+t)))
  master.run()
  f=master.getInfo()
  if master.getModelStatus()==hp.HighsModelStatus.kInfeasible:
   reason='infeasible';break
  if f.primal_solution_status!=2:
   reason=master.modelStatusToString(master.getModelStatus());break
  a=np.round(master.getSolution().col_value)
  sub.changeColsBounds(len(C),C,np.zeros(len(C)),a)
  sub.run()
  assert sub.getModelStatus()==hp.HighsModelStatus.kOptimal
  rate=-sub.getObjectiveValue()
  best=max(rate,best)
  details.append(dict(rate=rate,dual=f.mip_dual_bound,count=sum(a),nodes=f.mip_node_count,seconds=time.perf_counter()-t))
  if rate>=1-1e-7:
   save('bCandidate',dict(v=sub.getSolution().col_value));reason='check';break
  prices=np.maximum(0,-np.array(sub.getSolution().col_dual)[C])
  rhs=1-rate+prices@a-1e-8
  assert prices@x[C]>=rhs-1e-7 and prices@np.array([seed['raw'][cols[i]] for i in C])>=rhs-1e-7
  g={i:float(z) for i,z in zip(C,prices) if z>1e-8}
  rhs-=204e-8;append(g,rhs);cuts.append([g,rhs])
 save('benders',dict(seconds=time.perf_counter()-t,details=details,iterations=len(details),cuts=cuts,reason=reason,best=best,nodes=sum(r['nodes'] for r in details),dual=max((r['dual'] for r in details),default=None)))
if __name__=='__main__' and sys.argv[1]=='benders':benders(float(sys.argv[2]))

def near(sec):
 t=time.perf_counter()
 h=rev()
 h.changeColsIntegrality(len(C),C,[1]*len(C))
 add(h,G,u=202)
 for i in Z:h.changeColBounds(i,0,0)
 d,v=solve(h,'near',t,sec)
 save('near',d)
if __name__=='__main__' and sys.argv[1]=='near':near(budget)
def read(tag):return json.loads((out/(tag+'.json')).read_text(encoding='utf8'))
def extend():
 prev=read('adaptive')
 t=time.perf_counter()
 S={i for row in prev['details'] for i in row['added']}
 for j,sec in [(3,45),(4,84)]:
  sec=min(sec,budget*sec/180)
  h=model(False);strengthen(h);add(h,G,u=203)
  for i in S:h.changeColBounds(i,b[i],b[i])
  h.run()
  v=h.getSolution().col_value
  order=sorted([i for i in C if i not in S],key=lambda i:(abs(v[i]-round(v[i])),b[i]),reverse=True)
  use=order[:36];S.update(use)
  h=model(False);strengthen(h);add(h,G,u=203)
  h.changeColsIntegrality(len(S),sorted(S),[1]*len(S))
  h.setSolution(N,I,x)
  d,v=solve(h,'step'+str(j),t,sec)
  d.update(size=len(S),added=use)
  save('core'+str(j),d)
  prev['details'].append({k:z for k,z in d.items() if k!='v'})
 prev.update(seconds=prev['seconds']+time.perf_counter()-t,nodes=sum(r['nodes'] for r in prev['details']),dual=max(r['dual'] for r in prev['details']))
 save('extended',prev)
if __name__=='__main__' and sys.argv[1]=='extend':extend()
def partial():
 d=min([read(tag) for tag in ['reverse','near','polish','repeat','final'] if (out/(tag+'.json')).exists() and 'value' in read(tag)],key=lambda d:d['value'])
 v=np.array(d['v'])
 h=rev()
 for i in C:h.changeColBounds(i,round(v[i]),round(v[i]))
 h.run();assert h.getModelStatus()==hp.HighsModelStatus.kOptimal
 r=-h.getObjectiveValue()
 assert abs(r+d['value'])<1e-5
 save('partial',dict(rate=math.floor(r*1e9)/1e9,m=round(sum(v[C])),counts={cols[i]:round(v[i]) for i in C},maximum=r))
def polish(sec,source="reverse",tag="polish"):
 t=time.perf_counter()
 v=np.array(read(source)['v'])
 a=[i for i in C if v[i]>.5]
 h=rev()
 h.changeColsIntegrality(len(C),C,[1]*len(C))
 add(h,G,u=202)
 h.addVars(len(a),np.zeros(len(a)),np.full(len(a),6.))
 for j,i in enumerate(a):add(h,{i:1,N+1+j:-1},u=round(v[i]))
 add(h,{**{i:1 for i in C if i not in a},**{N+1+j:1 for j in range(len(a))}},u=6)
 h.setSolution(N+1,np.arange(N+1,dtype=np.int32),[*v,-read(source)['value']])
 d,v=solve(h,tag,t,sec)
 save(tag,d)
if __name__=='__main__' and sys.argv[1]=='partial':partial()
if __name__=='__main__' and sys.argv[1]=='polish':polish(budget)
def focus():
 for item in read('screen')['details'][:3]:
  t=time.perf_counter();h=model();strengthen(h);add(h,G,u=202)
  i=item['i'];h.changeColBounds(i,1,202)
  tag='probe'+str(i)
  d,v=solve(h,tag,t,budget/3)
  save(tag,d)
if __name__=='__main__' and sys.argv[1]=='focus':focus()
def combo(sec):
 t=time.perf_counter()
 h=model()
 add(h,G,u=202)
 strengthen(h)
 add(h,{i:1 for i in Z},l=1)
 for i in read('screen')['gone']:h.changeColBounds(i,0,0)
 cuts=read('benders')['cuts']
 select=sorted(range(len(cuts)),key=lambda j:len(cuts[j][0]))[:12]
 for j in select:
  g,r=cuts[j];add(h,{int(i):a for i,a in g.items()},l=r)
 S={i for row in read('extended')['details'] for i in row['added']}
 v=read('reverse')['v']
 common=[i for i in A if i in S and round(v[i])==b[i]]
 h.setSolution(len(common),np.array(common,dtype=np.int32),[b[i] for i in common])
 h.setOptionValue('mip_heuristic_effort',.005)
 d,v=solve(h,'combo',t,sec)
 d.update(hints=len(common),selected=select)
 save('combo',d)
if __name__=='__main__' and sys.argv[1]=='combo':combo(float(sys.argv[2]))
def audit():
 h=model(False)
 h.setOptionValue('presolve','off')
 margins=[]
 for g,r in read('benders')['cuts']:
  cost=np.zeros(N)
  for i,q in g.items():cost[int(i)]=q
  h.changeColsCost(N,I,cost);h.run()
  assert h.getModelStatus()==hp.HighsModelStatus.kOptimal
  margins.append(h.getObjectiveValue()-r)
 assert min(margins)>-1e-7
 residuals={}
 for tag in ['reverse','near','polish','repeat','final']:
  d=read(tag);v=np.array(d['v']);r=-d['value']
  z=v/r;z[C]=v[C]/r
  e=max([max(l-sum(z[i]*a for i,a in g.items()),sum(z[i]*a for i,a in g.items())-u) for g,l,u in rows]+[max(lb-v),max(v-ub),max(abs(v[C]-np.round(v[C]))),sum(v[C])-202])
  assert e<1e-6
  residuals[tag]=e
 assert len(set(q['i'] for q in read('screen')['details']))==len(Z)
 save('audit',dict(minMargin=min(margins),checked=len(margins),residuals=residuals))
if __name__=='__main__' and sys.argv[1]=='audit':audit()

if __name__=='__main__' and sys.argv[1]=='repeat':polish(budget,'polish','repeat')

if __name__=='__main__' and sys.argv[1]=='final':polish(budget,'repeat','final')
def swaps():
 t=time.perf_counter()
 h=rev();h.setOptionValue('presolve','off')
 d=read('partial')
 a={i:d['counts'][cols[i]] for i in C}
 name=lambda i:'sink' if i==572 else recipes[i//2-1][0]
 for i in C:h.changeColBounds(i,a[i],a[i])
 h.run();assert abs(h.getObjectiveValue()+d['maximum'])<1e-7
 count=0;best=-1;gain=0
 for i in C:
  if a[i]==0:continue
  h.changeColBounds(i,a[i]-1,a[i]-1)
  for j in C:
   if j==i:continue
   h.changeColBounds(j,a[j]+1,a[j]+1)
   h.run();assert h.getModelStatus()==hp.HighsModelStatus.kOptimal
   score=-h.getObjectiveValue()
   if score>best:best=score;pair=[name(i),name(j)];ij=(i,j)
   if score>d['maximum']+1e-7:gain+=1
   count+=1
   h.changeColBounds(j,a[j],a[j])
  h.changeColBounds(i,a[i],a[i])
 if gain:
  save('gain'+str(round(d['maximum']*1e8)),dict(seconds=time.perf_counter()-t,count=count,best=best,pair=pair,gain=gain))
  i,j=ij;d['counts'][cols[i]]-=1;d['counts'][cols[j]]+=1;d.update(rate=math.floor(best*1e9)/1e9,maximum=best);(out/'partial.json').write_text(json.dumps(d));return swaps()
 save('swaps',dict(seconds=time.perf_counter()-t,count=count,best=best,pair=pair,gain=gain))
if __name__=='__main__' and sys.argv[1]=='swaps':swaps()
