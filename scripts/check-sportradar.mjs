import { existsSync } from 'node:fs';
if(existsSync('.env'))process.loadEnvFile('.env');
const key=process.env.SPORTRADAR_API_KEY||process.env.SPORT_TRADER_CRICKETER_API;
const level=process.env.SPORTRADAR_ACCESS_LEVEL||'t';
if(!key||!['t','p'].includes(level))throw Error('Configure the Sportradar key and access level');
const response=await fetch('https://api.sportradar.com/cricket-'+level+'2/en/schedules/live/schedule.json',{
  headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)
});
let data;
try{data=await response.json()}catch{data=null}
const events=data?.sport_events??[];
console.log(JSON.stringify({status:response.status,contentType:response.headers.get('content-type'),
  keys:data&&typeof data==='object'?Object.keys(data):[],events:Array.isArray(events)?events.length:null,
  sample:events[0]?{keys:Object.keys(events[0]),id:events[0].id,competitors:events[0].competitors,
    status:events[0].sport_event_status??events[0].status}:null}));
if(!response.ok)process.exitCode=1;
const matchId=process.argv.find(x=>/^sr:match:\d+$/.test(x))||events[0]?.id;
if(process.argv.includes('--detail')&&matchId&&/^sr:match:\d+$/.test(matchId)){
  for(const kind of ['summary','timeline']){
    const r=await fetch('https://api.sportradar.com/cricket-'+level+'2/en/matches/'+matchId+'/'+kind+'.json',{
      headers:{'x-api-key':key,accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)
    });
    let body;try{body=await r.json()}catch{body=null}
    const timeline=body?.timeline??body?.events??[];
    console.log(kind,JSON.stringify({status:r.status,keys:body?Object.keys(body):[],
      status:body?.sport_event_status,periods:body?.period_scores,inningsKeys:body?.statistics?Object.keys(body.statistics):[],
      timelineCount:Array.isArray(timeline)?timeline.length:null,
      eventKeys:Array.isArray(timeline)&&timeline[0]?Object.keys(timeline[0]):[],
      ball:Array.isArray(timeline)?timeline.find(e=>e.type==='ball')??null:null}).slice(0,6500));
    if(kind==='timeline'&&Array.isArray(timeline)){
      const counts={};for(const e of timeline)counts[e.type]=(counts[e.type]||0)+1;
      console.log('eventTypes',JSON.stringify(counts));
      console.log('boundary',JSON.stringify(timeline.find(e=>e.type==='ball'&&e.batting_params?.hit_to_boundary)).slice(0,1800));
      console.log('dismissal',JSON.stringify(timeline.find(e=>e.type==='dismissal'||e.dismissal_params||e.batting_params?.dismissal)).slice(0,1800));
      console.log('extra',JSON.stringify(timeline.find(e=>e.type==='ball'&&e.bowling_params?.extra_runs_conceded>0)).slice(0,1800));
      console.log('ordering',JSON.stringify({first:timeline.slice(0,5).map(e=>[e.type,e.time,e.display_overs,e.display_score]),
        last:timeline.slice(-5).map(e=>[e.type,e.time,e.display_overs,e.display_score])}));
      const inning=body?.statistics?.innings?.[0];
      const batting=inning?.teams?.find(t=>t.id===inning.batting_team)?.statistics?.batting;
      console.log('battingKeys',JSON.stringify({keys:batting?Object.keys(batting):[],
        first:batting?.players?.[0]??null,
        bowlingKeys:Object.keys(inning?.teams?.find(t=>t.id===inning.bowling_team)?.statistics?.bowling??{}),
        bowler:inning?.teams?.find(t=>t.id===inning.bowling_team)?.statistics?.bowling?.players?.[0]??null}).slice(0,2200));
      let previous={};const extras=[];
      for(const e of timeline){
        if(!e.display_score||!e.inning)continue;
        const score=Number(e.display_score.split('/')[0]), delta=score-(previous[e.inning]??0);
        previous[e.inning]=score;
        if(e.bowling_params?.extra_runs_conceded>0&&extras.length<8)extras.push([e.type,e.bowling_params.extra_runs_type,e.batting_params?.runs_scored,e.bowling_params.extra_runs_conceded,delta]);
      }
      console.log('extrasMapping',JSON.stringify(extras));
      console.log('inning',JSON.stringify({keys:inning?Object.keys(inning):[],teamKeys:inning?.teams?.[0]?Object.keys(inning.teams[0]):[],
        sample:JSON.stringify(inning??{}).slice(0,2200)}));
    }
  }
}
