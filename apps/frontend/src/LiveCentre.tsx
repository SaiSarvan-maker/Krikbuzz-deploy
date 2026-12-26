import React, { useEffect, useRef, useState } from 'react';
import { CrowdAudio } from './crowd';
import { Moment, type MomentData } from './Moment';
import { VoiceInput, WicketNotifications } from './FanTools';
import './live-centre.css';

type Team = {teamId:number;teamName:string;teamSName:string};
type Mini = {
  inningsId:number; batTeam?:{teamId:number;teamScore:number;teamWkts:number};
  overs?:number;currentRunRate?:number;status?:string;
  batsmanStriker?:{name:string;runs:number;balls:number};
  batsmanNonStriker?:{name:string;runs:number;balls:number};
  bowlerStriker?:{name:string;overs:number;runs:number;wickets:number};
};
type Match = {
  id:string;info:{matchId:number;matchDesc:string;seriesName:string;matchFormat:string;state:string;status:string;
    team1:Team;team2:Team;venueInfo?:{ground?:string;city?:string}};
  mini:Mini|null;fetchedAt:string;lastBallAt:number|null;sourceUrl:string;sourceName?:string;
};
type Ball = {type:'ball';source:'live';seq:number;innings:number;metric:number;timestamp:number;team:string;commentary?:string;
  batter:string;bowler:string;outcome:string;batterRuns:number;wicket:{kind:string;batter:string}|null};
type InningsCard = {innings:number;team:string;runs:number|null;wickets:number|null;overs:number|null;
  batters:Array<{name:string;runs:number;balls:number;fours:number;sixes:number}>;
  bowlers:Array<{name:string;overs:number;runs:number;wickets:number}>};
const crests: Record<string,string> = {
  India:'crest-ind.svg',Australia:'crest-aus.svg',England:'intl-eng.png','South Africa':'crest-sa.svg',
  'New Zealand':'crest-nz.png',Pakistan:'crest-pak.png','Sri Lanka':'crest-sl.svg','West Indies':'intl-wi.png',
  Bangladesh:'crest-ban.svg',Afghanistan:'crest-afg.jpg',Zimbabwe:'crest-zim.svg',Ireland:'crest-ire.svg',
  Netherlands:'intl-ned.png',Scotland:'intl-scot.png',Nepal:'intl-nep.png',Namibia:'crest-nam.jpg',
  'Chennai Super Kings':'ipl-csk.png','Delhi Capitals':'ipl-dc.png','Gujarat Titans':'ipl-gt.png',
  'Kolkata Knight Riders':'ipl-kkr.png','Lucknow Super Giants':'ipl-lsg.png','Mumbai Indians':'ipl-mi.png',
  'Punjab Kings':'ipl-pbks.png','Rajasthan Royals':'ipl-rr.png','Royal Challengers Bengaluru':'ipl-rcb.png',
  'Sunrisers Hyderabad':'ipl-srh.png'
};
function Badge({team}:{team:Team}) {
  const file=crests[team.teamName];
  return <span className="live-badge">{file?<img src={'/teams/'+file} alt=""/>:team.teamSName.slice(0,4)}</span>;
}
function Header() {
  return <header className="masthead"><div className="mast-inner">
    <a className="wordmark" href="/"><span className="brand-icon"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M7 10h7v12L26 10h9L21 24l16 15H27L15 27l-1 1v11H7z" fill="currentColor"/><circle cx="37" cy="10" r="4" fill="currentColor"/></svg></span><span>KRIKBUZZ <i>LIVE</i></span></a>
    <nav aria-label="Main navigation"><a className="selected" href="/">Live matches</a><a href="/?match=demo">Demo studio</a></nav>
  </div></header>;
}
export function LiveHome() {
  const [matches,setMatches]=useState<Match[]>([]);
  const [status,setStatus]=useState('Loading live matches');
  useEffect(()=>{
    let stopped=false, timer:ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const r=await fetch('/api/live-matches');
        if(!r.ok)throw Error('Live feed unavailable');
        const data=await r.json() as {matches:Match[];error:string|null;provider?:string;checkedAt?:string|null};
        if(stopped)return;
        setMatches(data.matches);
        setStatus(data.error?'Live feed unavailable · '+data.error+(data.matches.length?' · showing saved data':''):data.matches.length?'Live from '+(data.matches[0].sourceName??'Cricbuzz'):data.provider&&!data.checkedAt?'Connecting to '+data.provider:'No matches currently listed as in progress');
      } catch { if(!stopped)setStatus('Live feed unavailable. Retrying'); }
      if(!stopped)timer=setTimeout(load,8000);
    }
    void load(); return()=>{stopped=true;clearTimeout(timer)};
  },[]);
  return <><Header/><main className="page live-home">
    <div className="edition-line"><span><i className="live-dot"/> LIVE SCOREBOARD</span><span>CRICKET SCOREBOOK</span></div>
    <section className="paper live-intro"><span className="kicker">MATCH CENTRE</span><h1>Live cricket</h1><p>Choose a match to open its ball-by-ball scorebook.</p></section>
    <p className="feed-status" role="status">{status}</p>
    <div className="live-grid">{matches.map(m=><a className="paper live-tile" key={m.id} href={'/?match='+m.id}>
      <div className="tile-meta"><b>{m.sourceName?.includes('replay')?'REPLAY':'● LIVE'}</b><span>{m.info.matchFormat}</span></div>
      <h2>{m.info.seriesName}</h2>
      {[m.info.team1,m.info.team2].map(t=><div className="tile-team" key={t.teamId}><Badge team={t}/><strong>{t.teamName}</strong>
        {m.mini?.batTeam?.teamId===t.teamId&&<b>{m.mini.batTeam.teamScore}/{m.mini.batTeam.teamWkts}</b>}</div>)}
      <p>{m.info.matchDesc} · {m.mini?.overs?.toFixed(1)??'—'} ov</p>
      <span className="tile-open">Open match →</span>
    </a>)}</div>
    <a className="demo-link" href="/?match=demo">Open the simulated demo studio →</a>
    <footer>KRIKBUZZ LIVE <span>THE CRICKET SCOREBOOK</span></footer>
  </main></>;
}

