import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.js';
import { CricbuzzFeed } from '../src/cricbuzz.js';

test('PostgreSQL persists users, predictions, chat and ordered balls across restart', {
  skip: !process.env.PG_TEST_URL
}, async()=>{
  const url=new URL(process.env.PG_TEST_URL!);
  const schema='krikbuzz_test_'+randomUUID().replaceAll('-','');
  const admin=new pg.Pool({connectionString:url.toString()});
  await admin.query('CREATE SCHEMA '+schema);
  url.searchParams.set('options','-c search_path='+schema);
  const options={databaseUrl:url.toString(),dbPath:':memory:',simulate:false,liveFeed:false,ai:false,
    redisUrl:null,admin:{email:'referee@test.invalid',password:'test-password',name:'Referee'},jwtSecret:'test-secret'};
  let ctx:Awaited<ReturnType<typeof buildApp>>|undefined;
  try {
    ctx=await buildApp(options);
    const address=await ctx.app.listen({host:'127.0.0.1',port:0});
    const post=async(path:string,body:unknown,token='')=>{
      const r=await fetch(address+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)});
      return {status:r.status,body:await r.json() as any};
    };
    const fan=await post('/api/auth/signup',{email:'fan@test.invalid',password:'test-password',name:'Fan'});
    assert.equal(fan.status,200);
    assert.equal((await post('/api/auth/signup',{email:'fan@test.invalid',password:'test-password',name:'Fan'})).status,409);
    const ref=await post('/api/auth/login',{email:'referee@test.invalid',password:'test-password'});
    assert.equal(ref.status,200);
    const prediction={innings:1,over:1,bucket:'6-10'};
    assert.equal((await post('/api/matches/demo/predictions',prediction,fan.body.token)).status,200);
    assert.equal((await post('/api/matches/demo/predictions',prediction,fan.body.token)).status,409);
    assert.equal((await post('/api/matches/demo/chat',{text:'Great shot'},fan.body.token)).status,200);
    const ws=new WebSocket(address.replace('http:','ws:')+'/ws?matchId=demo&since=0');
    await new Promise<void>((resolve,reject)=>{
      ws.on('error',reject);
      ws.on('message',raw=>{if(JSON.parse(raw.toString()).type==='live')resolve()});
    });
    const received:number[]=[];
    const delivery=new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('WebSocket timeout')),60000);
      ws.on('message',raw=>{const m=JSON.parse(raw.toString());if(m.type==='ball'){received.push(m.seq);if(received.length===6){clearTimeout(timer);resolve()}}});
    });
    void delivery.catch(()=>undefined);
    for(let i=0;i<6;i++) assert.equal((await post('/api/matches/demo/simulate',{batterRuns:1},ref.body.token)).status,200);
    await delivery;
    assert.deepEqual(received,[1,2,3,4,5,6]);
    ws.close();
    const board=await (await fetch(address+'/api/matches/demo/leaderboard')).json() as any;
    assert.equal(board.leaderboard[0].points,10);
    assert.equal(board.leaderboard[0].userId,fan.body.user.id);
    await ctx.stop(); ctx=undefined;
    ctx=await buildApp(options);
    assert.equal((await ctx.book.ballsAfter('demo',0)).length,6);
    assert.equal((await ctx.book.chatHistory('demo')).length,1);
    assert.equal((await ctx.book.login('fan@test.invalid','test-password')).role,'fan');
    const page=(value:unknown)=>'<script>self.__next_f.push('+JSON.stringify([1,JSON.stringify(value)])+')</script>';
    const info={matchId:123,matchDesc:'T20',seriesName:'Fixture',matchFormat:'T20',state:'In Progress',status:'Playing',
      team1:{teamId:1,teamName:'A',teamSName:'A'},team2:{teamId:2,teamName:'B',teamSName:'B'}};
    const fetchPage=async(input:unknown)=>{
      const path=String(input);
      const body=path.includes('/cricket-match/')?{matches:[{matchInfo:info,matchScore:{}}]}:
        path.includes('/live-cricket-scorecard/')?{scoreCard:[{inningsId:1,batTeamDetails:{batTeamName:'A',batsmenData:{a:{batName:'Batter',runs:4,balls:1}}},scoreDetails:{runs:4,wickets:0,overs:0.1}}]}:
        {miniscore:{inningsId:1,overs:0.1,batTeam:{teamId:1,teamScore:4,teamWkts:0}},
          rows:[{commType:'commentary',inningsId:1,ballMetric:0.1,timestamp:1234,event:['four','all'],commText:'B to A, FOUR'}]};
      return new Response(page(body));
    };
    let done!:()=>void;
    const stats=new Promise<void>(resolve=>{done=resolve});
    const feed=new CricbuzzFeed(ctx.book.db,(_id,message)=>{if((message as {type:string}).type==='source-stats')done()},fetchPage as typeof fetch);
    feed.start();
    try {
      await Promise.race([stats,new Promise((_,reject)=>setTimeout(()=>reject(Error('Feed timeout')),5000).unref())]);
      assert.equal((await feed.balls('cb-123',0))[0].batterRuns,4);
      assert.equal((await feed.scorecard('cb-123'))[0].batters[0].name,'Batter');
      assert.equal((await feed.predict('cb-123',fan.body.user.id,1,2,'6-10')).bucket,'6-10');
    } finally { feed.stop(); }
  } finally {
    if(ctx)await ctx.stop();
    await admin.query('DROP SCHEMA '+schema+' CASCADE');
    await admin.end();
  }
});
