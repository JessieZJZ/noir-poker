import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWechatController } from '../../src/platform/wechat-controller.js';
import { compactChips } from '../../src/engine/chip-format.js';
import { act, advanceStreet, legalActions, potSize } from '../../src/engine/poker.js';
import { createReviewInput, analyzeDecision } from '../../src/review/analysis.js';
import { INTERACTIVE_REVIEW_OPTIONS } from '../../src/review/budget.js';
import { BOT_THINK_LIMITS } from '../../src/engine/bot-timing.js';
import { BOT_PROFILES } from '../../src/engine/bot-profiles.js';
import { checkedSeatGame } from '../fixtures/checked-actions.js';
import { tableHint } from '../../src/review/table-hint.js';
import { observerRecord } from '../fixtures/opponent-observer.js';

const copy = (value) => JSON.parse(JSON.stringify(value));
function scheduler() {
  let sequence = 0;
  let now = 0;
  const pending = new Map();
  return {
    pending,
    now: () => now,
    schedule(fn, delay) {
      const id = ++sequence;
      pending.set(id, { fn, delay, due: now + delay });
      return id;
    },
    unschedule(id) {
      pending.delete(id);
    },
    runNext() {
      const selected = [...pending].sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
      if (!selected) return false;
      const [id, job] = selected;
      pending.delete(id);
      now = job.due;
      job.fn();
      return true;
    },
    callbacks: () => [...pending.values()].map((job) => job.fn),
  };
}
function setup(t, initial = {}, options = {}) {
  const timers = scheduler();
  const preferences =
    options.preferences ??
    new Map([
      [
        'noir-wechat-settings-v1',
        JSON.stringify({
          playerCount: 6,
          hints: false,
          stakes: { smallBlind: 25, bigBlind: 50, startingStack: 5000, chipUnit: 25 },
          ...initial,
        }),
      ],
    ]);
  const snapshots = [];
  const sounds = [];
  const controller = createWechatController({
    ...options,
    publish: (data) => snapshots.push(copy(data)),
    storage: {
      getItem: (key) => preferences.get(key) ?? null,
      setItem: (key, value) => preferences.set(key, value),
    },
    sound: (name) => sounds.push(name),
    schedule: timers.schedule,
    unschedule: timers.unschedule,
  });
  t.after(() => controller.destroy());
  controller.start();
  controller.join();
  while (snapshots.at(-1).dealing) timers.runNext();
  return { controller, timers, preferences, sounds, snapshots, latest: () => snapshots.at(-1) };
}
function reachHero(controller) {
  const game = controller.getGame();
  let limit = 0;
  while (game.phase === 'playing' && game.actor !== 0) {
    assert.ok(++limit < 20);
    act(game, game.actor, 'call');
  }
  assert.equal(game.actor, 0);
  controller.show();
  return game;
}

test('WeChat observer review preserves threats and the actual fold without future coaching', (t) => {
  const { controller } = setup(t);
  const game = controller.getGame();
  finish(game, 'fold');
  game.decisions = [];
  game.botDecisions = [observerRecord()];
  let report;
  controller.review((value) => {
    report = value;
  });
  assert.equal(report.loading, false);
  const review = controller.reviewOpponent(0);
  assert.equal(review.title, '弃牌');
  assert.match(review.reason, /Alex 在 SB 位.*选择弃牌/);
  assert.match(review.reason, /三张同花色.*6-9 \/ 9-J/);
  assert.doesNotMatch(review.reason, /过牌先|再遇下注|要结合金额|需要按新的价格/);
  assert.deepEqual(controller.reviewOpponent(0), review);
});

test('WeChat executes policy pacing once and hiding rejects stale bot callbacks', (t) => {
  const { controller, timers, latest } = setup(t);
  // Planning time is part of the same window; keep wall time on the fake
  // scheduler so host load cannot consume the simulated waiting interval.
  t.mock.method(Date, 'now', timers.now);
  const game = reachHero(controller);
  controller.action('call');
  const existingTimers = new Set(timers.pending.keys());
  assert.ok(timers.runNext(), 'Paint task selects one bot plan');
  // A premium-hand animation can already have a timer in the same delay band.
  // Count only the new wait installed by the bot plan's paint callback.
  const waits = [...timers.pending].filter(
    ([id, { delay }]) =>
      !existingTimers.has(id) &&
      delay >= BOT_THINK_LIMITS.minimum &&
      delay <= BOT_THINK_LIMITS.maximum,
  );
  assert.equal(waits.length, 1);
  const stale = timers.callbacks();
  controller.hide();
  const paused = copy(game);
  for (const callback of stale) callback();
  assert.deepEqual(game, paused);
  controller.show();
  while (game.botDecisions.length === 0) assert.ok(timers.runNext());
  assert.equal(game.botDecisions.length, 1);
  assert.equal(game.botDecisions[0].trace.thinking.model, 'policy-pacing-v3');
  assert.equal(game.botDecisions[0].trace.thinking.expedited, false);
  assert.ok(
    !JSON.stringify(latest()).includes('policy-pacing-v3'),
    'Live UI keeps private timing factors hidden',
  );
});

test('WeChat visual attention survives mute, cancels on sizing/hide/retry/destroy and publishes timer phases', (t) => {
  const { controller, timers, latest } = setup(t, { sound: false });
  const phases = [];
  // The view phase covers rendering; a separate publisher updates only the
  // decorative layer when timers fire, without rebuilding the table.
  const clock = scheduler();
  const views = [];
  const adapter = createWechatController({
    publish: (view) => views.push({ dealing: view.dealing }),
    publishAttention: (phase) => phases.push(phase),
    schedule: clock.schedule,
    unschedule: clock.unschedule,
    storage: { getItem: () => JSON.stringify({ hints: false, sound: false }) },
  });
  t.after(() => adapter.destroy());
  adapter.start();
  adapter.join();
  // Other timers, such as a premium start's glow, can precede the deal's end.
  while (views.at(-1)?.dealing) assert.ok(clock.runNext());
  reachHero(controller);
  assert.equal(latest().turnPhase, 'enter');
  controller.setRaise(controller.getGame().bigBlind * 4);
  assert.equal(latest().turnPhase, 'waiting');
  assert.ok(![...timers.pending.values()].some((job) => job.delay === 8000));
  controller.hide();
  assert.equal(latest().turnPhase, '');
  controller.show();
  assert.equal(latest().turnPhase, 'waiting');
  controller.retry();
  assert.ok(![...timers.pending.values()].some((job) => job.delay === 8000));

  reachHero(adapter);
  assert.equal(phases.at(-1), 'enter');
  adapter.show();
  assert.equal(phases.filter((phase) => phase === 'enter').length, 1);
  while (phases.at(-1) !== 'reminder') assert.ok(clock.runNext());
  assert.equal(phases.at(-1), 'reminder');
  const stale = clock.callbacks();
  adapter.destroy();
  stale.forEach((fn) => fn());
  assert.equal(phases.at(-1), '');
  assert.equal(clock.pending.size, 0);
});

