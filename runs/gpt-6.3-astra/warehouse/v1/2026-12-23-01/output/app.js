'use strict'
let s=new Engine(),selected=1,speed=1,running=false,last=0,acc=0,notice=0,logged=0
const entries=Object.entries,fmt=x=>Number.isInteger(x)?x:x.toFixed(2)
const clock=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+(t%60).toFixed(2).padStart(5,'0')
const line=(label,value)=>'<div class="line">'+label+'<b>'+value+'</b></div>'
const bar=(v,col)=>'<span style="width:'+v+'%;background:'+col+'"></span>'
const stripe=a=>'<div class="track">'+a.join('')+'</div>'
const keys={seconds:'模拟时间 (秒)',total:'生成订单',done:'已完成',pending:'待分配',active:'执行中',open:'未完成',percent:'完成率 (%)',avg:'平均完成时间 (秒)',p95:'P95 完成时间 (秒)',oldest:'最长未完成等待 (秒)',rate:'近 60 秒完成量',battery:'平均电量 (%)',idle:'空闲',busy:'工作',wait:'等待',charge:'充电',bad:'故障',util:'工作占比 (%)',distance:'累计移动 (格)',empty:'空驶 (格)',waiting:'累计等待 (秒)',collisions:'碰撞次数',illegal:'非法移动',drained:'电量耗尽'}
const plots=[['吞吐量','单/分钟','#50e4c4'],['订单积压','单','#ffb657'],['机器人利用率','%','#6caaff']]
$('trends').innerHTML=plots.map(([n,u,col],i)=>'<article><div class="line"><b>'+n+'</b><span style="color:'+col+'" id="n'+(i+1)+'"></span></div><canvas id="c'+(i+1)+'"></canvas></article>').join('')
$('legend').innerHTML=entries({...colors,'货架':'#577389'}).map(([k,v])=>'<span><i style="background:'+v+'"></i>'+k+'</span>').join('')+'<span>» 出货口</span><span>ϟ 充电站</span>'
$('bot').innerHTML=s.bots.map(b=>'<option value="'+b.id+'">'+nameR(b.id)+'</option>').join('')
function setSpeed(v){
 speed=v
 $('speeds').innerHTML=[1,5,10,20].map(n=>'<button class="'+(n===v?'on':'')+'" onclick="setSpeed('+n+')">'+n+'×</button>').join('')
}
function ended(){return !s.free&&s.t===1200}
function refresh(){
 const m=s.stats(),b=s.bots[selected-1],k=state(b),o=b.o
 $('clock').textContent=clock(m.seconds)
 $('play').textContent=ended()?'查看报告':running?'Ⅱ　暂停':s.t?'▶　继续':s.free?'▶　开始实验':'▶　开始测试'
 $('step').disabled=running||ended()
 $('fast').disabled=ended()
 $('standard').className=s.free?'':'on';$('free').className=s.free?'on':''
 $('limit').hidden=$('fast').hidden=s.free;$('tools').hidden=!s.free
 $('bot').value=selected
 $('disable').textContent=(b.bad?'恢复 ':'停用 ')+nameR(b.id)
 const fields=['total','done','pending','active','open','percent','rate']
 $('kpis').innerHTML=fields.map((key,i)=>'<div><small>'+keys[key].replace(' (%)','')+'</small><b style="color:'+(['','#50e4c4','#ffbd67','#68b1ff','','#50e4c4',''][i]||'#ecf6ff')+'">'+fmt(m[key])+(i===5?'%':'')+'</b></div>').join('')
 const path=s.planner.path(b)
 $('detail').innerHTML=line('<span style="color:'+color(k)+'">● '+k+'　'+coord(b.p)+'</span>',fmt(b.e/100)+'%')+stripe([bar(b.e/100,color(k))])+
 line('当前订单',o?'#'+o.id+'　'+nameS(o.shelf)+' → D'+(o.dock+1):'—')+
 line('目标格',b.goal?coord(path.at(-1))+(path.length===1&&s.planner.field(b.goal)[b.p]===INF?' · 不可达':''):'—')+
 line('移动 / 等待',b.dist+' 格　'+b.wait/4+' 秒')+
 '<div id="path">路径　'+path.map(coord).join(' → ')+'</div>'
 const cats=['idle','busy','wait','charge','bad'],cols=['#9cb8d3','#50e4c4','#ffb657','#ac93ff','#ff6174']
 $('fleet').innerHTML=line('平均电量',fmt(m.battery)+'%')+stripe(cats.map((key,i)=>bar(m[key]*2,cols[i])))+
 '<div class="row">'+cats.map((key,i)=>'<span><strong style="color:'+cols[i]+'">'+m[key]+'</strong>'+keys[key]+'</span>').join('')+'</div>'
 $('metrics').innerHTML=['avg','p95','oldest','distance','empty','waiting'].map(key=>line(keys[key],fmt(m[key]))).join('')+line('碰撞 / 非法移动 / 电量耗尽',[m.collisions,m.illegal,m.drained].join('　/　'))
 if(logged!==s.events.length){
  logged=s.events.length;notice=performance.now()+3200
  $('count').textContent=logged+' 条'
  $('events').innerHTML=s.events.slice().reverse().map(e=>'<div><time>'+clock(e.time)+'</time>'+e.msg+'</div>').join('')
 }
 plots.forEach(([,u,col],i)=>{$('n'+(i+1)).textContent=[m.rate,m.open,m.util][i]+' '+u;chart(i+1,col)})
}
function report(){
 $('summary').innerHTML=entries(s.stats()).map(([k,v])=>line(keys[k],fmt(v))).join('')
 $('report').showModal()
}
function restart(free){
 running=false;acc=0;s=new Engine(free);selected=1;edit=false;logged=-1
 $('wall').className='';floor.style.cursor='grab';changeZoom(1);refresh()
}
function finish(){
 running=false;acc=0;refresh();draw();if(ended())report()
}
$('standard').onclick=()=>{if(s.free)restart(false)}
$('free').onclick=()=>{if(!s.free)restart(true)}
$('play').onclick=()=>{
 if(ended())return report()
 running=!running;last=performance.now()
 if(!running){acc=0;draw()}else for(const b of s.bots)b.last=b.p
 refresh()
}
$('step').onclick=()=>{s.step();finish()}
$('reset').onclick=()=>restart(s.free)
$('fast').onclick=()=>{if(s.free)return;while(s.step()){}finish()}
$('wall').onclick=()=>{edit=!edit;$('wall').className=edit?'on':'';floor.style.cursor=edit?'crosshair':'grab'}
$('add').onclick=()=>{if(s.free){s.add(10);s.log('手动新增 10 单');refresh()}}
$('disable').onclick=()=>{if(s.free){s.fault(s.bots[selected-1]);refresh();draw()}}
$('bot').onchange=e=>{selected=+e.target.value;refresh();draw()}
$('plus').onclick=()=>changeZoom(zoom*1.25)
$('minus').onclick=()=>changeZoom(zoom*.8)
$('fit').onclick=()=>changeZoom(1)
for(const id of ['paths','heat','grid'])$(id).onchange=()=>draw()
$('save').onclick=$('export').onclick=()=>{
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([JSON.stringify(s.export())],{type:'application/json'}))
 a.download='warehouse-'+s.t+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function frame(now){
 if(running){
  acc+=Math.max(0,now-last)*speed;last=now
  let changed=false
  while(acc>=250&&!ended()){s.step();acc-=250;changed=true}
  if(ended())finish()
  else{if(changed)refresh();draw(acc/250)}
 }
 const alert=notice>now&&s.events.length&&!ended()
 const status=alert?'◆ '+s.events.at(-1).msg:'● '+(ended()?'测试完成':running?'运行中':s.t?'已暂停':'就绪')
 if($('status').textContent!==status){$('status').textContent=status;$('status').className=alert?'alert':''}
 requestAnimationFrame(frame)
}
window.onresize=()=>{refresh();draw()}
setSpeed(1);refresh();draw();requestAnimationFrame(frame)
