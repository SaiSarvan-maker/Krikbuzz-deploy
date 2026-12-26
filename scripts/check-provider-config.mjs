import { createECDH, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { loadEnv } from '../services/backend/src/config.ts';

loadEnv();
const require=createRequire(new URL('../services/backend/package.json',import.meta.url));
const webpush=require('web-push');
const env=process.env;
let failures=0;
function report(name,status,detail='') {
  console.log(JSON.stringify({check:name,status,detail}));
  if(status==='FAIL')failures++;
}
function validSubject(subject) {
  if(!subject)return false;
  if(/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(subject))return true;
  try{return new URL(subject).protocol==='https:'}catch{return false}
}
const pub=env.VAPID_PUBLIC_KEY,priv=env.VAPID_PRIVATE_KEY,subject=env.VAPID_SUBJECT;
if(!pub||!priv)report('VAPID key pair','FAIL','Public or private key is missing');
else {
  try {
    const publicBytes=Buffer.from(pub,'base64url'),privateBytes=Buffer.from(priv,'base64url');
    const curve=createECDH('prime256v1');
    if(privateBytes.length!==32||publicBytes.length!==65)throw Error();
    curve.setPrivateKey(privateBytes);
    const derived=curve.getPublicKey();
    if(!timingSafeEqual(derived,publicBytes))throw Error();
    const recipient=createECDH('prime256v1');recipient.generateKeys();
    webpush.generateRequestDetails({endpoint:'https://fcm.googleapis.com/fcm/send/local-validation',
      keys:{p256dh:recipient.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}},
      'local validation',{vapidDetails:{publicKey:pub,privateKey:priv,
        subject:validSubject(subject)?subject:'mailto:validation@example.invalid'}});
    report('VAPID key pair','PASS','Keys match and can sign a push request locally');
  } catch {report('VAPID key pair','FAIL','Invalid key format or keys do not match')}
}
report('VAPID subject',validSubject(subject)?'PASS':'FAIL',
  validSubject(subject)?'Valid contact URI':'Set a mailto contact address or HTTPS URL');
if(process.argv.includes('--local')) {
  process.exitCode=failures?1:0;
} else {

async function request(name,url,headers,body) {
  try {
    const response=await fetch(url,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,
      redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!response.ok){report(name,'FAIL','HTTP '+response.status);return null}
    const data=await response.json();
    report(name,'PASS','HTTP '+response.status);
    return data;
  } catch(error) {
    report(name,'FAIL',error?.name==='TimeoutError'?'Request timed out':'Network or response error');
    return null;
  }
}
const radar=env.SPORTRADAR_API_KEY||env.SPORT_TRADER_CRICKETER_API;
if(radar) {
  const level=env.SPORTRADAR_ACCESS_LEVEL||'t';
  if(!['t','p'].includes(level))report('Sportradar','FAIL','Access level must be t or p');
  else {
    const data=await request('Sportradar','https://api.sportradar.com/cricket-'+level+'2/en/schedules/live/schedule.json',
      {'x-api-key':radar,accept:'application/json'});
    if(data)report('Sportradar schedule','PASS','Live events: '+(data.sport_events??[]).filter(e=>e.status==='live').length);
  }
} else report('Sportradar','SKIPPED','No key configured');

if(env.OPENROUTER_API_KEY) {
  const headers={authorization:'Bearer '+env.OPENROUTER_API_KEY,'content-type':'application/json'};
  const key=await request('OpenRouter key','https://openrouter.ai/api/v1/key',headers);
  if(key) {
    const result=await request('OpenRouter completion','https://openrouter.ai/api/v1/chat/completions',headers,{
      model:env.OPENROUTER_MODEL||'openai/gpt-4o-mini',max_tokens:12,temperature:0,
      messages:[{role:'user',content:'Reply with OK.'}]
    });
    if(result&&!result.choices?.[0]?.message?.content)report('OpenRouter response','FAIL','No completion content');
  }
} else report('OpenRouter','SKIPPED','No key configured');
process.exitCode=failures?1:0;
}