function fakeReviewWorker() {
  return {
    stopped: 0,
    onMessage(callback) {
      this.receive = callback;
    },
    onProcessKilled(callback) {
      this.killed = callback;
    },
    postMessage(payload) {
      this.payload = payload;
    },
    terminate() {
      this.stopped++;
    },
  };
}
for (const transition of ['cancelReview', 'nextHand', 'retry', 'reset', 'hide', 'destroy']) {
  test(`WeChat ${transition} terminates active review workers and rejects late results`, (t) => {
    const worker = fakeReviewWorker();
    const { controller } = setup(t, {}, { createReviewWorker: () => worker });
    reachHero(controller);
    controller.action('fold');
    finish(controller.getGame(), 'fold');
    const updates = [];
    controller.review((value) => updates.push(value));
    assert.deepEqual(Object.keys(worker.payload), ['decisions']);
    assert.ok(worker.payload.decisions.length);
    for (const decision of worker.payload.decisions) {
      assert.equal('deck' in decision || 'outcome' in decision, false);
      assert.ok(decision.players.every((player) => !('hole' in player)));
    }
    controller[transition]();
    worker.receive({ type: 'step', index: 0, result: {} });
    worker.receive({ type: 'complete' });
    worker.killed();
    assert.equal(worker.stopped, 1);
    assert.equal(updates.length, 1);
  });
}
test('WeChat review reports each finished decision like Web: 正在分析决策 done / total…', (t) => {
  const worker = fakeReviewWorker();
  const { controller } = setup(t, {}, { createReviewWorker: () => worker });
  reachHero(controller);
  controller.action('fold');
  finish(controller.getGame(), 'fold');
  const updates = [];
  controller.review((value) => updates.push(value));
  const total = worker.payload.decisions.length;
  assert.ok(total >= 1);
  assert.equal(updates[0].progressText, `正在分析决策 0 / ${total}…`);
  for (let index = 0; index < total; index++) {
    worker.receive({
      type: 'step',
      index,
      result: analyzeDecision(worker.payload.decisions[index], INTERACTIVE_REVIEW_OPTIONS),
    });
    assert.equal(updates.at(-1).loading, true);
    assert.equal(
      updates.at(-1).steps.length,
      index + 1,
      'Finished decisions are readable before the full report completes',
    );
    assert.equal(updates.at(-1).steps.at(-1).index, index);
    assert.equal(updates.at(-1).progressText, `正在分析决策 ${index + 1} / ${total}…`);
  }
  worker.receive({ type: 'complete' });
  assert.equal(updates.at(-1).loading, false);
});
test('WeChat worker and an uncached killed-worker fallback produce identical interactive analysis', (t) => {
  const worker = fakeReviewWorker();
  const { controller, timers } = setup(t, {}, { createReviewWorker: () => worker });
  reachHero(controller);
  controller.action('fold');
  finish(controller.getGame(), 'fold');
  const updates = [];
  controller.review((value) => updates.push(value));
  const decision = worker.payload.decisions[0];
  const result = analyzeDecision(decision, INTERACTIVE_REVIEW_OPTIONS);
  worker.receive({ type: 'step', index: 0, result });
  worker.receive({ type: 'complete' });
  assert.equal(updates.at(-1).loading, false);
  const expected = copy(updates.at(-1));
  const killed = fakeReviewWorker();
  const fallback = setup(t, {}, { createReviewWorker: () => killed });
  Object.assign(fallback.controller.getGame(), copy(controller.getGame()));
  fallback.controller.review((value) => updates.push(value));
  killed.killed();
  for (let i = 0; updates.at(-1).loading; i++) {
    assert.ok(i < 10);
    assert.ok(fallback.timers.runNext());
  }
  assert.deepEqual(updates.at(-1), expected);
});
test('WeChat cache resumes a cancelled prefix, persists across history controllers and rejects changed prices', (t) => {
  const workers = [];
  const { controller, preferences } = setup(
    t,
    {},
    {
      createReviewWorker: () => {
        const worker = fakeReviewWorker();
        workers.push(worker);
        return worker;
      },
    },
  );
  reachHero(controller);
  controller.action('fold');
  finish(controller.getGame(), 'fold');
  const game = controller.getGame();
  game.decisions.push({
    ...copy(game.decisions[0]),
    index: 1,
    stack: game.decisions[0].stack + game.bigBlind,
  });
  let updates = [];
  controller.review((view) => updates.push(view));
  const first = analyzeDecision(workers[0].payload.decisions[0], INTERACTIVE_REVIEW_OPTIONS);
  workers[0].receive({ type: 'step', index: 0, result: first });
  controller.cancelReview();
  workers[0].receive({ type: 'complete' });
  controller.review((view) => updates.push(view));
  assert.equal(updates.at(-1).done, 1);
  assert.equal(workers[1].payload.decisions.length, 1);
  const second = analyzeDecision(workers[1].payload.decisions[0], INTERACTIVE_REVIEW_OPTIONS);
  workers[1].receive({ type: 'step', index: 0, result: second });
  workers[1].receive({ type: 'complete' });
  const expected = copy(updates.at(-1));
  assert.equal(expected.loading, false);
  controller.cancelReview();
  controller.review((view) => updates.push(view));
  assert.equal(workers.length, 2);
  assert.deepEqual(updates.at(-1), expected);
  const history = createWechatController({
    publish() {},
    storage: {
      getItem: (key) => preferences.get(key),
      setItem: (key, value) => preferences.set(key, value),
    },
    readOnlyAttempt: { snapshot: copy(game) },
    createReviewWorker: () => {
      throw Error('Cached history must not start a worker');
    },
  });
  t.after(() => history.destroy());
  const historical = [];
  history.review((view) => historical.push(view));
  assert.deepEqual(historical, [expected]);
  game.decisions[0].legal.toCall += game.bigBlind;
  controller.review(() => {});
  assert.equal(workers.length, 3);
});
function finish(game, action = 'call') {
  let limit = 0;
  while (game.phase !== 'done') {
    assert.ok(++limit < 150);
    if (game.phase === 'between') advanceStreet(game);
    else act(game, game.actor, action);
  }
}
function originalState(game) {
  const result = copy(game);
  delete result.logs;
  delete result.replayAttempt;
  return result;
}
// A refill is half the largest stack still in the game, in whole chips.
function halfLeader(game) {
  const leader = Math.max(...game.players.filter((p) => p.id && !p.out).map((p) => p.stack));
  return Math.floor(leader / 2 / game.chipUnit) * game.chipUnit;
}
function verifyChips(game, total) {
  const amounts = [
    game.currentBet,
    game.minRaise,
    ...game.players.flatMap((player) => [player.stack, player.bet, player.total]),
    ...game.history.map((entry) => entry.amount),
    ...game.payouts,
    ...game.refunds.map((refund) => refund.amount),
    ...game.pots.flatMap((pot) => [pot.amount, ...pot.awards.map((award) => award.amount)]),
  ];
  for (const amount of amounts)
    assert.ok(Number.isSafeInteger(amount) && amount >= 0 && amount % 25 === 0, String(amount));
  const money = game.players.reduce((sum, player) => sum + player.stack, 0);
  assert.equal(money + (game.phase === 'done' ? 0 : potSize(game)), total);
}

for (const playerCount of [5, 9]) {
  test(`WeChat ${playerCount}-seat raises, presets, calls and settlement preserve whole chips`, (t) => {
    const { controller, latest } = setup(t, { playerCount });
    const game = reachHero(controller);
    assert.equal(latest().seats.length, playerCount - 1);
    assert.equal(latest().heroPosition, 'BTN');
    for (const preset of ['min', 'half', 'pot', 'all']) {
      controller.preset(preset);
      assert.equal(latest().raiseTo % 25, 0);
      const legal = legalActions(game, 0);
      assert.ok(latest().raiseTo >= legal.minRaiseTo && latest().raiseTo <= legal.maxRaiseTo);
    }
    controller.setRaise(656);
    assert.equal(latest().raiseTo, 650);
    assert.equal(controller.action('raise'), true);
    verifyChips(game, playerCount * 5000);
    finish(game);
    verifyChips(game, playerCount * 5000);
    assert.equal(game.stats.hands, 1);
  });

  test(`WeChat ${playerCount}-seat all-in automatically deals all streets and settles`, (t) => {
    const { controller, timers } = setup(t, { playerCount });
    const game = reachHero(controller);
    controller.preset('all');
    controller.action('raise');
    while (game.phase === 'playing') act(game, game.actor, 'call');
    assert.equal(game.phase, 'between');
    // Calls above were applied directly through the real engine to guarantee a
    // multiway runout; discard the controller's older pending bot plan first.
    controller.hide();
    controller.show();
    for (let steps = 0; game.phase !== 'done'; steps++) {
      assert.ok(steps < 15, 'runout must finish instead of leaving the app between streets');
      assert.ok(timers.runNext(), 'every between-street transition needs a scheduled engine step');
      verifyChips(game, playerCount * 5000);
    }
    assert.equal(game.board.length, 5);
    assert.equal(game.stats.hands, 1);
  });
}

