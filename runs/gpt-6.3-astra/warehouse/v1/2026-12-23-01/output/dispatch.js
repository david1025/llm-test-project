'use strict'
function dispatch(s){
 const {bots,planner:P,t}=s
 const held=new Set(bots.map(b=>b.charge))
 const free=bots.filter(b=>!b.bad&&!b.o&&!b.charge).sort((a,b)=>a.e-b.e)
 const loads=ports.map(p=>bots.filter(b=>b.o?.port===p).length)
 for(const b of free){
  if(b.e<2100+(b.id%10)*320){
   const station=plugs.filter(p=>!held.has(p)&&P.field(p)[b.p]*12<=b.e).sort((a,c)=>P.field(a)[b.p]-P.field(c)[b.p])[0]
   if(station&&(b.e<2000||P.field(station)[b.p]<28)){held.add(station);b.goal=b.charge=station;continue}
  }
  if(b.e<1550){b.goal=ports.includes(b.p)?b.p-3:null;continue}
  let best=Infinity,job
  for(const o of s.queue){
   if(o.bot)continue
   const d=P.field(-o.rack)[b.p]
   if(d>=INF)continue
   let trip=INF
   for(const j of near[o.rack])trip=Math.min(trip,P.field(o.port)[j])
   if(trip>=INF||b.e<(d+trip+55)*12)continue
   const value=d+0.48*trip+Math.max(0,loads[o.dock]-5)*7-(t-o.created)*0.005-Math.max(0,t-o.created-900)*.25
   if(value<best){best=value;job=o}
  }
  if(job){
   job.bot=b.id;job.state='pickup';b.o=job;b.goal=-job.rack;loads[job.dock]++
  }else if(ports.includes(b.p)||plugs.includes(b.p))b.goal=b.p-2
  else b.goal=null
 }
 if(free.length)s.queue=s.queue.filter(o=>!o.bot)
 for(const b of bots)if(b.charge)b.goal=X(b.p)===X(b.charge)?b.charge:b.charge-60
 for(const b of bots)if(b.charge===b.p&&b.charge&&!b.bad)b.charging=true
}
