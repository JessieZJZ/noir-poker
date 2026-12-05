// Measure actual scroll offsets in landscape iPad or portrait iPhone DevTools.
import { setProUnlocked } from './pro.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tableScrollOffset } from './table-scroll.mjs';

const require = createRequire(path.resolve('.artifacts/wechat-tools/package.json'));
const output = path.resolve(process.argv[3] || '.artifacts/wechat-tablet-gestures');
await mkdir(output, { recursive: true });
const mini = await require('miniprogram-automator').connect({ wsEndpoint: process.argv[2] });
await setProUnlocked(mini);
const table = await mini.currentPage();
const report = {};
async function wait(read) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await table.waitFor(80);
  }
  throw Error('The expected tablet view did not appear');
}
const tap = async (page, selector) => (await wait(() => page.$(selector))).tap();
const point = (x, y) => [{ identifier: 1, pageX: x, pageY: y, clientX: x, clientY: y }];
async function drag(element, x, y, dx, dy) {
  await element.touchstart({ touches: point(x, y), changedTouches: point(x, y) });
  for (let step = 1; step <= 5; step++) {
    const touches = point(x + (dx * step) / 5, y + (dy * step) / 5);
    await element.touchmove({ touches, changedTouches: touches });
  }
  await element.touchend({ touches: [], changedTouches: point(x + dx, y + dy) });
}
const back = async (page, selector) => drag(await page.$(selector), 5, 220, 130, 2);
const route = async (name) =>
  wait(async () => {
    const current = await mini.currentPage();
    return current.path === name && current;
  });
