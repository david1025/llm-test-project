import {init,build,R} from './physics-original-prefix.mjs'
import fs from 'node:fs'
await init()
const cases=[{name:'no-trigger',remove:[],trigger:false,max:12},{name:'normal',remove:[],trigger:true,max:110},{name:'one-gap-start',remove:[4],trigger:true,max:45},{name:'two-gap-start',remove:[4,5],trigger:true,max:45},{name:'remove-merger',remove:[40],trigger:true,max:100}]
const report=[]
for(const c of cases){
 const sim=build(new Set(c.remove)),total=sim.tiles.length
 if(c.trigger)sim.start()
 let t=0,last=0,old=0,uiExit=null,maxLever=0,sample=[]
 const tilt=b=>{let {x,z}=b.rotation();return Math.acos(Math.max(-1,Math.min(1,1-2*(x*x+z*z))))*180/Math.PI}
 for(let i=1;i<=c.max*120;i++){
  sim.step();t=i/120;let n=sim.fallen.size;if(n>old){last=t;old=n}
  maxLever=Math.max(maxLever,tilt(sim.lever))
  if(i%120===0)sample.push([t,n])
  if(c.trigger&&uiExit===null&&t-last>3)uiExit={time:t,fallen:n}
  // original node verifier continues 5s after last new fall; independent no-trigger runs 12s
  if(c.trigger&&t-last>5)break;
 }
 const angles=sim.tiles.filter(Boolean).map(p=>tilt(p.b))
 const out={name:c.name,removed:c.remove,total,alive:angles.length,everFallen:sim.fallen.size,currentFallen:angles.filter(x=>x>Math.acos(.64)*180/Math.PI).length,finalOver50:angles.filter(x=>x>50).length,minFinalTilt:Math.min(...angles),lastFallenTime:last,elapsed:t,uiExit,maxLever,ball:sim.ball.translation(),spiral:sim.spiral,fork:sim.fork,spiralFallen:sim.tiles.slice(sim.spiral).filter(p=>p&&sim.fallen.has(p.id)).length,standing:sim.tiles.filter(p=>p&&!sim.fallen.has(p.id)).map(p=>p.id),gravity:sim.world.gravity,rapierVersion:R.version(),sample}
 report.push(out);console.log(JSON.stringify({...out,standing:out.standing.slice(0,8),sample:sample.filter((a,i)=>i%5===4)}));fs.writeFileSync('physics-validation.json',JSON.stringify(report,null,2));sim.world.free()
}
