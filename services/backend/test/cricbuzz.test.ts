import test from 'node:test';
import assert from 'node:assert/strict';
import { flightData, jsonAt, parseDetail, parseListing } from '../src/cricbuzz.js';

const page = (data: unknown) => '<script>self.__next_f.push(' + JSON.stringify([1, JSON.stringify(data)]) + ')</script>';
const info = (id:number,state:string) => ({
  matchId:id, matchDesc:'T20', seriesName:'Test', matchFormat:'T20', state, status:'Playing',
  team1:{teamId:1,teamName:'A',teamSName:'A'},team2:{teamId:2,teamName:'B',teamSName:'B'}
});
test('flight parser handles quoted braces without executing scripts',()=>{
  const data=flightData(page({name:'a } string',nested:[{x:1}]}));
  assert.deepEqual(jsonAt(data,0),{name:'a } string',nested:[{x:1}]});
});
test('listing extracts match data and deduplicates repeated cards',()=>{
  const data=page({matches:[{matchInfo:info(1,'In Progress'),matchScore:{team1Score:{}}},
    {matchInfo:info(1,'In Progress')},{matchInfo:info(2,'Complete')}]});
  const matches=parseListing(data);
  assert.equal(matches.length,2);
  assert.equal(matches[0].info.matchId,1);
  assert.deepEqual(matches[0].scores,{team1Score:{}});
});
test('detail returns ordered deliveries and excludes over separators',()=>{
  const event=(timestamp:number,event:string[])=>({commType:'commentary',timestamp,inningsId:1,ballMetric:2.1,event});
  const detail=parseDetail(page({miniscore:{inningsId:1},rows:[event(20,['four','all']),
    event(10,['none','all']),event(30,['over-break','all'])]}));
  assert.equal(detail.mini?.inningsId,1);
  assert.deepEqual(detail.events.map(e=>e.timestamp),[10,20]);
});
