// NOIR PRO in WeChat DevTools: a fresh player meets the paywall on each paid
// tool, the unconfigured purchase explains itself, Back closes the sheet, and
// an owner gets the tools back. Run against a DevTools automation port:
//   node tests/wechat/pro-paywall.mjs ws://127.0.0.1:9432 .artifacts/wechat-pro
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { seatAtTable } from './seat.mjs';
import { setProUnlocked } from './pro.mjs';

const require = createRequire(path.resolve('.artifacts/wechat-tools/package.json'));
const output = path.resolve(process.argv[3] || '.artifacts/wechat-pro');
await mkdir(output, { recursive: true });
const report = { platform: 'WeChat DevTools simulator', status: 'running', checks: [] };
const check = (name, detail = true) => report.checks.push({ name, detail });
let mini;
try {
  mini = await require('miniprogram-automator').connect({
    wsEndpoint: process.argv[2] || 'ws://127.0.0.1:9432',
  });
  report.exceptions = [];
  mini.on('exception', (exception) => report.exceptions.push(exception));
  const wait = async (name, read, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const value = await read();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw Error(`Timed out waiting for ${name}`);
  };
  const shot = (name) => mini.screenshot({ path: path.join(output, `${name}.png`) });
  const table = () =>
    mini.evaluate(() => {
      const page = getCurrentPages()[0];
      return {
        paywall: page.data.paywall,
        locks: page.data.proLocks,
        review: page.data.reviewOpen,
      };
    });

  // Seat and settle a real hand first (seating fast-finishes it), then lock.
  await setProUnlocked(mini, true);
  let page = await seatAtTable(mini, { finished: true });
  await setProUnlocked(mini, false);
  await wait('locks published', async () => (await page.data('proLocks'))?.retry);
  assert.equal(await page.data('done'), true);
  const locks = await page.data('proLocks');
  assert.deepEqual(Object.values(locks), [true, true, true, true, true, true]);
  for (const selector of ['.retry-button .pro-tag', '.review-button .pro-tag'])
    assert.ok(await page.$(selector), `${selector} shows the PRO tag`);
  check('fresh player sees six locks and PRO tags on retry and review', locks);
  await shot('01-settled-locked');

  const hand = await mini.evaluate(() => getCurrentPages()[0]._controller.getGame().hand);
  await (await page.$('.retry-button')).tap();
  await wait('retry paywall', async () => (await table()).paywall?.feature === 'retry');
  assert.ok(await page.$('#pro-paywall'));
  assert.equal(
    await mini.evaluate(() => getCurrentPages()[0]._controller.getGame().replayAttempt || 0),
    0,
  );
  assert.equal(await mini.evaluate(() => getCurrentPages()[0]._controller.getGame().hand), hand);
  await shot('02-paywall-retry');
  check('retry opens the paywall and leaves the hand as settled');

  await (await page.$('#pro-unlock-button')).tap();
  await wait('unavailable message', async () =>
    /暂未开通/.test((await table()).paywall?.message || ''),
  );
  await shot('03-paywall-unavailable');
  check('purchase without a configured server explains it is not yet available');

  assert.equal(await mini.evaluate(() => getCurrentPages()[0].closeTopLayer()), true);
  await wait('paywall closed by Back', async () => !(await table()).paywall);
  check('Back closes the paywall first');

  await (await page.$('.review-button')).tap();
  await wait('review paywall', async () => (await table()).paywall?.feature === 'review');
  assert.equal((await table()).review, false);
  await mini.evaluate(() => getCurrentPages()[0].closePaywall());

  await (await page.$('#resource-menu-button')).tap();
  await wait('resource menu', () => page.$('#resource-records'));
  assert.ok(await page.$('#resource-records .pro-tag'));
  await shot('04-resource-menu-locked');
  await (await page.$('#resource-records')).tap();
  await wait('records paywall', async () => (await table()).paywall?.feature === 'records');
  assert.equal((await mini.currentPage()).path, 'pages/table/table');
  await mini.evaluate(() => getCurrentPages()[0].closePaywall());
  check('review and records open the paywall; the records page is not entered');

  // A direct link to the calculator returns a locked reader to the paywall.
  await mini.navigateTo('/calculator/win-rate');
  await wait('returned to the table', async () => {
    const current = await mini.currentPage();
    return current?.path === 'pages/table/table' && (await table()).paywall?.feature === 'winRate';
  });
  await shot('05-paywall-win-rate-link');
  await mini.evaluate(() => getCurrentPages()[0].closePaywall());
  check('a calculator link sends a locked reader back to the paywall');

  // An owner's tools work again at once.
  await setProUnlocked(mini, true);
  await wait('unlocked tags', async () =>
    Object.values((await table()).locks).every((locked) => !locked),
  );
  assert.equal(await page.$('.retry-button .pro-tag'), null);
  await (await page.$('.retry-button')).tap();
  await wait('retry ran', () =>
    mini.evaluate(() => (getCurrentPages()[0]._controller.getGame().replayAttempt || 0) === 1),
  );
  assert.equal((await table()).paywall, null);
  await shot('06-unlocked-retry');
  check('after unlocking, retry replays the hand without the paywall');

  assert.deepEqual(report.exceptions, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error.stack || String(error);
  process.exitCode = 1;
} finally {
  // Leave DevTools unlocked, as every other suite expects.
  if (mini) await setProUnlocked(mini, true).catch(() => {});
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  mini?.disconnect();
  console.log(JSON.stringify({ status: report.status, checks: report.checks.length }, null, 2));
}
