import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newGame,
  startHand,
  restartHand,
  configureStakes,
  legalActions,
  act,
  advanceStreet,
  botDecision,
  evaluate,
  evaluateOmaha,
  evaluateHand,
  handFor,
  compare,
  squidActive,
  variantOf,
  potSize,
  deckOfCards,
} from '../../src/engine/poker.js';
import {
  GAME_VARIANTS,
  VARIANT_NAMES,
  sanitizeVariant,
  holeCardCount,
  limitBetSize,
  tableSizeLabel,
} from '../../src/engine/variants.js';
import { cards } from '../fixtures/deceptive-decisions.js';

const seeded = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const chips = (g) => g.players.reduce((sum, p) => sum + p.stack, 0);
function play(g, random, choose = (legal) => null) {
  for (let step = 0; g.phase !== 'done'; step++) {
    assert.ok(step < 400, 'hand must finish');
    if (g.phase === 'between') {
      advanceStreet(g);
      continue;
    }
    const legal = legalActions(g);
    const forced = choose(legal, g);
    const decision = forced || botDecision(g, random, { trials: 24 });
    if (decision.action === 'raise') {
      assert.ok(legal.canRaise, 'a bot raises only when raising is legal');
      assert.ok(decision.amount >= legal.minRaiseTo || decision.amount === legal.allInTo);
      assert.ok(decision.amount <= legal.maxRaiseTo || decision.amount === legal.allInTo);
    }
    act(g, g.actor, decision.action, decision.amount);
  }
}

test('variant names, sanitizing and hole-card counts', () => {
  assert.deepEqual(GAME_VARIANTS, ['holdem', 'omaha', 'squid']);
  assert.equal(sanitizeVariant('nope'), 'holdem');
  assert.equal(sanitizeVariant('omaha'), 'omaha');
  assert.equal(VARIANT_NAMES.squid, '有限鱿鱼');
  assert.equal(holeCardCount({ variant: 'omaha' }), 4);
  assert.equal(holeCardCount({ variant: 'squid' }), 2);
  assert.equal(holeCardCount({}), 2);
  assert.equal(tableSizeLabel(6, 'omaha'), '6 人奥马哈');
  assert.equal(limitBetSize(0, 200), 200);
  assert.equal(limitBetSize(1, 200), 200);
  assert.equal(limitBetSize(2, 200), 400);
  assert.equal(limitBetSize(3, 200), 400);
  assert.equal(variantOf(newGame(5)), 'holdem');
  assert.equal(variantOf(newGame(5, undefined, { variant: 'omaha' })), 'omaha');
});

test('Omaha uses exactly two hole cards and three board cards', () => {
  // Four spades on board: Hold'em would make a flush with one spade in hand.
  const board = cards('As Ks Qs 2s 7d');
  const hole = cards('Js 9h 8c 3d');
  assert.equal(evaluate([...hole, ...board]).score[0], 5);
  const omaha = evaluateOmaha(hole, board);
  assert.notEqual(omaha.score[0], 5, 'one suited hole card cannot make a flush');
  assert.equal(omaha.cards.filter((c) => hole.includes(c)).length, 2);
  assert.equal(omaha.cards.filter((c) => board.includes(c)).length, 3);
  // A board straight does not play: four-card hands must use two of their own.
  const straightBoard = cards('5h 6d 7c 8s 9h');
  const pairHand = cards('Ah Ad Kc Kd');
  assert.ok(evaluate([...pairHand, ...straightBoard]).score[0] >= 4);
  assert.equal(evaluateOmaha(pairHand, straightBoard).score[0], 1);
  // Two suited hole cards with three board spades make the flush.
  assert.equal(evaluateOmaha(cards('Js Ts 8c 3d'), board).score[0], 8, 'J♠ T♠ with A♠ K♠ Q♠');
  // Brute force over every 2+3 choice agrees on random deals.
  const random = seeded(7);
  for (let deal = 0; deal < 60; deal++) {
    const deck = cards(
      '2s 3s 4s 5s 6s 7s 8s 9s Ts Js Qs Ks As 2h 3h 4h 5h 6h 7h 8h 9h Th Jh Qh Kh Ah 2c 3c 4c 5c 6c 7c 8c 9c Tc Jc Qc Kc Ac 2d 3d 4d 5d 6d 7d 8d 9d Td Jd Qd Kd Ad',
    );
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const h = deck.slice(0, 4),
      b = deck.slice(4, 9);
    let best = null;
    for (let a = 0; a < 4; a++)
      for (let c = a + 1; c < 4; c++)
        for (let x = 0; x < 5; x++)
          for (let y = x + 1; y < 5; y++)
            for (let z = y + 1; z < 5; z++) {
              const value = evaluate([h[a], h[c], b[x], b[y], b[z]]);
              if (!best || compare(value, best) > 0) best = value;
            }
    assert.equal(compare(evaluateOmaha(h, b), best), 0);
  }
  assert.equal(evaluateHand(hole, board, 'holdem').score[0], 5);
  assert.equal(evaluateHand(hole, board, 'omaha').score[0], omaha.score[0]);
});

