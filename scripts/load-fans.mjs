import { fork } from 'node:child_process';
import { WebSocket } from 'ws';
import { performance } from 'node:perf_hooks';

const levels=(process.env.LOAD_LEVELS||'50,250,500,1000,2000,4000').split(',').map(Number);
const rounds=Number(process.env.LOAD_ROUNDS||3);
const interval=Number(process.env.LOAD_INTERVAL_MS||0);
if(levels.some(n=>!Number.isInteger(n)||n<1||n>20000)||!Number.isInteger(rounds)||rounds<1||rounds>1000||!Number.isFinite(interval)||interval<0)
  throw Error('Invalid load levels or rounds');
const waitMessage=(child,type,timeout=30000)=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>finish(Error(type+' timeout')),timeout);
  function finish(error,value){clearTimeout(timer);child.off('message',onMessage);child.off('exit',onExit);error?reject(error):resolve(value)}
  function onMessage(m){if(m.type==='error')finish(Error(m.error));else if(m.type===type)finish(null,m)}
  function onExit(code){finish(Error('server exited '+code))}
  child.on('message',onMessage);child.on('exit',onExit);
});
async function run(count) {
  const child=fork(new URL('./load-server.mjs',import.meta.url),[],{execArgv:['--import','tsx'],stdio:['ignore','ignore','inherit','ipc']});
  const sockets=[];
  let active=null;
  try {
    const {address,backend}=await waitMessage(child,'ready');
    const begin=performance.now();
    async function connect() {
      const ws=new WebSocket(address.replace('http:','ws:')+'/ws?matchId=demo&since=0');
      sockets.push(ws);
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('connect timeout')),30000);
        ws.on('error',e=>{clearTimeout(timer);reject(e)});
        ws.on('message',raw=>{
          const m=JSON.parse(raw.toString());
          if(m.type==='live'){clearTimeout(timer);resolve()}
          if(m.type==='ball'&&active&&m.seq===active.seq&&!active.seen.has(ws)) {
            active.seen.add(ws);active.latencies.push(performance.now()-active.start);
            if(active.seen.size===count)active.done();
          }
        });
      });
    }
    for(let i=0;i<count;i+=100)await Promise.all(Array.from({length:Math.min(100,count-i)},connect));
    const connectMs=Math.round(performance.now()-begin), latencies=[];
    for(let seq=1;seq<=rounds;seq++) {
      let finish;
      const all=new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('delivery timeout')),10000);
        finish=()=>{clearTimeout(timer);resolve()};
      });
      active={seq,start:performance.now(),seen:new Set(),latencies,done:finish};
      const emitted=waitMessage(child,'emitted');
      child.send({type:'emit'});
      await Promise.all([all,emitted]);
      active=null;
      if(interval)await new Promise(resolve=>setTimeout(resolve,interval));
    }
    const statsPromise=waitMessage(child,'stats');child.send({type:'stats'});
    const stats=await statsPromise;
    latencies.sort((a,b)=>a-b);
    const pct=p=>Math.round(latencies[Math.min(latencies.length-1,Math.ceil(p*latencies.length)-1)]*10)/10;
    return {fans:count,backend,rounds,connectMs,received:latencies.length,p50Ms:pct(.5),p95Ms:pct(.95),
      p99Ms:pct(.99),maxMs:pct(1),allUnder1s:pct(1)<=1000,...stats,type:undefined};
  } finally {
    for(const ws of sockets)ws.terminate();
    if(child.connected) {
      child.send({type:'stop'});
      await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve()},10000);child.once('exit',()=>{clearTimeout(timer);resolve()})});
    }
  }
}
for(const n of levels) {
  try { const result=await run(n);console.log(JSON.stringify(result));if(!result.allUnder1s)process.exitCode=1; }
  catch(error){console.log(JSON.stringify({fans:n,error:error.message}));process.exitCode=1;break;}
}
