import { test, expect } from '@playwright/test';
import { closeSettings, openSettings } from './settings-helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!window.qa && !!window.noir);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('the game setting queues Omaha for the next hand with four hole cards', async ({ page }) => {
  await page.evaluate(() => window.qa.heroTurn(5));
  await openSettings(page);
  await expect(page.locator('#game-variant')).toHaveValue('holdem');
  await expect(page.locator('#variant-change-note')).toBeHidden();
  await page.locator('#game-variant').selectOption('omaha');
  await expect(page.locator('#variant-description')).toHaveText(
    '每人 4 张底牌，摊牌必须恰好用 2 张底牌加 3 张公共牌；最多加注到底池。',
  );
  await expect(page.locator('#variant-change-note')).toBeVisible();
  await expect(page.locator('#variant-change-note')).toContainText('下一手切换为底池限注奥马哈');
  await closeSettings(page);
  // The current hand keeps Hold'em.
  expect(await page.evaluate(() => window.noir.getState().variant)).toBe('holdem');
  await expect(page.locator('#hero-cards .playing-card')).toHaveCount(2);
  await page.evaluate(() => {
    window.qa.stop();
    window.qa.foldRest();
  });
  await expect(page.locator('#next-button')).toBeVisible();
  await page.locator('#next-button').click();
  await expect.poll(() => page.evaluate(() => window.noir.getState().variant)).toBe('omaha');
  await expect(page.locator('#hero-cards .playing-card')).toHaveCount(4);
  await expect(page.locator('#table-size-label')).toHaveText('5 人奥马哈');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('noir-table-v1'))).variant).toBe(
    'omaha',
  );
});

test('Omaha caps the raise slider at the pot and names the preset Max', async ({ page }) => {
  const state = await page.evaluate(() => window.qa.variantTurn('omaha', 5));
  expect(state.variant).toBe('omaha');
  await expect(page.locator('#hero-cards .playing-card')).toHaveCount(4);
  await expect(page.locator('[data-preset="all"]')).toHaveText('最大');
  await page.locator('[data-preset="all"]').click();
  // Blinds 25/50: the pot-limit maximum before anyone raises is 175.
  await expect(page.locator('#raise-button')).toContainText('175');
  await expect(page.locator('#raise-button')).not.toContainText('全下');
});

test('Omaha seat cards stay inside the two-card slot the table fit measures', async ({ page }) => {
  await page.evaluate(() => window.qa.variantTurn('omaha', 6));
  const overflow = (selector) =>
    page.evaluate((cards) => {
      const slots = [...document.querySelectorAll('.seat .mini-cards')];
      return slots.map((slot) => {
        const box = slot.getBoundingClientRect(),
          rects = [...slot.querySelectorAll(cards)].map((c) => c.getBoundingClientRect());
        // Rotation widens the outer cards by a few pixels at most.
        return {
          count: rects.length,
          left: box.left - Math.min(...rects.map((r) => r.left)),
          right: Math.max(...rects.map((r) => r.right)) - box.right,
        };
      });
    }, selector);
  for (const slot of await overflow('.card-back')) {
    expect(slot.count).toBe(4);
    expect(slot.left).toBeLessThan(4);
    expect(slot.right).toBeLessThan(4);
  }
  await page.evaluate(() => {
    for (let i = 0; i < 60 && window.noir.getState().phase !== 'done'; i++) {
      window.qa.allinRest();
      window.qa.finish();
    }
  });
  await expect(page.locator('.seat .mini-cards.revealed-cards').first()).toBeVisible();
  for (const slot of await overflow('.playing-card')) {
    if (!slot.count) continue;
    expect(slot.count).toBe(4);
    // Revealed faces overlap, keeping every corner index in view.
    expect(slot.left).toBeLessThan(12);
    expect(slot.right).toBeLessThan(12);
  }
});

test('limit squid replaces the slider with a fixed bet and shows the squid status', async ({
  page,
}) => {
  await page.evaluate(() => window.qa.variantTurn('squid', 5));
  await expect(page.locator('.bet-controls')).toHaveClass(/is-fixed-limit/);
  await expect(page.locator('#bet-slider')).toBeHidden();
  await expect(page.locator('#limit-note')).toBeVisible();
  await expect(page.locator('#limit-note')).toHaveText(
    '有限注：每次下注或加注固定 50 · 本轮已有 1 / 4 注',
  );
  await expect(page.locator('#raise-button')).toContainText('100');
  await expect(page.locator('#squid-status')).toBeVisible();
  await expect(page.locator('#squid-status')).toHaveText('5 人未得');
  await expect(page.locator('#table-size-label')).toHaveText('5 人有限鱿鱼');
});

test('the calculator switches to four-card Omaha hands', async ({ page }) => {
  await page.evaluate(() => window.qa.variantTurn('omaha', 5));
  await page.locator('#rules-button').click();
  await page.locator('#win-rate-menu-item').click();
  const dialog = page.locator('#win-rate-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('data-game', 'omaha');
  await expect(dialog.locator('[data-game="omaha"]')).toHaveAttribute('aria-checked', 'true');
  await dialog.locator('[data-game="holdem"]').click();
  await expect(dialog).toHaveAttribute('data-game', 'holdem');
});
