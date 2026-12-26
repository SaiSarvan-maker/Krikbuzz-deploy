import { loadEnv } from '../services/backend/src/config.ts';
import pg from 'pg';
loadEnv();
if(!process.env.DATABASE_URL){console.log('PostgreSQL: DATABASE_URL missing');process.exit(1)}
try {
  const url=new URL(process.env.DATABASE_URL);
  if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname)throw Error();
} catch {
  console.log('PostgreSQL: INVALID URL. Use the complete postgresql:// connection string.');
  process.exit(1);
}
let client;
try {
  client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,statement_timeout:10000});
  await client.connect();
  await client.query('SELECT 1');
  console.log('PostgreSQL: PASS (read only query)');
} catch(error) {
  console.log('PostgreSQL: FAIL ('+(error.code||error.name||'connection error')+')');
  if(error.code==='ENOTFOUND') {
    try {
      const host=new URL(process.env.DATABASE_URL).hostname;
      console.log('Host type: '+(host.endsWith('.railway.internal')?'Railway private network':
        host.includes('railway')?'Railway public host or misspelled hostname':'Unresolved hostname'));
    } catch {console.log('Connection URL format invalid')}
  }
  process.exitCode=1;
} finally {if(client)await client.end().catch(()=>undefined)}
