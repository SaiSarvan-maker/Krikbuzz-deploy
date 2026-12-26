import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { WebSocketServer } from 'ws';
import { readToken, signToken, validEmail, type PublicUser } from './auth.js';
import { Scorebook, type AppOptions } from './book.js';
import { loadEnv, repoPath } from './config.js';
import type { Bucket, DeliverySpec } from './engine.js';
import { Hub, sendRaw, wireSourceBall, type LiveSocket } from './hub.js';
import { RedisMegaphone } from './redis.js';
import { CricbuzzFeed } from './cricbuzz.js';
import { SportradarFeed } from './sportradar.js';
import { Database } from './database.js';
import { WicketPush } from './push.js';

const BUCKETS = new Set<Bucket>(['0-5', '6-10', '11+']);
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ogg': 'audio/ogg',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

export type BuildOptions = {
  dbPath?: string;
  jwtSecret?: string;
  ai?: boolean;
  simulate?: boolean;
  redisUrl?: string | null;
  admin?: AppOptions['admin'];
  ballIntervalMs?: number;
  liveFeed?: boolean;
  databaseUrl?: string;
};

export async function buildApp(overrides: BuildOptions = {}) {
  loadEnv();
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.DATABASE_URL?.startsWith('postgres')) throw new Error('Production requires a PostgreSQL DATABASE_URL');
    if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32 || /change-me|dev-only/i.test(process.env.JWT_SECRET)) {
      throw new Error('Production requires a unique JWT_SECRET of at least 32 bytes');
    }
    if (process.env.ADMIN_PASSWORD && (process.env.ADMIN_PASSWORD.length < 12 || process.env.ADMIN_PASSWORD === 'pitch-admin-9')) {
      throw new Error('Production admin password must be unique and at least 12 characters');
    }
  }
  if (!process.env.KRIKBUZZ_ORIGIN) process.env.KRIKBUZZ_ORIGIN = randomBytes(4).toString('hex');
  const jwtSecret = overrides.jwtSecret ?? process.env.JWT_SECRET ?? 'dev-only-krikbuzz-secret';
  const dbPath = overrides.dbPath ?? (process.env.DATABASE_PATH || repoPath('../../../data/krikbuzz.db'));
  const ai = overrides.ai ?? process.env.AI !== '0';
  const simulate = overrides.simulate ?? process.env.SIMULATOR !== '0';
  const redisUrl = overrides.redisUrl === undefined ? process.env.REDIS_URL || null : overrides.redisUrl;
  const admin = overrides.admin === undefined ? adminFromEnv() : overrides.admin;
  const ballIntervalMs = overrides.ballIntervalMs ?? Number(process.env.BALL_MS || 2500);
  const askWindow=new Map<string,number[]>();

  const redis = redisUrl ? new RedisMegaphone(redisUrl, process.env.KRIKBUZZ_ORIGIN,process.env.KRIKBUZZ_REDIS_CHANNEL) : null;
  let book!: Scorebook;
  let push:WicketPush|undefined;
  const hub = new Hub(
    (matchId, after, before) => book.ballsBetween(matchId, after, before),
    (message) => redis?.publish(JSON.stringify(message)),
    (id,message)=>{
      const m=message as {type?:string;wicket?:unknown};
      if((m.type==='ball'||m.type==='source-ball')&&m.wicket)void push?.notify(id).catch(()=>undefined);
    }
  );
  const db = new Database({url:overrides.databaseUrl ?? (overrides.dbPath !== undefined ? '' : process.env.DATABASE_URL), path:dbPath});
  book = new Scorebook({ dbPath, jwtSecret, ai, admin }, hub, db);
  await book.init();
  push=new WicketPush(db);
  await push.init();
  const radarKey=process.env.SPORTRADAR_API_KEY||process.env.SPORT_TRADER_CRICKETER_API;
  const radarLevel=process.env.SPORTRADAR_ACCESS_LEVEL||'t';
  if(radarKey && radarLevel!=='t' && radarLevel!=='p')throw Error('SPORTRADAR_ACCESS_LEVEL must be t or p');
  const publish=(id:string,message:unknown)=>hub.emit(id,message);
  const liveFeed = radarKey
    ? new SportradarFeed(book.db,publish,radarKey,radarLevel as 't'|'p',ai)
    : new CricbuzzFeed(book.db,publish,fetch,ai);
  await liveFeed.init();
  if (redis) void redis.start((payload) => hub.fromRemote(payload));

  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('access-control-allow-origin', '*');
    reply.header('access-control-allow-headers', 'authorization, content-type');
    reply.header('access-control-allow-methods', 'GET,POST,OPTIONS');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    if (request.method === 'OPTIONS') return reply.code(204).send();
  });
  app.setErrorHandler((error, _request, reply) => {
    const status = error instanceof Error && 'statusCode' in error ? Number((error as Error & { statusCode?: number }).statusCode) : 500;
    const message = status >= 500 ? 'Server error' : error instanceof Error ? error.message : 'Request failed';
    reply.code(status).send({ error: message });
  });

  const fail = (reply: FastifyReply, error: unknown) => {
    const status = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500;
    const message = error instanceof Error ? error.message : 'Server error';
    return reply.code(status || 500).send({ error: status >= 500 ? 'Server error' : message });
  };

  const userFor = async (request: FastifyRequest): Promise<PublicUser | null> => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return null;
    const token = readToken(header.slice(7).trim(), jwtSecret);
    if (!token) return null;
    return (await book.userById(token.sub));
  };
  const requireUser = async (request: FastifyRequest, reply: FastifyReply): Promise<PublicUser | null> => {
    const user = (await userFor(request));
    if (!user) {
      reply.code(401).send({ error: 'Unauthorized' });
      return null;
    }
    return user;
  };

  app.get('/api/health', async () => ({ status: 'ok' }));
  app.get('/api/push/config',async()=>({enabled:push!.enabled,publicKey:push!.enabled?push!.publicKey:null}));
  app.post('/api/push/subscribe',async(request,reply)=>{
    const user=await requireUser(request,reply);if(!user)return;
    const body=request.body as {matchId?:string;subscription?:Parameters<WicketPush['subscribe']>[2]};
    if(!body?.matchId||(!(await book.matchExists(body.matchId))&&!(await liveFeed.has(body.matchId))))
      return reply.code(404).send({error:'Match not found'});
    try{await push!.subscribe(user.id,body.matchId,body.subscription!);return {ok:true}}catch(error){return fail(reply,error)}
  });
  app.post('/api/push/unsubscribe',async(request,reply)=>{
    const user=await requireUser(request,reply);if(!user)return;
    const body=request.body as {matchId?:string;endpoint?:string};
    if(!body?.matchId||!body.endpoint)return reply.code(400).send({error:'Invalid subscription'});
    await push!.unsubscribe(user.id,body.matchId,body.endpoint);return {ok:true};
  });
  app.get('/api/live-matches', async () => (await liveFeed.list()));
  app.get('/api/live-matches/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const match = (await liveFeed.get(id));
    return match ? { match, openPrediction:(await liveFeed.openPrediction(id)),summary:await book.latestSummary(id) } : reply.code(404).send({ error:'Match not found' });
  });
  app.get('/api/live-matches/:id/balls', async (request, reply) => {
    const { id } = request.params as { id: string };
    const since = Number((request.query as {since?:string}).since ?? 0);
    if (!(await liveFeed.has(id))) return reply.code(404).send({ error:'Match not found' });
    if (!Number.isInteger(since) || since < 0) return reply.code(400).send({error:'Invalid sequence'});
    return { balls:(await liveFeed.balls(id,since)) };
  });
  app.get('/api/live-matches/:id/scorecard', async (request, reply) => {
    const { id } = request.params as { id: string };
    return (await liveFeed.has(id)) ? { card:(await liveFeed.scorecard(id)) } : reply.code(404).send({error:'Match not found'});
  });
  app.post('/api/auth/signup', async (request, reply) => {
    const body = request.body as { email?: string; password?: string; name?: string };
    const email = (body?.email ?? '').trim().toLowerCase();
    const name = (body?.name ?? '').trim().replace(/\s+/g, ' ');
    const password = body?.password ?? '';
    if (!validEmail(email) || password.length < 8 || name.length < 1 || name.length > 40) {
      return reply.code(400).send({ error: 'Need a real email, a name, and a password of 8 or more characters' });
    }
    try {
      const user = (await book.signup(email, password, name));
      return { token: signToken(user.id, jwtSecret), user };
    } catch (error) {
      return fail(reply, error);
    }
  });
  app.post('/api/auth/login', async (request, reply) => {
    const body = request.body as { email?: string; password?: string };
    try {
      const user = (await book.login((body?.email ?? '').trim().toLowerCase(), body?.password ?? ''));
      return { token: signToken(user.id, jwtSecret), user };
    } catch (error) {
      return fail(reply, error);
    }
  });

  app.get('/api/matches', async () => {
    const demo=await book.listMatches();
    const live=(await liveFeed.list()).matches.map(m=>({
      ...m,name:m.info.team1.teamName+' v '+m.info.team2.teamName,
      venue:m.info.venueInfo?.ground??'',status:m.info.state,
      teams:[m.info.team1.teamName,m.info.team2.teamName]
    }));
    return {matches:[...live,...demo]};
  });
  app.get('/api/matches/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if(await liveFeed.has(id))return {match:await liveFeed.get(id),card:(await liveFeed.scorecard(id)),
      openPrediction:await liveFeed.openPrediction(id)};
    if (!(await book.matchExists(id))) return reply.code(404).send({ error: 'Match not found' });
    const user = (await userFor(request));
    const card = (await book.card(id));
    const yours = user && card.openPrediction ? (await book.yourPrediction(id, user.id, card.openPrediction.innings, card.openPrediction.over)) : null;
    return { match: (await book.listMatches()).find((match) => match.id === id), card, thisOver: (await book.thisOver(id)), summary: (await book.latestSummary(id)), yours };
  });
  app.get('/api/matches/:id/balls', async (request, reply) => {
    const { id } = request.params as { id: string };
    if(await liveFeed.has(id)) {
      const query=request.query as {since?:string;tail?:string};
      const since=Number(query.since??0);
      if(!Number.isSafeInteger(since)||since<0)return reply.code(400).send({error:'Invalid sequence'});
      const balls=await liveFeed.balls(id,since,100000);
      if(query.tail) {
        const tail=Number(query.tail);
        if(!Number.isInteger(tail)||tail<1||tail>200)return reply.code(400).send({error:'tail must be 1..200'});
        return {balls:balls.slice(-tail).map(wireSourceBall)};
      }
      return {balls:balls.map(wireSourceBall)};
    }
    if (!(await book.matchExists(id))) return reply.code(404).send({ error: 'Match not found' });
    const query = request.query as { since?: string; tail?: string };
    if (query.tail) {
      const count = Number(query.tail);
      if (!Number.isInteger(count) || count < 1 || count > 200) return reply.code(400).send({ error: 'tail must be 1..200' });
      return { balls: (await book.tail(id, count)) };
    }
    const since = query.since === undefined ? 0 : Number(query.since);
    if (!Number.isInteger(since) || since < 0) return reply.code(400).send({ error: 'since must be a sequence number' });
    return { balls: (await book.ballsAfter(id, since)) };
  });
  app.post('/api/matches/:id/predictions', async (request, reply) => {
    const user = (await requireUser(request, reply));
    if (!user) return;
    const { id } = request.params as { id: string };
    if (!(await book.matchExists(id)) && !(await liveFeed.has(id))) return reply.code(404).send({ error: 'Match not found' });
    const body = request.body as { innings?: number; over?: number; bucket?: Bucket };
    if (!body?.bucket || !BUCKETS.has(body.bucket)) return reply.code(400).send({ error: 'bucket must be 0-5, 6-10 or 11+' });
    try {
      return (await liveFeed.has(id))
        ? (await liveFeed.predict(id,user.id,Number(body.innings),Number(body.over),body.bucket))
        : await book.predict(id, user.id, Number(body.innings), Number(body.over), body.bucket);
    } catch (error) {
      return fail(reply, error);
    }
  });
  app.get('/api/matches/:id/leaderboard', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!(await book.matchExists(id)) && !(await liveFeed.has(id))) return reply.code(404).send({ error: 'Match not found' });
    return { leaderboard: (await book.leaderboard(id)) };
  });
  app.post('/api/matches/:id/chat', async (request, reply) => {
    const user = (await requireUser(request, reply));
    if (!user) return;
    const { id } = request.params as { id: string };
    if (!(await book.matchExists(id)) && !(await liveFeed.has(id))) return reply.code(404).send({ error: 'Match not found' });
    const text = (request.body as { text?: string })?.text ?? '';
    try {
      return await book.chat(id, user, text);
    } catch (error) {
      return fail(reply, error);
    }
  });
  app.get('/api/matches/:id/chat', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!(await book.matchExists(id)) && !(await liveFeed.has(id))) return reply.code(404).send({ error: 'Match not found' });
    return { messages: (await book.chatHistory(id)) };
  });
  app.post('/api/matches/:id/ask', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!(await book.matchExists(id)) && !(await liveFeed.has(id))) return reply.code(404).send({ error: 'Match not found' });
    const question = (request.body as { question?: string })?.question ?? '';
    if (!question.trim()) return reply.code(400).send({ error: 'Ask a question' });
    const user = (await userFor(request));
    const actor=user?.id??request.ip,now=Date.now();
    const stamps=(askWindow.get(actor)??[]).filter(stamp=>now-stamp<60_000);
    if(stamps.length>=12)return reply.code(429).send({error:'Ask again in a minute'});
    stamps.push(now);askWindow.set(actor,stamps);
    if(askWindow.size>5000)for(const [key,values]of askWindow)if(!values.some(stamp=>now-stamp<60_000))askWindow.delete(key);
    try {
      return (await liveFeed.has(id)) ? (await liveFeed.ask(id,question.slice(0,300))) : await book.ask(id, question.slice(0, 300), user?.id ?? request.ip);
    } catch (error) {
      return fail(reply, error);
    }
  });
  app.post('/api/matches/:id/simulate', async (request, reply) => {
    const user = (await requireUser(request, reply));
    if (!user) return;
    if (user.role !== 'admin') return reply.code(403).send({ error: 'Admin only' });
    const { id } = request.params as { id: string };
    const body = request.body as DeliverySpec | undefined;
    const spec = body && Object.keys(body).length ? body : undefined;
    try {
      const ball = await book.simulate(id, spec);
      return { ball };
    } catch (error) {
      return fail(reply, error);
    }
  });

  const dist = resolve(fileURLToPath(new URL('../../../apps/frontend/dist', import.meta.url)));
  if (existsSync(dist)) {
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api')) return reply.code(404).send({ error: 'Not found' });
      const url = new URL(request.url, 'http://localhost');
      const requested = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const file = resolve(dist, requested);
      const inside = file === dist || file.startsWith(dist + '\\') || file.startsWith(dist + '/');
      const target = inside && existsSync(file) && statSync(file).isFile() ? file : join(dist, 'index.html');
      return reply.type(MIME[extname(target)] ?? 'application/octet-stream').send(createReadStream(target));
    });
  }

  await app.ready();
  const wss = new WebSocketServer({ noServer: true });
  app.server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
  });
  wss.on('connection', async (ws, request) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const matchId = url.searchParams.get('matchId') ?? '';
    const sinceRaw = Number(url.searchParams.get('since') ?? 0);
    if ((await liveFeed.has(matchId)) && Number.isInteger(sinceRaw) && sinceRaw >= 0) {
      const live: LiveSocket = { ws, matchId, lastSent:sinceRaw, replaying:true, queue:[] };
      hub.add(live);
      let batch=await liveFeed.balls(matchId,sinceRaw);
      while(batch.length) {
        for (const ball of batch) { sendRaw(ws,ball); live.lastSent=ball.seq; }
        if(batch.length<5000)break;
        batch=await liveFeed.balls(matchId,live.lastSent);
      }
      sendRaw(ws,{type:'source-live',match:(await liveFeed.get(matchId)),openPrediction:(await liveFeed.openPrediction(matchId)),summary:await book.latestSummary(matchId)});
      sendRaw(ws,{type:'source-stats',card:(await liveFeed.scorecard(matchId))});
      hub.finishReplay(live);
      ws.on('close', () => hub.remove(live));
      ws.on('error', () => hub.remove(live));
      return;
    }
    if (!(await book.matchExists(matchId)) || !Number.isInteger(sinceRaw) || sinceRaw < 0) {
      ws.close(1008, 'bad match');
      return;
    }
    const live: LiveSocket = { ws, matchId, lastSent: sinceRaw, replaying: true, queue: [] };
    hub.add(live);
    for (const ball of (await book.ballsAfter(matchId, sinceRaw))) {
      sendRaw(ws, ball);
      live.lastSent = ball.seq;
    }
    sendRaw(ws, { type: 'live', seq: live.lastSent, card: (await book.card(matchId)) });
    hub.finishReplay(live);
    ws.on('close', () => hub.remove(live));
    ws.on('error', () => hub.remove(live));
  });

  const ping = setInterval(() => {
    for (const client of wss.clients) if (client.readyState === client.OPEN) client.ping();
  }, 25_000);

  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    if (stopped) return;
    try {
      const leader = redis ? await redis.holdLeader('krikbuzz:simulator') : true;
      if (leader) await book.simulate('demo');
    } catch (error) {
      console.error('Simulator kept the next ball', error instanceof Error ? error.message : error);
    }
    if (!stopped) timer = setTimeout(loop, ballIntervalMs);
  };
  if (simulate) timer = setTimeout(loop, Math.min(400, ballIntervalMs));
  const liveEnabled = process.env.NODE_ENV === 'production'
    ? process.env.LIVE_DATA_ENABLED === '1' && Boolean(radarKey)
    : Boolean(radarKey) || process.env.CRICBUZZ_LIVE !== '0';
  if (overrides.liveFeed ?? (overrides.dbPath === undefined && liveEnabled)) void liveFeed.start();

  return {
    app,
    book,
    hub,
    async stop() {
      stopped = true;
      await liveFeed.stop();
      if (timer) clearTimeout(timer);
      clearInterval(ping);
      for (const client of wss.clients) client.close();
      wss.close();
      redis?.quit();
      await app.close();
      (await book.close());
    }
  };
}

function adminFromEnv(): AppOptions['admin'] {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) return { email, password, name: process.env.ADMIN_NAME || 'Match Referee' };
  if (process.env.NODE_ENV === 'production') return null;
  return { email: 'admin@krikbuzz.live', password: 'pitch-admin-9', name: 'Match Referee' };
}
