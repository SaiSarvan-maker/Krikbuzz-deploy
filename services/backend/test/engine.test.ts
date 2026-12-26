import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDelivery, bucketFor, initialState, predictionPoints, squads } from '../src/engine.js';
import { answerFromScorecard, auditNumbers, templateLine } from '../src/facts.js';
import { projectScorecard } from '../src/engine.js';

test('a single turns the strike and six legal balls end the over', () => {
  let state = initialState(1);
  const opener = state.striker;
  const other = state.nonStriker;
  state = applyDelivery(state, { batterRuns: 1 }).next;
  assert.equal(state.striker, other);
  for (let i = 0; i < 5; i += 1) state = applyDelivery(state, { batterRuns: 1 }).next;
  assert.equal(state.legalBalls, 6);
  assert.equal(state.runs, 6);
  assert.equal(state.deliveriesThisOver, 0);
  assert.equal(state.striker, other);
  assert.equal(state.bowler, squads.voltage.bowl[1]);
  assert.equal(state.overRuns, 0);
  assert.equal(state.lastOverRuns, 6);
});

test('a wide is a run and not a ball', () => {
  const next = applyDelivery(initialState(1), { wide: 1 });
  assert.equal(next.ball.legal, false);
  assert.equal(next.next.legalBalls, 0);
  assert.equal(next.next.runs, 1);
  assert.equal(next.next.striker, initialState(1).striker);
  assert.equal(next.ball.score.overs, '0.0');
});

test('replay of the specs rebuilds the same crease', () => {
  const specs = [{ batterRuns: 4 }, { wide: 1 }, { batterRuns: 0, wicket: 'bowled' as const }, { batterRuns: 1 }, { batterRuns: 2 }];
  let state = initialState(1);
  const saved = [];
  for (const spec of specs) {
    const applied = applyDelivery(state, spec);
    saved.push(applied.ball.spec);
    state = applied.next;
  }
  let again = initialState(1);
  for (const spec of saved) again = applyDelivery(again, spec).next;
  assert.equal(again.runs, state.runs);
  assert.equal(again.wickets, state.wickets);
  assert.equal(again.striker, state.striker);
  assert.equal(again.legalBalls, state.legalBalls);
  assert.equal(again.batters[squads.tide.bat[0]].out, true);
  assert.equal(again.batters[squads.tide.bat[2]].balls >= 0, true);
});

test('buckets and neighbour points', () => {
  assert.equal(bucketFor(5), '0-5');
  assert.equal(bucketFor(6), '6-10');
  assert.equal(bucketFor(11), '11+');
  assert.equal(predictionPoints('6-10', 6), 10);
  assert.equal(predictionPoints('0-5', 6), 3);
  assert.equal(predictionPoints('11+', 6), 3);
  assert.equal(predictionPoints('0-5', 12), 0);
});

test('the scorebook answers from the card and refuses the weather', () => {
  let state = initialState(1);
  state = applyDelivery(state, { batterRuns: 4 }).next;
  const card = projectScorecard(state);
  const top = answerFromScorecard(card, 'who is the top scorer?', null);
  assert.match(top, /Arun Veli/);
  assert.match(top, /4/);
  assert.equal(answerFromScorecard(card, 'what is the weather tomorrow?', null).includes('won\'t guess'), true);
  const invented = 'Arun brings up 50 with that four';
  assert.equal(auditNumbers(invented, { batterRuns: 4, totalRuns: 4 }), false);
  assert.equal(auditNumbers(templateLine({ batter: 'Arun Veli', bowler: 'Yusuf Arc', batterRuns: 4, totalRuns: 4, extras: 0, extraKind: 'none', legal: true, wicket: null, outcome: '4' }), { batterRuns: 4, totalRuns: 4 }), true);
});
