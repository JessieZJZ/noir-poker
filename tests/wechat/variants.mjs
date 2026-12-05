// Official DevTools checks for the Omaha and limit-squid game types. Run after
// `npm run wechat:build` with the project opened by `cli auto`:
//   node tests/wechat/variants.mjs ws://127.0.0.1:9432 .artifacts/wechat-variants
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url).pathname;
const require = createRequire(path.join(root, '.artifacts/wechat-tools/package.json'));
const mini = await require('miniprogram-automator').connect({
  wsEndpoint: process.argv[2] || 'ws://127.0.0.1:9432',
});
const output = path.resolve(process.argv[3] || path.join(root, '.artifacts/wechat-variants'));
fs.mkdirSync(output, { recursive: true });
const report = {
  status: 'running',
  build: JSON.parse(fs.readFileSync(path.join(root, '.artifacts/wechat/build-info.json'))),
  checks: [],
  exceptions: [],
};
mini.on('exception', (error) => report.exceptions.push(String(error)));
let page, savedSettings;
const game = () => mini.evaluate(() => getCurrentPages().at(-1)._controller.getGame());
const wait = async (name, predicate, timeout = 60000) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const current = await game();
    if (predicate(current)) return current;
    await page.waitFor(100);
  }
  throw Error(`${name}: controller did not reach the expected state within ${timeout}ms`);
};
const capture = async (name) => {
  await page.waitFor(1450);
  await mini.screenshot({ path: path.join(output, `${name}.png`) });
};
const chips = (current) => current.players.reduce((sum, p) => sum + p.stack + p.total, 0);
// Start a fresh game of this type through the controller's own reset.
async function startVariant(variant) {
  await mini.evaluate((value) => {
    const controller = getCurrentPages().at(-1)._controller;
    controller.setPreference('variant', value);
    controller.reset();
  }, variant);
  const current = await wait(
    `${variant} hero turn`,
    (g) => g.variant === variant && g.phase === 'playing' && g.actor === 0,
  );
  assert.equal(chips(current), current.players.length * current.stakes.startingStack);
  return current;
}

