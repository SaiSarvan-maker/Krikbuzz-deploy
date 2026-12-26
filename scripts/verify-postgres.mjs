import { loadEnv } from '../services/backend/src/config.ts';
import { spawn } from 'node:child_process';
loadEnv();
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL missing');
const env={...process.env,PG_TEST_URL:process.env.DATABASE_URL};
async function run(args,extra={},cwd=process.cwd()) {
  const child=spawn(process.execPath,args,{env:{...env,...extra},stdio:'inherit',cwd});
  const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',resolve)});
  if(code!==0)throw Error('Verification command failed');
}
if(!process.argv.includes('--load-only'))
  await run(['--import','tsx','--test','test/postgres.test.ts','test/postgres-migration.test.ts'],{},'services/backend');
if(process.argv.includes('--load')||process.argv.includes('--load-only'))
  await run(['scripts/load-fans.mjs'],{LOAD_LEVELS:'50',LOAD_ROUNDS:process.env.VERIFY_LOAD_ROUNDS||'40',LOAD_INTERVAL_MS:'250'});
