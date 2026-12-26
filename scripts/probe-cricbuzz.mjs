const url = 'https://www.cricbuzz.com/cricket-match/live-scores';
const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
const html = await response.text();
console.log('status', response.status, 'size', html.length);
console.log('scripts', [...html.matchAll(/<script[^>]*>/g)].map(m => m[0].slice(0, 180)).slice(0, 35));
const chunks = [...html.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)]
  .flatMap(m => { try { return [JSON.parse(m[1])[1]]; } catch { return []; } })
  .filter(x => typeof x === 'string').join('');
console.log('flight length', chunks.length);
for (const marker of ['matchInfo', 'matchScore', 'seriesName', 'matchType', 'status']) {
  const i = chunks.indexOf(marker);
  console.log(marker, i, i < 0 ? '' : chunks.slice(i - 35, i + 750));
}
console.log('links', [...html.matchAll(/href="(\/live-cricket-scores\/[^"]+)"/g)].map(m=>m[1]).slice(0,30));
function objectAt(s, pos) {
  let depth=0, quoted=false, escaped=false;
  for(let i=pos;i<s.length;i++) {
    const c=s[i];
    if(quoted) { if(escaped) escaped=false; else if(c==='\\') escaped=true; else if(c==='"') quoted=false; }
    else if(c==='"') quoted=true;
    else if(c==='{') depth++;
    else if(c==='}' && --depth===0) { try{return JSON.parse(s.slice(pos,i+1))}catch{return null} }
  }
}
const infos=[...chunks.matchAll(/"matchInfo":\{/g)].map(m=>objectAt(chunks,m.index+m[0].length-1)).filter(Boolean);
console.log('matches',infos.map(x=>[x.matchId,x.team1?.teamSName,x.team2?.teamSName,x.state]).slice(0,35));
const sample=infos.find(x=>['In Progress','Live'].includes(x.state)) ?? infos[0];
for (const route of ['live-cricket-scores','live-cricket-scorecard']) {
 const r=await fetch('https://www.cricbuzz.com/'+route+'/'+sample.matchId,{signal:AbortSignal.timeout(15000)});
 const h=await r.text();
 const f=[...h.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)].flatMap(m=>{try{return [JSON.parse(m[1])[1]]}catch{return []}}).filter(x=>typeof x==='string').join('');
 console.log(route,r.status,r.url,f.length);
 for (const key of ['commentary','commentaryList','matchHeader','scoreCard','miniscore','recentOvsStats','ballNbr','ballNumber','commentaryId','inningsId']) {
  const i=f.indexOf('"'+key+'"');
  console.log(key,i,i<0?'':f.slice(i,i+230));
 }
 const start=f.indexOf('"commText"');
 const items=[...f.matchAll(/"commType":"commentary"/g)].map(m=>objectAt(f,f.lastIndexOf('{',m.index))).filter(Boolean);
 console.log('event count',items.length,'tags', [...new Set(items.map(x=>JSON.stringify(x.event)))].slice(0,30));
 if(start>=0) {
   const p=f.lastIndexOf('{',start);
   const item=objectAt(f,p);
   console.log('ball sample',JSON.stringify(item, (k,v)=>k==='commText'?'[omitted]':v));
 }
 const mini=f.indexOf('"miniscore":{');
 const sc=f.indexOf('"scoreCard":[');
 if(sc>=0) {
   const start=f.indexOf('{',sc);
   const card=objectAt(f,start);
   console.log('scorecard fields',Object.keys(card??{}),'score',Object.keys(card?.scoreDetails??{}),'bowl team',Object.keys(card?.bowlTeamDetails??{}),'batter',Object.keys(Object.values(card?.batTeamDetails?.batsmenData??{})[0]??{}),'bowler',Object.keys(Object.values(card?.bowlTeamDetails?.bowlersData??{})[0]??{}));
 }
 if(mini>=0) {
   const obj=objectAt(f,mini+'"miniscore":'.length);
   console.log('mini keys',Object.keys(obj??{}),'mini detail',JSON.stringify(obj).slice(0,1800));
 }
 console.log('cache headers',r.headers.get('age'),r.headers.get('cache-control'),r.headers.get('date'));
}
