import { type Database, isUniqueViolation } from './database.js';
import { randomUUID } from 'node:crypto';
import { predictionPoints, type Bucket } from './engine.js';
import { rephraseAnswer, sourceCommentaryFor, sourceLine } from './ai.js';

export type LiveTeam = { teamId: number; teamName: string; teamSName: string };
type Info = {
  matchId: number; matchDesc: string; seriesName: string; matchFormat: string;
  state: string; status: string; team1: LiveTeam; team2: LiveTeam;
  venueInfo?: { ground?: string; city?: string };
};
type Mini = {
  inningsId: number; batTeam?: { teamId: number; teamScore: number; teamWkts: number };
  overs?: number; currentRunRate?: number; status?: string;
  batsmanStriker?: { name: string; runs: number; balls: number };
  batsmanNonStriker?: { name: string; runs: number; balls: number };
  bowlerStriker?: { name: string; overs: number; runs: number; wickets: number };
};
type SourceEvent = {
  commType?: string; inningsId?: number; ballMetric?: number; timestamp?: number;
  teamName?: string; event?: string[]; commText?: string;
  batsmanDetails?: { playerName?: string }; bowlerDetails?: { playerName?: string };
};
export type LiveMatch = {
  id: string; info: Info; scores: unknown; mini: Mini | null;
  fetchedAt: string; lastBallAt: number | null; sourceUrl: string;
  sourceName?: string;
};
export type LiveBall = {
  type: 'source-ball'; matchId: string; seq: number; innings: number; metric: number;
  timestamp: number; team: string; batter: string; bowler: string;
  outcome: string; batterRuns: number; wicket: { kind: string; batter: string } | null;
  totalRuns: number | null; legal: boolean;
  commentary?:string; commentarySource?:'scorebook'|'model';
};
type SourceInnings = {
  inningsId:number; batTeamDetails?:{batTeamName?:string;batsmenData?:Record<string,{batName?:string;runs?:number;balls?:number;fours?:number;sixes?:number}>};
  bowlTeamDetails?:{bowlTeamName?:string;bowlersData?:Record<string,{bowlName?:string;overs?:number;runs?:number;wickets?:number}>};
  scoreDetails?:{runs?:number;wickets?:number;overs?:number};
};
type InningsCard = {
  innings:number; team:string; runs:number|null; wickets:number|null; overs:number|null;
  batters:Array<{name:string;runs:number;balls:number;fours:number;sixes:number}>;
  bowlers:Array<{name:string;overs:number;runs:number;wickets:number}>;
};

// Next.js embeds JSON in its flight stream. Parse data only, never execute scripts.
export function flightData(html: string): string {
  return [...html.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)]
    .flatMap(m => { try { const part: unknown = JSON.parse(m[1])[1]; return typeof part === 'string' ? [part] : []; } catch { return []; } })
    .join('');
}

