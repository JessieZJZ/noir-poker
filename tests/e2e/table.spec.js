import { compactChips } from '../../src/engine/chip-format.js';
import { BOT_THINK_LIMITS } from '../../src/engine/bot-timing.js';
import { assignNamedLineup } from './settings-helpers.js';
import { test, expect } from '@playwright/test';
import { closeSettings, openSettings, setPlayerCount, toggleHints } from './settings-helpers.js';

test.beforeEach(async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.waitForFunction(() => window.qa && window.noir);
  page.errors = errors;
});

test.afterEach(async ({ page }) => {
  expect(page.errors).toEqual([]);
});

test('review separates lucky bad-price wins from reasonable losses with concise visible evidence', async ({
  page,
}) => {
  // The real review worker runs on slower CI machines too.
  test.setTimeout(240000);
  for (const win of [true, false]) {
    await page.evaluate((win) => window.qa.reviewClosingCall(win), win);
    await page.locator('#review-hand-button').click();
    await expect(page.locator('#review-dialog[data-analysis-status="done"]')).toBeVisible({
      timeout: 120000,
    });
    await expect(page.locator('.review-summary, #review-overview, #review-priority')).toHaveCount(
      0,
    );
    if (win) {
      await expect(page.locator('#review-selected-status')).toHaveText('建议弃牌');
      await expect(page.locator('#review-practice-focus')).toBeVisible();
      await expect(page.locator('#review-selected-status')).toHaveClass(/consider/);
    } else {
      await page.locator('#review-timeline [data-review-index="3"]').click();
      // The kept call is affirmed silently: no badge repeats or praises it.
      await expect(page.locator('#review-selected-status')).toBeHidden();
      await expect(page.locator('#review-selected-status')).toHaveText('');
      await expect(page.locator('#review-selected-status')).toHaveClass(/sound/);
      await expect(page.locator('#review-practice-focus')).toBeHidden();
    }
    await expect(page.locator('#review-evidence')).toBeVisible();
    await expect(
      page.locator(
        '#review-advanced, #review-simulation, #review-your-action, #review-suggestion, #review-coach-ev',
      ),
    ).toHaveCount(0);
    await page.locator('#review-dialog .close-dialog').first().click();
  }
});

test('settled controls fill one equal-width row, including runout and refill', async ({ page }) => {
  for (const mode of ['runout', 'normal', 'refill']) {
    const refill = mode === 'refill';
    await page.evaluate((refill) => {
      if (refill)
        window.qa.scene('2c 3d', 'As Kd Qh 9s 8c', {
          totals: [5000, 0, 5000, 0, 0, 0],
          folded: [1, 3, 4, 5],
          otherHoles: { 2: 'Ks Kc' },
        });
      else window.qa.foldWin(6, 2);
    }, refill);
    if (mode !== 'runout' && (await page.locator('#continue-deal-button').isVisible())) {
      await page.locator('#continue-deal-button').click();
      await expect(page.locator('#continue-deal-button')).toBeHidden();
    }
    await expect(page.locator('#next-button')).toHaveText(refill ? '补充筹码剩 3 次' : '下一手');
    await expect(page.locator('#review-hand-button')).toBeVisible();
    for (const width of [320, 390, 600, 601, 700, 701, 900, 901, 1150, 1151, 1280, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await page.locator('#action-panel').evaluate((el) => {
        const panel = el.getBoundingClientRect(),
          style = getComputedStyle(el),
          left = panel.left + parseFloat(style.paddingLeft),
          right = panel.right - parseFloat(style.paddingRight);
        return {
          left,
          width: right - left,
          buttons: [...el.querySelectorAll('button')]
            .filter((b) => b.getBoundingClientRect().height > 0)
            .map((b) => {
              const rect = b.getBoundingClientRect();
              return {
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
                layoutTop: b.offsetTop,
                width: rect.width,
                textFits: b.scrollWidth <= b.clientWidth,
              };
            }),
        };
      });
      expect(layout.buttons).toHaveLength(mode === 'runout' ? 4 : 3);
      // Hover lifts review buttons by 1px without changing their grid row.
      const rows = [...new Set(layout.buttons.map((b) => b.layoutTop))].map((top) =>
        layout.buttons.filter((b) => b.layoutTop === top),
      );
      expect(rows).toHaveLength(1);
      for (const button of layout.buttons) {
        expect(button.textFits).toBe(true);
        expect(button.left).toBeGreaterThanOrEqual(layout.left - 1);
        expect(button.right).toBeLessThanOrEqual(layout.left + layout.width + 1);
      }
      for (const [rowIndex, row] of rows.entries()) {
        expect(row).toHaveLength(mode === 'runout' ? 4 : 3);
        expect(Math.abs(row[0].left - layout.left)).toBeLessThan(1);
        expect(Math.abs(row.at(-1).right - layout.left - layout.width)).toBeLessThan(1);
        for (const [i, button] of row.entries()) {
          expect(Math.abs(button.width - row[0].width)).toBeLessThan(1);
          if (i) expect(button.left).toBeGreaterThan(row[i - 1].right);
        }
        if (rowIndex)
          expect(Math.min(...row.map((b) => b.top))).toBeGreaterThan(
            Math.max(...rows[rowIndex - 1].map((b) => b.bottom)),
          );
      }
    }
  }
});

async function assertBestHands(page, count) {
  await expect(page.locator('.showdown-player')).toHaveCount(count);
  const comparisons = await page.evaluate(async () => {
    const { evaluate, deckOfCards } = await import('/src/engine/poker.js');
    const deck = deckOfCards(),
      state = window.noir.getState();
    const parse = (labels) =>
      labels.map((label) =>
        deck.find(
          (c) =>
            c.symbol === label.at(-1) &&
            (c.rank === 10 ? '10' : '23456789TJQKA'[c.rank - 2]) === label.slice(0, -1),
        ),
      );
    return [...document.querySelectorAll('.showdown-player')].map((row) => {
      const p = state.players[Number(row.dataset.player)];
      return {
        actual: [...row.querySelectorAll('.winning-card')].map((c) => c.dataset.card).sort(),
        expected: evaluate([...parse(p.cards), ...parse(state.board)])
          .cards.map((c) => String(c.key))
          .sort(),
      };
    });
  });
  for (const row of comparisons) expect(row.actual).toEqual(row.expected);
}

async function assertWinnerIndicators(page) {
  const state = await page.evaluate(() => window.noir.getState());
  const awards = new Map();
  for (const pot of state.pots)
    for (const award of pot.awards)
      awards.set(award.name, (awards.get(award.name) || 0) + award.amount);
  await expect(page.locator('.winner-indicator')).toHaveCount(awards.size);
  await expect(page.locator('.winner-icon')).toHaveCount(awards.size);
  for (const p of state.players) {
    const badge = p.id
      ? page.locator(`.seat-${p.id} .winner-indicator`)
      : page.locator('#hero-hand-rank.winner-indicator');
    if (!awards.has(p.name)) {
      await expect(badge).toHaveCount(0);
      continue;
    }
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute(
      'aria-label',
      `${p.name} 获得底池 ${compactChips(awards.get(p.name))} 筹码`,
    );
    await expect(badge.locator('svg')).toBeVisible();
  }
}

async function assertSettledLayout(page) {
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const arenaElement = document.querySelector('#arena'),
          arena = arenaElement.getBoundingClientRect(),
          boundary = (
            innerWidth <= 900 ? document.querySelector('.table-viewport') : arenaElement
          ).getBoundingClientRect(),
          scale = arena.width / arenaElement.offsetWidth,
          hero = document.querySelector('.hero-area').getBoundingClientRect(),
          captionElement = document.querySelector('#board-caption'),
          caption = (
            getComputedStyle(captionElement).display === 'none'
              ? document.querySelector('#board')
              : captionElement
          ).getBoundingClientRect(),
          pot = document.querySelector('#pot-details-button').getBoundingClientRect();
        const overlaps = (a, b) =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const seatParts = [
          ...document.querySelectorAll(
            '.seat .playing-card, .seat .card-back, .seat-profile, .seat .hand-rank, .seat .seat-action',
          ),
        ].map((el) => el.getBoundingClientRect());
        return {
          captionSpaced:
            Math.min(
              ...[...document.querySelectorAll('#hero-cards .playing-card')].map(
                (el) => el.getBoundingClientRect().top - caption.bottom,
              ),
            ) >=
            16 * scale - 0.5,
          heroInside:
            hero.top >= boundary.top - 0.5 &&
            hero.bottom <= boundary.bottom + 0.5 &&
            hero.left >= 0 &&
            hero.right <= innerWidth,
          captionClear: !seatParts.some((a) => overlaps(a, caption)),
          potClear: !seatParts.some((a) => overlaps(a, pot)),
          overflowing: document.documentElement.scrollWidth > innerWidth,
        };
      }),
    )
    .toEqual({
      captionSpaced: true,
      heroInside: true,
      captionClear: true,
      potClear: true,
      overflowing: false,
    });
}

test('fold winners keep a visible crown without revealing cards, including practice runout and hero wins', async ({
  page,
}) => {
  // Complete all 20 viewport/table combinations, including repeated reveals,
  // when installed-app suites are also using the host. Keep each layout check.
  test.setTimeout(240000);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [5, 6, 7, 8, 9]) {
      await page.evaluate((n) => window.qa.foldWin(n, 2), count);
      await assertWinnerIndicators(page);
      await expect(page.locator('.seat-2 .winner-indicator')).toHaveText('获胜');
      await expect(page.locator('.seat-2 .playing-card')).toHaveCount(0);
      await page.locator('#continue-deal-button').click();
      await expect(page.locator('#board .playing-card')).toHaveCount(5);
      await assertWinnerIndicators(page);
      await assertSettledLayout(page);
      for (let i = 0; i < 2; i++) {
        await page.locator('[data-peek-player="2"]').click();
        await assertWinnerIndicators(page);
        await assertSettledLayout(page);
        await expect(page.locator('.seat-2 .winner-indicator')).toHaveText('获胜');
      }
      const fits = await page.locator('.seat-2 .winner-indicator').evaluate((el) => {
        const a = el.getBoundingClientRect(),
          b = document.querySelector('#board').getBoundingClientRect();
        return (
          a.left >= 0 &&
          a.right <= innerWidth &&
          !(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
        );
      });
      expect(fits).toBe(true);
      await page.evaluate((n) => window.qa.foldWin(n, 0), count);
      await assertWinnerIndicators(page);
      await expect(page.locator('#hero-hand-rank')).toHaveText('获胜');
      await assertSettledLayout(page);
    }
  }
  await page.locator('#restart-hand-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('.winner-icon, .winner-indicator')).toHaveCount(0);
  await page.evaluate(() => window.qa.foldWin());
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('.winner-icon, .winner-indicator')).toHaveCount(0);
});

test('winner crowns follow actual main and side pot awards and survive hidden showdown cards; refunds alone are not wins', async ({
  page,
}) => {
  await page.evaluate(() =>
    window.qa.scene('As Ac', '2s 3h 4c 8d 9s', {
      totals: [100, 200, 300, 300, 0, 0],
      folded: [4, 5],
      otherHoles: { 1: 'Ks Kc', 2: 'Qd Qh', 3: 'Jh Jd' },
    }),
  );
  await assertWinnerIndicators(page);
  await expect(page.locator('.winner-indicator')).toHaveCount(3);
  await page.locator('[data-peek-player="1"]').click();
  await expect(page.locator('.seat-1 .winner-indicator')).toHaveText('获胜');
  await assertWinnerIndicators(page);
  await page.evaluate(() =>
    window.qa.scene('7c 8d', '2h 4s 6d 9c Kh', {
      totals: [1000, 200, 100, 100, 100, 100],
      folded: [2, 3, 4, 5],
      otherHoles: { 1: 'As Ad' },
    }),
  );
  expect((await page.evaluate(() => window.noir.getState())).uncalled[0].name).toBe('你');
  await assertWinnerIndicators(page);
  await expect(page.locator('#hero-hand-rank.winner-indicator')).toHaveCount(0);
});

