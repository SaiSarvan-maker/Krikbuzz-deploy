import { buildApp } from '../services/backend/src/app.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const instance=await buildApp({dbPath:':memory:',simulate:false,ai:false,admin:null,liveFeed:true});
try {
  const address=await instance.app.listen({host:'127.0.0.1',port:0});
  for(let i=0;i<30;i++){
    const data=await (await fetch(address+'/api/live-matches')).json();
    if(data.matches.length)break;
    if(data.error)throw Error(data.error);
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  const result=await promisify(execFile)(process.execPath,['scripts/verify-browser.mjs','--live'],{
    env:{...process.env,APP_URL:address+'/'},timeout:60000
  });
  console.log(result.stdout);
} finally { await instance.stop(); }
