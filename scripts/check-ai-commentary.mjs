import { loadEnv } from '../services/backend/src/config.ts';
import { sourceCommentaryFor } from '../services/backend/src/ai.ts';
loadEnv();
process.env.AI_DIAGNOSTICS='1';
const result=await sourceCommentaryFor({type:'source-ball',matchId:'test',seq:1,innings:1,
  metric:0.1,timestamp:0,team:'Test',batter:'Asha',bowler:'Dev',outcome:'4',
  batterRuns:4,totalRuns:4,legal:true,wicket:null},true,true);
console.log('AI commentary: '+(result.source==='model'?'PASS':'FALLBACK '+(result.reason??'')));
if(result.source!=='model')process.exitCode=1;
