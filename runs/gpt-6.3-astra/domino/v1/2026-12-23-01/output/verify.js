import {build,init} from './sim.js'
await init()
const removed=new Set(process.argv.slice(2).map(Number))
const s=build(removed)
s.start()
let last=0,first=0,maxLever=0
const tilt=b=>{let {x,z}=b.rotation();return Math.acos(Math.min(1,1-2*(x*x+z*z)))*180/Math.PI}
for(let i=1;i<=120*100;i++){
 const n=s.fallen.size
 s.step()
 if(s.fallen.size>n)last=i/120
 maxLever=Math.max(maxLever,tilt(s.lever))
 if(i/120-last>5)break
}
let angles=s.tiles.filter(Boolean).map(p=>tilt(p.b))
console.log({total:angles.length,fallen:s.fallen.size,last,minimumFinalTilt:Math.min(...angles),finalOver50:angles.filter(x=>x>50).length,maxLever,ball:s.ball.translation()})
s.world.free()
