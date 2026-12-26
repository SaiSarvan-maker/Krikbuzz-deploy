import { loadEnv } from '../services/backend/src/config.ts';
import { RedisMegaphone } from '../services/backend/src/redis.ts';
import { randomUUID } from 'node:crypto';
loadEnv();
const url=process.env.REDIS_URL;
if(!url){console.log('Redis: NOT CONFIGURED');process.exit(1)}
let scheme;
try { scheme=new URL(url).protocol } catch { console.log('Redis: INVALID URL');process.exit(1) }
if(!['redis:','rediss:'].includes(scheme)){console.log('Redis: INVALID SCHEME');process.exit(1)}
const redis=new RedisMegaphone(url,'diagnostic');
const marker=randomUUID();
let timer;
try {
  let received;
  const message=new Promise(resolve=>{received=resolve});
  const started=await redis.start(payload=>{try{if(JSON.parse(payload).diagnostic===marker)received(true)}catch{}});
  if(!started)throw Error('Connection failed');
  const publish=()=>redis.publish(JSON.stringify({diagnostic:marker}));
  publish();
  timer=setInterval(publish,500);
  let deadline;
  const ok=await Promise.race([message,new Promise(resolve=>{deadline=setTimeout(()=>resolve(false),8000)})]);
  clearTimeout(deadline);
  if(!ok)throw Error('Publish or subscribe timed out');
  console.log('Redis: PASS ('+(scheme==='rediss:'?'TLS':'TCP')+', publish and subscribe)');
} catch {
  console.log('Redis: FAIL (connection, authentication or pub/sub failed)');
  process.exitCode=1;
} finally { clearInterval(timer);redis.quit() }