try {
  const readyDeadline = Date.now() + 45000;
  while (!(await mini.evaluate(() => Boolean(getCurrentPages().slice(-1)[0]?._controller)))) {
    if (Date.now() >= readyDeadline) throw Error('Initial table controller did not become ready');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await mini.reLaunch('/pages/table/table');
  page = await mini.currentPage();
  savedSettings = await mini.evaluate(() => getCurrentPages().at(-1)._controller.getSettings());
  await mini.evaluate(() => {
    const controller = getCurrentPages().at(-1)._controller;
    if (controller.getGame().phase === 'idle') controller.join();
  });

  // Settings: the game row lists the three types.
  await mini.evaluate(() => getCurrentPages().at(-1).openSettings());
  await page.waitFor('#select-variant');
  await (await page.$('#select-variant')).tap();
  await page.waitFor(300);
  const selection = (await page.data()).selection;
  assert.deepEqual(selection.options, ['无限注德州', '底池限注奥马哈', '有限鱿鱼']);
  await capture('settings-variant-select');
  await mini.evaluate(() => {
    const current = getCurrentPages().at(-1);
    current.closeSelect();
    current.closeSettings();
  });
  report.checks.push({ name: 'settings', options: selection.options });

  // Omaha: four hole cards for the hero and every seat, pot-limit maximum.
  const omaha = await startVariant('omaha');
  assert.ok(omaha.players.every((p) => p.out || p.hole.length === 4));
  await page.waitFor(1500);
  let data = await page.data();
  assert.equal(data.holeCount, 4);
  assert.equal(data.heroCards.length, 4);
  assert.equal(data.allPresetLabel, '最大');
  assert.equal((await page.$$('.hero-cards .hero-card')).length, 4);
  assert.ok((await page.$$('.seat-hole.hole-four')).length > 0);
  const wrap = await page.$('.hero-cards-wrap');
  const wrapSize = await wrap.size();
  const cards = await page.$$('.hero-cards .hero-card');
  const first = await cards[0].offset(),
    last = await cards[3].offset(),
    lastSize = await cards[3].size();
  // The four cards fit in the two-card footprint so the bottom seats stay clear.
  // The outer cards are fanned a few degrees, which widens their box slightly.
  assert.ok(last.left + lastSize.width - first.left <= wrapSize.width * 1.06 + 3);
  const seatBoxes = await Promise.all(
    (await page.$$('.seat-body')).map(async (seat) => ({
      ...(await seat.offset()),
      ...(await seat.size()),
    })),
  );
  for (const card of cards) {
    const at = await card.offset(),
      size = await card.size();
    for (const seat of seatBoxes)
      assert.ok(
        at.left + size.width <= seat.left ||
          seat.left + seat.width <= at.left ||
          at.top + size.height <= seat.top ||
          seat.top + seat.height <= at.top,
        'an Omaha hero card overlaps a seat',
      );
  }
  await (await page.$('[data-preset="all"]')).tap();
  await page.waitFor(200);
  data = await page.data();
  assert.equal(data.raiseTo, data.maxRaise);
  report.checks.push({ name: 'omaha', maxRaise: data.maxRaise, heroCards: 4 });
  await capture('omaha-hero-turn');
  // Check or call every hero turn: the table fast-forwards only after the
  // hero has folded or is all-in, so the hero plays the hand out.
  const omahaDeadline = Date.now() + 120000;
  let omahaDone = await game();
  while (omahaDone.phase !== 'done') {
    if (Date.now() >= omahaDeadline) throw Error('omaha settlement: the hand did not finish');
    if (omahaDone.phase === 'playing' && omahaDone.actor === 0)
      await mini.evaluate(() =>
        getCurrentPages()
          .at(-1)
          .act({ currentTarget: { dataset: { action: 'call' } } }),
      );
    await page.waitFor(200);
    omahaDone = await game();
  }
  assert.equal(
    omahaDone.players.reduce((sum, p) => sum + p.stack, 0),
    omaha.players.length * omaha.stakes.startingStack,
  );
  // Reveal every seat, as the eye button does, then keep the top seat's
  // four cards clear of the hint line above them.
  await mini.evaluate(() => {
    const current = getCurrentPages().at(-1);
    for (const seat of current.data.seats || [])
      if (!seat.cards?.length && !seat.out) current._controller.peek(seat.id);
  });
  await page.waitFor(1200);
  const hint = await page.$('.hint-slot');
  const hintBottom = (await hint.offset()).top + (await hint.size()).height;
  let revealedTop = Infinity;
  for (const card of await page.$$('.seat-hole .mini-card'))
    revealedTop = Math.min(revealedTop, (await card.offset()).top);
  assert.ok(Number.isFinite(revealedTop), 'settled Omaha seats show their cards');
  assert.ok(
    revealedTop - hintBottom >= 2,
    `top seat cards start ${revealedTop - hintBottom}px below the hint line`,
  );
  report.checks.push({ name: 'omaha-hint-gap', gap: revealedTop - hintBottom });
  await capture('omaha-settled');

  // Calculator from an Omaha table opens with four-card hands.
  await mini.evaluate(() => getCurrentPages().at(-1).openWinRate());
  await page.waitFor(1500);
  const calculator = await mini.currentPage();
  assert.equal(calculator.path, 'calculator/win-rate');
  const calc = await calculator.data();
  assert.equal(calc.game, 'omaha');
  assert.ok(calc.players.every((player) => player.slots.length === 4));
  await mini.screenshot({ path: path.join(output, 'win-rate-omaha.png') });
  await (await calculator.$('#win-rate-game-holdem')).tap();
  await calculator.waitFor(200);
  assert.equal((await calculator.data()).players[0].slots.length, 2);
  report.checks.push({ name: 'calculator', opened: 'omaha', switched: 'holdem' });
  await mini.navigateBack();
  await page.waitFor(800);
  page = await mini.currentPage();

  // Limit squid: fixed bet note in place of the slider, squid badges and status.
  const squid = await startVariant('squid');
  assert.ok(squid.players.every((p) => p.out || p.hole.length === 2));
  await page.waitFor(1500);
  data = await page.data();
  assert.equal(data.fixedLimit, true);
  // A bot may raise before the hero acts, so the count can be above one.
  assert.match(
    data.limitNote,
    /^有限注：(每次下注或加注固定 .+ · 本轮已有 [1-3] \/ 4 注|本轮已达 4 注上限，只能跟注或弃牌)$/,
  );
  assert.ok(await page.$('#limit-note'));
  assert.equal(await page.$('#raise-track'), null);
  assert.equal(data.squidStatus.active, true);
  assert.equal(await (await page.$('#squid-status text')).text(), data.squidStatus.text);
  await mini.evaluate(() => {
    const controller = getCurrentPages().at(-1)._controller;
    controller.hide();
    controller.getGame().players.forEach((p) => (p.squid = p.id % 2 === 0));
    controller.show();
  });
  await page.waitFor(400);
  const badges = (await page.$$('.seat-squid-badge')).length;
  assert.ok(badges > 0, 'seats with a squid show the badge');
  assert.ok(await page.$('.hero-squid-badge'));
  report.checks.push({ name: 'squid', limitNote: data.limitNote, seatBadges: badges });
  await capture('squid-hero-turn');
  await mini.evaluate(() => {
    const current = getCurrentPages().at(-1);
    current.act({ currentTarget: { dataset: { action: 'fold' } } });
    current.finishHand?.();
  });
  await wait('squid settlement', (g) => g.phase === 'done', 120000);
  await capture('squid-settled');

  assert.equal(report.exceptions.length, 0);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error.stack || String(error);
  throw error;
} finally {
  if (savedSettings)
    await mini
      .evaluate((variant) => {
        const controller = getCurrentPages().at(-1)?._controller;
        controller?.setPreference('variant', variant);
        controller?.reset();
      }, savedSettings.variant || 'holdem')
      .catch(() => {});
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  await mini.disconnect();
}
