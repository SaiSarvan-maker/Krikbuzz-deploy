export type Side = 'tide' | 'voltage';
export type Bucket = '0-5' | '6-10' | '11+';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'run-out' | 'stumped' | 'hit-wicket';

export type DeliverySpec = {
  batterRuns?: number;
  wide?: number;
  noBall?: number;
  byes?: number;
  legByes?: number;
  wicket?: WicketKind | null;
  wicketEnd?: 'striker' | 'non-striker';
};

export type BatterLine = { runs: number; balls: number; fours: number; sixes: number; out: boolean };
export type BowlerLine = { runs: number; legalBalls: number; wickets: number };

export type LiveState = {
  cycle: number;
  innings: 1 | 2;
  batting: Side;
  bowling: Side;
  striker: string;
  nonStriker: string;
  bowler: string;
  batOrder: string[];
  bowlOrder: string[];
  nextBat: number;
  nextBowl: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  deliveriesThisOver: number;
  overRuns: number;
  lastOverRuns: number | null;
  extrasRuns: number;
  target: number | null;
  firstInningsRuns: number | null;
  stand: { runs: number; balls: number };
  batters: Record<string, BatterLine>;
  bowlers: Record<string, BowlerLine>;
  banner: string | null;
};

export type BallRecord = {
  type: 'ball';
  seq: number;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  ball: number;
  legal: boolean;
  batter: string;
  bowler: string;
  batterRuns: number;
  extras: number;
  extraKind: 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
  totalRuns: number;
  wicket: { batter: string; kind: WicketKind } | null;
  outcome: string;
  overRuns: number;
  score: { runs: number; wickets: number; overs: string; legalBalls: number; runRate: number };
  spec: DeliverySpec;
  commentary: string | null;
  commentarySource: 'scorebook' | 'model' | null;
  ts: string;
};

export const squads: Record<Side, { name: string; short: string; bat: string[]; bowl: string[] }> = {
  tide: {
    name: 'Malabar Tide',
    short: 'MLB',
    bat: ['Arun Veli', 'Kabir Shore', 'Nila Thomas', 'Rohan Kite', 'Meher Lane', 'Iqbal Crest', 'Farhan Jetty', 'Sajan Wharf', 'Leo Dusk', 'Imran Quay', 'Hari Beacon'],
    bowl: ['Farhan Jetty', 'Sajan Wharf', 'Leo Dusk', 'Imran Quay', 'Hari Beacon']
  },
  voltage: {
    name: 'Deccan Voltage',
    short: 'DCV',
    bat: ['Vikram Flint', 'Omar Ridge', 'Tej Basalt', 'Kiran Volt', 'Adil Copper', 'Neel Surge', 'Yusuf Arc', 'Rafi Dynamo', 'Samir Coil', 'Prakash Grid', 'Anil Fuse'],
    bowl: ['Yusuf Arc', 'Rafi Dynamo', 'Samir Coil', 'Prakash Grid', 'Anil Fuse']
  }
};

const other = (s: Side): Side => (s === 'tide' ? 'voltage' : 'tide');
const blankBatter = (): BatterLine => ({ runs: 0, balls: 0, fours: 0, sixes: 0, out: false });

