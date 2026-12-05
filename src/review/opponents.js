import { compactChips } from '../engine/chip-format.js';
import { explainOmahaOpponent } from './variant-review.js';
import { deckOfCards, evaluate, rankText } from '../engine/poker.js';
import { actionLabel } from '../engine/action-labels.js';
import { MOOD_LABELS } from '../engine/bot-profiles.js';
import { isDonkLead } from '../engine/bot-deception.js';
import { hasBotSkill } from '../engine/bot-difficulty.js';
import { decisionContext } from './context.js';
import { drawLabel, drawCompletion, publicHistory, preflopPotential } from './narrative.js';
import { spotFacts } from './spot-facts.js';
import { rangeNoteClauses, handMatchups } from './matchups.js';
import { publicStoryNotes, priorCallingLeadNotes } from './public-story.js';
import { actorAtPosition, actorName } from '../engine/player-identity.js';
import { foldPressure, foldWinNote } from './presentation.js';
import {
  checkReasoning,
  checkRisks,
  madeRedrawReasoning,
  valueSizingNote,
  multiwayPairCheckReason,
  weakTopPairCheckReason,
} from './check-reasoning.js';
import { currentStreetCallers, defenseReason, straightSplitReason } from './defense-reason.js';
import { enrichStrategy } from './strategy-context.js';
import { REVIEW_TOPICS as TOPIC } from './prose-topics.js';
import { showdownTargets } from './value-targets.js';
import { raiseExposureNote } from './presentation.js';
import { spaceDeep, styleTagOnce, styleTagOnceInReview } from './typography.js';

const pct = (v) => (v * 100).toFixed(1) + '%';
const n = compactChips;
// Legacy or inconsistent traces cannot turn an executed fold into an account
// of checking. A matching action is required even without a versioned basis.
const reasonActions = {
  fold: [
    'outside-range',
    'insufficient-equity',
    'stack-pressure',
    'short-fold',
    'committed-fold',
    'survival-fold',
  ],
  call: [
    'implied-continue',
    'story-continue',
    'loose-exception',
    'premium-continue',
    'affordable-entry',
    'affordable-open',
    'small-reraise-continue',
    'price-continue',
    'trap',
    'strong-trap',
    'float-continue',
  ],
  check: ['trap', 'strong-trap', 'free-check', 'pot-control', 'short-check'],
  raise: [
    'value-raise',
    'semi-bluff',
    'pure-bluff',
    'thin-value',
    'small-cbet',
    'dirty-open',
    'dirty-reraise',
    'donk-lead',
    'seven-two-bluff',
    'short-push',
    'short-reshove',
    'committed-reshove',
    'probe-bet',
    'check-raise',
  ],
};
export const BOT_REASON_NAMES = {
  'implied-continue': '结合成牌后的付费机会跟注',
  'story-continue': '结合完整行动线跟注防守',
  'outside-range': '放弃这笔跟注',
  'insufficient-equity': '放弃这笔跟注',
  'stack-pressure': '保住后手，不接大额下注',
  'loose-exception': '用边缘牌宽跟',
  'premium-continue': '用强起手牌继续防守',
  'affordable-entry': '小投入跟注入池看翻牌',
  'affordable-open': '接小开池，保留翻牌机会',
  'small-reraise-continue': '接小尺度再加注',
  'price-continue': '跟注保留获池机会',
  'value-raise': '主动加注争取价值',
  'semi-bluff': '听牌半诈唬',
  'pure-bluff': '用诈唬争取对手弃牌',
  trap: '过牌埋牌，诱导下注',
  'free-check': '选择免费观察／控制底池',
  'float-continue': '有位置低成本跟注，保留后街进攻',
  'pot-control': '中等牌力手牌控制底池',
  'thin-value': '有位置河牌小尺度薄价值',
  'small-cbet': '干燥高牌翻牌小尺度持续下注',
  'strong-trap': '强牌埋牌／诱导',
  'dirty-open': '后位脏牌开池偷盲',
  'dirty-reraise': '高牌阻断的脏牌再加注',
  'donk-lead': '向前一街进攻者主动领打（donk）',
  'seven-two-bluff': '2–7 低频诈唬',
  'short-push': '短码全下抢盲',
  'short-reshove': '短码再全下',
  'short-fold': '短码等待更好的全下机会',
  'short-check': '短码在大盲免费看牌',
  'committed-reshove': '对方开池已投入大半后手，加注逼全下',
  'committed-fold': '跟注后翻牌没有下注空间，弃牌',
  'survival-fold': '接近决赛圈，谨慎弃牌',
  'probe-bet': '先行动小注试探',
  'check-raise': '过牌后再加注',
};
function pocketComparison(v, name) {
  const rank = v.hole[0].rank;
  if (rank === 14) return `${name}的 AA 是翻前最强起手牌，领先所有其他起手牌，有很强的摊牌竞争力`;
  if (rank === 13)
    return `${name}的 KK 是翻前仅次于 AA 的顶级起手牌，领先较小对子和多数高牌，有很强的摊牌竞争力`;
  if (rank === 2) return `${name}的 22 面对未成对高牌有摊牌机会，面对其他对子则处于不利位置`;
  return `${name}的口袋 ${rankText(rank)} 领先更小对子，遇到 ${rankText(rank + 1)}${rankText(rank + 1)} 及更大对子明显落后，遇到 AK 等两高张则常接近五五开`;
}

// A straight-completing card is not necessarily a winning out. Identify
// simultaneous flush completions from public cards only, rather than marking
// every draw on a wet board as dirty or weakening an ace-high flush draw.
function straightCompletionRisk(s, draw) {
  if (!draw.straight || !draw.straightRanks?.length) return '';
  const known = new Set([...s.hole, ...s.board].map((card) => `${card.rank}-${card.suit}`));
  const candidates = deckOfCards().filter(
    (card) =>
      !known.has(`${card.rank}-${card.suit}`) &&
      draw.straightRanks.includes(card.rank) &&
      s.board.filter((publicCard) => publicCard.suit === card.suit).length === 2 &&
      evaluate([...s.hole, ...s.board, card]).score[0] === 4,
  );
  if (!candidates.length) return '';
  const examples = candidates.map((card) => `${rankText(card.rank)}${card.symbol}`).join(' / ');
  return `，其中 ${examples} 也可能帮对手成更大的牌，对手持两张对应花色的底牌可组成同花并领先这手顺子`;
}

