#!/usr/bin/env python3
"""Independent adapter for GPT medium's original exported record, then shared verifier.
Generated/completed counters in trace are derived, not supplied at every tick;
the separately supplied per-second backlog/throughput and final report are cross-checked.
"""
import json,sys,hashlib,math,collections,gzip
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from verify_0xai import verify,SHELVES,DOCKS
def independent(raw):
 d=json.loads(raw); errors=[]; checks={}
 def ck(ok,rule,info=None):
  if not ok:errors.append((rule,info))
 orders=[]; states=['空闲','前往取货','取货','运输','等待','卸货','前往充电','充电','故障']
 codes=['idle','to_pickup','pickup','carrying','waiting','drop','to_charge','charging','fault']
 ck(d['mode']=='standard','mode')
 ck(len(d['history'])==1201,'history_length')
 for o in d['orders']:
  n=o['id']; sh=int(o['shelf'][1:]); dock=o['dock']; x,y=SHELVES[sh-1]; dx,dy=DOCKS[dock-1]
  ck(o['rack']==y*60+x and o['port']==dy*60+dx,'coordinates',n)
  orders.append(dict(id=n,num=n,createdAt=o['created'],shelfId=sh,dockId=dock,robotId=int(o['bot'][1:]) if o['bot'] else None,pickedAt=o['picked'],completedAt=o['end'],status=dict(queued='pending',pickup='assigned',carrying='carrying',done='completed')[o['state']]))
 gen=collections.Counter(round(o['createdAt']*4)+1 for o in orders)
 done=collections.Counter(round(o['completedAt']*4) for o in orders if o['completedAt'] is not None)
 trace=[]; g=c=0; empty=0; lowest=10000; fault_robots={3,12,21,34,47}
 for t,frame in enumerate(d['history']):
  g+=gen[t];c+=done[t];rows=[]
  for i,(p,b,oid,s) in enumerate(frame):
   ck(isinstance(p,int) and 0<=p<1800,'encoded_position',[t,i,p])
   ck((s=='故障')==(721<=t<=960 and i+1 in fault_robots),'fault',[t,i,s])
   lowest=min(lowest,b)
   if t and p!=d['history'][t-1][i][0]:
    prev=d['history'][t-1][i][2]; prev_o=orders[prev-1] if prev else None
    # A newly assigned order may enter on this same step. It is still unloaded.
    if prev_o is None or prev_o['pickedAt'] is None or prev_o['pickedAt']*4>t-1:empty+=1
   rows.append([i+1,p%60,p//60,b,oid,states.index(s)])
  trace.append(dict(step=t,t=t/4,gen=g,done=c,r=rows))
 for i,(s,rate,backlog,util) in enumerate(d['series']):
  ck(s==i,'series_time',i)
  snap=trace[i*4]
  ck(backlog==snap['gen']-snap['done'],'series_backlog',i)
  ck(rate==sum(done[k] for k in range(max(0,i*4-239),i*4+1)),'series_rate',i)
  busy=sum(1 for z in d['history'][i*4] if z[3] not in ('空闲','等待','充电','故障'))
  ck(util==busy*2,'series_util',i)
 out=verify({'orders':orders,'trace':trace,'schema':{'statusCodes':codes}})
 m=out['metrics']; r=d['report']
 for k,v in [('total',m['generated']),('done',m['verified_completed']),('percent',m['completion_rate_pct']),('avg',m['avg_completion_seconds']),('p95',m['p95_completion_seconds']),('oldest',m['longest_uncompleted_wait_seconds']),('distance',m['total_distance_cells']),('battery',m['avg_final_battery_pct']),('pending',sum(o['status']=='pending' for o in orders)),('active',sum(o['status'] in ('assigned','carrying') for o in orders)),('open',1080-m['verified_completed']),('empty',empty)]:
  ck(math.isclose(r[k],v,abs_tol=1e-9),'reported_metric',[k,r[k],v])
 ev=[(e['time'],e['msg']) for e in d['events']]
 ck([e[0] for e in ev]==[0,60,120,*([180]*5),*([240]*6),300],'event_times',ev)
 out['original_report_crosschecks']=errors;out['passed']=out['passed'] and not errors;out['input_sha256']=hashlib.sha256(raw).hexdigest();out['metrics']['empty_distance_cells']=empty;out['metrics']['minimum_battery_pct']=lowest/100;out['limitations'].append('GPT trace does not provide per-tick generated/completed counters; adapter derives them from order times; separate original per-second series and final report cross-checked.')
 return out
if __name__=='__main__':
 raw=Path(sys.argv[1]).read_bytes();raw=gzip.decompress(raw) if raw[:2]==b'\x1f\x8b' else raw;out=independent(raw); print(json.dumps(out,ensure_ascii=False,indent=2)); sys.exit(not out['passed'])