test('WeChat difficulty applies immediately; profiles, emotions and seats auto-save for the next hand', (t) => {
  const { controller, timers, preferences } = setup(t, { playerCount: 9 });
  const game = controller.getGame();
  const stale = timers.callbacks();
  controller.setPreference('difficulty', 'hard');
  assert.equal(game.difficulty, 'hard');
  for (const callback of stale) callback();
  assert.equal(game.history.length, 0);
  controller.setSeatProfile(1, 'rook');
  controller.setPreference('emotionMode', 'lively');
  controller.setPreference('playerCount', 5);
  assert.equal(game.players[1].botProfile, 'balanced');
  assert.equal(game.emotionMode, 'subtle');
  assert.equal(game.players.length, 9);
  const saved = JSON.parse(preferences.get('noir-wechat-settings-v1'));
  assert.equal(saved.assignments[1], 'rook');
  assert.equal(saved.emotionMode, 'lively');
  assert.equal(saved.playerCount, 5);
  finish(game, 'fold');
  controller.nextHand();
  const next = controller.getGame();
  assert.equal(next.players.length, 5);
  assert.equal(next.players[1].botProfile, 'rook');
  assert.equal(next.emotionMode, 'lively');
  assert.equal(next.difficulty, 'hard');
});

test('WeChat retains a completed check during subsequent thinking and clears it on the next street', (t) => {
  const { controller, latest } = setup(t, { playerCount: 9 });
  controller.hide();
  const game = controller.getGame();
  Object.assign(game, checkedSeatGame());
  game.players[1].action = '';
  game.players[1].lastAction = null;
  controller.show();
  const mia = () => latest().seats.find((seat) => seat.id === 1);
  assert.equal(mia().actionLabel, '过牌');
  assert.equal(latest().seats.find((seat) => seat.id === 2).actionLabel, '思考中');
  act(game, 2, 'raise', game.bigBlind);
  while (game.actor !== 1) {
    controller.show();
    assert.equal(mia().actionLabel, '过牌');
    act(game, game.actor, 'call');
  }
  controller.show();
  assert.equal(mia().actionLabel, '思考中');
  act(game, 1, 'call');
  controller.show();
  assert.equal(mia().actionLabel, '跟注');
  advanceStreet(game);
  controller.show();
  assert.equal(mia().actionLabel, '等待行动');
});

test('WeChat new streets clear previous calls and raises while retaining global folds', (t) => {
  const { controller, latest } = setup(t);
  const game = controller.getGame();
  act(game, game.actor, 'fold');
  const folded = 3;
  reachHero(controller);
  controller.action('call');
  while (game.phase === 'playing') act(game, game.actor, 'call');
  assert.equal(game.phase, 'between');
  assert.match(game.players[0].lastAction.text, /跟注/);
  advanceStreet(game);
  controller.show();
  assert.equal(latest().heroAction, '');
  assert.equal(latest().seats.find((seat) => seat.id === folded).action, '弃牌');
  for (const seat of latest().seats.filter((entry) => !entry.folded))
    assert.doesNotMatch(seat.action, /跟注|加注|小盲|大盲/);
});

test('WeChat a free call is a check and plays the distinct table-knock effect', (t) => {
  const { controller, sounds } = setup(t);
  const game = reachHero(controller);
  controller.action('call');
  while (game.phase === 'playing') act(game, game.actor, 'call');
  advanceStreet(game);
  while (game.actor !== 0) act(game, game.actor, 'check');
  controller.show();
  assert.equal(legalActions(game, 0).canCheck, true);
  controller.action('call');
  assert.equal(game.decisions.at(-1).action, 'check');
  assert.equal(sounds.at(-1), 'check');
});

test('WeChat finish-hand fast-forward handles all-in streets and keeps one settlement', (t) => {
  const { controller, timers, latest } = setup(t);
  const game = reachHero(controller);
  controller.preset('all');
  controller.action('raise');
  while (game.phase === 'playing') act(game, game.actor, 'call');
  controller.finishHand();
  for (let step = 0; game.phase !== 'done'; step++) {
    assert.ok(step < 15);
    assert.ok(timers.runNext());
  }
  assert.equal(game.board.length, 5);
  assert.equal(game.stats.hands, 1);
  assert.equal(latest().done, true);
  verifyChips(game, 30000);
  const settled = copy(game);
  controller.finishHand();
  assert.deepEqual(game, settled);
});

test('WeChat freezes slider bounds while bots think and one fast finish publishes the complete board', (t) => {
  const { controller, timers, latest, snapshots } = setup(t);
  const game = reachHero(controller);
  controller.preset('half');
  const before = latest();
  controller.action('raise');
  const waiting = latest();
  assert.equal(waiting.canAct, false);
  for (const key of ['minRaise', 'maxRaise', 'raiseTo', 'callLabel', 'callText'])
    assert.equal(waiting[key], before[key]);
  while (game.phase !== 'done' && !(game.phase === 'playing' && game.actor === 0)) {
    if (game.phase === 'between') advanceStreet(game);
    else act(game, game.actor, 'call');
  }
  controller.show();
  controller.action('fold');
  const index = snapshots.length;
  assert.equal(controller.finishHand(), true);
  while (!latest().done) {
    assert.ok([...timers.pending.values()].some((job) => job.delay === 0));
    assert.ok(timers.runNext());
  }
  assert.ok(snapshots.length > index, 'Fast finish publishes street boundaries like Web');
  const frames = snapshots.slice(index);
  assert.ok(frames.every((frame) => frame.done || frame.phase === 'between'));
  assert.ok(frames.every((frame) => frame.raiseTo === before.raiseTo));
  assert.equal((game.practiceBoard || game.board).length, 5);
  assert.equal(game.stats.hands, 1);
  verifyChips(game, 30000);
});

test('WeChat retry restores original private deal and retracts awards/statistics exactly once', (t) => {
  const { controller } = setup(t);
  const game = controller.getGame();
  const baseline = originalState(game);
  reachHero(controller);
  controller.preset('all');
  controller.action('raise');
  finish(game, 'fold');
  assert.equal(game.stats.hands, 1);
  assert.ok(game.players[0].stack > baseline.players[0].stack);
  controller.setSeatProfile(1, 'rook');
  controller.setPreference('emotionMode', 'lively');
  assert.equal(controller.retry(), true);
  const { playerObservationRevision: previousRevision, ...beforeRetry } = baseline;
  const { playerObservationRevision: currentRevision, ...afterRetry } = originalState(game);
  assert.deepEqual(afterRetry, beforeRetry);
  assert.ok(currentRevision > previousRevision, 'Rollback advances the persisted write revision');
  assert.equal(game.replayAttempt, 1);
  assert.equal(game.stats.hands, 0);
  verifyChips(game, 30000);
  const restored = copy(game);
  assert.equal(controller.retry(), false);
  assert.deepEqual(game, restored);
  assert.equal(game.players[1].botProfile, 'balanced');
  assert.equal(game.emotionMode, 'subtle');
  assert.equal(controller.getSettings().assignments[1], 'rook');
});

