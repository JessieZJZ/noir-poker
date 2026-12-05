// Vite injects this file into the table controller ONLY in test mode.
// It deliberately uses the controller's real rendering, actions and engine.
import { deckOfCards, settle } from '../engine/poker.js';
import { blindLevels } from '../engine/blind-levels.js';
import { deceptiveRecords } from '../../tests/fixtures/deceptive-decisions.js';
import { checkedSeatGame } from '../../tests/fixtures/checked-actions.js';
import { pairedFlushReviewGame } from '../../tests/fixtures/paired-flush-review.js';
import {
  weakSuitedShove,
  pocketTensRecords,
  causalReraiseGame,
  heroValueGame,
} from '../../tests/fixtures/review-spots.js';

function fixtureGame(count = 6, heroFirst = false) {
  dealGate.cancel();
  seatHandVisibility.clear();
  clearTimeout(timer);
  botWait = null;
  finishing = false;
  showdown.reset();
  handReview.reset();
  epoch++;
  game = newGame(count, { smallBlind: 25, bigBlind: 50, startingStack: 5000, chipUnit: 25 });
  if (heroFirst) game.dealer = count - 4;
  applyBotSettings(game, pendingBotSettings);
  requestedCount = count;
  $('#player-count').value = count;
  lastHand = 0;
  lastBoard = 0;
}