test('Omaha deals four hole cards and caps raises at the pot', () => {
  const g = newGame(5, undefined, { variant: 'omaha' });
  startHand(g);
  for (const p of g.players) assert.equal(p.hole.length, 4);
  assert.equal(new Set(g.players.flatMap((p) => p.hole.map((c) => c.key))).size, 20);
  const legal = legalActions(g);
  assert.equal(legal.betting, 'pot-limit');
  // Blinds 100/200: calling 200 makes the pot 500, so the most is a raise to 700.
  assert.equal(legal.minRaiseTo, 400);
  assert.equal(legal.maxRaiseTo, 700);
  assert.equal(legal.allInTo, g.players[g.actor].stack + g.players[g.actor].bet);
  assert.throws(() => act(g, g.actor, 'raise', 800));
  act(g, g.actor, 'raise', 700);
  const next = legalActions(g);
  // Facing 700 with 1000 in the pot: call 700 → pot 1700, raise to 2400.
  assert.equal(potSize(g), 1000);
  assert.equal(next.maxRaiseTo, 700 + 1000 + 700);
  assert.equal(next.minRaiseTo, 1200);
  assert.equal(handFor(g, g.players[0], []).label, '高牌');
});

test('Omaha with no bet allows a bet up to the pot', () => {
  const g = newGame(5, undefined, { variant: 'omaha' });
  startHand(g);
  while (g.street === 0 && g.phase === 'playing') act(g, g.actor, 'call');
  if (g.phase === 'between') advanceStreet(g);
  const legal = legalActions(g);
  assert.equal(legal.canCheck, true);
  assert.equal(legal.minRaiseTo, 200);
  assert.equal(legal.maxRaiseTo, potSize(g));
});

test('limit squid bets fixed sizes and caps each street at four bets', () => {
  const g = newGame(5, undefined, { variant: 'squid' });
  startHand(g);
  let legal = legalActions(g);
  assert.equal(legal.betting, 'limit');
  assert.equal(legal.minRaiseTo, 400);
  assert.equal(legal.maxRaiseTo, 400);
  assert.equal(legal.streetBets, 1, 'the big blind is the first preflop bet');
  act(g, g.actor, 'raise', 400);
  legal = legalActions(g);
  assert.deepEqual([legal.minRaiseTo, legal.maxRaiseTo, legal.streetBets], [600, 600, 2]);
  act(g, g.actor, 'raise', 600);
  legal = legalActions(g);
  assert.deepEqual([legal.minRaiseTo, legal.maxRaiseTo], [800, 800]);
  assert.throws(() => act(g, g.actor, 'raise', 1000));
  act(g, g.actor, 'raise', 800);
  legal = legalActions(g);
  assert.equal(legal.canRaise, false);
  assert.equal(legal.betsCapped, true);
  assert.equal(legal.streetBets, 4);
  assert.throws(() => act(g, g.actor, 'raise', 1000));
  while (g.phase === 'playing' && g.street === 0) act(g, g.actor, 'call');
  advanceStreet(g);
  legal = legalActions(g);
  assert.equal(legal.minRaiseTo, 200, 'flop bets are one big blind');
  while (g.phase === 'playing' && g.street === 1) act(g, g.actor, 'call');
  advanceStreet(g);
  legal = legalActions(g);
  assert.equal(legal.minRaiseTo, 400, 'turn bets are two big blinds');
  assert.equal(legal.maxRaiseTo, 400);
  act(g, g.actor, 'raise', 400);
  legal = legalActions(g);
  assert.deepEqual([legal.minRaiseTo, legal.maxRaiseTo], [800, 800]);
});

