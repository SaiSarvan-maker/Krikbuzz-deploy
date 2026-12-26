import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pg from 'pg';
import { buildApp } from '../src/app.js';

test('offline SQLite migration copies data to PostgreSQL without overwriting a populated target',{
  skip:!process.env.PG_TEST_URL
},async()=>{
  const root=await mkdtemp(join(tmpdir(),'krikbuzz-migration-'));
  const file=join(root,'source.db');
  const schema='krikbuzz_migration_'+randomUUID().replaceAll('-','');
  const admin=new pg.Pool({connectionString:process.env.PG_TEST_URL});
  await admin.query('CREATE SCHEMA '+schema);
  const url=new URL(process.env.PG_TEST_URL!);
  url.searchParams.set('options','-c search_path='+schema);
  const common={simulate:false,liveFeed:false,ai:false,admin:null,redisUrl:null,jwtSecret:'test'};
  try {
    const source=await buildApp({...common,dbPath:file,databaseUrl:''});
    const user=await source.book.signup('migrate@test.invalid','test-password','Migrated');
    await source.book.chat('demo',user,'Hello');
    await source.book.simulate('demo',{batterRuns:4});
    await source.stop();
    const run=()=>promisify(execFile)(process.execPath,['--import','tsx','scripts/migrate-sqlite-to-postgres.mjs','--confirm-empty-target'],{
      cwd:join(process.cwd(),'../..'),env:{...process.env,SQLITE_PATH:file,DATABASE_URL:url.toString()},timeout:30000
    });
    await run();
    await assert.rejects(run());
    const target=await buildApp({...common,dbPath:':memory:',databaseUrl:url.toString()});
    try {
      assert.equal((await target.book.login('migrate@test.invalid','test-password')).id,user.id);
      assert.equal((await target.book.ballsAfter('demo',0))[0].batterRuns,4);
      assert.equal((await target.book.chatHistory('demo'))[0].text,'Hello');
      const next=await target.book.chat('demo',user,'Next');
      assert.ok(next.id>1);
    } finally {await target.stop();}
  } finally {
    await admin.query('DROP SCHEMA '+schema+' CASCADE');
    await admin.end();
    await rm(root,{recursive:true,force:true});
  }
});
