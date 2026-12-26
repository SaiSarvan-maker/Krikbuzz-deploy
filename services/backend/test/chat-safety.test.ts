import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

test('chat rejects abuse and enforces five messages per ten seconds',async()=>{
  const ctx=await buildApp({dbPath:':memory:',databaseUrl:'',liveFeed:false,simulate:false,ai:false,admin:null,redisUrl:null});
  try {
    const abusive=await ctx.book.signup('abuse@test.invalid','safe-test-password','Abusive Fan');
    await assert.rejects(ctx.book.chat('demo',abusive,'You are an idiot'),(error:any)=>error.statusCode===422);
    const user=await ctx.book.signup('safety@test.invalid','safe-test-password','Safe Fan');
    for(let i=0;i<5;i++)await ctx.book.chat('demo',user,'Good luck '+i);
    await assert.rejects(ctx.book.chat('demo',user,'One more'),(error:any)=>error.statusCode===429);
    assert.equal((await ctx.book.chatHistory('demo')).length,5);
  } finally {await ctx.stop()}
});
