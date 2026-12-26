import { loadEnv } from '../services/backend/src/config.ts';
import { buildApp } from '../services/backend/src/app.ts';
import { SportradarFeed } from '../services/backend/src/sportradar.ts';
import { WebSocket } from 'ws';

loadEnv();
const key=process.env.SPORTRADAR_API_KEY||process.env.SPORT_TRADER_CRICKETER_API;
const level=process.env.SPORTRADAR_ACCESS_LEVEL||'t';
const id=process.argv[2]||'sr:match:58145219';
if(!key||!['t','p'].includes(level)||!/^sr:match:\d+$/.test(id))throw Error('Invalid configuration');
async function request(path){
  const r=await fetch('https://api.sportradar.com/cricket-'+level+'2/en/'+path+'.json',{
    headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(20000)
  });
  if(!r.ok)throw Error('Sportradar HTTP '+r.status);
  return r.json();
}
const schedule=await request('schedules/live/schedule');
const body=await request('matches/'+id+'/timeline');
const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,admin:null,redisUrl:null});
try{
  const feed=new SportradarFeed(ctx.book.db,()=>{},key,level);
  await feed.store(body.sport_event,body);
  const localId='sr-'+id.split(':').at(-1);
  const balls=await feed.balls(localId,0);
  const cards=await feed.scorecard(localId);
  const address=await ctx.app.listen({host:'127.0.0.1',port:0});
  const replay=await new Promise((resolve,reject)=>{
    const ws=new WebSocket(address.replace('http:','ws:')+'/ws?matchId='+localId+'&since=0');
    const seq=[];const timer=setTimeout(()=>{ws.close();reject(Error('Replay timeout'))},10000);
    ws.on('error',reject);
    ws.on('message',raw=>{
      const m=JSON.parse(raw.toString());
      if(m.type==='ball'&&m.source==='live')seq.push(m.seq);
      if(m.type==='source-live'){clearTimeout(timer);ws.close();resolve(seq)}
    });
  });
  const ordered=replay.length===balls.length&&replay.every((n,i)=>n===i+1);
  const totals=cards.map(c=>({innings:c.innings,score:c.runs,wickets:c.wickets,
    observedRuns:balls.filter(b=>b.innings===c.innings).reduce((n,b)=>n+(b.totalRuns??0),0)}));
  console.log(JSON.stringify({authenticated:true,scheduled:schedule.sport_events?.length,
    live:schedule.sport_events?.filter(e=>e.status==='live').length,historicalMatch:id,
    storedBalls:balls.length,scorecards:cards.length,orderedReplay:ordered,totals}));
  if(!ordered||!balls.length||!cards.length)process.exitCode=1;
}finally{await ctx.stop();}
