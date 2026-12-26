import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Crest, TeamArchive } from './teams';
import { CrowdAudio } from './crowd';
import { Moment, type MomentData } from './Moment';
import { LiveCentre, LiveHome } from './LiveCentre';
import { VoiceInput, WicketNotifications } from './FanTools';
import './retro.css';

type Side = 'tide' | 'voltage';
type Ball = { type: 'ball'; seq: number; cycle: number; innings: number; over: number; ball: number; batter: string; bowler: string; batterRuns: number; totalRuns: number; wicket: { batter: string; kind: string } | null; outcome: string; commentary?: string };
type Card = { cycle: number; innings: number; batting: Side; bowling: Side; battingName: string; bowlingName: string; runs: number; wickets: number; overs: string; runRate: number; striker: string; nonStriker: string; bowler: string; batters: {name:string;runs:number;balls:number;onStrike:boolean;out:boolean}[]; openPrediction: {innings:number;over:number} | null; banner: string | null };
type Chat = { id: number; name: string; text: string };
type User = { name: string; role: string };
const names: Record<Side,string> = { tide: 'Malabar Tide', voltage: 'Deccan Voltage' };
const opposite = (side: Side): Side => side === 'tide' ? 'voltage' : 'tide';
const battingSide = (ball: Ball): Side => (ball.cycle % 2 === 1) === (ball.innings === 1) ? 'tide' : 'voltage';
const headers = (token: string) => ({ 'content-type': 'application/json', ...(token ? {authorization: 'Bearer '+token} : {}) });

