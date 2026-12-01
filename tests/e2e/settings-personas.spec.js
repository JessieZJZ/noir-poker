import { test, expect } from '@playwright/test';
import { openSettings, closeSettings } from './settings-helpers.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!window.qa);
  await page.evaluate(() => {
    window.qa.stop();
    return document.fonts.ready;
  });
});

test('settings group useful information and keep difficulty, emotion, personas and seats separate without narrow-screen overlap', async ({
  page,
}) => {
  await page.evaluate(() => window.qa.foldWin(9));
  for (const width of [320, 390, 700, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await openSettings(page);
    const info = page.locator('.settings-info');
    await expect(info).toContainText('难度立即生效');
    await expect(info).toContainText('下一手生效');
    await expect(info).toContainText('策略倾向');
    await expect(info).toContainText('合法动作优先于所选风格');
    await expect(info).not.toContainText('真人');
    await expect(page.locator('.difficulty-module #difficulty')).toHaveCount(1);
    await expect(page.locator('.emotion-module #emotion-mode')).toHaveCount(1);
    await expect(page.locator('.personas-module #profile-stage')).toHaveCount(1);
    await expect(page.locator('.seats-module #opponent-roster')).toHaveCount(1);
    await expect(
      page.locator('.opponent-current-style, .opponent-observed, .opponent-mood-reason'),
    ).toHaveCount(0);
    await expect(page.locator('#opponent-roster')).not.toContainText(
      /VPIP|PFR|本手实际风格|急于追回|单手净损失/,
    );
    const issues = await page.evaluate(() => {
      const difficulty = document.querySelector('.difficulty-module'),
        emotion = document.querySelector('.emotion-module');
      const issues = [];
      if (!(difficulty.compareDocumentPosition(emotion) & Node.DOCUMENT_POSITION_FOLLOWING))
        issues.push('emotion is before difficulty');
      if (difficulty.nextElementSibling !== emotion)
        issues.push('another module interrupts difficulty and emotion');
      if (difficulty.getBoundingClientRect().bottom > emotion.getBoundingClientRect().top + 1)
        issues.push('difficulty and emotion overlap');
      const dialog = document.querySelector('#opponents-dialog');
      if (dialog.scrollWidth > dialog.clientWidth + 1)
        issues.push('settings overflow horizontally');
      for (const row of document.querySelectorAll('.opponent-row')) {
        const box = row.getBoundingClientRect(),
          portrait = row.querySelector('.opponent-portrait').getBoundingClientRect(),
          title = row.querySelector('.opponent-row-person strong').getBoundingClientRect(),
          seat = row.querySelector('.opponent-seat-label').getBoundingClientRect(),
          select = row.querySelector('select').getBoundingClientRect();
        if (portrait.right > title.left + 1) issues.push('portrait covers seat name');
        if (
          seat.left < title.right &&
          seat.right > title.left &&
          seat.top < title.bottom &&
          seat.bottom > title.top
        )
          issues.push('seat number covers seat name');
        if (title.right > box.right || title.left < box.left) issues.push('seat name escapes card');
        if (select.top < Math.max(title.bottom, portrait.bottom))
          issues.push('seat selector covers identity');
        if (select.left < box.left || select.right > box.right)
          issues.push('selector escapes card');
      }
      return issues;
    });
    expect(issues, `settings geometry at ${width}px`).toEqual([]);
    if (width === 390)
      await page
        .locator('#opponents-dialog')
        .screenshot({ path: test.info().outputPath('mobile-settings-modules.png') });
    await closeSettings(page);
  }
});

test('general and table settings stack titled full-width rows with right-aligned controls', async ({
  page,
}) => {
  for (const [width, height] of [
    [320, 640],
    [393, 759],
    [768, 1024],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width, height });
    await openSettings(page);
    for (const module of ['.general-settings', '.table-preferences']) {
      const layout = await page.evaluate((selector) => {
        const section = document.querySelector(`#opponents-dialog ${selector}`);
        const box = (element) => element.getBoundingClientRect();
        const style = getComputedStyle(section);
        const content = {
          left:
            box(section).left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
          right:
            box(section).right -
            parseFloat(style.borderRightWidth) -
            parseFloat(style.paddingRight),
        };
        const title = box(section.querySelector(':scope > h3'));
        const rows = [...section.querySelectorAll(':scope > .settings-row')].filter(
          (row) => box(row).height > 0,
        );
        const issues = [];
        rows.forEach((row, index) => {
          const rect = box(row);
          const name = row.textContent.trim().slice(0, 8);
          if (rect.top < title.bottom) issues.push(`${name}: beside or above the title`);
          if (Math.abs(rect.left - content.left) > 1 || Math.abs(rect.right - content.right) > 1)
            issues.push(`${name}: does not span the module`);
          if (Math.abs(rect.left - title.left) > 1) issues.push(`${name}: not under the title`);
          if (index && rect.top < box(rows[index - 1]).bottom - 0.5)
            issues.push(`${name}: not below the previous row`);
          const control = box(row.lastElementChild);
          if (Math.abs(control.right - rect.right) > 1)
            issues.push(`${name}: control not at the right`);
        });
        const labels = rows.map((row) => {
          const label = row.firstElementChild;
          return getComputedStyle(label.matches('div') ? label.firstElementChild : label).fontSize;
        });
        if (new Set(labels).size !== 1) issues.push(`labels differ in size: ${labels.join(', ')}`);
        // The small blind field starts where the player-count select does and
        // shares its height, as do every value's 15px text sizes.
        const blinds = section.querySelector('.blind-setting-values');
        if (blinds) {
          const select = box(section.querySelector('#player-count'));
          const field = box(section.querySelector('#small-blind-button'));
          if (Math.abs(field.left - select.left) > 1)
            issues.push('small blind not under the select');
          if (Math.abs(field.height - select.height) > 0.5)
            issues.push('small blind field and select heights differ');
          const sizes = [
            section.querySelector('#small-blind-button'),
            section.querySelector('.dropdown-control:has(#player-count) .dropdown-trigger') ??
              section.querySelector('#player-count'),
          ].map((el) => getComputedStyle(el).fontSize);
          if (sizes[0] !== sizes[1]) issues.push(`value text sizes differ: ${sizes.join(', ')}`);
        }
        return { rows: rows.length, issues };
      }, module);
      expect(layout.rows, `${module} at ${width}px`).toBeGreaterThan(1);
      expect(layout.issues, `${module} at ${width}px`).toEqual([]);
    }
    await closeSettings(page);
  }
});

