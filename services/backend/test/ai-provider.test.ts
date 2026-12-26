import test from 'node:test';
import assert from 'node:assert/strict';
import { commentaryFor, moderateText, rephraseAnswer, selectHighlights } from '../src/ai.js';
import type { BallRecord } from '../src/engine.js';

const ball: BallRecord = {
  type:'ball',matchId:'demo',seq:1,cycle:1,innings:1,over:1,ball:1,legal:true,
  batter:'Asha',bowler:'Dev',batterRuns:4,extras:0,extraKind:'none',totalRuns:4,
  outcome:'4',wicket:null,overRuns:4,score:{runs:4,wickets:0,overs:'0.1',legalBalls:1,runRate:24},
  spec:{batterRuns:4,extras:0,extraKind:'none',wicket:null},commentary:null,commentarySource:null,ts:'2026-01-01T12:00:00.000Z'
};

test('OpenRouter adapter sends auth and model, and accepts provider completions',async()=>{
  const before={key:process.env.OPENROUTER_API_KEY,base:process.env.OPENROUTER_BASE_URL,model:process.env.OPENROUTER_MODEL};
  const original=globalThis.fetch;
  const calls:Array<{url:string;authorization:string|null;body:any}>=[];
  const replies=['Asha finds the boundary.','India lead at 42/1.','[0,2,3]','ALLOW'];
  process.env.OPENROUTER_API_KEY='test-credential-never-sent';
  process.env.OPENROUTER_BASE_URL='https://openrouter.example/v1';
  process.env.OPENROUTER_MODEL='test-model';
  globalThis.fetch=(async(input:any,init?:RequestInit)=>{
    calls.push({url:String(input),authorization:new Headers(init?.headers).get('authorization'),body:JSON.parse(String(init?.body))});
    return new Response(JSON.stringify({choices:[{message:{content:replies.shift()}}]}),{status:200,headers:{'content-type':'application/json'}});
  }) as typeof fetch;
  try {
    assert.equal((await commentaryFor(ball,true)).source,'model');
    assert.equal(await rephraseAnswer('India lead at 42/1.',true),'India lead at 42/1.');
    assert.deepEqual(await selectHighlights(['a','b','c','d'],true),['a','c','d']);
    assert.equal(await moderateText('A nice boundary.',true),false);
    assert.equal(calls.length,4);
    for(const call of calls){assert.equal(call.url,'https://openrouter.example/v1/chat/completions');assert.equal(call.authorization,'Bearer test-credential-never-sent');assert.equal(call.body.model,'test-model');}
  } finally {
    globalThis.fetch=original;
    if(before.key===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=before.key;
    if(before.base===undefined)delete process.env.OPENROUTER_BASE_URL;else process.env.OPENROUTER_BASE_URL=before.base;
    if(before.model===undefined)delete process.env.OPENROUTER_MODEL;else process.env.OPENROUTER_MODEL=before.model;
  }
});

test('AI falls back to scorebook facts on provider throttling and blocks uncertain moderation',async()=>{
  const before={key:process.env.OPENROUTER_API_KEY,base:process.env.OPENROUTER_BASE_URL};
  const original=globalThis.fetch;
  process.env.OPENROUTER_API_KEY='test-credential-never-sent';
  process.env.OPENROUTER_BASE_URL='https://openrouter.example/v1';
  globalThis.fetch=(async()=>new Response('rate limited',{status:429})) as typeof fetch;
  try {
    assert.equal((await commentaryFor(ball,true)).source,'scorebook');
    assert.equal(await rephraseAnswer('India lead at 42/1.',true),'India lead at 42/1.');
    assert.deepEqual(await selectHighlights(['a','b','c','d'],true),['a','b','c']);
    assert.equal(await moderateText('A clean cricket message.',true),true);
    assert.equal(await moderateText('You are an idiot.',true),true);
  } finally {
    globalThis.fetch=original;
    if(before.key===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=before.key;
    if(before.base===undefined)delete process.env.OPENROUTER_BASE_URL;else process.env.OPENROUTER_BASE_URL=before.base;
  }
});

test('AI adapter works with no configured model key and preserves local safety rules',async()=>{
  const keys=['OPENROUTER_API_KEY','GEMINI_API_KEY','GROQ_API_KEY'] as const;
  const saved=keys.map(k=>process.env[k]);
  const original=globalThis.fetch;
  for(const key of keys)delete process.env[key];
  globalThis.fetch=(()=>{throw Error('No-key mode must not call a provider')}) as typeof fetch;
  try {
    assert.equal((await commentaryFor(ball,true)).source,'scorebook');
    assert.equal(await rephraseAnswer('India lead at 42/1.',true),'India lead at 42/1.');
    assert.deepEqual(await selectHighlights(['a','b','c','d'],true),['a','b','c']);
    assert.equal(await moderateText('A clean cricket message.',true),false);
    assert.equal(await moderateText('You are an idiot.',true),true);
  } finally {
    globalThis.fetch=original;
    keys.forEach((key,i)=>{if(saved[i]===undefined)delete process.env[key];else process.env[key]=saved[i]});
  }
});