test('WeChat hide and destroy reject already queued bot callbacks; show resumes cleanly', (t) => {
  const { controller, timers } = setup(t);
  assert.equal(timers.runNext(), true); // Plan computation, before the delayed action.
  const delayed = timers.callbacks();
  const before = copy(controller.getGame());
  controller.hide();
  assert.equal(timers.pending.size, 0);
  for (const callback of delayed) callback();
  assert.deepEqual(controller.getGame(), before);
  controller.show();
  assert.equal(timers.runNext(), true);
  assert.equal(timers.runNext(), true);
  assert.equal(controller.getGame().history.length, 1);
  const stillQueued = timers.callbacks();
  const stopped = copy(controller.getGame());
  controller.destroy();
  for (const callback of stillQueued) callback();
  controller.show();
  assert.equal(controller.action('fold'), false);
  assert.equal(timers.pending.size, 0);
  assert.deepEqual(controller.getGame(), stopped);
});

for (const transition of ['nextHand', 'retry', 'reset', 'hide', 'destroy']) {
  test(`WeChat ${transition} cancels queued review and bot work`, (t) => {
    const { controller, timers } = setup(t);
    const staleBot = timers.callbacks();
    reachHero(controller);
    controller.action('fold');
    finish(controller.getGame(), 'fold');
    const reports = [];
    controller.review((report) => reports.push(report));
    assert.equal(reports.length, 1);
    assert.equal(reports[0].loading, true);
    const staleReview = timers.callbacks();
    controller[transition]();
    const after = copy(controller.getGame());
    for (const callback of [...staleBot, ...staleReview]) callback();
    assert.equal(reports.length, 1, 'a cancelled analysis must never publish a final report');
    assert.deepEqual(controller.getGame(), after);
  });
}

test('WeChat review grades only the public before-action snapshot and keeps it detached', (t) => {
  const { controller, timers } = setup(t);
  const game = reachHero(controller);
  const before = { board: copy(game.board), hole: copy(game.players[0].hole), pot: potSize(game) };
  controller.action('fold');
  const decision = copy(game.decisions[0]);
  assert.deepEqual(decision.board, before.board);
  assert.deepEqual(decision.hole, before.hole);
  assert.equal(decision.pot, before.pot);
  assert.equal(
    decision.history.some((entry) => entry.id === 0),
    false,
  );
  assert.equal('deck' in decision, false);
  assert.equal('winners' in decision, false);
  assert.equal(
    decision.players.some((player) => 'hole' in player || 'cards' in player),
    false,
  );
  finish(game, 'fold');
  const reviewInput = createReviewInput(game);
  game.deck.length = 0;
  game.players[1].hole[0].rank = 99;
  assert.deepEqual(reviewInput.decisions[0], decision);
  assert.deepEqual(game.decisions[0], decision);
  const reports = [];
  controller.review((report) => reports.push(report));
  for (let step = 0; reports.at(-1).loading; step++) {
    assert.ok(step < 10);
    assert.ok(timers.runNext());
  }
  const report = reports.at(-1);
  assert.equal(report.steps.length, 1);
  assert.deepEqual(report.steps[0].board, []);
  assert.deepEqual(
    report.steps[0].cards.map((card) => card.key),
    before.hole.map((card) => card.key),
  );
  assert.equal('title' in report, false);
  assert.equal('summary' in report, false);
  assert.match(report.steps[0].suggestion, /^建议(?:弃牌|过牌|跟注|全下|短全下|加注|下注)/);
  // A badge names only a different action; an affirmed or repeated one is silent.
  assert.equal(
    report.steps[0].label,
    report.steps[0].keep || report.steps[0].suggestion === '建议' + report.steps[0].actual
      ? ''
      : report.steps[0].suggestion,
  );
});

test('fresh WeChat settings use five players and publish disabled controls before the hero turn', (t) => {
  const snapshots = [];
  const controller = createWechatController({
    publish: (data) => snapshots.push(copy(data)),
    storage: { getItem: () => null, setItem() {} },
    schedule: () => 1,
    unschedule() {},
  });
  t.after(() => controller.destroy());
  controller.start();
  assert.equal(controller.getGame().players.length, 5);
  assert.equal(snapshots.at(-1).settings.playerCount, 5);
  assert.equal(snapshots.at(-1).canAct, false);
});

test('Chinese table hints match Web prices and stale timers cannot clear a new decision hint', (t) => {
  const { controller, timers, latest } = setup(t, { hints: true });
  const game = reachHero(controller);
  game.players[0].hole = [
    { rank: 14, suit: 0, symbol: '♠', key: '0-14' },
    { rank: 14, suit: 1, symbol: '♥', key: '1-14' },
  ];
  controller.setPreference('hints', false);
  controller.setPreference('hints', true);
  assert.equal(latest().hintText, tableHint(game));
  const old = Array.from(timers.pending.values()).find((job) => job.delay === 24000).fn;
  controller.hide();
  assert.equal(latest().hintText, '');
  controller.retry();
  reachHero(controller);
  controller.setPreference('hints', false);
  controller.setPreference('hints', true);
  const current = latest().hintText;
  assert.ok(current);
  old();
  assert.equal(latest().hintText, current);
  finish(controller.getGame(), 'fold');
  controller.show();
  assert.equal(latest().hintText, tableHint(controller.getGame()));
});

test('WeChat mix gives seated opponents distinct styles and cancelling resets all to balanced', (t) => {
  const { controller, latest, preferences } = setup(t);
  controller.setSeatProfile(1, 'rook');
  controller.toggleMixedProfiles();
  const mixed = latest().settings;
  assert.equal(mixed.mixed, true);
  const seated = Array.from({ length: mixed.playerCount - 1 }, (_, i) => mixed.assignments[i + 1]);
  assert.equal(new Set(seated).size, seated.length);
  assert.ok(seated.every((id) => id !== 'balanced'));
  controller.setSeatProfile(2, 'owen');
  controller.toggleMixedProfiles();
  for (let id = 1; id <= 8; id++) assert.equal(latest().settings.assignments[id], 'balanced');
  assert.equal(JSON.parse(preferences.get('noir-wechat-settings-v1')).mixed, false);
});

test('WeChat retry, fast finish and sound re-enable use the Web cue sequence', (t) => {
  const { controller, timers, sounds } = setup(t);
  controller.setPreference('sound', false);
  controller.setPreference('sound', true);
  assert.equal(sounds.at(-1), 'deal');
  const game = reachHero(controller);
  controller.action('fold');
  const start = sounds.length;
  controller.finishHand();
  while (game.phase !== 'done') assert.ok(timers.runNext());
  assert.deepEqual(sounds.slice(start), ['win']);
  controller.retry();
  assert.equal(sounds.at(-1), 'deal');
});