test('settled table removes redundant result panels while pot details keep awards and refunds separate', async ({
  page,
}) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.qa.foldPotRefund());
    await expect(page.locator('#result-banner, .result-summary')).toHaveCount(0);
    await expect(page.locator('.decision-strip')).toBeHidden();
    await expect(page.locator('#decision-text')).toBeEmpty();
    await expect(page.locator('#activity-list')).toContainText(/Alex\s+CO\s+获胜 · 获得 125 筹码/);
    await expect(page.locator('#hand-strength')).toHaveCount(0);
    await expect(page.locator('.seat-2 .winner-indicator')).toHaveAttribute(
      'title',
      '其余玩家均已弃牌 · 获得 125 筹码',
    );
    await page.locator('#pot-details-button').click();
    await expect(page.locator('#pot-dialog-title')).toHaveText('本手结算');
    await expect(page.locator('#pot-dialog-note')).toBeHidden();
    await expect(page.locator('.settled-pot')).toHaveCount(1);
    await expect(page.locator('.settled-pot .pot-detail-heading > strong')).toHaveCount(0);
    await expect(page.locator('.pot-award')).toHaveCount(1);
    await expect(page.locator('.pot-award')).toContainText('Alex 获胜');
    await expect(page.locator('.pot-award')).toContainText('其余玩家均已弃牌');
    await expect(page.locator('.pot-award > strong')).toHaveText('+125筹码');
    await expect(page.locator('.compact-refund')).toContainText('未跟注退还 Alex');
    await expect(page.locator('.compact-refund > strong')).toHaveText('75');
    await expect(page.locator('.pot-eligibility, .pot-player-list')).toHaveCount(0);
    await expect(page.locator('.pot-distribution')).not.toHaveAttribute('open');
    await expect(page.locator('.pot-distribution-body')).toBeHidden();
    const compact = await page
      .locator('#pot-dialog')
      .evaluate(
        (el) => el.scrollHeight <= el.clientHeight + 1 && el.getBoundingClientRect().height < 600,
      );
    expect(compact).toBe(true);
    await page.locator('.pot-distribution > summary').click();
    await expect(page.locator('.pot-distribution-body')).toContainText(
      '你不参与此池 · 结算资格：Alex',
    );
    await expect(page.locator('.pot-contribution-list li')).toHaveCount(3);
    await page.evaluate(() => window.qa.finish());
    await expect(page.locator('.pot-distribution')).toHaveAttribute('open');
    await page.locator('#pot-dialog .primary-button').click();
  }
});

test('pot details retain per-pot awards, odd split shares and conditional live eligibility', async ({
  page,
}) => {
  await page.evaluate(() =>
    window.qa.scene('As Ac', '2s 3h 4c 8d 9s', {
      totals: [100, 200, 300, 300, 0, 0],
      folded: [4, 5],
      otherHoles: { 1: 'Ks Kc', 2: 'Qd Qh', 3: 'Jh Jd' },
    }),
  );
  await page.locator('#pot-details-button').click();
  const state = await page.evaluate(() => window.noir.getState());
  await expect(page.locator('#pot-details-button')).toHaveText('明细');
  await expect(page.locator('#pot-details-button')).toHaveAttribute(
    'aria-label',
    '查看底池明细：主池及 2 个边池',
  );
  await expect(page.locator('.settled-pot h3')).toHaveText(['主池', '边池 1', '边池 2']);
  for (let i = 0; i < state.pots.length; i++) {
    const card = page.locator(`.settled-pot[data-pot-index="${i}"]`);
    await expect(card.locator('.pot-award > strong')).toHaveText(
      state.pots[i].awards.map((a) => `+${compactChips(a.amount)}筹码`),
    );
    await expect(card.locator('.pot-distribution')).not.toHaveAttribute('open');
  }
  await page.locator('#pot-dialog .primary-button').click();
  await page.evaluate(() =>
    window.qa.scene('2c 3d', 'As Ks Qs Js Ts', {
      count: 5,
      totals: [100, 100, 25, 25, 25],
      folded: [2, 3, 4],
    }),
  );
  await page.locator('#pot-details-button').click();
  await expect(page.locator('.pot-split-total')).toHaveText('275 筹码 · 平分');
  expect(await page.locator('.pot-award > strong').allTextContents()).toEqual(
    expect.arrayContaining(['+125筹码', '+150筹码']),
  );
  await page.locator('.pot-distribution > summary').click();
  await expect(page.locator('.pot-rounding-note')).toBeVisible();
  await page.locator('#pot-dialog .primary-button').click();
  await page.evaluate(() => window.qa.heroTurn());
  await page.locator('[data-preset="all"]').click();
  await page.locator('#raise-button').click();
  await page.evaluate(() => window.qa.stop());
  await page.locator('#pot-details-button').click();
  await expect(page.locator('#pot-dialog-title')).toHaveText('主池与边池');
  await expect(page.locator('#pot-dialog-note')).toBeVisible();
  await expect(page.locator('.pot-eligibility.hero-eligible')).toBeVisible();
  await expect(page.locator('.pot-award, .compact-refund')).toHaveCount(0);
  await expect(page.locator('.pot-refund')).toContainText('待跟注或退还');
});

test('raise controls, seats, activity and review share street-specific bet ordinals', async ({
  page,
}) => {
  test.setTimeout(240000);
  for (const level of [2, 3, 4]) {
    await page.evaluate((n) => window.qa.bettingTurn(n), level);
    await expect(page.locator('#raise-button')).toContainText(`${level}-bet`);
    if (level >= 3) {
      await expect(page.locator('.seat-3 .seat-action')).toContainText('2-bet');
      await expect(page.locator('#activity-list')).toContainText(/River\s+\S+\s+2-bet 开池至 150/);
    }
    if (level >= 4) await expect(page.locator('.seat-4 .seat-action')).toContainText('3-bet');
  }
  for (const street of [1, 2, 3]) {
    await page.evaluate((s) => window.qa.bettingTurn(1, s), street);
    // The first wager of a street is a bet, not a raise.
    await expect(page.locator('#raise-button')).toContainText('下注至');
    await expect(page.locator('#raise-button')).not.toContainText('1-bet');
    await page.evaluate((s) => window.qa.bettingTurn(3, s), street);
    await expect(page.locator('#raise-button')).toContainText('3-bet 加注至');
    // Seat 1 opened the street's betting, so it bet rather than raised.
    await expect(page.locator('.seat-1 .seat-action-label')).toHaveText('下注');
    await expect(page.locator('.seat-2 .seat-action')).toContainText('2-bet');
    await expect(page.locator('#activity-list')).not.toContainText('1-bet');
  }
  await page.evaluate(() => window.qa.bettingTurn(1, 1));
  await page.locator('[data-preset="all"]').click();
  await expect(page.locator('#raise-button')).toContainText('全下至');
  await expect(page.locator('#raise-button')).not.toContainText('1-bet');
  await page.locator('#raise-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('#hero-last-action .seat-action-label')).toHaveText('全下');
  await expect(page.locator('#activity-list')).not.toContainText('1-bet');
  await page.evaluate(() => window.qa.bettingTurn(3, 0, true));
  await expect(page.locator('#raise-button')).toContainText('3-bet 短全下至');
  const buttonFits = await page
    .locator('#raise-button')
    .evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  expect(buttonFits).toBe(true);

  await page.evaluate(() => window.qa.reviewLine());
  await expect(page.locator('#activity-list')).toContainText(/Alex\s+\S+\s+3-bet 加注至 650/);
  await expect(page.locator('#activity-list')).toContainText(/Mia\s+\S+\s+4-bet 加注至 1.8K/);
  await page.locator('#review-hand-button').click();
  await expect(page.locator('#review-dialog[data-analysis-status="done"]')).toBeVisible({
    timeout: 120000,
  });
  await page.locator('#review-timeline [data-review-index="0"]').click();
  await expect(page.locator('#review-timeline [data-review-index="0"]')).toContainText(
    '2-bet 开池至 150',
  );
  await page.locator('#review-timeline [data-review-index="2"]').click();
  await expect(page.locator('#review-activity')).toHaveAttribute('open', '');
  await expect(page.locator('#review-activity-list')).toContainText('3-bet 加注至 650');
  await expect(page.locator('#review-activity-list')).toContainText('4-bet 加注至 1.8K');
});

test('5–9 player showdown reveals all holes immediately and displays each best five', async ({
  page,
}) => {
  for (let count = 5; count <= 9; count++) {
    await page.evaluate((n) => window.qa.river(n), count);
    await expect(page.locator('.seat .playing-card')).toHaveCount(2 * (count - 1));
    await expect(page.locator('.seat-peek')).toHaveCount(0);
    await expect(page.locator('#showdown-stage')).toBeHidden();
    await page.evaluate(() => window.qa.finish());
    await assertBestHands(page, count);
    await expect(page.locator('.seat-peek')).toHaveCount(count - 1);
  }
  await expect(page.locator('#replay-showdown, #show-hands-button, #review-card')).toHaveCount(0);
  await page.evaluate(() =>
    window.qa.scene('Ah 2d', 'As Kd 2c 7h 9s', {
      folded: [0, 2, 3, 4, 5],
      otherHoles: { 1: 'Ac Qd' },
    }),
  );
  await expect(page.locator('.seat-1 .winner-indicator')).toHaveText('一对');
  await expect(page.locator('.decision-strip')).toBeHidden();
  await expect(page.locator('#hero-hand-rank')).toHaveText('已弃牌 · 两对');
  await expect(page.locator('#hand-strength')).toHaveCount(0);
});

test('showdown participant names include the current named style and stay readable on narrow screens', async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  await page.evaluate(() => window.qa.stop());
  await page.locator('#opponents-button').click();
  await assignNamedLineup(page);
  await closeSettings(page);
  const names = [
    '你',
    'Mia（大注强攻）',
    'Alex（范围纪律）',
    'River（跟注诱导）',
    'Kai（宽松取值）',
    'Luna（听牌施压）',
    'Theo（小注控池）',
    'Jade（后位争夺）',
    'Leo',
  ];
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [6, 9]) {
      await page.evaluate((n) => {
        window.qa.river(n);
        window.qa.finish();
      }, count);
      await expect(page.locator('.showdown-player-heading > strong')).toHaveText(
        names.slice(0, count),
      );
      await expect(page.locator('#result-banner')).toHaveCount(0);
      await expect(page.locator('.decision-strip')).toBeHidden();
      await assertBestHands(page, count);
      await assertWinnerIndicators(page);
      const readable = await page.locator('.showdown-player-heading').evaluateAll((rows) =>
        rows.every((row) => {
          const name = row.querySelector('strong').getBoundingClientRect();
          const award = row.querySelector(':scope > span').getBoundingClientRect();
          return (
            name.right <= award.left &&
            name.left >= 0 &&
            award.right <= innerWidth &&
            row.scrollWidth <= row.clientWidth + 1
          );
        }),
      );
      expect(readable).toBe(true);
      if (width === 390 && count === 9) {
        await expect(page.locator('.flying-chip')).toHaveCount(0);
        await page.screenshot({
          path: testInfo.outputPath(`showdown-clean-${testInfo.project.name}.png`),
          fullPage: true,
        });
      }
    }
  }
  await page.locator('#opponents-button').click();
  await page.locator('[data-bot-seat="7"]').selectOption('jett');
  await closeSettings(page);
  await expect(
    page.locator('.showdown-player[data-player="7"] .showdown-player-heading > strong'),
  ).toHaveText('Jade（后位争夺）');
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('.decision-strip')).toBeVisible();
  await expect(page.locator('#decision-text')).not.toBeEmpty();
  await page.evaluate(() => {
    window.qa.river(9);
    window.qa.finish();
  });
  await expect(
    page.locator('.showdown-player[data-player="7"] .showdown-player-heading > strong'),
  ).toHaveText('Jade（宽松取值）');
});