test('seat cards stay two per row down to 340px phones and stack only at 320px', async ({
  page,
}) => {
  for (const [width, columns] of [
    [320, 1],
    [340, 2],
    [375, 2],
    [414, 2],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    await openSettings(page);
    const layout = await page.evaluate(() => {
      const roster = document.querySelector('#opponent-roster');
      const overflow = [...roster.children].some((row) =>
        [...row.querySelectorAll('*')].some((element) => {
          const box = element.getBoundingClientRect(),
            card = row.getBoundingClientRect();
          return box.width && (box.right > card.right + 0.5 || box.left < card.left - 0.5);
        }),
      );
      return {
        columns: getComputedStyle(roster).gridTemplateColumns.split(' ').length,
        overflow,
      };
    });
    expect(layout, `${width}px`).toEqual({ columns, overflow: false });
    await closeSettings(page);
  }
});

test('settings usage information follows the parameter comparison and remains readable without expanding anything', async ({
  page,
}) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await openSettings(page);
    const info = page.locator('.settings-info');
    const comparison = page.locator('.profile-comparison');
    await expect(comparison).not.toHaveAttribute('open');
    expect(await comparison.evaluate((el) => el.nextElementSibling.matches('.settings-info'))).toBe(
      true,
    );
    await expect(info.locator('summary, details')).toHaveCount(0);
    await expect(info).toContainText('设置自动保存');
    await expect(info).toContainText('当前手与重打保持原设置');
    await info.locator('.persona-notice h4').scrollIntoViewIfNeeded();
    await expect(info.locator('.persona-notice h4')).toHaveText('关于训练风格');
    await expect(info.locator('.persona-notice p')).toBeVisible();
    await expect(info.locator('a[href^="https://"]')).toHaveCount(0);
    await expect(page.locator('#save-opponents')).toHaveCount(0);
    await closeSettings(page);
  }
});

