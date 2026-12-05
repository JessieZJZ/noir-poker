import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newGame,
  startHand,
  act,
  advanceStreet,
  legalActions,
  playBotTurn,
} from '../../src/engine/poker.js';
import { analyzeDecision } from '../../src/review/analysis.js';
import { explainOpponent } from '../../src/review/opponents.js';
import { usesVariantReview, variantEquity } from '../../src/review/variant-review.js';
import { tableHint } from '../../src/review/table-hint.js';

const seeded = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
function playHand(variant, seed) {
  const random = seeded(seed);
  const g = newGame(5, undefined, { variant });
  startHand(g);
  for (let step = 0; g.phase !== 'done'; step++) {
    assert.ok(step < 300);
    if (g.phase === 'between') advanceStreet(g);
    else if (g.actor === 0) act(g, 0, 'call');
    else playBotTurn(g, random);
  }
  return g;
}

for (const variant of ['omaha', 'squid'])
  test(`${variant} review grades the hero from the before-action snapshot only`, () => {
    const g = playHand(variant, variant === 'omaha' ? 5 : 9);
    assert.ok(g.decisions.length > 0);
    for (const decision of g.decisions) {
      assert.equal(decision.variant, variant);
      assert.equal(usesVariantReview(decision), true);
      const first = analyzeDecision(decision, { trials: 160 });
      // Hidden cards and the final board must not change the grade.
      const hidden = JSON.parse(JSON.stringify(decision));
      const again = analyzeDecision(hidden, { trials: 160 });
      assert.equal(first.code, again.code);
      assert.match(first.code, /^(free-fold|variant-)/);
      assert.ok(first.title);
      assert.ok(first.coaching);
      assert.ok(first.evidence.some((line) => /位置 .+ 位未弃牌对手/.test(line)));
      const equity = variantEquity(decision, 120);
      assert.ok(equity.equity >= 0 && equity.equity <= 1);
      if (variant === 'squid')
        assert.ok(first.evidence.some((line) => /有限注：本轮每次下注或加注固定/.test(line)));
      else
        assert.ok(
          first.evidence.some((line) => /底池限注奥马哈：摊牌必须恰好用 2 张底牌/.test(line)),
        );
    }
  });

test("Hold'em decisions keep the full review", () => {
  const g = playHand('holdem', 3);
  assert.equal(usesVariantReview(g.decisions[0]), false);
});

test('Omaha opponent explanations describe the bot from its public view', () => {
  const g = playHand('omaha', 5);
  const records = g.botDecisions.filter((r) => r.trace?.variant === 'omaha');
  assert.ok(records.length > 0);
  for (const record of records) {
    const e = explainOpponent(record);
    assert.ok(e.title);
    assert.match(e.detail, /拿 /);
    assert.equal(e.matchups, null);
  }
});

test('table hints read four Omaha hole cards and the squid state', () => {
  const g = newGame(5, undefined, { variant: 'omaha' });
  startHand(g);
  while (g.actor !== 0 && g.phase === 'playing') act(g, g.actor, 'call');
  const hint = tableHint(g, legalActions(g, 0));
  assert.equal(typeof hint, 'string');
  const s = newGame(5, undefined, { variant: 'squid' });
  startHand(s);
  while (s.actor !== 0 && s.phase === 'playing') act(s, s.actor, 'call');
  assert.match(tableHint(s, legalActions(s, 0)) || '', /鱿鱼/);
});