test('WeChat queues requested blinds until next hand, retaining the original deal and scale on retry', (t) => {
  const { controller, timers, preferences, latest } = setup(t, {
    stakes: { smallBlind: 100, bigBlind: 200, startingStack: 20000, chipUnit: 100 },
  });
  const game = reachHero(controller);
  controller.hide();
  const before = copy(game);
  const originalCards = game.players.map((player) => player.hole.map((card) => card.key));
  const requested = { smallBlind: 500, bigBlind: 1000, startingStack: 100000, chipUnit: 500 };
  assert.equal(controller.requestSmallBlind('500'), true);
  assert.deepEqual(game, before, 'A valid edit cannot change the current hand');
  assert.deepEqual(JSON.parse(preferences.get('noir-wechat-settings-v1')).stakes, requested);
  assert.equal(latest().pendingStakes, true);
  assert.equal(latest().blindText, '100 / 200');
  assert.equal(latest().configuredSmallBlindText, '500');
  assert.equal(latest().configuredBigBlindText, '1K');
  assert.equal(latest().stakesNotice, '下一手起始盲注500/1K·筹码恢复为100K，统计重新开始');

  const persisted = preferences.get('noir-wechat-settings-v1');
  for (const invalid of ['', '0', '-25', '25.5', '100.0', '2.5K', '50025', '1e3', 'abc']) {
    assert.equal(controller.requestSmallBlind(invalid), false, invalid);
    assert.equal(latest().stakesError, '小盲只能输入25的正整数倍，且不超过50K。');
    assert.equal(preferences.get('noir-wechat-settings-v1'), persisted);
    assert.deepEqual(game, before);
  }
  assert.equal(controller.requestSmallBlind('500'), false, 'Repeated valid input is a no-op');
  assert.equal(latest().stakesError, '');
  assert.equal(preferences.get('noir-wechat-settings-v1'), persisted);
  controller.nextHand();
  assert.deepEqual(game, before, 'Next hand cannot run before settlement');

  finish(game);
  assert.equal(game.stats.hands, 1);
  controller.show();
  assert.equal(controller.retry(), true);
  const stale = timers.callbacks();
  assert.ok(stale.length > 0);
  controller.hide();
  assert.equal(game.smallBlind, 100);
  assert.equal(game.bigBlind, 200);
  assert.equal(game.chipUnit, 100);
  assert.equal(game.stats.hands, 0);
  assert.deepEqual(
    game.players.map((player) => player.hole.map((card) => card.key)),
    originalCards,
  );
  assert.deepEqual(controller.getSettings().stakes, requested);
  assert.equal(latest().pendingStakes, true);
  finish(game);
  controller.nextHand();
  const changed = controller.getGame();
  assert.notEqual(changed, game);
  assert.equal(changed.hand, 1);
  assert.deepEqual(changed.stakes, requested);
  assert.deepEqual(changed.stats, { hands: 0, wins: 0, buyin: 100000 });
  assert.ok(changed.players.every((player) => player.stack + player.total === 100000));
  assert.equal(
    changed.players.reduce((sum, player) => sum + player.stack, 0) + potSize(changed),
    600000,
  );
  assert.ok(
    changed.players.every((player) =>
      [player.stack, player.bet, player.total].every((amount) => amount % 500 === 0),
    ),
  );
  assert.equal(latest().pendingStakes, false);
  assert.equal(latest().stakesNotice, '');
  const state = JSON.stringify(changed);
  for (const callback of stale) callback();
  assert.equal(JSON.stringify(changed), state, 'Old work cannot mutate the restarted session');
});

test('WeChat accepts inclusive small-blind boundaries, restores queued preferences on a fresh session and can cancel a pending edit', (t) => {
  const { controller, preferences, latest } = setup(t);
  controller.hide();
  assert.equal(controller.requestSmallBlind('25'), false);
  assert.equal(controller.requestSmallBlind('50000'), true);
  assert.deepEqual(controller.getSettings().stakes, {
    smallBlind: 50000,
    bigBlind: 100000,
    startingStack: 10000000,
    chipUnit: 50000,
  });
  assert.equal(latest().stakesNotice, '下一手起始盲注50K/100K·筹码恢复为10M，统计重新开始');
  const resumed = createWechatController({
    publish() {},
    storage: { getItem: (key) => preferences.get(key) },
    schedule: () => 1,
    unschedule() {},
  });
  t.after(() => resumed.destroy());
  resumed.start();
  resumed.join();
  assert.equal(resumed.getGame().smallBlind, 50000);
  assert.equal(resumed.getGame().players[0].stack, 10000000);
  assert.equal(controller.requestSmallBlind('25'), true);
  assert.equal(latest().pendingStakes, false);
  assert.equal(latest().stakesNotice, '');
  assert.equal(controller.setPreference('stakes', { smallBlind: 50, bigBlind: 100 }), true);
  assert.equal(controller.getGame().smallBlind, 25, 'Generic UI preference edits must also queue');
});

test('WeChat immediate stakes API retracts pending settings without resetting an already matching active game', (t) => {
  const { controller, preferences, latest } = setup(t, {
    stakes: { smallBlind: 100, bigBlind: 200, startingStack: 20000, chipUnit: 100 },
  });
  const game = reachHero(controller);
  controller.hide();
  assert.equal(controller.requestSmallBlind('500'), true);
  const before = copy(game);
  const queuedSettings = preferences.get('noir-wechat-settings-v1');
  for (const invalid of [
    { smallBlind: 0, bigBlind: 200 },
    { smallBlind: 100, bigBlind: 250 },
    { smallBlind: 50025, bigBlind: 100050 },
    { smallBlind: 100, bigBlind: 200, startingStack: 15000 },
  ]) {
    assert.equal(controller.setStakes(invalid), false);
    assert.equal(preferences.get('noir-wechat-settings-v1'), queuedSettings);
    assert.deepEqual(game, before);
  }
  assert.equal(controller.setStakes({ smallBlind: 100, bigBlind: 200 }), true);
  assert.equal(controller.getGame(), game);
  assert.deepEqual(
    game,
    before,
    'Retracting a queued change must preserve the current deal and statistics',
  );
  assert.equal(latest().pendingStakes, false);
  assert.equal(latest().stakesError, '');
  assert.deepEqual(JSON.parse(preferences.get('noir-wechat-settings-v1')).stakes, game.stakes);
  const saved = preferences.get('noir-wechat-settings-v1');
  assert.equal(controller.setStakes({ smallBlind: 100, bigBlind: 200 }), false);
  assert.equal(preferences.get('noir-wechat-settings-v1'), saved);
  assert.deepEqual(game, before);
});

test('WeChat records preserve retries, resume unfinished bankrolls, and open new sessions only on effective settings', (t) => {
  const { controller, preferences, latest } = setup(t);
  const game = reachHero(controller);
  const initialStacks = game.players.map((player) => player.stack + player.total);
  finish(game);
  controller.show();
  const first = controller.getRecords()[0];
  assert.equal(first.number, 1);
  assert.equal(latest().sessionNumber, 1);
  assert.equal(first.attempts[0].status, 'completed');
  const firstSnapshot = copy(first.attempts[0].snapshot);
  controller.requestSmallBlind(500);
  assert.equal(controller.retry(), true);
  assert.equal(controller.getRecords()[0].attempts[0].superseded, true);
  assert.deepEqual(controller.getRecord(first.attempts[0].id).snapshot, firstSnapshot);
  assert.equal(controller.getRecords()[0].completed, 0);
  controller.action('call');
  controller.destroy();
  const snapshots = [];
  const restored = createWechatController({
    publish: (view) => snapshots.push(view),
    storage: {
      getItem: (key) => preferences.get(key) ?? null,
      setItem: (key, value) => preferences.set(key, value),
    },
    schedule: () => 1,
    unschedule() {},
  });
  t.after(() => restored.destroy());
  // Resume returns the unfinished attempt's pre-blind bankroll before start().
  assert.deepEqual(
    restored.getGame().players.map((player) => player.stack),
    initialStacks,
  );
  assert.equal(restored.getGame().stats.hands, 0);
  const old = restored.getRecords()[0];
  assert.equal(old.attempts.at(-1).status, 'unfinished');
  restored.start();
  restored.join();
  assert.equal(
    snapshots.at(-1).sessionNumber,
    2,
    'Pending blinds take effect at the resumed next hand',
  );
  assert.equal(restored.getGame().hand, 1);
  assert.equal(restored.getGame().smallBlind, 500);
  assert.equal(restored.getRecords()[1].attempts.length, 2);
});

