import type { BatterStats, BallEvent, Delivery, DismissalType, Extras, Innings as SharedInnings, MatchStatus, Team, Player } from '@krikbuzz/shared-types';
export type { BatterStats, BallEvent, Delivery, DismissalType, Extras, MatchStatus, Team, Player };
export type Wicket = NonNullable<Delivery['wicket']>;
export type DeliveryInput = Delivery;
export type Batter = BatterStats & { id: string; name: string; out: boolean };
export type Bowler = { id: string; name: string; runsConceded: number; legalBalls: number; wickets: number };
export type Innings = SharedInnings & { batters: Record<string, Batter>; bowler: Bowler; strikerId: string; nonStrikerId: string; events: BallEvent[] };
const emptyExtras = (): Extras => ({ wides: 0, noBalls: 0, byes: 0, legByes: 0 });

export function createInnings(batters: [Batter, Batter], bowler: Bowler): Innings {
  if (!batters[0].id || !batters[1].id || batters[0].id === batters[1].id || !bowler.id) throw new Error('Innings requires distinct batters and a bowler');
  return { status: 'in-progress', battingTeamId: '', bowlingTeamId: '', total: 0, wickets: 0, legalBalls: 0, batters: { [batters[0].id]: { ...batters[0] }, [batters[1].id]: { ...batters[1] } }, bowlers: { [bowler.id]: { runsConceded: 0, legalBalls: 0, wickets: 0 } }, bowler: { ...bowler, runsConceded: 0, legalBalls: 0, wickets: 0 }, strikerId: batters[0].id, nonStrikerId: batters[1].id, events: [] };
}
export function applyDelivery(state: Innings, input: DeliveryInput): Innings {
  const { batterRuns, wicket } = input;
  const extras = { ...emptyExtras(), ...input.extras };
  if (state.status !== 'in-progress' || state.wickets >= 10 || !state.batters[state.strikerId] || !state.batters[state.nonStrikerId]) throw new Error('Innings is not able to receive a delivery');
  if (!Number.isInteger(batterRuns) || batterRuns < 0 || Object.values(extras).some(n => !Number.isInteger(n) || n < 0)) throw new Error('Runs and extras must be non-negative integers');
  if (extras.wides && extras.noBalls || extras.wides && (extras.byes || extras.legByes) || extras.byes && extras.legByes || (extras.byes || extras.legByes) && batterRuns) throw new Error('Invalid extras combination');
  if (extras.wides && extras.wides < 1 || extras.noBalls && extras.noBalls < 1) throw new Error('Wide and no-ball extras include at least one penalty run');
  if (extras.wides && (batterRuns || extras.wides < 1)) throw new Error('Wide cannot be combined with batter runs and includes its penalty run');
  if (wicket && !['bowled','caught','lbw','run-out','stumped','hit-wicket'].includes(wicket.kind)) throw new Error('Invalid dismissal type');
  if (wicket && (!state.batters[wicket.batterId] || state.batters[wicket.batterId].out || (wicket.kind !== 'run-out' && wicket.batterId !== state.strikerId) || state.wickets >= 10)) throw new Error('Invalid dismissal');
  const legal = extras.wides === 0 && extras.noBalls === 0;
  const totalRuns = batterRuns + extras.wides + extras.noBalls + extras.byes + extras.legByes;
  const striker = state.batters[state.strikerId];
  const batter = { ...striker, runs: striker.runs + batterRuns, balls: striker.balls + Number(legal), fours: striker.fours + Number(batterRuns === 4), sixes: striker.sixes + Number(batterRuns === 6), out: !!wicket && wicket.batterId === striker.id };
  const next: Innings = { ...state, batters: { ...state.batters, [striker.id]: batter }, bowler: { ...state.bowler, runsConceded: state.bowler.runsConceded + batterRuns + extras.wides + extras.noBalls, legalBalls: state.bowler.legalBalls + Number(legal), wickets: state.bowler.wickets + Number(!!wicket && wicket.kind !== 'run-out') }, total: state.total + totalRuns, wickets: state.wickets + Number(!!wicket), legalBalls: state.legalBalls + Number(legal), events: [...state.events] };
  next.events.push({ ...input, extras, seq: state.events.length + 1, legal, outcome: extras.wides ? 'wide' : extras.noBalls ? 'no-ball' : 'legal', totalRuns, over: Math.floor(state.legalBalls / 6), ballInOver: state.legalBalls % 6 + 1 });
  const completedRuns = batterRuns + extras.byes + extras.legByes + Math.max(0, extras.wides - 1);
  if (completedRuns % 2 === 1) [next.strikerId, next.nonStrikerId] = [next.nonStrikerId, next.strikerId];
  if (legal && next.legalBalls % 6 === 0) [next.strikerId, next.nonStrikerId] = [next.nonStrikerId, next.strikerId];
  return next;
}
export const overs = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
export const overNotation = (legalBalls: number) => ({ completedOvers: Math.floor(legalBalls / 6), remainingLegalBalls: legalBalls % 6 });