test('style assignments, mixed lineups and emotions automatically persist while previews and retries preserve the hand', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const original = await page.evaluate(() => window.qa.foldWin(6));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('noir-opponents-v1')));
  await openSettings(page);
  await page.locator('[data-bot-seat="1"]').selectOption('rook');
  expect((await saved()).assignments['1']).toBe('rook');
  await expect(page.locator('#opponents-dialog')).toBeVisible();
  await page.locator('#emotion-mode').selectOption('lively');
  expect((await saved()).emotionMode).toBe('lively');
  await expect(page.locator('#opponents-save-note')).toContainText('已自动保存');
  await page.locator('#mix-opponents').click();
  const mixed = await saved();
  expect(mixed.mixed).toBe(true);
  // Every seated opponent, including a manual choice, gets a distinct style.
  expect(mixed.mixedSeats).toEqual([1, 2, 3, 4, 5]);
  const automatic = mixed.mixedSeats.map((id) => mixed.assignments[id]);
  expect(new Set(automatic).size).toBe(5);
  expect(
    automatic.every((id) => ['rook', 'jett', 'owen', 'vale', 'nico', 'mira', 'iris'].includes(id)),
  ).toBe(true);
  await expect(page.locator('#mix-opponents')).toHaveAttribute('aria-pressed', 'true');
  // The settings cover all future seats, including those currently off table.
  await page.locator('[data-bot-seat="8"]').selectOption('balanced');
  const persisted = await saved();
  await page.locator('[data-profile-preview="owen"]').click();
  await expect(page.locator('#profile-detail h3')).toHaveText('范围纪律');
  expect(await saved()).toEqual(persisted);
  await page.locator('[data-close-profile-detail]').click();
  await closeSettings(page);
  await openSettings(page);
  await expect(page.locator('[data-bot-seat="1"]')).toHaveValue(mixed.assignments['1']);
  await expect(page.locator('[data-bot-seat="8"]')).toHaveValue('balanced');
  await expect(page.locator('#emotion-mode')).toHaveValue('lively');
  await closeSettings(page);
  const current = await page.evaluate(() => window.noir.getState());
  expect(current.players.map((p) => p.botProfile)).toEqual(
    original.players.map((p) => p.botProfile),
  );
  expect(current.emotionMode).toBe(original.emotionMode);
  await page.locator('#restart-hand-button').click();
  const retry = await page.evaluate(() => {
    window.qa.stop();
    return window.noir.getState();
  });
  expect(retry.hole).toEqual(original.hole);
  expect(retry.players.map((p) => p.botProfile)).toEqual(original.players.map((p) => p.botProfile));
  expect(retry.emotionMode).toBe(original.emotionMode);
  await page.evaluate(() => window.qa.foldRest());
  await page.locator('#next-button').click();
  const next = await page.evaluate(() => {
    window.qa.stop();
    return window.noir.getState();
  });
  expect(next.players.slice(1).map((p) => p.botProfile)).toEqual(
    Array.from({ length: 5 }, (_, i) => persisted.assignments[i + 1]),
  );
  expect(next.emotionMode).toBe('lively');
  await page.reload();
  await page.waitForFunction(() => !!window.qa);
  await page.evaluate(() => window.qa.stop());
  await openSettings(page);
  await expect(page.locator('[data-bot-seat="1"]')).toHaveValue(mixed.assignments['1']);
  await expect(page.locator('[data-bot-seat="8"]')).toHaveValue('balanced');
  await expect(page.locator('#emotion-mode')).toHaveValue('lively');
  expect(await saved()).toEqual(persisted);
});