test('WeChat history reviews an isolated settlement while the live game advances', (t) => {
  const { controller, latest } = setup(t);
  const game = reachHero(controller);
  finish(game);
  controller.show();
  const attempt = controller.getRecords()[0].attempts[0];
  const archived = copy(attempt.snapshot);
  const timers = scheduler();
  let historyView;
  const history = createWechatController({
    readOnlyAttempt: attempt,
    readOnlySessionNumber: 1,
    publish: (view) => (historyView = view),
    schedule: timers.schedule,
    unschedule: timers.unschedule,
  });
  t.after(() => history.destroy());
  history.show();
  controller.nextHand();
  const liveBefore = copy(controller.getGame());
  assert.equal(latest().hand, 2);
  assert.equal(historyView.hand, 1);
  assert.equal(historyView.historyReadOnly, true);
  assert.equal(history.retry(), false);
  assert.equal(history.action('fold'), false);
  assert.equal(history.finishHand(), false);
  history.reset();
  history.nextHand();
  assert.equal(history.setStakes({ smallBlind: 500, bigBlind: 1000 }), false);
  const updates = [];
  history.review((view) => updates.push(view));
  for (let count = 0; updates.at(-1)?.loading; count++) {
    assert.ok(count < 100);
    assert.ok(timers.runNext());
  }
  assert.ok(updates.length >= 2);
  assert.equal(updates.at(-1).hand, 1);
  assert.deepEqual(controller.getGame(), liveBefore);
  assert.deepEqual(history.getGame(), archived);
  assert.deepEqual(controller.getRecord(attempt.id).snapshot, archived);
});

test('WeChat relaunch continues the same session and rolls an incomplete hand back before the next deal', (t) => {
  const { controller, preferences } = setup(t);
  const game = reachHero(controller);
  const bankrolls = game.players.map((player) => player.stack + player.total);
  controller.action('call');
  const sessionId = controller.getRecords()[0].id;
  controller.destroy();
  let view;
  const resumed = createWechatController({
    publish: (value) => (view = value),
    storage: {
      getItem: (key) => preferences.get(key) ?? null,
      setItem: (key, value) => preferences.set(key, value),
    },
    schedule: () => 1,
    unschedule() {},
  });
  t.after(() => resumed.destroy());
  resumed.start();
  resumed.join();
  assert.equal(view.sessionNumber, 1);
  assert.equal(view.hand, 2);
  assert.equal(resumed.getRecords()[0].id, sessionId);
  assert.equal(resumed.getRecords()[0].attempts[0].status, 'unfinished');
  assert.deepEqual(
    resumed.getGame().players.map((player) => player.stack + player.total),
    bankrolls,
  );
  assert.deepEqual(resumed.getGame().stats, { hands: 0, wins: 0, buyin: 5000 });
});

test('WeChat records mark the first post-refill hand and exclude the virtual buy-in from its result', (t) => {
  const { controller, timers } = setup(t);
  const game = reachHero(controller);
  finish(game);
  controller.show();
  game.players[1].stack += game.players[0].stack;
  game.players[0].stack = 0;
  const refill = halfLeader(game);
  const hand = game.hand;
  assert.equal(controller.nextHand(), true);
  // The refill counts up first; the next hand is dealt when it finishes.
  while (game.hand === hand) assert.ok(timers.runNext());
  assert.equal(controller.getRecords()[0].attempts.at(-1).refill, true);
  assert.equal(game.stats.buyin, 5000 + refill);
  finish(game);
  controller.show();
  const attempt = controller.getRecords()[0].attempts.at(-1);
  assert.equal(attempt.profit, game.payouts[0] - game.players[0].total);
  // Six seats' original chips plus the refill.
  verifyChips(game, 6 * 5000 + refill);
});

test('WeChat restart with no chips and no refill records the place the hero then had', (t) => {
  const { controller } = setup(t);
  const game = reachHero(controller);
  finish(game);
  controller.show();
  game.players[1].stack += game.players[0].stack;
  game.players[0].stack = 0;
  assert.equal(controller.getRecords()[0].result, null);
  controller.reset();
  const [fresh, ended] = controller.getRecords();
  // Five seats are still playing, so the hero leaves sixth.
  assert.deepEqual(ended.result, { place: 6, champion: false });
  assert.equal(fresh.result, null);
  assert.equal(controller.getGame().players[0].stack, 5000);
});

// Settle the current hand with the hero (AA) shoving into seat 1, everyone
// else folding, so the result is fixed regardless of the shuffled deal.
// Hero shoves and seat 1 calls; the others fold, or with `allIn` call with
// rigged hands that lose to the aces.
function shoveFinale(game, heroWins, { allIn = false } = {}) {
  const card = (rank, suit) => ({ rank, suit, symbol: '♠♥♣♦'[suit], key: `${suit}-${rank}` });
  game.players[0].hole = heroWins ? [card(14, 0), card(14, 1)] : [card(7, 2), card(2, 3)];
  game.players[1].hole = heroWins ? [card(7, 2), card(2, 3)] : [card(14, 0), card(14, 1)];
  const losers = [
    [card(5, 0), card(2, 0)],
    [card(6, 1), card(2, 1)],
    [card(8, 3), card(5, 3)],
  ];
  if (allIn)
    game.players.slice(2).forEach((p, index) => {
      if (!p.out) p.hole = losers[index];
    });
  const used = ['0-14', '1-14', '2-7', '3-2', '2-13', '3-9', '0-4', '1-3', '2-12'];
  if (allIn) used.push(...losers.flat().map((c) => c.key));
  game.deck = game.deck.filter((c) => !used.includes(c.key));
  game.deck.push(card(12, 2), game.deck.shift(), card(3, 1), game.deck.shift());
  game.deck.push(card(4, 0), card(9, 3), card(13, 2), game.deck.shift());
  while (game.phase !== 'done') {
    if (game.phase === 'between') advanceStreet(game);
    else {
      const legal = legalActions(game);
      if (game.actor === 0) act(game, 0, 'raise', legal.maxRaiseTo);
      else act(game, game.actor, allIn || game.actor === 1 ? 'call' : 'fold');
    }
  }
}

test('WeChat refill deals the next hand at once and counts the stack up during it', (t) => {
  const { controller, timers, latest } = setup(t);
  const game = controller.getGame();
  finish(game);
  controller.show();
  game.players[1].stack += game.players[0].stack;
  game.players[0].stack = 0;
  controller.show();
  const refill = halfLeader(game);
  assert.equal(latest().needsRebuy, true);
  assert.equal(latest().nextLabel, '补充筹码');
  assert.equal(latest().rebuysLeft, 3);
  assert.equal(
    latest().rebuyRule,
    `补充筹码，补充至 ${compactChips(refill)}，即当前筹码领先者（CL）的一半，剩余 3 次`,
  );
  const hand = game.hand;
  assert.equal(controller.nextHand(), true);
  assert.equal(game.hand, hand + 1, 'The next hand is dealt immediately');
  assert.notEqual(game.phase, 'done');
  assert.equal(latest().rebuying, true);
  assert.equal(latest().heroStack, '0', 'The stack counts up from zero in the new hand');
  assert.equal(latest().rebuyBurst, `+${compactChips(refill)}`);
  assert.equal(latest().needsRebuy, false);
  assert.equal(game.rebuys, 1);
  assert.equal(latest().rebuysLeft, 2);
  assert.equal(game.stats.buyin, 5000 + refill);
  while (latest().rebuying) assert.ok(timers.runNext());
  const hero = game.players[0];
  assert.equal(latest().heroStack, compactChips(hero.stack));
  assert.equal(hero.stack + hero.total, refill);
  assert.equal(game.hand, hand + 1, 'Exactly one hand was dealt');
});

