const fs=require('node:fs')
const Engine=new Function(['planner','dispatch','engine'].map(k=>fs.readFileSync(__dirname+'/'+k+'.js','utf8')).join('\n')+'\nreturn Engine')()
const s=new Engine()
console.time('run')
while(s.step()){}
console.timeEnd('run')
console.log(s.stats(),s.bots.map(b=>b.wait).sort((a,b)=>b-a).slice(0,6))
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(s.export()))
