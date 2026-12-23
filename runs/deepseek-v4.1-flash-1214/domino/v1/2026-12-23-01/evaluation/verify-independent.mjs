import { createSim, FIXED_DT } from '../output/src/physics.js';
import fs from 'node:fs'
const cases=[{name:'no-trigger',removed:[],trigger:false,max:12},{name:'normal-ui',removed:[],trigger:true,max:130},{name:'one-gap-ignite',removed:[8],trigger:true,max:75},{name:'two-gap-ignite',removed:[8,9],trigger:true,max:75},{name:'remove-ascent-90',removed:[90],trigger:true,max:130}];
const all=[];
for(const c of cases){
 const sim=await createSim();for(const n of c.removed)if(!sim.removeDomino(n))throw Error('remove failed')
 if(c.trigger)sim.launch(0,30);
 const sample=[];let uiExit=null;let elapsed=0;
 for(let step=1;step<=c.max*120;step++){
  sim.step();elapsed=step/120;
  if(step%120===0)sample.push({t:elapsed,fallen:sim.toppleCount});
  if(!c.trigger)continue;
  const core=sim.regionStats().core.toppled>=1;
  const moving=sim.ballBodies.some(b=>{let v=b.linvel();return Math.hypot(v.x,v.y,v.z)>.14});
  if(!uiExit&&(core||(elapsed>2.5&&sim.time-sim.lastToppleAt>8&&!moving)))uiExit={time:elapsed,fallen:sim.toppleCount,core,interrupted:!core};
  if(sim.toppleCount===sim.route.dominoes.length-c.removed.length)break;
  if(elapsed>35&&sim.time-sim.lastToppleAt>28&&!moving)break;
 }
 const current=sim.dominoBodies.reduce((n,b,i)=>{
   if(!b)return n;let q=b.rotation(),dot=1-2*(q.x*q.x+q.z*q.z);
   return n+(dot<Math.max(.46,sim.uprightTilt[i]-.52)?1:0)
 },0)
 const out={case:c.name,removed:c.removed,total:sim.route.dominoes.length,alive:sim.route.dominoes.length-c.removed.length,everFallen:sim.toppleCount,currentFallen:current,elapsed,uiExit,regions:sim.regionStats(),standing:sim.missed(),samples:sample,events:sim.events}
 all.push(out);console.log(JSON.stringify({...out,standing:out.standing.slice(0,8),samples:sample.filter((a,i)=>i%5===4)}));fs.writeFileSync(new URL('./physics-validation-rerun.json', import.meta.url),JSON.stringify(all,null,2));sim.world.free();
}