test('mobile persona details cover the selector in place and closing restores its focused card and scroll position', async ({
  page,
}) => {
  await page.evaluate(() => {
    window.profileReveals = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (this.id === 'profile-detail') window.profileReveals.push({ keyframes, options });
      return animate.call(this, keyframes, options);
    };
  });
  for (const width of [320, 390, 700]) {
    await page.setViewportSize({ width, height: 844 });
    await openSettings(page);
    const card = page.locator('[data-profile-preview="owen"]');
    await card.scrollIntoViewIfNeeded();
    const before = await page.locator('.opponents-body').evaluate((el) => el.scrollTop);
    await card.click();
    const stage = page.locator('#profile-stage');
    await expect(stage).toHaveAttribute('data-detail-open', 'true');
    await expect(page.locator('#profile-detail')).toHaveAttribute('data-profile-id', 'owen');
    await expect(page.locator('#profile-detail')).toBeVisible();
    await expect(page.locator('#profile-detail h3')).toHaveText('范围纪律');
    await expect(page.locator('[data-close-profile-detail]')).toBeFocused();
    const reveal = await page.evaluate(() => window.profileReveals.at(-1));
    expect(reveal.keyframes[0].clipPath).toMatch(/^circle\(0px at /);
    expect(reveal.keyframes[1].clipPath).toMatch(/^circle\([1-9]/);
    expect(reveal.options.duration).toBeGreaterThan(0);
    expect(reveal.options.duration).toBeLessThanOrEqual(500);
    expect(await page.locator('#profile-cards').evaluate((el) => el.inert)).toBe(true);
    const coverage = await page.locator('#profile-detail').evaluate((el) => {
      const detail = el.getBoundingClientRect(),
        stage = document.querySelector('#profile-stage').getBoundingClientRect(),
        body = document.querySelector('.opponents-body').getBoundingClientRect(),
        close = el.querySelector('[data-close-profile-detail]').getBoundingClientRect();
      return {
        insideWidth: detail.left >= stage.left - 1 && detail.right <= stage.right + 1,
        closeVisible: close.top >= body.top && close.bottom <= body.bottom,
        positioned: getComputedStyle(el).position,
      };
    });
    expect(coverage.insideWidth).toBe(true);
    expect(coverage.closeVisible).toBe(true);
    expect(['absolute', 'fixed']).toContain(coverage.positioned);
    if (width === 390)
      await page.locator('#opponents-dialog').screenshot({
        path: test.info().outputPath('mobile-persona-detail.png'),
        animations: 'disabled',
      });
    const checkDetailLayer = () =>
      page.evaluate(() => {
        const detail = document.querySelector('#profile-detail'),
          body = document.querySelector('.opponents-body').getBoundingClientRect(),
          bounds = detail.getBoundingClientRect(),
          close = detail.querySelector('[data-close-profile-detail]'),
          closeBounds = close.getBoundingClientRect(),
          footer = document.querySelector('.opponents-save-row').getBoundingClientRect();
        const covered = [...document.querySelectorAll('.opponent-portrait, .profile-card')]
          .map((portrait) => {
            const r = portrait.getBoundingClientRect();
            return {
              name:
                portrait.closest('.opponent-row')?.querySelector('strong')?.textContent ||
                portrait.textContent.trim(),
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
            };
          })
          .filter(
            ({ x, y }) =>
              x > Math.max(bounds.left, body.left) &&
              x < Math.min(bounds.right, body.right) &&
              y > Math.max(bounds.top, body.top) &&
              y < Math.min(bounds.bottom, body.bottom),
          );
        return {
          coveredCount: covered.length,
          blocked: covered
            .filter(({ x, y }) => !detail.contains(document.elementFromPoint(x, y)))
            .map(({ name }) => name),
          closeVisible: closeBounds.top >= body.top && closeBounds.bottom <= body.bottom,
          closeAboveFooter: closeBounds.bottom <= footer.top,
          closeOnTop: close.contains(
            document.elementFromPoint(
              closeBounds.left + closeBounds.width / 2,
              closeBounds.top + closeBounds.height / 2,
            ),
          ),
        };
      });
    // Check the actual hit layer over selector cards and assignment avatars.
    // A shorter merged style list need not overlap the later roster.
    await expect.poll(checkDetailLayer).toMatchObject({
      blocked: [],
      closeVisible: true,
      closeAboveFooter: true,
      closeOnTop: true,
    });
    if (width === 390) expect((await checkDetailLayer()).coveredCount).toBeGreaterThan(0);
    // Long introductions scroll inside the overlay; its sticky close control
    // must remain available above the save footer after reaching the end.
    await page.locator('#profile-detail').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect.poll(checkDetailLayer).toMatchObject({
      blocked: [],
      closeVisible: true,
      closeAboveFooter: true,
      closeOnTop: true,
    });
    if (width === 390)
      expect(await page.locator('#profile-detail').evaluate((el) => el.scrollTop)).toBeGreaterThan(
        0,
      );
    expect(await page.locator('.opponents-body').evaluate((el) => el.scrollTop)).toBeCloseTo(
      before,
      0,
    );
    if (width === 390)
      await page.locator('#opponents-dialog').screenshot({
        path: test.info().outputPath('mobile-persona-detail-scrolled.png'),
        animations: 'disabled',
      });
    // The detail can be read without navigating to a separate below-grid card.
    await page.locator('[data-close-profile-detail]').click();
    await expect(stage).toHaveAttribute('data-detail-open', 'false');
    await expect(page.locator('#profile-detail')).toBeHidden();
    expect(await page.locator('#profile-cards').evaluate((el) => el.inert)).toBe(false);
    await expect(card).toBeFocused();
    await expect
      .poll(() => page.locator('.opponents-body').evaluate((el) => el.scrollTop))
      .toBeCloseTo(before, 0);
    await closeSettings(page);
  }
});

test('scrolling past the end of a style introduction moves on to the settings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSettings(page);
  const card = page.locator('[data-profile-preview="owen"]');
  await card.scrollIntoViewIfNeeded();
  await card.click();
  await expect(page.locator('#profile-stage')).toHaveAttribute('data-detail-open', 'true');
  const detail = page.locator('#profile-detail');
  const body = page.locator('.opponents-body');
  const before = await body.evaluate((el) => el.scrollTop);
  // Read to the end of the introduction, then keep scrolling over it.
  await detail.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const box = await detail.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, 300);
        return body.evaluate((el) => el.scrollTop);
      },
      { timeout: 10000 },
    )
    .toBeGreaterThan(before + 200);
  // The introduction goes with the choices; the seat roster below shows.
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const view = box('.opponents-body');
    return {
      insideChoices: box('#profile-detail').bottom <= box('#profile-stage').bottom + 1,
      rosterShown: box('#opponent-roster').top < view.bottom,
    };
  });
  expect(layout).toEqual({ insideChoices: true, rosterShown: true });
  // Closing still returns to where the settings were when it opened.
  await page.locator('[data-close-profile-detail]').click();
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeCloseTo(before, 0);
});