test('hero recent actions persist within the street and clear on new streets except fold and all-in', async ({
  page,
}) => {
  const row = page.locator('#hero-last-action');
  const assertFits = async () => {
    expect(
      await row.evaluate((el) => {
        const a = el.getBoundingClientRect(),
          name = document.querySelector('.hero-name').getBoundingClientRect(),
          identity = document.querySelector('.hero-identity').getBoundingClientRect(),
          arena = document.querySelector('#arena').getBoundingClientRect();
        return {
          below: a.top >= identity.bottom && a.bottom <= name.bottom,
          inside: a.left >= 0 && a.right <= innerWidth && a.bottom <= arena.bottom,
          unclipped: el.scrollWidth <= el.clientWidth + 1,
        };
      }),
    ).toEqual({ below: true, inside: true, unclipped: true });
  };
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [5, 9]) {
      await page.evaluate((n) => window.qa.heroTurn(n), count);
      await expect(row).toBeHidden();
      await page.locator('#call-button').click();
      await page.evaluate(() => window.qa.stop());
      await expect(row.locator('.seat-action-label')).toHaveText('跟注');
      await expect(row.locator('.seat-action-amount')).toHaveText('50');
      await expect(page.locator('#fold-button')).toBeDisabled();
      await assertFits();

      await page.evaluate(() => window.qa.respondToHero(150));
      await expect(page.locator('#fold-button')).toBeEnabled();
      await expect(row.locator('.seat-action-label')).toHaveText('跟注');
      await page.locator('[data-preset="min"]').click();
      await page.locator('#raise-button').click();
      await page.evaluate(() => window.qa.stop());
      await expect(row.locator('.seat-action-label')).toHaveText('3-bet 加注');
      await expect(row.locator('.seat-action-amount')).toHaveText('250');
      await expect(row.locator('.seat-action-amount')).toHaveAttribute('title', /^翻牌前 · /);
      await assertFits();
      if (width === 390 && count === 9)
        await page.screenshot({
          path: test.info().outputPath(`hero-action-${test.info().project.name}.png`),
          fullPage: true,
        });

      const flop = await page.evaluate(() => window.qa.respondToHero(0, true));
      expect(flop.board).toHaveLength(3);
      expect(flop.players[0].bet).toBe(0);
      await expect(row).toBeHidden();
      await expect(row).toBeEmpty();
      await page.locator('#call-button').click();
      await page.evaluate(() => window.qa.stop());
      await expect(row).toHaveText('过牌');
      await expect(row.locator('.seat-action-amount')).toHaveCount(0);
      await assertFits();

      await page.evaluate(() => window.qa.respondToHero(0, true));
      await expect(row).toBeHidden();
      await page.locator('#fold-button').click();
      await page.evaluate(() => window.qa.stop());
      await expect(row).toHaveText('弃牌');
      await expect(page.locator('#hero-turn')).toHaveCount(0);
      await assertFits();
      await page.evaluate(() => {
        while (window.noir.getState().phase !== 'done') {
          if (window.noir.getState().phase === 'between') window.qa.finish();
          else window.qa.foldRest();
        }
      });
      await expect(row).toHaveText('弃牌');
      await assertFits();
      await page.locator('#restart-hand-button').click();
      await page.evaluate(() => window.qa.stop());
      await expect(row).toBeHidden();
      await expect(row).toBeEmpty();

      await page.locator('[data-preset="all"]').click();
      await page.locator('#raise-button').click();
      await page.evaluate(() => window.qa.stop());
      await expect(row.locator('.seat-action-label')).toHaveText('2-bet 全下');
      await expect(row.locator('.seat-action-amount')).toHaveText('5K');
      await expect(page.locator('#fold-button')).toBeDisabled();
      await assertFits();
    }
  }
  await page.evaluate(() => window.qa.bettingTurn(3, 0, true));
  await page.locator('[data-preset="all"]').click();
  await page.locator('#raise-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(row.locator('.seat-action-label')).toHaveText('3-bet 短全下');
  await expect(row.locator('.seat-action-amount')).toHaveText('175');
  await assertFits();
});

test('Mia keeps her check while other players think, until her next action or a new street', async ({
  page,
}) => {
  for (const missingLabel of [false, true]) {
    await page.evaluate((missing) => window.qa.checkedSeat(9, missing), missingLabel);
    const mia = page.locator('.seat-1 .seat-action');
    await expect(mia).toHaveText('过牌');
    await expect(page.locator('.seat-2 .seat-action')).toHaveText('思考中');
    await page.evaluate(() => window.qa.resumeBots());
    await expect(mia).toHaveText('过牌');
    await page.evaluate(() => window.qa.stop());
    await page.evaluate(() => window.qa.seatAction('raise', 200));
    await expect(mia).toHaveText('过牌');
    for (
      let remaining = 8;
      remaining > 0 && (await page.evaluate(() => window.noir.getState().actor)) !== 'Mia';
      remaining--
    ) {
      await expect(mia).toHaveText('过牌');
      await page.evaluate(() => window.qa.seatAction('call'));
    }
    await expect(mia).toHaveText('思考中');
    await page.evaluate(() => window.qa.seatAction('call'));
    await expect(mia).toHaveText(/^跟注\s*200$/);
    await page.evaluate(() => window.qa.finish());
    await expect(mia).toHaveText('等待行动');
    await page.screenshot({ path: test.info().outputPath(`mia-new-street-${missingLabel}.png`) });
  }
});

test('each community-card round clears ordinary actions while fold and all-in persist in 5–9 seats', async ({
  page,
}) => {
  for (const count of [5, 6, 7, 8, 9]) {
    const before = await page.evaluate((count) => window.qa.roundActions(count), count);
    expect(before.phase).toBe('between');
    await expect(page.locator('#hero-last-action')).toContainText('150');
    await expect(page.locator('.seat-1 .seat-action')).toHaveText(/^跟注\s*150$/);
    const allin = page.locator('.seat-2 .seat-action');
    await expect(allin).toHaveText(/^全下\s*150$/);
    for (const length of [3, 4, 5]) {
      const next = await page.evaluate(() => window.qa.finish());
      expect(next.board).toHaveLength(length);
      await expect(page.locator('#hero-last-action')).toBeHidden();
      await expect(page.locator('#hero-last-action')).toBeEmpty();
      await expect(page.locator('.seat-1 .seat-action')).toHaveText('等待行动');
      await expect(allin).toHaveText(/^全下\s*150$/);
      await expect(page.locator('.seat-3 .seat-action')).toHaveText('弃牌');
      expect(next.players[2].lastAction).toEqual(before.players[2].lastAction);
      expect(next.players[3].lastAction).toEqual(before.players[3].lastAction);
      const checked = await page.evaluate(() => window.qa.checkRest());
      expect(checked.phase).toBe('between');
      await expect(page.locator('#hero-last-action')).toHaveText('过牌');
      await expect(page.locator('.seat-1 .seat-action')).toHaveText('过牌');
    }
    const done = await page.evaluate(() => window.qa.finish());
    expect(done.phase).toBe('done');
    await expect(page.locator('#hero-last-action')).toHaveText('过牌');
    await expect(allin).toHaveText(/^全下\s*150$/);
    await expect(page.locator('.seat-3 .seat-action')).toHaveText('弃牌');
  }
});

test('players forced all-in by their blinds retain all-in status and the original amount across streets', async ({
  page,
}) => {
  const before = await page.evaluate(() => window.qa.roundActions(6, false, true));
  expect(before.players[4].lastAction.text).toBe('小盲 25');
  expect(before.players[5].lastAction.text).toBe('大盲 50');
  for (const length of [3, 4, 5]) {
    const next = await page.evaluate(() => window.qa.finish());
    expect(next.board).toHaveLength(length);
    for (const [id, amount] of [
      [4, '25'],
      [5, '50'],
    ]) {
      await expect(page.locator(`.seat-${id} .seat-action-label`)).toHaveText('全下');
      await expect(page.locator(`.seat-${id} .seat-action-amount`)).toHaveText(amount);
      await expect(page.locator(`.seat-${id} .seat-action-amount`)).toHaveAttribute(
        'title',
        /^翻牌前 · /,
      );
      expect(next.players[id].lastAction).toEqual(before.players[id].lastAction);
    }
    await page.evaluate(() => window.qa.checkRest());
  }
  const done = await page.evaluate(() => window.qa.finish());
  expect(done.phase).toBe('done');
  await expect(page.locator('.seat-4 .seat-action-label')).toHaveText('全下');
  await expect(page.locator('.seat-5 .seat-action-label')).toHaveText('全下');
});

test('automatic all-in runout hides the active player old bet and restores it only at settlement', async ({
  page,
}) => {
  const before = await page.evaluate(() => window.qa.roundActions(6, true));
  expect(before.players[0].allin).toBe(false);
  await expect(page.locator('#hero-last-action')).toHaveText(/^2-bet 开池\s*150$/);
  for (const length of [3, 4, 5]) {
    const next = await page.evaluate(() => window.qa.finish());
    expect(next.board).toHaveLength(length);
    expect(next.phase).toBe('between');
    expect(next.players[0].lastAction).toEqual(before.players[0].lastAction);
    await expect(page.locator('#hero-last-action')).toBeHidden();
    for (const id of [1, 2, 3, 4, 5])
      await expect(page.locator(`.seat-${id} .seat-action`)).toHaveText(/^全下\s*150$/);
  }
  const done = await page.evaluate(() => window.qa.finish());
  expect(done.phase).toBe('done');
  await expect(page.locator('#hero-last-action')).toHaveText(/^2-bet 开池\s*150$/);
  expect(done.players[0].lastAction).toEqual(before.players[0].lastAction);
});

test('settled public caption and hero remain separated for winners, losers, folded heroes and long personas', async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.qa.stop());
  await page.locator('#opponents-button').click();
  await assignNamedLineup(page);
  await closeSettings(page);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [5, 6, 7, 8, 9]) {
      for (const mode of ['win', 'lose', 'fold']) {
        const state = await page.evaluate(
          ({ count, mode }) =>
            window.qa.scene(mode === 'lose' ? '2c 3d' : '2c Qs', 'Qh 6d 9s 7c Qc', {
              count,
              totals: Array(count).fill(4800),
              folded: Array.from({ length: count }, (_, id) => id).filter((id) =>
                id === 0 ? mode === 'fold' : id !== 1 && id !== 4,
              ),
              otherHoles: { 1: '9c Ad', 4: 'Td Ts' },
            }),
          { count, mode },
        );
        expect(state.phase).toBe('done');
        await assertSettledLayout(page);
        await assertWinnerIndicators(page);
        if (mode === 'win') await expect(page.locator('#hero-hand-rank')).toHaveText('三条');
        if (width === 390 && count === 9)
          await expect(page.locator('#arena')).not.toHaveClass(/has-full-player-names/);
        if (mode === 'win' && count === 6 && (width === 390 || width === 1280))
          await page.locator('#arena').screenshot({
            path: testInfo.outputPath(`settled-spacing-${width}-${testInfo.project.name}.png`),
          });
      }
    }
  }
});