for (const heroWins of [true, false]) {
  test(`WeChat reopening after a ${heroWins ? 'won' : 'lost'} game starts the next one with no ending replay`, (t) => {
    const preferences = new Map();
    const { controller, latest } = setup(t, {}, { preferences });
    const game = controller.getGame();
    game.rebuys = 3;
    finish(game);
    controller.show();
    for (const p of game.players.slice(2)) Object.assign(p, { out: true, stack: 0, place: 6 });
    game.players[0].stack = heroWins ? 20000 : 5000;
    game.players[1].stack = heroWins ? 5000 : 20000;
    controller.nextHand();
    shoveFinale(game, heroWins);
    controller.show();
    assert.ok(latest().ceremony);
    const finished = controller.getRecordSummaries()[0].number;
    const reopened = setup(t, {}, { preferences });
    const view = reopened.latest(),
      next = reopened.controller.getGame(),
      hero = next.players[0],
      [latestSession, finishedSession] = reopened.controller.getRecordSummaries();
    assert.equal(next.over, null);
    assert.equal(next.hand, 1);
    assert.equal(hero.stack + hero.total, next.stakes.startingStack);
    assert.equal(view.ceremony, null);
    assert.equal(view.farewell, null);
    assert.equal(view.heroPlaced, false);
    assert.ok(!reopened.sounds.some((s) => ['champion', 'crowned', 'farewell'].includes(s)));
    assert.equal(latestSession.number, finished + 1);
    assert.equal(finishedSession.result.place, heroWins ? 1 : 2);
  });

  test(`WeChat ${heroWins ? 'hero' : 'bot'} championship crowns the winner once and starts a new game`, (t) => {
    const { controller, timers, latest, sounds } = setup(t);
    const game = controller.getGame();
    game.rebuys = 3;
    // Only the hero and seat 1 remain; the next hand decides the game.
    finish(game);
    controller.show();
    for (const p of game.players.slice(2)) Object.assign(p, { out: true, stack: 0, place: 6 });
    game.players[0].stack = heroWins ? 20000 : 5000;
    game.players[1].stack = heroWins ? 5000 : 20000;
    controller.nextHand();
    shoveFinale(game, heroWins);
    controller.show();
    const view = latest();
    assert.deepEqual(view.over, { heroPlace: heroWins ? 1 : 2, championId: heroWins ? 0 : 1 });
    assert.equal(view.ceremony.heroWon, heroWins);
    assert.equal(view.confetti, heroWins, 'Confetti celebrates only the hero');
    assert.equal(view.crownPending, true);
    assert.equal(view.heroPlaced, false, 'A place waits for the trophy to land');
    assert.equal(sounds.filter((s) => s === (heroWins ? 'champion' : 'crowned')).length, 1);
    assert.equal(view.nextLabel, '下一局');
    assert.equal(view.street, '本局结束');
    assert.equal(view.sessionTitle, '本局结束');
    assert.equal(view.standingText, heroWins ? '冠军' : '第2名');
    while (latest().ceremony) assert.ok(timers.runNext());
    assert.equal(latest().crownPending, false);
    assert.equal(latest().heroPlaced, !heroWins, 'Only a beaten hero shows a place');
    assert.equal(heroWins ? latest().heroCrowned : latest().seats[0].crowned, true);
    controller.show();
    assert.equal(sounds.filter((s) => s === (heroWins ? 'champion' : 'crowned')).length, 1);
    const session = controller.getRecordSummaries()[0];
    assert.deepEqual(session.result, { place: heroWins ? 1 : 2, champion: heroWins });
    controller.nextHand();
    assert.equal(controller.getGame().over, null);
    assert.equal(controller.getGame().hand, 1);
    assert.equal(controller.getRecordSummaries().length, 2, 'The next game is a new session');
    assert.equal(controller.getRecordSummaries()[1].result.place, heroWins ? 1 : 2);
  });
}

test('WeChat crowns a bot that takes the last refill and every other seat in one hand', (t) => {
  const { controller, latest, sounds } = setup(t);
  const game = controller.getGame();
  game.rebuys = 3;
  for (const p of game.players.slice(4)) Object.assign(p, { out: true, stack: 0, place: 6 });
  game.players[1].stack = game.players.reduce((sum, p) => sum + p.stack, 0);
  controller.show();
  controller.nextHand();
  shoveFinale(game, false, { allIn: true });
  controller.show();
  assert.deepEqual(
    game.players.filter((p) => !p.out).map((p) => p.id),
    [1],
  );
  assert.equal(latest().over.championId, 1);
  assert.equal(latest().ceremony.caption, `${game.players[1].name} 获得冠军`);
  assert.equal(latest().confetti, false);
  assert.equal(sounds.filter((s) => s === 'crowned').length, 1);
  assert.ok(!sounds.includes('champion'));
  assert.equal(latest().nextLabel, '下一局');
  assert.equal(latest().standingText, `第${latest().over.heroPlace}名`);
});

test('WeChat ends the game without a champion when the hero busts with bots left', (t) => {
  const { controller, latest, sounds, timers } = setup(t);
  const game = controller.getGame();
  game.rebuys = 3;
  finish(game);
  controller.show();
  // Seat 1 covers the hero, so the shove always busts the hero.
  game.players[0].stack = 5000;
  game.players[1].stack = 20000;
  controller.nextHand();
  shoveFinale(game, false);
  controller.show();
  assert.equal(latest().over.championId, null);
  assert.equal(latest().ceremony, null);
  assert.equal(latest().confetti, false);
  assert.ok(!sounds.includes('crowned') && !sounds.includes('champion'));
  assert.equal(latest().nextLabel, '下一局');
  assert.equal(latest().standingText, `第${latest().over.heroPlace}名`);
  // The grey farewell card tells the place once, with its own cue, then leaves.
  assert.deepEqual(latest().farewell.place, `第${latest().over.heroPlace}名`);
  assert.equal(latest().farewell.note, '补码次数已用完');
  assert.equal(latest().heroPlaced, true, 'No champion: the place shows at once');
  assert.equal(sounds.filter((s) => s === 'farewell').length, 1);
  controller.show();
  assert.equal(sounds.filter((s) => s === 'farewell').length, 1);
  // A retry withdraws the result and the card with it.
  assert.equal(controller.retry(), true);
  assert.equal(latest().over, null);
  assert.equal(latest().farewell, null);
  shoveFinale(game, false);
  controller.show();
  assert.equal(sounds.filter((s) => s === 'farewell').length, 2);
  while (latest().farewell) assert.ok(timers.runNext());
  assert.equal(latest().standingText, `第${latest().over.heroPlace}名`);
});

test('enabling vibration gives exactly one immediate preview, disabling and repeated true give none', (t) => {
  let pulses = 0;
  const { controller } = setup(t, { vibration: false }, { notifyTurn: () => pulses++ });
  const before = pulses;
  controller.setPreference('vibration', true);
  assert.equal(pulses, before + 1);
  controller.setPreference('vibration', true);
  controller.setPreference('vibration', false);
  assert.equal(pulses, before + 1);
  controller.setPreference('vibration', true);
  assert.equal(pulses, before + 2);
});

