import type { BallRecord, Scorecard } from './engine.js';

const REFUSAL = "The scorebook doesn't have that, so I won't guess.";

export function numbersIn(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

export function allowedNumbers(source: unknown): Set<string> {
  const allowed = new Set<string>();
  const walk = (value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      allowed.add(String(value));
      allowed.add(String(Math.trunc(value)));
      if (!Number.isInteger(value)) allowed.add(value.toFixed(2));
    } else if (typeof value === 'string') {
      for (const found of numbersIn(value)) allowed.add(found);
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(source);
  return allowed;
}

export function auditNumbers(text: string, source: unknown): boolean {
  const allowed = allowedNumbers(source);
  return numbersIn(text).every((value) => allowed.has(value));
}

export function templateLine(ball: Pick<BallRecord, 'batter' | 'bowler' | 'batterRuns' | 'totalRuns' | 'extraKind' | 'wicket' | 'legal' | 'outcome'>): string {
  if (ball.wicket) {
    const phrase: Record<string, string> = {
      bowled: 'the stumps light up',
      caught: 'it sticks in the cordon',
      lbw: 'struck in line',
      'run-out': 'short of the crease',
      stumped: 'beaten in the flight',
      'hit-wicket': 'clips the stumps on the way through'
    };
    return `${ball.bowler} to ${ball.batter}. ${phrase[ball.wicket.kind] ?? ball.wicket.kind}. ${ball.wicket.batter} has to walk.`;
  }
  if (ball.extraKind === 'wide') return `Wide from ${ball.bowler}. ${ball.totalRuns} on the extra, and the over does not move on.`;
  if (ball.extraKind === 'noball') return `No-ball. ${ball.batter} gets ${ball.batterRuns}, the total off the delivery is ${ball.totalRuns}, and it will be bowled again.`;
  if (ball.extraKind === 'bye') return `${ball.totalRuns} bye${ball.totalRuns === 1 ? '' : 's'}. ${ball.batter} lets it through.`;
  if (ball.extraKind === 'legbye') return `${ball.totalRuns} leg-bye${ball.totalRuns === 1 ? '' : 's'} off the pad of ${ball.batter}.`;
  if (ball.batterRuns === 6) return `${ball.batter} picks up ${ball.bowler} and clears the rope. Six.`;
  if (ball.batterRuns === 4) return `${ball.batter} finds the gap off ${ball.bowler}. Four.`;
  if (ball.batterRuns === 3) return `They run hard. Three to ${ball.batter}.`;
  if (ball.batterRuns === 2) return `${ball.batter} works ${ball.bowler} into the gap. Two.`;
  if (ball.batterRuns === 1) return `A single to ${ball.batter}. The strike turns over.`;
  return `${ball.bowler} to ${ball.batter}. Played back to the bowler. No run.`;
}

function topBatter(card: Scorecard) {
  return card.batters.slice().sort((a, b) => b.runs - a.runs || b.balls - a.balls || a.name.localeCompare(b.name))[0] ?? null;
}

function named(card: Scorecard, question: string): string | null {
  const hay = question.toLowerCase();
  const names = [...card.batters.map((batter) => batter.name), ...card.bowlers.map((bowler) => bowler.name), ...card.roster];
  const unique = [...new Set(names)].sort((a, b) => b.length - a.length);
  return unique.find((name) => hay.includes(name.toLowerCase())) ?? null;
}

export function answerFromScorecard(card: Scorecard, question: string, lastDelivery: string | null): string {
  const ask = question.trim().replace(/\s+/g, ' ');
  if (!ask) return REFUSAL;
  if (/weather|tomorrow|who will win|who'll win|predict|final score|pitch report|umpire|crowd|age|wife|net worth|next ball|man of the match/i.test(ask)) return REFUSAL;

  const batter = topBatter(card);
  const player = named(card, ask);
  const batterLine = player ? card.batters.find((item) => item.name === player) : undefined;
  const bowlerLine = player ? card.bowlers.find((item) => item.name === player) : undefined;

  if (/top scorer|highest score|most runs|leading run/i.test(ask)) {
    if (!batter || card.batters.every((item) => item.runs === 0 && item.balls === 0)) return 'Nobody has scored a run in this innings yet.';
    return `${batter.name} is the top scorer with ${batter.runs} off ${batter.balls}.`;
  }
  if (/most six/i.test(ask)) {
    const six = card.batters.slice().sort((a, b) => b.sixes - a.sixes || b.runs - a.runs || a.name.localeCompare(b.name))[0];
    if (!six || six.sixes === 0) return 'There are no sixes in this innings.';
    return `${six.name} has the most sixes: ${six.sixes}.`;
  }
  if (/most four/i.test(ask)) {
    const boundary = card.batters.slice().sort((a, b) => b.fours - a.fours || b.runs - a.runs || a.name.localeCompare(b.name))[0];
    if (!boundary || boundary.fours === 0) return 'There are no fours in this innings.';
    return `${boundary.name} has the most fours: ${boundary.fours}.`;
  }
  if (/partnership|stand/i.test(ask)) return `The current partnership is ${card.partnership.runs} off ${card.partnership.balls}.`;
  if (/run rate|runrate|required rate/i.test(ask)) return `The run rate is ${card.runRate} from ${card.overs} overs.`;
  if (/last over/i.test(ask)) {
    if (card.lastOverRuns == null) return 'This innings has not finished an over yet.';
    return `The last completed over went for ${card.lastOverRuns}.`;
  }
  if (/last ball|last delivery|what just happened/i.test(ask)) return lastDelivery ?? 'No delivery has been bowled in this match yet.';
  if (/who.*bowl|bowling|bowler/i.test(ask) && !player) return `${card.bowler} is bowling for ${card.bowlingName}.`;
  if (/on strike|facing|who.*bat/i.test(ask) && !player) return `${card.striker} is on strike. ${card.nonStriker} is at the other end.`;
  if (/how many (?:do they )?need|target|require/i.test(ask)) {
    if (card.target == null) return `${card.battingName} are batting first. There is no target yet. They are ${card.runs}/${card.wickets} after ${card.overs}.`;
    return `${card.battingName} need ${card.need} more from ${card.ballsLeft} balls. The target is ${card.target}.`;
  }
  if (/extra/i.test(ask)) return `Extras in this innings: ${card.extras}.`;
  if (player && /wicket|bowl|figure|economy/i.test(ask) && bowlerLine) {
    const economy = bowlerLine.legalBalls ? Math.round((bowlerLine.runs / (bowlerLine.legalBalls / 6)) * 100) / 100 : 0;
    return `${bowlerLine.name} has ${bowlerLine.wickets}/${bowlerLine.runs} from ${bowlerLine.overs} overs, economy ${economy}.`;
  }
  if (player && batterLine) {
    const status = batterLine.out ? 'out' : batterLine.onStrike ? 'on strike' : 'not out';
    return `${batterLine.name} has ${batterLine.runs} off ${batterLine.balls} (${batterLine.fours} fours, ${batterLine.sixes} sixes) and is ${status}.`;
  }
  if (player && !batterLine && !bowlerLine) return `${player} is in the squad and has no line in this innings yet.`;
  if (/score|how many|total|where do we stand|what's happening|whats happening|what is happening/i.test(ask)) {
    const chase = card.target == null ? `${card.battingName} are batting first.` : `${card.battingName} need ${card.need} from ${card.ballsLeft} balls.`;
    return `${card.battingName} are ${card.runs}/${card.wickets} in ${card.overs} overs. Run rate ${card.runRate}. ${chase}`;
  }
  if (/wicket/i.test(ask)) return `${card.battingName} have lost ${card.wickets} wicket${card.wickets === 1 ? '' : 's'}.`;
  return REFUSAL;
}

export { REFUSAL };