test('settled seats retain all-in sizes, board and hero action across viewing and all screen sizes', async ({
  page,
}) => {
  test.setTimeout(240000);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [5, 6, 7, 8, 9]) {
      await page.evaluate((n) => window.qa.heroTurn(n), count);
      await page.locator('[data-preset="all"]').click();
      await expect(page.locator('#raise-button')).toBeEnabled();
      const retained = await page.evaluate(() => {
        // Keep the real button handler and fixture continuation in one task,
        // so a slow test runner cannot let a scheduled bot fold first.
        document.querySelector('#raise-button').click();
        window.qa.stop();
        window.qa.allinRest();
        return window.noir.getState().players.map((p) => p.lastAction);
      });
      await page.evaluate(() => {
        for (let street = 0; street < 5 && window.noir.getState().phase !== 'done'; street++)
          window.qa.finish();
        const state = window.noir.getState();
        if (state.phase !== 'done')
          throw Error(`All-in runout did not settle: ${JSON.stringify(state)}`);
      });
      const done = await page.evaluate(() => window.noir.getState());
      expect(done.board).toHaveLength(5);
      expect(done.players.map((p) => p.lastAction)).toEqual(retained);
      await expect(page.locator('#hero-last-action')).toBeVisible();
      await expect(page.locator('#hero-last-action')).toContainText('2-bet 全下');
      await expect(page.locator('#hero-last-action .seat-action-amount')).toHaveText('5K');
      await expect(page.locator('.seat .seat-action')).toHaveCount(count - 1);
      for (let id = 1; id < count; id++) {
        await expect(page.locator(`.seat-${id} .seat-action-label`)).toHaveText('全下');
        await expect(page.locator(`.seat-${id} .seat-action-amount`)).toHaveText('5K');
      }
      const geometry = await page.evaluate(() => {
        const board = document.querySelector('#board').getBoundingClientRect();
        const stage = document.querySelector('#showdown-stage').getBoundingClientRect();
        const overlaps = (a, b) =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return {
          overflowing: document.documentElement.scrollWidth > innerWidth,
          boardOverlaps: [
            ...document.querySelectorAll('.seat .seat-action, .seat .hand-rank'),
          ].some((el) => overlaps(el.getBoundingClientRect(), board)),
          cardOverlaps: [
            ...document.querySelectorAll('.seat .playing-card, #hero-cards .playing-card'),
          ].some((el) => overlaps(el.getBoundingClientRect(), board)),
          stageOverlaps: overlaps(
            document.querySelector('#hero-last-action').getBoundingClientRect(),
            stage,
          ),
        };
      });
      expect(geometry).toEqual({
        overflowing: false,
        boardOverlaps: false,
        cardOverlaps: false,
        stageOverlaps: false,
      });
      await assertSettledLayout(page);
      await page.locator('.seat-peek').first().click();
      expect(
        (await page.evaluate(() => window.noir.getState())).players.map((p) => p.lastAction),
      ).toEqual(retained);
      expect((await page.evaluate(() => window.noir.getState())).board).toEqual(done.board);
    }
  }
  await page.locator('#restart-hand-button').click();
  const retry = await page.evaluate(() => {
    window.qa.stop();
    return window.noir.getState();
  });
  expect(retry.players[0].lastAction).toBeNull();
  await expect(page.locator('#hero-last-action')).toBeHidden();
  expect(retry.players.filter((p) => p.lastAction)).toHaveLength(2);
});

test('settled raises, calls and folds retain their actual amounts until the next hand', async ({
  page,
}) => {
  await page.evaluate(() => {
    window.noir.setStakes({ smallBlind: 25, bigBlind: 50 });
    window.qa.retainedRiver(9);
    window.qa.finish();
  });
  const done = await page.evaluate(() => window.noir.getState());
  expect(
    done.players.some((p) => p.lastAction.text === '跟注 200' && p.lastAction.bet === 300),
  ).toBe(true);
  expect(done.players.some((p) => p.lastAction.text === '2-bet 加注至 300')).toBe(true);
  expect(done.players.some((p) => p.lastAction.text === '弃牌')).toBe(true);
  for (const p of done.players) {
    const row = p.id
      ? page.locator(`.seat-${p.id} .seat-action`)
      : page.locator('#hero-last-action');
    await expect(row).toBeVisible();
    if (p.lastAction.text.startsWith('跟注')) {
      await expect(row.locator('.seat-action-label')).toHaveText('跟注');
      await expect(row.locator('.seat-action-amount')).toHaveText(
        String(Number(p.lastAction.text.split(' ')[1])),
      );
      await expect(row.locator('.seat-action-amount')).toHaveAttribute('title', /本轮累计投入 300/);
    } else if (p.lastAction.text === '弃牌') await expect(row).toHaveText('弃牌');
    else {
      await expect(row.locator('.seat-action-label')).toHaveText(p.id ? '2-bet' : '2-bet 加注');
      await expect(row.locator('.seat-action-amount')).toHaveText('300');
    }
  }
  await page.locator('#next-button').click();
  const next = await page.evaluate(() => {
    window.qa.stop();
    return window.noir.getState();
  });
  expect(next.board).toEqual([]);
  expect(next.players.filter((p) => p.lastAction)).toHaveLength(2);
  expect(
    next.players.filter((p) => p.lastAction).every((p) => /^(小盲|大盲) /.test(p.lastAction.text)),
  ).toBe(true);
  await expect(page.locator('#hero-last-action .seat-action-label')).toHaveText('大盲');
  await expect(page.locator('#hero-last-action .seat-action-amount')).toHaveText('50');
});

test('each eye toggles only its seat in place without changing showdown or settlement', async ({
  page,
}) => {
  const state = await page.evaluate(() =>
    window.qa.scene('Qh Qc', '4d 6s Kh 5h 3s', {
      count: 9,
      totals: [500, 50, 100, 200, 300, 400, 500, 600, 700],
      folded: [3, 7],
      otherHoles: { 1: '7c 8d' },
    }),
  );
  await assertBestHands(page, 7);
  for (let id = 1; id < 9; id++) {
    const button = page.locator(`[data-peek-player="${id}"]`);
    const cards = page.locator(`#seat-hand-${id} .playing-card`);
    const expected = await page.evaluate((id) => window.qa.hole(id), id);
    if ((await button.getAttribute('aria-pressed')) === 'true') {
      await button.click();
      await expect(cards).toHaveCount(0);
    }
    const othersBefore = await page
      .locator(`.seat:not(.seat-${id}) .playing-card`)
      .evaluateAll((elements) => elements.map((e) => e.getAttribute('aria-label')));
    await button.click();
    await expect(cards).toHaveCount(2);
    expect(
      await cards.evaluateAll((elements) => elements.map((e) => e.getAttribute('aria-label'))),
    ).toEqual(expected);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toBeFocused();
    await expect(page.locator('dialog[open], #hands-dialog')).toHaveCount(0);
    expect(
      await page
        .locator(`.seat:not(.seat-${id}) .playing-card`)
        .evaluateAll((elements) => elements.map((e) => e.getAttribute('aria-label'))),
    ).toEqual(othersBefore);
    if (state.players[id].folded) {
      await expect(page.locator(`.seat-${id}`)).toHaveClass(/folded/);
      await expect(page.locator(`#seat-hand-${id}`)).toHaveCSS('opacity', '1');
      await expect(page.locator(`.showdown-player[data-player="${id}"]`)).toHaveCount(0);
    }
    const after = await page.evaluate(() => window.noir.getState());
    expect(after.players.map((p) => p.stack)).toEqual(state.players.map((p) => p.stack));
    expect(after.pots).toEqual(state.pots);
    await button.click();
    await expect(cards).toHaveCount(0);
    await expect(button).toHaveAttribute('aria-pressed', 'false');
  }
  await expect(page.locator('.showdown-player')).toHaveCount(7);
});

test('fold-win holes reveal individually and clear on retry, next hand and reset', async ({
  page,
}) => {
  for (const count of [5, 6, 9]) {
    const before = await page.evaluate((n) => window.qa.foldWin(n), count);
    await expect(page.locator('.seat .playing-card')).toHaveCount(0);
    const id = count - 1;
    const expected = await page.evaluate((id) => window.qa.hole(id), id);
    await page.locator(`[data-peek-player="${id}"]`).click();
    await expect(page.locator('.seat .playing-card')).toHaveCount(2);
    expect(
      await page
        .locator(`#seat-hand-${id} .playing-card`)
        .evaluateAll((cards) => cards.map((c) => c.getAttribute('aria-label'))),
    ).toEqual(expected);
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await page.locator('#restart-hand-button').click();
    await page.evaluate(() => window.qa.stop());
    await expect(page.locator('.seat .playing-card, .seat-peek')).toHaveCount(0);
    expect((await page.evaluate(() => window.noir.getState())).hole).toEqual(before.hole);
    await page.evaluate(() => window.qa.foldRest());
    await expect(page.locator('.seat .playing-card')).toHaveCount(0);
    await page.locator(`[data-peek-player="${id}"]`).click();
    await page.locator('#next-button').click();
    await page.evaluate(() => window.qa.stop());
    await expect(page.locator('.seat .playing-card, .seat-peek')).toHaveCount(0);
    await page.evaluate(() => window.qa.foldRest());
    await expect(page.locator('.seat .playing-card')).toHaveCount(0);
  }
  await page.evaluate(() => window.qa.foldWin(9));
  await page.locator('[data-peek-player="6"]').click();
  await page.locator('#reset-button').click();
  await page.locator('#confirm-reset').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('.seat .playing-card, .seat-peek')).toHaveCount(0);
  await expect(page.locator('#stat-hands')).toHaveText('0');
});

test('fold continuation settles unequal all-ins once, then retry restores original hand', async ({
  page,
}) => {
  const before = await page.evaluate(() => window.qa.heroTurn(9, true));
  const wealth = before.players.reduce((sum, p) => sum + p.stack, 0) + before.pot;
  await page.locator('#fold-button').click();
  await page.evaluate(() => {
    window.qa.stop();
    window.qa.allinRest();
  });
  await expect(page.locator('#continue-deal-button')).toBeVisible();
  await page.locator('#continue-deal-button').evaluate((button) => {
    button.click();
    button.click();
  });
  await page.waitForFunction(() => window.noir.getState().phase === 'done');
  const done = await page.evaluate(() => window.noir.getState());
  expect(done.hand).toBe(before.hand);
  expect(done.board).toHaveLength(5);
  expect(done.pots.length).toBeGreaterThan(1);
  const potLogs = (await page.locator('#activity-list .log-result').allTextContents())
    .map((text) => /^(主池|边池 \d+) /.exec(text)?.[1])
    .filter(Boolean);
  expect(potLogs).toEqual(done.pots.map((pot) => pot.label));
  expect(done.players.reduce((sum, p) => sum + p.stack, 0)).toBe(wealth);
  await expect(page.locator('#stat-hands')).toHaveText('1');
  await assertBestHands(page, 8);
  await page.locator('#restart-hand-button').click();
  const retry = await page.evaluate(() => {
    window.qa.stop();
    return window.noir.getState();
  });
  expect(retry.hand).toBe(before.hand);
  expect(retry.hole).toEqual(before.hole);
  expect(retry.stack).toBe(before.stack);
  await expect(page.locator('#stat-hands')).toHaveText('0');
  await expect(page.locator('.showdown-player, .seat-peek')).toHaveCount(0);
  await expect(page.locator('#review-hand-button')).toBeHidden();
});

