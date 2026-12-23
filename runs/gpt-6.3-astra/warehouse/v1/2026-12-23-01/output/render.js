'use strict'
const $=id=>document.getElementById(id),floor=$('floor')
const colors={'空闲':'#9cb8d3','前往取货':'#57aaff','运输':'#49e2c4','等待':'#ffb657','充电':'#ac93ff','故障':'#ff6174'}
const color=k=>colors[k]||colors[k==='取货'?'前往取货':k==='前往充电'?'充电':'运输']
const coord=i=>'('+X(i)+','+Y(i)+')'
let zoom=1,dx=0,dy=0,unit,ox,oy,drag,edit=false
function canvas(el){
 const w=el.clientWidth,h=el.clientHeight,r=devicePixelRatio
 if(el.width!==Math.round(w*r)||el.height!==Math.round(h*r)){el.width=Math.round(w*r);el.height=Math.round(h*r)}
 const c=el.getContext('2d');c.setTransform(r,0,0,r,0,0);c.clearRect(0,0,w,h)
 return [c,w,h]
}
function draw(f=1){
 const [c,w,h]=canvas(floor),u=unit=Math.min(w/62,h/32)*zoom
 ox=(w-60*u)/2+dx;oy=(h-30*u)/2+dy
 c.translate(ox,oy);c.scale(u,u)
 function rect(x,y,a,b,col,r=0){
  c.fillStyle=col
  if(!r)c.fillRect(x,y,a,b)
  else{c.beginPath();c.roundRect(x,y,a,b,r);c.fill()}
 }
 function label(str,x,y,col,size=.52){
  c.font='bold '+size+'px monospace';c.textAlign='center';c.textBaseline='middle';c.fillStyle=col;c.fillText(str,x,y)
 }
 rect(0,0,60,30,'#101f2c')
 for(const y of [4,9,14,19,24])rect(4,y-1,50,3,'#142635')
 rect(57,2,3,24,'#103039');rect(2,27,58,3,'#201f39')
 if($('grid').checked){
  for(let x=0;x<=60;x++)rect(x,0,1/u,30,x%5?'#203344':'#2b4355')
  for(let y=0;y<=30;y++)rect(0,y,60,1/u,y%5?'#203344':'#2b4355')
 }
 for(let x=0;x<60;x+=5)label(x,x+.5,-.46,'#7792a9')
 for(let y=0;y<30;y+=5)label(y,-.62,y+.5,'#7792a9')
 for(const i of racks){
  const x=X(i),y=Y(i)
  rect(x+.045,y+.03,.91,.94,'#577389',.1)
  rect(x+.12,y+.15,.76,.71,'#2b4055',.055)
  rect(x+.19,y+.23,.62,.48,'#405c75',.03)
  rect(x+.12,y+.08,.76,.07,'#89a9be')
  rect(x+.45,y+.23,.1,.48,'#536f86')
  if(u>35)label(nameS(racks.indexOf(i)+1),x+.5,y+.5,'white',.32)
 }
 for(const i of [...s.walls,...s.closed]){
  rect(X(i),Y(i),1,1,'#712e39');label('╱',X(i)+.5,Y(i)+.5,'#f77577',.9)
 }
 for(const [k,i] of ports.entries()){
  rect(58,Y(i),1,1,'#47dabe',.14);label('»',58.5,Y(i)+.46,'#0c3441',.96);label('D'+(k+1),59.52,Y(i)+.5,'#63dfce',.5)
 }
 for(const i of plugs){
  rect(X(i),28,1,1,'#ab94fa',.17);label('ϟ',X(i)+.5,28.53,'#221f37',.95)
 }
 if($('heat').checked)s.heat.forEach((v,i)=>{if(v)rect(X(i),Y(i),1,1,'rgba(255,83,39,'+Math.min(.85,.12+Math.log(v+1)/6)+')')})
 for(const b of s.bots)if($('paths').checked){
  c.strokeStyle=color(state(b));c.globalAlpha=b.id===selected?.95:.4;c.lineWidth=.11;c.setLineDash([.29,.15]);c.beginPath()
  for(const j of s.planner.path(b))c.lineTo(X(j)+.5,Y(j)+.5)
  c.stroke();c.globalAlpha=1;c.setLineDash([])
 }
 for(const b of s.bots){
  const a=b.last??b.p,x=X(a)*(1-f)+X(b.p)*f+.5,y=Y(a)*(1-f)+Y(b.p)*f+.5,k=state(b)
  b.screen=[x,y]
  c.save();c.translate(x,y)
  if(b.id===selected){c.strokeStyle='white';c.lineWidth=.075;c.beginPath();c.arc(0,0,.61,0,Math.PI*2);c.stroke()}
  c.rotate(({1:0,60:1,'-1':2,'-60':3})[b.dir]*Math.PI/2)
  rect(-.4,-.44,.8,.88,'#050e17',.15)
  rect(-.39,-.37,.78,.74,color(k),.13)
  rect(-.28,-.25,.38,.5,'#112939',.07)
  if(b.loaded)rect(-.245,-.19,.3,.38,'#ffdf8a',.03)
  c.fillStyle="#051727";c.beginPath();c.moveTo(.15,-.2);c.lineTo(.35,0);c.lineTo(.15,.2);c.fill()
  c.restore()
  if(b.bad)label('×',x,y,'white',.85)
  if(u>=33||b.id===selected)label(nameR(b.id),x,y-.86,'#efffff',.47)
 }
}
function changeZoom(z,x=floor.clientWidth/2,y=floor.clientHeight/2){
 const v=Math.min(5,Math.max(1,z)),a=x-floor.clientWidth/2,b=y-floor.clientHeight/2
 dx=v===1?0:a-(a-dx)*v/zoom;dy=v===1?0:b-(b-dy)*v/zoom;zoom=v;draw()
}
floor.onwheel=e=>{e.preventDefault();changeZoom(zoom*(e.deltaY>0?.8:1.25),e.offsetX,e.offsetY)}
floor.onpointerdown=e=>{drag=[e.offsetX,e.offsetY,dx,dy];floor.setPointerCapture(e.pointerId)}
floor.onpointermove=e=>{
 if(!drag)return
 dx=drag[2]+e.offsetX-drag[0];dy=drag[3]+e.offsetY-drag[1];draw()
}
floor.onpointercancel=()=>drag=null
floor.onpointerup=e=>{
 if(!drag)return
 const moved=Math.hypot(dx-drag[2],dy-drag[3]);drag=null;if(moved>4)return
 const x=(e.offsetX-ox)/unit,y=(e.offsetY-oy)/unit,i=Math.floor(y)*60+Math.floor(x)
 if(x<0||x>=60||y<0||y>=30)return
 const bot=s.bots.find(b=>Math.hypot(b.screen[0]-x,b.screen[1]-y)<.52)
 if(s.free&&edit){
  if(s.walls.delete(i))s.log('移除障碍 '+coord(i))
  else if(!s.bots.some(b=>b.p===i)&&![...racks,...ports,...plugs].includes(i)){s.walls.add(i);s.log('添加障碍 '+coord(i))}
  else s.log('请选择空白通道')
  s.planner=new Planner(s)
 }else if(bot)selected=bot.id
 refresh();draw()
}
function chart(k,col){
 const [c,w,h]=canvas($('c'+k)),a=s.series,max=k===3?100:Math.max(10,...a.map(r=>r[k])),end=Math.max(300,s.t/4)
 c.font='11px monospace';c.fillStyle='#89a1b6'
 for(let i=0;i<=2;i++){
  const y=8+(h-29)*i/2;c.fillText(Math.round(max*(1-i/2)),0,y+4)
  c.fillRect(30,y,w-42,.28)
 }
 for(let i=0;i<=5;i++)c.fillText(Math.round(end*i/5)+'s',24+(w-58)*i/5,h-2)
 c.beginPath();c.strokeStyle=col;c.lineWidth=2
 let x=30
 for(const r of a){x=30+(w-42)*r[0]/end;c.lineTo(x,8+(h-29)*(1-r[k]/max))}
 c.stroke();c.lineTo(x,h-21);c.lineTo(30,h-21)
 const grad=c.createLinearGradient(0,0,0,h);grad.addColorStop(0,col+'55');grad.addColorStop(1,col+'00');c.fillStyle=grad;c.fill()
}
