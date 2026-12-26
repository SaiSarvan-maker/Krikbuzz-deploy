import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { radarBall, SportradarFeed } from '../src/sportradar.js';

const event={id:'sr:match:123',competitors:[
  {id:'sr:competitor:1',name:'India',qualifier:'home'},
  {id:'sr:competitor:2',name:'England',qualifier:'away'}
]};
const delivery=(id:number,over:string,time:string,runs:number,extra?:string,conceded=0)=>({
  id,type:'ball',inning:1,display_overs:over,time,
  batting_params:{striker:{id:'p1',name:'Batter'},runs_scored:runs},
  bowling_params:{bowler:{id:'p2',name:'Bowler'},extra_runs_type:extra,extra_runs_conceded:conceded}
});

test('Sportradar delivery normalization distinguishes extras and legal balls',()=>{
  const base=delivery(1,'0.1','2026-01-01T12:00:00Z',4);
  assert.equal(radarBall({...base,type:'boundary'},'sr-123',1,'IND')?.batterRuns,4);
  const wide=radarBall({...base,batting_params:{...base.batting_params,runs_scored:2},
    bowling_params:{...base.bowling_params,extra_runs_type:'wide',extra_runs_conceded:2}},'sr-123',2,'IND')!;
  assert.deepEqual([wide.outcome,wide.batterRuns,wide.totalRuns,wide.legal],['WD',0,2,false]);
  const noBall=radarBall({...base,batting_params:{...base.batting_params,runs_scored:5},
    bowling_params:{...base.bowling_params,extra_runs_type:'no_ball',extra_runs_conceded:1}},'sr-123',3,'IND')!;
  assert.deepEqual([noBall.outcome,noBall.batterRuns,noBall.legal],['NB',4,false]);
  const bye=radarBall({...base,batting_params:{...base.batting_params,runs_scored:2},
    bowling_params:{...base.bowling_params,extra_runs_type:'bye',extra_runs_conceded:2}},'sr-123',4,'IND')!;
  assert.deepEqual([bye.outcome,bye.batterRuns,bye.legal],['B',0,true]);
  assert.equal(radarBall({...base,type:'over_end'},'sr-123',5,'IND'),null);
});

test('Sportradar ingestion deduplicates provider IDs and appends ordered deliveries',async()=>{
  const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,admin:null,redisUrl:null});
  const published:Array<{type:string;seq?:number}>=[];
  const feed=new SportradarFeed(ctx.book.db,(_id,m)=>published.push(m as {type:string;seq?:number}),'test');
  const timeline=[delivery(11,'0.1','2026-01-01T12:00:00Z',4),delivery(12,'0.2','2026-01-01T12:00:10Z',1)];
  const body={sport_event_status:{current_inning:1,display_score:'5/0',display_overs:0.2},
    statistics:{innings:[{number:1,batting_team:'sr:competitor:1',bowling_team:'sr:competitor:2',
      teams:[{id:'sr:competitor:1',name:'India',statistics:{batting:{players:[
        {id:'p1',name:'Batter',statistics:{runs:5,balls_faced:2}}
      ]}}}]}]},timeline};
  try {
    await feed.store(event,body);
    await feed.store(event,body);
    assert.deepEqual((await feed.balls('sr-123',0)).map(b=>b.seq),[1,2]);
    timeline.push(delivery(13,'0.3','2026-01-01T12:00:20Z',0));
    await feed.store(event,body);
    assert.deepEqual((await feed.balls('sr-123',2)).map(b=>b.seq),[3]);
    assert.deepEqual(published.filter(m=>m.type==='source-ball').map(m=>m.seq),[3]);
    timeline[0]=delivery(11,'0.1','2026-01-01T12:00:00Z',6);
    timeline.splice(1,0,delivery(14,'0.1','2026-01-01T12:00:05Z',1));
    await feed.store(event,body);
    const revised=await feed.balls('sr-123',0);
    assert.equal(revised[0].batterRuns,6);
    assert.equal(revised[3].seq,4);
    assert.ok(published.some(m=>m.type==='source-correction'));
    assert.equal((await feed.scorecard('sr-123'))[0].batters[0].runs,5);
  } finally { await ctx.stop(); }
});

test('Sportradar successful empty live schedule reports no live matches',async()=>{
  const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,admin:null,redisUrl:null});
  const calls:string[]=[];
  const request=(async(input:RequestInfo|URL)=>{
    calls.push(String(input));
    return new Response(JSON.stringify({sport_events:[]}),{status:200,headers:{'content-type':'application/json'}});
  }) as typeof fetch;
  const feed=new SportradarFeed(ctx.book.db,()=>{},'test','t',false,request);
  try {
    await feed.start();
    for(let i=0;i<50;i++) {const state=await feed.list();if(state.checkedAt)break;await new Promise(r=>setTimeout(r,10));}
    const result=await feed.list();
    assert.equal(result.provider,'Sportradar');
    assert.ok(result.checkedAt);
    assert.equal(result.error,null);
    assert.deepEqual(result.matches,[]);
    assert.equal(calls.length,1);
    assert.match(calls[0],/schedules\/live\/schedule\.json$/);
  } finally {await feed.stop();await ctx.stop();}
});

test('Sportradar HTTP 429 is surfaced as a provider limit error, not an empty schedule',async()=>{
  const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,admin:null,redisUrl:null});
  const request=(async()=>new Response(JSON.stringify({message:'Too Many Requests'}),{status:429})) as typeof fetch;
  const feed=new SportradarFeed(ctx.book.db,()=>{},'test','t',false,request);
  try {
    await feed.start();
    let result=await feed.list();
    for(let i=0;i<50&&result.error===null;i++){await new Promise(r=>setTimeout(r,10));result=await feed.list();}
    assert.equal(result.error,'Sportradar HTTP 429');
    assert.equal(result.checkedAt,null);
    assert.deepEqual(result.matches,[]);
  } finally {await feed.stop();await ctx.stop();}
});

test('recorded completed Sportradar timeline is replayable but never listed as live',async()=>{
  const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,admin:null,redisUrl:null});
  const feed=new SportradarFeed(ctx.book.db,()=>{},'test');
  const timeline=[delivery(21,'0.1','2026-01-01T12:00:01Z',4),delivery(22,'0.2','2026-01-01T12:00:02Z',1),
    delivery(23,'0.3','2026-01-01T12:00:03Z',0),delivery(24,'0.4','2026-01-01T12:00:04Z',2),
    delivery(25,'0.5','2026-01-01T12:00:05Z',1),delivery(26,'0.6','2026-01-01T12:00:06Z',6)];
  const body={sport_event:event,sport_event_status:{status:'closed',current_inning:1,display_score:'14/0',display_overs:1,
    period_scores:[{number:1,home_score:14,home_wickets:0}]},
    statistics:{innings:[{number:1,batting_team:'sr:competitor:1',bowling_team:'sr:competitor:2',teams:[]}]},timeline};
  try {
    await feed.store({...event,replay:true},body);
    const id='sr-123';
    const cards=await feed.scorecard(id);
    const balls=await feed.balls(id,0);
    assert.equal((await feed.list()).matches.some(m=>m.id===id),false);
    assert.equal((await feed.get(id))?.info.state,'Complete');
    assert.equal(cards[0].runs,14);
    assert.deepEqual(balls.map(b=>b.seq),[1,2,3,4,5,6]);
    assert.equal(balls.reduce((n,b)=>n+(b.totalRuns??0),0),14);
  } finally {await ctx.stop();}
});
