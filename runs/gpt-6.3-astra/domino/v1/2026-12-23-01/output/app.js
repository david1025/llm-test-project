import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js'
import {init,build} from './sim.js'
const $=id=>document.getElementById(id),V=T.Vector3
const renderer=new T.WebGLRenderer({antialias:true}),canvas=renderer.domElement
document.body.append(canvas)
renderer.setPixelRatio(Math.min(2,devicePixelRatio))
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
const scene=new T.Scene(),camera=new T.PerspectiveCamera(37,1,.15,400),orbit=new OrbitControls(camera,canvas)
orbit.maxPolarAngle=1.51;orbit.minDistance=4;orbit.maxDistance=200;orbit.enableDamping=true
scene.background=new T.Color(0x0b111c)
scene.fog=new T.FogExp2(0x0b111c,.003)
scene.environment=new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(),.04).texture
scene.environmentIntensity=.68
const sun=new T.DirectionalLight(0xfff2da,2.4)
sun.position.set(-34,60,26);sun.castShadow=true
Object.assign(sun.shadow.camera,{left:-52,right:52,top:52,bottom:-52,near:1,far:145})
sun.shadow.mapSize.set(4096,4096);sun.shadow.normalBias=.018;sun.shadow.bias=-.00013
scene.add(sun,new T.HemisphereLight(0xc6e6ff,0x776888,.66))
const rim=new T.DirectionalLight(0x91ccff,1.6);rim.position.set(4,6,-10);scene.add(rim)
function mat(color,metalness=.2,roughness=.36){return new T.MeshStandardMaterial({color,metalness,roughness})}
function mesh(g,m,parent=scene){let o=new T.Mesh(g,m);o.castShadow=o.receiveShadow=true;parent.add(o);return o}
const gold=mat(0xffb444,.62,.23),steel=mat(0xadc7df,.85,.2),blue=mat(0x283b51,.58)
let tex=document.createElement('canvas');tex.width=tex.height=2048
let ctx=tex.getContext('2d')
ctx.fillStyle='#141c29';ctx.fillRect(0,0,2048,2048)
ctx.translate(1024,1024);ctx.scale(16,16)
ctx.fillStyle='#405065'
for(let i=-62;i<=62;i+=2)for(let j=-62;j<=62;j+=2)ctx.fillRect(i-.047,j-.047,.094,.094)
ctx.strokeStyle='#303e50';ctx.lineWidth=.042
for(let r of [2,21.96,22.3,37,37.35,52]){ctx.beginPath();ctx.arc(0,0,r,0,7);ctx.stroke()}
for(let i=0;i<180;i++){ctx.rotate(Math.PI/90);ctx.fillRect(0,22.3,.055,i%5?.18:.55)}
let map=new T.CanvasTexture(tex);map.colorSpace=T.SRGBColorSpace;map.anisotropy=8;map.wrapS=map.wrapT=T.RepeatWrapping;map.repeat.set(4,4);map.offset.set(.5,.5)
let floor=mesh(new T.PlaneGeometry(512,512),new T.MeshStandardMaterial({map,roughness:.64,metalness:.38,color:0x969fae,envMapIntensity:.22}))
floor.rotation.x=-Math.PI/2;floor.castShadow=false
let sim,removed=new Set(),running=false,begun=false,follow=false,slow=false,mode='home',acc=0,front=0,elapsed=0,lastChange=0
const pieces=new T.Group();scene.add(pieces)
const geo=new RoundedBoxGeometry(.32,2,1.08,2,.055),paint=mat(0xffffff,.21,.28)
const tiles=new T.InstancedMesh(geo,paint,515)
tiles.castShadow=tiles.receiveShadow=true;tiles.frustumCulled=false;scene.add(tiles)
const dummy=new T.Object3D(),zero=new T.Matrix4().makeScale(0,0,0)
function box(w,h,d,m,x,y,z,parent){let o=mesh(new T.BoxGeometry(w,h,d),m,parent);o.position.set(x,y,z);return o}
function reset(){
 sim?.world.free();sim=build(removed)
 running=begun=false;elapsed=acc=lastChange=front=0
 pieces.traverse(o=>{if(o.geometry)o.geometry.dispose()});pieces.clear()
 for(let p of sim.items){
 const {type,w,h,d,b}=p
 if(type=='floor')continue
 if(type=='tile'){
 let i=p.id,u=(i-sim.spiral)/(sim.tiles.length-sim.spiral)
 let hue=i<sim.spiral? .105+.46*i/sim.spiral : .56+.57*u
 let color=new T.Color().setHSL(hue%1,.87,.56,T.SRGBColorSpace)
 if(i===0)color.set(0xfff2ba)
 tiles.setColorAt(i,color);continue}
 let o=p.mesh=new T.Group();pieces.add(o)
 if(type=='ball')mesh(new T.SphereGeometry(w,48,32),steel,o)
 else {
 box(w,h,d,type=='fin'?gold:blue,p.x,p.y,p.z,o)
 if(type=='ramp'||type=='deck')for(let s of [-1,1])box(.065,.045,d,gold,s*1.4,h/2,0,o)
 }}
 for(let s of [-1,1]){
 box(.46,.5,.15,blue,-17,.25,-29+s*.57,pieces)
 let pin=mesh(new T.CylinderGeometry(.19,.19,.18,32),gold,pieces);pin.rotation.x=Math.PI/2;pin.position.set(-17,.48,-29+s*.59)}
 for(let i of removed)tiles.setMatrixAt(i,zero)
 tiles.instanceColor.needsUpdate=true
 sync();refresh()
}
function sync(){
 for(let p of sim.items){
 let o=p.mesh||dummy
 if(p.type=='floor'||(p.type=='tile'&&begun&&p.b.isSleeping()&&p.asleep))continue
 o.position.copy(p.b.translation());o.quaternion.copy(p.b.rotation())
 if(p.type=='tile'){p.asleep=p.b.isSleeping();o.scale.set(1,1,p.d/1.08);o.updateMatrix();tiles.setMatrixAt(p.id,o.matrix)}
 }
 tiles.instanceMatrix.needsUpdate=true;tiles.boundingSphere=null
 $('count').textContent=sim.fallen.size;$('total').textContent=' / '+(515-removed.size)
 $('progress').style.width=100*sim.fallen.size/(515-removed.size)+'%'
}
const icons={play:'M6 4L20 12L6 20Z',pause:'M8 5V19M16 5V19',reset:'M3 4V10H9M3 10A9 9 0 1 1 5 18',slow:'M2 12A10 10 0 1 0 12 2M12 6V12L16 14M3 5H7M2 8H5',follow:'M3 5H15V19H3ZM15 10L22 6V18L15 14',home:'M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15'}
function icon(k){return '<svg viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>'}
for(let id of ['reset','slow','follow','home'])$(id).insertAdjacentHTML('afterbegin',icon(id))
let hint=$('help').textContent
function refresh(){
 $('play').disabled=removed.has(0)
 $('play').innerHTML=icon(running?'pause':'play')+(running?'暂停':begun?'继续':'开始')
 $('follow').classList.toggle('on',follow);$('slow').classList.toggle('on',slow)
 $('help').textContent=removed.has(0)?'起点已移除，重置可恢复':begun?(sim.fallen.size===515-removed.size?'全线完成　·　':'')+elapsed.toFixed(1)+' s　　'+(slow?'0.25×':'1×')+'　　空格暂停 / 继续':hint
}
function toggle(){
 if(!sim||removed.has(0))return
 if(!begun){sim.start();begun=true}
 running=!running;refresh()
}
$('pin').onclick=$('play').onclick=toggle
$('reset').onclick=()=>{removed.clear();follow=slow=false;mode='home';reset()}
$('slow').onclick=()=>{slow=!slow;refresh()}
$('follow').onclick=()=>{follow=!follow;mode='free';refresh()}
$('home').onclick=()=>{mode='home';follow=false;refresh()}
orbit.addEventListener('start',()=>{mode='free';follow=false;if(sim)refresh()})
window.onkeydown=e=>{if(e.code=='Space'){e.preventDefault();if(!e.repeat)toggle()}}
let down
canvas.onpointerdown=e=>{down=[e.clientX,e.clientY]}
canvas.oncontextmenu=e=>e.preventDefault()
canvas.onpointerup=e=>{
 if(!sim||begun||!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return
 let ray=new T.Raycaster();ray.setFromCamera(new T.Vector2(e.clientX/innerWidth*2-1,1-e.clientY/innerHeight*2),camera)
 const hit=ray.intersectObject(tiles)[0]
 if(!hit)return
 if(e.button==2||e.shiftKey){removed.add(hit.instanceId);reset()}
 else if(hit.instanceId===0)toggle()
}
const target=new V(0,0,1),eye=new V()
function resize(){
 camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix()
 renderer.setSize(innerWidth,innerHeight)
 let dist=Math.max(108,150/camera.aspect)
 eye.copy(target).addScaledVector(new V(.065,.82,.565).normalize(),dist)
 orbit.maxDistance=Math.max(200,dist*1.2)
 if(mode=='home'){camera.position.copy(eye);orbit.target.copy(target);orbit.update()}
}
window.onresize=resize;resize()
let prev=0,look=new V(),dest=new V()
function frame(now){
 requestAnimationFrame(frame)
 let dt=Math.min((now-prev)/1000,.1);prev=now
 if(running){
 acc+=dt*(slow?.25:1)
 while(acc>=1/120){
 let n=sim.fallen.size;sim.step();acc-=1/120;elapsed+=1/120
 if(sim.fallen.size!=n){lastChange=elapsed;for(let i of sim.fallen)front=Math.max(i,front)}
 }
 sync()
 if(elapsed-lastChange>3){running=false;refresh();$('help').textContent=(sim.fallen.size===515-removed.size?'全线完成':'连锁停止')+'　·　'+lastChange.toFixed(2)+' s　·　重置后可重播'}
 else $('help').textContent=elapsed.toFixed(1)+' s　　'+(slow?'0.25×':'1×')+'　　空格暂停 / 继续'
 }
 if(follow||mode=='home'){
 if(follow&&sim.fallen.size!==515-removed.size){
 let b=front===8?sim.ball:sim.tiles[front]?.b
 if(b)look.copy(b.translation())
 dest.copy(look).add(new V(6,11,14))
 }else{look.copy(target);dest.copy(eye)}
 let alpha=1-Math.exp(-dt*4)
 camera.position.lerp(dest,alpha);orbit.target.lerp(look,alpha)
 }
 orbit.update()
 let pos=new V(-34,6.6,21).project(camera)
 $('pin').style.cssText=begun||removed.has(0)||pos.z>1?'display:none':'left:'+((1+pos.x)*50)+'%;top:'+((1-pos.y)*50)+'%;transform:translate(26px,-40%)'
 renderer.render(scene,camera)
}
init().then(()=>{reset();requestAnimationFrame(frame)})
