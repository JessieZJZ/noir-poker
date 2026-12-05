// A simpler review for pot-limit Omaha and fixed-limit Hold'em (squid). The
// no-limit Hold'em review relies on two-card public ranges and no-limit sizing
// rollouts; here each decision compares equity against random hands for every
// live opponent with the call price. Only the before-action snapshot is read:
// opponent hole cards, the remaining deck and the result never enter it.
import { deckOfCards, compare, evaluateHand } from '../engine/poker.js';
import { actionLabel } from '../engine/action-labels.js';
import { compactChips } from '../engine/chip-format.js';
import { legalRaiseTo, fractionRaiseTo } from '../engine/bet-sizing.js';
import { holeCardCount, sanitizeVariant } from '../engine/variants.js';
import { seedRandom, snapshotSeed } from './equity.js';
import { cardText } from './spot-facts.js';
import { spaceDeep } from './typography.js';

const percent = (n) => Math.round(n * 100) + '%';
const fmt = compactChips;
// Omaha scores 60 five-card hands per player, so it samples fewer runouts.
const MAX_TRIALS = { omaha: 300, squid: 600 };
// Equity this far from the price is called clear; nearer it is a comparison.
const CLEAR_MARGIN = 0.08;

export const usesVariantReview = (s) => sanitizeVariant(s?.variant) !== 'holdem';