test('a short stack in limit can still go all-in below the fixed size', () => {
  const g = newGame(5, undefined, { variant: 'squid' });
  startHand(g);
  const actor = g.players[g.actor];
  actor.stack = 100;
  const legal = legalActions(g);
  assert.equal(legal.allInTo, 100);
  assert.equal(legal.canRaise, false);
  act(g, g.actor, 'call');
  assert.equal(actor.allin, true);
});

function squidGame(count = 5) {
  const g = newGame(count, undefined, { variant: 'squid' });
  return g;
}

test('every pot winner takes a squid and the last seat without one pays 2 BB each', () => {
  const g = squidGame(5);
  for (const p of g.players.slice(0, 3)) p.squid = true;
  // Seat 3 wins this hand: everyone else folds to it preflop.
  const before = chips(g);
  startHand(g);
  for (let step = 0; g.phase !== 'done'; step++) {
    assert.ok(step < 20);
    act(g, g.actor, g.actor === 3 ? 'call' : 'fold');
  }
  assert.equal(chips(g), before, 'squid payments move chips but never create them');
  assert.ok(g.squidSettlement, 'the round settles once one seat lacks a squid');
  assert.equal(g.squidSettlement.payerId, 4);
  assert.equal(g.squidSettlement.each, 400);
  assert.equal(g.squidSettlement.paid, 1600);
  assert.equal(g.squidSettlement.payments.length, 4);
  assert.ok(
    g.players.every((p) => !p.squid),
    'squids reset for the next round',
  );
  assert.equal(g.squidRound, 2);
  assert.ok(g.logs.some((l) => /鱿鱼第 1 轮结束 · .* 没有鱿鱼，向 4 位玩家共支付/.test(l.text)));
  const result = g.logs.findIndex((l) => l.type === 'result' && /鱿鱼第/.test(l.text));
  const award = g.logs.findIndex((l) => /赢得 1 只鱿鱼/.test(l.text));
  // Logs are newest first: the award comes before the payment.
  assert.ok(award > result && result >= 0, 'the award is logged before the payment');
});

test('a short payer splits whole chips clockwise from the button', () => {
  const g = squidGame(5);
  for (const p of g.players.slice(0, 4)) p.squid = true;
  // Seat 4 posts nothing (dealer 0 → SB 1, BB 2); it folds with only 500 left.
  g.players[4].stack = 500;
  const before = chips(g);
  startHand(g);
  assert.equal(g.dealer, 0);
  for (let step = 0; g.phase !== 'done'; step++) {
    assert.ok(step < 20);
    act(g, g.actor, g.actor === 2 ? 'call' : 'fold');
  }
  assert.equal(chips(g), before);
  const s = g.squidSettlement;
  assert.equal(s.payerId, 4);
  assert.equal(s.paid, 500);
  assert.deepEqual(
    s.payments.map((p) => p.amount),
    [200, 100, 100, 100],
  );
  assert.ok(s.payments.every((p) => p.amount % 100 === 0));
  assert.equal(g.players[4].stack, 0);
});

test('a hand where everyone already holds a squid resets the round without payment', () => {
  const g = squidGame(5);
  for (const p of g.players) p.squid = p.id !== 2;
  startHand(g);
  for (let step = 0; g.phase !== 'done'; step++) {
    assert.ok(step < 20);
    act(g, g.actor, g.actor === 2 ? 'call' : 'fold');
  }
  assert.equal(g.squidSettlement, null);
  assert.ok(g.logs.some((l) => /所有玩家都有鱿鱼，无人支付/.test(l.text)));
  assert.ok(g.players.every((p) => !p.squid));
});

