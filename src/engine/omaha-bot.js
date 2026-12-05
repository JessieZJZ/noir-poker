// Pot-limit Omaha policy. The Hold'em range tables do not apply to four hole
// cards, so the bot reads its own Monte Carlo equity against random hands for
// each live opponent and weighs it against the pot price and its style axes.
// Accept only the actor's view; rival hole cards and the deck never enter it.
import { fractionRaiseTo, legalRaiseTo } from './bet-sizing.js';
import { difficultyPolicy } from './bot-difficulty.js';
import { bigBlindOf } from './stakes.js';

const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));

export const OMAHA_TRIALS = Object.freeze({ easy: 70, normal: 110, hard: 160 });

// Equity against `rivals` random four-card hands; ties share the pot.
export function omahaEquity(hole, board, rivals, { deck, evaluateOmaha, compare, trials, random }) {
  const known = new Set([...hole, ...board].map((c) => c.key)),
    available = deck.filter((c) => !known.has(c.key)),
    cards = [...available];
  let total = 0;
  for (let t = 0; t < trials; t++) {
    // Partial Fisher–Yates: only the cards this trial needs are drawn.
    const need = 5 - board.length + rivals * 4;
    for (let i = 0; i < need; i++) {
      const j = i + Math.floor(random() * (cards.length - i));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    let next = 0;
    const community = [...board];
    while (community.length < 5) community.push(cards[next++]);
    const mine = evaluateOmaha(hole, community).score;
    let tied = 1,
      lost = false;
    for (let r = 0; r < rivals && !lost; r++) {
      const enemy = evaluateOmaha(cards.slice(next, next + 4), community).score;
      next += 4;
      const c = compare(enemy, mine);
      if (c > 0) lost = true;
      else if (c === 0) tied++;
    }
    if (!lost) total += 1 / tied;
  }
  return total / trials;
}

// Starting-hand traits players use in PLO: pairs, suitedness and connected
// ranks. Only a display aid for the opponent explanation; equity decides.
export function omahaStartingTraits(hole) {
  const suits = [0, 0, 0, 0];
  for (const c of hole) suits[c.suit]++;
  const suitedPairs = suits.filter((n) => n >= 2).length,
    ranks = [...new Set(hole.map((c) => c.rank))].sort((a, b) => b - a),
    paired = ranks.length < hole.length,
    span = ranks[0] - ranks.at(-1),
    connected = ranks.length === 4 && span <= 4;
  return {
    doubleSuited: suitedPairs >= 2,
    suited: suitedPairs >= 1,
    paired,
    aces: hole.filter((c) => c.rank === 14).length,
    connected,
  };
}

const boardTexture = (board) => {
  const suits = [0, 1, 2, 3].map((s) => board.filter((c) => c.suit === s).length),
    ranks = [...new Set(board.map((c) => c.rank))].sort((a, b) => a - b);
  let run = 1,
    longest = ranks.length ? 1 : 0;
  for (let i = 1; i < ranks.length; i++) {
    run = ranks[i] - ranks[i - 1] <= 2 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  return {
    wet: Math.max(0, ...suits) >= 3 || longest >= 3,
    paired: ranks.length < board.length,
  };
};

// Returns { action, amount, trace } like the Hold'em policy.
export function omahaBotDecision(
  view,
  { axes, mode, mood, profile, profileName = profile, random, helpers },
) {
  const legal = view.legal,
    bigBlind = bigBlindOf(view),
    capability = difficultyPolicy(view.difficulty),
    [width, attack, bluff, callDown, trap] = axes.map((n) => n / 100),
    trials = view.equityTrials,
    rawEquity = omahaEquity(view.hole, view.board, view.rivals, { ...helpers, trials, random }),
    noise = (random() - 0.5) * capability.noise,
    equity = clamp(rawEquity + noise),
    // Relative strength: 1 is a fair share among everyone still in the pot.
    strength = equity * (view.rivals + 1),
    texture = boardTexture(view.board),
    made = view.board.length >= 3 ? helpers.evaluateOmaha(view.hole, view.board).score : null,
    contestable = view.pot + legal.callAmount,
    odds = legal.callAmount / Math.max(1, contestable),
    preflop = view.street === 0,
    raises = view.history.filter((a) => a.street === view.street && a.action === 'raise').length,
    sizing = (fraction) =>
      legalRaiseTo(
        fractionRaiseTo(
          {
            currentBet: view.currentBet,
            pot: view.pot,
            callAmount: legal.callAmount,
            chipUnit: legal.chipUnit,
          },
          fraction,
        ),
        legal,
      );
  const entry = clamp(1.12 - 0.3 * width) * (capability.entry > 1 ? 0.94 : 1),
    valueLine = 1.55 - 0.35 * attack - (preflop ? 0.05 : 0),
    requiredEquity = odds + 0.035 - 0.05 * callDown;
  let action, amount, reason;
  const roll = random();
  if (legal.canCheck) {
    if (legal.canRaise && strength >= valueLine && roll > trap * 0.35) {
      action = 'raise';
      amount = sizing(strength >= valueLine + 0.35 ? 1 : 0.66);
      reason = 'value-bet';
    } else if (
      legal.canRaise &&
      !preflop &&
      view.street < 3 &&
      roll < (0.06 + 0.16 * bluff) * capability.attack &&
      strength >= 0.55
    ) {
      action = 'raise';
      amount = sizing(0.5);
      reason = 'semi-bluff';
    } else {
      action = 'check';
      reason = strength >= valueLine ? 'trap-check' : 'free-check';
    }
  } else {
    const cheap = legal.callAmount <= 3 * bigBlind && legal.callAmount <= view.stack * 0.08;
    const continues =
      equity >= requiredEquity || (preflop && cheap && raises <= 1 && strength >= entry);
    if (
      continues &&
      legal.canRaise &&
      strength >= valueLine + (raises >= 2 ? 0.3 : 0) &&
      roll < (0.3 + 0.45 * attack) * capability.reraise
    ) {
      action = 'raise';
      amount = sizing(strength >= valueLine + 0.4 ? 1 : 0.75);
      reason = 'value-raise';
    } else if (continues) {
      action = 'call';
      reason = equity >= requiredEquity ? 'priced-call' : 'cheap-entry';
    } else if (odds <= 0.25 && roll < 0.04 + 0.1 * callDown) {
      action = 'call';
      reason = 'sticky-call';
    } else {
      action = 'fold';
      reason = 'insufficient-equity';
    }
  }
  return {
    action,
    amount: action === 'raise' ? amount : action === 'call' ? legal.callAmount : 0,
    trace: {
      variant: 'omaha',
      profile,
      profileName,
      reason,
      equity,
      rawEquity,
      strength,
      odds,
      requiredEquity,
      callTolerance: 0,
      responseRisk: 0,
      assumedOpponents: view.rivals,
      percentile: clamp(strength / 2),
      range: clamp(entry / 2),
      axes,
      mode,
      mood: { ...mood },
      made: made ? made[0] : null,
      starting: omahaStartingTraits(view.hole),
      view: { ...view, features: { ...texture, draw: false, ownMade: !!made && made[0] >= 2 } },
    },
  };
}