function App() {
  const [card,setCard] = useState<Card | null>(null);
  const [balls,setBalls] = useState<Ball[]>([]);
  const [chat,setChat] = useState<Chat[]>([]);
  const [board,setBoard] = useState<{userId:string;name:string;points:number}[]>([]);
  const [ready,setReady] = useState(false);
  const [connected,setConnected] = useState(false);
  const [sound,setSound] = useState(false);
  const [heat,setHeat] = useState(15);
  const [favorite,setFavorite] = useState<Side>(()=>localStorage.getItem('kb-favorite') === 'voltage' ? 'voltage' : 'tide');
  const [moment,setMoment] = useState<MomentData|null>(null);
  const [archive,setArchive] = useState(false);
  const [token,setToken] = useState(()=>localStorage.getItem('kb-token') || '');
  const [user,setUser] = useState<User|null>(null);
  const [name,setName] = useState('');
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [question,setQuestion] = useState('');
  const [answer,setAnswer] = useState('');
  const [message,setMessage] = useState('');
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const audio = useRef(new CrowdAudio());
  const lastSeq = useRef(0);
  const favoriteRef = useRef(favorite);
  const timer = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const liveRef = useRef(false);
  favoriteRef.current = favorite;
  useEffect(()=>{const decay=setInterval(()=>setHeat(h=>Math.max(15,h-4)),1200);return()=>clearInterval(decay)},[]);

  async function refreshPanels() {
    const [c,b] = await Promise.all([fetch('/api/matches/demo/chat'),fetch('/api/matches/demo/leaderboard')]);
    if (c.ok) setChat((await c.json()).messages ?? []);
    if (b.ok) setBoard((await b.json()).leaderboard ?? []);
  }
  useEffect(()=>{
    let cancelled = false;
    async function initial() {
      try {
        const [m,b] = await Promise.all([fetch('/api/matches/demo'),fetch('/api/matches/demo/balls?tail=50')]);
        if (!m.ok || !b.ok) throw Error('The scorebook is unavailable');
        const detail = await m.json();
        const history: Ball[] = (await b.json()).balls ?? [];
        if (cancelled) return;
        setCard(detail.card); setBalls(history); lastSeq.current = history.at(-1)?.seq ?? 0;
        setReady(true); setError('');
        void refreshPanels().catch(()=>undefined);
      } catch (e) {
        if (!cancelled) { setError(e instanceof Error ? e.message : 'Unable to load match'); retry = setTimeout(initial,2000); }
      }
    }
    let retry: ReturnType<typeof setTimeout>;
    void initial();
    const poll = setInterval(()=>void refreshPanels().catch(()=>undefined),12000);
    return ()=>{cancelled=true;clearTimeout(retry);clearInterval(poll)};
  },[]);
  useEffect(()=>{
    if (!ready) return;
    let socket: WebSocket|undefined;
    let retry: ReturnType<typeof setTimeout>;
    let stopped = false;
    function show(kind: MomentData['kind'], side: string, seq: number, runs?: number, dismissal?: string) {
      clearTimeout(timer.current);
      setMoment({kind,side,key:seq,runs,dismissal});
      timer.current = setTimeout(()=>setMoment(null),kind==='win'||kind==='loss'?4200:1900);
    }
    function connect() {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(protocol+'//'+location.host+'/ws?matchId=demo&since='+lastSeq.current);
      liveRef.current = false;
      socket.onopen=()=>setConnected(true);
      socket.onclose=()=>{setConnected(false);liveRef.current=false;if(!stopped)retry=setTimeout(connect,1200)};
      socket.onerror=()=>socket?.close();
      socket.onmessage=e=>{
        try {
          const event = JSON.parse(e.data);
          if (event.type==='ball') {
            const ball = event as Ball;
            if (ball.seq<=lastSeq.current) return;
            lastSeq.current=ball.seq;
            setBalls(prev=>[...prev,ball].slice(-50));
            if (liveRef.current) {
              const side=battingSide(ball);
              const cheer=ball.wicket ? opposite(side)===favoriteRef.current : side===favoriteRef.current;
              const intensity=ball.wicket||ball.batterRuns===6?38:ball.batterRuns===4?25:ball.batterRuns>0?8:0;
              if(intensity) setHeat(h=>Math.min(100,Math.max(15,h+(cheer?intensity:-Math.round(intensity*.65)))));
              const kind=ball.wicket?'wicket':ball.batterRuns===6?'six':ball.batterRuns===4?'four':ball.batterRuns>0?'single':null;
              if(kind) {
                show(kind,side,ball.seq,ball.batterRuns,ball.wicket?.kind);
                const positive=ball.wicket ? opposite(side)===favoriteRef.current : side===favoriteRef.current;
                audio.current.play(positive ? (kind==='wicket'?'four':kind) : 'groan');
              }
            }
          } else if(event.type==='card'||event.type==='live') {
            if(event.card)setCard(event.card);
            if(event.type==='live')liveRef.current=true;
          } else if(event.type==='chat') {
            setChat(prev=>prev.some(x=>x.id===event.id)?prev:[...prev,event].slice(-40));
          } else if(event.type==='commentary') {
            setBalls(prev=>prev.map(b=>b.seq===event.seq?{...b,commentary:event.text}:b));
          } else if(event.type==='result' && liveRef.current && typeof event.text==='string') {
            const winner: Side|null = event.text.startsWith(names.tide)?'tide':event.text.startsWith(names.voltage)?'voltage':null;
            if(winner) { const kind=winner===favoriteRef.current?'win':'loss';show(kind,kind==='win'?winner:favoriteRef.current,lastSeq.current);audio.current.play(kind); }
          }
        } catch { /* ignore malformed frames */ }
      };
    }
    connect();
    return ()=>{stopped=true;clearTimeout(retry);clearTimeout(timer.current);socket?.close();};
  },[ready]);

  async function toggleSound() {
    try { await audio.current.enable(!sound); setSound(!sound); }
    catch { setError('Audio could not be enabled in this browser'); setSound(false); }
  }
  async function post(path: string, body: unknown) {
    const r=await fetch(path,{method:'POST',headers:headers(token),body:JSON.stringify(body)});
    const data=await r.json();
    if(!r.ok)throw Error(data.error||'Request failed');
    return data;
  }
  async function auth(mode: 'signup'|'login') {
    try {const data=await post('/api/auth/'+mode,{name,email,password});localStorage.setItem('kb-token',data.token);setToken(data.token);setUser(data.user);setPassword('');setError('');setNotice('Signed in as '+data.user.name)}
    catch(e){setError(e instanceof Error?e.message:'Sign in failed')}
  }
  async function predict(bucket: string) {
    if(!token){setError('Sign in to make a prediction.');return}
    if(!card?.openPrediction){setError('No open over for predictions.');return}
    try {await post('/api/matches/demo/predictions',{...card.openPrediction,bucket});setNotice('Prediction saved for over '+card.openPrediction.over);setError('')}
    catch(e){setError(e instanceof Error?e.message:'Prediction failed')}
  }
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    try {const data=await post('/api/matches/demo/ask',{question});setAnswer(data.answer);setError('')}
    catch(e){setError(e instanceof Error?e.message:'Question failed')}
  }
  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if(!token){setError('Sign in to join the chat.');return}
    try {const data=await post('/api/matches/demo/chat',{text:message});setChat(prev=>prev.some(x=>x.id===data.id)?prev:[...prev,data].slice(-40));setMessage('');setError('')}
    catch(e){setError(e instanceof Error?e.message:'Message failed')}
  }
  function signOut(){localStorage.removeItem('kb-token');setToken('');setUser(null);setNotice('Signed out')}
  const batting=card?.batting??'tide', bowling=opposite(batting);
  const striker=card?.batters.find(b=>b.onStrike);
  const partner=card?.batters.find(b=>!b.onStrike&&!b.out);
  return <div className="edition">
    <header className="masthead"><div className="mast-inner">
      <a className="wordmark" href="/" aria-label="Krikbuzz Live home"><span className="brand-icon"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M7 10h7v12L26 10h9L21 24l16 15H27L15 27l-1 1v11H7z" fill="currentColor"/><circle cx="37" cy="10" r="4" fill="currentColor"/></svg></span><span>KRIKBUZZ <i>LIVE</i></span></a>
      <nav aria-label="Main navigation"><a className="selected" href="#match">Match centre</a><button onClick={()=>setArchive(true)}>Team crests</button><a href="#fan-stand">Fan stand</a></nav>
      <div className="mast-tools"><button className="audio-button" aria-pressed={sound} onClick={()=>void toggleSound()}>{sound?'◖)) Sound on':'◖× Sound off'}</button><button className="account-button" onClick={()=>token?signOut():document.getElementById('account')?.scrollIntoView({behavior:'smooth'})}>{token?'Sign out':'Fan access'}</button></div>
    </div></header>
    <main id="match" className="page">
      <div className="edition-line"><span><i className="live-dot"/> {connected?'LIVE TRANSMISSION':'CONNECTING'}</span><span>CRICKET SCOREBOOK <b>·</b> MATCH 001</span></div>
      <section className="score-sheet">
        <div className="sheet-top"><div><span className="kicker">T20 MATCH CENTRE</span><h1>{names[batting]} <em>v</em> {names[bowling]}</h1><p>Fort Kochi Night Harbour <span>•</span> Demo match</p></div><span className="live-tag">● LIVE</span></div>
        <div className="score-stage">
          <div className="side-card"><Crest side={batting} size={88}/><div><small>BATTING</small><strong>{names[batting]}</strong></div></div>
          <div className="score-display"><strong>{card?.runs??0}<i>/</i>{card?.wickets??0}</strong><span>{card?.overs??'0.0'} OVERS</span></div>
          <div className="side-card other"><Crest side={bowling} size={88}/><div><small>BOWLING</small><strong>{names[bowling]}</strong></div></div>
        </div>
        <div className="score-strip"><span>INNINGS <b>{card?.innings??1}</b></span><span>RUN RATE <b>{(card?.runRate??0).toFixed(2)}</b></span><span>AT THE CREASE <b>{striker?.name??card?.striker??'—'} {striker?.runs??0}*</b></span><span>NON STRIKER <b>{partner?.name??card?.nonStriker??'—'} {partner?.runs??0}</b></span><span>BOWLER <b>{card?.bowler??'—'}</b></span></div>
        <div className="crowd-meter"><span>STAND ENERGY</span><div role="meter" aria-label="Your stand crowd energy" aria-valuemin={0} aria-valuemax={100} aria-valuenow={heat}><i style={{width:heat+'%'}}/></div><b>{heat>=75?'ROARING':heat>=40?'RISING':'CALM'}</b></div>
        {moment && <Moment key={moment.key+'-'+moment.kind} moment={moment}/>}
      </section>
      {error&&<p className="alert" role="alert">{error}</p>}{notice&&<p className="notice" role="status" onClick={()=>setNotice('')}>{notice} <button aria-label="Dismiss notice" onClick={()=>setNotice('')}>×</button></p>}
      <div className="layout">
        <section className="paper feed"><div className="section-heading"><div><span className="kicker">DELIVERY LOG</span><h2>Ball by ball</h2></div><span className="folio">SEQ {String(balls.at(-1)?.seq??0).padStart(4,'0')}</span></div>
          <div className="feed-list">{balls.slice(-16).reverse().map(b=><article className="delivery" key={b.seq}><span className={'ball-badge '+(b.wicket?'out':b.batterRuns>=4?'boundary':'')}>{b.wicket?'W':b.outcome}</span><div><b>{b.bowler} to {b.batter}</b><p>{b.commentary||b.outcome}</p></div><small>{b.over}.{b.ball}</small></article>)}{!balls.length&&<p className="empty">Waiting for the first delivery.</p>}</div>
        </section>
        <aside id="fan-stand">
          <section className="paper fan-club"><span className="kicker">YOUR SUPPORT</span><h2>Choose your side</h2><div className="support-options">{(['tide','voltage'] as Side[]).map(side=><button key={side} aria-pressed={favorite===side} onClick={()=>{setFavorite(side);localStorage.setItem('kb-favorite',side)}}><Crest side={side} size={36}/>{names[side]}</button>)}</div><p>Crowd reactions follow your side. Turn on sound in the header.</p></section>
          <section className="paper"><span className="kicker">PREDICTION DESK</span><h2>Call the over</h2><p>{card?.openPrediction?'Innings '+card.openPrediction.innings+' · Over '+card.openPrediction.over:'Predictions are closed'}</p><div className="buckets">{['0-5','6-10','11+'].map(b=><button key={b} onClick={()=>void predict(b)}>{b.replace('-','–')}</button>)}</div><ol className="ranking">{board.slice(0,5).map(row=><li key={row.userId}>{row.name}<b>{row.points} pts</b></li>)}</ol></section>
          <section className="paper" id="account"><span className="kicker">FAN ACCESS</span><h2>{token?'Your seat':'Join the stand'}</h2>
            {token?<p>Signed in{user?' as '+user.name:''}.</p>:<form className="auth-form" onSubmit={e=>{e.preventDefault();void auth('login')}}><input aria-label="Name for sign up" placeholder="Name for sign up" value={name} onChange={e=>setName(e.target.value)}/><input required type="email" aria-label="Email" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)}/><input required type="password" aria-label="Password" placeholder="Password" value={password} onChange={e=>setPassword(e.target.value)}/><div><button type="submit">Log in</button><button type="button" onClick={()=>void auth('signup')}>Sign up</button></div></form>}
          </section>
          <section className="paper"><span className="kicker">ASK THE SCOREBOOK</span><h2>Ask the match</h2><form className="inline-form" onSubmit={ask}><input required aria-label="Question" placeholder="Who is the top scorer?" value={question} onChange={e=>setQuestion(e.target.value)}/><button>Ask</button></form><VoiceInput onText={setQuestion}/>{answer&&<p role="status">{answer}</p>}</section>
          <section className="paper"><h2>Wicket alerts</h2><WicketNotifications matchId="demo" token={token}/></section>
          <section className="paper"><span className="kicker">THE STANDS</span><h2>Fan chat</h2><div className="chat-list" aria-live="polite">{chat.slice(-6).map(m=><p key={m.id}><b>{m.name}</b> {m.text}</p>)}</div><form className="inline-form" onSubmit={sendChat}><input required aria-label="Chat message" placeholder="Write a message" value={message} onChange={e=>setMessage(e.target.value)}/><button>Send</button></form></section>
        </aside>
      </div>
      <footer>KRIKBUZZ LIVE <span>THE CRICKET SCOREBOOK</span></footer>
    </main>
    {archive&&<TeamArchive close={()=>setArchive(false)}/>}
  </div>;
}
const selected = new URLSearchParams(location.search).get('match');
if(import.meta.env.PROD&&'serviceWorker' in navigator) {
  window.addEventListener('load',()=>{void navigator.serviceWorker.register('/service-worker.js').catch(()=>undefined)});
}
function ConnectionNotice() {
  const [online,setOnline]=useState(navigator.onLine);
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine);
    window.addEventListener('online',update);window.addEventListener('offline',update);
    return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)};
  },[]);
  return online?null:<p role="status" className="alert">Offline · Showing saved scorecards when available.</p>;
}
createRoot(document.getElementById('root')!).render(
  <><ConnectionNotice/>{selected === 'demo' ? <App/> : selected && /^(cb|sr)-\d+$/.test(selected) ? <LiveCentre id={selected}/> : <LiveHome/>}</>
);
