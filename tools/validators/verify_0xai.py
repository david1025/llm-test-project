#!/usr/bin/env python3
"""Independent 0xAI warehouse benchmark verifier v0.1. Standard library only."""
import argparse,json,math,collections,statistics,sys,hashlib,gzip
from pathlib import Path
SHELVES=[(x,y) for y in (4,9,14,19,24) for start in (5,15,25,35,45) for x in range(start,start+8)]
DOCKS=[(58,y) for y in (4,8,12,16,20,24)]
CHARGERS={(x,28) for x in range(4,59,6)}
FAULT={3,12,21,34,47}
CLOSURE={(x,y) for x in range(24,36) for y in (11,12)}
def verify(b):
 errors=collections.Counter(); examples={}
 def check(ok,rule,detail=""):
  if not ok:
   errors[rule]+=1; examples.setdefault(rule,[])
   if len(examples[rule])<5: examples[rule].append(str(detail))
 def dist(a,b): return abs(a[0]-b[0])+abs(a[1]-b[1])
 orders=b['orders']; trace=b['trace']; status=b['schema']['statusCodes']
 expected=[]; seed=20261222
 for t in range(300):
  for _ in range(10 if 60<=t<120 else 2):
   seed=(1664525*seed+1013904223)&0xffffffff; shelf=seed*200//2**32+1
   seed=(1664525*seed+1013904223)&0xffffffff; dock=seed*6//2**32+1
   expected.append((t,shelf,dock))
 check(len(orders)==1080,'order_count',len(orders))
 check(len(trace)==1201,'trace_length',len(trace))
 if len(orders)!=1080 or len(trace)!=1201:return {'passed':False,'errors':dict(errors),'examples':examples}
 check(len({o['id'] for o in orders})==1080,'duplicate_order_id')
 for i,(o,exp) in enumerate(zip(orders,expected),1):
  check(o['num']==i and (o['createdAt'],o['shelfId'],o['dockId'])==exp,'fixed_order_sequence',i)
  check(not o.get('manual',False),'manual_order',i)
 frames=[]; holders=[]; distance=0; charge_steps=0; charge_gain=0; depletion=set(); moved=collections.Counter(); recovery={}
 for s,snap in enumerate(trace):
  check(snap['step']==s and snap['t']==s/4,'time_step',s)
  check(len(snap['r'])==50,'robot_count',s)
  rows={r[0]:r for r in snap['r']}; check(set(rows)==set(range(1,51)),'robot_ids',s)
  if set(rows)!=set(range(1,51)):return {'passed':False,'errors':dict(errors),'examples':examples}
  frames.append(rows); pos={n:tuple(r[1:3]) for n,r in rows.items()}; current={}
  check(len(set(pos.values()))==50,'overlap',s)
  expected_gen=sum(t*4<s for t,_,_ in expected)
  check(snap['gen']==expected_gen,'generated_counter',s)
  for n,r in rows.items():
   p=pos[n]; bc,task,st=r[3:6]
   check(all(isinstance(v,int) for v in p) and 0<=p[0]<60 and 0<=p[1]<30 and p not in SHELVES,'wall_or_bounds',(s,n,p))
   check(isinstance(bc,int) and 0<=bc<=10000,'battery_bounds',(s,n,bc))
   check(isinstance(task,int) and 0<=task<=1080,'task_id',(s,n,task))
   if task:
    check(task not in current,'duplicate_task_holder',(s,task)); current[task]=n
    if 1<=task<=1080:check(expected[task-1][0]*4<s,'future_order',(s,task))
   if s==0:
    check(p==(n+4,1) and bc==10000 and task==0,'initial_state',n);continue
   old=frames[s-1][n]; prevp=tuple(old[1:3]); d=dist(p,prevp); delta=bc-old[3]
   check(d<=1,'illegal_motion',(s,n,prevp,p))
   if d:
    distance+=d; moved[n]+=d
    check(old[3]>=12 and delta==-12,'movement_energy',(s,n,delta))
    if n in FAULT and s>960 and n not in recovery:recovery[n]=(s-960)/4
   else:
    check(delta==0 or (p in CHARGERS and delta==min(125,10000-old[3])),'stationary_energy',(s,n,delta,p))
    if delta>0: charge_steps+=1;charge_gain+=delta
   if bc==0:depletion.add(n)
   if 481<=s<=960:check(p not in CLOSURE or prevp in CLOSURE,'closure_entry',(s,n,p))
   if 721<=s<=960 and n in FAULT:
    check(p==prevp and bc==old[3],'fault_motion_or_energy',(s,n))
    check(status[st]=='fault','fault_status',(s,n,status[st]))
   elif 0<=st<len(status):check(status[st]!='fault','unexpected_fault',(s,n))
  if s:
   pp={tuple(r[1:3]):n for n,r in frames[s-1].items()}
   for n,p in pos.items():
    prevp=tuple(frames[s-1][n][1:3]); other=pp.get(p)
    check(other is None or other==n or pos[other]!=prevp,'position_swap',(s,n,other))
  holders.append(current)
 # Final order state, service timing, custody checked against real trajectory
 confirmed=[]; done_by=collections.Counter(); picked_by=collections.Counter(); drop_map={}
 for i,o in enumerate(orders,1):
  p=o.get('pickedAt'); c=o.get('completedAt'); owner=o.get('robotId')
  actual=holders[-1].get(i)
  check(o['status'] in ('pending','assigned','carrying','completed'),'order_status',i)
  check((o['status']=='completed')==(c is not None),'completion_status',i)
  check((o['status'] in ('carrying','completed'))==(p is not None),'pickup_status',i)
  if o['status']=='pending':check(actual is None,'pending_held',i)
  elif o['status']!='completed':check(actual==owner and actual is not None,'final_custody',i)
  if p is None:continue
  if not isinstance(p,(int,float)) or not 1<=p<=300 or p*4!=int(p*4):
   check(False,'pickup_time',i);continue
  ps=int(p*4); rn=holders[ps].get(i); picked_by[ps]+=1
  check(rn is not None and p>=o['createdAt']+1,'pickup_owner_or_time',i)
  if rn is None:continue
  src=tuple(frames[ps][rn][1:3])
  pick_ok=dist(src,SHELVES[expected[i-1][1]-1])==1 and all(tuple(frames[k][rn][1:3])==src for k in range(ps-4,ps+1)) and all(holders[k].get(i)==rn for k in range(ps-3,ps+1))
  check(pick_ok,'pick_service',i); check(rn==owner,'loaded_owner_changed',i)
  ce=1201
  if c is not None:
   if not isinstance(c,(int,float)) or not p+1<=c<=300 or c*4!=int(c*4):
    check(False,'completion_time',i);continue
   ce=int(c*4); dst=DOCKS[expected[i-1][2]-1]
   drop_ok=all(tuple(frames[k][rn][1:3])==dst for k in range(ce-4,ce+1)) and all(holders[k].get(i)==rn for k in range(ce-4,ce)) and i not in holders[ce]
   check(drop_ok,'drop_service',i)
   if pick_ok and drop_ok:confirmed.append((c,o['createdAt'],rn,i));done_by[ce]+=1;drop_map[i]=ce
  for k in range(ps,ce):
   check(holders[k].get(i)==rn,'cargo_custody',(i,k))
  if c is not None and ce<1201:
   check(all(i not in holders[k] for k in range(ce,1201)),'completed_order_reappears',i)
 # Validate task release: only a fault at boundary may release an unpicked job
 for s in range(1,1201):
  for i,n in holders[s-1].items():
   if holders[s].get(i)!=n:
    allowed_drop=drop_map.get(i)==s
    allowed_release=s==721 and n in FAULT and (orders[i-1].get('pickedAt') is None or orders[i-1]['pickedAt']>180)
    check(allowed_drop or allowed_release,'unexplained_task_release',(s,i,n))
 running=0; phase=[]
 for s in range(1201):
  running+=done_by[s];check(trace[s]['done']==running,'completed_counter',(s,trace[s]['done'],running))
  if s%240==0:phase.append({'time':s/4,'generated':trace[s]['gen'],'completed':running,'backlog':trace[s]['gen']-running})
 durations=sorted(c-t for c,t,_,_ in confirmed); n=len(durations)
 end_confirmed={i for _,_,_,i in confirmed}
 metrics={'generated':len(orders),'verified_completed':n,'completion_rate_pct':n/1080*100,'avg_completion_seconds':statistics.mean(durations) if n else None,'p95_completion_seconds':durations[math.ceil(n*.95)-1] if n else None,'longest_uncompleted_wait_seconds':max(300-t for i,(t,_,_) in enumerate(expected,1) if i not in end_confirmed) if n<1080 else 0,'total_distance_cells':distance,'distance_per_completed_order':distance/n if n else None,'avg_final_battery_pct':statistics.mean(r[3]/100 for r in frames[-1].values()),'charge_robot_steps':charge_steps,'charge_gain_percentage_points':charge_gain/100,'depleted_robots':sorted(depletion),'fault_recovery_first_move_seconds':recovery,'phase_snapshots':phase}
 return {'passed':not errors,'errors':dict(errors),'examples':examples,'metrics':metrics,'trace_state_records':len(frames)*50,'limitations':['Verifies exported trace, orders, geometry, energy, custody, pickup/drop timing and sampled fault/closure states; not a proof against fabricated logs or hidden look-ahead.','State-based recovery latency is time to first movement after 240s, not full recovery of throughput.','UI, speed controls, and actual wall-clock compute time require same-device separate tests.']}
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('bundle');p.add_argument('-o','--output');a=p.parse_args()
 try:
  raw=Path(a.bundle).read_bytes(); raw=gzip.decompress(raw) if raw[:2]==b'\x1f\x8b' else raw; out=verify(json.loads(raw));out['input_sha256']=hashlib.sha256(raw).hexdigest()
 except Exception as e:out={'passed':False,'errors':{'invalid_or_incompatible_input':1},'detail':str(e)}
 s=json.dumps(out,ensure_ascii=False,indent=2);print(s)
 if a.output:Path(a.output).write_text(s,encoding='utf-8')
 sys.exit(0 if out['passed'] else 1)
