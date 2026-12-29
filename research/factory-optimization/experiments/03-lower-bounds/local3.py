from core3 import *
tag,which,seconds,source=sys.argv[1:5]
w=json.loads((base/('verified-'+source+'.json')).read_text(encoding='utf8'))
active={i for i in C if w['counts'][cols[i]]}
t=time.perf_counter()
h=model()
h.setOptionValue('mip_feasibility_tolerance',1e-8)

if which.startswith('dist'):
 k=int(which[4:])
 act=sorted(active)
 h.addVars(len(act),np.zeros(len(act)),np.ones(len(act))*k)
 for j,i in enumerate(act):
  add(h,{i:1,N+j:-1},u=w['counts'][cols[i]])
 add(h,{**{i:1 for i in C if i not in active},**{N+i:1 for i in range(len(act))}},u=k)
elif which.startswith('plus'):
 add(h,{i:1 for i in C if i not in active},u=int(which[4:]))
else:
 for i in C:
  if i not in active:h.changeColBounds(i,0.,0.)
add(h,{i:1 for i in C},u=w['m'])
h.setSolution(N,I,[w['raw'][v] for v in cols])
h.setOptionValue('mip_max_improving_sols',2)
run(h,float(seconds),tag,dict(which=which,source=source),t)
