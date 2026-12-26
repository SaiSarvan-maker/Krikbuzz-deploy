import { buildApp } from '../services/backend/src/app.ts';
import { spawn } from 'node:child_process';
const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,
  admin:process.argv.includes('--push')?{email:'push-admin@test.invalid',password:'local-test-password',name:'Test Admin'}:null,redisUrl:null});
try {
  const address=await ctx.app.listen({host:'127.0.0.1',port:0});
  const child=spawn(process.execPath,['scripts/verify-browser.mjs',...process.argv.slice(2)],{
    env:{...process.env,APP_URL:address+'/?match=demo'},stdio:'inherit',windowsHide:true
  });
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)});
  if(code!==0)process.exitCode=1;
} finally {await ctx.stop()}
