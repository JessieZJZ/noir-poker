// Game variants share one engine. Each names its hole-card count, betting
// structure and whether the squid side game runs; rules stay in poker.js.
export const GAME_VARIANTS = Object.freeze(['holdem', 'omaha', 'squid']);
export const DEFAULT_VARIANT = 'holdem';
export const VARIANT_RULES = Object.freeze({
  holdem: Object.freeze({ holeCards: 2, betting: 'no-limit', squid: false }),
  omaha: Object.freeze({ holeCards: 4, betting: 'pot-limit', squid: false }),
  squid: Object.freeze({ holeCards: 2, betting: 'limit', squid: true }),
});
export const VARIANT_NAMES = Object.freeze({
  holdem: '无限注德州',
  omaha: '底池限注奥马哈',
  squid: '有限鱿鱼',
});
export const VARIANT_DESCRIPTIONS = Object.freeze({
  holdem: '每人 2 张底牌，与公共牌任选五张；下注不设上限。',
  omaha: '每人 4 张底牌，摊牌必须恰好用 2 张底牌加 3 张公共牌；最多加注到底池。',
  squid:
    '有限注德州：翻前和翻牌每次下注 1 BB，转牌和河牌 2 BB，每轮最多 4 注。赢下底池得 1 只鱿鱼，最后一位没有鱿鱼的玩家向其余每人支付 2 BB。',
});
// A table label per variant, such as "6 人无限注".
export const tableSizeLabel = (count, variant) =>
  ({
    holdem: `${count} 人无限注`,
    omaha: `${count} 人奥马哈`,
    squid: `${count} 人有限鱿鱼`,
  })[sanitizeVariant(variant)];
export const sanitizeVariant = (value) => (GAME_VARIANTS.includes(value) ? value : DEFAULT_VARIANT);
export const variantOf = (value) => sanitizeVariant(value?.variant);
export const variantRules = (value) =>
  VARIANT_RULES[typeof value === 'string' ? sanitizeVariant(value) : variantOf(value)];
export const holeCardCount = (value) => variantRules(value).holeCards;
export const bettingOf = (value) => variantRules(value).betting;
// Fixed limit: one big blind preflop and on the flop, two on the turn and river.
// The big blind counts as the first preflop bet; a street holds at most four.
export const LIMIT_BET_CAP = 4;
export const limitBetSize = (street, bigBlind) => (street >= 2 ? 2 * bigBlind : bigBlind);
// Squid: the last seat without a squid pays every holder this many big blinds.
export const SQUID_PAYMENT_BB = 2;
// With fewer seats the round is void and squids pause.
export const SQUID_MIN_SEATS = 3;