function objectiveActionReason(s, c, f, hand, drawText, foldNote) {
  const draw = c.draw;
  const ownMade = c.made.score[0] >= 1 && !['board', 'board-pair'].includes(c.handClass);
  const improvement = draw.outs
    ? [
        `${drawText}，补成也不保证获胜。`,
        draw.straightRanks?.length
          ? `${draw.straightRanks.map(rankText).join(' / ')} 落下时可以补成顺子。`
          : '',
      ].filter(Boolean)
    : [];
  if (s.action === 'check')
    return c.handClass === 'board'
      ? [
          '底牌没有提高公共牌，过牌避免为相同的公共牌力额外投入，保留平分底池的机会。',
          c.pendingOthers ? '' : '这是河牌最后行动，过牌后直接摊牌。',
        ]
      : s.street
        ? checkReasoning(s, c)
        : ['这次过牌不必追加筹码，保留看翻牌的机会。'].filter(Boolean);
  if (s.action === 'fold')
    return [
      s.legal.canCheck
        ? ''
        : c.reviewPrice
          ? ''
          : `这次弃牌不再补 ${n(s.legal.callAmount)}，保留行动前剩余的 ${n(s.stack)}。`,
      ...(c.reviewPrice && s.legal.callAmount > 0
        ? [
            `继续要补 ${n(c.reviewPrice.cost)}，可争夺跟注后的 ${n(c.reviewPrice.contestable)} 底池，需要至少${pct(c.reviewPrice.required)}的胜率。`,
          ]
        : []),
      straightSplitReason(s, c, c.matchups),
      ...(draw.outs &&
      c.reviewPrice &&
      s.legal.callAmount < s.stack &&
      draw.nextChance > c.reviewPrice.required
        ? [
            `下一张出现补牌候选约 ${pct(draw.nextChance)}，高于当前价格门槛，这次弃牌放弃了这些改善机会。`,
          ]
        : []),
      ...improvement,
      draw.outs
        ? c.reviewPrice && draw.nextChance > c.reviewPrice.required
          ? ''
          : '弃牌同时放弃了这些改善机会。'
        : ownMade && s.street
          ? '已有成牌仍有摊牌机会，弃牌避免新增投入，也放弃了赢过较弱牌或诈唬的可能。'
          : '',
    ].filter(Boolean);
  if (s.action === 'call')
    return [
      c.handClass === 'board'
        ? '底牌没有提高公共牌的牌力，跟注主要争取平分底池。'
        : draw.outs
          ? ownMade
            ? `当前已有${c.handLabel}，还带${drawLabel(draw)}，成牌和补牌都提供摊牌机会。`
            : `当前主要依靠${drawLabel(draw)}改善。`
          : !s.street && s.hole[0].rank === s.hole[1].rank
            ? pocketComparison(s, '这位玩家') + '。'
            : s.street === 3
              ? `当前${hand}保留摊牌机会，河牌已无改善机会。`
              : `当前${hand}仍有摊牌或改善机会。`,
      ...improvement,
      ...(!s.street ? preflopPotential(s, '这位玩家', true) : []),
      c.reviewPrice
        ? `继续要补 ${n(c.reviewPrice.cost)}，可争夺跟注后的 ${n(c.reviewPrice.contestable)} 底池，需要至少${pct(c.reviewPrice.required)}的胜率。`
        : `这次补 ${n(s.legal.callAmount)}，继续争夺 ${n(s.contestable)} 的底池。`,
    ].filter(Boolean);
  if (s.action === 'raise') {
    const support = !s.street
      ? s.hole[0].rank === s.hole[1].rank && s.hole[0].rank >= 13
        ? `${pocketComparison(s, '这位玩家')}。加注可以争取较弱牌跟注，也会提高其他玩家继续入池的成本。`
        : c.tier >= 2 || s.hole[0].rank === s.hole[1].rank
          ? '这手起手牌本身有摊牌竞争力，加注可以争取较弱牌跟注，也会提高其他玩家继续入池的成本。'
          : '这手起手牌被跟注后的成牌质量有限，进攻主要依赖对手弃牌。'
      : c.handClass === 'board'
        ? '底牌没有提高公共牌，下注不会增加相对牌力，若要获利，主要需要对手放弃原本可争夺的份额。'
        : ownMade
          ? `当前已有${c.handLabel}，只有较弱成牌${s.street < 3 ? '或听牌' : ''}愿意支付时，这笔进攻才能收取价值。`
          : draw.outs
            ? `这次进攻带有${drawLabel(draw)}的改善机会，被跟注后仍能补牌。`
            : '当前缺少强成牌和直接顺子或同花听牌，进攻更依赖对手弃掉较好的牌。';
    return [
      ...(s.bet > 0 ? [`这次额外投入 ${n(f.investment)}。`] : []),
      support,
      ...(!s.street ? preflopPotential(s, '这位玩家', true) : []),
      ...improvement,
      foldNote,
      f.shove ? '这次已经投入全部剩余筹码，之后不再参与下注决策。' : '',
    ].filter(Boolean);
  }
  return [];
}

// Plain-language tournament notes: no placement-value jargon, only what a
// short or covering stack risks near the final table.
function survivalNote(stage, subject) {
  return stage === 'bubble'
    ? `再淘汰一人就进入决赛圈，跟注全下输了${subject}就会出局。`
    : `决赛圈每多撑过一人名次就会提高，跟注全下输了${subject}就会出局。`;
}
function shortStackReason(t, subject, hand) {
  const plan = t.pushFold || {},
    depth = Math.max(1, Math.round(plan.depthBB ?? 0)),
    behind = plan.behind ?? 0,
    stage = t.view.tournament?.stage,
    stacks = t.view.tournament?.stacks || [],
    own = stacks.find((row) => row.id === t.view.id)?.chips ?? 0,
    leader = stacks.length > 1 && stacks.every((row) => row.id === t.view.id || row.chips < own),
    pressure = ['bubble', 'final'].includes(stage);
  const parts = [
    `有效筹码只剩约 ${depth} 个大盲，加注后很难再弃牌，所以${subject}只在全下和弃牌之间选择。`,
  ];
  if (t.reason === 'short-fold')
    parts.push(`${hand}不够这个位置的全下标准，${subject}选择弃牌，留着筹码等更好的机会。`);
  else if (t.reason === 'short-check')
    parts.push(`${subject}在大盲可以免费看牌，${hand}不够全下的标准，所以先过牌。`);
  else {
    parts.push(
      t.reason === 'short-reshove'
        ? `面对加注，${subject}用${hand}直接全下，对手要跟注就得拿出更多筹码。`
        : behind
          ? `身后还有 ${behind} 位没行动，${subject}用${hand}先全下，对手不愿冒险就会把盲注让出来。`
          : `${subject}用${hand}先全下，对手不愿冒险就会把盲注让出来。`,
    );
    if (pressure && leader)
      parts.push(`${subject}筹码最多，对手跟注输了会出局，所以可以更多地施压抢盲。`);
  }
  return parts;
}

// A postflop price fold states the policy's own estimate against the price,
// and names the bettor's public record when it is what narrowed the range.
// The estimate is the recorded one; no hidden cards or results enter.
function foldEstimateClauses(t, v, subject, hand, nameOf) {
  if (!v.street || !v.publicEquity || !Number.isFinite(t.equity)) return [];
  const cost = v.callPrice?.cost ?? v.legal.callAmount,
    potOdds = cost / Math.max(1, v.callPrice?.contestable ?? v.contestable),
    bar = t.requiredEquity - (t.callTolerance || 0);
  const parts = [
    t.equity < potOdds
      ? `${subject}按当时对下注范围的估计，${hand}的胜率约 ${pct(t.equity)}，低于这笔跟注需要的 ${pct(potOdds)}。`
      : `${subject}估计${hand}的胜率约 ${pct(t.equity)}，只比底池赔率略高，没达到${subject}继续所需的约 ${pct(bar)}，所以没有继续。`,
  ];
  const bettor = v.history.findLast((a) => a.street === v.street && a.action === 'raise');
  const read = v.opponents?.find((p) => p.id === bettor?.id)?.publicRead;
  if (read?.hands >= 8) {
    const entry = read.voluntaryHands / read.hands,
      aggression = read.postActions ? read.postRaises / read.postActions : null,
      tight = entry <= 0.3,
      passive = read.postActions >= 6 && aggression <= 0.25;
    if (tight || passive) {
      const who = nameOf(bettor.id);
      parts.push(
        aggression === null
          ? `${subject}还参考了${who}最近 ${read.hands} 手的公开打法：主动入池约 ${pct(entry)}。`
          : `${subject}还参考了${who}最近 ${read.hands} 手的公开打法：主动入池约 ${pct(entry)}，翻后行动中主动下注或加注约 ${pct(aggression)}。`,
        tight && passive
          ? `入池偏紧、翻后也很少主动下注，所以${subject}把这次下注估计得更偏强牌。`
          : tight
            ? `入池偏紧，所以${subject}把这次下注估计得更偏强牌。`
            : `翻后很少主动下注，所以${subject}把这次下注估计得更偏强牌。`,
      );
    }
  }
  return parts;
}