test('iOS detail touch movement forwards both scroll edges to the outer settings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    if (document.documentElement) document.documentElement.classList.add('native-ios');
    else
      new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        document.documentElement.classList.add('native-ios');
        observer.disconnect();
      }).observe(document, { childList: true });
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-app-ready', 'true');
  await openSettings(page);
  await page.locator('[data-profile-preview="owen"]').click();
  const detail = page.locator('#profile-detail');
  await expect(detail).toHaveCSS('overscroll-behavior-y', 'none');
  const offsets = await detail.evaluate((panel) => {
    const body = panel.closest('.opponents-body');
    const swipe = (from, to) => {
      for (const [type, y] of [
        ['touchstart', from],
        ['touchmove', to],
        ['touchend', null],
      ]) {
        const touches =
          y === null ? [] : [new Touch({ identifier: 1, target: panel, clientX: 100, clientY: y })];
        panel.dispatchEvent(new TouchEvent(type, { touches, cancelable: true, bubbles: true }));
      }
    };
    const before = body.scrollTop;
    panel.scrollTop = panel.scrollHeight - panel.clientHeight - 15;
    swipe(200, 140);
    const down = body.scrollTop;
    panel.scrollTop = 15;
    swipe(140, 200);
    return { before, down, up: body.scrollTop };
  });
  expect(offsets.down).toBe(offsets.before + 45);
  expect(offsets.up).toBe(offsets.before);
});

