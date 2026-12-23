// Independent replay audit. No imports from the simulator.
const assert=require('node:assert/strict'),fs=require('node:fs')
const {orders,history,report,series}=JSON.parse(fs.readFileSync(process.argv[2]||'../record.json'))
const x=p=>p%60,y=p=>Math.floor(p/60),dist=(p,q)=>Math.abs(x(p)-x(q))+Math.abs(y(p)-y(q))
const blocked=p=>x(p)>=24&&x(p)<=35&&[11,12].includes(y(p))
const shelf=p=>y(p)<=24&&y(p)%5===4&&x(p)>=5&&x(p)<=52&&(x(p)-5)%10<8
let seed=20261222,n=0,moved=0,empty=0,wait=0,charge=0,min=10000,longest=0,escapes=0
const rnd=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296)
for(let t=0;t<300;t++)for(let k=0;k<(t>=60&&t<120?10:2);k++){
 const o=orders[n++],i=Math.floor(rnd()*200),j=Math.floor(rnd()*6)
 assert.equal(o.id,n);assert.equal(o.created,t)
 assert.equal(o.shelf,'S'+String(i+1).padStart(3,'0'));assert.equal(o.dock,j+1)
 assert.equal(o.rack,60*(4+5*Math.floor(i/40))+5+10*Math.floor(i%40/8)+i%8)
 assert.equal(o.port,58+60*(4+4*j))
}
assert.equal(n,1080);assert.equal(orders.length,n);assert.equal(history.length,1201)
const streak=Array(50).fill(0),picked=new Set(),done=new Set()
for(let t=0;t<=1200;t++){
 const frame=history[t],prev=history[t-1]
 assert.equal(frame.length,50);assert.equal(new Set(frame.map(r=>r[0])).size,50)
 const assigned=frame.map(r=>r[2]).filter(Boolean);assert.equal(new Set(assigned).size,assigned.length)
 for(let i=0;i<50;i++){
  const [p,e,id,k]=frame[i],r='R'+String(i+1).padStart(2,'0')
  assert(Number.isInteger(p)&&p>=0&&p<1800&&!shelf(p));assert(e>=12&&e<=10000);min=Math.min(min,e)
  if(!t){assert.deepEqual(frame[i],[65+i,10000,0,'空闲']);continue}
  const [q,f,old]=prev[i],d=dist(p,q),fault=t>720&&t<=960&&[3,12,21,34,47].includes(i+1)
  assert.equal(k==='故障',fault)
  if(fault)assert.equal(d,0)
  if(t>480&&t<=960){if(blocked(p))assert(blocked(q));if(blocked(q)&&!blocked(p))escapes++}
  assert(d<=1)
  if(d){
   assert(!prev.some(([a],j)=>a===p&&frame[j][0]===q));assert.equal(e,f-12);moved++
   if(!old||!picked.has(old))empty++
  }else if(e!==f){
   assert.equal(e,Math.min(f+125,10000));assert(y(p)===28&&x(p)%6===4&&!id&&!fault);charge++
  }
  if(k==='等待'){wait++;longest=Math.max(longest,++streak[i])}else streak[i]=0
  if(id){assert(orders[id-1].created*4<t&&!done.has(id))}
  if(old&&old!==id){
   const o=orders[old-1]
   if(!picked.has(old)){assert(fault&&!id)}
   else{
    assert(!done.has(old)&&!id);assert.equal(o.end,t/4);assert.equal(p,o.port);assert.equal(o.bot,r)
    for(let a=t-4;a<t;a++){assert.equal(history[a][i][0],p);assert.equal(history[a][i][2],old);assert.equal(history[a][i][3],'卸货')}
    done.add(old)
   }
  }
  if(id&&orders[id-1].picked===t/4){
   const o=orders[id-1];assert(!picked.has(id)&&dist(p,o.rack)===1&&o.bot===r)
   for(let a=t-4;a<t;a++){
    assert.equal(history[a][i][0],p)
    if(a!==t-4){assert.equal(history[a][i][2],id);assert.equal(history[a][i][3],'取货')}
   }
   picked.add(id)
  }
  if(k==='运输'||k==='卸货')assert(picked.has(id))
 }
}
for(const o of orders){
 assert.equal(o.picked!==null,picked.has(o.id));assert.equal(o.end!==null,done.has(o.id))
 const i=history.at(-1).findIndex(a=>a[2]===o.id)
 assert.equal(o.state,done.has(o.id)?'done':picked.has(o.id)?'carrying':i>=0?'pickup':'queued')
 if(!done.has(o.id))assert.equal(o.bot,i<0?null:'R'+String(i+1).padStart(2,'0'))
}
assert.equal(series.length,301)
for(let t=0;t<=300;t++){
 const due=orders.filter(o=>o.created<t&&(!o.end||o.end>t))
 assert.deepEqual(series[t],[t,orders.filter(o=>o.end&&o.end<=t&&o.end>t-60).length,due.length,history[t*4].filter(r=>!['空闲','故障','充电','等待'].includes(r[3])).length*2])
}
assert.deepEqual([report.done,report.distance,report.empty,report.waiting],[done.size,moved,empty,wait/4])
console.log({orders:n,completed:done.size,moved,empty,wait:wait/4,longestWaitRun:longest/4,chargeTicks:charge,minBattery:min/100,escapes,initialClosed:history[480].filter(r=>blocked(r[0])).length,loadedFaults:history[721].filter(r=>r[3]==='故障'&&r[2]).length})