export function LiveCentre({id}:{id:string}) {
  const [match,setMatch]=useState<Match|null>(null);
  const [balls,setBalls]=useState<Ball[]>([]);
  const [cards,setCards]=useState<InningsCard[]>([]);
  const [connected,setConnected]=useState(false);
  const [error,setError]=useState('');
  const [sound,setSound]=useState(false);
  const [favorite,setFavorite]=useState<number>(()=>Number(localStorage.getItem('kb-side-'+id)||0));
  const [moment,setMoment]=useState<MomentData|null>(null);
  const [resultTeam,setResultTeam]=useState<Team|null>(null);
  const [heat,setHeat]=useState(15);
  const [token,setToken]=useState(()=>localStorage.getItem('kb-token')||'');
  const [email,setEmail]=useState(''), [password,setPassword]=useState(''), [name,setName]=useState('');
  const [chat,setChat]=useState<Array<{id:number;name:string;text:string}>>([]);
  const [board,setBoard]=useState<Array<{userId:string;name:string;points:number}>>([]);
  const [message,setMessage]=useState(''), [question,setQuestion]=useState(''), [answer,setAnswer]=useState('');
  const [notice,setNotice]=useState('');
  const [summary,setSummary]=useState<string[]|null>(null);
  const [open,setOpen]=useState<{innings:number;over:number}|null>(null);
  const audio=useRef(new CrowdAudio()), seq=useRef(0), fav=useRef(favorite);
  const matchRef=useRef<Match|null>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const cues=useRef<Array<{kind:'single'|'four'|'six'|'wicket';side:string;seq:number;runs:number;positive:boolean}>>([]);
  const playing=useRef(false);
  fav.current=favorite;
  matchRef.current=match;
  const path='/api/matches/'+id;
  async function panels() {
    const [c,b]=await Promise.all([fetch(path+'/chat'),fetch(path+'/leaderboard')]);
    if(c.ok)setChat((await c.json()).messages??[]);
    if(b.ok)setBoard((await b.json()).leaderboard??[]);
  }
  useEffect(()=>{
    let stopped=false, retry:ReturnType<typeof setTimeout>, socket:WebSocket|undefined, live=false;
    function drain() {
      if(stopped||playing.current)return;
      const cue=cues.current.shift();
      if(!cue)return;
      playing.current=true;
      setMoment({kind:cue.kind,side:cue.side,key:cue.seq,runs:cue.runs});
      audio.current.play(cue.positive?(cue.kind==='wicket'?'four':cue.kind):'groan');
      setHeat(h=>Math.min(100,Math.max(15,h+(cue.positive?25:-15))));
      timer.current=setTimeout(()=>{
        playing.current=false;setMoment(null);drain();
      },1300);
    }
    async function start() {
      try {
        const [m,b]=await Promise.all([fetch('/api/live-matches/'+id),fetch('/api/live-matches/'+id+'/balls')]);
        if(!m.ok||!b.ok)throw Error('Match unavailable');
        const data=await m.json(), history:Ball[]=(await b.json()).balls??[];
        if(stopped)return;
        setMatch(data.match);setOpen(data.openPrediction??null);setSummary(data.summary??null);setBalls(history.slice(-60));seq.current=history.at(-1)?.seq??0;
        void panels().catch(()=>undefined);
        connect();
      } catch(e) {if(!stopped){setError(e instanceof Error?e.message:'Match unavailable');retry=setTimeout(start,3000)}}
    }
    function connect() {
      if(stopped)return;
      live=false;
      socket=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws?matchId='+id+'&since='+seq.current);
      socket.onopen=()=>setConnected(true);
      socket.onclose=()=>{setConnected(false);if(!stopped)retry=setTimeout(connect,1200)};
      socket.onerror=()=>socket?.close();
      socket.onmessage=e=>{
        try {
          const data=JSON.parse(e.data);
          if(data.type==='source-live'){
            setMatch(data.match);setOpen(data.openPrediction??null);setSummary(data.summary??null);live=true;setError('');
            if(!fav.current){fav.current=data.match.info.team1.teamId;setFavorite(fav.current)}
          }
          else if(data.type==='source-card'){setMatch(data.match);setOpen(data.openPrediction??null)}
          else if(data.type==='source-stats')setCards(data.card??[]);
          else if(data.type==='commentary')setBalls(prev=>prev.map(b=>b.seq===data.seq?{...b,commentary:data.text}:b));
          else if(data.type==='source-correction')setBalls(prev=>prev.map(b=>b.seq===data.ball.seq?{...b,...data.ball}:b));
          else if(data.type==='summary')setSummary(data.highlights??null);
          else if(data.type==='leaderboard-update')void panels().catch(()=>undefined);
          else if(data.type==='source-result' && live && data.winnerId && matchRef.current) {
            const info=matchRef.current.info;
            const winner=[info.team1,info.team2].find(t=>t.teamId===data.winnerId);
            const supported=[info.team1,info.team2].find(t=>t.teamId===fav.current);
            if(winner&&supported) {
              const kind=winner.teamId===supported.teamId?'win':'loss';
              setResultTeam(kind==='win'?winner:supported);
              clearTimeout(timer.current);cues.current=[];playing.current=false;setMoment({kind,side:'',key:Date.now()});
              timer.current=setTimeout(()=>setMoment(null),4200);audio.current.play(kind);
            }
          }
          else if(data.type==='ball' && data.source==='live') {
            const ball=data as Ball;
            if(ball.seq<=seq.current)return;
            seq.current=ball.seq;setBalls(prev=>[...prev,ball].slice(-60));
            if(live) {
                const current=matchRef.current;
                if(!current)return;
                const batting=current.info.team1.teamSName===ball.team?current.info.team1:current.info.team2;
                const positive=ball.wicket?fav.current!==batting.teamId:fav.current===batting.teamId;
                const kind=ball.wicket?'wicket':ball.batterRuns===6?'six':ball.batterRuns===4?'four':ball.batterRuns>0?'single':null;
                if(kind) {
                  cues.current.push({kind,side:'',seq:ball.seq,runs:ball.batterRuns,positive});
                  drain();
                }
            }
          } else if(data.type==='chat')setChat(prev=>prev.some(x=>x.id===data.id)?prev:[...prev,data].slice(-40));
        } catch { /* ignore malformed frames */ }
      };
    }
    void start();
    const decay=setInterval(()=>setHeat(h=>Math.max(15,h-4)),1200);
    const poll=setInterval(()=>void panels().catch(()=>undefined),12000);
    return()=>{stopped=true;clearTimeout(retry);clearTimeout(timer.current);clearInterval(decay);clearInterval(poll);socket?.close();audio.current.stop();cues.current=[];playing.current=false};
  },[id]);
  async function post(url:string,body:unknown) {
    const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
    const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;
  }
  async function act(fn:()=>Promise<void>) {
    try {await fn();setError('')} catch(e){setError(e instanceof Error?e.message:'Request failed')}
  }
  async function auth(mode:'login'|'signup') {
    const data=await post('/api/auth/'+mode,{email,password,name});
    localStorage.setItem('kb-token',data.token);setToken(data.token);setPassword('');setNotice('Signed in as '+data.user.name);
  }
  async function toggle() {
    await audio.current.enable(!sound);setSound(!sound);
  }
  const mini=match?.mini, teams=match?[match.info.team1,match.info.team2]:[];
  const batting=teams.find(t=>t.teamId===mini?.batTeam?.teamId)??teams[0];
  return <><Header/><main className="page live-home">
    <div className="edition-line"><a href="/">← All live matches</a><span><i className="live-dot"/> {connected?'LIVE CONNECTION':'RECONNECTING'}</span></div>
    {!match?<p role="status">{error||'Loading match…'}</p>:<>
      <section className="score-sheet">
        <div className="sheet-top"><div><span className="kicker">{match.info.matchFormat} · {match.info.matchDesc}</span>
          <h1>{teams[0].teamName} <em>v</em> {teams[1].teamName}</h1><p>{match.info.seriesName} · {match.info.venueInfo?.ground??''}</p></div>
          <span className="live-tag">{match.sourceName?.includes('replay')?'REPLAY':match.info.state==='In Progress'?'● LIVE':match.info.state}</span></div>
        <div className="score-stage">
          <div className="side-card">{batting&&<Badge team={batting}/>}<div><small>BATTING</small><strong>{batting?.teamName}</strong></div></div>
          <div className="score-display"><strong>{mini?.batTeam?.teamScore??'—'}<i>/</i>{mini?.batTeam?.teamWkts??'—'}</strong><span>{mini?.overs?.toFixed(1)??'—'} OVERS</span></div>
          <div className="side-card other"><button className="audio-button" aria-pressed={sound} onClick={()=>void act(toggle)}>{sound?'Sound on':'Sound off'}</button></div>
        </div>
        <div className="score-strip"><span>INNINGS <b>{mini?.inningsId??'—'}</b></span><span>RUN RATE <b>{mini?.currentRunRate?.toFixed(2)??'—'}</b></span>
          <span>STRIKER <b>{mini?.batsmanStriker?.name??'—'} {mini?.batsmanStriker?.runs??''}</b></span>
          <span>NON STRIKER <b>{mini?.batsmanNonStriker?.name??'—'}</b></span><span>BOWLER <b>{mini?.bowlerStriker?.name??'—'}</b></span></div>
        <div className="crowd-meter"><span>STAND ENERGY</span><div role="meter" aria-label="Crowd energy" aria-valuenow={heat} aria-valuemin={0} aria-valuemax={100}><i style={{width:heat+'%'}}/></div><b>{heat}%</b></div>
        {moment&&<Moment key={moment.key} moment={moment} resultBadge={(moment.kind==='win'||moment.kind==='loss')&&resultTeam?<Badge team={resultTeam}/>:undefined}/>}
      </section>
      <p className="feed-status">Source · <a href={match.sourceUrl} target="_blank" rel="noreferrer">{match.sourceName??'Cricbuzz'}</a> · Last reported ball {match.lastBallAt?new Date(match.lastBallAt).toLocaleTimeString():'unavailable'}
        {match.fetchedAt&&Date.now()-Date.parse(match.fetchedAt)>30000?' · Feed may be stale':''}</p>
      <div className="layout"><section className="paper"><span className="kicker">LIVE TRANSMISSION</span><h2>Ball by ball</h2>
        <div className="feed-list">{[...balls].reverse().map(b=><div className="delivery" key={b.seq}><span className={'ball-badge '+(b.wicket?'out':b.batterRuns>=4?'boundary':'')}>{b.outcome}</span>
          <div><b>{b.bowler} to {b.batter}</b><p>{b.commentary??(b.wicket?'Wicket':b.outcome==='WD'?'Wide':b.outcome==='NB'?'No-ball':b.batterRuns===6?'Six':b.batterRuns===4?'Four':b.outcome==='0'?'Dot ball':b.outcome+' run(s)')}</p></div><small>{b.metric.toFixed(1)}</small></div>)}</div>
        {!balls.length&&<p>Waiting for delivery data.</p>}
        {summary&&<section><h3>Innings highlights</h3><ul>{summary.map(s=><li key={s}>{s}</li>)}</ul></section>}
      </section><aside>
        <section className="paper"><span className="kicker">YOUR SUPPORT</span><h2>Choose your side</h2><div className="support-options">{teams.map(t=><button key={t.teamId} aria-pressed={favorite===t.teamId} onClick={()=>{setFavorite(t.teamId);localStorage.setItem('kb-side-'+id,String(t.teamId))}}><Badge team={t}/>{t.teamName}</button>)}</div></section>
        <section className="paper"><span className="kicker">PREDICTION DESK</span><h2>Call the over</h2><p>{open?'Over '+open.over:'Awaiting score'}</p>
          <div className="buckets">{['0-5','6-10','11+'].map(bucket=><button key={bucket} onClick={()=>void act(async()=>{if(!token)throw Error('Sign in first');if(!open)throw Error('No open over');await post(path+'/predictions',{...open,bucket});setNotice('Prediction saved')})}>{bucket}</button>)}</div>
          <ol className="ranking">{board.slice(0,5).map(r=><li key={r.userId}>{r.name}<b>{r.points} pts</b></li>)}</ol></section>
        <section className="paper"><span className="kicker">FAN ACCESS</span><h2>{token?'Signed in':'Join the stand'}</h2>
          {token?<button onClick={()=>{localStorage.removeItem('kb-token');setToken('')}}>Sign out</button>:<form className="auth-form" onSubmit={e=>{e.preventDefault();void act(()=>auth('login'))}}>
            <input placeholder="Name for sign up" aria-label="Name" value={name} onChange={e=>setName(e.target.value)}/>
            <input required type="email" placeholder="Email" aria-label="Email" value={email} onChange={e=>setEmail(e.target.value)}/>
            <input required type="password" placeholder="Password" aria-label="Password" value={password} onChange={e=>setPassword(e.target.value)}/>
            <div><button>Log in</button><button type="button" onClick={()=>void act(()=>auth('signup'))}>Sign up</button></div></form>}</section>
        <section className="paper"><span className="kicker">ASK THE SCOREBOOK</span><h2>Ask the match</h2>
          <form className="inline-form" onSubmit={e=>{e.preventDefault();void act(async()=>{setAnswer((await post(path+'/ask',{question})).answer)})}}>
            <input required aria-label="Question" placeholder="What is the score?" value={question} onChange={e=>setQuestion(e.target.value)}/><button>Ask</button></form><VoiceInput onText={setQuestion}/>{answer&&<p role="status">{answer}</p>}</section>
        <section className="paper"><h2>Wicket alerts</h2><WicketNotifications matchId={id} token={token}/></section>
        <section className="paper"><span className="kicker">THE STANDS</span><h2>Fan chat</h2><div className="chat-list" aria-live="polite">{chat.slice(-6).map(c=><p key={c.id}><b>{c.name}</b> {c.text}</p>)}</div>
          <form className="inline-form" onSubmit={e=>{e.preventDefault();void act(async()=>{await post(path+'/chat',{text:message});setMessage('');await panels()})}}>
            <input required aria-label="Chat message" placeholder="Write a message" value={message} onChange={e=>setMessage(e.target.value)}/><button>Send</button></form></section>
      </aside></div>
      {cards.length>0&&<section className="paper live-scorecards"><span className="kicker">OFFICIAL PAGE DATA</span><h2>Scorecard</h2>
        {cards.map(c=><div key={c.innings}><h3>Innings {c.innings} · {c.team} {c.runs??'—'}/{c.wickets??'—'}</h3>
          <div className="table-scroll"><table><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th></tr></thead>
          <tbody>{c.batters.map((b,i)=><tr key={i}><th>{b.name}</th><td>{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>)}</tbody></table></div>
          <div className="table-scroll"><table><thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th></tr></thead>
          <tbody>{c.bowlers.map((b,i)=><tr key={i}><th>{b.name}</th><td>{b.overs.toFixed(1)}</td><td>{b.runs}</td><td>{b.wickets}</td></tr>)}</tbody></table></div>
        </div>)}</section>}
    </>}
    {error&&<p className="alert" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
    <footer>KRIKBUZZ LIVE <span>THE CRICKET SCOREBOOK</span></footer>
  </main></>;
}
