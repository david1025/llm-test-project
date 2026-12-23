const {SimulationEngine,verifyRun}=require('./engine.cjs'); const fs=require('fs'); const crypto=require('crypto');
const hashes=[];
for(const speed of [1,5,10,20]){
 const e=new SimulationEngine({mode:'stress'}); e.speed=speed;
 const t=performance.now();e.runFast(); const elapsed=performance.now()-t;
 const bundle=e.exportBundleJSON(); const b=JSON.parse(bundle);
 const hash=crypto.createHash('sha256').update(JSON.stringify([b.orders,b.trace,b.events])).digest('hex');
 hashes.push({speed,elapsed,hash,verify:verifyRun(e),metrics:b.report.metrics});
 if(speed===1){fs.writeFileSync('kimi-run.json',bundle);fs.writeFileSync('kimi-orders.csv',e.exportOrdersCSV());fs.writeFileSync('kimi-trace.csv',e.exportTraceCSV());fs.writeFileSync('kimi-events.csv',e.exportEventsCSV());}
 console.log(JSON.stringify(hashes.at(-1)));
}
fs.writeFileSync('kimi-engine-runs.json',JSON.stringify(hashes,null,2));