// A committed open: the call itself would leave almost no postflop play, so
// the plan compared the whole matched stack with the public-range estimate.
function committedOpenReason(t, subject, hand) {
  const plan = t.committedOpen || {},
    depth = Math.max(1, Math.round(plan.depthBB ?? 0)),
    spr = (plan.spr ?? 0).toFixed(1),
    amount = n(plan.amount ?? 0);
  const parts = [
    `跟注后双方还能继续投入的筹码只剩 ${n(plan.behindAfterCall ?? 0)}，筹码底池比（SPR）约 ${spr}，有效筹码约 ${depth} 个大盲。翻牌后已经没有多少下注空间，跟注基本等于全下，所以${subject}只在全下和弃牌之间选择。`,
  ];
  if (t.reason === 'committed-reshove') {
    const edge = `${subject}估计${hand}对开池者公开范围的胜率约 ${pct(plan.equity ?? 0)}，达到全下大约需要的 ${pct(plan.required ?? 0)}（含身后玩家可能入池的余量）。`;
    parts.push(
      plan.valueTier ? `${hand}属于最强的一档起手牌。` : edge,
      plan.openerAllIn
        ? `${subject}加注到 ${amount}，对方要继续就得全下。`
        : `${subject}的筹码比开池者少，直接全下 ${amount}。`,
    );
  } else
    parts.push(
      (plan.equity ?? 0) >= (plan.required ?? 1)
        ? `${hand}的估计胜率接近全下所需，但按起手牌强度的经验规则，它不在这个深度的再全下范围内，容易被开池范围里更强的同类牌压制，所以${subject}弃牌。`
        : `${subject}估计${hand}对开池者公开范围的胜率约 ${pct(plan.equity ?? 0)}，不到全下大约需要的 ${pct(plan.required ?? 0)}；剩下的后手也不够让投机牌兑现隐含赔率，所以${subject}弃牌。`,
    );
  return parts;
}

