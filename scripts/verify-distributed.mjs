import { loadEnv } from '../services/backend/src/config.ts';
import { buildApp } from '../services/backend/src/app.ts';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { WebSocket } from 'ws';
import assert from 'node:assert/strict';
import { once } from 'node:events';

loadEnv();
const delay=ms=>new Promise(r=>setTimeout(r,ms));
if(process.env.KRIKBUZZ_TEST_CHILD==='1') {
  const ctx=await buildApp({databaseUrl:process.env.DATABASE_URL,redisUrl:process.env.REDIS_URL,
    simulate:false,liveFeed:false,ai:false,admin:null,jwtSecret:'isolated-test-secret'});
  const address=await ctx.app.listen({host:'127.0.0.1',port:0});
  process.send({address});
  process.on('message',async m=>{
    if(m==='ball'){await ctx.book.simulate('demo',{batterRuns:4});process.send({done:true})}
    if(m==='stop'){await ctx.stop();process.exit(0)}
  });
} else {
  if(!process.env.DATABASE_URL||!process.env.REDIS_URL)throw Error('DATABASE_URL and REDIS_URL required');
  const schema='krikbuzz_verify_'+randomUUID().replaceAll('-','');
  const admin=new pg.Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
  const url=new URL(process.env.DATABASE_URL);
  url.searchParams.set('options','-c search_path='+schema);
  const children=[],sockets=[];
  let created=false;
  function start(n) {
    return new Promise((resolve,reject)=>{
      const child=fork(new URL(import.meta.url),[],{execArgv:['--import','tsx'],silent:true,
        env:{...process.env,KRIKBUZZ_TEST_CHILD:'1',DATABASE_URL:url.toString(),
          KRIKBUZZ_ORIGIN:schema+'-'+n,KRIKBUZZ_REDIS_CHANNEL:schema}});
      children.push(child);
      const timer=setTimeout(()=>reject(Error('Server startup timeout')),30000);
      child.on('message',m=>{if(m.address){clearTimeout(timer);resolve({child,address:m.address})}});
      child.on('exit',()=>{clearTimeout(timer);reject(Error('Server exited'))});
    });
  }
  function socket(address,since) {
    const ws=new WebSocket(address.replace('http:','ws:')+'/ws?matchId=demo&since='+since);
    sockets.push(ws);
    const balls=[];
    let ready;
    const live=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Replay timeout')),15000);
      ws.on('error',reject);
      ws.on('message',raw=>{
        const m=JSON.parse(raw.toString());
        if(m.type==='ball')balls.push(m.seq);
        if(m.type==='live'){clearTimeout(timer);resolve()}
      });
    });
    return {ws,balls,live};
  }
  try {
    await admin.query('CREATE SCHEMA '+schema);created=true;
    const a=await start(1),b=await start(2);
    await delay(1500);
    const post=async(base,path,body,token='')=>{
      const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
        body:JSON.stringify(body)});
      assert.equal(r.status,200,'HTTP '+path);
      return r.json();
    };
    const user=await post(a.address,'/api/auth/signup',{email:'fan@test.invalid',password:'test-password',name:'Fan'});
    await post(b.address,'/api/matches/demo/chat',{text:'Great shot'},user.token);
    await post(b.address,'/api/matches/demo/predictions',{innings:1,over:1,bucket:'6-10'},user.token);
    const one=socket(a.address,0),two=socket(b.address,0);
    await Promise.all([one.live,two.live]);
    const emit=async()=>{
      const ack=once(a.child,'message');a.child.send('ball');
      await Promise.race([ack,delay(15000).then(()=>{throw Error('Emit timeout')})]);
    };
    await emit();
    for(let i=0;i<100&&two.balls.length<1;i++)await delay(100);
    assert.deepEqual(one.balls,[1]);assert.deepEqual(two.balls,[1]);
    two.ws.close();
    await emit();await emit();
    const resumed=socket(b.address,1);await resumed.live;
    assert.deepEqual(resumed.balls,[2,3]);
    const chat=await (await fetch(a.address+'/api/matches/demo/chat')).json();
    assert.equal(chat.messages.length,1);
    console.log(JSON.stringify({postgres:true,redisCrossInstance:true,chatShared:true,predictionAccepted:true,reconnect:true}));
  } catch(error) {
    console.error('Distributed verification failed:',error.code||error.message);
    process.exitCode=1;
  } finally {
    for(const ws of sockets)ws.close();
    for(const child of children)if(child.connected)child.send('stop');
    await Promise.all(children.map(child=>child.exitCode!==null?Promise.resolve():Promise.race([
      once(child,'exit'),delay(5000).then(()=>{child.kill();})])));
    if(created)await admin.query('DROP SCHEMA '+schema+' CASCADE');
    await admin.end();
  }
}