async function frame(selector) {
  const el = await table.$(selector);
  return { ...(await el.offset()), ...(await el.size()) };
}
async function offsets() {
  const [inner, copy, outer, body] = await Promise.all(
    ['#profile-scroll', '#profile-content', '#settings-scroll', '#settings-content'].map(frame),
  );
  return {
    inner: inner.top - copy.top,
    outer: outer.top - body.top,
    max: copy.height - inner.height,
  };
}
async function tutorialLayout(windowWidth, waitingForSeat) {
  await tap(table, '#resource-menu-button');
  await tap(table, '#resource-tutorial');
  await tap(table, '.tutorial-sheet-actions .primary');
  await wait(() => table.data('tutorialSide'));
  const [coach, panel, dock] = await Promise.all(
    ['.tutorial-coach', '.table-panel', '.action-dock'].map(frame),
  );
  assert.ok(coach.left >= panel.left + panel.width && coach.left >= dock.left + dock.width);
  assert.ok(Math.abs(coach.top - panel.top) <= 1);
  assert.ok(Math.abs(coach.height - panel.height) <= 1, 'The coach fills its table row');
  assert.ok(coach.left + coach.width <= windowWidth);
  assert.equal(await (await table.$('.tutorial-coach')).style('position'), 'relative');
  const activity = await frame('.activity-panel');
  assert.ok(activity.top >= panel.top + panel.height, 'The activity starts below the full table');
  assert.equal(await (await table.$('.tutorial-coach')).style('grid-column-start'), '2');
  const [presets, actions] = await Promise.all(['.presets', '.action-buttons'].map(frame));
  assert.ok(Math.abs(presets.top + presets.height - actions.top - actions.height) <= 1);
  const nav = await frame('.nav');
  const scroll = await table.$('#table-scroll');
  for (const y of [10000, 0, 10000, 0]) {
    await scroll.scrollTo(0, y);
    await wait(async () =>
      y ? (await tableScrollOffset(table)) > 0 : Math.abs(await tableScrollOffset(table)) <= 1,
    );
    assert.equal((await frame('.nav')).top, nav.top, 'The header stays outside the scroll view');
  }
  await scroll.scrollTo(0, 10000);
  const offset = await wait(
    async () => (await tableScrollOffset(table)) > 0 && tableScrollOffset(table),
  );
  const scrolled = await frame('.tutorial-coach');
  assert.ok(Math.abs(scrolled.top - (coach.top - offset)) <= 1, 'The coach moves with the table');
  await scroll.scrollTo(0, 0);
  await wait(async () => Math.abs(await tableScrollOffset(table)) <= 1);
  report.lesson = { coach, panel, dock, presets, actions, nav, scrollDistance: offset };
  await mini.screenshot({ path: path.join(output, 'lesson.png') });
  await back(table, '.screen');
  await wait(async () => !(await table.data('tutorialActive')));
  assert.equal(await table.data('waitingForSeat'), waitingForSeat);
}
async function profileScroll() {
  await tap(table, '.settings-button');
  const settings = await wait(() => table.$('#settings-scroll'));
  const card = await wait(() => table.$('[data-id="owen"].profile-card'));
  const [nav, title, module] = await Promise.all(
    ['.settings-modal > .tool-page-nav', '.settings-title', '.general-settings'].map(frame),
  );
  const { topInset, windowWidth, windowHeight } = await table.data();
  const inset = windowWidth >= 601 && windowHeight >= 601 ? 20 : 12;
  assert.equal(nav.top, topInset);
  assert.equal(nav.left, inset);
  assert.equal(nav.height, 36);
  assert.equal(title.top, nav.top + nav.height);
  assert.equal(title.left, nav.left);
  assert.equal(module.left, nav.left);
  assert.ok(
    Number(await (await table.$('.settings-modal')).style('z-index')) >
      Number(await (await table.$('.nav')).style('z-index')),
  );
  report.settingsHeader = { nav, title, module };
  const [count, blinds] = await Promise.all(['#select-count', '#small-blind-button'].map(frame));
  assert.ok(blinds.top - (count.top + count.height) >= 6, 'The settings controls have a gap');
  report.settingsGap = blinds.top - count.top - count.height;
  const grid = await frame('.profile-grid');
  await settings.scrollTo(0, grid.top - 185);
  await table.waitFor(350);
  await card.tap();
  const profile = await wait(() => table.$('#profile-scroll'));
  await table.waitFor(450);
  const initial = await offsets();
  assert.ok(initial.max > 100 && initial.outer > 150);
  const inner = await table.$('#profile-content');
  const { left, top } = await frame('#profile-scroll');
  for (const direction of [-1, 1]) {
    const start = direction < 0 ? 25 : initial.max - 25;
    await profile.scrollTo(0, start);
    const before = await wait(async () => {
      const result = await offsets();
      return Math.abs(result.inner - start) <= 1 && result;
    });
    await drag(inner, left + 80, top + 100, 0, -direction * 110);
    const after = await wait(async () => {
      const result = await offsets();
      return Math.abs(result.outer - before.outer - direction * 85) <= 2 && result;
    });
    assert.ok(Math.abs(after.inner - (direction < 0 ? 0 : initial.max)) <= 1);
    report[direction < 0 ? 'top' : 'bottom'] = { before, after };
  }
  await mini.screenshot({ path: path.join(output, 'settings.png') });
}
async function liveScroll() {
  if (await table.data('waitingForSeat')) {
    const [home, heading, viewport] = await Promise.all(
      ['.practice-home', '.practice-home-nav', '.screen'].map(frame),
    );
    assert.ok(Math.abs(home.left * 2 + home.width - viewport.width) <= 1);
    assert.ok(Math.abs(home.left - heading.left) <= 1);
    assert.equal(home.width, heading.width);
    report.practiceHome = { home, heading };
    await mini.screenshot({ path: path.join(output, 'practice-home.png') });
    await tap(table, '#join-table-button');
  }
  await wait(() => table.$('.activity-panel'));
  const view = await table.$('#table-scroll');
  const initial = await frame('.nav');
  for (let repeat = 0; repeat < 2; repeat++) {
    await view.scrollTo(0, 10000);
    const bottom = await wait(async () => {
      const offset = await tableScrollOffset(table);
      return offset > 60 && offset;
    });
    assert.equal((await frame('.nav')).top, initial.top);
    assert.equal((await frame('#table-scroll')).top, initial.top + initial.height);
    await tap(table, '.settings-button');
    await wait(() => table.$('.settings-modal'));
    await tap(table, '.settings-modal .modal-header .close');
    await wait(async () => !(await table.data('settingsOpen')));
    assert.ok(Math.abs((await tableScrollOffset(table)) - bottom) <= 1);
    await tap(table, '.nav .brand');
    await wait(async () => Math.abs(await tableScrollOffset(table)) <= 1);
    assert.equal((await frame('.nav')).top, initial.top);
    report.liveScroll = { navTop: initial.top, travel: bottom, repeated: repeat + 1 };
  }
}
async function landscapeBack(waitingForSeat) {
  await back(table, '#settings-scroll');
  await wait(async () => !(await table.data('detailProfile')));
  assert.equal(await table.data('settingsOpen'), true);
  await back(table, '#settings-scroll');
  await wait(async () => !(await table.data('settingsOpen')));
  for (const [item, destination, selector] of [
    ['records', 'pages/records/records', '.records-screen'],
    ['win-rate', 'calculator/win-rate', '.win-rate-screen'],
  ]) {
    await tap(table, '#resource-menu-button');
    await tap(table, '#resource-' + item);
    const opened = await route(destination);
    await wait(() => opened.$(selector));
    await back(opened, selector);
    await route(table.path);
    assert.equal((await mini.pageStack()).length, 1);
    assert.equal(await table.data('waitingForSeat'), waitingForSeat);
  }
}
try {
  assert.equal(table.path, 'pages/table/table');
  const { windowWidth, windowHeight, chainProfileScroll } = await table.data();
  const phone = process.argv.includes('--iphone');
  assert.ok(chainProfileScroll, 'The runtime selected scroll handoff on this device');
  assert.ok(
    phone
      ? windowWidth < 600 && windowWidth < windowHeight
      : windowWidth > windowHeight && windowHeight >= 600,
  );
  report.viewport = [windowWidth, windowHeight];
  await liveScroll();
  if (!phone) await tutorialLayout(windowWidth, false);
  await profileScroll();
  if (phone) {
    await tap(table, '#profile-detail .close');
    await tap(table, '.settings-modal .modal-header .close');
    await wait(async () => !(await table.data('settingsOpen')));
  } else await landscapeBack(false);
  report.status = 'passed';
} finally {
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  mini.disconnect();
}
