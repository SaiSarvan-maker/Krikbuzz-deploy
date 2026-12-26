import { buildApp } from '../services/backend/src/app.ts';
import WebSocket from 'ws';
import pg from 'pg';
import {randomUUID} from 'node:crypto';

let admin,schema,databaseUrl='';
if(process.env.PG_TEST_URL) {
  admin=new pg.Pool({connectionString:process.env.PG_TEST_URL});
  schema='krikbuzz_feed_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE SCHEMA '+schema);
  const url=new URL(process.env.PG_TEST_URL);url.searchParams.set('options','-c search_path='+schema);
  databaseUrl=url.toString();
}
const instance = await buildApp({ dbPath:':memory:', databaseUrl, simulate:false, ai:false, admin:null, liveFeed:true,redisUrl:null });
try {
  const address = await instance.app.listen({host:'127.0.0.1',port:0});
  let data;
  for (let i=0;i<30;i++) {
    data=await (await fetch(address+'/api/live-matches')).json();
    if(data.matches.length || data.error) break;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  console.log('Live source',JSON.stringify({count:data?.matches?.length,error:data?.error??null,
    matches:data?.matches?.map(m=>({id:m.id,teams:[m.info.team1.teamName,m.info.team2.teamName],lastBallAt:m.lastBallAt}))}));
  if(data?.error || !data?.matches?.length) { process.exitCode=1; }
  else {
    const id=data.matches[0].id;
    const history=await (await fetch(address+'/api/live-matches/'+id+'/balls')).json();
    console.log('Stored deliveries',history.balls.length);
    let card=[];
    for(let i=0;i<20&&!card.length;i++){
      card=(await (await fetch(address+'/api/live-matches/'+id+'/scorecard')).json()).card;
      if(!card.length)await new Promise(resolve=>setTimeout(resolve,1000));
    }
    console.log('Scorecard',JSON.stringify({innings:card.length,batters:card[0]?.batters.length??0,bowlers:card[0]?.bowlers.length??0}));
    if(!card.length)process.exitCode=1;
    await new Promise((resolve,reject)=>{
      const ws=new WebSocket(address.replace('http:','ws:')+'/ws?matchId='+id+'&since=0');
      const seq=[];
      const timeout=setTimeout(()=>{ws.close();reject(Error('WebSocket timeout'))},10000);
      ws.on('message',raw=>{
        const m=JSON.parse(raw.toString());
        if(m.type==='ball'&&m.source==='live')seq.push(m.seq);
        if(m.type==='source-live'){
          clearTimeout(timeout);ws.close();
          const ordered=seq.every((n,i)=>n===i+1);
          console.log('WebSocket replay',JSON.stringify({count:seq.length,ordered,live:true}));
          if(!ordered)process.exitCode=1;
          resolve();
        }
      });
      ws.on('error',reject);
    });
    if(process.argv.includes('--watch')) {
      const seen=[new Map(),new Map()];
      const clients=seen.map((events)=>new WebSocket(address.replace('http:','ws:')+'/ws?matchId='+id+'&since='+(history.balls.at(-1)?.seq??0)));
      await Promise.all(clients.map((ws,i)=>new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{ws.close();resolve();},18000);
        ws.on('message',raw=>{const m=JSON.parse(raw.toString());if(m.type==='ball'&&m.source==='live'&&m.seq>(history.balls.at(-1)?.seq??0))seen[i].set(m.seq,Date.now());});
        ws.on('error',e=>{clearTimeout(timer);reject(e)});
      })));
      const common=[...seen[0].keys()].filter(n=>seen[1].has(n));
      console.log('Live watch',JSON.stringify({counts:seen.map(x=>x.size),common:common.length,
        maxSkewMs:common.length?Math.max(...common.map(n=>Math.abs(seen[0].get(n)-seen[1].get(n)))):null}));
    }
  }
} finally {
  await instance.stop();
  if(admin){await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();}
}
