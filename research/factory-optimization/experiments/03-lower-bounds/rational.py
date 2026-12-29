import json,sys
from fractions import Fraction as F
from pathlib import Path
base=Path('proof3')
which=sys.argv[1]
plan=json.loads((base/('verified-'+which+'.json')).read_text(encoding='utf8'))
model=json.loads((base/'model.json').read_text(encoding='utf8'))
x=plan['raw']
aux={f'v{int(r[1][1:])+offset}' for r in model['recipes'] for offset in (2,3)}
q=lambda a:F(str(a)).limit_denominator(10**7)
rows=[]
for a,op,rhs in model['rows']:
 if aux.intersection(a):continue
 rows.append(({i:q(v) for i,v in a.items() if v},op,q(rhs)))
fixed={i:F(round(z)) for i,z in x.items() if i not in aux and (model['vars'][i]['integer'] or abs(z)<1e-8)}
free={i for i in x if i not in aux and i not in fixed}
eqs=[]
for a,op,rhs in rows:
 if op=='=' or abs(sum(x[i]*float(v) for i,v in a.items())-float(rhs))<1e-9:
  eqs.append(({i:v for i,v in a.items() if i not in fixed},rhs-sum(v*fixed[i] for i,v in a.items() if i in fixed)))
pivot={}
for a,b in eqs:
 while a:
  i=next((k for k in a if k in pivot),next(iter(a)));f=a.pop(i)
  if i not in pivot:
   pivot[i]=({j:-v/f for j,v in a.items()},b/f);break
  p,r=pivot[i]
  for j,v in p.items():
   a[j]=a.get(j,0)+f*v
   if not a[j]:del a[j]
  b-=f*r
 else:assert not b,b
for i in free-set(pivot):fixed[i]=q(x[i])
for i,(a,b) in reversed(pivot.items()):fixed[i]=b+sum(v*fixed[j] for j,v in a.items())
for i,v in fixed.items():
 u=model['vars'][i]['upper']
 assert v>=0 and (u is None or v<=q(u)),(i,v)
 assert abs(float(v)-x[i])<1e-6
for a,op,rhs in rows:
 s=sum(fixed[i]*v for i,v in a.items())
 assert {'=':s==rhs,'<=':s<=rhs,'>=':s>=rhs}[op],(a,op,s,rhs)
assert sum(fixed[i] for i in model['obj'])==plan['m']
print(len(rows),len(free),len(pivot),max(abs(float(v)-x[i]) for i,v in fixed.items()),plan['m'])
(base/('rational-'+which+'.json')).write_text(json.dumps({i:str(v) for i,v in fixed.items()}))
