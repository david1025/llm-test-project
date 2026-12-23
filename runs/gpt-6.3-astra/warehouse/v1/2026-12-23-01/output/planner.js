'use strict'
const cells=Array.from({length:1800},(_,i)=>i), X=i=>i%60,Y=i=>Math.floor(i/60)
const near=cells.map(i=>[i-60,i+1,i+60,i-1].filter(j=>j>=0&&j<1800&&Math.abs(X(i)-X(j))<=1))
const racks=cells.filter(i=>Y(i)%5===4&&Y(i)<25&&X(i)>=5&&X(i)<=52&&(X(i)-5)%10<8)
const ports=cells.filter(i=>X(i)===58&&Y(i)>=4&&Y(i)<=24&&Y(i)%4===0)
const plugs=cells.filter(i=>Y(i)===28&&X(i)%6===4)
const zone=cells.filter(i=>X(i)>=24&&X(i)<=35&&[11,12].includes(Y(i)))
const INF=30000
class Planner{
 constructor(sim){
  this.s=sim
  this.cache=new Map()
  this.block=new Set([...racks,...sim.walls,...sim.bots.filter(b=>b.bad).map(b=>b.p)])
 }
 // Reverse multi-source distance fields. A closed cell can only lead outward.
 field(g){
  if(this.cache.has(g))return this.cache.get(g)
  const d=new Int16Array(1800).fill(INF),q=[]
  for(const i of g<0?near[-g]:[g])if(!this.block.has(i)&&!this.s.closed.has(i)){q.push(i);d[i]=0}
  for(let k=0;k<q.length;k++){
   const i=q[k]
   for(const j of near[i])if(d[j]===INF&&!this.block.has(j)&&(!this.s.closed.has(i)||this.s.closed.has(j))){
    d[j]=d[i]+1;q.push(j)
   }
  }
  this.cache.set(g,d);return d
 }
 path(b){
  let i=b.p,a=[i]
  if(b.bad||!b.goal)return a
  const d=this.field(b.goal)
  while(d[i]>0&&d[i]<INF){i=near[i].find(j=>d[j]<d[i]);a.push(i)}
  return a
 }
 // Priority inheritance with one-step cell reservations and backtracking
 plan(){
  const {bots,closed}=this.s, occ=new Map(bots.map(b=>[b.p,b])),used=new Set()
  for(const b of bots){
   b.next=null
   if(b.bad||b.hold||b.charging||b.e<12||(!b.charge&&!b.o&&b.e<240)){b.next=b.p;used.add(b.p)}
   b.rank=(closed.has(b.p)?10000:0)+(ports.includes(b.p)?5000:0)+(b.charge?80:b.loaded?40+(this.s.t-b.o.picked)*0.8:b.o?10:0)+b.stuck*3
  }
  const assign=(b,from=-1)=>{
   const p=b.p,d=b.goal?this.field(b.goal):null
   const score=j=>{
    if(closed.has(p)&&!closed.has(j))return -100000+(d?d[j]:0)
    let cost=d?d[j]:j===p?0:2
    if(j===p)cost+=d?(b.stuck>=5?2.2:0.75):0
    else{
     if(occ.has(j))cost+=0.3
     if(j===b.prev)cost+=0.34
     if(ports.includes(j)&&j!==b.goal)cost+=0.29
     if(plugs.includes(j)&&j!==b.goal)cost+=0.29
     if(X(j)>=56&&X(j)<=58&&b.loaded&&Y(j)!==Y(b.goal))cost+=0.24
     if(Y(j)===Y(p))cost+=((Y(j)%2===0)===(j>p))?0:0.28
     if(closed.has(j))cost+=5
    }
    return cost
   }
   const choices=[p,...near[p]].filter(j=>j!==from&&!used.has(j)&&!this.block.has(j)&&(!closed.has(j)||closed.has(p)))
   choices.sort((a,c)=>score(a)-score(c))
   for(const j of choices){
    if(used.has(j))continue
    used.add(j);b.next=j
    const other=occ.get(j)
    if(!other||other.next!==null||assign(other,p))return true
    b.next=null
   }
   b.next=p;used.add(p);return false
  }
  for(const b of [...bots].sort((a,b)=>b.rank-a.rank||a.id-b.id))if(b.next===null)assign(b)
 }
}