test('WeChat waiting seats show players who left the game as out, matching Web', (t) => {
  const { controller, latest } = setup(t);
  const game = controller.getGame();
  // The ready table before a game's first deal: no hole cards yet.
  game.phase = 'idle';
  for (const player of game.players)
    Object.assign(player, { hole: [], action: '', lastAction: null });
  Object.assign(game.players[2], { out: true, stack: 0, place: 7 });
  controller.show();
  assert.equal(latest().seats.find((seat) => seat.id === 2).action, '已出局');
  assert.equal(latest().seats.find((seat) => seat.id === 1).action, '已就位');
});

test('WeChat seats show two-character style tags and keep the full name for settings', (t) => {
  const { controller, latest } = setup(t);
  controller.show();
  for (const seat of latest().seats) {
    const profile = BOT_PROFILES.find((p) => p.id === seat.profileId);
    assert.equal(seat.profileTag, profile.abbr);
    assert.equal([...seat.profileTag].length, 2);
    assert.equal(seat.profileName, profile.short);
  }
});

test('WeChat announces the final table and a new level before dealing, and replays them on retry', (t) => {
  const { controller, latest, sounds, timers } = setup(t, { playerCount: 7 });
  const game = controller.getGame();
  assert.equal(latest().blindProgress, '再打 7 手后涨盲到 50 / 100');
  game.levelHands = game.levelLength;
  controller.show();
  assert.equal(latest().blindProgress, '下一手涨盲到 50 / 100');
  finish(game, 'fold');
  controller.show();
  for (const p of game.players.slice(3)) Object.assign(p, { out: true, stack: 0, place: 4 });
  game.levelHands = game.levelLength;
  const deals = sounds.filter((s) => s === 'deal').length;
  controller.nextHand();
  // The deal waits: cards stay hidden and no bot acts until both notices end.
  assert.equal(latest().noticeHold, true);
  assert.equal(latest().dealing, true);
  assert.equal(sounds.filter((s) => s === 'deal').length, deals);
  timers.runNext();
  assert.deepEqual(
    latest().tableNotices.map((n) => [n.title, n.caption, n.sound]),
    [['进入决赛圈', '剩余 3 人争夺冠军 · 不能再补码', 'finaltable']],
  );
  const steps = [latest().tableNotices[0].title];
  while (latest().noticeHold) {
    timers.runNext();
    const shown = latest().tableNotices[0];
    if (shown && steps.at(-1) !== shown.title) steps.push(shown.title);
  }
  assert.deepEqual(steps, ['进入决赛圈', '盲注升至 50 / 100']);
  assert.ok(sounds.includes('finaltable') && sounds.includes('levelup'));
  assert.equal(sounds.at(-1), 'deal');
  assert.equal(latest().rebuysLeft, 0);
  assert.equal(latest().blindText, '50 / 100');
  // The final table plays five-hand levels.
  assert.equal(latest().blindProgress, '再打 4 手后涨盲到 75 / 150');
  finish(game, 'fold');
  controller.show();
  assert.equal(controller.retry(), true);
  assert.equal(latest().noticeHold, true);
  while (latest().noticeHold) timers.runNext();
  assert.equal(sounds.filter((s) => s === 'levelup').length, 2);
  assert.equal(latest().blindProgress, '再打 4 手后涨盲到 75 / 150');
});

test('WeChat shows the blind structure on the ready table and in settings', (t) => {
  const { latest } = setup(t, { playerCount: 9 });
  assert.deepEqual(latest().entryStructure, {
    levels: '每 8 手涨盲，最高 1.875K / 3.75K',
    final: '剩 3 人进入决赛圈',
    settings: '每 8 手升一级，最高 1.875K / 3.75K；剩 3 人进入决赛圈，之后每 5 手升一级。',
  });
  assert.equal(
    latest().stakesStructure,
    '每 8 手升一级，最高 1.875K / 3.75K；剩 3 人进入决赛圈，之后每 5 手升一级。',
  );
});

test('WeChat shows the called all-in hands as the runout starts, before the board is dealt', (t) => {
  const { controller, latest } = setup(t);
  const game = reachHero(controller);
  act(game, 0, 'raise', legalActions(game, 0).maxRaiseTo);
  let caller = null;
  while (game.phase === 'playing') {
    const id = game.actor;
    if (caller === null) caller = id;
    act(game, id, id === caller ? 'call' : 'fold');
  }
  assert.equal(game.revealed, true);
  assert.notEqual(game.phase, 'done');
  controller.show();
  const seat = latest().seats.find((s) => s.id === caller);
  assert.deepEqual(
    seat.cards.map((c) => c.key),
    game.players[caller].hole.map((c) => c.key),
  );
  // Folded seats stay hidden.
  assert.ok(
    latest()
      .seats.filter((s) => s.id !== caller)
      .every((s) => !s.cards.length),
  );
});

test('WeChat queues a game variant for the next hand and publishes its table state', (t) => {
  const { controller, latest, preferences } = setup(t);
  const game = controller.getGame();
  assert.equal(latest().variant, 'holdem');
  assert.equal(latest().holeCount, 2);
  assert.equal(latest().squidStatus, null);
  controller.setPreference('variant', 'omaha');
  assert.equal(JSON.parse(preferences.get('noir-wechat-settings-v1')).variant, 'omaha');
  assert.equal(latest().pendingVariant, true);
  assert.match(
    latest().variantNotice,
    /^下一手切换为底池限注奥马哈 · 筹码恢复 5,?000|^下一手切换为底池限注奥马哈/,
  );
  assert.equal(controller.getGame(), game, 'the current hand keeps its game');
  finish(game, 'fold');
  controller.nextHand();
  const omaha = controller.getGame();
  assert.equal(omaha.variant, 'omaha');
  assert.equal(omaha.hand, 1);
  assert.ok(omaha.players.every((p) => p.hole.length === 4));
  assert.equal(latest().holeCount, 4);
  assert.equal(latest().pendingVariant, false);
  assert.equal(latest().allPresetLabel, '最大');
  controller.setPreference('variant', 'squid');
  finish(omaha, 'fold');
  controller.nextHand();
  const squid = reachHero(controller);
  assert.equal(squid.variant, 'squid');
  const view = latest();
  assert.equal(view.fixedLimit, true);
  assert.match(view.limitNote, /^有限注：每次下注或加注固定 50 · 本轮已有 1 \/ 4 注$/);
  assert.deepEqual(view.squidStatus, {
    active: true,
    text: '6 人未得',
    detail: '鱿鱼第 1 轮 · 6 人还没有鱿鱼',
  });
  assert.equal(legalActions(squid, 0).maxRaiseTo, 100);
  controller.setPreference('variant', 'nonsense');
  assert.equal(JSON.parse(preferences.get('noir-wechat-settings-v1')).variant, 'holdem');
});

test('WeChat announces a squid payment once and marks squid holders', (t) => {
  const toasts = [];
  const { controller, latest } = setup(
    t,
    { variant: 'squid' },
    { toast: (text) => toasts.push(text) },
  );
  const game = controller.getGame();
  assert.equal(game.variant, 'squid');
  for (const p of game.players) p.squid = p.id !== 0 && p.id !== 1;
  // Seat 1 wins the pot, which leaves the hero as the only seat without a squid.
  while (game.phase === 'playing') act(game, game.actor, game.actor === 1 ? 'call' : 'fold');
  if (game.phase !== 'done') finish(game, 'fold');
  controller.show();
  assert.equal(game.squidSettlement?.payerId, 0, 'the hero pays the squid round');
  assert.equal(toasts.filter((text) => /^你没有鱿鱼，向 5 位玩家共支付/.test(text)).length, 1);
  controller.show();
  assert.equal(toasts.filter((text) => /^你没有鱿鱼/.test(text)).length, 1);
  assert.ok(latest().seats.every((seat) => seat.squid === false));
});
