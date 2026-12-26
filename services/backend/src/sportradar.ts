import { CricbuzzFeed, type LiveBall, type LiveMatch } from './cricbuzz.js';
import type { Database } from './database.js';
import { selectHighlights } from './ai.js';

type Competitor={id:string;name:string;abbreviation?:string;qualifier?:string};
type SportEvent={id:string;status?:string;replay?:boolean;competitors?:Competitor[];tournament?:{name?:string};
  sport_event_conditions?:{venue?:{name?:string;city_name?:string}}};
type Player={id:string;name:string};
type TimelineEvent={id:number|string;type:string;time?:string;inning?:number;over_number?:number;
  ball_number?:number;display_overs?:string;display_score?:string;
  batting_params?:{striker?:Player;non_striker?:Player;runs_scored?:number;hit_to_boundary?:boolean};
  bowling_params?:{bowler?:Player;extra_runs_conceded?:number;extra_runs_type?:string};
  dismissal_params?:{player?:Player;dismissal_details?:{type?:string}}};
type StatPlayer={id:string;name:string;statistics?:Record<string,number|unknown>};
type TeamStats={id:string;name:string;statistics?:{
  batting?:{players?:StatPlayer[]};bowling?:{players?:StatPlayer[]}}};
type Inning={number:number;batting_team:string;bowling_team:string;teams?:TeamStats[]};
type Period={number:number;home_score?:number;away_score?:number;home_wickets?:number;away_wickets?:number};
type RadarStatus={status?:string;current_inning?:number;display_score?:string;display_overs?:number;
  run_rate?:number;match_result_text?:string;winner_id?:string;period_scores?:Period[]};
type RadarBody={sport_event?:SportEvent;sport_event_status?:RadarStatus;statistics?:{innings?:Inning[]};timeline?:TimelineEvent[]};
type Card=Awaited<ReturnType<CricbuzzFeed['scorecard']>>[number];

function numericId(id:string) {
  const match=id.match(/^sr:(?:match|competitor):(\d+)$/);
  const n=match?Number(match[1]):NaN;
  if(!Number.isSafeInteger(n))throw Error('Invalid Sportradar identifier');
  return n;
}
function team(c:Competitor) {
  return {teamId:numericId(c.id),teamName:c.name,teamSName:c.abbreviation||c.name.slice(0,4).toUpperCase()};
}
export function radarCards(innings:Inning[]):Card[] {
  return innings.map(i=>{
    const batting=i.teams?.find(t=>t.id===i.batting_team);
    const bowling=i.teams?.find(t=>t.id===i.bowling_team);
    const num=(p:StatPlayer,key:string)=>typeof p.statistics?.[key]==='number'?p.statistics[key] as number:0;
    return {innings:i.number,team:batting?.name??'',runs:null,wickets:null,overs:null,
      batters:(batting?.statistics?.batting?.players??[]).slice()
        .sort((a,b)=>num(a,'order')-num(b,'order')).map(p=>({name:p.name,runs:num(p,'runs'),balls:num(p,'balls_faced'),fours:num(p,'fours'),sixes:num(p,'sixes')})),
      bowlers:(bowling?.statistics?.bowling?.players??[]).map(p=>({name:p.name,overs:num(p,'overs_bowled'),
        runs:num(p,'conceded_runs'),wickets:num(p,'wickets')}))};
  });
}

export function radarBall(e:TimelineEvent,matchId:string,seq:number,teamName:string):LiveBall|null {
  if(!['ball','boundary','six','wicket'].includes(e.type)||!e.inning||!e.display_overs||!e.time||!e.id)return null;
  const total=e.batting_params?.runs_scored;
  if(typeof total!=='number'||!Number.isFinite(total)||total<0)return null;
  const extra=e.bowling_params?.extra_runs_type;
  const extras=e.bowling_params?.extra_runs_conceded??0;
  const illegal=extra==='wide'||extra==='no_ball';
  const byes=extra==='bye'||extra==='leg_bye'||extra==='leg_byes'||extra==='byes';
  const runs=byes?0:Math.max(0,total-extras);
  const wicket=e.type==='wicket'||Boolean(e.dismissal_params);
  const outcome=wicket?'W':extra==='wide'?'WD':extra==='no_ball'?'NB':extra==='bye'?'B':
    byes?'LB':String(runs);
  const timestamp=Date.parse(e.time), metric=Number(e.display_overs);
  if(!Number.isFinite(timestamp)||!Number.isFinite(metric))return null;
  return {type:'source-ball',matchId,seq,innings:e.inning,metric,timestamp,team:teamName,
    batter:e.batting_params?.striker?.name??'',bowler:e.bowling_params?.bowler?.name??'',
    outcome,batterRuns:runs,totalRuns:total,legal:!illegal,
    wicket:wicket?{kind:e.dismissal_params?.dismissal_details?.type??'wicket',
      batter:e.dismissal_params?.player?.name??e.batting_params?.striker?.name??''}:null};
}