test('reduced motion preserves usable details and Escape closes only the detail before the settings dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSettings(page);
  const card = page.locator('[data-profile-preview="rook"]');
  await card.click();
  await expect(page.locator('#profile-detail')).toBeVisible();
  await expect(page.locator('[data-close-profile-detail]')).toBeFocused();
  const moving = await page
    .locator('#profile-detail')
    .evaluate(
      (el) => el.getAnimations().filter((animation) => animation.playState === 'running').length,
    );
  expect(moving).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#profile-detail')).toBeHidden();
  await expect(page.locator('#opponents-dialog')).toBeVisible();
  await expect(card).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#opponents-dialog')).toBeHidden();
  await expect(page.locator('#opponents-button')).toBeFocused();
});

test('desktop persona detail stays below the available selector while a mobile resize makes it an overlay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openSettings(page);
  const choice = page.locator('[data-profile-preview="owen"]');
  await choice.click();
  await expect(page.locator('#profile-detail h3')).toHaveText('范围纪律');
  const layout = await page.evaluate(() => ({
    gridBottom: document.querySelector('#profile-cards').getBoundingClientRect().bottom,
    detailTop: document.querySelector('#profile-detail').getBoundingClientRect().top,
    inert: document.querySelector('#profile-cards').inert,
  }));
  expect(layout.detailTop).toBeGreaterThanOrEqual(layout.gridBottom);
  expect(layout.inert).toBe(false);
  await page.locator('#profile-detail').scrollIntoViewIfNeeded();
  await page
    .locator('#opponents-dialog')
    .screenshot({ path: test.info().outputPath('desktop-persona-detail.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#profile-detail')).toBeHidden();
  await choice.click();
  await expect(page.locator('#profile-detail')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('#profile-detail')).toBeVisible();
  // The media query change arrives asynchronously after the resize.
  await expect.poll(() => page.locator('#profile-cards').evaluate((el) => el.inert)).toBe(false);
  await expect(page.locator('[data-profile-preview="rook"]')).toBeEnabled();
});

test('the guide teaches winning, streets, actions and position before introducing review and table settings', async ({
  page,
}) => {
  await page.locator('#rules-button').click();
  await page.locator('#guide-menu-item').click();
  const guide = page.locator('#rules-dialog');
  await expect(guide).toHaveAttribute('aria-labelledby', 'rules-dialog-title');
  const headings = await guide.locator('h3').allTextContents();
  // Six teaching sections, then the review terms glossary.
  expect(headings).toHaveLength(7);
  expect(headings.slice(0, 4)).toEqual([
    expect.stringContaining('赢'),
    expect.stringContaining('一手牌'),
    expect.stringContaining('怎么选'),
    expect.stringContaining('位置'),
  ]);
  expect(headings[4]).toContain('复盘');
  expect(headings[5]).toContain('设置');
  expect(headings[6]).toContain('术语解释');
  await expect(guide).toContainText('复盘这一手');
  await expect(guide).toContainText('一次赢牌不能证明长期赚钱');
  await expect(guide).toContainText('不用对手暗牌或后来发出的牌评价');
  await expect(guide).toContainText('5–9 人');
  await expect(guide).toContainText('下一手');
  await expect(guide).toContainText('各座位分配风格');
  await expect(guide).toContainText('难度');
  await expect(guide).toContainText('轻松、标准到进阶');
  await expect(guide.locator('details').filter({ hasText: '认识训练风格' })).toHaveAttribute(
    'open',
    '',
  );
  await expect(guide.locator('a[href^="https://"]')).toHaveCount(0);
  await expect(guide).toContainText('每种风格都有独立的入池范围');
  await guide.evaluate((el) => {
    el.scrollTop = 0;
  });
  await guide.screenshot({ path: test.info().outputPath('guide-basics.png') });
});

