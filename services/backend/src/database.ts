import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg, { type PoolClient } from 'pg';

type Result = { changes: number; lastInsertRowid: number | bigint };
type SqlRow = Record<string, unknown>;
type Context = { client?: PoolClient; sqlite?: true };

/** Async SQL facade. Transactions pin a PostgreSQL connection to the current task. */
export class Database {
  get isPostgres() { return Boolean(this.pool); }
  private pool?: InstanceType<typeof pg.Pool>;
  private sqlite?: DatabaseSync;
  private context = new AsyncLocalStorage<Context>();
  private tail: Promise<void> = Promise.resolve();

  constructor(options: { url?: string; path: string }) {
    if (options.url) {
      this.pool = new pg.Pool({ connectionString:options.url, max:10, connectionTimeoutMillis:5000 });
      this.pool.on('error', error => console.error('PostgreSQL idle connection:',error.message));
    } else {
      if (options.path !== ':memory:') mkdirSync(dirname(options.path), { recursive:true });
      this.sqlite = new DatabaseSync(options.path);
      this.sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 4000;');
    }
  }

  private async exclusive<T>(fn:()=>Promise<T>): Promise<T> {
    const previous=this.tail;
    let release!:()=>void;
    this.tail=new Promise<void>(resolve=>{release=resolve});
    await previous;
    try { return await fn(); } finally { release(); }
  }
  private sql(text:string) {
    let n=0;
    return text.replace(/\?/g,()=>'$'+(++n));
  }
  private async query(text:string, args:unknown[], mode:'get'|'all'|'run'): Promise<unknown> {
    if (this.pool) {
      let statement=this.sql(text);
      if (mode==='run' && /^\s*INSERT\s+INTO\s+chat\s*\(/i.test(statement)) statement+=' RETURNING id';
      const result=await (this.context.getStore()?.client ?? this.pool).query(statement,args);
      if (mode==='get') return result.rows[0];
      if (mode==='all') return result.rows;
      return {changes:result.rowCount??0,lastInsertRowid:Number(result.rows[0]?.id??0)} satisfies Result;
    }
    const execute=async()=>{
      const statement=this.sqlite!.prepare(text);
      if (mode==='get') return statement.get(...args as never[]);
      if (mode==='all') return statement.all(...args as never[]);
      return statement.run(...args as never[]);
    };
    return this.context.getStore()?.sqlite ? execute() : this.exclusive(execute);
  }
  prepare(text:string) {
    return {
      get:(...args:unknown[])=>this.query(text,args,'get') as Promise<SqlRow|undefined>,
      all:(...args:unknown[])=>this.query(text,args,'all') as Promise<SqlRow[]>,
      run:(...args:unknown[])=>this.query(text,args,'run') as Promise<Result>
    };
  }
  async exec(text:string) {
    if (this.pool) {
      const sql=text.replace(/INTEGER PRIMARY KEY AUTOINCREMENT/gi,'BIGSERIAL PRIMARY KEY');
      await (this.context.getStore()?.client ?? this.pool).query(sql);
    } else {
      const execute=async()=>{this.sqlite!.exec(text)};
      if (this.context.getStore()?.sqlite) await execute();
      else await this.exclusive(execute);
    }
  }
  async transaction<T>(fn:()=>Promise<T>): Promise<T> {
    if (this.context.getStore()) throw new Error('Nested transactions are not supported');
    if (this.pool) {
      const client=await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result=await this.context.run({client},fn);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    }
    return this.exclusive(async()=>{
      this.sqlite!.exec('BEGIN IMMEDIATE');
      try {
        const result=await this.context.run({sqlite:true},fn);
        this.sqlite!.exec('COMMIT');
        return result;
      } catch (error) { this.sqlite!.exec('ROLLBACK'); throw error; }
    });
  }
  async lock(key:string) {
    if (!this.context.getStore()) throw new Error('Database lock requires a transaction');
    if (this.pool) await this.context.getStore()!.client!.query('SELECT pg_advisory_xact_lock(hashtext($1))',[key]);
  }
  async close() {
    if (this.pool) await this.pool.end();
    else await this.exclusive(async()=>{this.sqlite?.close()});
  }
}

export function isUniqueViolation(error:unknown) {
  return typeof error==='object' && error!==null && 'code' in error && error.code==='23505' ||
    String(error).includes('UNIQUE constraint failed');
}