/** One server-side ingestion loop. Browsers never receive the provider key. */
export class SportradarFeed extends CricbuzzFeed {
  private radarTimer?:NodeJS.Timeout;
  private radarStopped=false;
  private radarRunning=false;
  private radarTask?:Promise<void>;
  private radarAbort=new AbortController();
  private radarError:string|null=null;
  private radarCheckedAt:string|null=null;
  private radarPublished=new Map<string,string>();
  private radarPublishedAt=new Map<string,number>();
  constructor(db:Database,publish:(id:string,message:unknown)=>void,private key:string,private level:'t'|'p'='t',
    private radarAi=false,private request:typeof fetch=fetch) {super(db,publish,fetch,radarAi);}
  override async start() { if(!this.radarRunning&&!this.radarTimer)this.radarTask=this.pollRadar(); }
  override async stop() {
    this.radarStopped=true;this.radarAbort.abort();
    if(this.radarTimer)clearTimeout(this.radarTimer);
    await this.radarTask;
    await super.stop();
  }
  override async list() {
    const data=await super.list();
    return {...data,error:this.radarError??data.error,provider:'Sportradar',checkedAt:this.radarCheckedAt};
  }
  private async api<T>(path:string):Promise<T> {
    const r=await this.request('https://api.sportradar.com/cricket-'+this.level+'2/en/'+path+'.json',{
      headers:{'x-api-key':this.key,accept:'application/json'},redirect:'error',
      signal:AbortSignal.any([this.radarAbort.signal,AbortSignal.timeout(15000)])
    });
    if(!r.ok)throw Error('Sportradar HTTP '+r.status);
    return await r.json() as T;
  }
  private async pollRadar() {
    if(this.radarStopped||this.radarRunning)return;
    this.radarRunning=true;
    try {
      const schedule=await this.api<{sport_events?:SportEvent[]}>('schedules/live/schedule');
      if(!Array.isArray(schedule.sport_events))throw Error('Invalid Sportradar schedule');
      this.radarCheckedAt=new Date().toISOString();
      const live=schedule.sport_events.filter(e=>e.status==='live'&&e.competitors?.length===2);
      const active=(await super.list()).matches;
      for(let i=0;i<live.length;i+=4) {
        await Promise.all(live.slice(i,i+4).map(async event=>{
          try {
            numericId(event.id);
            const body=await this.api<RadarBody>('matches/'+event.id+'/timeline');
            await this.store(event,body);
          } catch(error) {
            if(!this.radarStopped)console.error('Sportradar match refresh:',error instanceof Error?error.message:'failed');
          }
        }));
      }
      const current=new Set(live.map(e=>'sr-'+numericId(e.id)));
      for(const old of active) {
        if(current.has(old.id))continue;
        if(old.id.startsWith('sr-')) {
          try {
            const result=await this.api<RadarBody>('matches/sr:match:'+old.info.matchId+'/summary');
            const status=result.sport_event_status;
            const winner=status?.winner_id?numericId(status.winner_id):null;
            const ended:LiveMatch={...old,info:{...old.info,state:status?.status==='closed'?'Complete':'Unavailable',
              status:status?.match_result_text??'No longer listed as live'}};
            await this.db.prepare('UPDATE source_matches SET active=0,body=? WHERE id=?').run(JSON.stringify(ended),old.id);
            this.publish(old.id,{type:'source-card',match:ended});
            if(winner)this.publish(old.id,{type:'source-result',winnerId:winner,status:ended.info.status});
          } catch {
            if(this.radarStopped)break;
            const unavailable:LiveMatch={...old,info:{...old.info,state:'Unavailable',status:'No longer listed as live'}};
            await this.db.prepare('UPDATE source_matches SET active=0,body=? WHERE id=?').run(JSON.stringify(unavailable),old.id);
            this.publish(old.id,{type:'source-card',match:unavailable});
          }
        } else {
          await this.db.prepare('UPDATE source_matches SET active=0 WHERE id=?').run(old.id);
        }
      }
      this.radarError=null;
    } catch(error) {
      if(!this.radarStopped)this.radarError=error instanceof Error?error.message:'Sportradar unavailable';
    } finally {
      this.radarRunning=false;
      if(!this.radarStopped)this.radarTimer=setTimeout(()=>{this.radarTimer=undefined;this.radarTask=this.pollRadar()},10000);
    }
  }
  /** Also used with recorded provider responses in integration tests. */
  async store(event:SportEvent,body:RadarBody) {
    const competitors=event.competitors??[];
    const home=competitors.find(c=>c.qualifier==='home')??competitors[0];
    const away=competitors.find(c=>c.qualifier==='away')??competitors[1];
    if(!home||!away)return;
    const id='sr-'+numericId(event.id), status=body.sport_event_status;
    const innings=body.statistics?.innings??[];
    const current=innings.find(i=>i.number===status?.current_inning);
    const batting=current?.batting_team===away.id?away:home;
    const events=(body.timeline??[]).filter(e=>['ball','boundary','six','wicket'].includes(e.type));
    const last=events.at(-1);
    const teamByInning=new Map(innings.map(i=>[i.number,team(i.batting_team===away.id?away:home).teamSName]));
    const cards=radarCards(innings);
    for(const card of cards) {
      const period=status?.period_scores?.find(p=>p.number===card.innings);
      if(period) {
        const isHome=innings.find(i=>i.number===card.innings)?.batting_team===home.id;
        card.runs=(isHome?period.home_score:period.away_score)??null;
        card.wickets=(isHome?period.home_wickets:period.away_wickets)??null;
      }
    }
    const currentCard=cards.find(c=>c.innings===status?.current_inning);
    const lookup=(name:string|undefined)=>currentCard?.batters.find(b=>b.name===name);
    const striker=lookup(last?.batting_params?.striker?.name), non=lookup(last?.batting_params?.non_striker?.name);
    const bowler=currentCard?.bowlers.find(b=>b.name===last?.bowling_params?.bowler?.name);
    const score=status?.display_score?.split('/').map(Number);
    const mini=status?.current_inning&&score?.length===2?{
      inningsId:status.current_inning,batTeam:{teamId:numericId(batting.id),teamScore:score[0],teamWkts:score[1]},
      overs:status.display_overs,currentRunRate:status.run_rate,
      batsmanStriker:striker?{name:striker.name,runs:striker.runs,balls:striker.balls}:undefined,
      batsmanNonStriker:non?{name:non.name,runs:non.runs,balls:non.balls}:undefined,
      bowlerStriker:bowler?{name:bowler.name,overs:bowler.overs,runs:bowler.runs,wickets:bowler.wickets}:undefined
    }:null;
    const isFinished=event.replay===true||status?.status==='closed';
    const match:LiveMatch={id,info:{matchId:numericId(event.id),matchDesc:'Cricket',seriesName:event.tournament?.name??'Cricket',
      matchFormat:'Cricket',state:isFinished?'Complete':'In Progress',status:status?.match_result_text??status?.status??'Live',
      team1:team(home),team2:team(away),venueInfo:{ground:event.sport_event_conditions?.venue?.name,
        city:event.sport_event_conditions?.venue?.city_name}},scores:status?.period_scores??[],mini,
      fetchedAt:new Date().toISOString(),lastBallAt:null,sourceName:event.replay?'Sportradar historical replay':'Sportradar',
      sourceUrl:'https://developer.sportradar.com/cricket/reference/cricket-overview'};
    const fresh:LiveBall[]=[];
    const corrections:LiveBall[]=[];
    let late=false;
    const previous=await this.db.transaction(async()=>{
      await this.db.lock('source:'+id);
      const old=await this.get(id);
      const rows=await this.db.prepare('SELECT seq,source_key,body FROM source_balls WHERE match_id=?').all(id) as Array<{seq:number;source_key:string;body:string}>;
      const keys=new Map(rows.map(r=>[r.source_key,r]));
      let seq=rows.reduce((n,r)=>Math.max(n,Number(r.seq)),0);
      const inserts:Array<[string,number,string,string]>=[];
      match.lastBallAt=old?.lastBallAt??null;
      for(const e of events) {
        const key='sr:'+e.id;
        const existing=keys.get(key);
        const normalized=radarBall(e,id,existing?Number(existing.seq):seq+1,teamByInning.get(e.inning??0)??'');
        if(!normalized)continue;
        const b=this.prepareBall(normalized);
        if(existing) {
          const prior=JSON.parse(existing.body) as LiveBall;
          const fields=(x:LiveBall)=>[x.innings,x.metric,x.timestamp,x.team,x.batter,x.bowler,x.outcome,x.batterRuns,x.totalRuns,x.legal,x.wicket];
          if(JSON.stringify(fields(prior))!==JSON.stringify(fields(b))) {
            await this.db.prepare('UPDATE source_balls SET body=? WHERE match_id=? AND seq=?').run(JSON.stringify(b),id,b.seq);
            corrections.push(b);
          }
          continue;
        }
        if(match.lastBallAt&&b.timestamp<match.lastBallAt)late=true;
        seq++;keys.set(key,{seq,source_key:key,body:JSON.stringify(b)});
        inserts.push([id,seq,key,JSON.stringify(b)]);
        match.lastBallAt=Math.max(match.lastBallAt??0,b.timestamp);
        fresh.push(b);
      }
      for(let i=0;i<inserts.length;i+=100) {
        const batch=inserts.slice(i,i+100);
        await this.db.prepare('INSERT INTO source_balls (match_id,seq,source_key,body) VALUES '+batch.map(()=>'(?,?,?,?)').join(','))
          .run(...batch.flat());
      }
      await this.db.prepare('INSERT INTO source_matches (id,body,active) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,active=excluded.active')
        .run(id,JSON.stringify(match),isFinished?0:1);
      if(cards.length)await this.db.prepare('INSERT INTO source_scorecards (id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
        .run(id,JSON.stringify(cards));
      return old;
    });
    await this.settle(id,mini,late||corrections.length>0);
    for(const card of cards) {
      if((status?.current_inning??0)>card.innings || status?.status==='closed') {
        void this.saveSummary(id,card).catch(()=>undefined);
      }
    }
    if(previous) {
      for(const ball of fresh)this.publish(id,ball);
      for(const ball of corrections)this.publish(id,{type:'source-correction',ball});
      this.queueCommentary(fresh);
    }
    const fingerprint=JSON.stringify([match.mini,match.info,cards,match.lastBallAt]);
    if(this.radarPublished.get(id)!==fingerprint || Date.now()-(this.radarPublishedAt.get(id)??0)>20000) {
      this.publish(id,{type:'source-card',match,openPrediction:await this.openPrediction(id)});
      if(cards.length&&this.radarPublished.get(id)!==fingerprint)this.publish(id,{type:'source-stats',card:cards});
      this.radarPublished.set(id,fingerprint);
      this.radarPublishedAt.set(id,Date.now());
    }
  }
  private async saveSummary(id:string,card:Card) {
    const facts:string[]=[];
    if(card.runs!==null&&card.wickets!==null)facts.push(`${card.team} finished on ${card.runs}/${card.wickets}.`);
    for(const b of card.batters.slice().sort((a,b)=>b.runs-a.runs).slice(0,3))
      if(b.balls>0)facts.push(`${b.name} scored ${b.runs} from ${b.balls} balls.`);
    for(const b of card.bowlers.slice().sort((a,b)=>b.wickets-a.wickets).slice(0,2))
      facts.push(`${b.name} took ${b.wickets} wickets for ${b.runs} runs.`);
    if(!facts.length)return;
    const inserted=await this.db.prepare('INSERT INTO summaries (match_id,cycle,innings,highlights) VALUES (?,1,?,?) ON CONFLICT(match_id,cycle,innings) DO NOTHING')
      .run(id,card.innings,JSON.stringify(facts.slice(0,3)));
    if(!inserted.changes)return;
    const highlights=await selectHighlights(facts,this.radarAi);
    await this.db.prepare('UPDATE summaries SET highlights=? WHERE match_id=? AND cycle=1 AND innings=?')
      .run(JSON.stringify(highlights),id,card.innings);
    this.publish(id,{type:'summary',innings:card.innings,highlights});
  }
}