export function explainOpponent(record, identities = []) {
  if (record.trace?.variant === 'omaha') return explainOmahaOpponent(record, identities);
  const t = record.trace,
    v = {
      ...t.view,
      name: record.name,
      botProfile: t.profile,
      identities,
      opponents: t.view.opponents?.map((p) => ({
        id: p.id,
        stack: p.stack,
        bet: p.bet,
        total: p.total,
        folded: p.folded,
        allin: p.allin,
        position: p.position,
        name: p.name || identities.find((identity) => identity.id === p.id)?.name,
        publicAxes: p.publicAxes,
        publicRead: p.publicRead,
        botProfile: p.botProfile || identities.find((identity) => identity.id === p.id)?.botProfile,
      })),
    },
    actorId = v.id ?? record.id ?? 1,
    name = actorAtPosition(
      {
        ...v,
        players: [
          { id: record.id, name: record.name, botProfile: t.profile, position: v.position },
        ],
      },
      record.id,
    );
  const plainName = actorName(
    { ...v, players: [{ id: record.id, name: record.name, botProfile: t.profile }] },
    record.id,
  );
  const namedReason = Object.hasOwn(BOT_REASON_NAMES, t.reason);
  const basisMatches =
    t.basis?.version === 1 &&
    t.basis.action === record.action &&
    t.basis.reason === t.reason &&
    (record.action !== 'raise' || t.basis.amount === record.amount);
  const scriptedAction =
    t.reasonSource === 'scripted-action-only' || t.provenance?.startsWith('scripted-');
  const usePolicyReason =
    !scriptedAction &&
    namedReason &&
    reasonActions[record.action]?.includes(t.reason) &&
    (!t.basis || basisMatches);
  // Reuse the classifier with an actor-relative snapshot. Other hole cards stay unread.
  const opponents =
    v.opponents || Array.from({ length: v.rivals }, (_, i) => ({ id: i + 100, stack: v.stack }));
  const relativeIds = new Map([[actorId, 0], ...opponents.map((p, i) => [p.id, i + 1])]);
  const snapshot = {
    ...v,
    id: 0,
    reviewSubject: plainName,
    reviewAudience: 'observer',
    publicReadModel: usePolicyReason && basisMatches ? v.publicReadModel : null,
    observationSizing: usePolicyReason && basisMatches ? t.observationSizing : null,
    action: record.action,
    amount: record.amount,
    players: [
      {
        id: 0,
        name: record.name,
        botProfile: t.profile,
        position: v.position,
        stack: v.stack,
        bet: v.bet,
        total: v.total,
        folded: false,
        publicRead: v.publicRead,
      },
      ...opponents.map((p, i) => ({ ...p, id: i + 1 })),
    ],
    opponents: undefined,
    identities: identities.map((p) => ({ ...p, id: relativeIds.get(p.id) ?? p.id + 100 })),
    allIn: v.allIn
      ? {
          ...v.allIn,
          aggressorId: relativeIds.get(v.allIn.aggressorId) ?? v.allIn.aggressorId,
          committedIds: v.allIn.committedIds?.map((id) => relativeIds.get(id) ?? id + 100),
          waitingIds: v.allIn.waitingIds?.map((id) => relativeIds.get(id) ?? id + 100),
          ranges: v.allIn.ranges.map((r) => ({ ...r, id: relativeIds.get(r.id) ?? r.id + 100 })),
        }
      : undefined,
    pending: (v.actionContext?.pendingResponseIds || [])
      .map((id) => relativeIds.get(id))
      .filter((id) => id !== undefined),
    history: v.history.map((a) => ({ ...a, id: relativeIds.get(a.id) ?? a.id + 100 })),
  };
  const c = decisionContext(snapshot);
  c.inPosition = !!v.inPosition;
  // A bot view omits folded seats, whose dead money still belongs to the pot.
  // Reuse the engine's complete public partition instead of rebuilding it
  // from this deliberately smaller actor-relative opponent list.
  const publicPrice = v.callPrice;
  c.reviewPrice =
    Number.isFinite(publicPrice?.cost) && publicPrice.contestable > 0
      ? {
          cost: publicPrice.cost,
          contestable: publicPrice.contestable,
          required: publicPrice.cost / publicPrice.contestable,
        }
      : Number.isFinite(v.contestable) && v.contestable > 0
        ? {
            cost: v.legal.callAmount,
            contestable: v.contestable,
            required: v.legal.callAmount / v.contestable,
          }
        : null;
  const f = spotFacts({ ...v, action: record.action, amount: record.amount }, c, actorId),
    draw = c.draw,
    wet =
      v.features?.wet ??
      (c.texture.maxSuit >= (v.board.length === 3 ? 2 : 3) || c.texture.connected >= 3),
    hand =
      c.handClass === 'board'
        ? '公共牌的牌力'
        : c.handClass === 'board-pair'
          ? '公共牌组成的牌型与底牌踢脚'
          : c.handLabel.split(/[，：]/)[0],
    summaryMade = c.handLabel,
    summaryHand = draw.outs ? `${summaryMade}，带${drawLabel(draw)}` : summaryMade,
    cost = v.legal.callAmount,
    allinCall = record.action === 'call' && cost === v.stack,
    widePreflopCall =
      !v.street &&
      record.action === 'call' &&
      c.tier === 0 &&
      v.hole[0].rank !== v.hole[1].rank &&
      (v.hole[0].suit !== v.hole[1].suit || Math.abs(v.hole[0].rank - v.hole[1].rank) > 2),
    actual =
      record.action === 'call' &&
      !allinCall &&
      !(usePolicyReason && t.reason === 'price-continue' && draw.outs && !t.allIn) &&
      (!usePolicyReason ||
        [
          'affordable-entry',
          'affordable-open',
          'small-reraise-continue',
          'price-continue',
          'trap',
          'strong-trap',
          'float-continue',
        ].includes(t.reason))
        ? '跟注'
        : actionLabel(snapshot),
    aggression = f.lastAggression?.street === v.street ? f.lastAggression : null,
    story = [...publicStoryNotes(snapshot), ...priorCallingLeadNotes(snapshot, plainName)],
    actionEnd =
      usePolicyReason && t.reason === 'price-continue' && draw.outs && !t.allIn ? '，' : '。',
    prefix = v.street
      ? aggression && actionEnd !== '，' && !story.length
        ? `面对${aggression.name}的${aggression.label}，${name}拿 ${f.holeText}，在 ${f.boardText} 上是${summaryHand}，选择${actual}`
        : `${name}拿 ${f.holeText}，在 ${f.boardText} 上是${summaryHand}，选择${actual}`
      : `${name}拿 ${f.holeText}，选择${actual}`,
    drawText = draw.outs
      ? `共有 ${draw.outs} 张牌可能补成${drawCompletion(draw)}${record.action === 'call' ? straightCompletionRisk(snapshot, draw) : ''}`
      : '',
    ownOpen = f.ownPreviousActions.find((a) => a.street === 0 && a.action === 'raise'),
    pressure = foldPressure(v, actorId),
    foldNote = pressure.hasAllInOpponent ? foldWinNote(v, actorId) : '',
    previousAggression = v.history.findLast(
      (a) => a.street === v.street - 1 && a.action === 'raise' && a.id !== actorId,
    ),
    previousAggressorAllIn = !!opponents.find((p) => p.id === previousAggression?.id && p.allin);
  const subject =
    record.pronoun === '她' ||
    v.pronoun === '她' ||
    record.gender === 'female' ||
    v.gender === 'female'
      ? '她'
      : '他';
  const matchups = handMatchups({ ...snapshot, reviewPronoun: subject }, c);
  c.matchups = matchups;
  let logic = '',
    logicParts,
    // Replaces "X 拿 …，选择跟注。" when the action and its reason read as one clause.
    actionPrefix = null;
  const checkNotes = [];
  switch (usePolicyReason ? t.reason : undefined) {
    case 'implied-continue':
      logic = '';
      break;
    case 'outside-range':
    case 'insufficient-equity':
      if (!v.street && !c.preflopRaises) {
        logic = cost
          ? `${subject}拿${hand}继续要补 ${n(cost)} 才能跟齐大盲，这手牌未进入当时的入池范围，因此选择弃牌。`
          : `${subject}没有用${hand}继续参与这手牌，选择弃牌。`;
        break;
      }
      if (draw.outs) {
        const ownMade = c.made.score[0] >= 1 && !['board', 'board-pair'].includes(c.handClass);
        const callers = currentStreetCallers(snapshot);
        logicParts = [
          defenseReason(snapshot, c, matchups)[0],
          callers
            ? `这笔下注已有 ${callers} 位对手跟注，${subject}把这条多人付费继续的路线估得偏强，因此收紧了防守范围。`
            : `${subject}按当时对下注范围的估计收紧了继续范围，没有支付这笔跟注。`,
          ownMade
            ? '这次弃牌同时放弃了已有成牌的摊牌机会和听牌的改善机会。'
            : '这次弃牌放弃了听牌的改善机会。',
          `${drawText}，下一张出现补牌候选约 ${pct(draw.nextChance)}，这不是全部获胜概率。`,
        ];
        logic = logicParts.join('');
        break;
      }
      if (!draw.outs && (v.street === 0 ? c.tier >= 2 : c.handClass !== 'high')) {
        logicParts = defenseReason(snapshot, c, matchups);
        logicParts.splice(
          1,
          0,
          ...foldEstimateClauses(t, v, subject, hand, (id) =>
            actorName(snapshot, relativeIds.get(id)),
          ),
        );
        logic = logicParts.join('');
        break;
      }
      logic = !v.street
        ? `按当时对加注范围的估计，${subject}认为${hand}过弱，不足以支撑再补 ${n(cost)} 的跟注。`
        : `继续要补 ${n(cost)}，${subject}没有用${hand}接住这笔下注。${v.street === 3 ? '河牌已发完，当前只有高牌，主要能赢过对手未成牌的诈唬，因此放弃继续投入。' : '当前没有对子，也没有直接顺子或同花听牌托底，因此放弃继续投入。'}`;
      break;
    case 'stack-pressure': {
      const barrels = v.history.filter(
        (a) => a.id !== v.id && a.street > 0 && a.action === 'raise',
      ).length;
      // The repeated-barrel release folds one pair only when its discounted
      // estimate misses the price, so the price is part of the reason.
      logic =
        v.street > 0 &&
        barrels >= 2 &&
        v.features?.ownMade &&
        !v.features?.strongMade &&
        v.contestable > 0
          ? `翻牌后已面对 ${barrels} 次下注，${subject}把${hand}的估计胜率按连续下注打了折扣，仍不到跟注至少需要的约 ${pct(cost / v.contestable)}。补 ${n(cost)} 会用掉${subject}剩余 ${n(v.stack)} 的 ${pct(cost / Math.max(1, v.stack))}，${subject}选择保住后手。`
          : `补 ${n(cost)} 会用掉${subject}剩余 ${n(v.stack)} 的 ${pct(cost / Math.max(1, v.stack))}，${subject}选择保住后手，没有接这笔大额投入。`;
      break;
    }
    case 'short-push':
    case 'short-reshove':
    case 'short-fold':
    case 'short-check':
      logicParts = shortStackReason(t, subject, hand);
      logic = logicParts.join('');
      break;
    case 'committed-reshove':
    case 'committed-fold':
      logicParts = committedOpenReason(t, subject, hand);
      logic = logicParts.join('');
      break;
    case 'survival-fold':
      logicParts = [
        survivalNote(v.tournament?.stage, subject),
        `${subject}拿${hand}跟注要补 ${n(cost)}，这次比平时更谨慎，选择弃牌。`,
      ];
      logic = logicParts.join('');
      break;
    case 'loose-exception':
      logicParts = objectiveActionReason(snapshot, c, f, hand, drawText, foldNote);
      if (!draw.outs) logicParts.push(`${subject}这次放宽了当时的继续范围，接下这笔跟注。`);
      logic = logicParts.join('');
      break;
    case 'premium-continue':
      logic = `${ownOpen ? subject + '此前加注至 ' + n(ownOpen.amount) + '，' : ''}面对这次加注，${subject}认为${hand}仍值得继续，因此选择跟注保留摊牌机会。${v.hole[0].rank === v.hole[1].rank ? pocketComparison(v, subject) : v.hole.some((card) => card.rank === 14) && v.hole.some((card) => card.rank === 13) ? 'AK 击中 A 或 K 时有顶对顶踢脚潜力' : '这组高牌有击中顶对的机会'}。`;
      break;
    case 'affordable-entry':
    case 'affordable-open':
      if (t.suitedLimp) {
        // Reasons for this call only; the hand's later risks argue for folding.
        logicParts = [
          `${subject}补 ${n(cost)} 跟注后还留 ${n(v.stack - cost)}，先用小额投入争取看翻牌。`,
          ...preflopPotential(snapshot, subject, true),
        ].filter(Boolean);
        logic = logicParts.join('');
        break;
      }
      // A hand inside the raising range that called only because the style's
      // raise roll missed: say so first, with the recorded raise frequency.
      {
        const skippedRaise =
          !v.street &&
          !widePreflopCall &&
          Number.isFinite(t.percentile) &&
          Number.isFinite(t.raiseRange) &&
          t.percentile <= t.raiseRange &&
          t.checks?.find((check) => check.code === 'attack' && !check.selected);
        if (skippedRaise) {
          logicParts = [
            `${hand}在${subject}的加注范围内，按其风格约有 ${pct(skippedRaise.threshold)} 的时候会加注；这次没有加注，只补 ${n(cost)} 跟进，还留 ${n(v.stack - cost)}，把这手强牌藏在平跟里。`,
            ...preflopPotential(snapshot, subject, false),
          ];
          logic = logicParts.join('');
          break;
        }
      }
      // One clause: the hand, the wide call and what it costs.
      if (widePreflopCall)
        actionPrefix = `${name}拿 ${f.holeText} 选择较宽地跟注，用 ${n(cost)} 保留看翻牌的机会，这笔投入占行动前剩余筹码的 ${pct(cost / Math.max(1, v.stack))}。`;
      logic = widePreflopCall
        ? ''
        : `${subject}只补 ${n(cost)}，还留 ${n(v.stack - cost)}，${v.hole[0].rank === v.hole[1].rank ? (v.hole[0].rank >= 13 ? '这手顶级对子本身已有很强的摊牌价值，平跟保留了牌力隐蔽性，也让其他玩家低成本入池' : '这手对子可以等翻牌中暗三条') : v.hole[0].suit === v.hole[1].suit ? '两张同花底牌保留了翻后买同花的机会' : '这笔小投入保留了翻牌击中底牌的机会'}。这次跟注没有主动加注做大底池。`;
      break;
    case 'small-reraise-continue':
      logic = `这是小尺度 3-bet 防守：只需再补 ${n(cost)}，跟完还留 ${n(v.stack - cost)}，因此${subject}用${hand}继续看翻牌，${v.hole[0].rank === v.hole[1].rank ? '争取补成暗三条，也保留这手对子本身的摊牌机会' : '争取击中对子或更强的牌'}。加注更大时，这手牌需要付出更多筹码，继续的理由就会变弱。`;
      break;
    case 'story-continue':
    case 'price-continue':
      if (
        t.allIn &&
        (allinCall || v.opponents?.some((p) => p.id === t.allIn.aggressorId && p.allin))
      ) {
        const continuation = [
          draw.outs && v.features?.ownMade ? `当前牌力是${hand}，另外还有${drawLabel(draw)}。` : '',
          allinCall
            ? '跟完就已全下，之后只能等发牌或摊牌，不能再靠下注赶走对手。'
            : '全下者已不能继续下注，只有其他尚有筹码的玩家也跟注入池时，后面才可能再争取边池。',
        ]
          .filter(Boolean)
          .join('');
        logic =
          draw.outs && !v.features?.ownMade
            ? `${subject}接下这笔下注，需要再补 ${n(cost)}，可以争夺 ${n(t.allIn.contestable)} 的底池，这次底池赔率支持继续追${drawLabel(draw)}。${continuation}`
            : `${subject}接下这笔下注，需要再补 ${n(cost)}，可以争夺 ${n(t.allIn.contestable)} 的底池，这次底池赔率支持用${hand}的摊牌价值继续。${continuation}`;
      } else if (widePreflopCall) {
        // The recorded reason is the price: the bot's own range estimate
        // cleared the break-even share. Name that first, then what the call
        // commits. Risks that would argue for folding are not this call's reason.
        const left = v.stack - cost;
        logicParts = [
          `${subject}要补 ${n(cost)} 去争 ${n(v.contestable)} 的底池，至少需要约 ${pct(cost / Math.max(1, v.contestable))} 的胜率才能持平。${subject}估计${hand}对这次加注的范围仍够这个价格，所以较宽地跟注，这笔投入占行动前剩余筹码的 ${pct(cost / Math.max(1, v.stack))}。`,
          left > 0 && left < v.contestable
            ? `跟完只剩 ${n(left)}，还不到翻牌时的底池，之后再遇下注很难弃牌，相当于被底池套住。`
            : '',
        ].filter(Boolean);
        logic = logicParts.join('');
      } else if (v.street > 0 && !draw.outs) {
        const current = v.history.filter((a) => a.street === v.street);
        const raiseIndex = current.findLastIndex((a) => a.action === 'raise');
        const callers = new Set(
          current
            .slice(raiseIndex + 1)
            .filter((a) => a.action === 'call' && a.id !== actorId)
            .map((a) => a.id),
        );
        logicParts = [
          callers.size
            ? `这笔下注已有 ${callers.size} 位对手跟注，${subject}面对的是多人付费继续的范围。`
            : '',
          defenseReason(snapshot, c, matchups)[0],
          `${subject}按当前价格用 ${hand} 保留摊牌机会。`,
          !c.pendingOthers ? `${subject}在本轮最后行动，跟注不会再遭到本轮加注。` : '',
        ].filter(Boolean);
        logic = logicParts.join('');
      } else
        logic = draw.outs
          ? `${v.features?.ownMade ? '当前成牌已有摊牌机会，听牌提供额外改善' : '当前主要依靠听牌改善争取获胜'}，${drawText}。跟完手里还留 ${n(v.stack - cost)}。`
          : `${v.street === 0 && v.hole[0].rank === v.hole[1].rank ? pocketComparison(v, subject) : subject + '认为当前的' + hand + '仍有摊牌机会'}，所以选择补 ${n(cost)}，继续争夺 ${n(v.contestable)} 的底池。`;
      break;
    case 'value-raise':
      if (
        t.style?.linePlan?.executed &&
        ['limped-pair-value', 'limped-river-value'].includes(t.style.linePlan.kind)
      ) {
        logicParts = [
          t.style.linePlan.kind === 'limped-river-value'
            ? '前两街无人下注，河牌改善成对后用小注尝试向较弱对子取值。'
            : '前面已有玩家过牌，用小注向较弱对子和听牌收费，避免让对手免费见到下一张。',
        ];
        logic = logicParts.join('');
        break;
      }
      if (!v.street) {
        const paired = v.hole[0].rank === v.hole[1].rank;
        const premium = paired && v.hole[0].rank >= 13;
        const support = premium
          ? pocketComparison(v, subject)
          : paired
            ? `${subject}的${hand}能压过较小对子，也能领先尚未成对的两张高牌，所以选择加注，让这些牌为看翻牌付费`
            : c.tier >= 2
              ? `${subject}的${hand}有击中顶对的机会，手里的 ${rankText(Math.max(...v.hole.map((card) => card.rank)))} 也减少了对手部分强高牌组合，所以选择再加注施压`
              : `${subject}的${hand}成牌质量较弱，这次进攻主要靠对手弃牌拿下底池`;
        logic = premium
          ? `${support}。这次额外投入 ${n(f.investment)}，希望愿意继续的较小对子、AK 等高牌付出更多筹码，同时提高其他玩家继续入池的成本，争取减少对手人数，即使有人跟注，这手强牌仍足以支持主动争夺底池。`
          : aggression
            ? f.investment === record.amount
              ? `${subject}没有只补 ${n(cost)} 跟注，而是直接加注到 ${n(record.amount)}。${support}。${foldNote || '对手若不愿继续付费，就会放弃当前 ' + n(v.pot) + ' 的底池。'}`
              : `${subject}没有只补 ${n(cost)} 跟注，而是再拿出 ${n(f.investment)} 把下注抬到 ${n(record.amount)}。${support}。${foldNote || '对手若不愿继续付费，就会放弃当前 ' + n(v.pot) + ' 的底池。'}`
            : `${subject}用${hand}主动开池，拿出 ${n(f.investment)} 建立底池，希望较弱起手牌跟注入池，后面的玩家若不愿付这笔筹码，就会直接弃牌。`;
        if (!paired && v.hole[0].suit === v.hole[1].suit && c.tier >= 2) {
          logicParts = [
            aggression
              ? f.investment === record.amount
                ? `${subject}没有只补 ${n(cost)} 跟注，而是直接加注到 ${n(record.amount)}。`
                : `${subject}没有只补 ${n(cost)} 跟注，而是再拿出 ${n(f.investment)} 把下注抬到 ${n(record.amount)}。`
              : `${subject}用${hand}主动开池，拿出 ${n(f.investment)} 建立底池，希望较弱起手牌跟注入池，后面的玩家若不愿付这笔筹码，就会直接弃牌。`,
            ...preflopPotential(snapshot, subject, true),
            v.hole.some((card) => card.rank === 14)
              ? `手里的 A 减少了对手部分强 A 组合，加注也提高了其他玩家继续入池的成本。`
              : '',
            foldNote,
          ].filter(Boolean);
          logic = logicParts.join('');
        }
      } else if (c.made.score[0] >= 1 && !['board', 'board-pair'].includes(c.handClass)) {
        logic = `这是用${hand}取值：这次拿出 ${n(f.investment)}，希望更弱成牌${v.street < 3 && (draw.outs || wet) ? '或听牌' : ''}付费。${v.street === 3 ? '' : v.hole[0].rank === v.hole[1].rank && c.made.score[0] <= 2 ? '愿意继续的高张也需要付出筹码，不能免费观察下一张。' : wet ? '牌面有同花或顺子连接，下注也让追牌的人付出成本。' : '牌面较干燥，价值主要来自更弱成牌的跟注。'}`;
        // The board's stronger hands explain the size of a value bet; listed
        // alone they read like a reason to check or fold instead.
        const sizing = v.street > 0 ? valueSizingNote(snapshot, c, f.investment) : '';
        if (sizing) {
          logicParts = [logic, sizing];
          logic = logicParts.join('');
        }
      } else {
        logic = `${subject}只有${hand}，却按价值牌进攻了 ${n(f.investment)}，没有明确的弱成牌付费依据，这次把牌力看得过于乐观。`;
        if (v.street > 0 && checkRisks(snapshot, c).length) {
          logicParts = [logic, ...checkRisks(snapshot, c)];
          logic = logicParts.join('');
        }
      }
      break;
    case 'semi-bluff':
      logic = pressure.hasAllInOpponent
        ? `${subject}用${drawLabel(draw)}半诈唬，这次拿出 ${n(f.investment)}。${foldNote}听牌仍有 ${draw.outs} 张改善候选。`
        : `${subject}用${drawLabel(draw)}半诈唬，这次拿出 ${n(f.investment)}：对手弃牌就拿走 ${n(v.pot)}，被跟注后仍有 ${draw.outs} 张改善候选。${c.opponents > 1 ? '当前有 ' + c.opponents + ' 位对手，想让所有人都弃牌更难。' : ''}`;
      break;
    case 'pure-bluff':
      logic = pressure.hasAllInOpponent
        ? `${subject}用 ${n(f.investment)} 诈唬，尝试让仍有筹码的对手放弃较好的牌。${foldNote}${v.street === 3 ? '河牌已发完，不能再靠补牌改善。' : '被继续后，当前牌力本身不足以支撑价值下注。'}`
        : c.missedDraw
          ? `河牌 ${f.lastCardText} 没补成${subject}的顺子或同花，${subject}改用 ${n(f.investment)} 诈唬，目标是让更好的牌退出，已经没有下一张牌可买。`
          : `${subject}用 ${n(f.investment)} 诈唬争取 ${n(v.pot)}，主要收益来自对手弃牌，${hand}本身不足以支撑价值下注。`;
      break;
    case 'trap':
    case 'strong-trap':
      logic = !v.street
        ? `这是强牌埋牌：${subject}只补 ${n(cost)}，把强起手牌藏在平跟里，想留住开池者的弱牌和后面可能进池的人，还留 ${n(v.stack - cost)} 后手。`
        : record.action === 'check'
          ? checkReasoning(snapshot, c, { trap: true }).join('')
          : v.street === 3
            ? `这是${hand}平跟：只补 ${n(cost)}，没有再加注。平跟保留了对手的较弱牌和诈唬，也控制了这次投入。`
            : `这是${hand}埋牌：只跟 ${n(cost)}，没有再加注赶走对手的弱牌或诈唬，还留 ${n(v.stack - cost)}，准备继续争取后街价值。`;
      if (v.street > 0 && record.action === 'check')
        logicParts = [
          ...((v.street < 3 || c.pendingOthers > 0) && !checkRisks(snapshot, c).length
            ? [`这是${hand}埋牌。`]
            : []),
          ...checkReasoning(snapshot, c, { trap: true }),
        ];
      break;
    case 'free-check':
      if (
        v.street > 0 &&
        (v.street === 3 || c.handClass !== 'top-pair' || checkRisks(snapshot, c).length)
      ) {
        logicParts = checkReasoning(snapshot, c);
        logic = logicParts.join('');
      } else if (v.street > 0 && v.street < 3 && c.handClass === 'top-pair') {
        const kickerControl = weakTopPairCheckReason(snapshot, c);
        logic =
          kickerControl ||
          `${subject}的${hand}仍可向较弱的一对或听牌取值，过牌暂时少收这部分价值，并把较强牌保留在过牌范围中。`;
        if (!kickerControl && c.pendingOthers > 0)
          checkNotes.push('过牌也可能是在等后位先下注，给对手继续投入的机会。');
        const crowd = kickerControl ? '' : multiwayPairCheckReason(snapshot, c);
        if (crowd) checkNotes.push(crowd);
        else if (!kickerControl && c.opponents > 1)
          checkNotes.push('多人底池里，这手成牌并不是坚果。');
        if (wet) {
          const draws = [
            c.texture.connected >= 2 ? '顺子听牌' : '',
            c.texture.maxSuit >= 2 ? '同花听牌' : '',
          ].filter(Boolean);
          if (draws.length)
            checkNotes.push(
              draws.length === 2
                ? '湿润面过牌可能让顺子听牌或同花听牌免费看下一张。'
                : `湿润面过牌可能让${draws[0]}免费看下一张。`,
            );
        }
      } else
        logic = draw.outs
          ? `可以直接过牌，不必再投入筹码，先过牌保留${drawLabel(draw)}的补牌机会，${drawText}。`
          : `可以直接过牌，不必再投入筹码。${subject}用${hand}控池，保留摊牌机会。`;
      break;
    case 'float-continue':
      logic = pressure.hasAllInOpponent
        ? `这是 float：${plainName}在 ${v.position} 有位置，先补 ${n(cost)}，保留观察仍有筹码的对手是否停止下注、再决定是否施压的机会。${foldNote}`
        : `这是 float：${plainName}在 ${v.position} 有位置，先补 ${n(cost)}，等下一街观察对手是否停止下注，牌面 ${f.boardText} 较干燥，${subject}保留在对手过牌后下注拿池的机会。`;
      break;
    case 'pot-control':
      logicParts = checkReasoning(snapshot, c);
      logic = logicParts.join('');
      break;
    case 'thin-value':
      logic = `这是河牌薄价值下注：${subject}用${hand}投入 ${n(f.investment)}，想从更弱的一对收取跟注，河牌 ${f.lastCardText} 已发出，没有再买牌的价值。`;
      break;
    case 'small-cbet':
      logic = pressure.hasAllInOpponent
        ? `${subject}是翻前进攻者，在 ${f.boardText} 上继续下注 ${n(f.investment)}，尝试让仍有筹码、尚未击中的对手退出，${hand}不等于一定击中了顶对。${foldNote}`
        : `${subject}是翻前进攻者，在 ${f.boardText} 这张干燥高牌面继续下注 ${n(f.investment)}，小尺度争取让没击中翻牌的牌弃掉，${hand}不等于一定击中了顶对。`;
      break;
    case 'dirty-open':
      logic = pressure.hasAllInOpponent
        ? `这是脏牌主动进攻：${plainName}在 ${v.position} 用 ${n(f.investment)} 施压，${f.holeText}被跟注后，成牌质量较弱。${foldNote}`
        : `这是脏牌开池：前面无人开池或跟注入池，${plainName}在 ${v.position} 用 ${n(f.investment)} 争取盲注 ${n(v.pot)}，主要靠后面的对手弃牌获利。${f.holeText}被跟注后，成牌质量较弱。`;
      break;
    case 'dirty-reraise':
      logic = pressure.hasAllInOpponent
        ? `这是脏牌再加注：${plainName}在 ${v.position} 用 ${n(f.investment)} 向仍有筹码的对手施压。${foldNote}被跟注后，较弱踢脚仍会让${subject}难打。`
        : `这是脏牌再加注：面对一次小开池且没有跟注入池者，${plainName}在 ${v.position} 用 ${n(f.investment)} 施压，手里的 ${rankText(Math.max(...v.hole.map((card) => card.rank)))} 阻断部分对手强牌组合，想直接拿走 ${n(v.pot)}。被跟注后，较弱踢脚仍会让${subject}难打。`;
      break;
    case 'seven-two-bluff':
      logic = pressure.hasAllInOpponent
        ? `这是 2–7 诈唬：${plainName}在 ${v.position} 用 ${n(f.investment)} 施压，当前没有成牌或大听牌托底。${foldNote}`
        : t.deception?.stage === 'opening'
          ? `这是 2–7 诈唬偷盲：${plainName}在 ${v.position} 用 ${n(f.investment)} 争取 ${n(v.pot)}，前面无人入池，靠后面的人弃牌获利。`
          : `这是 2–7 诈唬：单挑、有位置，对手本轮已经过牌，${subject}在 ${f.boardText} 上用 ${n(f.investment)} 争取 ${n(v.pot)}，没有成牌或大听牌托底，主要赌对手愿意弃牌。`;
      break;
    case 'probe-bet':
      logic = pressure.hasAllInOpponent
        ? `${subject}用${hand}小注 ${n(f.investment)} 试探仍有筹码的对手。${foldNote}`
        : `这是试探注：${subject}先行动，下 ${n(f.investment)} 的小注，让较弱的牌和听牌付费才能继续。后位若加注，${subject}也能更早看清对方的牌力，再决定是否继续投入。`;
      break;
    case 'check-raise':
      logic = t.semiBluff
        ? `这是过牌加注半诈唬：${subject}先过牌，等对手下注后用${drawLabel(draw)}加到 ${n(record.amount)}。对手弃牌就拿走 ${n(v.pot)}，被跟注后仍有 ${draw.outs} 张改善候选。`
        : v.street < 3
          ? `这是过牌加注：${subject}先过牌，等对手下注后再加到 ${n(record.amount)}，让下注者和较弱的成牌或听牌付出更多筹码，也能看清对方的牌力。`
          : `这是过牌加注：${subject}先过牌，等对手下注后再加到 ${n(record.amount)}，向下注者和较弱的成牌收取更多筹码。`;
      if (pressure.hasAllInOpponent) logic += foldNote;
      break;
    case 'donk-lead':
      logic =
        t.deception?.kind === 'semi-bluff'
          ? pressure.hasAllInOpponent
            ? `${previousAggressorAllIn ? '前一街进攻者已全下，这次是向仍有筹码的玩家下注，' : '这是 donk 半诈唬，'}${subject}用${drawLabel(draw)}先下注 ${n(f.investment)}，${drawText}。${foldNote}`
            : `这是 donk 半诈唬：前一街进攻者还没行动，${subject}用${drawLabel(draw)}先领打 ${n(f.investment)}，${drawText}。既想直接拿池，也保留被跟注后的补牌机会。`
          : t.deception?.kind === 'value' &&
              c.made.score[0] >= 1 &&
              !['board', 'board-pair'].includes(c.handClass)
            ? pressure.hasAllInOpponent
              ? v.street === 3
                ? `${subject}用${hand}主动下注 ${n(f.investment)}，向仍有筹码的较弱成牌取值，已全下者参与的底池仍需摊牌，河牌不再有听牌付费。`
                : `${previousAggressorAllIn ? '前一街进攻者已全下，' : ''}${subject}用${hand}主动下注 ${n(f.investment)}，向仍有筹码的较弱成牌或听牌取值，已全下者参与的底池仍需摊牌。`
              : v.street === 3
                ? `这是 donk 价值下注：前一街进攻者还没行动，${subject}用${hand}先领打 ${n(f.investment)}，希望较弱成牌跟注，河牌已发完，听牌不再有补牌机会。`
                : `这是 donk 价值下注：前一街进攻者还没行动，${subject}用${hand}先领打 ${n(f.investment)}，让弱成牌和听牌付费，避免对手过牌后免费见下一张。`
            : pressure.hasAllInOpponent
              ? `${subject}用${hand}主动下注 ${n(f.investment)}，当前没有强成牌托底。${foldNote}`
              : `这是 donk：前一街进攻者还没行动，${subject}就用${hand}领打 ${n(f.investment)}，当前没有强成牌托底，主要靠对手弃牌拿池。`;
      break;
    default:
      logicParts = objectiveActionReason(snapshot, c, f, hand, drawText, foldNote);
      if (record.action === 'raise')
        logicParts.push(
          ...checkRisks(snapshot, c).slice(0, 2),
          ...madeRedrawReasoning(snapshot, c),
        );
      logic = logicParts.join('');
  }
  if (!logic) {
    logicParts = objectiveActionReason(snapshot, c, f, hand, drawText, foldNote);
    logic = logicParts.join('');
  }
  // Exhausting this actor's stack ends their decisions even when another
  // opponent can still respond or play a side pot. Do not reuse flat-call plans.
  if (allinCall || (record.action === 'call' && f.allOpponentsAllIn)) {
    const ownMade = c.made.score[0] >= 1 && !['board', 'board-pair'].includes(c.handClass);
    const potential =
      !v.street && v.hole[0].rank === v.hole[1].rank
        ? pocketComparison(v, subject)
        : c.handClass === 'board'
          ? '底牌没有提高公共牌的牌力，这次主要争取平分底池'
          : draw.outs
            ? ownMade
              ? `当前已有${c.handLabel}，仍可能赢过${showdownTargets(c)}，另外还有${drawLabel(draw)}，成牌和补牌共同提供摊牌机会`
              : `当前主要依靠${drawLabel(draw)}改善，而不是只靠${hand}取胜`
            : `${subject}用当前${hand}争取摊牌获胜`;
    // A priced call records the price and the estimate it cleared. Explain the
    // call by those, and on the river by the bluffs this line still holds.
    const priced =
      usePolicyReason &&
      ['price-continue', 'story-continue'].includes(t.reason) &&
      v.street > 0 &&
      ownMade &&
      !draw.outs &&
      Number.isFinite(t.equity) &&
      Number.isFinite(t.requiredEquity) &&
      t.equity >= t.requiredEquity;
    logicParts = priced
      ? [
          `${subject}要补 ${n(cost)} 去争 ${n((usePolicyReason && t.allIn?.contestable) || v.contestable)} 的底池，至少需要约 ${pct(t.requiredEquity)} 的胜率。`,
          `按${f.lastAggression ? actorName(v, f.lastAggression.id) : '对手'}这条行动线估计的范围，${subject}估计${hand}的胜率约 ${pct(t.equity)}，高于这个价格。`,
          // On the river the estimate is the share of that range this hand beats.
          v.street === 3
            ? t.equity >= 0.5
              ? allinCall
                ? `这个范围里${hand}能赢的牌多于会输的牌，能赢的包括这条线可能有的诈唬和较弱成牌，所以全下跟注抓诈唬。`
                : `这个范围里${hand}能赢的牌多于会输的牌，能赢的包括这条线可能有的诈唬和较弱成牌，所以跟注抓诈唬。`
              : allinCall
                ? '这条线里仍有足够的诈唬和较弱成牌，这个价格下全下跟注抓诈唬划算。'
                : '这条线里仍有足够的诈唬和较弱成牌，这个价格下跟注抓诈唬划算。'
            : '',
          allinCall
            ? v.street < 3
              ? '之后不再参与下注决策，可以看完剩余公共牌，无需再支付筹码。'
              : '之后不再参与下注决策。'
            : v.street < 3
              ? '所有对手都已全下，这次跟注后不再有后续下注，可以看完剩余公共牌，无需再支付筹码。'
              : '所有对手都已全下，这次跟注后不再有后续下注。',
        ].filter(Boolean)
      : [
          ((usePolicyReason &&
            t.reason === 'loose-exception' &&
            !draw.outs &&
            (v.street ? c.made.score[0] === 0 : c.tier < 2)) ||
            widePreflopCall) &&
          allinCall
            ? '这次是较松的全下跟注，当前牌力支撑有限。'
            : '',
          potential,
          '。',
          draw.outs ? `${drawText}，补中也不保证获胜。` : '',
          draw.straightRanks?.length
            ? `${draw.straightRanks.map(rankText).join(' / ')} 落下时可以补成顺子。`
            : '',
          `这次补 ${n(cost)}，可争夺 ${n((usePolicyReason && t.allIn?.contestable) || v.contestable)} 的底池。`,
          allinCall
            ? v.street < 3
              ? '之后不再参与下注决策，可以看完剩余公共牌，无需再支付筹码。'
              : '之后不再参与下注决策。'
            : v.street < 3
              ? '所有对手都已全下，这次跟注后不再有后续下注，可以看完剩余公共牌，无需再支付筹码。'
              : '所有对手都已全下，这次跟注后不再有后续下注。',
        ].filter(Boolean);
    logic = logicParts.join('');
    checkNotes.length = 0;
  }
  // Hands that beat this one are a reason to fold, not to call. List them for
  // folds only; a call keeps its redraw (a set to a full house), which supports it.
  if (v.street > 0 && record.action === 'call') {
    const redraw = madeRedrawReasoning(snapshot, c);
    if (redraw.length) {
      logicParts = [...(logicParts || [logic]), ...redraw];
      logic = logicParts.join('');
    }
  }
  if (
    v.street > 0 &&
    record.action === 'fold' &&
    !(
      usePolicyReason &&
      !draw.outs &&
      !(c.made.score[0] === 3 && v.street < 3) &&
      ['outside-range', 'insufficient-equity', 'stack-pressure'].includes(t.reason)
    )
  ) {
    const risks = checkRisks(snapshot, c).slice(0, 2);
    if (risks.length) {
      logicParts = [...(logicParts || [logic]), ...risks, ...madeRedrawReasoning(snapshot, c)];
      logic = logicParts.join('');
    }
  }
  // Below advanced difficulty a made hand that is not a strong value lead
  // checks to the last street's aggressor; say so instead of only listing
  // board facts, which read as if the check were a deliberate trap.
  if (
    usePolicyReason &&
    record.action === 'check' &&
    ['free-check', 'pot-control'].includes(t.reason) &&
    v.legal &&
    isDonkLead(v) &&
    !hasBotSkill(t.difficulty ?? v.difficulty, 'donk') &&
    c.made.score[0] >= 1 &&
    !['board', 'board-pair'].includes(c.handClass)
  ) {
    logicParts = [
      `前一街的进攻者还没行动，${subject}没有抢先下注，而是过牌把行动留给进攻者，等对方下注后再决定跟注或加注。`,
      ...(logicParts || [logic]),
    ];
    logic = logicParts.join('');
  }
  const exposure = raiseExposureNote(snapshot, c.extra);
  if (exposure) {
    logicParts = [...(logicParts || [logic]), exposure];
    logic = logicParts.join('');
  }
  const reasons = [];
  if (
    usePolicyReason &&
    ['call', 'raise'].includes(record.action) &&
    t.exceptions?.length &&
    t.reason !== 'loose-exception'
  )
    reasons.push(
      `${name}这次放宽了继续范围，这手${hand}被更强的牌继续时，仍会承受牌力不足的风险。`,
    );
  if (usePolicyReason && t.mode && t.mode !== 'off' && t.mood && t.mood.kind !== 'steady') {
    if (t.mood.kind === 'cautious')
      reasons.push(`${name}本手处于收紧避险的模拟情绪状态，选择时更看重控制投入。`);
    else if (record.action === 'call' || record.action === 'raise')
      reasons.push(
        `${name}本手处于${MOOD_LABELS[t.mood.kind]}的模拟情绪状态，因此更愿意继续跟注或主动进攻。`,
      );
  }
  const recorded = usePolicyReason && basisMatches,
    squeeze =
      recorded && t.basis.squeeze ? '前面已有开池和跟注，这次再加注也在挤压两者的继续范围。' : '',
    actionParts = [
      actionPrefix ?? prefix,
      actionPrefix ? '' : actionEnd,
      ...(logicParts || [logic]),
      ...checkNotes,
      squeeze,
    ].filter(Boolean),
    rangeParts = (matchups?.rangeNotes || []).map(rangeNoteClauses),
    // Preflop reads as one passage: the read on the raiser, this hand's
    // raise and calls, then the reviewed seat's own action.
    paragraphParts = [
      [matchups?.text],
      ['复盘分析总结'],
      ...(!v.street
        ? [[...story, ...rangeParts.flat(), ...actionParts]]
        : [story, ...rangeParts, actionParts]),
    ].filter((parts) => parts[0]),
    paragraphs = paragraphParts.map((parts) => parts.join(''));
  const enriched = enrichStrategy(
    {
      paragraphParts,
      paragraphs,
      explanation: paragraphs.join(''),
      coveredTopics: [
        ...(record.action === 'call' && (allinCall || f.allOpponentsAllIn)
          ? [TOPIC.CLOSURE, TOPIC.FOLD_AVAILABILITY]
          : []),
        ...(record.action === 'call' &&
        draw.outs &&
        (allinCall ||
          f.allOpponentsAllIn ||
          !usePolicyReason ||
          ['story-continue', 'price-continue'].includes(t.reason))
          ? [TOPIC.DRAW, TOPIC.DRAW_CEILING]
          : []),
      ],
    },
    snapshot,
    v.publicStrategy,
    {
      action: record.action,
      amount: record.amount,
      plan:
        usePolicyReason && (!t.basis || basisMatches) && t.style?.linePlan?.executed
          ? t.style.linePlan
          : undefined,
      subject: plainName,
      audience: 'observer',
    },
  );
  // Each seat's style tag appears with its first mention only.
  const seatNames = [
    record.name,
    ...identities.map((p) => p.name),
    ...(v.players || []).map((p) => p.name),
  ];
  const tagSeen = new Set();
  const tagged = styleTagOnceInReview(
    enriched.paragraphs,
    enriched.paragraphParts,
    seatNames,
    tagSeen,
    matchups?.text ?? null,
  );
  enriched.paragraphs = tagged.paragraphs;
  if (tagged.paragraphParts) enriched.paragraphParts = tagged.paragraphParts;
  enriched.explanation = enriched.paragraphs.join('');
  reasons.splice(0, reasons.length, ...styleTagOnce(reasons, seatNames, tagSeen));
  return spaceDeep({
    basisSource: recorded ? 'recorded' : 'inferred',
    title: !usePolicyReason
      ? actionLabel(snapshot)
      : widePreflopCall && !t.suitedLimp
        ? allinCall
          ? '较宽的全下跟注'
          : '用边缘牌宽跟'
        : record.action === 'check' &&
            ['trap', 'strong-trap'].includes(t.reason) &&
            !c.pendingOthers
          ? '强牌选择过牌'
          : record.action === 'check' &&
              t.reason === 'pot-control' &&
              c.made.score[0] >= 3 &&
              c.handClass !== 'board'
            ? '强牌选择过牌'
            : record.action === 'check' && t.reason === 'pot-control' && !c.made.score[0]
              ? '高牌选择过牌'
              : t.reason === 'donk-lead' && previousAggressorAllIn
                ? '主动下注'
                : t.reason === 'value-raise' && !v.street && c.tier < 2
                  ? c.preflopRaises
                    ? '主动加注争夺底池'
                    : '主动开池争夺底池'
                  : t.reason === 'value-raise' && v.street && c.made.score[0] < 1
                    ? '弱牌主动施压'
                    : BOT_REASON_NAMES[t.reason],
    detail: enriched.explanation,
    paragraphs: enriched.paragraphs,
    paragraphParts: enriched.paragraphParts,
    strategyTopics: enriched.strategyTopics || [],
    matchups,
    reasons,
    metrics: [],
    history: publicHistory(v),
    made: hand,
    warning: '',
  });
}
