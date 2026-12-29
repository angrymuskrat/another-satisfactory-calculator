from core3 import *
tag,sec,limit=sys.argv[1:4]
sec=int(sec);limit=int(limit)
t=time.perf_counter()
h=model()
if limit:
 add(h,{i:1 for i in C},u=limit)
 h.changeColsCost(N,I,np.zeros(N))
meta={'limit':limit}
run(h,sec,tag,meta,t)