test('fast finish fills all five visible board cards after preflop, flop or turn fold-wins without changing awards', async ({
  page,
}) => {
  for (const street of [0, 1, 2]) {
    const before = await page.evaluate((s) => window.qa.foldFinished(s), street);
    expect(before.phase).toBe('done');
    expect(before.board).toHaveLength([0, 3, 4][street]);
    expect(before.canContinue).toBe(true);
    await expect(page.locator('#continue-deal-button')).toBeVisible();
    await page.locator('#continue-deal-button').evaluate((button) => {
      button.click();
      button.click();
    });
    const after = await page.evaluate(() => window.qa.state());
    expect(after.phase).toBe('done');
    expect(after.board).toHaveLength(5);
    expect(after.board.slice(0, before.board.length)).toEqual(before.board);
    expect(after.settlementBoard).toEqual(before.board);
    expect(after.practiceRunout).toBe(true);
    expect(after.canContinue).toBe(false);
    expect(after.players.map((p) => p.stack)).toEqual(before.players.map((p) => p.stack));
    expect(after.players.map((p) => p.botStats)).toEqual(before.players.map((p) => p.botStats));
    expect(after.pots).toEqual(before.pots);
    expect(after.uncalled).toEqual(before.uncalled);
    expect(after.result).toEqual(before.result);
    expect(after.wealth).toBe(30000);
    await expect(page.locator('#board .playing-card')).toHaveCount(5);
    await expect(page.locator('#board .board-slot')).toHaveCount(0);
    await expect(page.locator('#board-caption')).toContainText('练习补牌');
    await expect(page.locator('#result-banner')).toHaveCount(0);
    await expect(page.locator('.decision-strip')).toBeHidden();
    await assertWinnerIndicators(page);
    await expect(page.locator('#showdown-stage')).toBeHidden();
    await expect(page.locator('#stat-hands')).toHaveText('1');
    await expect(page.locator('#continue-deal-button')).toBeHidden();
    await page.locator('#restart-hand-button').click();
    const retry = await page.evaluate(() => {
      window.qa.stop();
      return window.noir.getState();
    });
    expect(retry.board).toHaveLength(0);
    expect(retry.practiceRunout).toBe(false);
    expect(retry.hole).toEqual(before.hole);
    await expect(page.locator('#stat-hands')).toHaveText('0');
    await expect(page.locator('#board .playing-card')).toHaveCount(0);
  }
});

test('review completes through real worker with facts and a conditional follow-up plan', async ({
  page,
}) => {
  // The real review worker runs on slower CI machines too.
  test.setTimeout(240000);
  await page.evaluate(() => window.qa.heroTurn());
  await page.locator('#fold-button').click();
  await page.evaluate(() => window.qa.stop());
  await page.locator('#continue-deal-button').click();
  await page.waitForFunction(() => window.noir.getState().phase === 'done');
  await expect(page.locator('#board .playing-card')).toHaveCount(5);
  await expect(page.locator('.decision-strip')).toBeHidden();
  await page.locator('#review-hand-button').click();
  await expect(page.locator('#review-dialog')).toBeVisible();
  await expect(page.locator('#review-dialog[data-analysis-status="done"]')).toBeVisible({
    timeout: 120000,
  });
  expect(await page.locator('#review-evidence li').count()).toBeGreaterThanOrEqual(4);
  if (
    !(await page
      .locator('#review-selected-status')
      .evaluate((el) => el.classList.contains('sound')))
  ) {
    await expect(page.locator('#review-practice-focus')).toBeVisible();
    await expect(page.locator('#review-coach-followup')).not.toBeEmpty();
  }
  await expect(page.locator('#review-coach-explanation')).not.toBeEmpty();
});

test('activity preserves chronological top-to-bottom order with page expansion at every width', async ({
  page,
}) => {
  for (const width of [320, 360, 390, 600, 768, 900, 901, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [6, 9]) {
      await page.evaluate((n) => {
        window.qa.river(n);
        window.qa.finish();
      }, count);
      const layout = await page.evaluate(() => {
        const list = document.querySelector('#activity-list');
        const items = [...list.children];
        const texts = items.map((el) => el.textContent);
        const rects = items.map((el, index) => {
          const rect = el.getBoundingClientRect();
          return { index, top: rect.top, left: rect.left };
        });
        const readingOrder = rects
          .sort((a, b) => (Math.abs(a.top - b.top) > 1 ? a.top - b.top : a.left - b.left))
          .map((rect) => rect.index);
        const rawTexts = items.map((item) => {
          const clone = item.cloneNode(true);
          clone
            .querySelectorAll('.activity-position, .activity-persona')
            .forEach((el) => el.remove());
          return clone.textContent.replace(/\s+/g, ' ').trim();
        });
        const milestones = [
          rawTexts.findIndex((text) => /^第 \d+ 手开始/.test(text)),
          rawTexts.findIndex((text) => text.includes('小盲') && text.includes('大盲')),
          rawTexts.findIndex((text) => text.startsWith('翻牌 ·')),
          rawTexts.findIndex((text) => text.startsWith('转牌 ·')),
          rawTexts.findIndex((text) => text.startsWith('河牌 ·')),
          rawTexts.indexOf(window.noir.getState().result.replace(/\s+/g, ' ').trim()),
        ];
        const board = document.querySelector('#board').getBoundingClientRect();
        const overlaps = [...document.querySelectorAll('.seat-peek')].some((el) => {
          const a = el.getBoundingClientRect();
          return (
            a.left < board.right &&
            a.right > board.left &&
            a.top < board.bottom &&
            a.bottom > board.top
          );
        });
        return {
          width: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          logCount: list.children.length,
          numbers: items.map((item) => item.value),
          actualLogs: window.qa.state().totalLogs,
          texts,
          milestones,
          readingOrder,
          scrollHeight: list.scrollHeight,
          clientHeight: list.clientHeight,
          overflow: getComputedStyle(list).overflowY,
          peekOverlaps: overlaps,
        };
      });
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
      expect(layout.logCount).toBe(layout.actualLogs);
      expect(layout.numbers).toEqual(Array.from({ length: layout.logCount }, (_, i) => i + 1));
      expect(layout.milestones[0]).toBe(0);
      for (let i = 1; i < layout.milestones.length; i++)
        expect(layout.milestones[i]).toBeGreaterThan(layout.milestones[i - 1]);
      expect(layout.readingOrder).toEqual(Array.from({ length: layout.logCount }, (_, i) => i));
      expect(layout.overflow).toBe('visible');
      expect(layout.scrollHeight - layout.clientHeight).toBeLessThanOrEqual(1);
      expect(layout.clientHeight).toBeGreaterThan(0);
      expect(layout.peekOverlaps).toBe(false);
      await page.locator('.seat-peek').first().click();
      await expect(page.locator('#activity-list li')).toHaveText(layout.texts);
    }
  }
});

test('activity shows actual assigned personas across actions and results without changing pending hand identities', async ({
  page,
}) => {
  await page.evaluate(() => window.qa.stop());
  await page.locator('#opponents-button').click();
  for (const [id, profile] of Object.entries({
    1: 'rook',
    2: 'owen',
    3: 'owen',
    4: 'rook',
  }))
    await page.locator(`[data-bot-seat="${id}"]`).selectOption(profile);
  await closeSettings(page);

  for (const count of [6, 9]) {
    await page.evaluate((n) => {
      window.qa.river(n);
      window.qa.finish();
    }, count);
    const list = page.locator('#activity-list');
    await expect(list.locator('.log-blind')).toHaveText(
      'Mia（大注强攻） SB 小盲 25 · Alex（范围纪律） BB 大盲 50',
    );
    for (const label of [
      'Mia（大注强攻）',
      'Alex（范围纪律）',
      'River（范围纪律）',
      'Kai（大注强攻）',
    ])
      await expect(list).toContainText(label);
    await expect(list).not.toContainText('Luna（');
    await expect(list).not.toContainText('你（');
    expect(
      await list.locator('li').evaluateAll((items) => items.map((item) => item.value)),
    ).toEqual(Array.from({ length: await list.locator('li').count() }, (_, i) => i + 1));
    const layout = await list.evaluate((el) => {
      const rects = [...el.children].map((item, index) => {
        const rect = item.getBoundingClientRect();
        return { index, left: rect.left, top: rect.top, fragments: item.getClientRects().length };
      });
      return {
        readingOrder: rects
          .sort((a, b) => (Math.abs(a.top - b.top) > 1 ? a.top - b.top : a.left - b.left))
          .map((item) => item.index),
        fragments: rects.map((item) => item.fragments),
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    expect(layout.readingOrder).toEqual(
      Array.from({ length: layout.fragments.length }, (_, i) => i),
    );
    expect(layout.fragments.every((count) => count === 1)).toBe(true);
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
  }

  await page.evaluate(() => window.qa.foldPotRefund());
  await expect(page.locator('#activity-list .log-result').last()).toContainText(
    'Alex（范围纪律） CO 获胜',
  );
  await expect(page.locator('#activity-list')).toContainText('Alex（范围纪律） CO 未被跟注的 75');
  await assertWinnerIndicators(page);
  await page.locator('#opponents-button').click();
  await page.locator('[data-bot-seat="2"]').selectOption('rook');
  await closeSettings(page);
  await page.locator('.seat-2 .seat-peek').click();
  await expect(page.locator('#activity-list')).toContainText('Alex（范围纪律） CO 获胜');
  await expect(page.locator('#activity-list')).not.toContainText('Alex（大注强攻）');

  await page.locator('#next-button').click();
  await page.evaluate(() => {
    window.qa.stop();
    window.qa.foldRest();
  });
  await expect(page.locator('#activity-list')).toContainText('Alex（大注强攻）');
  await expect(page.locator('#activity-list')).not.toContainText('Alex（范围纪律）');
});

test('bots wait for their contextual deadline, reuse it on scheduling and replan after a difficulty change', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  const waiting = await page.evaluate(() => {
    window.qa.heroTurn(9);
    document.querySelector('#call-button').click();
    return window.qa.thinking();
  });
  expect(waiting.delayMs).toBeGreaterThanOrEqual(BOT_THINK_LIMITS.minimum);
  expect(waiting.delayMs).toBeLessThanOrEqual(BOT_THINK_LIMITS.maximum);
  await expect(page.locator(`.seat-${waiting.actor}`)).toHaveClass(/thinking/);
  expect(await page.evaluate(() => window.qa.resumeBots())).toEqual(waiting);
  const live = await page.evaluate(() => window.noir.getState());
  expect(JSON.stringify(live)).not.toMatch(/thinking|closeness|acting|rawEquity|trace/);
  await page.clock.runFor(waiting.delayMs - 1);
  expect(await page.evaluate(() => window.qa.timingRecords())).toEqual([]);
  expect((await page.evaluate(() => window.qa.thinking())).actor).toBe(waiting.actor);
  await page.clock.runFor(2);
  const records = await page.evaluate(() => window.qa.timingRecords());
  expect(records).toHaveLength(1);
  expect(records[0].thinking.durationMs).toBe(waiting.delayMs);
  expect(records[0].thinking.waitedMs).toBeGreaterThanOrEqual(waiting.delayMs);
  expect(records[0].thinking.expedited).toBe(false);
  expect(records[0].thinking.model).toBe('policy-pacing-v3');
  expect(records[0].thinking.factors.requiredEquity).toBeGreaterThanOrEqual(0);
  const old = await page.evaluate(() => window.qa.thinking());
  const updated = await page.evaluate(() => {
    const input = document.querySelector('input[name="difficulty"][value="hard"]');
    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return window.qa.thinking();
  });
  expect(updated.actor).toBe(old.actor);
  expect(updated.startedAt).toBeGreaterThan(old.startedAt);
  await page.clock.runFor(updated.delayMs + 1);
  expect(await page.evaluate(() => window.qa.timingRecords())).toHaveLength(2);
  await page.evaluate(() => window.qa.stop());
});

test('reset during a thinking pause cancels the old action and leaves the new table untouched', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.evaluate(() => {
    window.qa.heroTurn(9);
    document.querySelector('#call-button').click();
  });
  await page.clock.runFor(500);
  await page.evaluate(() => {
    document.querySelector('#reset-button').click();
    document.querySelector('#confirm-reset').click();
    window.qa.stop();
  });
  const before = await page.evaluate(() => window.noir.getState());
  await page.clock.runFor(20000);
  expect(await page.evaluate(() => window.noir.getState())).toEqual(before);
  expect(await page.evaluate(() => window.qa.timingRecords())).toEqual([]);
});

test('fast finish consumes the pending bot plan immediately and retry cancels every old deadline', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  const waiting = await page.evaluate(() => {
    window.qa.heroTurn(9);
    document.querySelector('#fold-button').click();
    return window.qa.thinking();
  });
  await page.evaluate(() => document.querySelector('#continue-deal-button').click());
  await page.clock.runFor(1000);
  const settled = await page.evaluate(() => window.noir.getState());
  expect(settled.phase).toBe('done');
  expect(settled.board).toHaveLength(5);
  const records = await page.evaluate(() => window.qa.timingRecords());
  expect(records.length).toBeGreaterThan(0);
  expect(records[0].id).toBe(waiting.actor);
  expect(records[0].thinking.durationMs).toBe(waiting.delayMs);
  expect(records.every((r) => r.thinking.expedited)).toBe(true);
  await page.clock.runFor(20000);
  expect(await page.evaluate(() => window.noir.getState())).toEqual(settled);
  await page.evaluate(() => {
    document.querySelector('#restart-hand-button').click();
    window.qa.stop();
  });
  const restored = await page.evaluate(() => window.noir.getState());
  await page.clock.runFor(20000);
  expect(await page.evaluate(() => window.noir.getState())).toEqual(restored);
  expect(await page.evaluate(() => window.qa.timingRecords())).toEqual([]);
});