export function jsonAt(text: string, start: number): unknown {
  if (start < 0 || !['{','['].includes(text[start])) return null;
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

function values(text: string, key: string): unknown[] {
  const marker = '"' + key + '":';
  const found: unknown[] = [];
  let pos = 0;
  while ((pos = text.indexOf(marker, pos)) >= 0) {
    const start = pos + marker.length;
    if (text[start] === '{' || text[start] === '[') found.push(jsonAt(text, start));
    pos = start;
  }
  return found.filter(Boolean);
}

export function parseListing(html: string): Array<{ info: Info; scores: unknown }> {
  const flight = flightData(html);
  const result = new Map<number, { info: Info; scores: unknown }>();
  for (const match of flight.matchAll(/"matchInfo":\{/g)) {
    const start = match.index! + match[0].length - 1;
    const info = jsonAt(flight, start) as Info | null;
    if (!info?.matchId || !info.team1?.teamName || !info.team2?.teamName) continue;
    const next = flight.slice(start + JSON.stringify(info).length);
    const scoreMarker = next.indexOf('"matchScore":');
    const followingMatch = next.indexOf('"matchInfo":');
    const scores = scoreMarker >= 0 && (followingMatch < 0 || scoreMarker < followingMatch)
      ? jsonAt(next, scoreMarker + '"matchScore":'.length) : null;
    if (!result.has(info.matchId)) result.set(info.matchId, { info, scores });
  }
  return [...result.values()];
}

export function parseDetail(html: string) {
  const flight = flightData(html);
  const mini = (values(flight, 'miniscore')[0] ?? null) as Mini | null;
  const events: SourceEvent[] = [];
  for (const match of flight.matchAll(/"commType":"commentary"/g)) {
    const start = flight.lastIndexOf('{', match.index);
    const item = jsonAt(flight, start) as SourceEvent | null;
    if (item?.commType !== 'commentary' || !Number.isFinite(item.ballMetric) ||
        !Number.isFinite(item.timestamp) || !item.inningsId || !item.event?.includes('all') ||
        item.event.includes('over-break')) continue;
    events.push(item);
  }
  events.sort((a,b) => a.timestamp! - b.timestamp!);
  return { mini, events };
}
export function parseScorecard(html: string): InningsCard[] {
  const cards = values(flightData(html),'scoreCard')[0];
  if (!Array.isArray(cards)) return [];
  return (cards as SourceInnings[]).filter(c=>c.inningsId && c.batTeamDetails).map(c=>({
    innings:c.inningsId,team:c.batTeamDetails?.batTeamName ?? '',
    runs:c.scoreDetails?.runs ?? null,wickets:c.scoreDetails?.wickets ?? null,overs:c.scoreDetails?.overs ?? null,
    batters:Object.values(c.batTeamDetails?.batsmenData ?? {}).filter(b=>b.batName).map(b=>({
      name:b.batName!,runs:b.runs??0,balls:b.balls??0,fours:b.fours??0,sixes:b.sixes??0
    })),
    bowlers:Object.values(c.bowlTeamDetails?.bowlersData ?? {}).filter(b=>b.bowlName).map(b=>({
      name:b.bowlName!,overs:b.overs??0,runs:b.runs??0,wickets:b.wickets??0
    }))
  }));
}

function normalize(event: SourceEvent, matchId: string, seq: number): LiveBall {
  const tags = event.event ?? [];
  const text = event.commText ?? '';
  const wicket = tags.includes('wicket');
  let runs = tags.includes('six') ? 6 : tags.includes('four') ? 4 :
    tags.includes('three') ? 3 : tags.includes('two') ? 2 : tags.includes('one') ? 1 : 0;
  const outcome = wicket ? 'W' : tags.includes('wide') || /\bwide(?:s)?\b/i.test(text) ? 'WD' :
    tags.includes('noball') || tags.includes('no-ball') || /\bno[ -]?ball\b/i.test(text) ? 'NB' :
    tags.includes('legbye') || tags.includes('leg-bye') || /\bleg[ -]?bye(?:s)?\b/i.test(text) ? 'LB' :
    tags.includes('bye') || /\bbye(?:s)?\b/i.test(text) ? 'B' : String(runs);
  const explicit = text.match(/,\s*(\d+)\s+run(?:s)?\b/i);
  const illegal = outcome === 'WD' || outcome === 'NB' || /\bwide(?:s)?\b|\bno[ -]?ball\b/i.test(text);
  const extra = illegal || ['B','LB'].includes(outcome) || /\b(?:leg[ -]?)?bye(?:s)?\b/i.test(text);
  if (extra) runs = 0;
  else if (explicit && !wicket) runs = Number(explicit[1]);
  const resolvedOutcome = outcome === 'W' || ['WD','NB','B','LB'].includes(outcome) ? outcome : String(runs);
  const totalRuns = illegal ? null : explicit ? Number(explicit[1]) : wicket ? 0 :
    tags.includes('four') ? 4 : tags.includes('six') ? 6 : /\bno run\b/i.test(text) ? 0 : null;
  return {
    type:'source-ball', matchId, seq, innings:event.inningsId!, metric:event.ballMetric!,
    timestamp:event.timestamp!, team:event.teamName ?? '', batter:event.batsmanDetails?.playerName ?? '',
    bowler:event.bowlerDetails?.playerName ?? '', outcome:resolvedOutcome, batterRuns:runs, totalRuns, legal:!illegal,
    wicket:wicket ? { kind:'wicket', batter:event.batsmanDetails?.playerName ?? '' } : null
  };
}

type Publish = (id: string, message: unknown) => void;

export class CricbuzzFeed {
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private running = false;
  private listError: string | null = null;
  private controller = new AbortController();
  private lastPublished = new Map<string,number>();
  private cardRefresh = new Map<string,number>();
  private refreshing = new Set<string>();
  private commentaryJobs:Array<LiveBall>=[];
  private commentaryWorkers=0;
  constructor(protected db: Database, protected publish: Publish, private fetchPage:typeof fetch=fetch,
    private sourceAi=false) {}
  protected prepareBall(ball:LiveBall) {
    ball.commentary=sourceLine(ball);
    ball.commentarySource='scorebook';
    return ball;
  }
  protected queueCommentary(balls:LiveBall[]) {
    if(!this.sourceAi||this.stopped)return;
    // Stored scorebook lines remain available even if the model is slow or unavailable.
    this.commentaryJobs.push(...balls.slice(0,Math.max(0,500-this.commentaryJobs.length)));
    while(this.commentaryWorkers<2&&this.commentaryJobs.length) {
      this.commentaryWorkers++;
      void this.runCommentary().finally(()=>{this.commentaryWorkers--});
    }
  }
  private async runCommentary() {
    while(!this.stopped) {
      const ball=this.commentaryJobs.shift();
      if(!ball)return;
      try {
        const line=await sourceCommentaryFor(ball,true);
        if(this.stopped||line.source!=='model')continue;
        const row=await this.db.prepare('SELECT body FROM source_balls WHERE match_id=? AND seq=?').get(ball.matchId,ball.seq);
        if(!row)continue;
        const updated={...JSON.parse(String(row.body)),commentary:line.text,commentarySource:line.source};
        await this.db.prepare('UPDATE source_balls SET body=? WHERE match_id=? AND seq=?')
          .run(JSON.stringify(updated),ball.matchId,ball.seq);
        this.publish(ball.matchId,{type:'commentary',seq:ball.seq,text:line.text,source:line.source});
      } catch { /* The persisted scorebook line remains available. */ }
    }
  }
  async init() {
    await this.db.transaction(async()=>{
      await this.db.lock('krikbuzz:schema');
      await this.db.exec(`
      CREATE TABLE IF NOT EXISTS source_matches (id TEXT PRIMARY KEY, body TEXT NOT NULL, active INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS source_balls (
        match_id TEXT NOT NULL, seq INTEGER NOT NULL, source_key TEXT NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(match_id,seq), UNIQUE(match_id,source_key)
      );
      CREATE TABLE IF NOT EXISTS source_scorecards (id TEXT PRIMARY KEY, body TEXT NOT NULL);
      `);
    });
  }
  async start() { if (!this.running && !this.timer) void this.poll(); }
  async stop() { this.stopped = true; this.controller.abort(); if (this.timer) clearTimeout(this.timer); }
  async has(id: string) {
    return Boolean((await this.db.prepare('SELECT id FROM source_matches WHERE id = ?').get(id)));
  }
  async get(id: string): Promise<LiveMatch | null> {
    const row = (await this.db.prepare('SELECT body FROM source_matches WHERE id = ?').get(id)) as {body:string} | undefined;
    return row ? JSON.parse(row.body) as LiveMatch : null;
  }
  async list() {
    const rows = (await this.db.prepare('SELECT body FROM source_matches WHERE active = 1 ORDER BY id').all()) as Array<{body:string}>;
    return { matches: rows.map(r => JSON.parse(r.body) as LiveMatch), error:this.listError };
  }
  async balls(id: string, since: number, limit = 5000): Promise<LiveBall[]> {
    const rows = (await this.db.prepare('SELECT body FROM source_balls WHERE match_id = ? AND seq > ? ORDER BY seq LIMIT ?')
      .all(id, since, limit)) as Array<{body:string}>;
    return rows.map(r => JSON.parse(r.body) as LiveBall);
  }
  async scorecard(id: string): Promise<InningsCard[]> {
    const row = (await this.db.prepare('SELECT body FROM source_scorecards WHERE id = ?').get(id)) as {body:string}|undefined;
    return row ? JSON.parse(row.body) as InningsCard[] : [];
  }
  private async refreshCard(id: string, matchId: number) {
    if (this.refreshing.has(id) || Date.now() - (this.cardRefresh.get(id) ?? 0) < 15000) return;
    this.refreshing.add(id);
    this.cardRefresh.set(id,Date.now());
    try {
      const card = parseScorecard(await this.page('/live-cricket-scorecard/' + matchId));
      if (this.stopped || !card.length) return;
      (await this.db.prepare('INSERT INTO source_scorecards (id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
        .run(id,JSON.stringify(card)));
      this.publish(id,{type:'source-stats',card});
    } catch { /* The live delivery path continues with the last scorecard. */ }
    finally { this.refreshing.delete(id); }
  }
  async openPrediction(id: string) {
    const match = (await this.get(id));
    if (match?.info.state !== 'In Progress') return null;
    const mini = match.mini;
    if (!mini?.inningsId || typeof mini.overs !== 'number') return null;
    const completed=Math.floor(mini.overs);
    const row=await this.db.prepare('SELECT body FROM source_balls WHERE match_id=? ORDER BY seq DESC LIMIT 1').get(id);
    const last=row?JSON.parse(String(row.body)) as LiveBall:undefined;
    const started=mini.overs>completed ||
      Boolean(last && last.innings===mini.inningsId && Math.floor(last.metric)>=completed);
    return { innings:mini.inningsId, over:completed + (started?2:1) };
  }
  async ask(id: string, question: string) {
    const mini = (await this.get(id))?.mini;
    const q = question.toLowerCase();
    const refusal = "The live scorebook doesn't have that, so I won't guess.";
    if (!mini) return {answer:refusal};
    if (/who will win|predict|weather|next ball|final score/.test(q)) return {answer:refusal};
    if (/top scorer|highest score|most runs|leading run/.test(q)) {
      const card = (await this.scorecard(id)).find(c=>c.innings===mini.inningsId);
      const top = card?.batters.slice().sort((a,b)=>b.runs-a.runs)[0];
      return top ? {answer:await rephraseAnswer(`${top.name} leads this innings with ${top.runs} runs.`,this.sourceAi)} : {answer:refusal};
    }
    if (/score|runs|wickets|overs|run rate/.test(q) && !/top scorer|highest|most runs/.test(q) && mini.batTeam)
      return {answer:await rephraseAnswer(`The batting side is ${mini.batTeam.teamScore}/${mini.batTeam.teamWkts} after ${mini.overs ?? 'unknown'} overs.`,this.sourceAi)};
    if (/striker|batting now|at the crease/.test(q) && mini.batsmanStriker)
      return {answer:await rephraseAnswer(`${mini.batsmanStriker.name} is on ${mini.batsmanStriker.runs} from ${mini.batsmanStriker.balls} balls.`,this.sourceAi)};
    if (/bowling|bowler/.test(q) && mini.bowlerStriker)
      return {answer:await rephraseAnswer(`${mini.bowlerStriker.name} is bowling, with ${mini.bowlerStriker.wickets} wickets for ${mini.bowlerStriker.runs} runs.`,this.sourceAi)};
    return {answer:refusal};
  }
  async predict(id: string, userId: string, innings: number, over: number, bucket: Bucket) {
    const open = (await this.openPrediction(id));
    if (!(await this.list()).matches.some(m => m.id === id) || !open || open.innings !== innings || open.over !== over)
      throw Object.assign(new Error('That over is unavailable or locked'), {statusCode:409});
    try {
      (await this.db.prepare('INSERT INTO predictions (id,match_id,cycle,innings,over_no,user_id,bucket,points,created_at) VALUES (?,?,1,?,?,?,?,NULL,?)')
        .run(randomUUID(),id,innings,over,userId,bucket,new Date().toISOString()));
    } catch (error) {
      if (isUniqueViolation(error)) throw Object.assign(new Error('Already predicted this over'), {statusCode:409});
      throw error;
    }
    return {innings,over,bucket};
  }
  protected async settle(id: string, mini: Mini | null, recheck=false) {
    if (!mini?.inningsId || typeof mini.overs !== 'number') return;
    const pending=recheck?'':' AND points IS NULL';
    const rows = (await this.db.prepare('SELECT DISTINCT innings,over_no FROM predictions WHERE match_id = ?'+pending)
      .all(id)) as Array<{innings:number;over_no:number}>;
    for (const row of rows) {
      if (row.innings > mini.inningsId || (row.innings === mini.inningsId && Math.floor(mini.overs) < row.over_no)) continue;
      const balls = (await this.balls(id,0,100000)).filter(b => b.innings === row.innings && Math.floor(b.metric) === row.over_no-1);
      // Settle only a fully observed over with unambiguous scoring.
      const legal = balls.filter(b => b.legal);
      const positions = new Set(legal.map(b => Math.round((b.metric % 1) * 10)));
      if (legal.length !== 6 || ![1,2,3,4,5,6].every(n => positions.has(n)) || balls.some(b => b.totalRuns === null)) {
        if(recheck)await this.db.prepare('UPDATE predictions SET points=NULL WHERE match_id=? AND innings=? AND over_no=?').run(id,row.innings,row.over_no);
        continue;
      }
      const runs = balls.reduce((sum,b) => sum + (b.totalRuns ?? 0),0);
      const picks = (await this.db.prepare('SELECT id,bucket FROM predictions WHERE match_id = ? AND innings = ? AND over_no = ?'+pending)
        .all(id,row.innings,row.over_no)) as Array<{id:string;bucket:Bucket}>;
      const update = this.db.prepare('UPDATE predictions SET points = ? WHERE id = ?');
      for (const pick of picks) await update.run(predictionPoints(pick.bucket,runs),pick.id);
      if(picks.length)this.publish(id,{type:'leaderboard-update'});
    }
  }
  private async page(path: string) {
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(12000)]);
    const response = await this.fetchPage('https://www.cricbuzz.com' + path, { signal });
    if (!response.ok) throw new Error('Cricbuzz HTTP ' + response.status);
    return await response.text();
  }
  private async poll() {
    if (this.stopped || this.running) return;
    this.running = true;
    try {
      const page = await this.page('/cricket-match/live-scores');
      if (this.stopped) return;
      const all = parseListing(page);
      const listing = all.filter(({info}) => info.state === 'In Progress');
      if (!flightData(page).includes('"matchInfo":')) throw new Error('Unrecognized Cricbuzz page');
      this.listError = null;
      const active = (await this.list()).matches;
      for (let i = 0; i < listing.length; i += 6) {
        await Promise.all(listing.slice(i, i + 6).map(async entry => {
          const id = 'cb-' + entry.info.matchId;
          let detail: ReturnType<typeof parseDetail> = {mini:null,events:[]};
          let error = false;
          try { detail = parseDetail(await this.page('/live-cricket-scores/' + entry.info.matchId)); }
          catch { error = true; }
          if (this.stopped) return;
          const match: LiveMatch = {
            id, info:entry.info, scores:entry.scores, mini:detail.mini,
            fetchedAt:error ? '' : new Date().toISOString(),
            lastBallAt:null,
            sourceUrl:'https://www.cricbuzz.com/live-cricket-scores/' + entry.info.matchId
          };
          const fresh: LiveBall[] = [];
          const exists = this.db.prepare('SELECT 1 FROM source_balls WHERE match_id = ? AND source_key = ?');
          const insert = this.db.prepare('INSERT INTO source_balls (match_id,seq,source_key,body) VALUES (?,?,?,?)');
          const previous = await this.db.transaction(async () => {
            await this.db.lock('source:' + id);
            const previous = await this.get(id);
            match.mini ??= previous?.mini ?? null;
            match.fetchedAt = error ? previous?.fetchedAt ?? '' : match.fetchedAt;
            match.lastBallAt = previous?.lastBallAt ?? null;
            const max = await this.db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM source_balls WHERE match_id = ?').get(id) as {n:number};
            let seq = Number(max.n);
            for (const event of detail.events) {
              const key = [event.inningsId,event.timestamp,event.ballMetric].join(':');
              if (await exists.get(id,key)) continue;
              // Never append an older source event after a newer one.
              if (match.lastBallAt && event.timestamp! < match.lastBallAt) continue;
              const ball = this.prepareBall(normalize(event,id,++seq));
              await insert.run(id,seq,key,JSON.stringify(ball));
              match.lastBallAt = event.timestamp!;
              fresh.push(ball);
            }
            (await this.db.prepare('INSERT INTO source_matches (id,body,active) VALUES (?,?,1) ON CONFLICT(id) DO UPDATE SET body=excluded.body, active=1')
              .run(id,JSON.stringify(match)));
            return previous;
          });
          (await this.settle(id,match.mini));
          void this.refreshCard(id,entry.info.matchId);
          // Do not replay bootstrap history as live celebrations.
          if (previous) {
            for (const ball of fresh) this.publish(id,ball);
            this.queueCommentary(fresh);
          }
          const changed = !previous || fresh.length > 0 ||
            JSON.stringify(previous.mini) !== JSON.stringify(match.mini) ||
            JSON.stringify(previous.info) !== JSON.stringify(match.info);
          if (changed || Date.now() - (this.lastPublished.get(id) ?? 0) > 20000) {
            this.publish(id,{type:'source-card',match,openPrediction:await this.openPrediction(id)});
            this.lastPublished.set(id,Date.now());
          }
        }));
      }
      const current = new Set(listing.map(entry => 'cb-' + entry.info.matchId));
      if (this.stopped) return;
      for (const old of active) {
        if (current.has(old.id)) continue;
        const final = all.find(entry => entry.info.matchId === old.info.matchId);
        const ended = {...old, info:final?.info ?? {...old.info, state:'Unavailable', status:'No longer listed as live'}};
        (await this.db.prepare('UPDATE source_matches SET active = 0, body = ? WHERE id = ?').run(JSON.stringify(ended),old.id));
        this.publish(old.id,{type:'source-card',match:ended});
        if (final?.info.state === 'Complete') {
          const winner = [final.info.team1,final.info.team2].find(t =>
            final.info.status.toLowerCase().startsWith(t.teamName.toLowerCase() + ' won'));
          this.publish(old.id,{type:'source-result',winnerId:winner?.teamId ?? null,status:final.info.status});
        }
      }
    } catch (e) {
      const cause = e instanceof Error && e.cause && typeof e.cause === 'object' && 'code' in e.cause ? String(e.cause.code) : '';
      this.listError = e instanceof Error ? [e.message,cause].filter(Boolean).join(' · ') : 'Cricbuzz unavailable';
    } finally {
      this.running = false;
      if (!this.stopped) this.timer = setTimeout(() => { this.timer = undefined; void this.poll(); }, 3000);
    }
  }
}
