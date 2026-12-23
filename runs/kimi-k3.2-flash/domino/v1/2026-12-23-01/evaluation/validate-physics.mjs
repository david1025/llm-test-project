import {ea,uD,fD,nE} from './physics-original-prefix.mjs';
import fs from 'node:fs'
await ea.init();const r=uD();
const cases=[{name:'no-trigger',remove:[],trigger:false,max:12},{name:'normal',remove:[],trigger:true,max:130},{name:'one-gap-start',remove:[111],trigger:true,max:90},{name:'two-gap-start',remove:[111,112],trigger:true,max:65},{name:'remove-gate-trigger',remove:[r.mech.gate.trigDomId],trigger:true,max:100}];
const report=[];
for (const c of cases){
 const e=fD(ea,r);for(let i=0;i<180;i++)e.stepOne();const start=e.simTime,initial=r.doms.filter((x,i)=>e.isFallen(i)).length;
 for(const i of c.remove)e.removeDomino(i);if(c.trigger)e.triggerFirst();
 let prevF=initial,lastNew=0,sample=[],latches=[];e.onLatch((type,t)=>latches.push({type,t:t-start}));
 let t=0,ever=new Set,fallen=[];
 for(let n=0;n<c.max*120;n++){e.stepOne();t=e.simTime-start;
  if(n%12!==11)continue;
  fallen=r.doms.filter((x,i)=>e.isFallen(i)).map(x=>x.id);for(const id of fallen)ever.add(id);
  if(fallen.length>prevF){lastNew=t;prevF=fallen.length}
  if(n%120===119)sample.push([Math.round(t*10)/10,fallen.length,ever.size]);
  if(fallen.length===r.doms.length-c.remove.length || (c.trigger&&t>35&&t-lastNew>28))break;
 }
 const out={name:c.name,removed:c.remove,initialFallen:initial,elapsed:t,alive:e.alive.reduce((a,b)=>a+b,0),fallen:fallen.length,everFallen:ever.size,finale:r.groups.allFinIds.filter(i=>fallen.includes(i)).length,gate:e.gateReleased,hammer:e.hammerReleased,latches,stillStanding:r.doms.filter(x=>e.alive[x.id]&&!fallen.includes(x.id)).map(x=>x.id),sample};
 report.push(out);console.log(JSON.stringify({...out,stillStanding:out.stillStanding.slice(0,10),sample:sample.filter((a,i)=>i%5===4)}));fs.writeFileSync('physics-validation.json',JSON.stringify(report,null,2));e.dispose()
}