test('reset cancels queued continuation and table size applies on next deal', async ({ page }) => {
  await page.evaluate(() => window.qa.heroTurn(9));
  await page.locator('#fold-button').click();
  await page.evaluate(() => {
    window.qa.stop();
    document.querySelector('#continue-deal-button').click();
    document.querySelector('#reset-button').click();
    document.querySelector('#confirm-reset').click();
    window.qa.stop();
  });
  await expect(page.locator('#stat-hands')).toHaveText('0');
  await page.waitForTimeout(50); // Give a stale continuation a chance to run.
  expect((await page.evaluate(() => window.noir.getState())).players[0].folded).toBe(false);
  await page.evaluate(() => {
    window.qa.river(6);
    window.qa.finish();
  });
  await setPlayerCount(page, 5);
  await page.locator('#next-button').click();
  expect(
    (
      await page.evaluate(() => {
        window.qa.stop();
        return window.noir.getState();
      })
    ).playerCount,
  ).toBe(5);
  await page.locator('#opponents-button').click();
  await page
    .locator('.difficulty-option')
    .filter({ has: page.locator('input[value="hard"]') })
    .click();
  await expect(page.getByLabel('进阶', { exact: true })).toBeChecked();
});

test('first visit presents balanced opponents with sound enabled', async ({ page }) => {
  await expect(page.locator('#player-count')).toHaveValue('5');
  await expect(page.getByLabel('标准', { exact: true })).toBeChecked();
  await expect(page.locator('#opponents-summary')).toHaveText('均衡');
  await expect(page.locator('.seat-style-label')).toHaveText(Array(4).fill('均衡'));
  await expect(page.locator('#hint-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sound-button')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#opponents-button').click();
  await expect(page.locator('#sound-button')).toHaveAccessibleName('音效');
  await expect(page.locator('#music-button')).toHaveAccessibleName('背景音乐');
  await expect(page.locator('#sound-button')).toHaveAttribute('role', 'switch');
  await expect(page.locator('[data-profile-preview="balanced"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-bot-seat]')).toHaveCount(8);
  for (let id = 1; id <= 8; id++)
    await expect(page.locator(`[data-bot-seat="${id}"]`)).toHaveValue('balanced');
  await expect(page.locator('#emotion-mode')).toHaveValue('subtle');
  await closeSettings(page);

  await page.evaluate(() => localStorage.setItem('noir-table-v1', '{broken'));
  await page.reload();
  await page.waitForFunction(() => !!window.qa);
  await expect(page.locator('#player-count')).toHaveValue('5');
  await expect(page.getByLabel('标准', { exact: true })).toBeChecked();
  expect((await page.evaluate(() => window.noir.getState())).playerCount).toBe(5);
});

test('returning restores all saved options before the first fresh hand, including pending choices', async ({
  page,
}) => {
  await page.locator('#join-table-button').click();
  await expect(page.locator('.game-surface')).toHaveAttribute('data-entry-state', 'playing');
  await page.evaluate(() => window.qa.stop());
  await openSettings(page);
  await page.locator('#player-count').selectOption('9');
  await toggleHints(page);
  await page.locator('#sound-button').click();
  await page
    .locator('.difficulty-option')
    .filter({ has: page.locator('input[value="hard"]') })
    .click();
  await assignNamedLineup(page);
  await page.locator('#emotion-mode').selectOption('lively');
  await closeSettings(page);
  const previous = await page.evaluate(() => window.noir.getState());
  expect(previous.playerCount).toBe(5);
  expect(previous.players[1].botProfile).toBe('balanced');
  await expect(page.locator('#opponents-summary')).toHaveText('下手生效');

  await page.goto('about:blank');
  await page.goto('/');
  await page.waitForFunction(() => !!window.qa);
  await expect(page.locator('#player-count')).toHaveValue('9');
  await expect(page.getByLabel('进阶', { exact: true })).toBeChecked();
  await expect(page.locator('#hint-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sound-button')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#opponents-summary')).toHaveText('7 位风格对手');
  await expect(page.locator('#opponents-change-note')).toHaveCount(0);
  await expect(page.locator('#table-change-note')).toBeHidden();
  await expect(page.locator('#stat-hands')).toHaveText('0');
  const state = await page.evaluate(() => window.noir.getState());
  expect(state.playerCount).toBe(9);
  expect(state.emotionMode).toBe('lively');
  expect(state.players.slice(1).map((p) => p.botProfile)).toEqual([
    'rook',
    'owen',
    'vale',
    'jett',
    'mira',
    'nico',
    'iris',
    'balanced',
  ]);
  expect(state.hand).toBe(0);
  expect(state.phase).toBe('idle');
  expect(state.board).toEqual([]);
  expect(state.result).toBeNull();
  for (const player of state.players) expect(player.stack + player.bet).toBe(20000);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('noir-table-v1')))).toEqual({
    playerCount: 9,
    difficulty: 'hard',
    stakes: { smallBlind: 100, bigBlind: 200, startingStack: 20000, chipUnit: 100 },
    variant: 'holdem',
  });
  await page.locator('#opponents-button').click();
  await expect(page.locator('#emotion-mode')).toHaveValue('lively');
  await expect(page.locator('[data-bot-seat="8"]')).toHaveValue('balanced');
});

test('per-seat styles apply next hand, survive resize and refresh, and freeze on retry', async ({
  page,
}) => {
  await page.evaluate(() => window.qa.foldWin(6));
  await page.locator('#opponents-button').click();
  const assignments = { 1: 'rook', 2: 'owen', 3: 'rook', 4: 'jett', 5: 'rook', 8: 'owen' };
  for (const [id, style] of Object.entries(assignments))
    await page.locator(`[data-bot-seat="${id}"]`).selectOption(style);
  await page.locator('#emotion-mode').selectOption('lively');
  await closeSettings(page);
  await expect(page.locator('#opponents-summary')).toHaveText('下手生效');
  expect((await page.evaluate(() => window.noir.getState())).players[1].botProfile).toBe(
    'balanced',
  );
  await page.locator('#restart-hand-button').click();
  await page.evaluate(() => window.qa.stop());
  expect((await page.evaluate(() => window.noir.getState())).players[1].botProfile).toBe(
    'balanced',
  );
  await page.evaluate(() => window.qa.foldRest());
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  for (let id = 1; id < 6; id++)
    await expect(page.locator(`.seat-${id}`)).toHaveAttribute('data-profile', assignments[id]);
  expect((await page.evaluate(() => window.noir.getState())).emotionMode).toBe('lively');
  for (const count of [9, 5, 9]) {
    await page.evaluate(() => window.qa.foldRest());
    await setPlayerCount(page, count);
    await page.locator('#next-button').click();
    const state = await page.evaluate(() => {
      window.qa.stop();
      return window.noir.getState();
    });
    expect(state.playerCount).toBe(count);
    if (count === 9) expect(state.players[8].botProfile).toBe('owen');
  }
  await page.reload();
  await page.waitForFunction(() => !!window.qa);
  await expect(page.locator('#player-count')).toHaveValue('9');
  expect((await page.evaluate(() => window.noir.getState())).playerCount).toBe(9);
  expect((await page.evaluate(() => window.noir.getState())).players[1].botProfile).toBe('rook');
  await page.locator('#opponents-button').click();
  await expect(page.locator('[data-bot-seat="8"]')).toHaveValue('owen');
  await expect(page.locator('#opponents-dialog .settings-info')).toContainText('训练风格');
  await expect(page.locator('#opponents-dialog .settings-info')).toContainText('策略倾向');
});