test('all retained illustrated styles show behavior guidance and assignments survive next hand, retry and reload', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.evaluate(() => window.qa.foldWin(9));
  await openSettings(page);
  await page.locator('#player-count').selectOption('9');
  await expect(page.locator('.profile-card')).toHaveCount(8);
  await expect(page.locator('#profile-cards img')).toHaveCount(7);
  const profiles = await page.evaluate(async () =>
    (await import('/src/engine/bot-profiles.js')).BOT_PROFILES.filter((p) => p.id !== 'balanced'),
  );
  for (const profile of profiles) {
    await page.locator(`[data-profile-preview="${profile.id}"]`).click();
    const detail = page.locator('#profile-detail');
    await expect(detail.locator('.profile-research .character-section')).toHaveCount(5);
    await expect(detail.locator('.profile-research')).toContainText(
      profile.character.sections[0].title,
    );
    await expect(detail.locator('.profile-source-records a, .profile-photo-credit')).toHaveCount(0);
    expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect
      .poll(() =>
        detail.locator('img').evaluate((el) => el.complete && el.naturalWidth > 0 && !el.hidden),
      )
      .toBe(true);
    // The compact reveal clips the panel for 420ms. Its close button can have
    // a visible box before the reveal can reliably receive the pointer click.
    await expect(detail).not.toHaveClass(/is-revealing/);
    if (await page.locator('[data-close-profile-detail]').isVisible()) {
      await page.locator('[data-close-profile-detail]').click();
      await expect(detail).toBeHidden();
      await expect(page.locator('#profile-cards')).toBeVisible();
    }
  }
  const ids = ['rook', 'owen', 'jett', 'rook', 'owen', 'owen', 'rook', 'owen'];
  for (const [i, id] of ids.entries())
    await page.locator(`[data-bot-seat="${i + 1}"]`).selectOption(id);
  await page.locator('[data-profile-preview="owen"]').click();
  const assignedDetail = page.locator('#profile-detail');
  await expect(assignedDetail).not.toHaveClass(/is-revealing/);
  await assignedDetail.screenshot({ path: test.info().outputPath('original-iris.png') });
  if (await page.locator('[data-close-profile-detail]').isVisible()) {
    await page.locator('[data-close-profile-detail]').click();
    await expect(assignedDetail).toBeHidden();
    await expect(page.locator('#profile-cards')).toBeVisible();
  }
  await closeSettings(page);
  await page.locator('#next-button').click();
  await page.evaluate(() => window.qa.stop());
  expect(
    (await page.evaluate(() => window.noir.getState())).players.slice(1).map((p) => p.botProfile),
  ).toEqual(ids);
  await page.evaluate(() => window.qa.foldRest());
  await page.locator('#restart-hand-button').click();
  await page.evaluate(() => window.qa.stop());
  expect(
    (await page.evaluate(() => window.noir.getState())).players.slice(1).map((p) => p.botProfile),
  ).toEqual(ids);
  await page.reload();
  await page.waitForFunction(() => !!window.qa);
  await page.evaluate(() => window.qa.stop());
  expect(
    (await page.evaluate(() => window.noir.getState())).players.slice(1).map((p) => p.botProfile),
  ).toEqual(ids);
});