export function oversText(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function predictionPoints(guess: Bucket, actualRuns: number): number {
  const order: Bucket[] = ['0-5', '6-10', '11+'];
  const distance = Math.abs(order.indexOf(guess) - order.indexOf(bucketFor(actualRuns)));
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

export function initialState(cycle: number): LiveState {
  const batting: Side = cycle % 2 === 1 ? 'tide' : 'voltage';
  return startInnings({ cycle, innings: 1, batting, target: null, firstInningsRuns: null, banner: null });
}

function startInnings(opts: { cycle: number; innings: 1 | 2; batting: Side; target: number | null; firstInningsRuns: number | null; banner: string | null }): LiveState {
  const bowling = other(opts.batting);
  const batOrder = squads[opts.batting].bat;
  const bowlOrder = squads[bowling].bowl;
  return {
    cycle: opts.cycle,
    innings: opts.innings,
    batting: opts.batting,
    bowling,
    striker: batOrder[0],
    nonStriker: batOrder[1],
    bowler: bowlOrder[0],
    batOrder,
    bowlOrder,
    nextBat: 2,
    nextBowl: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    deliveriesThisOver: 0,
    overRuns: 0,
    lastOverRuns: null,
    extrasRuns: 0,
    target: opts.target,
    firstInningsRuns: opts.firstInningsRuns,
    stand: { runs: 0, balls: 0 },
    batters: { [batOrder[0]]: blankBatter(), [batOrder[1]]: blankBatter() },
    bowlers: {},
    banner: opts.banner
  };
}

export type CompletedOver = { cycle: number; innings: number; over: number; runs: number; partial: boolean };

export type ApplyResult = {
  ball: Omit<BallRecord, 'seq' | 'matchId' | 'commentary' | 'commentarySource' | 'ts'>;
  next: LiveState;
  completedOver: CompletedOver | null;
  highlights: string[] | null;
};

function bowlCharge(spec: DeliverySpec): number {
  return (spec.batterRuns ?? 0) + (spec.wide ?? 0) + (spec.noBall ?? 0);
}

function rotateBowler(state: LiveState) {
  const count = state.bowlOrder.length;
  for (let step = 0; step < count; step += 1) {
    const idx = (state.nextBowl + step) % count;
    const name = state.bowlOrder[idx];
    const bowled = state.bowlers[name]?.legalBalls ?? 0;
    if (name !== state.bowler && bowled < 24) {
      state.bowler = name;
      state.nextBowl = (idx + 1) % count;
      return;
    }
  }
  const idx = state.nextBowl % count;
  state.bowler = state.bowlOrder[idx];
  state.nextBowl = (idx + 1) % count;
}

export function describeResult(finished: LiveState): string {
  const bat = squads[finished.batting].name;
  const bowl = squads[finished.bowling].name;
  if (finished.innings === 1) return `End of the innings. ${bowl} need ${finished.runs + 1}.`;
  const target = finished.target ?? finished.runs + 1;
  const first = target - 1;
  if (finished.runs >= target) {
    const left = 10 - finished.wickets;
    return `${bat} chased ${first} with ${left} wicket${left === 1 ? '' : 's'} in hand.`;
  }
  if (finished.runs === first) return `Scores level. ${bat} tied ${bowl} on ${first}.`;
  const margin = first - finished.runs;
  return `${bowl} won by ${margin} run${margin === 1 ? '' : 's'}. ${bat} closed on ${finished.runs}/${finished.wickets}.`;
}

export function highlightsFor(state: LiveState): string[] {
  const batters = Object.entries(state.batters);
  const top = batters.slice().sort((a, b) => b[1].runs - a[1].runs || b[1].balls - a[1].balls || a[0].localeCompare(b[0]))[0];
  const bowlers = Object.entries(state.bowlers);
  const best = bowlers.slice().sort((a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs || a[0].localeCompare(b[0]))[0];
  const sixes = batters.reduce((sum, [, line]) => sum + line.sixes, 0);
  const topLine = top ? `${top[0]} top-scored with ${top[1].runs} off ${top[1].balls}, with ${top[1].sixes} sixes.` : 'No batter faced a ball.';
  const bowlLine = best ? `${best[0]} bowled ${oversText(best[1].legalBalls)} and took ${best[1].wickets}/${best[1].runs}.` : 'No bowler was required.';
  const close = `${squads[state.batting].name} closed on ${state.runs}/${state.wickets} in ${oversText(state.legalBalls)} overs, run rate ${runRate(state.runs, state.legalBalls)}. Sixes in the innings: ${sixes}.`;
  return [topLine, bowlLine, close];
}

export function applyDelivery(state: LiveState, spec: DeliverySpec): ApplyResult {
  const batterRuns = spec.batterRuns ?? 0;
  const wide = spec.wide ?? 0;
  const noBall = spec.noBall ?? 0;
  const byes = spec.byes ?? 0;
  const legByes = spec.legByes ?? 0;
  if ([batterRuns, wide, noBall, byes, legByes].some((n) => !Number.isInteger(n) || n < 0)) throw new Error('Runs must be non-negative integers');
  if (wide && noBall) throw new Error('A delivery cannot be a wide and a no-ball');
  if (wide && batterRuns) throw new Error('A wide has no batter runs');
  if ((byes || legByes) && batterRuns) throw new Error('Byes are not batter runs');
  if (byes && legByes) throw new Error('Choose byes or leg-byes');
  if (wide && wide < 1) throw new Error('A wide includes its penalty run');
  if (noBall && noBall < 1) throw new Error('A no-ball includes its penalty run');
  if (batterRuns > 6) throw new Error('Batter runs look wrong');

  const s = structuredClone(state);
  const over = Math.floor(s.legalBalls / 6) + 1;
  const legal = wide === 0 && noBall === 0;
  const totalRuns = batterRuns + wide + noBall + byes + legByes;
  const facing = s.striker;
  const otherEnd = s.nonStriker;

  if (!s.bowlers[s.bowler]) s.bowlers[s.bowler] = { runs: 0, legalBalls: 0, wickets: 0 };
  const bowler = s.bowlers[s.bowler];
  bowler.runs += bowlCharge(spec);
  if (legal) bowler.legalBalls += 1;

  const batter = s.batters[facing] ?? blankBatter();
  s.batters[facing] = batter;
  batter.runs += batterRuns;
  if (legal || noBall) batter.balls += 1;
  if (batterRuns === 4 && !byes && !legByes) batter.fours += 1;
  if (batterRuns === 6) batter.sixes += 1;

  s.runs += totalRuns;
  s.extrasRuns += totalRuns - batterRuns;
  s.overRuns += totalRuns;
  s.deliveriesThisOver += 1;
  s.stand.runs += totalRuns;
  if (legal || noBall) s.stand.balls += 1;
  if (legal) s.legalBalls += 1;

  const completedRuns = batterRuns + byes + legByes + Math.max(0, wide - 1);
  if (completedRuns % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];

  let dismissed: string | null = null;
  if (spec.wicket) {
    dismissed = spec.wicketEnd === 'non-striker' ? otherEnd : facing;
    if (spec.wicket !== 'run-out' && dismissed !== facing) throw new Error('Only a run-out can dismiss the non-striker');
    if (spec.wicket === 'stumped' && !wide && !noBall && legal) {
      /* stumping is legal */
    }
    const line = s.batters[dismissed];
    if (!line || line.out) throw new Error('That batter is not at the crease');
    line.out = true;
    s.wickets += 1;
    if (spec.wicket !== 'run-out') bowler.wickets += 1;
    s.stand = { runs: 0, balls: 0 };
    if (s.wickets < 10) {
      const nextName = s.batOrder[s.nextBat];
      s.nextBat += 1;
      if (!nextName) throw new Error('No batter left');
      s.batters[nextName] = blankBatter();
      if (s.striker === dismissed) s.striker = nextName;
      else s.nonStriker = nextName;
    }
  }

  const chaseDone = s.target != null && s.runs >= s.target;
  const inningsEnded = s.wickets >= 10 || s.legalBalls >= 120 || chaseDone;
  const overEnded = legal && s.legalBalls % 6 === 0 && s.legalBalls > 0 && !inningsEnded;

  const ballInOver = legal ? (s.legalBalls % 6 === 0 ? 6 : s.legalBalls % 6) : 0;
  const extraKind = wide ? 'wide' : noBall ? 'noball' : byes ? 'bye' : legByes ? 'legbye' : 'none';
  let outcome = String(batterRuns);
  if (spec.wicket) outcome = 'W';
  else if (wide) outcome = 'Wd';
  else if (noBall) outcome = batterRuns ? `Nb+${batterRuns}` : 'Nb';
  else if (byes) outcome = `${byes}b`;
  else if (legByes) outcome = `${legByes}lb`;

  const marginRuns = s.overRuns;
  const ball: ApplyResult['ball'] = {
    type: 'ball',
    cycle: state.cycle,
    innings: state.innings,
    over,
    ball: ballInOver,
    legal,
    batter: facing,
    bowler: state.bowler,
    batterRuns,
    extras: totalRuns - batterRuns,
    extraKind,
    totalRuns,
    wicket: spec.wicket && dismissed ? { batter: dismissed, kind: spec.wicket } : null,
    outcome,
    overRuns: marginRuns,
    score: { runs: s.runs, wickets: s.wickets, overs: oversText(s.legalBalls), legalBalls: s.legalBalls, runRate: runRate(s.runs, s.legalBalls) },
    spec: { ...spec }
  };

  let completedOver: CompletedOver | null = null;
  let highlights: string[] | null = null;
  let next = s;

  if (overEnded) {
    completedOver = { cycle: state.cycle, innings: state.innings, over, runs: marginRuns, partial: false };
    s.lastOverRuns = marginRuns;
    s.overRuns = 0;
    s.deliveriesThisOver = 0;
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    rotateBowler(s);
  }

  if (inningsEnded) {
    if (!completedOver) completedOver = { cycle: state.cycle, innings: state.innings, over, runs: marginRuns, partial: true };
    highlights = highlightsFor(s);
    const banner = describeResult(s);
    if (s.innings === 1) {
      next = startInnings({
        cycle: s.cycle,
        innings: 2,
        batting: s.bowling,
        target: s.runs + 1,
        firstInningsRuns: s.runs,
        banner
      });
    } else {
      next = initialState(s.cycle + 1);
      next.banner = banner;
    }
  }

  return { ball, next, completedOver, highlights };
}

export function randomSpec(random = Math.random): DeliverySpec {
  const roll = random();
  if (roll < 0.04) {
    const kinds: WicketKind[] = ['bowled', 'caught', 'caught', 'lbw', 'run-out', 'stumped'];
    const wicket = kinds[Math.floor(random() * kinds.length)];
    return { batterRuns: 0, wicket, wicketEnd: wicket === 'run-out' && random() < 0.35 ? 'non-striker' : 'striker' };
  }
  if (roll < 0.08) return { wide: random() < 0.85 ? 1 : 2 };
  if (roll < 0.1) return { noBall: 1, batterRuns: random() < 0.7 ? 0 : random() < 0.85 ? 1 : 4 };
  if (roll < 0.18) return { batterRuns: 6 };
  if (roll < 0.34) return { batterRuns: 4 };
  if (roll < 0.36) return { batterRuns: 3 };
  if (roll < 0.48) return { batterRuns: 2 };
  if (roll < 0.78) return { batterRuns: 1 };
  if (roll < 0.8) return { byes: 1 };
  return { batterRuns: 0 };
}

export type PublicBatter = BatterLine & { name: string; onStrike: boolean };
export type PublicBowler = { name: string; runs: number; wickets: number; overs: string; legalBalls: number };
export type OpenPrediction = { innings: number; over: number };

export type Scorecard = {
  cycle: number;
  innings: number;
  batting: Side;
  bowling: Side;
  battingName: string;
  bowlingName: string;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  need: number | null;
  ballsLeft: number;
  firstInningsRuns: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  batters: PublicBatter[];
  bowlers: PublicBowler[];
  partnership: { runs: number; balls: number };
  lastOverRuns: number | null;
  extras: number;
  banner: string | null;
  openPrediction: OpenPrediction | null;
  roster: string[];
};

export function openPrediction(state: LiveState): OpenPrediction | null {
  let innings = state.innings;
  let over = Math.floor(state.legalBalls / 6) + 1;
  if (state.deliveriesThisOver > 0) over += 1;
  if (over > 20) {
    if (innings === 1) return { innings: 2, over: 1 };
    return null;
  }
  return { innings, over };
}

export function projectScorecard(state: LiveState): Scorecard {
  const batters = state.batOrder
    .filter((name) => state.batters[name])
    .map((name) => ({ name, ...state.batters[name], onStrike: name === state.striker && !state.batters[name].out }));
  const bowlers = state.bowlOrder
    .filter((name) => state.bowlers[name])
    .map((name) => ({ name, runs: state.bowlers[name].runs, wickets: state.bowlers[name].wickets, legalBalls: state.bowlers[name].legalBalls, overs: oversText(state.bowlers[name].legalBalls) }));
  const current = state.bowlers[state.bowler];
  if (!bowlers.some((bowler) => bowler.name === state.bowler)) {
    bowlers.unshift({ name: state.bowler, runs: current?.runs ?? 0, wickets: current?.wickets ?? 0, legalBalls: current?.legalBalls ?? 0, overs: oversText(current?.legalBalls ?? 0) });
  }
  return {
    cycle: state.cycle,
    innings: state.innings,
    batting: state.batting,
    bowling: state.bowling,
    battingName: squads[state.batting].name,
    bowlingName: squads[state.bowling].name,
    runs: state.runs,
    wickets: state.wickets,
    overs: oversText(state.legalBalls),
    legalBalls: state.legalBalls,
    runRate: runRate(state.runs, state.legalBalls),
    target: state.target,
    need: state.target == null ? null : Math.max(0, state.target - state.runs),
    ballsLeft: Math.max(0, 120 - state.legalBalls),
    firstInningsRuns: state.firstInningsRuns,
    striker: state.striker,
    nonStriker: state.nonStriker,
    bowler: state.bowler,
    batters,
    bowlers,
    partnership: state.stand,
    lastOverRuns: state.lastOverRuns,
    extras: state.extrasRuns,
    banner: state.banner,
    openPrediction: openPrediction(state),
    roster: [...state.batOrder, ...state.bowlOrder, squads.tide.name, squads.voltage.name, squads.tide.short, squads.voltage.short]
  };
}

export function overCall(state: LiveState, innings: number, over: number): 'open' | 'locked' | 'closed' {
  if (!Number.isInteger(innings) || !Number.isInteger(over) || over < 1 || over > 20 || (innings !== 1 && innings !== 2)) return 'closed';
  if (innings < state.innings) return 'closed';
  if (innings > state.innings) return innings === 2 && state.innings === 1 ? 'open' : 'closed';
  const current = Math.floor(state.legalBalls / 6) + 1;
  if (over < current) return 'closed';
  if (over === current && state.deliveriesThisOver > 0) return 'locked';
  return 'open';
}