// Published once the app is ready (see the end of this file).
const qaFixtures = {
  checkedSeat(count = 9, missingLabel = false) {
    fixtureGame(count);
    game = checkedSeatGame(count);
    if (missingLabel) {
      game.players[1].action = '';
      game.players[1].lastAction = null;
    }
    render();
    return publicState();
  },
  seatAction(action, amount) {
    this.stop();
    act(game, game.actor, action, amount);
    render();
    return publicState();
  },
  pairedFlushReview() {
    fixtureGame(9);
    game = pairedFlushReviewGame();
    handReview.reset();
    render();
    return publicState();
  },
  // `rivalStack` gives seat 1 a stack the hero cannot cover, so one all-in
  // hand cannot clear the table and end the game.
  recordsStart({ count = 5, smallBlind = 100, refill = false, rivalStack, styles = [] } = {}) {
    gameRecords.abandon(game);
    fixtureGame(count, true);
    requestedStakes = stakesFromSmallBlind(smallBlind);
    game = newGame(count, requestedStakes);
    game.dealer = count - 4;
    if (rivalStack) game.players[1].stack = rivalStack;
    if (refill) {
      game.players[0].stack = 0;
      rebuyHero(game);
    }
    saveTablePreferences({
      playerCount: count,
      difficulty: game.difficulty,
      stakes: requestedStakes,
    });
    startHand(game);
    for (const player of game.players.slice(1))
      if (styles[player.id - 1]) player.botProfile = styles[player.id - 1];
    gameRecords.begin(game, { newSession: true });
    render();
    this.stop();
    return publicState();
  },
  // Store edited records as the app does: the index in localStorage and each
  // attached `snapshot` in the snapshot store, persisted before a reload.
  async writeRecords(saved) {
    this.stop();
    for (const attempt of saved.sessions.flatMap((session) => session.attempts)) {
      if (attempt.snapshot) {
        const text = JSON.stringify(attempt.snapshot);
        recordSnapshots.set(attempt.id, text);
        attempt.bytes = text.length;
      }
      delete attempt.snapshot;
    }
    localStorage.setItem('noir-game-records-v1', JSON.stringify(saved));
    await recordSnapshots.flush();
  },
  recordsFinish(winner = 0) {
    this.stop();
    while (game.phase !== 'done') {
      if (game.phase === 'between') advanceStreet(game);
      else act(game, game.actor, game.actor === winner ? 'call' : 'fold');
    }
    render();
    return publicState();
  },
  // A rigged last hand: seat 1 is the only other seat left, or `rivals` seats
  // remain. The stronger hand wins an all-in on a dry board.
  finale({
    heroWins = true,
    rivals = 1,
    rebuysUsed = 3,
    count = 5,
    heroStack,
    rivalStack,
    highCard = false,
  } = {}) {
    gameRecords.abandon(game);
    fixtureGame(count, true);
    requestedStakes = stakesFromSmallBlind(100);
    game = newGame(count, requestedStakes);
    applyBotSettings(game, pendingBotSettings);
    game.dealer = count - 1;
    game.rebuys = rebuysUsed;
    const unit = requestedStakes.startingStack;
    for (const p of game.players.slice(rivals + 1)) {
      p.out = true;
      p.stack = 0;
      p.place = count - (p.id - rivals - 1);
    }
    game.players[0].stack = heroStack ?? (heroWins ? unit * 2 : unit);
    game.players[1].stack = rivalStack ?? (heroWins ? unit : unit * 2);
    saveTablePreferences({
      playerCount: count,
      difficulty: game.difficulty,
      stakes: requestedStakes,
    });
    startHand(game);
    const card = (rank, suit) => ({ rank, suit, symbol: '♠♥♣♦'[suit], key: `${suit}-${rank}` });
    const strong = [card(14, 0), highCard ? card(13, 3) : card(14, 1)],
      weak = [card(7, 2), highCard ? card(14, 1) : card(2, 3)],
      board = [
        highCard ? card(2, 2) : card(13, 2),
        card(9, 3),
        card(4, 0),
        card(3, 1),
        card(12, 2),
      ],
      used = new Set([...strong, ...weak, ...board].map((c) => c.key));
    game.players[0].hole = heroWins ? strong : weak;
    game.players[1].hole = heroWins ? weak : strong;
    const others = game.players.slice(2).filter((p) => !p.out);
    const rest = deckOfCards().filter((c) => !used.has(c.key));
    for (const p of others) p.hole = [rest.pop(), rest.pop()];
    // Cards pop from the end: burn, flop, burn, turn, burn, river.
    game.deck = [
      ...rest.slice(0, 10),
      board[4],
      rest[10],
      board[3],
      rest[11],
      ...board.slice(0, 3).reverse(),
      rest[12],
    ];
    gameRecords.begin(game, { newSession: true });
    render();
    this.stop();
    return publicState();
  },
  // Deal the next hand through the real flow with a new blind level due and,
  // with `final`, only the final table left: its notices play first.
  noticeHand({ count = 7, final = false, cap = false } = {}) {
    gameRecords.abandon(game);
    fixtureGame(count, true);
    requestedStakes = stakesFromSmallBlind(100);
    game = newGame(count, requestedStakes);
    applyBotSettings(game, pendingBotSettings);
    saveTablePreferences({
      playerCount: count,
      difficulty: game.difficulty,
      stakes: requestedStakes,
    });
    game.levelHands = game.levelLength;
    if (cap) {
      const levels = blindLevels(game.stakes, count);
      Object.assign(game, levels.at(-2), {
        hand: (levels.length - 1) * game.levelLength,
        levelIndex: levels.length - 2,
      });
    }
    if (final) {
      const seats = count <= 6 ? 2 : 3;
      for (const p of game.players.slice(seats))
        Object.assign(p, { out: true, stack: 0, place: count - (p.id - seats) });
    }
    nextHand();
    return publicState();
  },
  // Hero shoves, seat 1 calls, everyone else folds (or calls with `allIn`),
  // and the board runs out.
  finaleShowdown({ allIn = false } = {}) {
    this.stop();
    while (game.phase !== 'done') {
      if (game.phase === 'between') advanceStreet(game);
      else if (game.actor === 0) act(game, 0, 'raise', legalActions(game, 0).maxRaiseTo);
      else act(game, game.actor, allIn || game.actor === 1 ? 'call' : 'fold');
    }
    render();
    return publicState();
  },
  // Every simulated emotion at once, on the first seats, for its avatar effect.
  moods(count = 5) {
    fixtureGame(count, true);
    game.emotionMode = 'subtle';
    startHand(game);
    ['frustrated', 'cautious', 'confident', 'reactive'].forEach((kind, index) =>
      Object.assign(game.players[index + 1].botMood, { kind, remaining: 3 }),
    );
    render();
    this.stop();
    return publicState();
  },
  premiumStart() {
    fixtureGame(5, true);
    startHand(game);
    const card = (rank, suit) => ({ rank, suit, symbol: '♠♥♣♦'[suit], key: `${suit}-${rank}` });
    game.players[0].hole = [card(14, 0), card(13, 0)];
    render();
    this.stop();
    return publicState();
  },
  recordsNext() {
    nextHand();
    this.stop();
    return publicState();
  },
  recordsRetry() {
    retryHand();
    this.stop();
    return publicState();
  },
  reviewHeroValue(kind = 'set-shove') {
    fixtureGame(6);
    game = heroValueGame(kind);
    handReview.reset();
    render();
    return publicState();
  },
  loadRecordedGame(snapshot, settings) {
    // DevTools comparison only: replay the same recorded deal through Web's
    // real renderer. This entire fixture is absent from production bundles.
    fixtureGame(snapshot.players.length);
    // Register a real hand so the engine's WeakMap-backed retry availability
    // survives replay. This browser reference renders only; it never retries.
    startHand(game);
    Object.assign(game, structuredClone(snapshot));
    if (settings) {
      requestedCount = settings.playerCount;
      $('#player-count').value = requestedCount;
      $('#player-count').dispatchEvent(new Event('change'));
      if ($('#sound-button').getAttribute('aria-pressed') !== String(settings.sound))
        $('#sound-button').click();
      if ($('#hint-toggle').getAttribute('aria-pressed') !== String(settings.hints))
        $('#hint-toggle').click();
    }
    render();
    return publicState();
  },
  snapshot() {
    return JSON.parse(JSON.stringify(game));
  },
  hole(id) {
    return game.players[id].hole.map((c) => rankText(c.rank) + c.symbol);
  },
  stop() {
    if (dealGate.pending) {
      dealGate.cancel();
      render();
    }
    clearTimeout(timer);
    botWait = null;
  },
  // Scripted walkthroughs tap instantly; only the reading-hold test keeps the wait.
  skipTutorialReading() {
    tutorialHold = () => 0;
  },
  thinking() {
    return botWait
      ? { actor: game.actor, delayMs: botWait.plan.delayMs, startedAt: botWait.startedAt }
      : null;
  },
  resumeBots() {
    schedule();
    return this.thinking();
  },
  timingRecords() {
    return game.botDecisions.map((r) => ({
      id: r.id,
      action: r.action,
      thinking: r.trace.thinking,
    }));
  },
  configuredTurn(stakes, count = 5) {
    fixtureGame(count, true);
    game = newGame(count, stakes);
    game.dealer = count - 4;
    startHand(game);
    render();
    return publicState();
  },
  // An Omaha or limit-squid hand that reaches the hero first.
  variantTurn(variant, count = 5) {
    fixtureGame(count, true);
    game = newGame(count, game.stakes, { variant });
    applyBotSettings(game, pendingBotSettings);
    game.dealer = count - 4;
    startHand(game);
    render();
    return publicState();
  },
  heroTurn(count = 6, unequal = false, dealer) {
    fixtureGame(count, true);
    if (Number.isInteger(dealer)) game.dealer = dealer;
    if (unequal) game.players.slice(1).forEach((p) => (p.stack = 100 + p.id * 100));
    startHand(game);
    render();
    return publicState();
  },
  raiseActions(steps = 1) {
    clearTimeout(timer);
    botWait = null;
    // A long, legal re-raising round supplies real chronological action logs
    // without synthetic DOM entries or bypassing the engine's chip rules.
    for (let step = 0; step < steps && game.phase === 'playing'; step++) {
      const legal = legalActions(game);
      act(game, game.actor, legal.canRaise ? 'raise' : 'call', legal.minRaiseTo);
    }
    render();
    return publicState();
  },
  shortAllinSettlement(count = 5) {
    fixtureGame(count, true);
    game.players[4].stack = 4850;
    startHand(game);
    act(game, 0, 'raise', 2000);
    act(game, 1, 'raise', 4800);
    while (game.actor !== 4) act(game, game.actor, 'fold');
    act(game, 4, 'raise', 4850);
    while (game.phase === 'playing') act(game, game.actor, game.actor === 1 ? 'call' : 'fold');
    while (game.phase !== 'done') {
      if (game.phase === 'between') advanceStreet(game);
      else act(game, game.actor, 'call');
    }
    render();
    return publicState();
  },
  bettingTurn(level = 2, street = 0, short = false) {
    fixtureGame(6);
    game.dealer = 5;
    if (short) game.players[0].stack = 175;
    startHand(game);
    if (street === 0) {
      if (level >= 3) act(game, 3, 'raise', 150);
      if (level >= 4) act(game, 4, 'raise', 350);
      while (game.actor !== 0) act(game, game.actor, 'fold');
    } else {
      while (game.street < street) {
        while (game.phase === 'playing') act(game, game.actor, 'call');
        advanceStreet(game);
      }
      if (level >= 2) act(game, 1, 'raise', 100);
      if (level >= 3) act(game, 2, 'raise', 300);
      while (game.actor !== 0) act(game, game.actor, level === 1 ? 'check' : 'fold');
    }
    render();
    return publicState();
  },
  potSizing({ opening = 350, wager = 800, stack = 5025 } = {}) {
    fixtureGame(6);
    game.dealer = 5;
    game.players[0].stack = stack;
    startHand(game);
    act(game, 3, 'raise', opening);
    for (const id of [4, 5, 0]) act(game, id, 'call');
    for (const id of [1, 2]) act(game, id, 'fold');
    advanceStreet(game);
    while (game.phase === 'playing') act(game, game.actor, 'check');
    advanceStreet(game);
    act(game, 3, 'raise', wager);
    act(game, 4, 'call');
    act(game, 5, 'fold');
    render();
    return publicState();
  },
  publicBoard(count = 6) {
    fixtureGame(count);
    startHand(game);
    act(game, game.actor, 'raise', 1000);
    while (game.phase === 'playing') act(game, game.actor, 'call');
    advanceStreet(game);
    render();
    return publicState();
  },
  roundActions(count = 6, runout = false, blindAllin = false) {
    fixtureGame(count, true);
    for (const p of game.players) if (p.id === 2 || (runout && p.id)) p.stack = 150;
    if (blindAllin) {
      game.players[count - 2].stack = 25;
      game.players[count - 1].stack = 50;
    }
    startHand(game);
    act(game, 0, 'raise', 150);
    while (game.phase === 'playing')
      act(game, game.actor, !runout && game.actor === 3 ? 'fold' : 'call');
    render();
    return publicState();
  },
  checkRest() {
    clearTimeout(timer);
    while (game.phase === 'playing') act(game, game.actor, 'check');
    render();
    return publicState();
  },
  botFoldTurn() {
    fixtureGame(6, true);
    startHand(game);
    act(game, 0, 'raise', 4000);
    const id = game.actor;
    game.players[id].hole = ['7s', '2h'].map((v) =>
      deckOfCards().find((c) => c.rank === Number(v[0]) && c.suit === 'shcd'.indexOf(v[1])),
    );
    const plan = planBotTurn(game, () => 0.99, { timingRandom: () => 0 });
    const startedAt = activityClock.now();
    botWait = { plan, startedAt, deadline: startedAt + plan.delayMs };
    render();
    schedule();
    return { actor: id, delayMs: plan.delayMs };
  },
  botCheckTurn() {
    fixtureGame(6, true);
    startHand(game);
    while (!legalActions(game).canCheck) act(game, game.actor, 'call');
    const id = game.actor;
    game.players[id].hole = ['7s', '2h'].map((v) =>
      deckOfCards().find((c) => c.rank === Number(v[0]) && c.suit === 'shcd'.indexOf(v[1])),
    );
    const plan = planBotTurn(game, () => 0.99, { timingRandom: () => 0 });
    const startedAt = activityClock.now();
    botWait = { plan, startedAt, deadline: startedAt + plan.delayMs };
    render();
    schedule();
    return { actor: id, delayMs: plan.delayMs };
  },
  foldFinished(street = 0) {
    fixtureGame(6, true);
    startHand(game);
    while (game.street < street) {
      while (game.phase === 'playing') act(game, game.actor, 'call');
      advanceStreet(game);
    }
    if (street > 0) act(game, game.actor, 'raise', 100);
    while (game.actor !== 0) act(game, game.actor, 'fold');
    act(game, 0, 'fold');
    while (game.phase === 'playing') act(game, game.actor, 'fold');
    render();
    return publicState();
  },
  allinRest() {
    clearTimeout(timer);
    while (game.phase === 'playing') {
      const legal = legalActions(game);
      act(game, game.actor, legal.canRaise ? 'raise' : 'call', legal.maxRaiseTo);
    }
    render();
    return publicState();
  },
  respondToHero(raiseTo = 0, nextStreet = false) {
    clearTimeout(timer);
    botWait = null;
    const callUntilHero = () => {
      while (game.phase === 'playing' && game.actor !== 0) {
        act(game, game.actor, raiseTo ? 'raise' : 'call', raiseTo);
        raiseTo = 0;
      }
    };
    callUntilHero();
    if (nextStreet && game.phase === 'between') {
      advanceStreet(game);
      callUntilHero();
    }
    render();
    return publicState();
  },
  river(count = 6) {
    fixtureGame(count);
    startHand(game);
    while (game.street < 3 || game.phase === 'playing') {
      if (game.phase === 'between') advanceStreet(game);
      else act(game, game.actor, 'call');
    }
    render();
    return publicState();
  },
  retainedRiver(count = 6) {
    fixtureGame(count, true);
    startHand(game);
    while (game.street < 3) {
      if (game.phase === 'between') advanceStreet(game);
      else act(game, game.actor, 'call');
    }
    act(game, game.actor, 'raise', 100);
    act(game, game.actor, 'call');
    act(game, game.actor, 'raise', 300);
    act(game, game.actor, 'fold');
    while (game.phase === 'playing') act(game, game.actor, 'call');
    render();
    return publicState();
  },
  finish() {
    clearTimeout(timer);
    if (game.phase === 'between') advanceStreet(game);
    render();
    return publicState();
  },
  foldWin(count = 6, winner = count - 1) {
    fixtureGame(count, true);
    startHand(game);
    while (game.phase === 'playing') act(game, game.actor, game.actor === winner ? 'call' : 'fold');
    render();
    return publicState();
  },
  foldRest() {
    clearTimeout(timer);
    while (game.phase === 'playing') act(game, game.actor, 'fold');
    render();
    return publicState();
  },
  foldPotRefund(count = 6) {
    fixtureGame(count, true);
    startHand(game);
    while (game.actor !== 2) act(game, game.actor, 'fold');
    act(game, 2, 'raise', 125);
    while (game.phase === 'playing') act(game, game.actor, 'fold');
    render();
    return publicState();
  },
  scene(hole, board, { count = 6, totals, folded = [], otherHoles = {} } = {}) {
    fixtureGame(count);
    startHand(game);
    const deck = deckOfCards();
    const parse = (s) =>
      s
        .split(' ')
        .map((v) =>
          deck.find(
            (c) => c.rank === '23456789TJQKA'.indexOf(v[0]) + 2 && c.suit === 'shcd'.indexOf(v[1]),
          ),
        );
    game.board = parse(board);
    game.players[0].hole = parse(hole);
    const used = new Set([...game.board, ...game.players[0].hole].map((c) => c.key));
    for (const [id, h] of Object.entries(otherHoles)) {
      game.players[id].hole = parse(h);
      game.players[id].hole.forEach((c) => used.add(c.key));
    }
    const rest = deck.filter((c) => !used.has(c.key));
    for (const p of game.players) {
      if (p.id && !otherHoles[p.id]) p.hole = rest.splice(0, 2);
      p.total = totals?.[p.id] ?? 100;
      p.bet = p.total;
      p.stack = 5000 - p.total;
      p.folded = folded.includes(p.id);
      p.allin = false;
      p.action = p.folded ? '弃牌' : '过牌';
      p.lastAction = { text: p.action, street: 3, bet: p.bet };
    }
    game.street = 3;
    game.phase = 'between';
    game.revealed = true;
    settle(game, true);
    lastBoard = 5;
    render();
    return publicState();
  },
  reviewClosingCall(win = true) {
    fixtureGame(6);
    game.dealer = 5;
    startHand(game);
    const parse = (s) =>
      s
        .split(' ')
        .map((v) =>
          deckOfCards().find(
            (c) => c.rank === '23456789TJQKA'.indexOf(v[0]) + 2 && c.suit === 'shcd'.indexOf(v[1]),
          ),
        );
    const board = parse('Qs Jd 9c 8h 2s');
    game.players[0].hole = parse(win ? '2h 4h' : 'As Ah');
    game.players[2].hole = parse(win ? 'Ac Kd' : '2c 2d');
    const reserved = [...board, ...game.players[0].hole, ...game.players[2].hole];
    const rest = deckOfCards().filter((c) => !reserved.some((r) => r.key === c.key));
    for (const p of game.players.filter((p) => ![0, 2].includes(p.id))) p.hole = rest.splice(0, 2);
    game.deck = rest;
    while (game.actor !== 0) act(game, game.actor, 'fold');
    act(game, 0, 'call');
    act(game, 1, 'fold');
    act(game, 2, 'check');
    while (game.street < 3) {
      if (game.phase === 'between') advanceStreet(game);
      else act(game, game.actor, 'check');
    }
    game.board = board;
    act(game, 2, 'raise', win ? game.players[2].stack : 50);
    act(game, 0, 'call');
    if (game.phase === 'between') advanceStreet(game);
    render();
    return publicState();
  },
  reviewDrawLine() {
    this.reviewClosingCall(false);
    const snapshot = structuredClone(game.decisions[2]);
    const parse = (text) =>
      text
        .split(' ')
        .map((v) =>
          deckOfCards().find(
            (c) => c.rank === '23456789TJQKA'.indexOf(v[0]) + 2 && c.suit === 'shcd'.indexOf(v[1]),
          ),
        );
    snapshot.hole = parse('Qd 8h');
    snapshot.board = parse('9h 7d 3d Ts');
    snapshot.street = 2;
    snapshot.action = 'call';
    snapshot.amount = 125;
    snapshot.position = 'BTN';
    snapshot.pot = 1000;
    snapshot.currentBet = 125;
    snapshot.bet = 0;
    snapshot.legal = {
      ...snapshot.legal,
      canCheck: false,
      callAmount: 125,
      toCall: 125,
      minRaiseTo: 250,
    };
    snapshot.players.forEach((p) => {
      p.bet = p.id === 2 ? 125 : 0;
      p.position = p.id === 0 ? 'BTN' : 'BB';
      p.total = p.id === 0 ? 400 : p.id === 2 ? 525 : p.id === 1 ? 75 : 0;
      p.stack = 5000 - p.total;
    });
    snapshot.stack = 4600;
    snapshot.total = 400;
    snapshot.history = [
      { id: 2, street: 1, action: 'check', amount: 0 },
      { id: 0, street: 1, action: 'check', amount: 0 },
      { id: 2, street: 2, action: 'raise', amount: 125 },
    ];
    delete snapshot.dealer; // Narrative fixture does not invent complete rollout state.
    game.decisions = [snapshot];
    handReview.reset();
    render();
    return publicState();
  },
  reviewSmallReraise() {
    fixtureGame(9);
    game.dealer = 6;
    game.difficulty = 'normal';
    startHand(game);
    const deck = deckOfCards();
    game.players[1].hole = deck.filter(
      (card) => (card.rank === 13 && card.suit === 0) || (card.rank === 12 && card.suit === 1),
    );
    const rest = deck.filter((card) => !game.players[1].hole.some((hole) => hole.key === card.key));
    for (const player of game.players.filter((player) => player.id !== 1))
      player.hole = rest.splice(0, 2);
    game.deck = rest;
    act(game, 1, 'raise', 125);
    while (game.actor !== 0) act(game, game.actor, 'fold');
    act(game, 0, 'raise', 200);
    while (game.phase !== 'done') {
      if (game.phase === 'between') advanceStreet(game);
      else if (game.actor === 0) act(game, 0, legalActions(game).canCheck ? 'check' : 'call');
      else playBotTurn(game, () => 0.9);
    }
    render();
    return publicState();
  },
  reviewLine() {
    fixtureGame(6);
    game.dealer = 5;
    startHand(game);
    const deck = deckOfCards();
    const parse = (s) =>
      s
        .split(' ')
        .map((v) =>
          deck.find(
            (c) => c.rank === '23456789TJQKA'.indexOf(v[0]) + 2 && c.suit === 'shcd'.indexOf(v[1]),
          ),
        );
    game.players[0].hole = parse('Ac 7h');
    const rest = deck.filter((c) => !game.players[0].hole.some((h) => h.key === c.key));
    for (const p of game.players.slice(1)) p.hole = rest.splice(0, 2);
    game.deck = rest;
    while (game.actor !== 0) act(game, game.actor, 'fold');
    act(game, 0, 'raise', 150);
    act(game, 1, 'call');
    act(game, 2, 'raise', 650);
    act(game, 0, 'call');
    act(game, 1, 'raise', 1800);
    act(game, 2, 'call');
    act(game, 0, 'call');
    while (game.phase !== 'done') {
      if (game.phase === 'between') advanceStreet(game);
      else if (game.actor === 0) act(game, 0, legalActions(game).canCheck ? 'check' : 'call');
      else playBotTurn(game, () => 0.8);
    }
    render();
    return publicState();
  },
  reviewDeception() {
    this.reviewLine();
    game.botDecisions = deceptiveRecords();
    handReview.reset();
    render();
    return game.botDecisions.map((r) => ({ fixture: r.fixture, reason: r.trace.reason }));
  },
  reviewReportedShove() {
    // Finish an actual test hand to expose the normal review entry point, then
    // replace only its review records with the reported before-action scenes.
    this.reviewLine();
    game.decisions = [weakSuitedShove()];
    game.botDecisions = pocketTensRecords();
    handReview.reset();
    render();
    return publicState();
  },
  reviewCausalReraise() {
    fixtureGame(6);
    // A settled real-engine hand; before-action records and later public
    // responses remain separate inputs to the normal review controller.
    game = causalReraiseGame();
    handReview.reset();
    render();
    return publicState();
  },
  state() {
    return {
      ...publicState(),
      totalLogs: game.logs.length,
      wealth:
        game.players.reduce((n, p) => n + p.stack, 0) + (game.phase === 'done' ? 0 : potSize(game)),
    };
  },
  finishWithProfiles() {
    clearTimeout(timer);
    while (game.phase !== 'done') {
      if (game.phase === 'between') advanceStreet(game);
      else if (game.actor === 0) act(game, 0, 'call');
      else playBotTurn(game, () => 0.8);
    }
    render();
    return game.botDecisions.map((r) => ({
      id: r.id,
      profile: r.trace.profile,
      baseAxes: r.trace.baseAxes,
      axes: r.trace.axes,
    }));
  },
};
// Tests wait for window.qa before driving the table. Publish it only once the
// app is ready and its launch screen no longer covers an inert page, so real
// clicks and touches never land during startup.
if (document.documentElement.dataset.appReady === 'true') window.qa = qaFixtures;
else document.addEventListener('noir:ready', () => (window.qa = qaFixtures), { once: true });
