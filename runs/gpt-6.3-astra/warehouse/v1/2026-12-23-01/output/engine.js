'use strict'
const nameR=n=>'R'+String(n).padStart(2,'0'), nameS=n=>'S'+String(n).padStart(3,'0')
function state(b){
 return b.bad?'故障':b.charging?'充电':b.hold?(b.loaded?'卸货':'取货'):b.stuck?'等待':b.charge?'前往充电':b.loaded?'运输':b.o?'前往取货':'空闲'
}
class Engine{
 constructor(free=false){
  this.free=free;this.t=0;this.seed=20261222
  this.bots=Array.from({length:50},(_,i)=>({id:i+1,p:i+65,e:10000,dist:0,wait:0,stuck:0,dir:60,hold:0,empty:0}))
  this.orders=[];this.queue=[];this.done=[];this.events=[];this.history=[];this.series=[]
  this.walls=new Set();this.closed=new Set();this.heat=new Uint32Array(1800)
  this.collisions=0;this.illegal=0;this.drained=0
  this.planner=new Planner(this);this.record()
 }
 log(msg){this.events.push({time:this.t/4,msg})}
 add(n){
  const random=()=>{this.seed=(Math.imul(1664525,this.seed)+1013904223)>>>0;return this.seed/4294967296}
  for(let i=0;i<n;i++){
   const shelf=Math.floor(random()*200)+1,dock=Math.floor(random()*6)
   const o={id:this.orders.length+1,created:this.t,shelf,dock,rack:racks[shelf-1],port:ports[dock],state:'queued',bot:null,picked:null,end:null}
   this.orders.push(o);this.queue.push(o)
  }
 }
 fault(b){
  b.bad=!b.bad;b.charge=null;b.charging=false;b.stuck=0
  if(b.bad&&!b.loaded){
   if(b.o){b.o.bot=null;b.o.state='queued';this.queue.push(b.o);b.o=null}
   b.goal=null;b.hold=0
  }
  this.log(nameR(b.id)+(b.bad?' 故障停机':' 恢复运行'))
  this.planner=new Planner(this)
 }
 before(){
  const t=this.t
  if(!t)this.log(this.free?'自由实验启动':'标准压力测试启动')
  if(this.free||t%4)return
  if(t===240)this.log('订单峰值 · 10 单/秒')
  if(t===480||t===960){
   this.closed=new Set(t===480?zone:[]);this.planner=new Planner(this)
   this.log(t===480?'恢复 2 单/秒 · 中央通道封闭':'中央通道重新开放')
  }
  if(t===720||t===960)for(const id of [3,12,21,34,47])this.fault(this.bots[id-1])
  this.add(t>=240&&t<480?10:2)
 }
 step(){
  if(!this.free&&this.t>=1200)return false
  this.before();dispatch(this);this.planner.plan()
  const seen=new Set(),old=new Map(this.bots.map(b=>[b.p,b]))
  for(const b of this.bots){
   const j=b.next
   if(seen.has(j)||(j!==b.p&&old.get(j)?.next===b.p))this.collisions++
   if(j!==b.p&&(!near[b.p].includes(j)||this.planner.block.has(j)||this.closed.has(j)&&!this.closed.has(b.p)||b.e<12||b.bad||b.hold||b.charging))this.illegal++
   seen.add(j)
  }
  if(this.collisions||this.illegal)throw Error('安全校验失败 '+this.t)
  this.t++
  for(const b of this.bots){
   b.last=b.p
   if(b.bad)continue
   if(b.charging){
    b.e=Math.min(10000,b.e+125)
    if(b.e>=8400){b.charging=false;b.goal=b.charge=null}
   }else if(b.hold){
    if(!--b.hold){
     if(!b.loaded){b.loaded=true;b.o.picked=this.t;b.o.state='carrying';b.goal=b.o.port}
     else{b.o.end=this.t;b.o.state='done';this.done.push(b.o);b.o=null;b.loaded=false;b.goal=null}
    }
   }else{
    if(b.next!==b.p){
     b.prev=b.p;b.dir=b.next-b.p;b.p=b.next;b.dist++;if(!b.loaded)b.empty++
     b.e-=12;if(b.e<12)this.drained++
     b.stuck=0
    }else if(b.goal&&this.planner.field(b.goal)[b.p]!==0){b.stuck++;b.wait++;this.heat[b.p]++}
    else b.stuck=0
    if(b.o&&this.planner.field(b.goal)[b.p]===0){b.hold=b.p===b.last?3:4;b.stuck=0}
   }
  }
  if(!this.free&&this.t===1200)this.log('测试结束 · 状态已冻结')
  this.record();return true
 }
 record(){
  this.history.push(this.bots.map(b=>[b.p,b.e,b.o?.id||0,state(b)]))
  if(this.t%4===0){const m=this.stats();this.series.push([this.t/4,m.rate,m.open,m.util])}
 }
 stats(){
  const n=this.orders.length,c=this.done.length,ages=this.done.map(o=>(o.end-o.created)/4).sort((a,b)=>a-b)
  const count=k=>this.bots.filter(b=>state(b)===k).length
  const idle=count('空闲'),bad=count('故障'),wait=count('等待'),charge=count('充电'),busy=50-idle-bad-wait-charge
  const sum=k=>this.bots.reduce((v,b)=>v+b[k],0)
  return {seconds:this.t/4,total:n,done:c,pending:this.queue.length,active:n-c-this.queue.length,open:n-c,
   percent:n?100*c/n:0,avg:ages.reduce((a,b)=>a+b,0)/(c||1),p95:ages[Math.ceil(c*.95)-1]||0,
   oldest:(this.t-(this.orders.find(o=>!o.end)?.created??this.t))/4,rate:this.done.filter(o=>o.end>this.t-240).length,
   battery:sum('e')/5000,idle,busy,wait,charge,bad,util:busy*2,distance:sum('dist'),empty:sum('empty'),waiting:sum('wait')/4,
   collisions:this.collisions,illegal:this.illegal,drained:this.drained}
 }
 export(){
  return {mode:this.free?'free':'standard',report:this.stats(),events:this.events,orders:this.orders.map(o=>({...o,shelf:nameS(o.shelf),dock:o.dock+1,bot:o.bot?nameR(o.bot):null,created:o.created/4,picked:o.picked===null?null:o.picked/4,end:o.end===null?null:o.end/4})),
  series:this.series,format:'seconds; series=[s,completedLast60s,open,busyPercent]; history[tick][robotIndex]=[y*60+x,batteryHundredths,orderIdOrZero,state]; tick=0.25s; robotIndex=0..49',history:this.history}
 }
}
