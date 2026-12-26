import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { buildApp } from '../services/backend/src/app.ts';
import { loadEnv } from '../services/backend/src/config.ts';

loadEnv();
const path=process.env.SQLITE_PATH;
const url=process.env.DATABASE_URL;
if(!path||!existsSync(path)||!url||!process.argv.includes('--confirm-empty-target')) {
  console.error('Set SQLITE_PATH and DATABASE_URL, then pass --confirm-empty-target. Stop writers first.');
  process.exit(1);
}
const source=new DatabaseSync(path,{readOnly:true});
const tables=['matches','users','balls','predictions','chat','chat_attempts','summaries',
  'source_matches','source_balls','source_scorecards'];
const app=await buildApp({databaseUrl:url,dbPath:':memory:',simulate:false,liveFeed:false,ai:false,admin:null,redisUrl:null});
try {
  source.exec('BEGIN');
  const existing=new Set(source.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
  const counts={};
  await app.book.db.transaction(async()=>{
    await app.book.db.lock('krikbuzz:migration');
    for(const table of tables) {
      const target=await app.book.db.prepare('SELECT COUNT(*) AS n FROM '+table).get();
      if(Number(target.n)!==(table==='matches'?1:0))throw Error('Target is not empty: '+table);
    }
    const demo=await app.book.db.prepare("SELECT id FROM matches WHERE id = 'demo'").get();
    if(!demo)throw Error('Target has no default demo match');
    for(const table of tables) {
      if(!existing.has(table))continue;
      const rows=source.prepare('SELECT * FROM '+table).all();
      counts[table]=rows.length;
      for(const row of rows) {
        const columns=Object.keys(row);
        if(columns.some(c=>!/^[a-z_]+$/.test(c)))throw Error('Unexpected column name');
        const conflict=table==='matches'?' ON CONFLICT(id) DO UPDATE SET name=excluded.name, venue=excluded.venue, status=excluded.status, state_json=excluded.state_json':'';
        await app.book.db.prepare('INSERT INTO '+table+' ('+columns.join(',')+') VALUES ('+
          columns.map(()=>'?').join(',')+')'+conflict).run(...columns.map(c=>row[c]));
      }
    }
    for(const table of ['chat','chat_attempts']) {
      await app.book.db.prepare("SELECT setval(pg_get_serial_sequence('"+table+"','id'), COALESCE((SELECT MAX(id) FROM "+table+"),1), EXISTS(SELECT 1 FROM "+table+"))").get();
    }
  });
  source.exec('COMMIT');
  console.log('Migration committed',JSON.stringify(counts));
} catch(error) {
  try{source.exec('ROLLBACK')}catch{}
  console.error('Migration failed:',error.message);
  process.exitCode=1;
} finally {source.close();await app.stop();}
