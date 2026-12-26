import { loadEnv } from '../services/backend/src/config.ts';
import { buildApp } from '../services/backend/src/app.ts';
import { SportradarFeed, radarBall } from '../services/backend/src/sportradar.ts';
import { sourceCommentaryFor } from '../services/backend/src/ai.ts';
import { WebSocket } from 'ws';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

loadEnv();
const args=process.argv.slice(2);
const value=(name,fallback)=>args.find(a=>a.startsWith(name+'='))?.slice(name.length+1)??fallback;
const verify=args.includes('--verify');
const matchId=value('--match','sr:match:58145219');
const interval=Number(value('--interval',verify?'30':'2500'));
const pauseAt=Number(value('--pause-at','0'));
const pauseMs=Number(value('--pause-ms','2000'));
const port=Number(value('--port','3002'));
const key=process.env.SPORTRADAR_API_KEY||process.env.SPORT_TRADER_CRICKETER_API;
const level=process.env.SPORTRADAR_ACCESS_LEVEL||'t';
if(!key||!['t','p'].includes(level)||!/^sr:match:\d+$/.test(matchId)||
  !Number.isFinite(interval)||interval<0||!Number.isFinite(pauseMs)||pauseMs<0)
  throw Error('Invalid replay configuration');
const cacheDir=fileURLToPath(new URL('../data/replay-cache/',import.meta.url));
const cacheFile=cacheDir+'/'+level+'-'+matchId.split(':').at(-1)+'.json';
let body;
try { body=JSON.parse(await readFile(cacheFile,'utf8')); } catch {}
if(!body) {
  const response=await fetch('https://api.sportradar.com/cricket-'+level+'2/en/matches/'+matchId+'/timeline.json',{
    headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(20000)
  });
  if(!response.ok)throw Error('Sportradar HTTP '+response.status);
  body=await response.json();
  await mkdir(cacheDir,{recursive:true});
  await writeFile(cacheFile,JSON.stringify(body));
}
const event={...body.sport_event,replay:true};
if(!event.id||event.competitors?.length!==2)throw Error('Invalid match data');
const events=(body.timeline??[]).filter(e=>radarBall(e,'replay',1,''));
if(!events.length)throw Error('No usable deliveries');
const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,
  ai:args.includes('--ai'),admin:null,redisUrl:null});
