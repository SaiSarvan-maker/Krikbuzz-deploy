import { buildApp } from '../services/backend/src/app.ts';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

let admin, schema, databaseUrl='';
if(process.env.PG_TEST_URL) {
  admin=new pg.Pool({connectionString:process.env.PG_TEST_URL});
  schema='krikbuzz_load_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE SCHEMA '+schema);
  const url=new URL(process.env.PG_TEST_URL);
  url.searchParams.set('options','-c search_path='+schema);
  databaseUrl=url.toString();
}
const ctx=await buildApp({dbPath:':memory:',databaseUrl,simulate:false,liveFeed:false,ai:false,
  admin:null,redisUrl:null,jwtSecret:'load-test-only'});
const address=await ctx.app.listen({host:'127.0.0.1',port:0});
const lag=monitorEventLoopDelay({resolution:10});
lag.enable();
const cpuStart=process.cpuUsage();
process.send({type:'ready',address,backend:databaseUrl?'postgresql':'sqlite-memory'});
process.on('message',async message=>{
  try {
    if(message.type==='emit') {
      const ball=await ctx.book.simulate('demo',{batterRuns:1});
      process.send({type:'emitted',seq:ball.seq});
    } else if(message.type==='stats') {
      const cpu=process.cpuUsage(cpuStart);
      process.send({type:'stats',rssMiB:Math.round(process.memoryUsage().rss/1048576),
        cpuMs:Math.round((cpu.user+cpu.system)/1000),eventLoopP99Ms:Math.round(lag.percentile(99)/1e6)});
    } else if(message.type==='stop') {
      lag.disable();
      await ctx.stop();
      if(admin){await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();}
      process.disconnect();
    }
  } catch(error) { process.send?.({type:'error',error:error.message}); }
});
