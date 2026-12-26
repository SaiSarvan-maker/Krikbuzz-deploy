import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.js';

test('scorebook contract', async () => {
  const ctx = await buildApp({
    dbPath: ':memory:',
    jwtSecret: 'test-secret',
    ai: false,
    simulate: false,
    redisUrl: null,
    admin: { email: 'admin@krikbuzz.live', password: 'pitch-admin-9', name: 'Match Referee' }
  });
  await ctx.app.listen({ host: '127.0.0.1', port: 0 });
  const address = ctx.app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}`;
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(base + path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }
    });
    const body = await response.json();
    return { status: response.status, body };
  };
  try {
    const health = await call('/api/health');
    assert.deepEqual(health.body, { status: 'ok' });

    const fan = await call('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'fan@harbour.test', password: 'harbour-1', name: 'Harbour Fan' }) });
    assert.equal(fan.status, 200);
    assert.equal(fan.body.user.role, 'fan');
    assert.ok(fan.body.token);
    const again = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'fan@harbour.test', password: 'harbour-1' }) });
    assert.equal(again.body.user.role, 'fan');
    const pal = await call('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email: 'pal@harbour.test', password: 'harbour-1', name: 'Jetty Pal' }) });
    const admin = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'pitch-admin-9' }) });
    assert.equal(admin.body.user.role, 'admin');

    const noToken = await call('/api/matches/demo/simulate', { method: 'POST', body: '{}' });
    assert.equal(noToken.status, 401);
    const denied = await call('/api/matches/demo/simulate', { method: 'POST', body: '{}', headers: { authorization: `Bearer ${fan.body.token}` } });
    assert.equal(denied.status, 403);
    const forged = await call('/api/matches/demo/simulate', { method: 'POST', body: '{}', headers: { authorization: 'Bearer not.a.token' } });
    assert.equal(forged.status, 401);

    const auth = (token: string) => ({ authorization: `Bearer ${token}` });
    const bowl = (token: string, spec: unknown) => call('/api/matches/demo/simulate', { method: 'POST', headers: auth(token), body: JSON.stringify(spec) });

    const listed = await call('/api/matches');
    assert.equal(listed.body.matches[0].id, 'demo');

    const firstGuess = await call('/api/matches/demo/predictions', { method: 'POST', headers: auth(fan.body.token), body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }) });
    assert.equal(firstGuess.status, 200);
    const duplicate = await call('/api/matches/demo/predictions', { method: 'POST', headers: auth(fan.body.token), body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }) });
    assert.equal(duplicate.status, 409);
    const neighbour = await call('/api/matches/demo/predictions', { method: 'POST', headers: auth(pal.body.token), body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }) });
    assert.equal(neighbour.status, 200);

    for (let i = 0; i < 6; i += 1) {
      const ball = await bowl(admin.body.token, { batterRuns: 1 });
      assert.equal(ball.status, 200);
      assert.equal(ball.body.ball.seq, i + 1);
      assert.equal(ball.body.ball.type, 'ball');
    }
    const after = await call('/api/matches/demo/balls?since=4');
    assert.deepEqual(after.body.balls.map((ball: { seq: number }) => ball.seq), [5, 6]);
    const card = await call('/api/matches/demo');
    assert.equal(card.body.card.runs, 6);
    assert.equal(card.body.card.wickets, 0);
    assert.equal(card.body.card.overs, '1.0');
    assert.equal(card.body.card.runRate, 6);

    const board = await call('/api/matches/demo/leaderboard');
    const byName = Object.fromEntries(board.body.leaderboard.map((row: { name: string; points: number }) => [row.name, row.points]));
    assert.equal(byName['Harbour Fan'], 10);
    assert.equal(byName['Jetty Pal'], 3);

    const started = await bowl(admin.body.token, { batterRuns: 4 });
    assert.equal(started.body.ball.seq, 7);
    const locked = await call('/api/matches/demo/predictions', { method: 'POST', headers: auth(fan.body.token), body: JSON.stringify({ innings: 1, over: 2, bucket: '11+' }) });
    assert.equal(locked.status, 409);
    const closed = await call('/api/matches/demo/predictions', { method: 'POST', headers: auth(fan.body.token), body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }) });
    assert.equal(closed.status, 409);

    const answer = await call('/api/matches/demo/ask', { method: 'POST', body: JSON.stringify({ question: 'who is the top scorer?' }) });
    assert.equal(answer.status, 200);
    assert.match(answer.body.answer, /\d/);
    assert.doesNotMatch(answer.body.answer, /50|100/);
    const refusal = await call('/api/matches/demo/ask', { method: 'POST', body: JSON.stringify({ question: 'What is the weather tomorrow?' }) });
    assert.match(refusal.body.answer, /scorebook/i);

    for (let i = 0; i < 5; i += 1) {
      const sent = await call('/api/matches/demo/chat', { method: 'POST', headers: auth(fan.body.token), body: JSON.stringify({ text: `What a shot ${i}` }) });
      assert.equal(sent.status, 200);
    }
    const limited = await call('/api/matches/demo/chat', { method: 'POST', headers: auth(fan.body.token), body: JSON.stringify({ text: 'One more for the radio' }) });
    assert.equal(limited.status, 429);
    const abuse = await call('/api/matches/demo/chat', { method: 'POST', headers: auth(pal.body.token), body: JSON.stringify({ text: 'you stupid bastard' }) });
    assert.equal(abuse.status, 422);

    const replay = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=demo&since=1`);
    const seen: number[] = [];
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('replay timed out')), 3000);
      replay.on('message', (data) => {
        const message = JSON.parse(String(data));
        if (message.type === 'ball') seen.push(message.seq);
        if (message.type === 'live') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    await ready;
    assert.deepEqual(seen, [2, 3, 4, 5, 6, 7]);

    const sockets = Array.from({ length: 50 }, () => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=demo&since=7`);
      const got = new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('fan missed the ball')), 3000);
        ws.on('message', (data) => {
          const message = JSON.parse(String(data));
          if (message.type === 'ball' && message.seq === 8) {
            clearTimeout(timer);
            resolve(message.seq);
          }
        });
      });
      return { ws, got };
    });
    await bowl(admin.body.token, { batterRuns: 6, wicket: null });
    const seqs = await Promise.all(sockets.map((socket) => socket.got));
    assert.equal(seqs.every((seq) => seq === 8), true);
    replay.close();
    for (const socket of sockets) socket.ws.close();
  } finally {
    await ctx.stop();
  }
});