test('nine-seat style assignment shows every persona at all sizes and executes the selected policies', async ({
  page,
}) => {
  const assignments = {
    1: 'rook',
    2: 'owen',
    3: 'vale',
    4: 'jett',
    5: 'mira',
    6: 'nico',
    7: 'iris',
    8: 'balanced',
  };
  // Seat tags are the two-character Chinese short names.
  const labels = ['强攻', '纪律', '诱导', '宽松', '施压', '控池', '后位', '均衡'];
  await page.evaluate(() => window.qa.foldWin(9));
  await page.locator('#opponents-button').click();
  await assignNamedLineup(page);
  await page.locator('#emotion-mode').selectOption('off');
  await expect(
    page.locator('.opponent-current-style, .opponent-observed, .opponent-mood-reason'),
  ).toHaveCount(0);
  expect((await page.evaluate(() => window.noir.getState())).players[8].botProfile).toBe(
    'balanced',
  );
  await closeSettings(page);
  await openSettings(page);
  await expect(page.locator('#opponents-change-note')).toHaveCount(0);
  await page.locator('#opponents-dialog .close-dialog').click();
  await expect(page.locator('.seat-8 .seat-style-label')).toHaveText('均衡');
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('#opponents-change-note')).toHaveCount(0);
  for (const width of [320, 390, 768, 1115, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (let id = 1; id <= 8; id++) {
      const label = page.locator(`.seat-${id} .seat-style-label`);
      await expect(label).toBeVisible();
      await expect(label).toHaveText(labels[id - 1]);
      await expect(label).toHaveAttribute('data-style-profile', assignments[id]);
      const fits = await label.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.left >= 0 &&
          r.right <= innerWidth &&
          (el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).textOverflow === 'ellipsis')
        );
      });
      expect(fits, `style label at ${width}px, seat ${id}`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  const traces = await page.evaluate(() => window.qa.finishWithProfiles());
  const catalog = await page.evaluate(
    async () => (await import('/src/engine/bot-profiles.js')).BOT_PROFILES,
  );
  for (let id = 1; id <= 8; id++) {
    const actions = traces.filter((r) => r.id === id);
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      expect(action.profile).toBe(assignments[id]);
      const axes = catalog.find((p) => p.id === assignments[id]).axes;
      expect(action.baseAxes).toEqual(axes);
      expect(action.axes).toEqual(axes);
    }
  }
  await page.locator('#restart-hand-button').click();
  await page.evaluate(() => window.qa.stop());
  for (let id = 1; id <= 8; id++)
    await expect(page.locator(`.seat-${id} .seat-style-label`)).toHaveText(labels[id - 1]);
  for (const count of [8, 9]) {
    await page.evaluate((n) => {
      window.qa.heroTurn(n);
      while (window.noir.getState().phase !== 'done') {
        window.qa.allinRest();
        window.qa.finish();
      }
    }, count);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const crowded = await page.evaluate(() => {
        const overlap = (a, b) =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return [...document.querySelectorAll('.seat')].some((seat) =>
          [...seat.querySelectorAll('.seat-action, .hand-rank')].some((label) =>
            [...document.querySelectorAll('.seat .playing-card')].some(
              (card) =>
                !seat.contains(card) &&
                overlap(label.getBoundingClientRect(), card.getBoundingClientRect()),
            ),
          ),
        );
      });
      expect(crowded).toBe(false);
    }
  }
});

test('all named portraits preview immediately, follow saved styles next hand and stay frozen on retry', async ({
  page,
}) => {
  test.setTimeout(240000);
  const profiles = ['rook', 'owen', 'vale', 'jett', 'mira', 'nico', 'iris', 'rook'];
  await setPlayerCount(page, 9);
  await page.evaluate(() => window.qa.foldWin(9));
  await page.locator('#opponents-button').click();
  await expect(page.locator('#profile-cards img')).toHaveCount(7);
  await expect
    .poll(() =>
      page
        .locator('#profile-cards img')
        .evaluateAll((images) =>
          images.every((image) => image.complete && image.naturalWidth > 0 && !image.hidden),
        ),
    )
    .toBe(true);
  await expect(page.locator('#profile-cards')).toContainText('大注强攻');
  await expect(page.locator('#profile-cards')).not.toContainText('谈老板');
  await assignNamedLineup(page);
  await page.locator('[data-bot-seat="8"]').selectOption('rook');
  const firstDraft = page.locator('[data-opponent-row="1"] .opponent-portrait');
  await expect(firstDraft.locator('img')).toHaveAttribute('data-portrait-profile', 'rook');
  await page.locator('[data-bot-seat="1"]').focus();
  await page.locator('[data-bot-seat="1"]').selectOption('rook');
  await expect(firstDraft.locator('img')).toHaveAttribute('data-portrait-profile', 'rook');
  await expect(page.locator('[data-bot-seat="1"]')).toBeFocused();
  await page.locator('[data-profile-preview="rook"]').click();
  await expect(page.locator('#profile-detail')).toBeVisible();
  await expect(page.locator('#profile-detail img')).toHaveAttribute(
    'data-portrait-profile',
    'rook',
  );
  await expect(page.locator('#profile-detail .profile-photo-credit')).toHaveCount(0);
  await expect(page.locator('#profile-detail .character-section')).toHaveCount(5);
  if (await page.locator('[data-close-profile-detail]').isVisible())
    await page.locator('[data-close-profile-detail]').click();
  await page.locator('[data-bot-seat="1"]').selectOption('rook');
  await closeSettings(page);
  await expect(page.locator('#seats .persona-portrait')).toHaveCount(0);
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('#seats .persona-portrait')).toHaveCount(8);
  await expect
    .poll(() =>
      page
        .locator('#seats .persona-portrait')
        .evaluateAll((images) =>
          images.every((image) => image.complete && image.naturalWidth > 0 && !image.hidden),
        ),
    )
    .toBe(true);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (let id = 1; id <= 8; id++) {
      await expect(page.locator(`.seat-${id} .persona-portrait`)).toHaveAttribute(
        'data-portrait-profile',
        profiles[id - 1],
      );
      await expect(page.locator(`.seat-${id} .persona-portrait`)).toBeVisible();
      const fits = await page.locator(`.seat-${id} .avatar`).evaluate((avatar) => {
        const a = avatar.getBoundingClientRect(),
          p = avatar.closest('.seat-profile').getBoundingClientRect(),
          arena = document.querySelector('#arena'),
          scale = arena.getBoundingClientRect().width / arena.offsetWidth;
        return (
          a.width >= 18 * scale - 0.5 &&
          a.height >= 18 * scale - 0.5 &&
          a.left >= p.left &&
          a.right <= p.right &&
          a.top >= p.top &&
          a.bottom <= p.bottom &&
          p.left >= 0 &&
          p.right <= innerWidth
        );
      });
      expect(fits).toBe(true);
    }
  }
  await page.locator('#opponents-button').click();
  for (let id = 2; id <= 8; id++)
    await page.locator(`[data-bot-seat="${id}"]`).selectOption('owen');
  await closeSettings(page);
  for (const width of [320, 390, 700, 768, 901, 1000, 1150, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const count of [5, 6, 7, 8, 9]) {
      await page.evaluate(
        (count) =>
          window.qa.scene('2h 3h', 'Ks Kh 9s 7c 6d', {
            count,
            totals: Array(count).fill(5000),
            otherHoles: { 1: 'Kc Kd' },
          }),
        count,
      );
      await expect(page.locator('.seat-1 .seat-stack')).toHaveText(compactChips(count * 5000));
      await expect(page.locator('#seats .persona-portrait')).toHaveCount(count - 1);
      const readable = await page.locator('.seat-profile').evaluateAll((profiles) => {
        const arena = document.querySelector('#arena'),
          scale = arena.getBoundingClientRect().width / arena.offsetWidth;
        const overlaps = (a, b) =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return profiles.every((profile) => {
          const avatar = profile.querySelector('.avatar').getBoundingClientRect(),
            eye = profile.querySelector('.seat-peek').getBoundingClientRect(),
            bounds = profile.getBoundingClientRect(),
            range = document.createRange();
          range.selectNodeContents(profile.querySelector('.seat-stack'));
          const text = range.getBoundingClientRect();
          const label = profile.querySelector('.seat-style-label').getBoundingClientRect();
          return (
            avatar.width >= 18 * scale - 0.5 &&
            avatar.height >= 18 * scale - 0.5 &&
            text.left >= bounds.left &&
            text.right <= bounds.right &&
            bounds.left >= 0 &&
            bounds.right <= innerWidth &&
            label.left >= bounds.left &&
            label.right <= bounds.right &&
            !overlaps(text, avatar) &&
            !overlaps(text, eye)
          );
        });
      });
      expect(readable, `portraits at ${width}px with ${count} players`).toBe(true);
    }
  }
  await page.locator('#opponents-button').click();
  await page.locator('[data-bot-seat="1"]').selectOption('balanced');
  await expect(firstDraft.locator('img')).toHaveCount(0);
  await closeSettings(page);
  await expect(page.locator('.seat-1 .persona-portrait')).toHaveAttribute(
    'data-portrait-profile',
    'rook',
  );
  await page.evaluate(() => window.qa.foldRest());
  await page.locator('#restart-hand-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('.seat-1 .persona-portrait')).toHaveAttribute(
    'data-portrait-profile',
    'rook',
  );
  await page.evaluate(() => window.qa.foldRest());
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('.seat-1 .persona-portrait')).toHaveCount(0);
  await page.reload();
  await page.waitForFunction(() => !!window.qa);
  await page.evaluate(() => window.qa.stop());
  await expect(page.locator('#seats .persona-portrait')).toHaveCount(7);
  await expect(page.locator('.seat-1 .persona-portrait')).toHaveCount(0);
});

test('a failed portrait keeps its initial and selection controls intact, and another style still loads', async ({
  page,
}) => {
  await page.route('**/portraits/rook.jpg', (route) => route.abort());
  await page.locator('#opponents-button').click();
  const card = page.locator('[data-profile-preview="rook"]');
  await expect(card.locator('img')).toBeHidden();
  await expect(card.locator('.portrait-fallback')).toBeVisible();
  await expect(card.locator('.portrait-fallback')).toHaveText('大');
  await page.locator('[data-bot-seat="1"]').focus();
  await page.locator('[data-bot-seat="1"]').selectOption('rook');
  const avatar = page.locator('[data-opponent-row="1"] .opponent-portrait');
  await expect(avatar.locator('img')).toBeHidden();
  await expect(avatar.locator('.portrait-fallback')).toHaveText('M');
  const before = await avatar.boundingBox();
  await page.locator('[data-bot-seat="1"]').selectOption('owen');
  await expect
    .poll(() => avatar.locator('img').evaluate((image) => image.complete && image.naturalWidth > 0))
    .toBe(true);
  await expect(avatar.locator('img')).toBeVisible();
  const after = await avatar.boundingBox();
  expect(after.width).toBe(before.width);
  expect(after.height).toBe(before.height);
  await expect(page.locator('[data-bot-seat="1"]')).toBeFocused();
});

test('configured bots use the fast-deal path and observed samples roll back on retry', async ({
  page,
}) => {
  await page.evaluate(() => window.qa.foldWin(6));
  await page.locator('#opponents-button').click();
  for (let id = 1; id < 6; id++) await page.locator(`[data-bot-seat="${id}"]`).selectOption('rook');
  await closeSettings(page);
  await page.evaluate(() => window.qa.heroTurn(6));
  await page.locator('#fold-button').click();
  await page.evaluate(() => window.qa.stop());
  await page.locator('#continue-deal-button').click();
  await page.waitForFunction(() => window.noir.getState().phase === 'done');
  const state = await page.evaluate(() => window.noir.getState());
  for (const p of state.players.slice(1)) {
    expect(p.botProfile).toBe('rook');
    expect(p.botStats.hands).toBe(1);
    expect(p.botStats.pfr).toBeLessThanOrEqual(p.botStats.vpip);
    expect(p.botStats.vpip).toBeLessThanOrEqual(p.botStats.hands);
  }
  await page.locator('#restart-hand-button').click();
  const retry = await page.evaluate(() => {
    window.qa.stop();
    return window.noir.getState();
  });
  for (const p of retry.players.slice(1)) {
    expect(p.botProfile).toBe('rook');
    expect(p.botStats.hands).toBe(0);
  }
});

