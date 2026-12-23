#!/usr/bin/env python3
"""Normalize DS exported 1200 end-of-step frames to shared 0xAI verifier.
Initial 0 snapshot is reconstructed from prompt; real export provides every end-of-step.
"""
import json,sys,hashlib,math,collections,gzip
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from verify_0xai import verify,SHELVES,DOCKS
def independent(raw):
 d=json.loads(raw); errors=[]
 def ck(ok,k,info=None):
  if not ok:errors.append((k,info))
 meta=d['meta']
 ck(meta=={'mode':'standard','orderSeed':20261222,'durationSec':300,'steps':1200,'stepSec':.25,'gridCols':60,'gridRows':30,'robots':50,'shelves':200,'ports':6,'chargers':10},'meta',meta)
 orders=[]
 for o in d['orders']:
  n=o['seq'];s=o['shelfIdx'];p=o['portIdx']
  ck(o['id']==f'O{n:04d}' and o['shelf']==f'S{s:03d}' and o['port']==f'P{p}' and o['source']=='auto','order_identifiers',n)
  ck(o['picked']==(o['pickedAt'] is not None),'picked_flag',n)
  if o['completedAt'] is not None:ck(o['flowTimeSec']==o['completedAt']-o['createdAt'],'flow_time',n)
  status='completed' if o['status']=='completed' else 'pending' if o['status']=='pending' else 'carrying' if o['picked'] else 'assigned'
  ck(o['status'] in ('pending','executing','completed'),'order_status',n)
  orders.append(dict(id=n,num=n,createdAt=o['createdAt'],shelfId=s,dockId=p,robotId=int(o['robotId'][1:]) if o['robotId'] else None,pickedAt=o['pickedAt'],completedAt=o['completedAt'],status=status))
 gen=collections.Counter(round(o['createdAt']*4)+1 for o in orders)
 done=collections.Counter(round(o['completedAt']*4) for o in orders if o['completedAt'] is not None)
 code=['idle','to_pick','pickup','carrying','drop','to_charge','charging','fault','wait']
 names=['空闲','前往取货','取货中','运输中','卸货中','前往充电','充电中','故障','等待']
 trace=[dict(step=0,t=0,gen=0,done=0,r=[[i+1,i+5,1,10000,0,0] for i in range(50)])];g=c=0;minb=10000;empty=0
 for t,frame in enumerate(d['trace'],1):
  ck(frame['step']==t-1 and frame['time']==t/4,'tick',[t,frame['step'],frame['time']])
  g+=gen[t];c+=done[t]; rows=[]
  for r in frame['robots']:
   n=int(r['id'][1:]);p=round(r['battery']*100);o=int(r['orderId'][1:]) if r['orderId'] else 0;st=r['stateCode']
   ck(names[st]==r['state'],'statecode',[t,n]);ck(math.isclose(p/100,r['battery'],abs_tol=1e-10),'battery_precision',[t,n,r['battery']]);minb=min(minb,p)
   prev=trace[-1]['r'][n-1]
   if [r['x'],r['y']]!=prev[1:3] and (not prev[4] or orders[prev[4]-1]['pickedAt'] is None or orders[prev[4]-1]['pickedAt']*4>t-1):empty+=1
   rows.append([n,r['x'],r['y'],p,o,st])
  rows.sort(key=lambda x:x[0]);trace.append(dict(step=t,t=t/4,gen=g,done=c,r=rows))
 for entry in d['timeline']:
  # Actual timeline captured before increment; time label 0.75 indicates finished 1.0s step.
  t=round(entry['t']*4)+1;snap=trace[t]
  ck(entry['generated']==snap['gen'] and entry['completed']==snap['done'],'timeline_count',[t,entry['generated'],entry['completed'],snap['gen'],snap['done']])
 out=verify({'orders':orders,'trace':trace,'schema':{'statusCodes':code}})
 m=out['metrics'];r=d['kpis']
 for k,v in [('generatedOrders',m['generated']),('completedOrders',m['verified_completed']),('completionRatePct',round(m['completion_rate_pct'],2)),('avgCompletionTimeSec',round(m['avg_completion_seconds'],2)),('p95CompletionTimeSec',m['p95_completion_seconds']),('maxIncompleteWaitSec',m['longest_uncompleted_wait_seconds']),('totalRobotMoves',m['total_distance_cells']),('avgBatteryPct',round(m['avg_final_battery_pct'],2)),('pendingOrders',sum(o['status']=='pending' for o in orders)),('executingOrders',sum(o['status'] in ('assigned','carrying') for o in orders)),('incompleteOrders',1080-m['verified_completed'])]:
  ck(math.isclose(r[k],v,abs_tol=1e-9),'reported_metric',[k,r[k],v])
 ev=[(e['t'],e['type']) for e in d['events'] if e['type'] in ('closure','fault','pressure')]
 ck(ev==[(60,'pressure'),(120,'closure'),(180,'fault'),(240,'closure'),(240,'fault')],'event_schedule',ev)
 out['original_report_crosschecks']=errors;out['passed']=out['passed'] and not errors;out['input_sha256']=hashlib.sha256(raw).hexdigest();m['empty_distance_cells']=empty;m['minimum_battery_pct']=minb/100;out['actual_exported_trace_state_records']=len(d['trace'])*50
 out['limitations'].append('DS exports 1200 post-step states (60000 records), not initial t=0. Initial 50 records reconstructed from prompt and source reset; per-tick generated/completed counts derived from orders, actual per-second timeline and final report cross-checked.')
 return out
if __name__=='__main__':
 raw=Path(sys.argv[1]).read_bytes();raw=gzip.decompress(raw) if raw[:2]==b'\x1f\x8b' else raw;out=independent(raw);print(json.dumps(out,ensure_ascii=False,indent=2));sys.exit(not out['passed'])
