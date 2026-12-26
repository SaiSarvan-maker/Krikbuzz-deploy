import { loadEnv } from '../services/backend/src/config.ts';
import pg from 'pg';
loadEnv();
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
try {
  const r=await pool.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'krikbuzz_load_%'");
  for(const {nspname} of r.rows) {
    if(!/^krikbuzz_load_[a-f0-9]+$/.test(nspname))continue;
    const count=await pool.query('SELECT count(*) AS n FROM '+nspname+'.balls');
    console.log('Active load test deliveries: '+count.rows[0].n);
  }
} finally {await pool.end()}
