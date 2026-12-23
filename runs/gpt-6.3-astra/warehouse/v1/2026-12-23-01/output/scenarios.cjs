// Extra scenarios are separate from the fixed 300-second run.
const fs=require('node:fs'),assert=require('node:assert/strict')
const {Engine,Planner,zone}=new Function(['planner','dispatch','engine'].map(k=>fs.readFileSync(__dirname+'/'+k+'.js','utf8')).join('\n')+'\nreturn {Engine,Planner,zone}')()
const sim=new Engine(true)
sim.add(100)
while(!sim.bots.some(b=>zone.includes(b.p))&&sim.t<150)sim.step()
const inside=sim.bots.filter(b=>zone.includes(b.p))
assert(inside.length)
sim.closed=new Set(zone);sim.planner=new Planner(sim)
for(let n=0;n<100;n++){
 sim.step()
 for(const b of sim.bots)if(zone.includes(b.p))assert(zone.includes(b.last))
}
assert(!sim.bots.some(b=>zone.includes(b.p)))
console.log('evacuated',inside.length)
for(const loaded of [false,true]){
 const s=new Engine(true);s.add(1)
 while(!s.bots.some(b=>b.hold===2&&!!b.loaded===loaded)&&s.t<200)s.step()
 const b=s.bots.find(b=>b.hold===2),pos=b.p
 s.fault(b)
 for(let i=0;i<20;i++){s.step();assert.equal(b.p,pos)}
 if(loaded){assert.equal(b.o.id,1);assert.equal(s.done.length,0)}
 else assert.notEqual(s.orders[0].bot,b.id)
 s.fault(b)
 for(let i=0;i<250;i++)s.step()
 assert.equal(s.done.length,1)
 console.log(loaded?'unload resumed':'pickup reassigned')
}