const feed=new SportradarFeed(ctx.book.db,(id,m)=>ctx.hub.emit(id,m),key,level,args.includes('--ai'));
const id='sr-'+matchId.split(':').at(-1);
const counts=new Map();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let stopped=false;
const stop=()=>{stopped=true};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
function snapshot(e,index) {
  const b=radarBall(e,id,index,'');
  let s=counts.get(e.inning);
  if(!s){s={runs:0,wickets:0,legal:0,batters:new Map(),bowlers:new Map()};counts.set(e.inning,s)}
  s.runs+=b.totalRuns??0;s.wickets+=b.wicket?1:0;s.legal+=b.legal?1:0;
  const batter=s.batters.get(b.batter)??{id:e.batting_params?.striker?.id??b.batter,name:b.batter,statistics:{runs:0,balls_faced:0,fours:0,sixes:0}};
  batter.statistics.runs+=b.batterRuns;batter.statistics.balls_faced+=b.legal?1:0;
  batter.statistics.fours+=b.batterRuns===4?1:0;batter.statistics.sixes+=b.batterRuns===6?1:0;
  if(b.batter)s.batters.set(b.batter,batter);
  const bowler=s.bowlers.get(b.bowler)??{id:e.bowling_params?.bowler?.id??b.bowler,name:b.bowler,
    statistics:{overs_bowled:0,conceded_runs:0,wickets:0,legal:0}};
  bowler.statistics.legal+=b.legal?1:0;
  bowler.statistics.overs_bowled=Number(Math.floor(bowler.statistics.legal/6)+'.'+bowler.statistics.legal%6);
  bowler.statistics.conceded_runs+=b.outcome==='B'||b.outcome==='LB'?0:b.totalRuns??0;
  bowler.statistics.wickets+=b.wicket&&b.wicket.kind!=='run_out'&&b.wicket.kind!=='run-out'?1:0;
  if(b.bowler)s.bowlers.set(b.bowler,bowler);
  const innings=(body.statistics?.innings??[]).filter(i=>counts.has(i.number)).map(i=>{
    const c=counts.get(i.number);
    return {...i,teams:event.competitors.map(t=>({id:t.id,name:t.name,statistics:{
      batting:{players:t.id===i.batting_team?[...c.batters.values()]:[]},
      bowling:{players:t.id===i.bowling_team?[...c.bowlers.values()]:[]}}}))};
  });
  const periods=innings.map(i=>{
    const c=counts.get(i.number),home=i.batting_team===event.competitors[0].id;
    return {number:i.number,...(home?{home_score:c.runs,home_wickets:c.wickets}:{away_score:c.runs,away_wickets:c.wickets})};
  });
  return {sport_event_status:{status:'live',match_result_text:'Historical replay',current_inning:e.inning,
    display_score:s.runs+'/'+s.wickets,display_overs:Number(Math.floor(s.legal/6)+'.'+s.legal%6),
    run_rate:s.legal?Math.round(s.runs*600/s.legal)/100:0,period_scores:periods},
    statistics:{innings},timeline:[e]};
}
const sockets=[];
const sentAt=new Map();
let maxLatency=0;
function connect(since=0) {
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(address.replace('http:','ws:')+'/ws?matchId='+id+'&since='+since);
    const client={ws,seq:since,balls:[],ready:false};
    sockets.push(client);
    const timeout=setTimeout(()=>reject(Error('Replay connection timed out')),10000);
    ws.on('error',reject);
    ws.on('message',raw=>{
      const m=JSON.parse(raw.toString());
      if(m.type==='ball'){
        client.seq=m.seq;client.balls.push(m.seq);
        if(client.ready&&sentAt.has(m.seq))maxLatency=Math.max(maxLatency,Date.now()-sentAt.get(m.seq));
      }
      if(m.type==='source-live'){client.ready=true;clearTimeout(timeout);resolve(client)}
    });
  });
}
let address;
try {
  await feed.store(event,snapshot(events[0],1));
  if(args.includes('--ai-check')) {
    const line=await sourceCommentaryFor(radarBall(events[0],id,1,''),true,true);
    console.log('AI commentary: '+(line.source==='model'?'PASS':'FALLBACK '+(line.reason??'')));
    if(line.source!=='model')process.exitCode=1;
  }
  address=await ctx.app.listen({host:'127.0.0.1',port:verify?0:port});
  console.log('Historical replay: '+address+'/?match='+id+' ('+events.length+' deliveries)');
  let clients=[];
  if(verify) {
    clients=await Promise.all(Array.from({length:50},()=>connect()));
    const signup=await fetch(address+'/api/auth/signup',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:'replay@test.invalid',password:'replay-test-password',name:'Replay Fan'})});
    const user=await signup.json();
    const headers={'content-type':'application/json',authorization:'Bearer '+user.token};
    const chat=await fetch(address+'/api/matches/'+id+'/chat',{method:'POST',headers,body:JSON.stringify({text:'Replay test'})});
    if(!chat.ok)throw Error('Chat failed');
    const ask=await fetch(address+'/api/matches/'+id+'/ask',{method:'POST',headers,body:JSON.stringify({question:'What is the score?'})});
    if(!ask.ok||!(await ask.json()).answer)throw Error('Ask failed');
    const detail=await (await fetch(address+'/api/matches/'+id)).json();
    if(detail.openPrediction) {
      const pred=await fetch(address+'/api/matches/'+id+'/predictions',{method:'POST',headers,
        body:JSON.stringify({...detail.openPrediction,bucket:'6-10'})});
      if(!pred.ok)throw Error('Prediction failed');
    }
  }
  let disconnected;
  for(let i=1;i<events.length&&!stopped;i++) {
    if(i===pauseAt)await sleep(pauseMs);
    await sleep(interval);
    if(stopped)break;
    sentAt.set(i+1,Date.now());
    await feed.store(event,snapshot(events[i],i+1));
    if(verify&&i===4){disconnected=clients[0];disconnected.ws.close()}
    if(verify&&i===9){clients[0]=await connect(disconnected.seq)}
  }
  if(verify) {
    await sleep(300);
    const total=(await feed.balls(id,0,100000)).length;
    const ordered=clients.every(c=>c.seq===total);
    const recovered=clients[0].balls[0]===disconnected.seq+1;
    const scoresMatch=(body.sport_event_status?.period_scores??[]).every(p=>{
      const inning=body.statistics?.innings?.find(i=>i.number===p.number);
      const count=counts.get(p.number);
      const home=inning?.batting_team===event.competitors[0].id;
      const expected=home?p.home_score:p.away_score;
      return expected==null||count?.runs===expected;
    });
    const board=await (await fetch(address+'/api/matches/'+id+'/leaderboard')).json();
    console.log(JSON.stringify({clients:50,deliveries:total,allCaughtUp:ordered,reconnectRecovered:recovered,
      maxObservedFanoutMs:maxLatency,scoresMatch,chatAndAsk:true,predictionPoints:board.leaderboard?.[0]?.points??null}));
    if(!ordered||!recovered||!scoresMatch||maxLatency>=1000)process.exitCode=1;
  } else if(!stopped) {
    console.log('Replay finished. Press Ctrl+C to close the local server.');
    while(!stopped)await sleep(500);
  }
} finally {
  for(const c of sockets)c.ws.close();
  await ctx.stop();
}
