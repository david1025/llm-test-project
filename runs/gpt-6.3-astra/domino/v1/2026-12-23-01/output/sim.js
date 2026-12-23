import R from '@dimforge/rapier3d-compat/rapier.es.js'
export const init=()=>R.init()
const v=(x,y,z)=>({x,y,z}), q=(a,b,c,t)=>({x:a*Math.sin(t/2),y:b*Math.sin(t/2),z:c*Math.sin(t/2),w:Math.cos(t/2)})
const pi=Math.PI
export function build(removed=new Set){
 const world=new R.World(v(0,-60,0)),items=[],tiles=[]
 world.timestep=1/120
 function body(x,y,z,dyn=false,rot=q(0,1,0,0)){
 return world.createRigidBody((dyn?R.RigidBodyDesc.dynamic().setSleeping(true):R.RigidBodyDesc.fixed()).setTranslation(x,y,z).setRotation(rot))}
 function part(b,type,w,h,d,x=0,y=0,z=0,density=1){
 const c=type=='ball'?R.ColliderDesc.ball(w):R.ColliderDesc.cuboid(w/2,h/2,d/2)
 world.createCollider(c.setTranslation(x,y,z).setFriction(.63).setDensity(density),b)
 const item={b,type,w,h,d,x,y,z};items.push(item);return item}
 part(body(0,-.6,0),'floor',150,1.2,150)
 part(body(-34,2,17),'deck',3,4,12)
 let a=Math.atan(.25)
 part(body(-34,2-.25*Math.cos(a),3+.25*Math.sin(a),false,q(1,0,0,-a)),'ramp',3,.5,Math.hypot(16,4))
 function tile(x,z,t,w=1.08,y=0){
 let id=tiles.length,b=body(x,y+1,z,true,q(0,1,0,-t))
 let p=part(b,'tile',.32,2,w);p.id=id;tiles.push(p)
 if(removed.has(id)){world.removeRigidBody(b);items.pop();tiles[id]=null}}
 for(let i=0;i<9;i++)tile(-34,21-i*1.18,-pi/2,1.08,4)
 const ball=body(-34,4.86,10.3,true);ball.setAngularDamping(.32)
 part(ball,'ball',.86,0,0,0,0,0,.58)
 for(let i=0;i<=12;i++)tile(-34,-6.6-i*1.2,-pi/2)
 function bend(x,z,start,r,n){for(let i=1;i<=n;i++){let t=start+i*pi/2/n;tile(x+r*Math.cos(t),z+r*Math.sin(t),t+pi/2)}}
 bend(-26,-21,pi,8,11)
 for(let i=1;i<=6;i++)tile(-26+i*1.145,-29,0)
 const base=body(-17,.48,-29),lever=body(-17,.48,-29,true)
 part(lever,'arm',1.5,.2,.72,0,0,0,.22)
 for(let side of [-1,1])part(lever,'fin',.24,1.52,.88,side*.63,.86,0,.22)
 world.createImpulseJoint(R.JointData.revolute(v(0,0,0),v(0,0,0),v(0,0,1)),base,lever,true)
 for(let i=0;i<5;i++)tile(-15.65+i*1.1625,-29,0,i==4?2.45:1.08)
 const fork=tiles.length
 for(let s of [-1,1])for(let i=1;i<22;i++){
 let u=i/22;tile(-11+24*u,-29+s*(.68+4*Math.sin(pi*u)**2),Math.atan(s*4*pi/24*Math.sin(2*pi*u)))}
 for(let i=0;i<=11;i++)tile(13+i*13/11,-29,0,i?1.08:2.45)
 bend(26,-21,-pi/2,8,11)
 for(let i=1;i<=29;i++)tile(34,-21+i*34/29,pi/2)
 bend(26,13,0,8,11)
 for(let i=1;i<=22;i++)tile(26-i*26/22,21,pi)
 const spiral=tiles.length,k=3.45/(2*pi)
 for(let t=1.16/21;21-k*t>2;t+=1.16/(21-k*t)){
 let r=21-k*t;tile(-r*Math.sin(t),r*Math.cos(t),pi+t+Math.atan(k/r))}
 const fallen=new Set()
 function step(){
 world.step()
 for(let p of tiles)if(p&&!fallen.has(p.id)&&!p.b.isSleeping()){
 let r=p.b.rotation()
 if(r.x*r.x+r.z*r.z>.18)fallen.add(p.id)}
 }
 return {world,items,tiles,ball,lever,fork,spiral,fallen,step,start(){tiles[0]?.b.applyImpulseAtPoint(v(0,0,-2.6),v(-34,5.88,21),true)}}
}