export function variantEquity(s, trials, random = seedRandom(snapshotSeed(s))) {
  const variant = sanitizeVariant(s.variant),
    size = holeCardCount(variant),
    rivals = Math.max(1, (s.players || []).filter((p) => p.id !== 0 && !p.folded && !p.out).length),
    known = new Set([...s.hole, ...s.board].map((c) => c.key)),
    cards = deckOfCards().filter((c) => !known.has(c.key)),
    need = 5 - s.board.length + rivals * size;
  let total = 0;
  for (let t = 0; t < trials; t++) {
    for (let i = 0; i < need; i++) {
      const j = i + Math.floor(random() * (cards.length - i));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    let next = 0;
    const community = [...s.board];
    while (community.length < 5) community.push(cards[next++]);
    const mine = evaluateHand(s.hole, community, variant).score;
    let tied = 1,
      lost = false;
    for (let r = 0; r < rivals && !lost; r++) {
      const enemy = evaluateHand(cards.slice(next, next + size), community, variant).score;
      next += size;
      const c = compare(enemy, mine);
      if (c > 0) lost = true;
      else if (c === 0) tied++;
    }
    if (!lost) total += 1 / tied;
  }
  return { equity: total / trials, rivals, samples: trials };
}

function rulesNote(s) {
  if (sanitizeVariant(s.variant) === 'omaha')
    return (
      '底池限注奥马哈：摊牌必须恰好用 2 张底牌和 3 张公共牌，本次最多加注到 ' +
      fmt(s.legal.maxRaiseTo)
    );
  const size = s.street >= 2 ? 2 * s.bigBlind : s.bigBlind;
  return `有限注：本轮每次下注或加注固定 ${fmt(size)}，本轮已有 ${s.streetBets ?? 0} 注，上限 4 注`;
}

function raiseOption(s) {
  if (!s.legal.canRaise) return null;
  const target =
    sanitizeVariant(s.variant) === 'omaha'
      ? fractionRaiseTo(
          {
            currentBet: s.currentBet,
            pot: s.pot,
            callAmount: s.legal.callAmount,
            chipUnit: s.chipUnit,
          },
          0.75,
        )
      : s.legal.minRaiseTo;
  return { action: 'raise', amount: legalRaiseTo(target, s.legal) };
}

export function analyzeVariantDecision(s, { trials = 600 } = {}) {
  const variant = sanitizeVariant(s.variant),
    count = Math.max(40, Math.min(trials, MAX_TRIALS[variant] || 600)),
    { equity, rivals, samples } = variantEquity(s, count),
    call = s.legal.callAmount,
    contestable = s.pot + call,
    required = call / Math.max(1, contestable),
    share = equity * (rivals + 1),
    strong = share >= 1.7,
    passive = { action: s.legal.canCheck ? 'check' : 'call', amount: s.legal.canCheck ? 0 : call },
    raise = raiseOption(s),
    made = s.board.length >= 3 ? evaluateHand(s.hole, s.board, variant).label : null;
  let kind = 'keep',
    code = '',
    text = '',
    recommended = { action: s.action, amount: s.amount };
  if (s.action === 'fold' && s.legal.canCheck) {
    kind = 'improve';
    code = 'free-fold';
    text = '可以免费过牌，弃牌放弃了继续看牌的机会。';
    recommended = { action: 'check', amount: 0 };
  } else if (s.action === 'fold') {
    if (equity >= required + CLEAR_MARGIN) {
      kind = 'compare';
      code = 'variant-fold-priced';
      text = `面对 ${fmt(call)} 的跟注，对随机手牌的胜率约 ${percent(equity)}，高出所需的 ${percent(required)} 较多。下注者的范围通常强于随机手牌，但差距这么大时跟注值得比较。`;
      recommended = passive;
    } else {
      code = 'variant-fold';
      text = `面对 ${fmt(call)} 的跟注，对随机手牌的胜率约 ${percent(equity)}，没有明显高于所需的 ${percent(required)}。下注者的范围通常强于随机手牌，弃牌有依据。`;
    }
  } else if (s.action === 'call') {
    if (strong && raise) {
      kind = 'value';
      code = 'variant-call-strong';
      text = `跟注时胜率约 ${percent(equity)}，约为公平份额的 ${share.toFixed(1)} 倍，加注可以向较弱的牌收取更多筹码。`;
      recommended = raise;
    } else if (equity < required - CLEAR_MARGIN) {
      kind = 'improve';
      code = 'variant-call-loose';
      text = `跟注需要约 ${percent(required)} 的胜率，对随机手牌只有约 ${percent(equity)}。下注者的范围通常更强，这个跟注长期难以收回成本，弃牌更好。`;
      recommended = { action: 'fold', amount: 0 };
    } else if (equity < required) {
      kind = 'compare';
      code = 'variant-call-thin';
      text = `跟注需要约 ${percent(required)} 的胜率，对随机手牌约 ${percent(equity)}，略低于价格。下注者的范围更强时差距更大，弃牌值得比较。`;
      recommended = { action: 'fold', amount: 0 };
    } else {
      code = 'variant-call';
      text = `跟注需要约 ${percent(required)} 的胜率，对随机手牌约 ${percent(equity)}，跟注有依据。下注者的范围越强，这个余量越小。`;
    }
  } else if (s.action === 'check') {
    if (strong && raise) {
      kind = 'value';
      code = 'variant-check-strong';
      text = `胜率约 ${percent(equity)}，约为公平份额的 ${share.toFixed(1)} 倍。过牌可能少赢价值，主动下注值得比较。`;
      recommended = raise;
    } else {
      code = 'variant-check';
      text = `胜率约 ${percent(equity)}，过牌不增加投入，保留继续看牌的机会。`;
    }
  } else if (share < 0.7 && s.street > 0) {
    kind = 'compare';
    code = 'variant-raise-light';
    text = s.legal.canCheck
      ? `下注时胜率约 ${percent(equity)}，低于公平份额。这次下注主要依靠对手弃牌，只有对手经常弃牌时才划算。`
      : `加注时胜率约 ${percent(equity)}，低于公平份额。这次加注主要依靠对手弃牌，只有对手经常弃牌时才划算。`;
    recommended = passive;
  } else {
    code = 'variant-raise';
    text =
      share >= 1.2
        ? s.legal.canCheck
          ? `下注时胜率约 ${percent(equity)}，高于公平份额，主动下注有价值依据。`
          : `加注时胜率约 ${percent(equity)}，高于公平份额，主动加注有价值依据。`
        : s.legal.canCheck
          ? `下注时胜率约 ${percent(equity)}，接近公平份额，下注同时有保护牌力和施压的作用。`
          : `加注时胜率约 ${percent(equity)}，接近公平份额，加注同时有保护牌力和施压的作用。`;
  }
  const unchanged =
    recommended.action === s.action && (s.action !== 'raise' || recommended.amount === s.amount);
  const label =
    kind === 'keep' || unchanged ? '' : actionLabel(s, recommended.action, recommended.amount);
  // Shares the Hold'em review's evidence line (and its translations); the
  // simplified review makes no claim about acting last, so the tail is empty.
  const positionTail = '';
  const evidence = [
    `位置 ${s.position}，${rivals} 位未弃牌对手${positionTail}`,
    made ? `底牌 ${cardText(s.hole)}，当时牌型：${made}` : `底牌 ${cardText(s.hole)}`,
    ...(s.board.length ? [`公共牌 ${cardText(s.board)}`] : []),
    rulesNote(s),
    call
      ? `跟注 ${fmt(call)} 后可争夺 ${fmt(contestable)}，至少需要约 ${percent(required)} 的胜率`
      : '没有需要补齐的下注',
    `对 ${rivals} 位对手的随机手牌抽样 ${samples} 次，胜率约 ${percent(equity)}`,
  ];
  const followUp =
    variant === 'squid'
      ? '简化复盘：对手按随机手牌估计，没有模拟后续下注；鱿鱼支付不计入。'
      : '简化复盘：对手按随机手牌估计，没有模拟后续下注。';
  const coaching = {
    kind,
    recommendedAction: { ...recommended },
    assessmentLabel: label,
    label,
    recommendationConditional: kind === 'compare',
    explanation: text,
    paragraphs: [text],
    paragraphParts: [[text]],
    coveredTopics: [],
    suggestedAction: actionLabel(s, recommended.action, recommended.amount),
    suggestion: label,
    followUp,
    evKind: kind === 'improve' ? 'negative' : 'uncertain',
    evText: '',
    unchanged,
    supported: kind === 'keep',
    confirmed: kind === 'improve',
    modelImprovement: false,
    improvement: 0,
    score: (kind === 'improve' ? 1e5 : kind === 'value' ? 1e4 : 0) + s.pot,
    actualEV: [],
    proof: '对随机手牌的胜率与跟注价格比较，范围改变时结论也可能改变。',
  };
  return spaceDeep({
    index: s.index,
    status: kind === 'improve' ? 'attention' : kind === 'keep' ? 'sound' : 'consider',
    code,
    title: text,
    reason: text,
    lesson: '',
    plan: '',
    confidence: '依赖随机范围假设',
    evidence,
    alternative: recommended,
    alternativeLabel: actionLabel(s, recommended.action, recommended.amount),
    routes: null,
    recommendation: coaching.suggestedAction,
    simulation: null,
    metrics: {
      required,
      equityLow: equity,
      equityHigh: equity,
      randomEquity: equity,
      weightedEquity: equity,
      uncertainty: 0.98 / Math.sqrt(samples),
      callCost: call,
      contestable,
      closing: false,
      sidePots: false,
      trials: samples,
      method: 'sampling',
    },
    draw: null,
    context: { matchups: null, variant },
    coaching,
  });
}

// The Omaha bot explanation reads only its recorded public view and estimate.
export function explainOmahaOpponent(record, identities = []) {
  const t = record.trace,
    v = t.view,
    name = record.name,
    made = v.board.length >= 3 ? evaluateHand(v.hole, v.board, 'omaha').label : null,
    act = actionLabel({ ...v, action: record.action, amount: record.amount });
  const lead = made
    ? `${name}拿 ${cardText(v.hole)}，在 ${cardText(v.board)} 上是${made}，选择${act}。`
    : `${name}拿 ${cardText(v.hole)}，选择${act}。`;
  const price =
    v.legal.callAmount > 0
      ? `${name}估计对随机手牌的胜率约 ${percent(t.equity)}，跟注需要约 ${percent(t.odds)}。`
      : `${name}估计对随机手牌的胜率约 ${percent(t.equity)}。`;
  const why = {
    'value-bet': '牌力明显高于公平份额，主动下注争取价值。',
    'value-raise': '牌力明显高于公平份额，加注争取价值。',
    'semi-bluff': '牌力一般但仍有改进机会，下注给对手施加压力。',
    'trap-check': '牌力较强，但选择过牌诱导对手下注。',
    'free-check': '没有足够的牌力主动下注，免费过牌。',
    'priced-call': '胜率高于跟注价格，选择跟注。',
    'cheap-entry': '翻前跟注成本较低，入池看翻牌。',
    'sticky-call': '价格不高，偶尔跟注防止被轻易诈唬。',
    'insufficient-equity': '胜率低于跟注价格，选择弃牌。',
  }[t.reason];
  const paragraphs = [lead, price + (why || '')];
  return spaceDeep({
    basisSource: 'recorded',
    title: act,
    detail: paragraphs.join(''),
    paragraphs,
    paragraphParts: paragraphs.map((p) => [p]),
    strategyTopics: [],
    matchups: null,
    reasons: [],
    metrics: [],
    history: [],
    made: made || '',
    warning: '',
    identityCount: identities.length,
  });
}
