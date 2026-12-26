import { randomUUID } from 'node:crypto';
import { Database, isUniqueViolation } from './database.js';
import { answerFromScorecard, templateLine } from './facts.js';
import { commentaryFor, moderateText, rephraseAnswer } from './ai.js';
import { hashPassword, verifyPassword, type PublicUser, type Role } from './auth.js';
import {
  applyDelivery,
  initialState,
  openPrediction,
  overCall,
  predictionPoints,
  projectScorecard,
  randomSpec,
  type BallRecord,
  type Bucket,
  type DeliverySpec,
  type LiveState,
  type Scorecard
} from './engine.js';
import { Hub } from './hub.js';

class Mutex {
  private tail: Promise<void> = Promise.resolve();
  run<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }
}

export type AppOptions = {
  dbPath: string;
  jwtSecret: string;
  ai: boolean;
  admin: { email: string; password: string; name: string } | null;
};

export class Scorebook {
  private readonly ballLock = new Mutex();
  private readonly decorations = new Set<Promise<void>>();
  private readonly askWindow = new Map<string, number[]>();
  constructor(private readonly options: AppOptions, private readonly hub: Hub, readonly db: Database) {}
  async init() {
    await this.db.transaction(async()=>{
      await this.db.lock('krikbuzz:schema');
      await this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('fan','admin')), created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, venue TEXT NOT NULL, status TEXT NOT NULL, state_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS balls (
        match_id TEXT NOT NULL, seq INTEGER NOT NULL, cycle INTEGER NOT NULL, innings INTEGER NOT NULL,
        over_no INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (match_id, seq)
      );
      CREATE INDEX IF NOT EXISTS balls_over ON balls(match_id, cycle, innings, over_no);
      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY, match_id TEXT NOT NULL, cycle INTEGER NOT NULL, innings INTEGER NOT NULL,
        over_no INTEGER NOT NULL, user_id TEXT NOT NULL, bucket TEXT NOT NULL, points INTEGER, created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, innings, over_no, user_id)
      );
      CREATE TABLE IF NOT EXISTS chat (
        id INTEGER PRIMARY KEY AUTOINCREMENT, match_id TEXT NOT NULL, user_id TEXT NOT NULL,
        user_name TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, match_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS summaries (
        match_id TEXT NOT NULL, cycle INTEGER NOT NULL, innings INTEGER NOT NULL, highlights TEXT NOT NULL,
        PRIMARY KEY (match_id, cycle, innings)
      );
      `);
    });
    (await this.ensureMatch('demo'));
    (await this.heal('demo'));
    if (this.options.admin) (await this.ensureAdmin(this.options.admin));
  }

  async close() {
    await Promise.all(this.decorations);
    (await this.db.close());
  }

  private async ensureAdmin(admin: { email: string; password: string; name: string }) {
    const email = admin.email.toLowerCase();
    const existing = (await this.db.prepare('SELECT id FROM users WHERE email = ?').get(email)) as { id: string } | undefined;
    if (existing) {
      (await this.db.prepare(`UPDATE users SET role = 'admin' WHERE email = ?`).run(email));
      return;
    }
    (await this.db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      randomUUID(), email, admin.name, hashPassword(admin.password), 'admin', new Date().toISOString()
    ));
  }

  private async ensureMatch(id: string) {
    const row = (await this.db.prepare('SELECT id FROM matches WHERE id = ?').get(id));
    if (row) return;
    (await this.db.prepare('INSERT INTO matches (id, name, venue, status, state_json) VALUES (?, ?, ?, ?, ?)').run(
      id, 'Malabar Tide vs Deccan Voltage', 'Fort Kochi Night Harbour', 'live', JSON.stringify(initialState(1))
    ));
  }

  /** The crease is rebuilt by replaying the current cycle's specs. The cache is only a mirror. */
  async heal(matchId: string) {
    const max = (await this.db.prepare('SELECT MAX(cycle) AS cycle FROM balls WHERE match_id = ?').get(matchId)) as { cycle: number | null };
    if (!max.cycle) {
      (await this.saveState(matchId, initialState(1)));
      return;
    }
    const rows = (await this.db.prepare('SELECT body FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq').all(matchId, max.cycle)) as Array<{ body: string }>;
    let state = initialState(max.cycle);
    for (const row of rows) {
      const ball = JSON.parse(row.body) as BallRecord;
      state = applyDelivery(state, ball.spec).next;
    }
    (await this.saveState(matchId, state));
  }

  private async saveState(matchId: string, state: LiveState) {
    (await this.db.prepare('UPDATE matches SET state_json = ? WHERE id = ?').run(JSON.stringify(state), matchId));
  }

  async readState(matchId: string): Promise<LiveState> {
    const row = (await this.db.prepare('SELECT state_json FROM matches WHERE id = ?').get(matchId)) as { state_json: string } | undefined;
    if (!row) throw Object.assign(new Error('Match not found'), { statusCode: 404 });
    return JSON.parse(row.state_json) as LiveState;
  }

  async matchExists(matchId: string): Promise<boolean> {
    return Boolean((await this.db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId)));
  }

  async listMatches() {
    const rows = (await this.db.prepare('SELECT id, name, venue, status FROM matches').all()) as Array<{ id: string; name: string; venue: string; status: string }>;
    return rows.map((match) => ({ ...match, teams: ['Malabar Tide', 'Deccan Voltage'] }));
  }

  async card(matchId: string): Promise<Scorecard> {
    return projectScorecard((await this.readState(matchId)));
  }

  async ballsAfter(matchId: string, since: number): Promise<BallRecord[]> {
    return ((await this.db.prepare('SELECT body FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq').all(matchId, since)) as Array<{ body: string }>).map((row) => JSON.parse(row.body) as BallRecord);
  }

  async ballsBetween(matchId: string, afterSeq: number, beforeSeq: number): Promise<BallRecord[]> {
    return ((await this.db.prepare('SELECT body FROM balls WHERE match_id = ? AND seq > ? AND seq < ? ORDER BY seq').all(matchId, afterSeq, beforeSeq)) as Array<{ body: string }>).map((row) => JSON.parse(row.body) as BallRecord);
  }

  async tail(matchId: string, count: number): Promise<BallRecord[]> {
    const rows = (await this.db.prepare('SELECT body FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT ?').all(matchId, count)) as Array<{ body: string }>;
    return rows.reverse().map((row) => JSON.parse(row.body) as BallRecord);
  }

  async thisOver(matchId: string): Promise<BallRecord[]> {
    const state = (await this.readState(matchId));
    if (state.deliveriesThisOver === 0) return [];
    const over = Math.floor(state.legalBalls / 6) + 1;
    return ((await this.db.prepare('SELECT body FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_no = ? ORDER BY seq').all(matchId, state.cycle, state.innings, over)) as Array<{ body: string }>).map((row) => JSON.parse(row.body) as BallRecord);
  }

  async maxSeq(matchId: string): Promise<number> {
    const row = (await this.db.prepare('SELECT MAX(seq) AS seq FROM balls WHERE match_id = ?').get(matchId)) as { seq: number | null };
    return row.seq ?? 0;
  }

  async latestSummary(matchId: string): Promise<string[] | null> {
    const row = (await this.db.prepare('SELECT highlights FROM summaries WHERE match_id = ? ORDER BY cycle DESC, innings DESC LIMIT 1').get(matchId)) as { highlights: string } | undefined;
    return row ? (JSON.parse(row.highlights) as string[]) : null;
  }

  async signup(email: string, password: string, name: string): Promise<PublicUser> {
    const id = randomUUID();
    try {
      (await this.db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id, email, name, hashPassword(password), 'fan', new Date().toISOString()
      ));
    } catch (error) {
      if (isUniqueViolation(error)) throw Object.assign(new Error('Email already registered'), { statusCode: 409 });
      throw error;
    }
    return { id, email, name, role: 'fan' };
  }

  async login(email: string, password: string): Promise<PublicUser> {
    const row = (await this.db.prepare('SELECT id, email, name, role, password_hash FROM users WHERE email = ?').get(email)) as
      | { id: string; email: string; name: string; role: Role; password_hash: string }
      | undefined;
    if (!row || !verifyPassword(password, row.password_hash)) throw Object.assign(new Error('Wrong email or password'), { statusCode: 401 });
    return { id: row.id, email: row.email, name: row.name, role: row.role };
  }

  async userById(id: string): Promise<PublicUser | null> {
    const row = (await this.db.prepare('SELECT id, email, name, role FROM users WHERE id = ?').get(id)) as PublicUser | undefined;
    return row ?? null;
  }

  async append(matchId: string, spec: DeliverySpec): Promise<BallRecord> {
    return this.ballLock.run(async () => {
      let ball!: BallRecord;
      let applied!: ReturnType<typeof applyDelivery>;
      if(this.db.isPostgres) {
        let committed=false;
        for(let attempt=0;attempt<10&&!committed;attempt++) {
          const row=await this.db.prepare('SELECT state_json,(SELECT COALESCE(MAX(seq),0) FROM balls WHERE match_id=?) AS seq FROM matches WHERE id=?')
            .get(matchId,matchId) as {state_json:string;seq:number}|undefined;
          if(!row)throw Object.assign(new Error('Match not found'),{statusCode:404});
          try {applied=applyDelivery(JSON.parse(row.state_json) as LiveState,spec)}
          catch(error){throw Object.assign(error instanceof Error?error:new Error('Bad delivery'),{statusCode:400})}
          ball={...applied.ball,seq:Number(row.seq)+1,matchId,commentary:null,commentarySource:null,ts:new Date().toISOString()};
          if(!this.options.ai){ball.commentary=templateLine(ball);ball.commentarySource='scorebook'}
          // The state comparison serializes competing writers. All changes commit in one statement.
          let sql='WITH locked AS (SELECT pg_advisory_xact_lock(hashtext(?))), '+
            'changed AS (UPDATE matches SET state_json=? FROM locked WHERE matches.id=? AND state_json=? RETURNING matches.id), '+
            'inserted AS (INSERT INTO balls (match_id,seq,cycle,innings,over_no,body) SELECT id,?::integer,?::integer,?::integer,?::integer,?::text FROM changed RETURNING seq)';
          const args:unknown[]=['match:'+matchId,JSON.stringify(applied.next),matchId,row.state_json,ball.seq,ball.cycle,ball.innings,ball.over,JSON.stringify(ball)];
          if(applied.completedOver) {
            const o=applied.completedOver;
            sql+=', scored AS (UPDATE predictions SET points=CASE bucket WHEN \'0-5\' THEN ?::integer WHEN \'6-10\' THEN ?::integer WHEN \'11+\' THEN ?::integer END '+
              'WHERE match_id=? AND cycle=? AND innings=? AND over_no=? AND points IS NULL AND EXISTS(SELECT 1 FROM changed) RETURNING id)';
            args.push(predictionPoints('0-5',o.runs),predictionPoints('6-10',o.runs),predictionPoints('11+',o.runs),matchId,o.cycle,o.innings,o.over);
          }
          if(applied.highlights) {
            sql+=', summary AS (INSERT INTO summaries (match_id,cycle,innings,highlights) SELECT id,?::integer,?::integer,?::text FROM changed '+
              'ON CONFLICT(match_id,cycle,innings) DO UPDATE SET highlights=excluded.highlights RETURNING innings)';
            args.push(ball.cycle,ball.innings,JSON.stringify(applied.highlights));
          }
          const result=await this.db.prepare(sql+' SELECT seq FROM inserted').all(...args);
          committed=result.length===1;
        }
        if(!committed)throw Object.assign(new Error('Concurrent score update'),{statusCode:409});
      } else await this.db.transaction(async () => {
        await this.db.lock('match:' + matchId);
        const row=await this.db.prepare('SELECT state_json,(SELECT COALESCE(MAX(seq),0) FROM balls WHERE match_id=?) AS seq FROM matches WHERE id=?')
          .get(matchId,matchId) as {state_json:string;seq:number}|undefined;
        if(!row)throw Object.assign(new Error('Match not found'),{statusCode:404});
        const state=JSON.parse(row.state_json) as LiveState;
        try {
          applied = applyDelivery(state, spec);
        } catch (error) {
          throw Object.assign(error instanceof Error ? error : new Error('Bad delivery'), { statusCode: 400 });
        }
        const seq = Number(row.seq) + 1;
        ball = { ...applied.ball, seq, matchId, commentary: null, commentarySource: null, ts: new Date().toISOString() };
        if(!this.options.ai){ball.commentary=templateLine(ball);ball.commentarySource='scorebook'}
        (await this.db.prepare('INSERT INTO balls (match_id, seq, cycle, innings, over_no, body) VALUES (?, ?, ?, ?, ?, ?)').run(
          matchId, seq, ball.cycle, ball.innings, ball.over, JSON.stringify(ball)
        ));
        (await this.saveState(matchId, applied.next));
        if (applied.completedOver) (await this.scoreOver(matchId, applied.completedOver.cycle, applied.completedOver.innings, applied.completedOver.over, applied.completedOver.runs));
        if (applied.highlights) {
          (await this.db.prepare('INSERT INTO summaries (match_id, cycle, innings, highlights) VALUES (?, ?, ?, ?) ON CONFLICT(match_id, cycle, innings) DO UPDATE SET highlights = excluded.highlights').run(
            matchId, ball.cycle, ball.innings, JSON.stringify(applied.highlights)
          ));
        }
      });
      this.hub.emit(matchId, ball);
      if (applied.completedOver) {
        this.hub.emit(matchId, { type: 'over-scored', innings: applied.completedOver.innings, over: applied.completedOver.over, runs: applied.completedOver.runs, cycle: applied.completedOver.cycle });
        this.hub.emit(matchId, {type:'leaderboard-update'});
      }
      if (applied.highlights) this.hub.emit(matchId, { type: 'summary', cycle: ball.cycle, innings: ball.innings, highlights: applied.highlights });
      this.hub.emit(matchId, { type: 'card', card: projectScorecard(applied.next), openPrediction: openPrediction(applied.next) });
      if (applied.next.cycle > ball.cycle) {
        this.hub.emit(matchId, { type: 'result', cycle: ball.cycle, text: applied.next.banner });
      }
      if(this.options.ai) {
        const task=this.decorate(ball).catch(()=>undefined);
        this.decorations.add(task);
        void task.finally(()=>this.decorations.delete(task));
      }
      return ball;
    });
  }

  private async scoreOver(matchId: string, cycle: number, innings: number, over: number, runs: number) {
    const rows = (await this.db.prepare('SELECT id, bucket FROM predictions WHERE match_id = ? AND cycle = ? AND innings = ? AND over_no = ? AND points IS NULL').all(matchId, cycle, innings, over)) as Array<{ id: string; bucket: Bucket }>;
    const update = this.db.prepare('UPDATE predictions SET points = ? WHERE id = ?');
    for (const row of rows) await update.run(predictionPoints(row.bucket, runs), row.id);
  }

  private async decorate(ball: BallRecord) {
    const line = await commentaryFor(ball, this.options.ai);
    const current = (await this.db.prepare('SELECT body FROM balls WHERE match_id = ? AND seq = ?').get(ball.matchId, ball.seq)) as { body: string } | undefined;
    if (!current) return;
    const updated = { ...(JSON.parse(current.body) as BallRecord), commentary: line.text, commentarySource: line.source };
    (await this.db.prepare('UPDATE balls SET body = ? WHERE match_id = ? AND seq = ?').run(JSON.stringify(updated), ball.matchId, ball.seq));
    this.hub.emit(ball.matchId, { type: 'commentary', seq: ball.seq, text: line.text, source: line.source });
  }

  async simulate(matchId: string, spec?: DeliverySpec): Promise<BallRecord> {
    return (await this.append(matchId, spec ?? randomSpec()));
  }

  async predict(matchId: string, userId: string, innings: number, over: number, bucket: Bucket) {
    return this.ballLock.run(async () => {
      return (await this.db.transaction(async () => {
        await this.db.lock('match:' + matchId);
        const state = (await this.readState(matchId));
        const call = overCall(state, innings, over);
        if (call === 'locked') throw Object.assign(new Error('That over has started'), { statusCode: 409 });
        if (call === 'closed') throw Object.assign(new Error('That over is closed'), { statusCode: 409 });
        try {
          (await this.db.prepare('INSERT INTO predictions (id, match_id, cycle, innings, over_no, user_id, bucket, points, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)').run(
            randomUUID(), matchId, state.cycle, innings, over, userId, bucket, new Date().toISOString()
          ));
        } catch (error) {
          if (isUniqueViolation(error)) throw Object.assign(new Error('Already predicted this over'), { statusCode: 409 });
          throw error;
        }
        return { innings, over, bucket, cycle: state.cycle };
      }));
    });
  }

  async yourPrediction(matchId: string, userId: string, innings: number, over: number): Promise<string | null> {
    const state = (await this.readState(matchId));
    const row = (await this.db.prepare('SELECT bucket FROM predictions WHERE match_id = ? AND cycle = ? AND innings = ? AND over_no = ? AND user_id = ?').get(matchId, state.cycle, innings, over, userId)) as { bucket: string } | undefined;
    return row?.bucket ?? null;
  }

  async leaderboard(matchId: string) {
    const rows = (await this.db.prepare(`
      SELECT u.id AS "userId", u.name AS name,
        COALESCE(SUM(p.points), 0) AS points,
        SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact,
        SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS close,
        COUNT(*) AS predictions
      FROM predictions p JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      GROUP BY u.id
      ORDER BY points DESC, exact DESC, u.name ASC
    `).all(matchId)) as Array<{ userId: string; name: string; points: number; exact: number; close: number; predictions: number }>;
    return rows.map((row, index) => ({ ...row, rank: index + 1, points: Number(row.points), exact: Number(row.exact), close: Number(row.close), predictions: Number(row.predictions) }));
  }

  async chat(matchId: string, user: PublicUser, text: string) {
    const clean = text.trim().replace(/\s+/g, ' ');
    if (!clean) throw Object.assign(new Error('Say something first'), { statusCode: 400 });
    if (clean.length > 240) throw Object.assign(new Error('Keep it to 240 characters'), { statusCode: 400 });
    await this.db.transaction(async () => {
      await this.db.lock('chat:' + matchId + ':' + user.id);
      const recent = (await this.db.prepare('SELECT created_at FROM chat_attempts WHERE match_id = ? AND user_id = ? ORDER BY id DESC LIMIT 5').all(matchId, user.id)) as Array<{ created_at: string }>;
      if (recent.length === 5 && Date.now() - new Date(recent[4].created_at).getTime() < 10_000) {
        throw Object.assign(new Error('Five messages in ten seconds is the limit'), { statusCode: 429 });
      }
      (await this.db.prepare('INSERT INTO chat_attempts (match_id, user_id, created_at) VALUES (?, ?, ?)').run(matchId, user.id, new Date().toISOString()));
    });
    if (await moderateText(clean, this.options.ai)) throw Object.assign(new Error('Blocked by moderation'), { statusCode: 422 });
    const created = new Date().toISOString();
    const info = await this.db.prepare('INSERT INTO chat (match_id, user_id, user_name, text, created_at) VALUES (?, ?, ?, ?, ?)').run(matchId, user.id, user.name, clean, created);
    const decision = { id:Number(info.lastInsertRowid),name:user.name,text:clean,ts:created,type:'chat' as const };
    this.hub.emit(matchId, decision);
    return decision;
  }

  async chatHistory(matchId: string) {
    const rows = (await this.db.prepare('SELECT id, user_name AS name, text, created_at AS ts FROM chat WHERE match_id = ? ORDER BY id DESC LIMIT 40').all(matchId)) as Array<{ id: number; name: string; text: string; ts: string }>;
    return rows.reverse().map(row=>({...row,id:Number(row.id)}));
  }

  async ask(matchId: string, question: string, actor: string) {
    const now = Date.now();
    const stamps = (this.askWindow.get(actor) ?? []).filter((stamp) => now - stamp < 60_000);
    if (stamps.length >= 12) throw Object.assign(new Error('Ask again in a minute'), { statusCode: 429 });
    stamps.push(now);
    this.askWindow.set(actor, stamps);
    const card = (await this.card(matchId));
    const last = (await this.tail(matchId, 1))[0];
    const lastDelivery = last ? `${last.bowler} to ${last.batter}: ${last.outcome}${last.wicket ? `, ${last.wicket.kind}` : ''}.` : null;
    const factual = answerFromScorecard(card, question, lastDelivery);
    const answer = await rephraseAnswer(factual, this.options.ai);
    return { answer };
  }
}