test('the last two seats without a squid splitting a pot both take one and nobody pays', () => {
  const g = squidGame(5);
  for (const p of g.players) p.squid = p.id !== 2 && p.id !== 3;
  const before = chips(g);
  startHand(g);
  // Seats 2 and 3 both play a royal flush on the board and split the pot.
  const holes = { 0: '4c 5c', 1: '6d 7d', 2: '2c 3d', 3: '2h 3s', 4: '8h 9h' };
  for (const [id, text] of Object.entries(holes)) g.players[id].hole = cards(text);
  const board = cards('As Ks Qs Js Ts'),
    used = new Set([...Object.values(holes).flatMap((t) => cards(t)), ...board].map((c) => c.key)),
    rest = deckOfCards().filter((c) => !used.has(c.key)),
    burns = rest.splice(0, 3);
  // Cards are dealt from the end: burn, flop, burn, turn, burn, river.
  g.deck = [
    ...rest,
    board[4],
    burns[2],
    board[3],
    burns[1],
    board[2],
    board[1],
    board[0],
    burns[0],
  ];
  play(g, seeded(5), (legal, game) =>
    game.actor === 2 || game.actor === 3
      ? { action: legal.toCall ? 'call' : 'check' }
      : { action: legal.toCall ? 'fold' : 'check' },
  );
  assert.equal(chips(g), before, 'a split pot with squids never creates chips');
  assert.equal(g.squidSettlement, null, 'nobody pays when the last two take squids together');
  assert.deepEqual(
    g.logs
      .filter((l) => /赢得 1 只鱿鱼/.test(l.text))
      .map((l) => l.player)
      .sort(),
    [2, 3],
  );
  assert.ok(g.logs.some((l) => /所有玩家都有鱿鱼，无人支付/.test(l.text)));
  assert.ok(
    g.players.every((p) => !p.squid),
    'the round starts over',
  );
  assert.equal(g.squidRound, 2);
});

test('squid pauses below three seats and voids the open round', () => {
  const g = squidGame(5);
  g.players[3].out = true;
  g.players[3].stack = 0;
  g.players[4].out = true;
  g.players[4].stack = 0;
  assert.equal(squidActive(g), true);
  g.players[2].out = true;
  g.players[2].stack = 0;
  g.players[0].squid = true;
  assert.equal(squidActive(g), false);
  startHand(g);
  assert.ok(g.players.every((p) => !p.squid));
  assert.ok(g.logs.some((l) => /鱿鱼暂停 · 剩余不足 3 人，本轮鱿鱼作废/.test(l.text)));
  assert.equal(squidActive(newGame(5)), null);
});

test('a retried squid hand restores squids and the round', () => {
  const g = squidGame(5);
  for (const p of g.players.slice(0, 3)) p.squid = true;
  startHand(g);
  const start = g.players.map((p) => [p.squid, p.stack]);
  for (let step = 0; g.phase !== 'done'; step++) act(g, g.actor, g.actor === 3 ? 'call' : 'fold');
  assert.equal(g.squidRound, 2);
  restartHand(g);
  assert.equal(g.squidRound, 1);
  assert.equal(g.squidSettlement, null);
  assert.deepEqual(
    g.players.map((p) => [p.squid, p.stack]),
    start,
  );
});

test('changing the variant starts a fresh game with the same stakes', () => {
  const g = newGame(5);
  startHand(g);
  while (g.phase !== 'done') {
    if (g.phase === 'between') advanceStreet(g);
    else act(g, g.actor, 'call');
  }
  assert.equal(configureStakes(g, g.stakes), false);
  assert.equal(configureStakes(g, g.stakes, 'omaha'), true);
  assert.equal(variantOf(g), 'omaha');
  assert.equal(g.hand, 0);
  startHand(g);
  assert.equal(g.players[0].hole.length, 4);
});

for (const variant of ['omaha', 'squid'])
  test(`${variant} bots play legal hands that conserve chips`, () => {
    const random = seeded(variant === 'omaha' ? 11 : 23);
    let g = newGame(6, undefined, { variant });
    for (let hand = 0; hand < 14; hand++) {
      if (g.over || g.players[0].stack === 0) g = newGame(6, undefined, { variant });
      const before = g.players.reduce((sum, p) => sum + p.stack, 0);
      startHand(g);
      play(g, random, (legal, game) =>
        game.actor === 0 ? { action: legal.canCheck ? 'call' : 'fold' } : null,
      );
      assert.equal(
        g.players.reduce((sum, p) => sum + p.stack, 0),
        before,
      );
      if (variant === 'omaha' && g.showdown)
        for (const w of g.winners) {
          const best = handFor(g, g.players[w.id]);
          assert.equal(best.cards.filter((c) => g.players[w.id].hole.includes(c)).length, 2);
        }
    }
  });
