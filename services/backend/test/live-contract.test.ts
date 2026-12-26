import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.js';
import { SportradarFeed } from '../src/sportradar.js';

const match={id:'sr:match:987',competitors:[
  {id:'sr:competitor:1',name:'Harbour XI',qualifier:'home'},
  {id:'sr:competitor:2',name:'Ridge XI',qualifier:'away'}
]};
const ball=(id:number,metric:number,runs:number,time:number)=>({
  id,type:'ball',inning:1,display_overs:String(metric),time:new Date(time).toISOString(),
  batting_params:{striker:{id:'b1',name:'Opener'},runs_scored:runs},
  bowling_params:{bowler:{id:'p1',name:'Pacer'},extra_runs_conceded:0}
});
test('live matches satisfy the common API and ordered WebSocket contract',async()=>{
  const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,admin:null,redisUrl:null});
  const feed=new SportradarFeed(ctx.book.db,(id,message)=>ctx.hub.emit(id,message),'fixture','t');
  const initial=ball(1,0.1,1,Date.UTC(2026,0,1));
  const stats={innings:[{number:1,batting_team:'sr:competitor:1',bowling_team:'sr:competitor:2',teams:[
    {id:'sr:competitor:1',name:'Harbour XI',statistics:{batting:{players:[{id:'b1',name:'Opener',statistics:{runs:1,balls_faced:1}}]}}},
    {id:'sr:competitor:2',name:'Ridge XI',statistics:{bowling:{players:[{id:'p1',name:'Pacer',statistics:{overs_bowled:0,wickets:0}}]}}}
  ]}]};
  const save=async(events:any[],overs:number,score:number)=>{
    await feed.store(match,{sport_event_status:{status:'live',current_inning:1,display_score:score+'/0',display_overs:overs,
      period_scores:[{number:1,home_score:score,home_wickets:0}]},statistics:stats,timeline:events});
  };
  try {
    await save([initial],0.1,1);
    await ctx.app.listen({host:'127.0.0.1',port:0});
    const addr=ctx.app.server.address() as {port:number};
    const base='http://127.0.0.1:'+addr.port;
    const list=await (await fetch(base+'/api/matches')).json() as any;
    assert.ok(list.matches.some((m:any)=>m.id==='sr-987'));
    const detail=await (await fetch(base+'/api/matches/sr-987')).json() as any;
    assert.deepEqual(detail.openPrediction,{innings:1,over:2});
    const replay=await (await fetch(base+'/api/matches/sr-987/balls?since=0')).json() as any;
    assert.equal(replay.balls[0].type,'ball');assert.equal(replay.balls[0].source,'live');
    const fan=await (await fetch(base+'/api/auth/signup',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:'live@test.invalid',password:'long-test-pass',name:'Live Fan'})})).json() as any;
    const prediction=await fetch(base+'/api/matches/sr-987/predictions',{method:'POST',
      headers:{'content-type':'application/json',authorization:'Bearer '+fan.token},
      body:JSON.stringify({...detail.openPrediction,bucket:'6-10'})});
    assert.equal(prediction.status,200);
    const chat=await fetch(base+'/api/matches/sr-987/chat',{method:'POST',
      headers:{'content-type':'application/json',authorization:'Bearer '+fan.token},body:JSON.stringify({text:'Come on Harbour XI'})});
    assert.equal(chat.status,200);
    assert.equal((await (await fetch(base+'/api/matches/sr-987/chat')).json() as any).messages.length,1);
    const overTwo=[1,2,0,1,2,0].map((runs,index)=>ball(index+2,1+(index+1)/10,runs,Date.UTC(2026,0,1)+(index+2)*1000));
    const sockets=Array.from({length:50},()=>new WebSocket('ws://127.0.0.1:'+addr.port+'/ws?matchId=sr-987&since=0'));
    const received=sockets.map(ws=>new Promise<number>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('live broadcast timeout')),4000);
      ws.on('error',reject);ws.on('message',raw=>{const f=JSON.parse(raw.toString());
        if(f.type==='ball'&&f.seq===2){clearTimeout(timeout);resolve(Date.now())}
      });
    }));
    await Promise.all(sockets.map(ws=>new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('live replay timeout')),4000);
      ws.on('error',reject);ws.on('message',raw=>{if(JSON.parse(raw.toString()).type==='source-live'){clearTimeout(timeout);resolve()}});
    })));
    const started=Date.now();
    await save([initial,...overTwo],2,7);
    const times=await Promise.all(received);
    assert.ok(times.every(time=>time-started<1000));
    const leaderboard=await (await fetch(base+'/api/matches/sr-987/leaderboard')).json() as any;
    assert.equal(leaderboard.leaderboard[0].points,10);
    overTwo[0].batting_params.runs_scored=6;
    await save([initial,...overTwo],2,12);
    const corrected=await (await fetch(base+'/api/matches/sr-987/leaderboard')).json() as any;
    assert.equal(corrected.leaderboard[0].points,3);
    const next=ball(8,2.1,4,Date.UTC(2026,0,1)+9000);
    await save([initial,...overTwo,next],2.1,11);
    for(const ws of sockets)ws.close();
  } finally {await ctx.stop()}
});
