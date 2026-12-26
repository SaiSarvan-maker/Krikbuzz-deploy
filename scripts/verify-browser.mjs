import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Run against an already running development server.
const executable = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = await mkdtemp(join(tmpdir(), 'krikbuzz-browser-'));
const browser = spawn(executable, ['--headless=new','--disable-gpu','--mute-audio','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'], {windowsHide:true,stdio:'ignore'});
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
let socket;
try {
  let port;
  for(let i=0;i<100;i++) {
    try { port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]); if(port)break; } catch {}
    if(browser.exitCode!==null)throw Error('Edge exited before starting');
    await delay(200);
  }
  if(!port)throw Error('Edge debugging port unavailable');
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  let id=0;
  const pending=new Map();
  socket.onmessage=e=>{const msg=JSON.parse(e.data);if(msg.id&&pending.has(msg.id)){const p=pending.get(msg.id);pending.delete(msg.id);msg.error?p.reject(Error(msg.error.message)):p.resolve(msg.result)}};
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))});
  const evaluate=async expression=>(await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true})).result.value;
  await send('Page.enable');
  if(process.argv.includes('--mobile'))await send('Emulation.setDeviceMetricsOverride',{
    width:390,height:844,deviceScaleFactor:2,mobile:true
  });
  await send('Page.addScriptToEvaluateOnNewDocument',{source:
    "window.WebSocket=class extends WebSocket{constructor(url,...args){super(url,...args);if(String(url).includes('/ws?matchId=demo'))window.matchSocket=this}}"
  });
  if(process.argv.includes('--live')) {
    const base=process.env.APP_URL||'http://127.0.0.1:5173/';
    await send('Page.navigate',{url:base});
    let tile=false;
    for(let i=0;i<150;i++){try{tile=await evaluate("!!document.querySelector('.live-tile')");if(tile)break}catch{}await delay(200)}
    if(!tile)throw Error('No live match tiles rendered');
    await evaluate("document.querySelector('.live-tile').click()");
    let connected=false;
    for(let i=0;i<100;i++){try{connected=await evaluate("!!document.querySelector('.score-display') && document.body.innerText.includes('LIVE CONNECTION')");if(connected)break}catch{}await delay(200)}
    if(!connected)throw Error('Live match did not connect');
    let scorecard=false;
    for(let i=0;i<100;i++){scorecard=await evaluate("!!document.querySelector('.live-scorecards table')");if(scorecard)break;await delay(200)}
    console.log(JSON.stringify({homeTile:tile,liveWebSocket:connected,scorecard}));
    if(!scorecard)process.exitCode=1;
  } else {
  await send('Page.navigate',{url:process.env.APP_URL||'http://127.0.0.1:5173/?match=demo'});
  let loaded=false;
  for(let i=0;i<100;i++){try{loaded=await evaluate("!!document.querySelector('.score-display')");if(loaded)break}catch{}await delay(200)}
  if(!loaded)throw Error('Scorecard did not render');
  const layout=await evaluate("({width:innerWidth,contentWidth:document.documentElement.scrollWidth,unlabelled:[...document.querySelectorAll('input')].filter(e=>!e.labels?.length&&!e.getAttribute('aria-label')&&!e.getAttribute('aria-labelledby')).length})");
  if(layout.contentWidth>layout.width+1||layout.unlabelled)throw Error('Layout overflow or unlabelled inputs');
  let offline;
  if(process.argv.includes('--pwa')) {
    const cached=await evaluate("(async()=>{await navigator.serviceWorker.ready;await fetch('/api/matches/demo');await fetch('/api/matches/demo/balls?tail=50');return true})()");
    await send('Network.enable');
    await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await send('Page.reload');
    offline=false;
    for(let i=0;i<100;i++){try{offline=await evaluate("!!document.querySelector('.score-display') && document.body.innerText.includes('Offline')");if(offline)break}catch{}await delay(200)}
    await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    if(!cached||!offline)throw Error('Offline scorecard did not load');
    for(let i=0;i<50;i++){try{if(await evaluate("!!window.matchSocket"))break}catch{}await delay(200)}
  }
  let push;
  if(process.argv.includes('--push')) {
    await send('Browser.grantPermissions',{origin:new URL(process.env.APP_URL).origin,permissions:['notifications']});
    push=await evaluate(`(async()=>{
      try {
        const reg=await navigator.serviceWorker.ready;
        const config=await (await fetch('/api/push/config')).json();
        if(!config.enabled)return 'VAPID not configured';
        const key=Uint8Array.from(atob(config.publicKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
        const sub=await Promise.race([reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key}),
          new Promise((_,reject)=>setTimeout(()=>reject(Error('Subscription timeout')),12000))]);
        const post=async(path,body,token)=>fetch(path,{method:'POST',headers:{'content-type':'application/json',
          ...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
        const fan=await (await post('/api/auth/signup',{email:'push-fan@test.invalid',password:'local-test-password',name:'Push Fan'})).json();
        const saved=await post('/api/push/subscribe',{matchId:'demo',subscription:sub.toJSON()},fan.token);
        if(!saved.ok)return 'Subscription save failed';
        const admin=await (await post('/api/auth/login',{email:'push-admin@test.invalid',password:'local-test-password'})).json();
        const wicket=await post('/api/matches/demo/simulate',{batterRuns:0,wicket:'bowled'},admin.token);
        if(!wicket.ok)return 'Wicket simulation failed';
        for(let i=0;i<30;i++){
          const notes=await reg.getNotifications();
          if(notes.length){await sub.unsubscribe();return 'PASS'}
          await new Promise(r=>setTimeout(r,500));
        }
        await sub.unsubscribe();return 'Push delivery timeout';
      } catch(e){return 'Push unavailable: '+e.name}
    })()`);
    console.log(JSON.stringify({push}));
    if(push!=='PASS')process.exitCode=1;
  }
  await evaluate("document.querySelector('.audio-button').click()");
  await delay(2500);
  const audio=await evaluate("document.querySelector('.audio-button').getAttribute('aria-pressed')");
  const moments=[];
  // Dispatch browser-only fixtures. No deliveries are written to the server.
  for(const [index,kind] of ['four','six','wicket'].entries()){
    const fixture={type:'ball',seq:90000000+index,cycle:1,innings:1,over:1,ball:1,batter:'Test',bowler:'Test',batterRuns:kind==='four'?4:kind==='six'?6:0,totalRuns:kind==='four'?4:kind==='six'?6:0,wicket:kind==='wicket'?{batter:'Test',kind:'bowled'}:null,outcome:kind};
    await evaluate("window.matchSocket.dispatchEvent(new MessageEvent('message',{data:"+JSON.stringify(JSON.stringify(fixture))+"}))");
    await delay(120);
    const scene=await evaluate("document.querySelector('.moment-scene')?.className || ''");
    moments.push(scene);
  }
  await evaluate("window.matchSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'result',text:'Malabar Tide won by 3 runs.'})}))");
  await delay(120);
  const victory=await evaluate("!!document.querySelector('.moment-result.win')");
  await evaluate("document.querySelector('.mast-inner nav button').click()");
  await delay(1000);
  const archive=await evaluate("(async()=>{const images=[...document.querySelectorAll('.archive img')];await Promise.all(images.map(async i=>{i.loading='eager';try{await i.decode()}catch{}}));return {open:!!document.querySelector('.archive'),images:images.length,broken:images.filter(i=>!i.naturalWidth).map(i=>i.src)}})()");
  console.log(JSON.stringify({scorecard:loaded,layout,offline,audioEnabled:audio==='true',moments,victory,archive},null,2));
  if(audio!=='true'||!archive.open||archive.broken.length||moments.some((m,i)=>!m.includes(['four','six','wicket'][i]))||!victory)process.exitCode=1;
  }
} finally {
  socket?.close();
  browser.kill();
  await delay(500);
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>undefined);
}