test('loss simulation remains available while redundant seat explanations are removed', async ({
  page,
}) => {
  await page.evaluate(() =>
    window.qa.scene('As Ah', 'Ac 2h 3d 4c 8s', {
      totals: [5000, 5000, 50, 50, 50, 50],
      folded: [2, 3, 4, 5],
      otherHoles: { 1: 'Ks Kd' },
    }),
  );
  await expect(page.locator('.seat-1')).toHaveAttribute('data-mood', 'frustrated');
  await page.locator('#opponents-button').click();
  expect((await page.evaluate(() => window.noir.getState())).players[1].mood).toBe('frustrated');
  await expect(page.locator('#opponent-roster')).not.toContainText('急于追回');
  await expect(
    page.locator('.opponent-current-style, .opponent-observed, .opponent-mood-reason'),
  ).toHaveCount(0);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page
      .locator('#opponents-dialog')
      .evaluate((d) => d.scrollWidth - d.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
  await page.locator('#emotion-mode').selectOption('off');
  await closeSettings(page);
  await page.locator('#next-button').click();
  const state = await page.evaluate(() => {
    window.qa.stop();
    return window.noir.getState();
  });
  expect(state.emotionMode).toBe('off');
  for (const p of state.players.slice(1)) expect(p.mood).toBe('steady');
});

test('A7 review separates steal, 3bet and 4bet; opponents expose actual decisions after settlement', async ({
  page,
}) => {
  test.setTimeout(240000);
  await page.evaluate(() => window.qa.reviewLine());
  await page.locator('#review-hand-button').click();
  await expect(page.locator('#review-dialog[data-analysis-status="done"]')).toBeVisible({
    timeout: 120000,
  });
  await page.locator('#review-timeline [data-review-index="0"]').click();
  await expect(page.locator('#review-coach-explanation')).toContainText(/开池|偷盲/);
  await expect(page.locator('#review-selected-status')).not.toHaveText('2-bet 开池至 150');
  await expect(page.locator('#review-routes, #review-advanced')).toHaveCount(0);
  await page.locator('#review-timeline [data-review-index="1"]').click();
  await expect(page.locator('#review-coach-explanation')).toContainText('3-bet');
  await page.locator('#review-timeline [data-review-index="2"]').click();
  await expect(page.locator('#review-coach-explanation')).toContainText('1.8K');
  await page.locator('#review-opponents-tab').click();
  await expect(page.locator('#review-hero-panel')).toBeHidden();
  await expect(page.locator('#review-opponent-detail .review-cards .playing-card')).toHaveCount(5);
  await expect(page.locator('#review-opponent-detail .review-explanation')).not.toBeEmpty();
  await expect(page.locator('#review-opponent-detail .opponent-metrics')).toHaveCount(0);
  await expect(page.locator('#review-opponent-detail .review-explanation')).not.toContainText(
    /它|EV|模型|模拟器|抽样/,
  );
  await expect(
    page.locator('#review-opponent-detail .review-choice, .opponent-warning'),
  ).toHaveCount(0);
  await page.locator('#review-opponent-filter').selectOption('1');
  expect(
    await page.locator('#review-opponents .review-timeline .review-step').count(),
  ).toBeGreaterThan(0);
  await expect(page.locator('#review-opponents .review-timeline')).toContainText('Mia');
  await expect(page.locator('#review-opponents .review-timeline')).not.toContainText('Alex');
  const filteredNumbers = await page
    .locator('#review-opponents .review-step-number')
    .allTextContents();
  expect(filteredNumbers).toEqual(filteredNumbers.map((_, index) => String(index + 1)));
  await page.locator('#review-hero-tab').click();
  await expect(page.locator('#review-coach-explanation')).toContainText('1.8K');
  const layout = await page.evaluate(() => {
    const d = document.querySelector('#review-dialog');
    return { width: d.clientWidth, scroll: d.scrollWidth };
  });
  expect(layout.scroll).toBeLessThanOrEqual(layout.width + 1);
});

test('review timelines hint at later decisions and keep late selections in place', async ({
  page,
}) => {
  // Allow three real simulations on shared CI hardware without reducing
  // the sampling or dropping the decision and scrolling assertions; each
  // analysis may take up to its 60s wait there.
  test.setTimeout(240000);
  for (const width of [320, 390, 1280]) {
    // Portrait rows show half of the next card; landscape stacks the
    // decisions in the side list beside the detail.
    const landscape = width > 900;
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.qa.reviewLine());
    await page.locator('#review-hand-button').click();
    await expect(page.locator('#review-dialog[data-analysis-status="done"]')).toBeVisible({
      timeout: 120000,
    });
    {
      const heroTimeline = page.locator('#review-timeline');
      const heroIndex = (await heroTimeline.locator('.review-step').count()) - 1;
      await heroTimeline.evaluate((timeline, landscape) => {
        const item = timeline.lastElementChild.getBoundingClientRect(),
          box = timeline.getBoundingClientRect();
        if (landscape) timeline.scrollTop += item.top - box.top - 2;
        else timeline.scrollLeft += item.left - box.left - 2;
      }, landscape);
      const before = await heroTimeline.evaluate((el) => ({
        left: el.scrollLeft,
        top: el.scrollTop,
      }));
      if (landscape) expect(before.left).toBe(0);
      else expect(before.left).toBeGreaterThan(0);
      await heroTimeline.locator(`[data-review-index="${heroIndex}"]`).click();
      await expect(heroTimeline.locator('[aria-current="step"]')).toHaveAttribute(
        'data-review-index',
        String(heroIndex),
      );
      const after = await heroTimeline.evaluate((el) => ({
        left: el.scrollLeft,
        top: el.scrollTop,
      }));
      expect(Math.abs(after.left - before.left)).toBeLessThan(1.1);
      expect(Math.abs(after.top - before.top)).toBeLessThan(1.1);
    }
    await page.locator('#review-opponents-tab').click();
    const timeline = page.locator('#review-opponents .review-timeline');
    if (landscape) {
      const column = await timeline.evaluate((el) => {
        const [first, second] = [...el.children].map((child) => child.getBoundingClientRect());
        return {
          sameLeft: Math.abs(first.left - second.left) < 1,
          below: second.top >= first.bottom - 1,
          row: el.scrollWidth > el.clientWidth + 1,
        };
      });
      expect(column).toEqual({ sameLeft: true, below: true, row: false });
    } else {
      const preview = await timeline.evaluate((el) => {
        const third = el.children[2].getBoundingClientRect();
        return (el.getBoundingClientRect().right - third.left - 2) / third.width;
      });
      expect(preview).toBeGreaterThan(0.45);
      expect(preview).toBeLessThan(0.55);
    }
    await timeline.evaluate((el, landscape) => {
      const item = el.children[5].getBoundingClientRect(),
        bounds = el.getBoundingClientRect();
      if (landscape) el.scrollTop += item.top - bounds.top - 2;
      else el.scrollLeft += item.left - bounds.left - 2;
    }, landscape);
    const before = await timeline.evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));
    if (!landscape) expect(before.left).toBeGreaterThan(0);
    const lateCard = timeline.locator('[data-opponent-index="5"]');
    const heading = await lateCard.locator('small').innerText();
    await lateCard.click();
    await expect(lateCard).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('#review-opponent-detail .review-detail-header h3')).toHaveText(
      heading,
    );
    await expect(lateCard).toBeFocused();
    await page.keyboard.press('Enter');
    const after = await timeline.evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));
    expect(Math.abs(after.left - before.left)).toBeLessThan(1.1);
    expect(Math.abs(after.top - before.top)).toBeLessThan(1.1);
    await timeline.locator('[data-opponent-index="4"]').click();
    await expect(page.locator('[data-opponent-nav]')).toHaveCount(0);
    await expect(timeline.locator('[aria-current="step"]')).toHaveAttribute(
      'data-opponent-index',
      '4',
    );
    if (!landscape) expect(await timeline.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await page.locator('#review-opponent-filter').selectOption('1');
    await expect(timeline.locator('.review-step').first()).toHaveAttribute('aria-current', 'step');
    await expect(timeline).toContainText('Mia');
    expect(await timeline.evaluate((el) => el.scrollLeft + el.scrollTop)).toBe(0);
    await page.locator('#review-opponent-filter').selectOption('all');
    expect(await timeline.evaluate((el) => el.scrollLeft + el.scrollTop)).toBe(0);
    await page.locator('#review-dialog .icon-button.close-dialog').click();
  }
});

test('fast finish records opponents while live public state never exposes private policy trace', async ({
  page,
}) => {
  await page.evaluate(() => window.qa.heroTurn());
  const live = await page.evaluate(() => JSON.stringify(window.noir.getState()));
  expect(live).not.toContain('rawEquity');
  expect(live).not.toContain('botDecisions');
  await page.locator('#fold-button').click();
  await page.evaluate(() => window.qa.stop());
  await page.locator('#continue-deal-button').click();
  await page.waitForFunction(() => window.noir.getState().phase === 'done');
  await page.locator('#review-hand-button').click();
  await page.locator('#review-opponents-tab').click();
  await expect(page.locator('#review-opponents .review-step').first()).toBeVisible();
  await expect(page.locator('#review-opponent-detail .review-explanation')).not.toBeEmpty();
  await expect(
    page.locator('#review-opponent-detail .review-cards').first().locator('.playing-card'),
  ).toHaveCount(2);
});

test('training style assignments persist and opponent review filters include assigned player names', async ({
  page,
}) => {
  test.setTimeout(240000);
  await page.evaluate(() => window.qa.foldWin(9));
  await page.locator('#opponents-button').click();
  for (const [seat, profile] of [
    [1, 'rook'],
    [2, 'owen'],
    [3, 'jett'],
  ])
    await page.locator(`[data-bot-seat="${seat}"]`).selectOption(profile);
  await expect(page.locator('#profile-cards .profile-card')).toHaveCount(8);
  for (const [profile, name] of [
    ['jett', '宽松取值'],
    ['owen', '范围纪律'],
    ['rook', '大注强攻'],
  ]) {
    const choice = page.locator(`[data-profile-preview="${profile}"]`);
    await expect(choice.locator('strong')).toHaveText(name);
    await choice.click();
    await expect(page.locator('.profile-detail-heading h3')).toHaveText(name);
    // Phones cover the selector with the detail; its close control can appear
    // a moment after the heading on a slow runner, so wait briefly for it.
    const close = page.locator('[data-close-profile-detail]');
    if (
      await close.waitFor({ state: 'visible', timeout: 1500 }).then(
        () => true,
        () => false,
      )
    ) {
      await close.click();
      await expect(close).toBeHidden();
    }
  }
  await closeSettings(page);
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  const state = await page.evaluate(() => window.noir.getState());
  expect(state.players[1].botProfile).toBe('rook');
  expect(state.players[2].botProfile).toBe('owen');
  expect(state.players[3].botProfile).toBe('jett');
  await page.evaluate(() => window.qa.reviewLine());
  await page.locator('#review-hand-button').click();
  // Assignment and opponent labels render immediately, independently of the
  // asynchronous Hero analysis exercised by the dedicated coaching tests.
  await expect(page.locator('#review-dialog')).toBeVisible();
  await page.locator('#review-timeline [data-review-index="0"]').click();
  await expect(page.locator('#review-advanced, #review-simulation')).toHaveCount(0);
  await page.locator('#review-opponents-tab').click();
  const options = await page.locator('#review-opponent-filter option').allTextContents();
  expect(options.some((name) => /Mia.*大注强攻/.test(name))).toBe(true);
});
