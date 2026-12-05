import * as betSizing from '../../src/ui/bet-sizing.js';
import { compactChips, compactActionAmounts } from '../../src/engine/chip-format.js';
import { compactTableLayout } from '../../src/ui/compact-table-layout.js';
import { renderCardArtwork } from '../../src/ui/cards.js';
import { railLayout } from '../../src/ui/rail-layout.js';
import { profileDetailBounds } from '../../src/ui/profile-layout.js';
import { PROFILE_PORTRAITS } from '../../src/ui/portraits.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createWechatController } from '../../src/platform/wechat-controller.js';
import { recordResult, sessionStanding } from '../../src/engine/game-records.js';
import { numericWidthScale, numericColumnWidth } from '../../src/ui/numeric-width.js';
import { heroPlaceStyle, heroTrophy, seatTrophy } from '../../src/ui/trophy-placement.js';
import * as effectLayouts from '../../src/ui/effect-layouts.js';
import * as ceremonySounds from '../../src/ui/ceremony-sounds.js';
import * as soundSynth from '../../src/ui/sound-synth.js';
// Synthesized table cues are written once into user files; the recorded chip
// stack and the champions' cheers stay packaged.
const tableSound = (name) =>
  name === 'chip'
    ? '/sounds/chip.wav'
    : `wxfile://usr/noir-sfx-${name}-v${soundSynth.SOUND_SYNTH_VERSION}.wav`;
import { createMusicController } from '../../src/ui/background-music.js';
import * as wechatPro from '../../src/platform/wechat-pro.js';
const pageEffectsSource = readFileSync(
  new URL('../../miniprogram/pages/table/game-effects.js', import.meta.url),
  'utf8',
);
// The page's effect helper runs against the same mocked wx as the page.
function loadPageEffects(wx) {
  const module = { exports: {} };
  vm.runInNewContext(pageEffectsSource, {
    module,
    wx,
    require: (name) =>
      name.endsWith('/ceremony-sounds.js')
        ? ceremonySounds
        : name.endsWith('/sound-synth.js')
          ? soundSynth
          : effectLayouts,
  });
  return module.exports;
}
import {
  act,
  advanceStreet,
  completeBoardForPractice,
  rankText,
  evaluate,
} from '../../src/engine/poker.js';

const pageSource = readFileSync(
  new URL('../../miniprogram/pages/table/page-definition.js', import.meta.url),
  'utf8',
);
const stylesheet = readFileSync(
  new URL('../../miniprogram/pages/table/table.wxss', import.meta.url),
  'utf8',
);
const railStylesheet = readFileSync(
  new URL('../../miniprogram/pages/table/rail.wxss', import.meta.url),
  'utf8',
);
const template = [
  'table.wxml',
  'back-guard.wxml',
  'table-surface.wxml',
  'table-templates.wxml',
  'practice-home.wxml',
  'tutorial-coach.wxml',
]
  .map((name) =>
    readFileSync(new URL('../../miniprogram/pages/table/' + name, import.meta.url), 'utf8'),
  )
  .join('\n');
const copy = (value) => JSON.parse(JSON.stringify(value));
const orientationModule = { exports: {} };
vm.runInNewContext(
  readFileSync(new URL('../../miniprogram/device-orientation.js', import.meta.url), 'utf8'),
  { module: orientationModule },
);
const shareModule = { exports: {} };
vm.runInNewContext(readFileSync(new URL('../../miniprogram/share.js', import.meta.url), 'utf8'), {
  module: shareModule,
});
const presentationModule = { exports: {} };
const recordTimeModule = { exports: {} };
vm.runInNewContext(
  readFileSync(new URL('../../miniprogram/record-time.js', import.meta.url), 'utf8'),
  { module: recordTimeModule },
);
vm.runInNewContext(
  readFileSync(new URL('../../miniprogram/pages/table/presentation.js', import.meta.url), 'utf8'),
  {
    module: presentationModule,
    require: (name) =>
      name.endsWith('/chip-format.js')
        ? { compactChips }
        : name.endsWith('/cards.js')
          ? { renderCardArtwork }
          : { evaluate, rankText },
  },
);
function setup(
  t,
  {
    playerCount = 6,
    waiting = false,
    info = { windowWidth: 390, windowHeight: 844, statusBarHeight: 47, safeArea: { bottom: 810 } },
    menuRect,
    pro,
  } = {},
) {
  let definition;
  let serial = 0;
  let now = 0;
  const jobs = new Map();
  const preferences = new Map([
    ['noir-wechat-settings-v1', JSON.stringify({ playerCount, hints: false })],
  ]);
  const audios = [];
  const userFiles = new Map();
  const vibrations = [];
  const toasts = [];
  const clipboard = [];
  const navigations = [],
    scrolls = [];
  const controllerFactory = (options) =>
    createWechatController({
      ...options,
      schedule(fn, delay = 0) {
        const id = ++serial;
        jobs.set(id, { fn, due: now + delay });
        return id;
      },
      unschedule(id) {
        jobs.delete(id);
      },
    });
  const app = pro ? { noirPro: pro } : {};
  const stack = [];
  const navigationModule = { exports: {} };
  const context = vm.createContext({
    setTimeout(fn, delay = 0) {
      const id = ++serial;
      jobs.set(id, { fn, due: now + delay });
      return id;
    },
    clearTimeout(id) {
      jobs.delete(id);
    },
    module: { exports: {} },
    getApp: () => app,
    getCurrentPages: () => stack,
    require(name) {
      if (name === '../../record-navigation.js') return navigationModule.exports;
      if (name === '../../device-orientation.js') return orientationModule.exports;
      if (name === '../../assets/portraits/credits.js')
        return Object.fromEntries(
          Object.entries(PROFILE_PORTRAITS).map(([id, image]) => [
            id,
            { label: image.credit, url: image.source },
          ]),
        );
      if (name.endsWith('/ui/bet-sizing.js')) return betSizing;
      if (name.endsWith('/chip-format.js')) return { compactChips, compactActionAmounts };
      if (name === './presentation.js') return presentationModule.exports;
      if (name === './phone-layout.js') return { phoneLayout: compactTableLayout };
      if (name.endsWith('/numeric-width.js')) return { numericWidthScale, numericColumnWidth };
      if (name.endsWith('/trophy-placement.js')) return { heroPlaceStyle, heroTrophy, seatTrophy };
      if (name === './game-effects.js') return loadPageEffects(context.wx);
      if (name === '../../shared/engine/poker.js')
        return { completeBoardForPractice, rankText, evaluate };
      assert.equal(name, '../../shared/platform/wechat-controller.js');
      return { createWechatController: controllerFactory };
    },
    wx: {
      env: { USER_DATA_PATH: 'wxfile://usr' },
      // An in-memory user data folder: sounds and record snapshots.
      getFileSystemManager: () => ({
        readdirSync: (dir) =>
          [...userFiles.keys()]
            .filter((key) => key.startsWith(dir + '/'))
            .map((key) => key.slice(dir.length + 1))
            .filter((name) => !name.includes('/')),
        mkdirSync() {},
        unlinkSync: (key) => userFiles.delete(key),
        accessSync(key) {
          if (!userFiles.has(key) && !key.endsWith('/noir-records')) throw Error('missing');
        },
        readFileSync(key) {
          if (!userFiles.has(key)) throw Error('missing');
          return userFiles.get(key);
        },
        writeFileSync: (key, bytes) => userFiles.set(key, bytes),
      }),
      getWindowInfo: () => info,
      ...(menuRect === undefined
        ? {}
        : {
            getMenuButtonBoundingClientRect:
              typeof menuRect === 'function' ? menuRect : () => menuRect,
          }),
      getStorageSync: (key) => preferences.get(key),
      setStorageSync: (key, value) => preferences.set(key, value),
      showToast: (value) => toasts.push(value),
      setClipboardData: (value) => clipboard.push(value.data),
      navigateTo(value) {
        navigations.push(value.url);
        stack.push({ route: value.url.split('?')[0].replace(/^\//, '') });
        value.complete?.();
      },
      redirectTo(value) {
        navigations.push(value.url);
        stack[stack.length - 1] = { route: value.url.split('?')[0].replace(/^\//, '') };
        value.complete?.();
      },
      navigateBack(value) {
        stack.splice(Math.max(1, stack.length - value.delta));
        value.complete?.();
      },
      reLaunch(value) {
        stack.splice(0, stack.length, { route: value.url.replace(/^\//, '') });
        value.complete?.();
      },
      pageScrollTo: (value) => scrolls.push(value.scrollTop),
      vibrateShort(options) {
        vibrations.push(options.type);
      },
      createInnerAudioContext(options) {
        const audio = {
          options,
          src: '',
          played: false,
          stopped: false,
          destroyed: false,
          onEnded(fn) {
            this.end = fn;
          },
          onPlay(fn) {
            this.onPlayed = fn;
          },
          onError(fn) {
            this.error = fn;
          },
          play() {
            this.played = true;
            this.playing = true;
            this.playCount = (this.playCount || 0) + 1;
            this.onPlayed?.();
          },
          stop() {
            this.stopped = true;
            this.playing = false;
            this.stopCount = (this.stopCount || 0) + 1;
          },
          seek(value) {
            this.seekPosition = value;
          },
          destroy() {
            this.destroyed = true;
          },
        };
        audios.push(audio);
        return audio;
      },
    },
  });
  // The sounds subpackage "downloads" at once: a thenable keeps tests synchronous.
  context.require.async = (name) => {
    assert.equal(name, '../../sounds/source.js');
    const files = {
      chip: '/sounds/chip.wav',
      champion: '/sounds/champion-cheer.m4a',
      crowned: '/sounds/crowned-cheer.m4a',
    };
    return { then: (fn) => (fn(files), { catch() {} }) };
  };
  vm.runInNewContext(
    readFileSync(new URL('../../miniprogram/record-navigation.js', import.meta.url), 'utf8'),
    { ...context, module: navigationModule },
  );
  vm.runInContext(pageSource, context);
  definition = context.module.exports;
  const page = {
    route: 'pages/table/table',
    ...definition,
    data: copy(definition.data),
    setData(value, callback) {
      for (const [path, entry] of Object.entries(value)) {
        const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.');
        let target = this.data;
        for (const part of parts.slice(0, -1)) target = target[part];
        target[parts.at(-1)] = copy(entry);
      }
      callback?.();
    },
  };
  stack.push(page);
  page.onLoad();
  if (!waiting) {
    page.joinTable();
    for (let count = 0; page.data.dealing && count < 50; count++) {
      const [id, job] = [...jobs].sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
      jobs.delete(id);
      now = job.due;
      job.fn();
    }
  }
  t.after(() => {
    if (!page._destroyed) page.onUnload();
  });
  function flush() {
    for (let count = 0; jobs.size; count++) {
      assert.ok(count < 300, 'platform jobs must be bounded');
      const [id, job] = [...jobs].sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
      jobs.delete(id);
      now = job.due;
      job.fn();
    }
  }
  return {
    page,
    definition,
    app,
    preferences,
    audios,
    vibrations,
    toasts,
    clipboard,
    navigations,
    scrolls,
    flush,
    jobs,
    clockNow: () => now,
    info,
    stack,
    navigation: navigationModule.exports,
    wx: context.wx,
  };
}

function musicNavigationFixture(t) {
  const fixture = setup(t, { waiting: true });
  const { page, app, wx } = fixture;
  const transport = {
    playing: false,
    starts: 0,
    pauses: 0,
    play() {
      if (!this.playing) this.starts++;
      this.playing = true;
    },
    pause() {
      if (this.playing) this.pauses++;
      this.playing = false;
    },
    dispose() {
      this.playing = false;
    },
  };
  let lifecycle;
  vm.runInNewContext(readFileSync(new URL('../../miniprogram/app.js', import.meta.url), 'utf8'), {
    wx,
    App: (definition) => (lifecycle = definition),
    require: (name) =>
      name.endsWith('/wechat-background-music.js')
        ? {
            createWechatBackgroundMusic: (_, options) =>
              createMusicController({ ...options, createPlayer: () => transport }),
          }
        : name.endsWith('/wechat-pro.js')
          ? wechatPro
          : name === './pro-config.js'
            ? {}
            : { WECHAT_SETTINGS_KEY: 'noir-wechat-settings-v1' },
  });
  lifecycle.onLaunch.call(app);
  t.after(() => app.noirMusic.dispose());
  const callbacks = [];
  const setData = page.setData;
  page.setData = function (patch, callback) {
    setData.call(this, patch);
    if (callback) callbacks.push(callback);
  };
  const paint = () => {
    while (callbacks.length) callbacks.shift()();
  };
  return { ...fixture, lifecycle, transport, callbacks, paint };
}

test('WeChat queued and hidden table paints cannot pause music while browsing records', (t) => {
  const { page, app, callbacks, transport, paint } = musicNavigationFixture(t);
  page._controller.setPreference('hints', true);
  assert.ok(callbacks.length > 0, 'A real table render is still awaiting its paint callback');
  page.openRecords();
  page.onHide();
  paint();
  assert.equal(app.noirMusic.getState().active, true);
  assert.equal(transport.playing, true);
  page._controller.setPreference('hints', false);
  paint();
  assert.equal(transport.playing, true, 'Live updates behind a detail page keep music playing');
  page.onShow();
  paint();
  assert.equal(transport.starts, 1, 'Navigating back must not restart the track');
  assert.equal(transport.pauses, 0);
  page._controller.setPreference('music', false);
  paint();
  page.openRecords();
  page.onHide();
  paint();
  assert.equal(app.noirMusic.getState().enabled, false);
  assert.equal(transport.playing, false, 'Browsing records must preserve an explicit mute');
});

test('WeChat delayed page paints cannot override the actual App background lifecycle', (t) => {
  const { page, app, lifecycle, callbacks, transport, paint } = musicNavigationFixture(t);
  page._controller.setPreference('hints', true);
  assert.ok(callbacks.length > 0);
  // App.onHide may arrive before Page.onHide and before its queued paint.
  lifecycle.onHide.call(app);
  paint();
  assert.equal(app.noirMusic.getState().active, false);
  assert.equal(transport.playing, false);
  page._browsingRecords = true;
  page.onHide();
  lifecycle.onShow.call(app);
  paint();
  assert.equal(app.noirMusic.getState().active, true);
  assert.equal(transport.playing, true);
  assert.equal(transport.starts, 2, 'Only foreground return resumes the paused transport');
  assert.equal(transport.pauses, 1);
});

test('WeChat publishes the practice home atomically after the launch artwork', (t) => {
  const { page, definition } = setup(t, { waiting: true });
  assert.equal(definition.data.tableReady, false);
  assert.equal(page.data.tableReady, true);
  assert.equal(page.data.heroCards.length, 0);
  assert.equal(page.data.heroPosition, '');
  assert.equal(page.data.waitingForSeat, true);
  assert.equal(page.data.seats.length, page.data.settings.playerCount - 1);
  assert.match(template, /wx:if="\{\{!tableReady\}\}" class="launch-screen"/);
  assert.match(template, /<view\s+wx:if="\{\{tableReady\}\}"\s+class="screen /);
  assert.match(
    template,
    /<block wx:if="{{waitingForSeat && !historyReadOnly}}">\s*<include src="\.\/practice-home\.wxml"\s*\/>\s*<\/block>\s*<view wx:else class="table-panel /,
  );
  assert.match(
    template,
    /<text\s+wx:if="\{\{!waitingForSeat\}\}"\s+class="position"\s*>\s*\{\{heroPosition\}\}\s*<\/text\s*>/,
  );
  // "你" and the badge are siblings, so the badge can keep Web's gap.
  assert.match(
    template,
    /<text>你<\/text\s*><text\s+wx:if="\{\{!waitingForSeat\}\}"\s+class="position"\s*>/,
  );
});

test('rapid WeChat presentation updates retain complete seats even after paint callbacks', (t) => {
  const { page } = setup(t, { waiting: true });
  const callbacks = [];
  const patches = [];
  const setData = page.setData.bind(page);
  page.setData = (patch, callback) => {
    patches.push(copy(patch));
    setData(patch);
    callbacks.push(callback);
  };
  const initial = copy(page.data.seats);
  page.setPresentationData({ seats: [...initial, { ...initial[0], id: 9 }] });
  page.setPresentationData({ 'seats[0].stack': '19K', 'seats[5].stack': '18K' });
  assert.ok(patches[1].seats, 'a pending resize cannot be followed by array leaf paths');
  assert.equal(page.data.seats[0].id, initial[0].id);
  assert.equal(page.data.seats[0].stack, '19K');
  assert.deepEqual(page.data.seats[0].backCards, initial[0].backCards);
  assert.equal(page.data.seats[5].id, 9);
  while (callbacks.length) callbacks.shift()?.();
  page.setPresentationData({ 'seats[0].stack': '17K' });
  assert.ok(patches.at(-1).seats, 'a paint callback does not make resized-array leaf updates safe');
  assert.equal(page.data.seats[0].id, initial[0].id);
  assert.equal(page.data.seats[0].stack, '17K');
  assert.equal(page.data.seats[5].id, 9);
  assert.equal(
    page.data.positioned,
    undefined,
    'geometry must not duplicate the full rendered seats',
  );
  while (callbacks.length) callbacks.shift()?.();
});

test('measuring the pot sheet cannot change the table pot row or public-card placement', (t) => {
  const { page, wx } = setup(t);
  const before = copy({
    potHeight: page.data.potHeight,
    publicTop: page.data.publicTop,
    slots: page.data.boardSlots,
  });
  wx.createSelectorQuery = () => {
    let measured;
    const query = {
      select(selector) {
        assert.equal(selector, '.pot-sheet .sheet-body');
        return query;
      },
      boundingClientRect(callback) {
        measured = callback;
        return query;
      },
      exec() {
        measured({ height: 420 });
      },
    };
    return query;
  };
  page.openPots();
  assert.equal(page.data.potSheetHeight, 422);
  assert.deepEqual(
    copy({
      potHeight: page.data.potHeight,
      publicTop: page.data.publicTop,
      slots: page.data.boardSlots,
    }),
    before,
  );
  page.closePots();
  assert.equal(page.data.potHeight, before.potHeight);
});

test('WeChat activity retains full hand history, bet ordinals and Web persona labels', (t) => {
  const { page } = setup(t);
  const game = page._controller.getGame();
  const player = game.players[1];
  player.botProfile = 'owen';
  game.logs = Array.from({ length: 41 }, (_, index) => ({
    text: `${player.name} 3-bet 加注至 ${200 + index * 25}`,
    player: player.id,
    type: index === 0 ? 'result' : 'action',
  })).reverse();
  page._controller.show();
  assert.equal(page.data.logs.length, 41, 'Long hands must not drop records after 30 actions');
  assert.match(page.data.logs[0].text, /3-bet 加注至 200/);
  assert.match(page.data.logs[0].text, /（.*）/);
  assert.equal(page.data.logs[0].type, 'result');
  assert.equal(page.data.logs.at(-1).hero, false);
});

test('WeChat hero actions and persona-expanded activity compact every chip amount, preserving hand counts', (t) => {
  const { page } = setup(t);
  const game = page._controller.getGame();
  game.players[1].botProfile = 'owen';
  game.players[0].lastAction = { street: game.street, text: '全下至18800' };
  game.players[1].lastAction = { street: game.street, text: '3-bet 全下至18800' };
  game.logs = [
    { text: '你 全下至18800', player: 0, type: 'action' },
    { text: 'Mia 3-bet 加注至1200', player: 1, type: 'action' },
    { text: '第 1001 手开始·庄家 你', type: 'info' },
  ];
  page._controller.show();
  assert.equal(page.data.heroAction, '全下至18.8K');
  assert.equal(page.data.seats[0].actionAmount, '18.8K');
  assert.match(page.data.logs[1].text, /Mia（.*） 3-bet 加注至1.2K/);
  assert.equal(page.data.logs[2].text, '你 全下至18.8K');
  assert.equal(page.data.logs[0].text, '第 1001 手开始·庄家 你');
});

test('real engine logs read from hand start to settlement in the displayed activity', (t) => {
  let seed = 0x12345678;
  t.mock.method(Math, 'random', () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  const { page, flush } = setup(t);
  flush();
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  flush();
  assert.match(page.data.logs[0].text, /^第 1 手开始/);
  assert.ok(page.data.done);
  assert.deepEqual(
    page.data.logs.map((entry) => entry.text),
    page._controller
      .getGame()
      .logs.slice()
      .reverse()
      .map((entry) => compactActionAmounts(entry.text)),
  );
  const resultIndex = page.data.logs.findIndex((entry) => entry.type === 'result');
  assert.ok(resultIndex > page.data.logs.findLastIndex((entry) => entry.type === 'action'));
  // A losing bot may publish its synthetic mood after the awards. Those
  // post-settlement records also retain their actual chronological position.
  assert.ok(
    page.data.logs.slice(resultIndex).every((entry) => ['result', 'info'].includes(entry.type)),
  );
  assert.equal(page.data.logs[0].key, 0);
});

test('WeChat ranks sit 3px below the final painted action line, including wrapped chip amounts', (t) => {
  const { page, wx } = setup(t);
  page.data.arenaScale = 0.5;
  const words = [
    { dataset: { id: 1 }, top: 100, height: 15 },
    { dataset: { id: 1 }, top: 120, height: 16 },
    { dataset: { id: 2 }, top: 140, height: 13 },
  ];
  const ranks = [
    { dataset: { id: 1 }, top: 150 },
    { dataset: { id: 2 }, top: 170 },
  ];
  wx.createSelectorQuery = () => {
    const selectors = [];
    const query = {
      selectAll(selector) {
        selectors.push(selector);
        return query;
      },
      fields() {
        return query;
      },
      exec(callback) {
        callback(
          selectors.map((selector) =>
            selector === '.seat-action-word'
              ? words
              : selector === '.seat-rank-slot .rank'
                ? ranks
                : [],
          ),
        );
      },
    };
    return query;
  };
  page.tightenSeatRanks();
  assert.equal(page.data.phoneSeats[0].rankLift, -25);
  assert.equal(page.data.phoneSeats[1].rankLift, -31);
  // Large all-in captions can need a small downward adjustment as well.
  ranks[0].top = 136;
  page.tightenSeatRanks();
  assert.equal(page.data.phoneSeats[0].rankLift, -22);
});

test('retry and next hand remount every deal while ordinary turns preserve the hero card nodes', (t) => {
  const { page } = setup(t);
  const heroKeys = copy(page.data.heroCards).map((card) => card.dealKey);
  const backKeys = copy(page.data.phoneSeats).flatMap((seat) =>
    seat.backCards.map((card) => card.key),
  );
  page._controller.show();
  assert.deepEqual(
    copy(page.data.heroCards).map((card) => card.dealKey),
    heroKeys,
  );
  finish(page._controller.getGame());
  page._controller.show();
  page.retryHand();
  assert.notDeepEqual(
    copy(page.data.heroCards).map((card) => card.dealKey),
    heroKeys,
  );
  assert.notDeepEqual(
    copy(page.data.phoneSeats).flatMap((seat) => seat.backCards.map((card) => card.key)),
    backKeys,
  );
  assert.match(template, /wx:key="dealKey"/);
  assert.match(template, /420 \+ index \* 130/);
  assert.match(template, /class="card-back \{\{back.arriving/);
  const retryKeys = copy(page.data.heroCards).map((card) => card.dealKey);
  finish(page._controller.getGame());
  page._controller.show();
  page.nextHand();
  assert.notDeepEqual(
    copy(page.data.heroCards).map((card) => card.dealKey),
    retryKeys,
  );
});

test('practice runout preserves Web rank visibility without modifying the engine deal or payouts', (t) => {
  const { page, flush } = setup(t);
  flush();
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  flush();
  const game = page._controller.getGame();
  const before = JSON.stringify({
    board: game.board,
    deck: game.deck,
    stats: game.stats,
    winners: game.winners,
  });
  page.finishHand();
  assert.equal(page.data.boardSlots.filter((card) => !card.empty).length, 5);
  assert.equal(
    page.data.heroRank,
    game.board.length === 5 && (game.revealed || game.showdown)
      ? evaluate([...game.players[0].hole, ...game.board]).label
      : '',
  );
  assert.ok(page.data.heroCards.every((card) => !card.best));
  assert.equal(
    JSON.stringify({
      board: game.board,
      deck: game.deck,
      stats: game.stats,
      winners: game.winners,
    }),
    before,
  );
});

test('secondary pages lock the home scroll and source titles navigate to a separate web page', (t) => {
  const { page, scrolls, navigations, audios } = setup(t);
  // Five action cues plus the two packaged champion cheers, each once.
  assert.deepEqual(
    audios.map((audio) => audio.src),
    [
      ...['fold', 'check', 'deal', 'win'].map(tableSound),
      ...['farewell', 'levelup', 'finaltable'].map(
        (name) => `wxfile://usr/noir-${name}-v${ceremonySounds.CEREMONY_SOUND_VERSION}.wav`,
      ),
      // Recordings follow once the sounds subpackage has loaded.
      tableSound('chip'),
      '/sounds/champion-cheer.m4a',
      '/sounds/crowned-cheer.m4a',
    ],
    'Each unique local effect is preloaded once on entry',
  );
  assert.ok(audios.every((audio) => audio.volume === 1));
  const beforeOverlay = scrolls.length;
  const beforeTarget = page.data.tableScrollTarget;
  for (const [open, close] of [
    ['openSettings', 'closeSettings'],
    ['openGuide', 'closeGuide'],
    ['openPots', 'closePots'],
    ['openActivity', 'closeActivity'],
  ]) {
    page[open]();
    assert.equal(page.data.homeLocked, true);
    assert.equal(page.data.tableScrollTarget, beforeTarget);
    page[close]();
    assert.equal(page.data.homeLocked, false);
    assert.equal(scrolls.length, beforeOverlay);
  }
  page.openSettings();
  page.viewProfile({ currentTarget: { dataset: { id: 'rook' } } });
  assert.deepEqual(copy(page.data.detailProfile.sources), []);
  const url = 'https://example.com/unlisted';
  page.openResearchSource({ currentTarget: { dataset: { url } } });
  assert.equal(navigations.length, 0);
  page.openResearchSource({ currentTarget: { dataset: { url: 'https://example.com/' } } });
  assert.equal(navigations.length, 0);
});

test('public flips stagger only newly dealt cards and details preserve their slots and anchors', (t) => {
  const { page } = setup(t);
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'call' } } });
  while (game.phase === 'playing') act(game, game.actor, 'call');
  advanceStreet(game);
  page._controller.show();
  assert.deepEqual(
    copy(page.data.board).map((card) => card.dealDelay),
    [0, 140, 280],
  );
  const top = page.data.publicTop;
  page.openPots();
  const keys = copy(page.data.boardSlots).map((card) => card.key);
  page.closePots();
  assert.deepEqual(
    copy(page.data.boardSlots).map((card) => card.key),
    keys,
  );
  while (game.phase === 'playing') act(game, game.actor, 'check');
  advanceStreet(game);
  page._controller.show();
  assert.deepEqual(
    copy(page.data.board).map((card) => card.arriving),
    [true, true, true, true],
  );
  assert.equal(page.data.board[3].dealDelay, 0);
  assert.equal(page.data.publicTop, top);
});

test('WeChat tablet rotation preserves the deal, settings dialog and pending actions', (t) => {
  const { page, info, jobs } = setup(t, {
    info: {
      screenWidth: 820,
      screenHeight: 1180,
      windowWidth: 820,
      windowHeight: 1180,
      statusBarHeight: 24,
    },
  });
  page.openSettings();
  const hand = page.data.hand;
  const cards = copy(page.data.heroCards);
  const pending = [...jobs.keys()];
  for (const size of [
    { windowWidth: 1180, windowHeight: 820 },
    { windowWidth: 820, windowHeight: 1180 },
  ]) {
    Object.assign(info, size);
    page.onResize();
    assert.equal(page.data.windowWidth, size.windowWidth);
    assert.equal(page.data.windowHeight, size.windowHeight);
    assert.equal(page.data.hand, hand);
    assert.deepEqual(copy(page.data.heroCards), cards);
    assert.equal(page.data.settingsOpen, true);
    assert.equal(page.data.pageOrientation, 'auto');
    assert.equal(page.data.liveDockHeight, size.windowWidth > size.windowHeight ? 152 : 208);
    assert.deepEqual([...jobs.keys()], pending);
    assert.ok(page.data.tableHeight > 0);
  }
});

test('WeChat rendered resize events override a stale window API through records and return', (t) => {
  const fixture = setup(t, {
    info: {
      screenWidth: 834,
      screenHeight: 1112,
      windowWidth: 834,
      windowHeight: 1112,
      statusBarHeight: 20,
    },
  });
  const { page } = fixture;
  page.openSettings();
  const before = JSON.stringify(page._controller.getGame());
  page.onResize({ detail: { size: { windowWidth: 1112, windowHeight: 834 } } });
  assert.equal(page.data.windowWidth, 1112);
  assert.equal(page.data.windowHeight, 834);
  assert.equal(page.data.liveDockHeight, 152);
  const records = secondaryPage(t, 'records/records.js', fixture);
  records.onLoad();
  records.onShow();
  assert.equal(records._screen, 834);
  records.onResize({ size: { windowWidth: 834, windowHeight: 1112 } });
  page.onShow();
  assert.equal(page.data.windowWidth, 834);
  assert.equal(page.data.windowHeight, 1112);
  assert.equal(page.data.liveDockHeight, 208);
  assert.equal(page.data.settingsOpen, true);
  assert.equal(JSON.stringify(page._controller.getGame()), before);
});

test('DevTools preview rotation reattaches the live deal to a rebuilt tablet page', (t) => {
  const { page, app, wx, definition, stack } = setup(t, {
    info: {
      screenWidth: 1080,
      screenHeight: 810,
      windowWidth: 1080,
      windowHeight: 810,
      safeArea: { top: 20, bottom: 810 },
      statusBarHeight: 20,
    },
  });
  wx.getDeviceInfo = () => ({ platform: 'devtools', model: 'iPad 7' });
  page.openSettings();
  const controller = page._controller;
  const game = controller.getGame();
  const portrait = {
    rendered: true,
    detail: { size: { windowWidth: 810, windowHeight: 1080 } },
  };
  // Preview delivers the new geometry to the outgoing page before recreating it.
  page.onResize(portrait);
  assert.equal(page.data.bottomInset, 0, 'Ignore the stale landscape coordinate frame');
  page.onUnload();
  const incoming = { ...definition, data: copy(definition.data), setData: page.setData };
  stack.splice(0, 1, incoming);
  incoming.onLoad();
  incoming.onReady();
  incoming.onResize(portrait);
  assert.equal(incoming._controller, controller);
  assert.equal(app.noirController, controller);
  assert.equal(incoming._controller.getGame(), game);
  assert.equal(incoming.data.waitingForSeat, false);
  assert.equal(incoming.data.settingsOpen, true);
  assert.equal(incoming.data.liveDockHeight, 208);
  assert.equal(incoming.data.bottomInset, 0);
  incoming.onUnload();
  const sameOrientation = { ...definition, data: copy(definition.data), setData: page.setData };
  stack.splice(0, 1, sameOrientation);
  sameOrientation.onLoad();
  sameOrientation.onReady();
  sameOrientation.onResize(portrait);
  assert.notEqual(
    sameOrientation._controller,
    controller,
    'Reload at the same orientation is a new page',
  );
  assert.equal(sameOrientation.data.settingsOpen, false);
  wx.getDeviceInfo = () => ({ platform: 'ios', model: 'iPad 7' });
  sameOrientation.onUnload();
});

test('WeChat records and source pages keep tablet rotation when resized or reopened', (t) => {
  const fixture = setup(t, {
    info: {
      screenWidth: 820,
      screenHeight: 1180,
      windowWidth: 820,
      windowHeight: 1180,
      statusBarHeight: 24,
    },
  });
  const records = secondaryPage(t, 'records/records.js', fixture);
  records.onLoad();
  records.onShow();
  records.data.collapsed = { kept: true };
  const before = JSON.stringify(fixture.page._controller.getGame());
  Object.assign(fixture.info, { windowWidth: 1180, windowHeight: 820 });
  records.onResize();
  assert.equal(records.data.pageOrientation, 'auto');
  assert.equal(records._screen, 820);
  assert.equal(records.data.collapsed.kept, true);
  assert.equal(JSON.stringify(fixture.page._controller.getGame()), before);
  const source = secondaryPage(t, 'source/source.js', fixture);
  source.onLoad({ url: encodeURIComponent('https://example.com') });
  source.onShow();
  source.onResize();
  assert.equal(source.data.pageOrientation, 'auto');
  assert.equal(source.data.url, 'https://example.com');
});
function reachHero(page) {
  const game = page._controller.getGame();
  while (game.phase === 'playing' && game.actor !== 0) act(game, game.actor, 'call');
  page._controller.show();
  return game;
}
function finish(game) {
  for (let count = 0; game.phase !== 'done'; count++) {
    assert.ok(count < 150);
    if (game.phase === 'between') advanceStreet(game);
    else act(game, game.actor, 'call');
  }
}
test('WeChat practice runout uses the shared engine without changing settlement or review cards', (t) => {
  const { page } = setup(t, { playerCount: 5 });
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  for (let step = 0; game.phase !== 'done'; step++) {
    assert.ok(step < 20);
    if (game.phase === 'between') advanceStreet(game);
    else act(game, game.actor, 'fold');
  }
  page._controller.show();
  assert.equal(page.data.canPracticeRunout, true);
  assert.equal(page.data.canRetry, true);
  assert.match(
    template,
    /wx:if="{{canRetry && !historyReadOnly}}"\s+class="retry-button pro-host"/,
  );
  assert.doesNotMatch(template, /wx:if="{{!canPracticeRunout}}"\s+class="retry-button"/);
  const before = copy({
    board: game.board,
    deck: game.deck,
    stats: game.stats,
    winners: game.winners,
    stacks: game.players.map((p) => p.stack),
  });
  page.finishHand();
  assert.equal(page.data.board.length, 5);
  assert.equal(page.data.canPracticeRunout, false);
  assert.deepEqual(
    copy({
      board: game.board,
      deck: game.deck,
      stats: game.stats,
      winners: game.winners,
      stacks: game.players.map((p) => p.stack),
    }),
    before,
  );
  assert.deepEqual(
    copy(page.data.board.map((c) => c.red)),
    game.practiceBoard.map((c) => c.suit === 1 || c.suit === 3),
  );
});
test('WeChat opponent review picker filters recorded actions and restores the full timeline', (t) => {
  const { page } = setup(t);
  page.setData({ reviewPerspective: 'opponent' });
  const report = {
    steps: [],
    opponents: [
      { name: 'Alex', actual: '跟注', named: true, profileName: '大注强攻' },
      { name: 'River', actual: '加注' },
      { name: 'Alex', actual: '弃牌' },
    ],
  };
  page.updateReview(report);
  assert.equal(page.data.opponentOptions[1], 'Alex，大注强攻');
  page.changeOpponentFilter({ detail: { value: '1' } });
  assert.equal(page.data.reviewSteps.length, 2);
  assert.ok(page.data.reviewSteps.every((step) => step.name === 'Alex'));
  page.changeOpponentFilter({ detail: { value: '0' } });
  assert.equal(page.data.reviewSteps.length, 3);
});
function text(value) {
  assert.equal(typeof value, 'string');
  assert.ok(value.trim());
  assert.ok(!value.includes('undefined'));
}

test('WeChat turn, fold, settlement and retry keep the table fixed while compacting unused actions', (t) => {
  assert.match(template, /class="action-notice"\s+wx:if="\{\{!compactActions\}\}"/);
  assert.match(template, /class="raise-controls" wx:if="\{\{!compactActions\}\}"/);
  assert.match(
    template,
    /height: {{tableHeight \+ tableHeaderHeight \+ tutorialCoachHeight \+ \(waitingForSeat \? 0 : historyReadOnly \|\| compactActions \? compactDockHeight : liveDockHeight\)}}px/,
  );
  assert.equal(cssNumber('.action-dock.compact-actions', 'height'), 64);
  assert.equal(
    cssNumber('.settled-buttons button', 'width'),
    100,
    'WeChat native button width must follow its grid cell instead of the platform default',
  );
  assert.equal(cssNumber('.settled-buttons button', 'min-width'), 0);
  const { page } = setup(t, { playerCount: 9 });
  const game = reachHero(page);
  const height = page.data.tableHeight;
  assert.equal(page.data.canAct, true);
  assert.equal(page.data.compactActions, false);
  assert.equal(page.data.heroStatus, undefined);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  assert.equal(page.data.canAct, false);
  assert.equal(page.data.heroFolded, true);
  assert.equal(page.data.compactActions, true);
  assert.equal(page.data.tableHeight, height);
  finish(game);
  page._controller.show();
  assert.equal(page.data.done, true);
  assert.equal(page.data.compactActions, true);
  assert.equal(page.data.tableHeight, height);
  page.retryHand();
  assert.equal(page.data.compactActions, false);
  assert.equal(page.data.tableHeight, height);
});

test('WeChat all-in waits retain the disabled Web action dock until settlement', (t) => {
  const { page } = setup(t);
  reachHero(page);
  page.preset({ currentTarget: { dataset: { preset: 'all' } } });
  page.act({ currentTarget: { dataset: { action: 'raise' } } });
  assert.equal(page.data.heroAllin, true);
  assert.equal(page.data.canAct, false);
  assert.equal(page.data.compactActions, false);
});

for (const playerCount of [5, 9]) {
  for (const info of [
    { windowWidth: 320, windowHeight: 568, statusBarHeight: 20, safeArea: { bottom: 568 } },
    { windowWidth: 390, windowHeight: 844, statusBarHeight: 47, safeArea: { bottom: 810 } },
  ]) {
    test(`WeChat ${playerCount}-seat page fills its first-screen table at ${info.windowWidth}x${info.windowHeight}`, (t) => {
      const { page } = setup(t, { playerCount, info });
      assert.equal(page.data.seats.length, playerCount - 1);
      assert.equal(page.data.windowHeight, info.windowHeight);
      assert.equal(
        page.data.tableHeight + page.data.topInset + page.data.bottomInset + 304,
        info.windowHeight,
      );
      const height = page.data.tableHeight;
      const game = reachHero(page);
      page.act({ currentTarget: { dataset: { action: 'fold' } } });
      finish(game);
      page._controller.show();
      assert.equal(page.data.done, true);
      assert.equal(page.data.tableHeight, height, 'settlement must preserve the live table budget');
      page.retryHand();
      assert.equal(page.data.done, false);
      assert.equal(page.data.tableHeight, height, 'retry cannot resize the table');
      assert.match(stylesheet, /\.action-dock\s*\{[^}]*flex:\s*0 0 154px/s);
    });
  }
}

test('WeChat Page presents completed shared review copy and per-decision advice', (t) => {
  const { page, flush, toasts } = setup(t);
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  finish(game);
  page._controller.show();
  page.openReview();
  assert.equal(page.data.reviewOpen, true);
  assert.equal(page.data.reviewData.loading, true);
  flush();
  const report = page.data.reviewData;
  assert.equal(report.loading, false);
  assert.equal(report.hand, game.hand);
  for (const field of ['scope', 'profit']) text(report[field]);
  assert.equal('summary' in report, false);
  assert.doesNotMatch(template, /review-summary|reviewData\.summary|reviewData\.title/);
  assert.equal(report.steps.length, 1);
  for (const field of ['street', 'actual', 'suggestion', 'reason', 'followUp'])
    text(report.steps[0][field]);
  assert.match(report.steps[0].suggestion, /^建议(?:弃牌|过牌|跟注|全下|短全下|加注|下注)/);
  // A badge names only a different action; an affirmed or repeated one is silent.
  assert.equal(
    report.steps[0].label,
    report.steps[0].keep || report.steps[0].suggestion === '建议' + report.steps[0].actual
      ? ''
      : report.steps[0].suggestion,
  );
  assert.equal(report.steps[0].ev, undefined);
  assert.ok(Array.isArray(report.activity));
  // The hand activity opens by default and still folds.
  assert.equal(page.data.reviewActivityOpen, true);
  page.toggleReviewActivity();
  assert.equal(page.data.reviewActivityOpen, false);
  page.toggleReviewActivity();
  assert.ok(page.data.reviewActivity.some((event) => event.emphasized));
  assert.equal(report.steps[0].cards.length, 2);
  assert.ok(report.steps[0].evidence.length >= 4);
  assert.ok(report.activity.length > 0);
  assert.doesNotMatch(
    template,
    /你当时选择|它当时选择|下次怎么调整|实际执行记录|逐步查看它当时如何判断/,
  );
  assert.match(template, /当时的关键信息/);
  assert.match(template, /!selectedReviewStep.keep/);
  assert.doesNotMatch(
    template,
    /opponent-metrics|selectedReviewStep\.metrics\b|selectedReviewStep\.ev\b/,
  );
  assert.equal(toasts.length, 0);
  page.closeReview();
  assert.equal(page.data.reviewOpen, false);
});

test('WeChat Page automatically saves settings and changes the requested next hand', (t) => {
  const { page, preferences } = setup(t);
  page.openSettings();
  page.changeSwitch({ currentTarget: { dataset: { key: 'sound' } }, detail: { value: false } });
  page.changeCount({ detail: { value: '4' } });
  page.changeDifficulty({ currentTarget: { dataset: { value: 'hard' } } });
  page.changeEmotion({ detail: { value: '2' } });
  page.changeSeat({ currentTarget: { dataset: { id: '1' } }, detail: { value: '1' } });
  const saved = JSON.parse(preferences.get('noir-wechat-settings-v1'));
  assert.equal(saved.sound, false);
  assert.equal(saved.playerCount, 9);
  assert.equal(page.data.activePlayerCount, 6);
  assert.notEqual(page.data.settings.playerCount, page.data.activePlayerCount);
  assert.equal(saved.difficulty, 'hard');
  assert.equal(saved.emotionMode, 'lively');
  assert.equal(saved.assignments[1], 'rook');
  assert.equal(
    page._controller.getGame().players.length,
    6,
    'an active hand keeps its original table',
  );
  page.closeSettings();
  assert.equal(page.data.settingsOpen, false);
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  finish(game);
  page._controller.show();
  page.nextHand();
  assert.equal(page.data.seats.length, 8);
  assert.equal(page.data.activePlayerCount, page.data.settings.playerCount);
  assert.equal(page.data.seats[0].profileId, 'rook');
  assert.equal(page.data.seats[0].portrait, '/assets/portraits/rook.jpg');
});

test('WeChat settings expose compact blinds, validate raw edits in red and apply queued amounts after retry', (t) => {
  const { page, preferences } = setup(t);
  const game = reachHero(page);
  page._controller.hide();
  const before = copy(game);
  page.openSettings();
  assert.equal(page.data.configuredSmallBlindText, '100');
  assert.equal(page.data.configuredBigBlindText, '200');
  page.editSmallBlind();
  assert.equal(page.data.smallBlindEditing, true);
  assert.equal(page.data.smallBlindDraft, '100');
  for (const value of ['0', '-25', '50.5', '1K', '50025']) {
    const stored = preferences.get('noir-wechat-settings-v1');
    page.changeSmallBlind({ detail: { value } });
    page.finishSmallBlindEdit();
    assert.equal(page.data.smallBlindEditing, true);
    assert.equal(page.data.stakesError, '小盲只能输入25的正整数倍，且不超过50K。');
    assert.equal(preferences.get('noir-wechat-settings-v1'), stored);
    assert.deepEqual(game, before);
  }
  page.changeSmallBlind({ detail: { value: '50000' } });
  page.finishSmallBlindEdit();
  assert.equal(page.data.smallBlindEditing, false);
  assert.equal(page.data.stakesError, '');
  assert.equal(page.data.configuredSmallBlindText, '50K');
  assert.equal(page.data.configuredBigBlindText, '100K');
  assert.equal(page.data.stakesNotice, '下一手起始盲注50K/100K·筹码恢复为10M，统计重新开始');
  assert.deepEqual(game, before);
  page.editSmallBlind();
  assert.equal(
    page.data.smallBlindDraft,
    '50000',
    'An edit uses full digits rather than a K display',
  );
  page.closeSettings();
  finish(game);
  page._controller.show();
  page.retryHand();
  page._controller.hide();
  assert.equal(page.data.blindText, '100 / 200');
  assert.equal(page.data.pendingStakes, true);
  finish(game);
  page.nextHand();
  assert.equal(page.data.blindText, '50K / 100K');
  assert.equal(page.data.pendingStakes, false);
  assert.equal(page._controller.getGame().stats.hands, 0);
  assert.ok(
    page._controller.getGame().players.every((player) => player.stack + player.total === 10000000),
  );
  assert.match(template, /id="small-blind-button"/);
  assert.match(template, /id="small-blind-input"/);
  assert.match(template, /id="stakes-error" class="stakes-error"/);
  assert.match(stylesheet, /\.stakes-error\s*\{[^}]*color: #ff8e95/s);
});

test('WeChat Page stops and destroys native audio plus pending work when backgrounded', (t) => {
  const { page, audios, jobs } = setup(t, { waiting: true });
  assert.ok(
    audios.every((audio) => !audio.played),
    'Never replay startup audio before a gesture',
  );
  page.joinTable();
  page.call('setPreference', 'sound', false);
  page.call('setPreference', 'sound', true);
  assert.ok(audios.some((audio) => audio.src === tableSound('deal') && audio.played));
  page.playSound('check');
  page.playSound('fold');
  assert.ok(audios.some((audio) => audio.src === tableSound('check')));
  assert.ok(audios.some((audio) => audio.src === tableSound('fold')));
  page.onHide();
  assert.equal(jobs.size, 0);
  assert.equal(page._audio.length, 0);
  assert.ok(audios.every((audio) => audio.stopped && audio.destroyed));
  page.onShow();
  assert.ok(jobs.size > 0, 'foreground resumes a fresh bot schedule');
});

test('WeChat showdown visibility has its own initialized boolean rather than an array-length binding', (t) => {
  const { page } = setup(t);
  assert.equal(page.data.hasShowdown, false);
  finish(page._controller.getGame());
  page._controller.show();
  assert.equal(page.data.hasShowdown, true);
  assert.ok(page.data.showdown.length > 0);
  assert.match(template, /wx:if="{{hasShowdown}}" class="showdown-stage"/);
  page.nextHand();
  assert.equal(page.data.hasShowdown, false);
});
test('WeChat record return and hot reload rebuild missing sound fields without duplicate contexts', (t) => {
  const { page, audios } = setup(t);
  page.stopSounds();
  delete page._audio;
  delete page._soundPool;
  page._browsingRecords = true;
  assert.doesNotThrow(() => page.onShow());
  assert.ok(page._audio.length > 0);
  const restored = [...page._audio];
  const count = audios.length;
  page.preloadSounds();
  assert.equal(audios.length, count);
  assert.deepEqual([...page._audio], restored);
  // A reload may retain the contexts but lose the lookup map. Rebuild once,
  // destroying those orphaned contexts rather than leaking another sound pool.
  delete page._soundPool;
  page.preloadSounds();
  assert.ok(restored.every((audio) => audio.destroyed));
  assert.equal(page._audio.length, restored.length);
  page.onHide();
  assert.equal(page._audio.length, 0);
});
test('WeChat boosted sound cues keep only the latest context active and respect all playback gates', (t) => {
  const { page, audios, app } = setup(t, { waiting: true });
  let ducks = 0;
  app.noirMusic = { duck: () => ducks++, unlock() {}, setEnabled() {} };
  const fold = page._soundPool.fold;
  const call = page._soundPool.chip;
  const snapshots = () => audios.map((audio) => [audio.playCount || 0, audio.stopCount || 0]);
  let before = snapshots();
  page.playSound('fold');
  assert.deepEqual(snapshots(), before, 'No gesture must neither stop nor play a cue');
  assert.equal(ducks, 0);
  page.joinTable();
  page.playSound('fold');
  assert.equal(fold.playCount, 1);
  assert.equal(fold.seekPosition, 0);
  assert.deepEqual(
    audios.filter((audio) => audio.playing),
    [fold],
  );
  assert.equal(fold.stopCount, undefined, 'Idle contexts are not stopped on join');
  const stopped = fold.stopCount || 0;
  page.playSound('call');
  assert.equal(fold.stopCount, stopped + 1);
  assert.equal(call.playCount, 1);
  assert.equal(call.seekPosition, 0);
  assert.equal(call.src, '/sounds/chip.wav');
  page.playSound('raise');
  assert.equal(call.playCount, 2, 'Raise and call reuse the same recorded chip context');
  assert.equal(ducks, 0, 'Playing cues must leave background music volume alone');
  assert.deepEqual(
    audios.filter((audio) => audio.playing),
    [call],
  );
  page.call('setPreference', 'sound', false);
  const mutedPlays = audios.map((audio) => audio.playCount || 0);
  const emitted = [];
  const playSound = page.playSound;
  page.playSound = (name) => {
    emitted.push(name);
    playSound.call(page, name);
  };
  reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  assert.deepEqual(emitted, [], 'Muted controller actions never dispatch sound cues');
  assert.deepEqual(
    audios.map((audio) => audio.playCount || 0),
    mutedPlays,
  );
  page.call('setPreference', 'sound', true);
  assert.equal(emitted.at(-1), 'deal', 'The authoritative unmute cue can precede the updated view');
  page.onHide();
  assert.ok(audios.every((audio) => !audio.playing && audio.destroyed));
  before = snapshots();
  page.playSound('fold');
  assert.deepEqual(snapshots(), before, 'Hidden callbacks cannot recreate or replay audio');
  page.onShow();
  const restored = page._soundPool.fold;
  assert.notEqual(restored, fold);
  page.playSound('fold');
  assert.equal(restored.playCount, 1);
  assert.deepEqual(
    audios.filter((audio) => audio.playing),
    [restored],
  );
  assert.equal(restored.volume, 1);
});

test('WeChat reserves a capsule row above the Web navigation and settings', (t) => {
  const { page } = setup(t);
  assert.equal(page.data.compactNav, false);
  assert.match(template, /padding-top: \{\{topInset \+ 36\}\}px/);
  assert.match(template, /class="modal settings-modal"/);
  assert.match(template, /top: \{\{topInset \+ 36\}\}px/);
});

test('WeChat capsule measurement falls back safely when absent, invalid or throwing', (t) => {
  for (const menuRect of [
    undefined,
    { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
    { left: 20, right: 900, top: 24, bottom: 56, width: 87, height: 32 },
    () => {
      throw new Error('not ready');
    },
  ]) {
    const { page } = setup(t, { menuRect });
    assert.equal(page.data.navRightInset, 104);
    assert.equal(page.data.tableHeight + page.data.topInset + page.data.bottomInset + 304, 844);
  }
});

test('WeChat profile parameters keep stable unique keys when values repeat', (t) => {
  const { page } = setup(t);
  page.viewProfile({ currentTarget: { dataset: { id: 'balanced' } } });
  const rows = page.data.detailProfile.axisRows;
  assert.deepEqual(
    rows.map((row) => row.value),
    [50, 50, 40, 50, 20],
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, 5);
  assert.deepEqual(
    rows.map((row) => row.label),
    ['入池宽度', '进攻倾向', '诈唬倾向', '跟到底倾向', '强牌诱导'],
  );
  assert.match(template, /wx:for="\{\{detailProfile.axisRows\}\}" wx:key="id"/);
  page.viewProfile({ currentTarget: { dataset: { id: 'rook' } } });
  assert.deepEqual(
    page.data.detailProfile.axisRows.map((row) => row.id),
    rows.map((row) => row.id),
  );
  page.closeProfile();
  assert.equal(page.data.detailProfile, null);
});

// Screen geometry a WeChat selector query reports for the settings: the
// scroll view, its offset, the style grid and its cards.
function settingsLayoutQuery(page, layout) {
  let measured = 0;
  const create = () => {
    const results = [];
    let target;
    const query = {
      select(selector) {
        target = selector;
        return query;
      },
      selectAll(selector) {
        target = selector;
        return query;
      },
      boundingClientRect() {
        const gridTop = layout.grid.top - layout.scrollTop;
        if (target === '#settings-scroll')
          results.push({ ...layout.view, bottom: layout.view.top + layout.view.height });
        else if (target === '.profile-grid') results.push({ ...layout.grid, top: gridTop });
        else
          results.push(
            page.data.profiles.map((profile, i) => ({
              dataset: { id: profile.id },
              left: layout.grid.left + (i % 2) * 170,
              width: 160,
              top: gridTop + Math.floor(i / 2) * 120,
              height: 110,
            })),
          );
        return query;
      },
      scrollOffset() {
        results.push({ scrollTop: layout.scrollTop });
        return query;
      },
      exec(callback) {
        measured++;
        callback(results);
      },
    };
    return query;
  };
  return { create, measured: () => measured };
}

test('WeChat opens a style introduction in one update, placed as on Web over the choices', (t) => {
  const { page, wx } = setup(t);
  const layout = {
    view: { top: 100, height: 600 },
    scrollTop: 0,
    grid: { top: 400, left: 20, width: 340, height: 500 },
  };
  const query = settingsLayoutQuery(page, layout);
  wx.createSelectorQuery = query.create;
  page.openSettings();
  assert.equal(query.measured(), 1, 'Opening settings measures the choices once');
  const updates = [];
  const setData = page.setData;
  page.setData = function (value, callback) {
    updates.push(Object.keys(value).sort());
    return setData.call(this, value, callback);
  };
  const web = () =>
    profileDetailBounds({
      region: { top: layout.grid.top - layout.scrollTop, height: layout.grid.height },
      viewport: { top: layout.view.top, bottom: layout.view.top + layout.view.height },
      clientHeight: layout.view.height,
    });
  const open = (id) => {
    updates.length = 0;
    page.viewProfile({ currentTarget: { dataset: { id } } });
    return copy(page.data.detailBounds);
  };
  // The choices sit low: it starts 200px above them to fit, as on Web.
  let bounds = open('rook');
  assert.deepEqual(updates, [['detailBounds', 'detailProfile', 'selectedProfile']]);
  assert.deepEqual({ top: bounds.top, height: bounds.height }, web());
  assert.deepEqual([bounds.top, bounds.height], [-200, 500]);
  assert.equal(page.data.selectedProfile, 'rook');
  // Content above the choices grew after the measurement: the check after
  // opening moves it once.
  page.closeProfile();
  layout.grid.top += 40;
  bounds = open('vale');
  assert.deepEqual(updates, [
    ['detailBounds', 'detailProfile', 'selectedProfile'],
    ['detailBounds'],
  ]);
  assert.deepEqual({ top: bounds.top, height: bounds.height }, web());
  // Scrolled to the choices: it starts at their top.
  page.closeProfile();
  layout.scrollTop = 250;
  page.settingsScrolled({ detail: { scrollTop: 250 } });
  bounds = open('owen');
  assert.equal(updates.length, 1);
  assert.deepEqual({ top: bounds.top, height: bounds.height }, web());
  assert.equal(bounds.top, 0);
  page.closeProfile();
  assert.deepEqual([page.data.detailProfile, page.data.detailBounds], [null, null]);
  // The introduction is part of the scrolling settings, over the choices.
  const order = [
    'id="settings-scroll"',
    'class="profile-stage ',
    'class="profile-grid"',
    'class="profile-detail is-revealing"',
    'class="settings-save-row"',
  ].map((marker) => template.indexOf(marker));
  assert.ok(
    order.every((index, i) => index > 0 && (i === 0 || index > order[i - 1])),
    String(order),
  );
});

function cssNumber(selector, property) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = stylesheet.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`));
  assert.ok(rule, `missing geometry rule ${selector}`);
  const declaration = rule[1].match(new RegExp(`(?:^|[;\\n])\\s*${property}:\\s*([\\d.]+)`));
  assert.ok(declaration, `missing ${selector} ${property}`);
  return Number(declaration[1]);
}

function intersects(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

test('large portrait tablets reserve five larger public positions through settlement and resizing', (t) => {
  const info = { windowWidth: 1032, windowHeight: 1376, statusBarHeight: 24 };
  const { page } = setup(t, { playerCount: 9, info });
  assert.equal(page.data.boardTwoRows, false);
  assert.ok(page.data.cardWidth >= 94, 'Felt space may enlarge the baseline public cards');
  const initialBoardWidth = page.data.boardWidth;
  assert.equal(initialBoardWidth, 5 * page.data.cardWidth + 16);
  assert.equal(page.data.boardSlots.length, 5);
  const tableHeight = page.data.tableHeight;
  for (const board of [
    [],
    [{ key: 'a' }],
    Array.from({ length: 5 }, (_, i) => ({ key: `c${i}` })),
  ]) {
    assert.equal(page.publicLayout(board).boardWidth, initialBoardWidth);
    assert.equal(page.publicLayout(board).boardSlots.length, 5);
  }
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  finish(game);
  page._controller.show();
  assert.equal(page.data.done, true);
  assert.equal(page.data.tableHeight, tableHeight);
  Object.assign(info, { windowWidth: 960, windowHeight: 1440 });
  page.onResize();
  assert.ok(page.data.cardWidth >= 94);
  assert.equal(page.data.boardWidth, 5 * page.data.cardWidth + 16);
  Object.assign(info, { windowWidth: 820, windowHeight: 1180 });
  page.onResize();
  // Board and hole cards read as one size: within 10% of each other.
  assert.ok(page.data.cardWidth >= 94);
  assert.ok(
    Math.max(page.data.cardWidth, page.data.heroWidth) <=
      Math.min(page.data.cardWidth, page.data.heroWidth) * 1.1 + 1,
  );
  assert.equal(
    page.data.boardWidth,
    page.data.boardTwoRows ? 3 * page.data.cardWidth + 8 : 5 * page.data.cardWidth + 16,
  );
  Object.assign(info, { windowWidth: 1032, windowHeight: 1099 });
  page.onResize();
  assert.ok(page.data.cardWidth >= 94);
  assert.equal(page.data.boardWidth, 5 * page.data.cardWidth + 16);
  Object.assign(info, { windowWidth: 1101, windowHeight: 1440 });
  page.onResize();
  assert.ok(page.data.cardWidth >= 61);
  assert.equal(
    page.data.boardWidth,
    page.data.boardTwoRows ? 3 * page.data.cardWidth + 8 : 5 * page.data.cardWidth + 16,
  );
});

for (const playerCount of [5, 6, 7, 8, 9]) {
  for (const info of [
    { windowWidth: 320, windowHeight: 568, statusBarHeight: 20, safeArea: { bottom: 568 } },
    { windowWidth: 390, windowHeight: 667, statusBarHeight: 20, safeArea: { bottom: 667 } },
  ]) {
    test(`WeChat ${playerCount}-seat ${info.windowWidth}x${info.windowHeight} showdown keeps all cards and captions clear of the hero`, (t) => {
      const { page } = setup(t, { playerCount, info });
      const game = page._controller.getGame();
      finish(game);
      page._controller.show();
      assert.equal(page.data.done, true);
      assert.ok(page.data.seats.every((seat) => seat.cards.length === 2 && seat.rank));
      const height = page.data.arenaHeight;
      const width = page.data.arenaWidth;
      assert.equal(page.data.phoneLayout, true);
      assert.ok(height * page.data.arenaScale <= page.data.tableHeight + 0.01);
      assert.match(template, /wx:for="\{\{phoneSeats\}\}"/);
      const heroWidth = 2 * page.data.heroWidth + 7;
      const hero = {
        left: (width - heroWidth) / 2,
        right: (width + heroWidth) / 2,
        top: page.data.hero.top,
        bottom: page.data.hero.top + page.data.hero.height,
      };
      const community = {
        left: (width - page.data.boardWidth) / 2,
        right: (width + page.data.boardWidth) / 2,
        top: page.data.publicTop,
        bottom: page.data.publicTop + page.data.publicHeight,
      };
      assert.ok(community.bottom + 24 <= hero.top);
      const bounds = page.data.phoneSeats.flatMap((seat) =>
        seat.parts.map((part) => ({
          id: seat.id,
          left: seat.left + part.left,
          right: seat.left + part.left + part.width,
          top: seat.top + part.top,
          bottom: seat.top + part.top + part.height,
        })),
      );
      for (const seat of bounds) {
        assert.ok(seat.top >= 0 && seat.left >= 0 && seat.right <= width);
        assert.ok(seat.bottom <= height);
        assert.equal(intersects(seat, hero), false, `seat ${seat.id} clears the hero cards`);
        for (const part of page.data.public.parts) {
          const box = {
            left: page.data.public.left + part.left,
            right: page.data.public.left + part.left + part.width,
            top: page.data.public.top + part.top,
            bottom: page.data.public.top + part.top + part.height,
          };
          assert.equal(intersects(seat, box), false, `seat ${seat.id} clears the public content`);
        }
      }
      for (let i = 0; i < bounds.length; i++) {
        for (let j = i + 1; j < bounds.length; j++) {
          if (bounds[i].id === bounds[j].id) continue;
          assert.equal(
            intersects(bounds[i], bounds[j]),
            false,
            'revealed seat cards and captions do not collide',
          );
        }
      }
    });
  }
}

test('WeChat exposes original character descriptions without source links or photo credits', (t) => {
  const { page, clipboard } = setup(t, { playerCount: 9 });
  const profiles = page.data.profiles.filter((p) => p.id !== 'balanced');
  assert.equal(profiles.length, 7);
  for (const profile of profiles) {
    page.viewProfile({ currentTarget: { dataset: { id: profile.id } } });
    const detail = page.data.detailProfile;
    assert.equal(detail.character.sections.length, 5);
    assert.equal(detail.research, undefined);
    assert.equal(detail.portraitCredit, undefined);
    assert.deepEqual(copy(detail.sources), []);
    const length = clipboard.length;
    page.copyResearchSource({
      currentTarget: { dataset: { url: 'https://example.com/unlisted' } },
    });
    assert.equal(clipboard.length, length);
    page.closeProfile();
  }
  assert.match(template, /detailProfile.character.sections/);
  assert.doesNotMatch(template, /公开资料|履历摘录|公开打法样本|detailProfile.research|头像：/);
});

test('WeChat public card rows use the measured corridor and stay fixed from deal to settlement and resize', (t) => {
  const { page, info } = setup(t, {
    playerCount: 9,
    info: { windowWidth: 320, windowHeight: 667, statusBarHeight: 20, safeArea: { bottom: 667 } },
  });
  // A crowded phone shows board and hole cards at one size.
  assert.equal(page.data.cardWidth, page.data.heroWidth);
  assert.ok(page.data.cardWidth * page.data.arenaScale >= 27);
  assert.equal(
    page.data.boardWidth,
    page.data.boardTwoRows ? 3 * page.data.cardWidth + 8 : 5 * page.data.cardWidth + 16,
  );
  const rows = page.data.boardTwoRows;
  assert.equal(page.data.boardSlots.length, 5);
  assert.ok(page.data.boardSlots.every((card) => card.empty));
  const budget = page.data.tableHeight;
  const originalCardWidth = page.data.cardWidth;
  const originalBoardWidth = page.data.boardWidth;
  finish(page._controller.getGame());
  page._controller.show();
  assert.equal(page.data.boardSlots.length, 5);
  assert.ok(page.data.boardSlots.every((card) => !card.empty));
  assert.equal(page.data.tableHeight, budget);
  assert.equal(page.data.boardTwoRows, rows);
  assert.equal(page.data.cardWidth, originalCardWidth);
  assert.equal(page.data.boardWidth, originalBoardWidth);
  Object.assign(info, { windowWidth: 390, windowHeight: 900, safeArea: { bottom: 900 } });
  page.onResize();
  assert.equal(page.data.boardSlots.length, 5);
  assert.ok(page.data.cardWidth >= 61);
  assert.equal(
    page.data.boardWidth,
    page.data.boardTwoRows ? 3 * page.data.cardWidth + 8 : 5 * page.data.cardWidth + 16,
  );
  Object.assign(info, { windowWidth: 820, windowHeight: 1180, safeArea: { bottom: 1180 } });
  page.onResize();
  assert.equal(page.data.boardSlots.length, 5);
  assert.ok(page.data.cardWidth * page.data.arenaScale >= 70);
  assert.equal(
    page.data.boardWidth,
    page.data.boardTwoRows ? 3 * page.data.cardWidth + 8 : 5 * page.data.cardWidth + 16,
  );
});

test('WeChat five-player layout keeps two players near the crown and two around the waist', (t) => {
  const { page } = setup(t, { playerCount: 5 });
  const seats = page.data.seats;
  assert.ok(seats[0].x < 20 && seats[3].x > 80);
  assert.ok(seats[0].y >= 40 && seats[0].y <= 55);
  assert.equal(seats[0].y, seats[3].y);
  assert.ok(seats[1].x >= 25 && seats[2].x <= 75);
  assert.ok(seats[1].y <= 20 && seats[2].y <= 20);
  assert.equal(cssNumber('.seat-hole', 'height'), cssNumber('.seat-hole.revealed-hole', 'height'));
  assert.equal(
    cssNumber('.table-short .seat-hole', 'height'),
    cssNumber('.table-short .seat-hole.revealed-hole', 'height'),
  );
});

for (const playerCount of [6, 8]) {
  test(`WeChat ${playerCount}-seat crown stays on the rail before and after reveal`, (t) => {
    const { page } = setup(t, { playerCount });
    const crown = page.data.seats.find((seat) => seat.x === 50);
    assert.ok(crown);
    assert.equal(crown.y, 0);
    const profileTop = cssNumber('.seat-hole', 'height');
    const railTop = cssNumber('.table-area:not(.table-short) .felt-crowned', 'top');
    assert.ok(profileTop < railTop);
    assert.ok(profileTop + cssNumber('.seat-body', 'min-height') > railTop);
    assert.equal(profileTop, cssNumber('.seat-hole.revealed-hole', 'height'));
    const before = page.data.seats.map(({ id, x, y }) => ({ id, x, y }));
    finish(page._controller.getGame());
    page._controller.show();
    assert.deepEqual(
      page.data.seats.map(({ id, x, y }) => ({ id, x, y })),
      before,
    );
  });
}

test('WeChat transient same-width window changes preserve the shared live and history budget', (t) => {
  const { page, info } = setup(t);
  const cards = copy(page.data.heroCards);
  const height = page.data.tableHeight;
  info.windowHeight = 200;
  page.onResize();
  assert.equal(page.data.tableHeight, height);
  assert.ok(Number.isFinite(page.data.arenaWidth));
  assert.ok(Number.isFinite(page.data.boardWidth));
  info.windowHeight = 844;
  page.onResize();
  assert.ok(page.data.arenaScale > 0 && page.data.arenaScale <= 1);
  assert.deepEqual(copy(page.data.heroCards), cards);
});

test('Chinese-only settings start with sound enabled and select real dark options without changing the deal', (t) => {
  const { page } = setup(t);
  assert.equal(page.data.settings.sound, true);
  assert.doesNotMatch(template, /语言|Language|languageOptions/);
  assert.doesNotMatch(template, /<picker\b|⚙|⌄/);
  const before = JSON.stringify(page._controller.getGame());
  page.openSettings();
  page.openSelect({ currentTarget: { dataset: { field: 'count' } } });
  assert.deepEqual(page.data.selection.options, ['5 人', '6 人', '7 人', '8 人', '9 人']);
  page.chooseSelect({ currentTarget: { dataset: { index: 4 } } });
  assert.equal(page.data.selection, null);
  assert.equal(page.data.settings.playerCount, 9);
  assert.equal(JSON.stringify(page._controller.getGame()), before);
  assert.match(template, /top: 0; bottom: 0;.*padding-bottom: \{\{16 \+ bottomInset\}\}px/);
  const config = JSON.parse(
    readFileSync(new URL('../../miniprogram/pages/table/table.json', import.meta.url)),
  );
  assert.equal(config.disableScroll, true);
});

test('seat inspection is available only after settlement and does not alter cards, statistics or payouts', (t) => {
  const { page } = setup(t);
  assert.equal(page._controller.peek(1), false);
  const game = page._controller.getGame();
  finish(game);
  page._controller.show();
  const before = JSON.stringify(game);
  const shown = page.data.seats[0].revealed;
  page.peekSeat({ currentTarget: { dataset: { id: 1 } } });
  assert.equal(page.data.seats[0].revealed, !shown);
  page.peekSeat({ currentTarget: { dataset: { id: 1 } } });
  assert.equal(page.data.seats[0].revealed, shown);
  assert.equal(JSON.stringify(game), before);
});

test('settings keep eight assignable seats and retain off-table choices for the next hand', (t) => {
  const { page } = setup(t, { playerCount: 5 });
  assert.equal(page.data.seatSettings.length, 8);
  assert.equal(page.data.seatSettings.filter((s) => s.offTable).length, 4);
  const before = JSON.stringify(page._controller.getGame());
  const index = page.data.profiles.findIndex((p) => p.id === 'rook');
  page.changeSeat({ currentTarget: { dataset: { id: 8 } }, detail: { value: index } });
  assert.equal(JSON.stringify(page._controller.getGame()), before);
  assert.equal(page.data.seatSettings[7].profileName, '大注强攻');
  assert.match(page.data.seatSettings[7].portrait, /rook/);
  page.changeCount({ detail: { value: 4 } });
  finish(page._controller.getGame());
  page._controller.show();
  page.nextHand();
  assert.equal(page._controller.getGame().players[8].botProfile, 'rook');
});

test('dropdown data anchors the options below the original control and settings have no reset footer', (t) => {
  const { page } = setup(t);
  page.openSelect({ currentTarget: { dataset: { field: 'count' } } });
  assert.equal(page.data.selection.top, 308);
  assert.equal(page.data.selection.width, 110);
  assert.ok(page.data.selection.left + page.data.selection.width <= page.data.windowWidth - 8);
  assert.doesNotMatch(template, /selection-close|settings-footer/);
  assert.match(template, /top: 0; bottom: 0;/);
});

test('WeChat render-layer rail previews survive public redraws and retain release position', (t) => {
  const { page } = setup(t);
  reachHero(page);
  page._controller.show();
  const before = copy(page.data),
    hand = copy(page._controller.getGame());
  const position = 318725;
  page.previewRaise({ detail: { value: position } });
  assert.equal(page._audioUnlocked, true);
  assert.equal(
    page.data.raiseText,
    compactChips(betSizing.sliderRaiseTo(page.raiseView(), position)),
  );
  assert.equal(page.data.sliderValue, before.sliderValue, 'native thumb owns its moving position');
  assert.equal(page.data.raiseTo, before.raiseTo);
  assert.deepEqual(copy(page._controller.getGame()), hand);
  const caption = page.data.raiseText;
  page._controller.show();
  assert.equal(
    page.data.raiseText,
    caption,
    'a public redraw must not overwrite an active preview',
  );
  assert.equal(
    page.data.sliderValue,
    before.sliderValue,
    'do not echo a bound value during a drag',
  );
  page.changeRaise({ detail: { value: position } });
  assert.equal(page.data.sliderValue, position);
  assert.equal(page.data.raiseTo % page.data.chipUnit, 0);
  page._controller.show();
  assert.equal(page.data.sliderValue, position, 'unrelated render cannot snap the thumb');
  assert.match(template, /catchtouchmove="\{\{rail.move\}\}"/);
  assert.match(template, /change:control="\{\{rail.sync\}\}"/);
  assert.equal(page.data.raiseDragging, false);
  assert.doesNotMatch(template, /<slider\b/);
  assert.match(template, /class="raise-thumb"/);
  assert.match(stylesheet, /\.raise-thumb\s*\{[^}]*width: 15px;[^}]*height: 15px;/s);
});

test('WeChat rejects late render-layer messages after commit, resize, hide and preset', (t) => {
  const { page } = setup(t);
  reachHero(page);
  const key = page.data.raiseControl.key;
  const message = { key, id: 1, position: 731234 };
  page.railPreview(message);
  page.railCommit(message);
  assert.equal(page.data.sliderValue, 731234);
  page.railPreview({ ...message, position: 1000000 });
  assert.equal(page._raiseGesture, null);
  assert.equal(page.data.sliderValue, 731234);
  page.railPreview({ key, id: 2, position: 100000 });
  page.preset({ currentTarget: { dataset: { preset: 'pot' } } });
  const selected = page.data.sliderValue;
  page.railCommit({ key, id: 2, position: 100000 });
  assert.equal(page.data.sliderValue, selected);
  const current = { key: page.data.raiseControl.key, id: 3, position: 900000 };
  page.railPreview(current);
  page.onHide();
  page.railCommit(current);
  assert.equal(page.data.sliderValue, selected);
  assert.equal(page.data.raiseControl.enabled, false);
});

test('WeChat ignores late slider events after hide and cancels a preview without committing it', (t) => {
  const { page } = setup(t);
  reachHero(page);
  page._controller.show();
  const amount = page.data.raiseTo;
  page.previewRaise({ detail: { value: betSizing.RAISE_SLIDER_MAX } });
  page.cancelRaise();
  assert.equal(page.data.raiseTo, amount);
  assert.equal(page.data.raiseText, compactChips(amount));
  page.onHide();
  page.previewRaise({ detail: { value: betSizing.RAISE_SLIDER_MAX } });
  page.changeRaise({ detail: { value: betSizing.RAISE_SLIDER_MAX } });
  assert.equal(page.data.raiseTo, amount);
  assert.equal(page._raiseGesture, null);
});

test('WeChat entry gesture unlocks the first full deal cue using the short-audio backend', (t) => {
  const { page, audios, app } = setup(t, { waiting: true });
  let unlocks = 0;
  app.noirMusic = {
    unlock() {
      unlocks++;
    },
    setEnabled() {},
    setActive() {},
  };
  assert.ok(audios.every((audio) => !audio.played));
  page.joinTable();
  assert.equal(unlocks, 1);
  assert.equal(page._soundPool.deal.playCount, 1);
  for (const name of ['fold', 'check', 'chip', 'deal', 'win'])
    assert.ok(page._soundPool[name].options.useWebAudioImplement, name);
});

test('a result cannot truncate the second check knock and queued audio is cancelled on hide or a new deal', (t) => {
  const { page, jobs, clockNow } = setup(t);
  const check = page._soundPool.check,
    win = page._soundPool.win;
  page.playSound('check');
  const stopped = check.stopCount;
  page.playSound('win');
  assert.equal(check.stopCount, stopped);
  assert.equal(win.playCount || 0, 0);
  const timer = page._soundTailTimer,
    job = jobs.get(timer);
  assert.equal(job.due - clockNow(), 240);
  jobs.delete(timer);
  job.fn();
  assert.equal(win.playCount, 1);
  page.playSound('check');
  page.playSound('win');
  const stale = jobs.get(page._soundTailTimer);
  page.onHide();
  stale.fn();
  assert.equal(win.playCount, 1);
  page.onShow();
  finish(page._controller.getGame());
  page._controller.show();
  page.playSound('check');
  page.playSound('win');
  const nextStale = jobs.get(page._soundTailTimer);
  page.nextHand();
  nextStale.fn();
  assert.equal(page._soundPool.win.playCount || 0, 0);
});

test('delayed chip measurements cannot draw into a hidden page or a replayed deal', (t) => {
  const { page, wx } = setup(t);
  const callbacks = [];
  wx.createSelectorQuery = () => {
    const query = {
      select() {
        return query;
      },
      boundingClientRect() {
        return query;
      },
      exec(fn) {
        callbacks.push(fn);
      },
    };
    return query;
  };
  const boxes = [
    { left: 10, top: 20, width: 40, height: 50 },
    { left: 120, top: 180, width: 60, height: 30 },
  ];
  page.flyChips(1);
  callbacks.shift()(boxes);
  assert.equal(page.data.flyingChips.length, 3);
  page.flyChips(1);
  page.onHide();
  callbacks.shift()(boxes);
  assert.equal(page.data.flyingChips.length, 0);
  delete wx.createSelectorQuery;
  page.onShow();
  finish(page._controller.getGame());
  page._controller.show();
  wx.createSelectorQuery = () => {
    const query = {
      select() {
        return query;
      },
      boundingClientRect() {
        return query;
      },
      exec(fn) {
        callbacks.push(fn);
      },
    };
    return query;
  };
  page.flyChips(1);
  delete wx.createSelectorQuery;
  page.retryHand();
  callbacks.shift()(boxes);
  assert.equal(page.data.flyingChips.length, 0);
});

test('WeChat hero turn vibrates once, rerenders/settings/background do not repeat it', (t) => {
  const { page, vibrations } = setup(t);
  reachHero(page);
  page._controller.show();
  assert.deepEqual(vibrations, ['light']);
  page._controller.show();
  page.openSettings();
  page.mixProfiles();
  page.closeSettings();
  assert.deepEqual(vibrations, ['light']);
  page.onHide();
  page.onShow();
  assert.deepEqual(vibrations, ['light']);
});

test('sound mute clears audio while independent vibration still notifies later hero turns', (t) => {
  const { page, vibrations, audios } = setup(t);
  page.togglePreference({ currentTarget: { dataset: { key: 'sound' } } });
  const count = vibrations.length;
  reachHero(page);
  assert.equal(page.data.settings.sound, false);
  assert.equal(vibrations.length, count + 1);
  assert.ok(audios.every((audio) => audio.stopped));
  assert.match(template, /aria-label="音效"/);
  assert.match(template, /aria-label="背景音乐"/);
  page.togglePreference({ currentTarget: { dataset: { key: 'vibration' } } });
  page._controller.retry();
  reachHero(page);
  assert.equal(vibrations.length, count + 1);
  assert.match(template, /aria-label="振动"/);
});
test('peek preserves peer caption lifts and ordinary updates never re-deal the hero', (t) => {
  const { page } = setup(t);
  finish(page._controller.getGame());
  page._controller.show();
  page.data.phoneSeats.forEach((seat, i) => (seat.rankLift = -i - 3));
  const before = copy(page.data.phoneSeats).map((seat) => seat.rankLift);
  page.peekSeat({ currentTarget: { dataset: { id: 1 } } });
  assert.deepEqual(
    copy(page.data.phoneSeats).map((seat) => seat.rankLift),
    before,
  );
  const heroKeys = copy(page.data.heroCards).map((card) => card.dealKey);
  page._controller.show();
  assert.deepEqual(
    copy(page.data.heroCards).map((card) => card.dealKey),
    heroKeys,
  );
});
test('old deal motion callbacks cannot clear a replay and hiding cancels pending motion', (t) => {
  const { page, jobs } = setup(t);
  const stale = jobs.get(page._cardTimers.get('deal')).fn;
  finish(page._controller.getGame());
  page._controller.show();
  page.retryHand();
  const timer = page._cardTimers.get('deal');
  stale();
  assert.equal(page._cardTimers.get('deal'), timer);
  assert.ok(page.data.heroCards.every((card) => card.arriving));
  page.onHide();
  assert.equal(page._cardTimers.size, 0);
  assert.ok(page.data.heroCards.every((card) => !card.arriving));
});

test('opponent actions do not replace WeChat hero cards or restart premium presentation', (t) => {
  const { page } = setup(t, { playerCount: 5 });
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'call' } } });
  assert.ok(game.actor > 0);
  const cards = copy(page.data.heroCards),
    premium = page.data.premium,
    logs = copy(page.data.logs),
    patches = [];
  const original = page.setData;
  page.setData = function (patch, callback) {
    patches.push(Object.keys(patch));
    return original.call(this, patch, callback);
  };
  act(game, game.actor, 'call');
  page._controller.show();
  assert.notDeepEqual(copy(page.data.logs), logs);
  assert.deepEqual(copy(page.data.heroCards), cards);
  assert.equal(page.data.premium, premium);
  assert.ok(patches.length > 0);
  assert.ok(patches.flat().every((key) => !key.startsWith('heroCards') && key !== 'premium'));
});

test('WeChat shared page receives turn timer patches without changing table geometry', (t) => {
  const { page, jobs } = setup(t);
  reachHero(page);
  assert.equal(page.data.turnPhase, 'enter');
  const geometry = copy({ height: page.data.tableHeight, style: page.data.heroStyle });
  const patches = [];
  const original = page.setData;
  page.setData = function (patch, callback) {
    patches.push(Object.keys(patch));
    return original.call(this, patch, callback);
  };
  const [id, job] = [...jobs].find(([, job]) => job.due === 1300 + 3200);
  jobs.delete(id);
  job.fn();
  assert.equal(page.data.turnPhase, 'waiting');
  assert.deepEqual(patches, [['turnPhase']]);
  assert.deepEqual(copy({ height: page.data.tableHeight, style: page.data.heroStyle }), geometry);
  page.previewRaise({ detail: { value: 0 } });
  assert.ok(![...jobs.values()].some((job) => job.due === 1300 + 8000));
  page.onHide();
  assert.equal(page.data.turnPhase, '');
  page.onShow();
  assert.equal(page.data.turnPhase, 'waiting');
});

test('WeChat record navigation keeps live bot progress and actual app background cancels it', (t) => {
  const { page, jobs, navigations, app } = setup(t);
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  page.openRecords();
  assert.equal(navigations.at(-1), '/pages/records/records');
  page.onHide();
  assert.equal(app.noirController, page._controller);
  assert.ok(jobs.size > 0, 'Navigating to records must retain the bot timer');
  for (let count = 0; game.phase !== 'done'; count++) {
    assert.ok(count < 200);
    const [id, job] = [...jobs].sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
    assert.ok(job, 'The backgrounded table continues the same live hand');
    jobs.delete(id);
    job.fn();
  }
  assert.equal(page._controller.getRecords()[0].attempts[0].status, 'completed');
  const source = readFileSync(new URL('../../miniprogram/app.js', import.meta.url), 'utf8');
  let appDefinition;
  vm.runInNewContext(source, {
    require() {},
    App(value) {
      appDefinition = value;
    },
  });
  page._controller.nextHand();
  assert.ok(jobs.size > 0);
  appDefinition.onHide.call(app);
  assert.equal(jobs.size, 0, 'True App background retains existing cancellation semantics');
  appDefinition.onShow.call(app);
  assert.ok(jobs.size > 0);
});

test('WeChat resources share a fixed layer and the menu label rotates only while closed', (t) => {
  const { page, jobs, wx } = setup(t);
  page._controller.hide();
  let measure;
  wx.createSelectorQuery = () => ({
    select(selector) {
      assert.equal(selector, '#resource-menu-button');
      return this;
    },
    boundingClientRect(callback) {
      measure = callback;
      return this;
    },
    exec() {},
  });
  page.startResourceRotation();
  const tick = () => {
    const timer = jobs.get(page._resourceTimer);
    jobs.delete(page._resourceTimer);
    timer.fn();
  };
  assert.equal(page.data.resourceLabel, '对局记录');
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const previous = page.data.resourceLabel;
    tick();
    assert.equal(page.data.resourcePreviousLabel, previous);
    assert.equal(page.data.resourceRolling, true);
    jobs.get(page._resourceMotionTimer).fn();
    assert.equal(page.data.resourceRolling, false);
    seen.push(page.data.resourceLabel);
  }
  assert.deepEqual(seen, ['新手引导', '玩法指南', '胜率计算器', '对局记录']);
  page.toggleResourceMenu();
  page.toggleResourceMenu();
  measure({ left: 360, bottom: 114 });
  assert.equal(page.data.resourceMenuOpen, false, 'A cancelled measurement must not open the menu');
  page.toggleResourceMenu();
  measure({ left: 360, bottom: 114 });
  assert.equal(page.data.resourceMenuOpen, true);
  assert.equal(page.data.resourceMenuLeft, page.data.windowWidth - 140 - 8);
  assert.equal(page.data.resourceMenuTop, 116);
  assert.equal(page.data.resourceRolling, false);
  tick();
  assert.equal(page.data.resourceLabel, '对局记录', 'An open menu stops the rotation');
  const menu = template.slice(template.indexOf('class="resource-menu"'));
  assert.deepEqual(
    [...menu.matchAll(/bindtap="(open\w+)"/g)].slice(0, 4).map((match) => match[1]),
    ['openRecords', 'openTutorial', 'openGuide', 'openWinRate'],
  );
  page.openGuide();
  assert.equal(page.data.resourceMenuOpen, false);
  assert.equal(page.data.guideOpen, true);
  assert.match(template, /id="resource-guide"/);
  assert.match(template, /id="resource-records"/);
  assert.match(
    template,
    /class="resource-popover">\s*<view class="resource-dismiss"[^>]*\/>\s*<view class="resource-menu"/,
  );
  assert.match(stylesheet, /\.resource-popover \{\s*position: fixed;/);
  assert.match(
    stylesheet,
    /@keyframes resource-label-in\s*\{\s*from\s*\{\s*transform: translateY\(-100%\)/,
  );
  assert.match(
    stylesheet,
    /@keyframes resource-label-out\s*\{\s*from\s*\{\s*transform: translateY\(0\)/,
  );
});

test('WeChat reduced motion keeps resource labels static and schedules no auto rotation', (t) => {
  const { page, wx, jobs } = setup(t);
  page.startResourceRotation();
  let callback;
  wx.createSelectorQuery = () => ({
    select(selector) {
      assert.equal(selector, '#resource-menu-button');
      return {
        fields(options, fn) {
          assert.deepEqual(copy(options), { computedStyle: ['animation-duration'] });
          callback = fn;
        },
      };
    },
    exec() {
      callback({ 'animation-duration': '0s' });
    },
  });
  page.readResourceMotionPreference();
  assert.equal(page.data.resourceReducedMotion, true);
  assert.equal(page.data.resourceLabel, '对局记录');
  assert.match(template, /<text class="resource-label-static">对局记录<\/text>/);
  assert.equal(page.data.resourceRolling, false);
  assert.equal(jobs.has(page._resourceTimer), false);
  assert.match(stylesheet, /prefers-reduced-motion: reduce/);
  assert.match(
    stylesheet,
    /\.resource-label-window \.resource-label-static\s*\{\s*display: block;\s*\}/,
  );
});

test('WeChat shared viewport remains stable across scrolling and historical page entry', (t) => {
  const fixture = setup(t);
  const { page, info } = fixture;
  finish(page._controller.getGame());
  page._controller.show();
  const fields = ['tableHeight', 'arenaWidth', 'arenaHeight', 'arenaScale', 'textStyle'];
  const geometry = (item) => copy(Object.fromEntries(fields.map((key) => [key, item.data[key]])));
  const before = geometry(page);
  page.onPageScroll({ scrollTop: 380 });
  assert.deepEqual(geometry(page), before);
  info.windowHeight -= 110;
  info.safeArea.bottom -= 110;
  page.onResize();
  assert.deepEqual(geometry(page), before);
  const history = secondaryPage(t, 'history/history.js', fixture);
  history.onLoad({ id: page._controller.getRecords()[0].attempts[0].id });
  history.onShow();
  assert.ok(history.data.heroCards.every((card) => !card.arriving));
  assert.ok(history.data.board.every((card) => !card.arriving));
  assert.ok(
    history.data.phoneSeats.every(
      (seat) =>
        !seat.peekArriving &&
        seat.cards.every((card) => !card.arriving) &&
        seat.backCards.every((card) => !card.arriving),
    ),
  );
  assert.deepEqual(geometry(history), before);
  page.onShow();
  assert.deepEqual(geometry(page), before);
  info.windowWidth = 820;
  info.windowHeight = 1180;
  info.safeArea.bottom = 1180;
  history.onResize();
  page.onShow();
  assert.deepEqual(geometry(history), geometry(page));
  assert.notEqual(page.data.tableHeight, before.tableHeight);
});

function secondaryPage(t, file, fixture) {
  let definition;
  vm.runInNewContext(
    readFileSync(new URL(`../../miniprogram/pages/${file}`, import.meta.url), 'utf8'),
    {
      Page(value) {
        definition = value;
      },
      getApp: () => fixture.app,
      wx: fixture.wx,
      setTimeout: () => 1,
      clearTimeout() {},
      require(name) {
        if (name === '../../record-time.js') return recordTimeModule.exports;
        if (name === '../../record-navigation.js') return fixture.navigation;
        if (name === '../../device-orientation.js') return orientationModule.exports;
        if (name === '../../shared/engine/game-records.js')
          return { recordResult, sessionStanding };
        if (name === '../table/page-definition.js') return fixture.definition;
        if (name === '../table/presentation.js') return presentationModule.exports;
        if (name === '../../share.js') return shareModule.exports;
        assert.equal(name, '../../shared/engine/chip-format.js');
        return { compactChips };
      },
    },
  );
  const page = { ...definition, data: copy(definition.data), setData: fixture.page.setData };
  t.after(() => page.onUnload?.());
  return page;
}

test('WeChat records classify every completed hand including zero folds and zero awards, with signed changes', (t) => {
  const fixture = setup(t);
  const hole = copy(fixture.page._controller.getGame().players[0].hole);
  const base = { status: 'completed', superseded: false, refill: false, hole, wonPot: true };
  const session = {
    id: 'records-ui',
    number: 1,
    startedAt: 1,
    endedAt: null,
    stakes: { smallBlind: 25, bigBlind: 50 },
    playerCount: 5,
    profit: 0,
    wins: 2,
    completed: 5,
    attempts: [
      { ...base, id: 'initial-win', hand: 1, attempt: 0, profit: 25, superseded: true },
      { ...base, id: 'initial-split', hand: 2, attempt: 0, profit: 0 },
      { ...base, id: 'zero-without-pot', hand: 3, attempt: 0, profit: 0, wonPot: false },
      { ...base, id: 'replay-one', hand: 4, attempt: 1, profit: -1025 },
      { ...base, id: 'replay-two', hand: 4, attempt: 2, profit: 1025, refill: true },
      { ...base, id: 'unfinished', hand: 5, attempt: 0, profit: null, status: 'unfinished' },
      {
        ...base,
        id: 'playing',
        hand: 6,
        attempt: 0,
        profit: null,
        status: 'playing',
        blinds: { smallBlind: 75, bigBlind: 150 },
      },
    ],
  };
  let revision = 0;
  fixture.app.noirController = {
    getRecordSummaries: () => [copy(session)],
    getRecordsRevision: () => revision,
    getRecordsError: () => '',
  };
  const records = secondaryPage(t, 'records/records.js', fixture);
  records.onLoad();
  records.onShow();
  const view = records.data.sessions[0];
  assert.equal(view.profitText, '+0');
  assert.deepEqual(copy(view.attempts.map((attempt) => [attempt.hand, attempt.attemptText])), [
    [6, ''],
    [5, ''],
    [4, '重打2'],
    [4, '重打1'],
    [3, ''],
    [2, ''],
    [1, ''],
  ]);
  assert.deepEqual(copy(view.attempts.map((attempt) => attempt.profitText)), [
    '—',
    '—',
    '+1.025K',
    '-1.025K',
    '-0',
    '+0',
    '+25',
  ]);
  const row = (id) => view.attempts.find((attempt) => attempt.id === id);
  assert.equal(row('initial-split').resultText, '赢', 'A zero net award still wins a pot');
  assert.equal(row('zero-without-pot').resultText, '输');
  assert.equal(row('unfinished').resultText, '未完成');
  assert.equal(row('playing').resultText, '进行中');
  assert.equal(row('initial-win').superseded, true, 'Replacement state stays available');
  assert.equal(records.data.sessions[0].standing.text, '进行中');
  assert.equal(row('replay-two').cards.length, 2);
  assert.equal(row('replay-two').refill, true);
  assert.equal(session.attempts[0].id, 'initial-win', 'Rendering does not reorder saved records');
  session.profit = -25;
  revision++;
  records.refreshRecords();
  assert.equal(records.data.sessions[0].profitText, '-25');
  session.profit = 25;
  revision++;
  records.refreshRecords();
  assert.equal(records.data.sessions[0].profitText, '+25');
  const markup = readFileSync(
    new URL('../../miniprogram/pages/records/records.wxml', import.meta.url),
    'utf8',
  );
  assert.match(markup, /wx:if="{{item.attemptText}}" class="hand-tag hand-replay"/);
  assert.match(markup, /class="hand-outcome">{{item.resultText}}/);
  assert.doesNotMatch(markup, /已被重打替代/);
  // Every hand row shows the blinds it was dealt at, then any retry or refill tag.
  assert.match(markup, /class="hand-tags"\s*><text class="hand-blinds">{{item.blindText}}<\/text/);
  // A hand at a later level shows its own blinds; older hands used the start.
  assert.equal(records.data.sessions[0].attempts[0].blindText, '盲注 75 / 150');
  assert.equal(records.data.sessions[0].attempts[1].blindText, '盲注 25 / 50');
  // Like Web, replaced and unfinished rows keep full-opacity results.
  assert.doesNotMatch(markup, /'superseded'/);
  assert.doesNotMatch(markup, /浏览记录时/);
  const css = readFileSync(
    new URL('../../miniprogram/pages/records/records.wxss', import.meta.url),
    'utf8',
  );
  assert.match(
    css,
    /\.hand-tag\.hand-replay\s*\{[^}]*border-color: #[0-9a-f]+;[^}]*color: #[0-9a-f]+;[^}]*background:/s,
  );
  assert.doesNotMatch(css, /opacity:\s*0\.\d/);
});

test('WeChat record rows use full-width native views and reject unfinished hand entry', (t) => {
  const fixture = setup(t);
  const attempts = {
    playing: { id: 'playing', status: 'playing' },
    unfinished: { id: 'unfinished', status: 'unfinished' },
    completed: { id: 'completed', status: 'completed' },
  };
  const records = secondaryPage(t, 'records/records.js', fixture);
  records.data.sessions = [{ attempts: Object.values(attempts) }];
  for (const id of ['playing', 'unfinished', 'missing']) {
    records.openHand({ currentTarget: { dataset: { id } } });
    assert.equal(fixture.navigations.length, 0);
  }
  records.openHand({ currentTarget: { dataset: { id: 'completed' } } });
  assert.deepEqual(fixture.navigations, ['/pages/history/history?id=completed']);
  const markup = readFileSync(
    new URL('../../miniprogram/pages/records/records.wxml', import.meta.url),
    'utf8',
  );
  assert.match(markup, /<view\s+class="session-item"[^>]*aria-role="button"/s);
  assert.match(markup, /<view\s+wx:for="{{session.attempts}}"[^>]*aria-role="button"/s);
  assert.match(markup, /aria-disabled="{{item.status !== 'completed' \? 'true' : 'false'}}"/);
  assert.doesNotMatch(markup, /<button[^>]*class="(?:session-item|hand-item)/s);
  const css = readFileSync(
    new URL('../../miniprogram/pages/records/records.wxss', import.meta.url),
    'utf8',
  );
  for (const selector of ['session-item', 'hand-item']) {
    const rule = css.match(new RegExp(`\\.${selector}\\s*\\{([^}]+)\\}`))[1];
    assert.match(rule, /width:\s*100%;/);
    assert.match(rule, /margin:\s*0;/);
    assert.match(rule, /background:\s*transparent;/);
  }
  assert.match(css, /\.hand-item\.is-disabled\s*\{[^}]*background:\s*transparent;/s);
});

test('a completed index row with a missing archive shows an acknowledged explanation and preserves the live game', (t) => {
  const fixture = setup(t);
  const live = fixture.app.noirController;
  const before = copy(live.getGame());
  const rows = live.getRecordSummaries();
  let modal,
    backs = 0;
  fixture.wx.showModal = (options) => {
    modal = options;
  };
  fixture.wx.navigateBack = () => {
    backs++;
  };
  const history = secondaryPage(t, 'history/history.js', fixture);
  history.onLoad({ id: 'missing-archive' });
  history.onShow();
  assert.match(modal.content, /完整牌谱已缺失或无法读取.*输赢记录会保留/);
  assert.equal(modal.showCancel, false);
  assert.equal(history._controller, undefined);
  assert.equal(backs, 0, 'The explanation must not disappear behind immediate navigation');
  assert.deepEqual(copy(live.getGame()), before);
  assert.deepEqual(live.getRecordSummaries(), rows);
  modal.success({ confirm: true });
  assert.equal(backs, 1);
  assert.equal(fixture.app.noirController, live);
});

test('WeChat record lists send bounded summary patches and remain idle without record changes', (t) => {
  const fixture = setup(t);
  // Eights have the largest encoded vector rank; cover the worst artwork size.
  const hole = [
    { key: '2-8', rank: 8, suit: 2, symbol: '♣' },
    { key: '0-8', rank: 8, suit: 0, symbol: '♠' },
  ];
  let revision = 1,
    reads = 0;
  const sessions = Array.from({ length: 25 }, (_, i) => ({
    id: `session-${i}`,
    number: 25 - i,
    startedAt: 1000 + i,
    endedAt: i ? 2000 : null,
    stakes: { smallBlind: 100, bigBlind: 200 },
    playerCount: 9,
    profit: 0,
    wins: 0,
    completed: 90,
    attempts: Array.from({ length: 90 }, (_, j) => ({
      id: `attempt-${i}-${j}`,
      hand: j + 1,
      attempt: 0,
      hole,
      status: 'completed',
      profit: 0,
      wonPot: false,
      superseded: false,
      refill: false,
      // A defensive projection must not bridge unknown archive fields either.
      snapshot: { largeUnusedTree: 'x'.repeat(2000) },
    })),
  }));
  fixture.app.noirController = {
    getRecords() {
      throw Error('The list must never clone the full archive');
    },
    getRecord() {
      throw Error('Only the detail page loads a snapshot');
    },
    getRecordSummaries() {
      reads++;
      return sessions;
    },
    getRecordsRevision: () => revision,
    getRecordsError: () => '',
  };
  const page = secondaryPage(t, 'records/records.js', fixture);
  const patches = [];
  const setData = page.setData;
  page.setData = function (patch, callback) {
    patches.push(copy(patch));
    setData.call(this, patch, callback);
  };
  // The intersection observer and the list measurements are driven by hand.
  let report = null,
    observed = 0;
  page.createIntersectionObserver = () => ({
    relativeToViewport(margins) {
      assert.deepEqual(copy(margins), { top: 844, bottom: 844 });
      return this;
    },
    observe(selector, callback) {
      assert.equal(selector, '.hand-list');
      observed++;
      report = (id, near) => {
        callback({ dataset: { id }, intersectionRatio: near ? 1 : 0 });
        page.refreshRecords(true);
      };
    },
    disconnect() {},
  });
  page.createSelectorQuery = () => ({
    selectAll() {
      return this;
    },
    fields() {
      return this;
    },
    exec(done) {
      done([
        page.data.sessions
          .filter((session) => session.expanded)
          .map((session) => ({ dataset: { id: session.id }, height: 1800, top: 0, bottom: 1800 })),
      ]);
    },
  });
  page.onLoad();
  page.onShow();
  const initialBytes = patches.reduce(
    (sum, patch) => sum + Buffer.byteLength(JSON.stringify(patch)),
    0,
  );
  assert.equal(page.data.sessions.length, 20);
  assert.equal(page.data.hasMoreSessions, true);
  assert.equal(observed, 1);
  // Every game is expanded; only the first screens' game has its rows.
  assert.ok(page.data.sessions.every((session) => session.expanded));
  assert.equal(page.data.sessions[0].filled, true);
  assert.equal(page.data.sessions[0].attempts.length, 24);
  assert.deepEqual(
    copy(page.data.sessions[0].attempts.map((row) => row.hand)),
    Array.from({ length: 24 }, (_, i) => 90 - i),
  );
  assert.equal(page.data.sessions[1].filled, false);
  assert.equal(page.data.sessions[1].attempts.length, 0);
  assert.equal(page.data.sessions[1].listStyle, 'height:1765px', 'Estimated 24-row height');
  // Each card face crosses the bridge once; rows only name it.
  assert.deepEqual(Object.keys(page.data.cardArt).sort(), ['c0_8', 'c2_8']);
  assert.match(page.data.cardArt.c2_8, /^background-image:url\("data:image\/svg\+xml,/);
  assert.deepEqual(copy(page.data.sessions[0].attempts[0].cards[0]), {
    key: '2-8',
    art: 'c2_8',
    rank: '8',
    suit: '♣',
    red: false,
  });
  assert.ok(initialBytes < 32 * 1024, `First screen sends ${initialBytes} bytes`);
  assert.doesNotMatch(JSON.stringify(page.data), /largeUnusedTree|snapshot/);
  const idleReads = reads,
    idlePatches = patches.length;
  for (let i = 0; i < 20; i++) page.refreshRecords();
  assert.equal(reads, idleReads);
  assert.equal(patches.length, idlePatches, 'Polling unchanged records must not call setData');
  // Scrolling: the next game comes near and fills; the first leaves and keeps
  // its measured height as a placeholder.
  report('session-1', true);
  assert.equal(page.data.sessions[1].attempts.length, 24);
  report('session-0', false);
  assert.equal(page.data.sessions[0].filled, false);
  assert.equal(page.data.sessions[0].attempts.length, 0);
  assert.equal(page.data.sessions[0].listStyle, 'height:1800px');
  assert.ok(
    patches.slice(idlePatches).every((patch) => !JSON.stringify(patch).includes('cardArt')),
    'Faces already sent are not sent again',
  );
  report('session-0', true);
  page.moreHands({ currentTarget: { dataset: { id: 'session-0' } } });
  assert.equal(page.data.sessions[0].attempts.length, 48);
  assert.deepEqual(
    copy(page.data.sessions[0].attempts.map((row) => row.hand)),
    Array.from({ length: 48 }, (_, i) => 90 - i),
  );
  page.moreHands({ currentTarget: { dataset: { id: 'session-0' } } });
  assert.equal(page.data.sessions[0].attempts.length, 72);
  page.moreHands({ currentTarget: { dataset: { id: 'session-0' } } });
  assert.equal(page.data.sessions[0].attempts.length, 90);
  assert.equal(page.data.sessions[0].hasMoreHands, false);
  page.moreSessions();
  assert.equal(page.data.sessions.length, 25);
  assert.equal(page.data.hasMoreSessions, false);
  assert.equal(observed, 2, 'Newly listed games are observed too');
  report('session-24', true);
  assert.equal(page.data.sessions[24].attempts.length, 24);
  page.toggleSession({ currentTarget: { dataset: { id: 'session-24' } } });
  assert.equal(page.data.sessions[24].expanded, false);
  assert.equal(page.data.sessions[24].attempts.length, 0);
  page.toggleSession({ currentTarget: { dataset: { id: 'session-24' } } });
  assert.equal(page.data.sessions[24].attempts.length, 24);
  sessions[0].attempts[0].profit = -100;
  sessions[0].profit = -100;
  revision++;
  const before = patches.length;
  page.refreshRecords();
  assert.equal(page.data.sessions[0].attempts.at(-1).profitText, '-100');
  assert.equal(patches.length, before + 1);
  assert.ok(
    JSON.stringify(patches.at(-1)).length < 500,
    'A settled amount updates only its changed leaves',
  );
  sessions.unshift({ ...sessions[1], id: 'new-session', number: 26, attempts: [] });
  revision++;
  page.refreshRecords();
  assert.equal(page.data.sessions[0].id, 'new-session');
  assert.equal(page.data.sessions[1].attempts.length, 90, 'Reordering retains filled rows');
  assert.ok(
    Math.max(...patches.map((patch) => Buffer.byteLength(JSON.stringify(patch)))) < 64 * 1024,
  );
  page.openHand({ currentTarget: { dataset: { id: 'attempt-0-0' } } });
  assert.match(fixture.navigations.at(-1), /history\?id=attempt-0-0$/);
  page.onHide();
  const hiddenPatches = patches.length;
  revision++;
  page.refreshRecords();
  assert.equal(patches.length, hiddenPatches);
  t.diagnostic(
    JSON.stringify({
      initialBytes,
      largestPatchBytes: Math.max(
        ...patches.map((patch) => Buffer.byteLength(JSON.stringify(patch))),
      ),
      idleUpdates: patches.length - hiddenPatches,
      sessions: 25,
      hands: 2250,
    }),
  );
});

test('WeChat history uses a compact review dock and records display the shared table brand', () => {
  assert.match(
    template,
    /tableHeight \+ tableHeaderHeight \+ tutorialCoachHeight \+ \(waitingForSeat \? 0 : historyReadOnly \|\| compactActions \? compactDockHeight : liveDockHeight\)/,
  );
  assert.match(stylesheet, /\.history-shell \.action-dock\s*\{[^}]*height: 64px/);
  assert.doesNotMatch(stylesheet, /\.history-practice-heading/);
  const markup = readFileSync(
    new URL('../../miniprogram/pages/records/records.wxml', import.meta.url),
    'utf8',
  );
  const css = readFileSync(
    new URL('../../miniprogram/pages/records/records.wxss', import.meta.url),
    'utf8',
  );
  assert.match(markup, /class="records-nav tool-page-nav"[^>]*>\s*<template is="table-brand"/);
  assert.match(
    markup,
    /<view class="records-heading tool-page-heading"><text>对局记录<\/text><\/view>/,
  );
  assert.match(template, /class="nav [^>]*>\s*<template\s+is="table-brand"/);
  assert.doesNotMatch(markup, /records-back|返回游戏/);
  assert.doesNotMatch(markup, /每一局的练习足迹/);
  assert.doesNotMatch(css, /\.records-nav button/);
});

for (const playerCount of [5, 9]) {
  for (const [windowWidth, windowHeight] of [
    [320, 568],
    [390, 844],
    [768, 1024],
  ]) {
    test(`WeChat archived ${playerCount}-seat settlement shares live geometry at ${windowWidth}x${windowHeight}`, (t) => {
      const fixture = setup(t, {
        playerCount,
        info: {
          windowWidth,
          windowHeight,
          statusBarHeight: 24,
          safeArea: { bottom: windowHeight },
        },
      });
      const game = reachHero(fixture.page);
      finish(game);
      fixture.page._controller.show();
      const attempt = fixture.page._controller.getRecords()[0].attempts[0];
      const history = secondaryPage(t, 'history/history.js', fixture);
      assert.equal(history.data.historyReadOnly, true);
      assert.equal(
        history.data.tableReady,
        false,
        'history must skip the launch cover before load',
      );
      history.onLoad({ id: attempt.id });
      history.onShow();
      const fields = [
        'tableHeight',
        'arenaWidth',
        'arenaHeight',
        'arenaScale',
        'publicLeft',
        'publicTop',
        'potHeight',
        'boardWidth',
        'boardTwoRows',
        'cardWidth',
        'cardHeight',
        'heroWidth',
        'heroHeight',
        'feltStyle',
        'heroStyle',
        'seatWidth',
        'seatHeight',
        'profileWidth',
        'profileHeight',
      ];
      const geometry = (page) =>
        copy(Object.fromEntries(fields.map((field) => [field, page.data[field]])));
      assert.deepEqual(geometry(history), geometry(fixture.page));
      const seats = (page) =>
        copy(
          page.data.phoneSeats.map((seat) => ({
            id: seat.id,
            left: seat.left,
            top: seat.top,
            rankLift: seat.rankLift,
            cards: seat.cards.map((card) => card.key),
          })),
        );
      assert.deepEqual(seats(history), seats(fixture.page));
      assert.deepEqual(
        copy(history.data.boardSlots.map((card) => card.key)),
        copy(fixture.page.data.boardSlots.map((card) => card.key)),
      );
      assert.deepEqual(
        copy(history.data.heroCards.map((card) => card.key)),
        copy(fixture.page.data.heroCards.map((card) => card.key)),
      );
      assert.equal(history.data.historyReadOnly, true);
      assert.equal(history.data.tableReady, true);
      assert.ok(history.data.heroCards.every((card) => !card.arriving));
      assert.ok(history.data.board.every((card) => !card.arriving));
      assert.ok(history.data.seats.every((seat) => seat.cards.every((card) => !card.arriving)));
      assert.equal(
        history.data.historyAttemptLabel,
        undefined,
        'The extra historical navigation line is absent',
      );
      const archivedBefore = copy(history._controller.getGame());
      history.retryHand();
      assert.deepEqual(copy(history._controller.getGame()), archivedBefore);
      history.nextHand();
      assert.deepEqual(copy(history._controller.getGame()), archivedBefore);
      assert.equal(fixture.app.noirController, fixture.page._controller);
      const markup = readFileSync(
        new URL('../../miniprogram/pages/history/history.wxml', import.meta.url),
        'utf8',
      );
      assert.match(markup, /<include src="\.\.\/table\/table-surface.wxml" \/>/);
      assert.doesNotMatch(
        markup,
        /launch-screen|launch-icon|include src="\.\.\/table\/table.wxml"/,
      );
      const surface = readFileSync(
        new URL('../../miniprogram/pages/table/table-surface.wxml', import.meta.url),
        'utf8',
      );
      assert.doesNotMatch(surface, /launch-screen|launch-icon|launch-progress/);
      const css = readFileSync(
        new URL('../../miniprogram/pages/history/history.wxss', import.meta.url),
        'utf8',
      );
      assert.match(css, /^@import ['"]\.\.\/table\/table\.wxss['"];\s*$/);
    });
  }
}

test('WeChat history removes the extra navigation heading while preserving replay and statistics', (t) => {
  const fixture = setup(t);
  const game = reachHero(fixture.page);
  finish(game);
  fixture.page._controller.show();
  fixture.page._controller.retry();
  finish(game);
  fixture.page._controller.show();
  const session = fixture.page._controller.getRecords()[0];
  assert.deepEqual(copy(session.attempts.map((attempt) => attempt.superseded)), [true, false]);
  assert.equal(session.completed, 1);
  const archived = session.attempts[1];
  const history = secondaryPage(t, 'history/history.js', fixture);
  history.onLoad({ id: archived.id });
  history.onShow();
  assert.equal(history.data.historyAttemptLabel, undefined);
  assert.equal(history.data.replay, 1);
  assert.equal(
    history.data.historyStartedAt,
    recordTimeModule.exports.recordStartTime(archived.startedAt),
  );
  assert.equal(fixture.app.noirController, fixture.page._controller);
  assert.equal(fixture.page._controller.getRecords()[0].completed, 1);
  assert.doesNotMatch(template, /history-back|history-nav-title|history-replay-tag/);
  // No practice label or return button: the time sits under the hand label.
  assert.doesNotMatch(template, /history-return-game|history-practice|returnToGame/);
  assert.match(
    template,
    /<view class="hint-slot">\s*<text wx:if="{{historyReadOnly}}" class="history-start-time">{{historyStartedAt}}<\/text>/,
  );
  assert.match(
    template,
    /<block wx:if="{{!historyReadOnly}}"\s*>\s*<text class="hand-divider">·<\/text><text>{{street}}/,
  );
  assert.doesNotMatch(template, /历史结算|历史记录/);
  assert.match(template, /wx:if="{{replay}}" class="replay"/);
  assert.match(template, /wx:if="{{!historyReadOnly && !tutorialPlaying}}"[^>]*bindtap="nextHand"/);
});

test('WeChat larger table text uses shared profile and hero footprints without overflowing their slots', (t) => {
  const actionRule = railStylesheet.match(
    /\.web-phone-layout \.seat \.seat-action\s*\{([^}]+)\}/,
  )[1];
  for (const [windowWidth, windowHeight, playerCount] of [
    [320, 568, 9],
    [390, 844, 9],
    [390, 844, 5],
    [768, 1024, 9],
    [1032, 1376, 9],
  ]) {
    const { page } = setup(t, {
      playerCount,
      info: { windowWidth, windowHeight, statusBarHeight: 24 },
    });
    const m = page.data.textMetrics;
    assert.equal(
      m['player-avatar'],
      Math.ceil(m['player-persona'] * 1.15 + 4 + m['player-stack'] + 2),
    );
    // Resolve the native rule against the actual serialized Page variables.
    // This is an adapter projection, not a DevTools glyph measurement.
    const variables = Object.fromEntries(
      [...page.data.textStyle.matchAll(/--([\w-]+):([\d.]+)px;/g)].map((match) => [
        match[1],
        Number(match[2]),
      ]),
    );
    const resolved = (property) =>
      variables[actionRule.match(new RegExp(`${property}:\\s*var\\(--([\\w-]+)\\)`))[1]];
    const action = {
      font: resolved('font-size'),
      height: resolved('height'),
      padding: resolved('padding-top'),
    };
    assert.ok(
      action.padding + 2 * action.font * 1.2 <= action.height,
      `${windowWidth}px has room for both action and amount lines including top padding`,
    );
    if (page.data.large) assert.deepEqual(action, { font: 25, height: 68, padding: 4 });
    else assert.equal(action.padding, 2);
    const padding = m['profile-padding'];
    const profileContent =
      m['player-name'] + m['player-stack'] + m['player-persona'] * 1.15 + 4 + 4 + padding * 2 + 2;
    assert.ok(
      profileContent <= page.data.profileHeight + 0.01,
      `${windowWidth}px profile keeps all text rows inside its footprint`,
    );
    assert.equal(
      page.data.heroFoot,
      m['hero-card-slot-height'] + m['rank-height'] + m['hero-info-height'] + 4,
    );
    assert.ok(m['hero-identity-height'] >= m['hero-identity'] * 1.2);
    assert.ok(m['hero-action-height'] >= m['hero-action'] * 1.2);
    assert.equal(m['hero-info-height'], m['hero-identity-height'] + m['hero-action-height'] + 2);
    assert.ok(
      page.data.tableHeight + page.data.topInset + page.data.bottomInset + 304 <= windowHeight,
    );
  }
  for (const key of [
    'pot-number',
    'pot-height',
    'profile-padding',
    'hero-identity',
    'hero-position',
    'hero-info-height',
    'hero-identity-height',
    'hero-action-height',
    'caption-width',
    'player-back-width',
    'player-back-height',
    'player-back-shift',
    'hero-card-slot-height',
    'hero-card-shift',
    'hero-card-gap',
    'hero-card-left-angle',
    'hero-card-right-angle',
    'hero-rank-empty-lift',
  ])
    assert.ok(stylesheet.includes(`var(--${key})`), `${key} is consumed by the native layout`);
  assert.match(stylesheet, /height: calc\(var\(--player-persona\) \* 1\.15 \+ 4px\)/);
});

test('WeChat long seat names shrink visually while position and inspection slots keep their space', (t) => {
  const { page } = setup(t, { playerCount: 9 });
  const game = page._controller.getGame();
  const name = 'Alexander · Long seat identity';
  game.players[1].name = name;
  page._controller.show();
  assert.equal(
    page.data.phoneSeats.find((seat) => seat.id === 1).name,
    name,
    'Ellipsis preserves the recorded identity and changes presentation alone',
  );
  assert.match(template, /class="seat-name-label[^>]+>{{item.name}}<\/text\s*>/s);
  assert.match(template, /class="seat-name-measure"[^>]*aria-hidden="true"[^>]*>{{item.name}}/s);
  const nameRow = railStylesheet.match(
    /\.web-phone-layout \.seat \.seat-name\s*\{[^}]*grid-column:[^}]+\}/,
  )[0];
  assert.match(nameRow, /min-width: 0/);
  assert.match(nameRow, /width: 100%/);
  assert.match(nameRow, /max-width: 100%/);
  const label = railStylesheet.match(
    /\.web-phone-layout \.seat \.seat-name-label\s*\{([^}]+)\}/,
  )[1];
  assert.match(label, /flex: 0 1 auto/);
  assert.match(label, /min-width: 0/);
  assert.match(label, /overflow: hidden/);
  assert.match(label, /text-overflow: ellipsis/);
  assert.match(railStylesheet, /\.seat-name \.position\s*\{\s*flex: none/);
  assert.match(railStylesheet, /\.seat-eye-slot\s*\{[^}]*width: 14px;[^}]*flex: none;/s);
  assert.match(
    railStylesheet,
    /\.web-phone-layout\.large-layout \.seat-eye\s*\{[^}]*width: 22px !important;[^}]*min-width: 22px;/s,
  );
  assert.match(
    railStylesheet,
    /\.seat-body > \.avatar\s*\{[^}]*align-self: end;[^}]*width: var\(--player-avatar\);[^}]*height: var\(--player-avatar\)/s,
  );
  assert.match(template, /class="position[^>]*>{{item.position}}<\/text\s*>/s);
  assert.match(template, /class="seat-peek-hit"[^>]*catchtap="peekSeat"/s);
});

test('WeChat final cards retain readable phone dimensions within the unchanged first-screen budget', (t) => {
  for (const [windowWidth, windowHeight, playerCount, statusBarHeight, bottomInset] of [
    [320, 844, 9, 47, 34],
    [360, 800, 9, 24, 0],
    [360, 800, 9, 47, 34],
    [390, 844, 7, 47, 34],
    [390, 844, 8, 47, 34],
    [390, 844, 9, 47, 34],
    [390, 844, 5, 47, 34],
    [768, 1024, 9, 24, 0],
  ]) {
    const { page } = setup(t, {
      playerCount,
      info: {
        windowWidth,
        windowHeight,
        statusBarHeight,
        safeArea: { bottom: windowHeight - bottomInset },
      },
    });
    const metrics = page.data.textMetrics;
    assert.deepEqual(
      [metrics['player-back-width'], metrics['player-back-height'], metrics['player-back-shift']],
      page.data.tablet ? [33, 46, 28] : [32, 42, 22],
    );
    const scale = page.data.arenaScale;
    // The game info card shares the first screen, so the narrowest 320px
    // phones keep slightly smaller targets than wider phones.
    const narrow = windowWidth < 360;
    assert.ok(
      metrics['player-back-width'] * scale >= (narrow ? 13.5 : 14.5),
      `${windowWidth}px card backs retain the 15px target with 0.5px fit tolerance`,
    );
    // The profile begins 4px below the fixed mini-card slot. This is the
    // unrotated minimum exposed strip, before the +/-7deg corners extend it.
    assert.ok(
      (metrics['player-back-height'] - metrics['player-back-shift'] + 4) * scale >= 8,
      `${windowWidth}px exposes at least 8px of each back above the profile`,
    );
    assert.ok(
      page.data.cardWidth * scale >= (narrow ? 28 : 30.5),
      `${windowWidth}px public cards retain the shared 31px target with 0.5px layout tolerance`,
    );
    const faces = page.data.heroCardGeometry.faces;
    assert.equal(faces.length, 2);
    assert.equal(metrics['hero-card-slot-height'], page.data.tablet ? 136 : 104);
    assert.ok(
      page.data.heroWidth * scale >= (narrow ? 28 : 30),
      'Crowded hero cards retain readable faces',
    );
    assert.ok(page.data.heroHeight <= metrics['hero-card-slot-height'] * 1.4);
    const asBounds = (part) => ({
      left: part.left,
      top: part.top,
      right: part.left + part.width,
      bottom: part.top + part.height,
    });
    assert.equal(intersects(asBounds(faces[0]), asBounds(faces[1])), false);
    for (const face of faces) {
      assert.ok(face.left >= 0 && face.left + face.width <= page.data.arenaWidth);
      assert.ok(face.top >= page.data.publicTop + page.data.publicHeight + 32);
      assert.ok(face.top + face.height <= page.data.hero.top + metrics['hero-card-slot-height']);
      for (const seat of page.data.phoneSeats)
        for (const part of seat.parts)
          assert.equal(
            intersects(
              asBounds(face),
              asBounds({ ...part, left: seat.left + part.left, top: seat.top + part.top }),
            ),
            false,
            `${windowWidth}px grown hero face clears player ${seat.id}`,
          );
    }
    const slotWidth = page.data.tablet ? 92 : page.data.roomy ? 76 : 68;
    assert.ok(
      metrics['player-back-width'] * 2 + 3 <= slotWidth,
      'The pair fits its original fixed slot',
    );
    assert.equal(
      page.data.tableHeight + statusBarHeight + bottomInset + page.data.chromeHeight,
      windowHeight,
    );
  }
  assert.match(
    stylesheet,
    /\.web-phone-layout \.seat \.card-back\s*\{[^}]*width: var\(--player-back-width\);[^}]*height: var\(--player-back-height\);[^}]*transform: translateY\(var\(--player-back-shift\)\) rotate\(-7deg\)/s,
  );
  assert.match(
    stylesheet,
    /\.web-phone-layout \.seat \.card-back \+ \.card-back\s*\{[^}]*transform: translateY\(var\(--player-back-shift\)\) rotate\(7deg\)/s,
  );
  assert.match(
    stylesheet,
    /\.web-phone-layout \.hero-cards\s*\{[^}]*height: var\(--hero-card-slot-height\);[^}]*min-height: var\(--hero-card-slot-height\);[^}]*align-items: flex-start;[^}]*gap: var\(--hero-card-gap\);/s,
  );
  assert.match(
    stylesheet,
    /\.web-phone-layout \.hero-card\s*\{[^}]*position: relative;[^}]*top: calc\(-1 \* var\(--hero-card-shift\)\);[^}]*transform: rotate\(var\(--hero-card-left-angle\)\);/s,
  );
});

test('WeChat practice heading owns reset during the hand', () => {
  assert.match(
    template,
    /class="practice-panel"\s*><view class="session-title"\s*><view class="session-heading"\s*><text>{{sessionTitle}}<\/text\s*><text wx:if="{{standingText}}" class="standing-tag {{standingClass}}"\s*>{{standingText}}<\/text\s*><\/view\s*><button\s+wx:if="{{!over}}"\s+class="practice-reset"[^>]*bindtap="resetPractice"\s*>\s*重新开局\s*<\/button\s*>/,
  );
  assert.match(
    template,
    /wx:if="{{!historyReadOnly && !waitingForSeat && !tutorialPlaying}}"\s+class="practice-panel"/,
  );
  assert.doesNotMatch(
    template,
    /你的练习|本次牌桌|class="bottom-links"|class="practice-info"|本地电脑对手 · 无需登录/,
  );
  assert.ok(
    template.indexOf('id="resource-menu-button"') <
      template.indexOf('class="icon-button settings-button"'),
  );
  assert.match(
    readFileSync(new URL('../../miniprogram/pages/table/parity.wxss', import.meta.url), 'utf8'),
    /\.practice-reset\s*\{[^}]*width: 70px;[^}]*min-height: 32px/s,
  );
  assert.match(template, /本局净变化/);
  assert.match(template, /<text>本手动态<\/text><text>{{done \? 'FINISHED' : 'LIVE'}}<\/text>/);
});

function measuredNumbers(page, width = 120) {
  return page.data.phoneSeats.map((seat, index) => ({
    dataset: {
      id: seat.id,
      number: seat.stack,
      widthScale: seat.stackWidthScale || 1,
    },
    width: (index ? 8 : width) * page.data.arenaScale * (seat.stackWidthScale || 1),
    'font-size': `${page.data.textMetrics['player-stack']}px`,
    'font-family': 'Barlow Condensed, Manrope, sans-serif',
    'font-weight': '600',
  }));
}

function deferSeatMeasurements(wx) {
  const pending = [];
  wx.createSelectorQuery = () => {
    const selectors = [];
    const query = {
      selectAll(selector) {
        selectors.push(selector);
        return query;
      },
      fields() {
        return query;
      },
      exec(callback) {
        pending.push((numbers, names = [], positions = []) =>
          callback(
            selectors.map((selector) =>
              selector === '.seat-body > .stack'
                ? numbers
                : selector === '.seat-name-measure'
                  ? names
                  : selector === '.seat-name .position'
                    ? positions
                    : [],
            ),
          ),
        );
      },
    };
    return query;
  };
  return pending;
}

test('WeChat fits measured names only without the inspection icon and resets the fit at settlement', (t) => {
  const { page, wx } = setup(t, { playerCount: 9 });
  const game = copy(page._controller.getGame());
  const callbacks = deferSeatMeasurements(wx);
  const id = page.data.phoneSeats[0].id;
  const scale = page.data.arenaScale;
  const available =
    page.data.profileWidth - page.data.textMetrics['profile-padding'] * 2 - 2 - 48 - 3 - 0.25;
  const names = [{ dataset: { id }, width: (available / 0.85) * scale }];
  const positions = [{ dataset: { id }, width: 48 * scale }];
  page.tightenSeatRanks();
  callbacks.shift()([], names, positions);
  assert.equal(page.data.phoneSeats[0].nameFit, true);
  assert.ok(Math.abs(page.data.phoneSeats[0].nameWidthScale - 0.85) < 0.00001);
  assert.deepEqual(copy(page._controller.getGame()), game);
  page.tightenSeatRanks();
  callbacks.shift()([], [{ dataset: { id }, width: available * 2 * scale }], positions);
  assert.equal(
    page.data.phoneSeats[0].nameFit,
    false,
    'An excessively long identity keeps ellipsis',
  );
  page.tightenSeatRanks();
  const delayed = callbacks.shift();
  finish(page._controller.getGame());
  page._controller.show();
  assert.ok(page.data.done);
  delayed([], names, positions);
  assert.ok(page.data.phoneSeats.every((seat) => !seat.nameFit && seat.nameWidthScale === 1));
});

test('WeChat fits only overflowing full-precision numbers and caches the actual native font width', (t) => {
  const { page, wx } = setup(t, { playerCount: 9 });
  const game = copy(page._controller.getGame());
  page.data.phoneSeats[0].stack = '9.999975M';
  const amounts = page.data.phoneSeats.map((seat) => seat.stack);
  const beforeMetrics = copy(page.data.textMetrics);
  const beforeProfile = [page.data.profileWidth, page.data.profileHeight];
  const callbacks = deferSeatMeasurements(wx);
  page.tightenSeatRanks();
  const samples = measuredNumbers(page);
  assert.equal(samples.length, 8, 'Every displayed opponent supplies a real measurement');
  callbacks.shift()(samples);
  const available = numericColumnWidth({
    profileWidth: page.data.profileWidth,
    padding: beforeMetrics['profile-padding'],
    avatar: beforeMetrics['player-avatar'],
  });
  assert.equal(page.data.phoneSeats[0].stackWidthScale, available / 120);
  assert.ok(page.data.phoneSeats.slice(1).every((seat) => seat.stackWidthScale === 1));
  assert.deepEqual(copy(page.data.phoneSeats.map((seat) => seat.stack)), amounts);
  assert.deepEqual(copy(page.data.textMetrics), beforeMetrics);
  assert.deepEqual([page.data.profileWidth, page.data.profileHeight], beforeProfile);
  const fitted = page.data.phoneSeats[0].stackWidthScale;
  page.tightenSeatRanks();
  callbacks.shift()(measuredNumbers(page, 900));
  assert.equal(
    page.data.phoneSeats[0].stackWidthScale,
    fitted,
    'Unchanged text reuses its font width',
  );
  page._numberWidths.clear();
  page.tightenSeatRanks();
  callbacks.shift()(measuredNumbers(page));
  assert.equal(
    page.data.phoneSeats[0].stackWidthScale,
    fitted,
    'A transformed native rect recovers the natural width',
  );
  const changedFont = measuredNumbers(page, 90);
  changedFont[0]['font-size'] = '24px';
  page.tightenSeatRanks();
  callbacks.shift()(changedFont);
  assert.ok(
    Math.abs(page.data.phoneSeats[0].stackWidthScale - Math.min(1, available / 90)) < 0.00001,
  );
  assert.deepEqual(copy(page._controller.getGame()), game);
  assert.match(template, /data-number="{{item.stack}}"/);
  assert.match(template, /--stack-width-scale: {{item.stackWidthScale \|\| 1}};/);
  assert.match(template, />{{item.stack}}<\/text/);
  assert.match(stylesheet, /font-family: 'Barlow Condensed', Manrope, sans-serif;/);
  assert.match(stylesheet, /transform: scaleX\(var\(--stack-width-scale, 1\)\);/);
  assert.match(stylesheet, /transform-origin: left center;/);
});

for (const action of ['hide', 'reset', 'configure', 'next', 'retry']) {
  test(`WeChat ${action} rejects delayed number measurements and cancels font calibration`, (t) => {
    const { page, wx, jobs } = setup(t);
    finish(page._controller.getGame());
    page._controller.show();
    page.onShow();
    const calibration = page._cardTimers.get('number-font');
    assert.ok(jobs.has(calibration));
    const callbacks = deferSeatMeasurements(wx);
    page.tightenSeatRanks();
    const samples = measuredNumbers(page);
    const delayed = callbacks.shift();
    if (action === 'hide') page.onHide();
    else if (action === 'reset') page._controller.reset();
    else if (action === 'configure') page._controller.setStakes({ smallBlind: 25, bigBlind: 50 });
    else if (action === 'next') page.nextHand();
    else page.retryHand();
    assert.equal(jobs.has(calibration), false);
    const before = copy(page.data.phoneSeats);
    delayed(samples);
    assert.deepEqual(copy(page.data.phoneSeats), before);
  });
}

test('WeChat historical number fitting updates its view without changing the live game or archive', (t) => {
  const fixture = setup(t);
  finish(fixture.page._controller.getGame());
  fixture.page._controller.show();
  const attempt = fixture.page._controller.getRecords()[0].attempts[0];
  const history = secondaryPage(t, 'history/history.js', fixture);
  history.onLoad({ id: attempt.id });
  assert.equal(
    history._dealKey,
    `${history.data.sessionNumber}:${history.data.hand}:${history.data.replay}`,
  );
  fixture.page._controller.reset();
  assert.notEqual(history.data.sessionNumber, fixture.page.data.sessionNumber);
  assert.notEqual(history._dealKey, fixture.page._dealKey);
  const live = copy(fixture.page._controller.getGame());
  const archive = copy(fixture.page._controller.getRecord(attempt.id));
  const callbacks = deferSeatMeasurements(fixture.wx);
  history.tightenSeatRanks();
  callbacks.shift()(measuredNumbers(history));
  assert.ok(history.data.phoneSeats[0].stackWidthScale < 1);
  assert.deepEqual(copy(fixture.page._controller.getGame()), live);
  assert.deepEqual(copy(fixture.page._controller.getRecord(attempt.id)), archive);
});

test('WeChat untagged hero information rises within the same card and first-screen footprints', (t) => {
  for (const [windowWidth, windowHeight, playerCount] of [
    [390, 844, 5],
    [390, 844, 9],
    [768, 1024, 9],
    [1032, 1376, 9],
  ]) {
    const { page } = setup(t, {
      playerCount,
      info: { windowWidth, windowHeight, statusBarHeight: 24 },
    });
    const geometry = () =>
      copy(
        Object.fromEntries(
          [
            'tableHeight',
            'arenaHeight',
            'arenaWidth',
            'arenaScale',
            'heroStyle',
            'heroFoot',
            'heroCardGeometry',
            'cardWidth',
            'cardHeight',
            'publicTop',
          ].map((key) => [key, page.data[key]]),
        ),
      );
    const before = geometry();
    assert.equal(page.data.heroRank, '');
    assert.equal(page.data.heroWinner, false);
    const metrics = page.data.textMetrics;
    assert.equal(metrics['hero-rank-empty-lift'], metrics['rank-height'] - 2);
    const normalTop = page.data.hero.top + page.data.heroFoot - metrics['hero-info-height'];
    const closeTop = normalTop - metrics['hero-rank-empty-lift'];
    assert.equal(closeTop - (page.data.hero.top + metrics['hero-card-slot-height']), 6);
    finish(page._controller.getGame());
    page._controller.show();
    assert.ok(page.data.heroRank || page.data.heroWinner);
    assert.deepEqual(geometry(), before);
  }
  assert.match(template, /heroRank \|\| heroWinner \? 'has-hero-rank' : ''/);
  assert.match(
    stylesheet,
    /\.web-phone-layout \.hero:not\(\.has-hero-rank\) \.hero-info\s*\{\s*translate: 0 calc\(-1 \* var\(--hero-rank-empty-lift\)\);/,
  );
});

test('returning from records preserves the painted live layout without replaying offscreen cards', (t) => {
  const { page, jobs, info } = setup(t);
  const game = reachHero(page);
  page.act({ currentTarget: { dataset: { action: 'fold' } } });
  page.openRecords();
  page.onHide();
  for (let count = 0; game.phase !== 'done'; count++) {
    assert.ok(count < 200);
    const [id, job] = [...jobs].sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
    jobs.delete(id);
    job.fn();
  }
  assert.equal(page.data.done, true);
  const cards = [
    ...page.data.heroCards,
    ...page.data.board,
    ...page.data.boardSlots,
    ...page.data.phoneSeats.flatMap((seat) => [...seat.cards, ...seat.backCards]),
  ];
  assert.ok(cards.every((card) => !card.arriving));
  assert.ok(page.data.phoneSeats.every((seat) => !seat.peekArriving));
  const before = copy(page.data);
  page._numberWidths = new Map([['measured', 123]]);
  const patches = [];
  const apply = page.setData;
  page.setData = function (patch, callback) {
    patches.push(copy(patch));
    apply.call(this, patch, callback);
  };
  const show = page._controller.show;
  let shows = 0;
  page._controller.show = () => {
    shows++;
    show();
  };
  page.onShow();
  assert.equal(shows, 0, 'A running live controller is not restarted by native Back');
  assert.equal(patches.length, 0, 'Unchanged dimensions do not cross the bridge or flash');
  assert.deepEqual(copy(page.data), before);
  assert.equal(page._numberWidths.get('measured'), 123);
  assert.equal(page._cardTimers?.has('number-font'), false);
  info.windowWidth = 820;
  info.windowHeight = 1180;
  info.safeArea.bottom = 1180;
  page.onResize();
  assert.equal(patches.length, 1, 'Real rotation publishes window and player geometry atomically');
  assert.equal(page.data.windowWidth, 820);
  assert.ok(page.data.phoneSeats.length);
});

test('WeChat displays complete styles without a long-press overlay or handler', (t) => {
  const { page } = setup(t);
  assert.equal(page.showNameTooltip, undefined);
  assert.equal(page.closeNameTooltip, undefined);
  assert.doesNotMatch(template, /nameTooltip|seat-name-tooltip|bindlongpress|catchlongpress/);
  const persona = [...stylesheet.matchAll(/\.web-phone-layout \.seat \.persona\s*\{([^}]+)\}/g)].at(
    -1,
  )[1];
  assert.match(persona, /grid-column: 2/);
  assert.match(persona, /grid-row: 2/);
  assert.match(persona, /white-space: nowrap/);
  assert.match(persona, /font-size: var\(--player-persona-fit\)/);
  assert.match(persona, /height: calc\(var\(--player-persona\) \* 1\.15 \+ 4px\)/);
  assert.doesNotMatch(persona, /text-overflow: ellipsis/);
  const balanced = [
    ...stylesheet.matchAll(/\.web-phone-layout \.seat \.persona-abbr\s*\{([^}]+)\}/g),
  ].at(-1)[1];
  assert.match(balanced, /font-size: var\(--player-persona\)/);
  {
    const m = page.data.textMetrics;
    assert.ok(m['player-persona-fit'] > 0);
    assert.ok(m['player-persona-fit'] <= m['player-persona'] * 0.82);
    const rightColumn = page.data.profileWidth - m['profile-padding'] * 2 - m['player-avatar'] - 6;
    assert.ok(
      m['player-persona-fit'] * 4 + 8 <= rightColumn,
      'Four CJK glyphs, badge padding and both profile borders fit the original column',
    );
  }
});

test('WeChat confirming a restart scrolls the table to its first row every time', (t) => {
  const { page, scrolls } = setup(t);
  const initialCalls = scrolls.length;
  const initialTarget = page.data.tableScrollTarget;
  page.resetPractice();
  assert.equal(page.data.homeLocked, true);
  page.confirmReset();
  assert.equal(page.data.resetOpen, false);
  assert.equal(page.data.homeLocked, false);
  const afterReset = page.data.tableScrollTarget;
  assert.notEqual(afterReset, initialTarget);
  page.resetPractice();
  page.closeReset();
  assert.equal(page.data.tableScrollTarget, afterReset, 'Cancel keeps the current position');
  page.resetPractice();
  page.confirmReset();
  assert.notEqual(page.data.tableScrollTarget, afterReset, 'A second reset issues a new command');
  assert.equal(scrolls.length, initialCalls, 'The surrounding page never scrolls');
});

test('WeChat hand rankings shortcut resets the guide anchor on normal open and can jump again', (t) => {
  const { page } = setup(t);
  page._homeScroll = 120;
  page.openHandRankings();
  assert.equal(page.data.guideOpen, true);
  assert.equal(page.data.homeLocked, true);
  assert.equal(page.data.guideScrollTarget, 'hand-rankings');
  assert.equal(page.data.guideScrollTop, 0);
  page.closeGuide();
  assert.equal(page.data.guideOpen, false);
  assert.equal(page._homeScroll, 120);
  page.openGuide();
  assert.equal(page.data.guideScrollTarget, '');
  page.closeGuide();
  page.openHandRankings();
  assert.equal(page.data.guideScrollTarget, 'hand-rankings');
  assert.match(template, /id="hand-rankings-button"/);
  assert.match(template, /scroll-into-view="\{\{guideScrollTarget\}\}"/);
});

test('a late guide jump cannot move a closed or newly opened normal guide', (t) => {
  const { page } = setup(t);
  const pending = [];
  const setData = page.setData.bind(page);
  page.setData = (patch, callback) =>
    setData(patch, callback ? () => pending.push(callback) : undefined);
  page.openHandRankings();
  page.closeGuide();
  page.openGuide();
  for (const callback of pending) callback();
  assert.equal(page.data.guideOpen, true);
  assert.equal(page.data.guideScrollTarget, '');
});

test('WeChat practice home uses the real local routes and starts only one hand', (t) => {
  const home = readFileSync(
    new URL('../../miniprogram/pages/table/practice-home.wxml', import.meta.url),
    'utf8',
  );
  for (const [id, handler] of [
    ['home-tutorial-button', 'openTutorial'],
    ['home-rankings-button', 'openHandRankings'],
    ['home-win-rate-button', 'openWinRate'],
    ['join-table-button', 'joinTable'],
  ])
    assert.match(home, new RegExp(`id="${id}"[^>]*bindtap="${handler}"`));
  assert.match(home, /单机牌桌 · 开始训练/);
  assert.match(home, /无需登录 · AI对战/);
  const brand = readFileSync(
    new URL('../../miniprogram/table-brand.wxml', import.meta.url),
    'utf8',
  );
  assert.match(brand, /src="\/assets\/app-icon\.png"/);
  assert.match(brand, /bindtap="returnToGame"/);
  assert.doesNotMatch(home, /筹码|盲注|买入|余额/);
  const { page, scrolls } = setup(t, { waiting: true });
  assert.equal(page._controller.getGame().hand, 0);
  page.joinTable();
  page.joinTable();
  assert.equal(page._controller.getGame().hand, 1);
  assert.equal(page.data.waitingForSeat, false);
  assert.deepEqual(scrolls, []);
  assert.equal(page.data.tableScrollTarget, 'table-start-a');
});

test('WeChat tablet touch chrome reserves its real height and crossing the breakpoint preserves the hand', (t) => {
  for (const width of [600, 601, 744, 768, 820, 1032]) {
    const info = {
      windowWidth: width,
      windowHeight: 1376,
      statusBarHeight: 24,
      safeArea: { bottom: 1352 },
    };
    const { page } = setup(t, { waiting: true, info });
    const tablet = width >= 601;
    assert.equal(page.data.navHeight, tablet ? 76 : 48);
    assert.equal(page.data.tableHeaderHeight, tablet ? 66 : 50);
    assert.equal(page.data.liveDockHeight, tablet ? 208 : 154);
    assert.equal(page.data.compactDockHeight, tablet ? 76 : 64);
    assert.equal(
      page.data.tableHeight + page.data.topInset + page.data.bottomInset + page.data.chromeHeight,
      info.windowHeight,
    );
    const before = JSON.stringify(page._controller.getGame());
    Object.assign(info, { windowWidth: tablet ? 600 : 601 });
    page.onResize();
    assert.equal(page.data.liveDockHeight, tablet ? 154 : 208);
    assert.equal(JSON.stringify(page._controller.getGame()), before);
    assert.equal(
      page.data.tableHeight + page.data.topInset + page.data.bottomInset + page.data.chromeHeight,
      info.windowHeight,
    );
  }
});

test('WeChat seat cards stay two per row down to 340px, as on Web', () => {
  const rail = readFileSync(
    new URL('../../miniprogram/pages/table/rail.wxss', import.meta.url),
    'utf8',
  );
  assert.match(
    rail,
    /@media \(max-width: 339px\) \{\s*\.seat-roster \{\s*grid-template-columns: minmax\(0, 1fr\);/,
  );
  assert.doesNotMatch(rail, /@media \(max-width: 380px\) \{\s*\.seat-roster/);
});

test('WeChat starting-blind label uses the other settings label size, as on Web', () => {
  // Labels and values are 15px, as on Web.
  assert.match(stylesheet, /\.settings-modal \.stakes-setting-row\s*\{\s*font-size: 15px;/);
  assert.match(stylesheet, /\.stakes-values\s*\{[^}]*font-size: 15px;/s);
  // The small blind starts under the player-count picker in one 124px column,
  // and the 15px pickers share its 36px height.
  assert.match(stylesheet, /\.stakes-values\s*\{[^}]*width: 124px;[^}]*margin-left: auto;/s);
  assert.match(
    stylesheet,
    /\.settings-modal \.setting-row \.picker-value\s*\{[^}]*width: 124px;[^}]*height: 36px;[^}]*font-size: 15px;/s,
  );
  assert.match(
    stylesheet,
    /\.settings-modal \.setting-row \.picker-value > text\s*\{\s*transform: none;/,
  );
  assert.match(
    stylesheet,
    /\.stakes-setting-row \.small-blind-input\s*\{[^}]*flex: 1;[^}]*height: 36px;/s,
  );
  assert.match(stylesheet, /#big-blind-value\s*\{\s*font-size: 15px;/);
  assert.match(
    readFileSync(new URL('../../miniprogram/pages/table/parity.wxss', import.meta.url), 'utf8'),
    /\.setting-row\s*\{[^}]*font-size: 15px;/s,
  );
});

test('WeChat caches only synthesized ceremony cues and replaces stale ones', () => {
  const files = new Map([
    ['wxfile://usr/noir-champion-v1.wav', 'old fanfare'],
    ['wxfile://usr/noir-crowned-v1.wav', 'old bells'],
    ['wxfile://usr/records/1.json', 'kept'],
  ]);
  const fs = {
    readdirSync: () => [...files.keys()].map((path) => path.slice('wxfile://usr/'.length)),
    unlinkSync: (path) => files.delete(path),
    accessSync: (path) => {
      if (!files.has(path)) throw Error('missing');
    },
    writeFileSync: (path, bytes) => files.set(path, bytes),
  };
  const effects = loadPageEffects({
    getFileSystemManager: () => fs,
    env: { USER_DATA_PATH: 'wxfile://usr' },
  });
  const version = ceremonySounds.CEREMONY_SOUND_VERSION;
  // The champions' cheers come from the sounds subpackage; only the
  // synthesized farewell and table-notice cues are cached, and every older
  // cached cue is removed.
  // The page module runs in its own VM realm; compare plain copies.
  assert.deepEqual(
    { ...effects.ceremonySoundFiles() },
    {
      farewell: `wxfile://usr/noir-farewell-v${version}.wav`,
      levelup: `wxfile://usr/noir-levelup-v${version}.wav`,
      finaltable: `wxfile://usr/noir-finaltable-v${version}.wav`,
    },
  );
  assert.deepEqual([...files.keys()].sort(), [
    `wxfile://usr/noir-farewell-v${version}.wav`,
    `wxfile://usr/noir-finaltable-v${version}.wav`,
    `wxfile://usr/noir-levelup-v${version}.wav`,
    'wxfile://usr/records/1.json',
  ]);
  assert.equal(
    files.get(`wxfile://usr/noir-farewell-v${version}.wav`).byteLength,
    ceremonySounds.ceremonyWav('farewell').byteLength,
  );
});

test('WeChat Back during the tutorial returns to the table instead of closing the mini program', (t) => {
  const { page } = setup(t);
  // The table is the first page; an empty page container takes Back while
  // the tutorial (intro card included) is open, and only then.
  assert.match(
    template,
    /<page-container\s+show="\{\{\(tutorialActive \|\| exitGuard \|\| layerGuard\) && guardArmed\}\}"\s+overlay="\{\{false\}\}"\s+duration="\{\{0\}\}"[^>]*custom-style="height: 0;[^"]*"\s+bind:beforeleave="pageBack"/,
  );
  assert.equal(page.data.tutorialActive, false);
  const controller = page._controller;
  let exits = 0;
  page._controller = { ...controller, exitTutorial: () => ++exits };
  page.setData({ tutorialActive: true });
  page.pageBack();
  page._controller = controller;
  assert.equal(exits, 1);
  // The container is reopened so the table guards the next Back.
  assert.equal(page.data.exitGuard, true);
});

// Back closes what is open, innermost first, as Android Back and the browser
// Back do for the app and the Web; only an empty table asks to leave.
const guarded = (page) =>
  !!(
    (page.data.tutorialActive || page.data.exitGuard || page.data.layerGuard) &&
    page.data.guardArmed
  );

test('WeChat Back closes the top layer, innermost first, before the tutorial or the exit prompt', (t) => {
  const { page, toasts } = setup(t);
  page.onShow();
  const prompts = () => toasts.filter((toast) => toast.title === '再按一次退出').length;
  page.openSettings();
  page.setData({ detailProfile: { name: 'Mia' } });
  page.pageBack();
  assert.equal(page.data.detailProfile, null, 'An opponent detail closes before settings');
  assert.equal(page.data.settingsOpen, true);
  assert.equal(guarded(page), true, 'The container is shown again for the next Back');
  page.pageBack();
  assert.equal(page.data.settingsOpen, false);
  page.setOverlay({ reviewOpen: true });
  page.setOverlay({ potOpen: true });
  page.pageBack();
  assert.deepEqual([page.data.potOpen, page.data.reviewOpen], [false, true]);
  page.pageBack();
  assert.equal(page.data.reviewOpen, false);
  for (const [open, flag] of [
    ['resetPractice', 'resetOpen'],
    ['openActivity', 'activityOpen'],
  ]) {
    page[open]();
    page.pageBack();
    assert.equal(page.data[flag], false, flag);
  }
  page.setData({ resourceMenuOpen: true });
  page.pageBack();
  assert.equal(page.data.resourceMenuOpen, false);
  assert.equal(prompts(), 0, 'No exit prompt while something was open');
  // A layer over the tutorial closes alone; the next Back leaves the tutorial.
  const controller = page._controller;
  let exits = 0;
  page._controller = { ...controller, exitTutorial: () => ++exits };
  page.setData({ tutorialActive: true });
  page.setOverlay({ guideOpen: true });
  page.pageBack();
  assert.deepEqual([page.data.guideOpen, exits], [false, 0]);
  page.pageBack();
  assert.equal(exits, 1);
  page._controller = controller;
  page.setData({ tutorialActive: false });
  page.pageBack();
  assert.equal(prompts(), 1);
});

test('WeChat Back on an iPhone table asks for a second swipe like Android', (t) => {
  // On iPhone the left-edge swipe is Back; on the first page it would leave
  // the mini program, so the container takes it and asks first.
  const { page, toasts, wx } = setup(t);
  wx.getDeviceInfo = () => ({ platform: 'ios' });
  page.onShow();
  page.openSettings();
  page.pageBack();
  assert.equal(page.data.settingsOpen, false, 'A layer closes first');
  assert.equal(toasts.filter((toast) => toast.title === '再按一次退出').length, 0);
  page.pageBack();
  assert.equal(toasts.filter((toast) => toast.title === '再按一次退出').length, 1);
  assert.equal(page.data.exitGuard, false, 'The next swipe within two seconds leaves');
});

// The page container as DevTools runs it. A Back the user makes calls
// pageBack while the container is still shown. Turning its show off while it
// is shown (inside that handler or at any other time) calls pageBack again,
// before that setData's callback. A Back with the container hidden leaves.
function attachContainer(page) {
  const container = { visible: guarded(page), leaves: 0, transitions: 0 };
  const setData = page.setData;
  page.setData = function (value, callback) {
    const before = guarded(page);
    setData.call(this, value, () => {
      const after = guarded(page);
      if (before && !after && container.visible) {
        container.transitions++;
        container.visible = false;
        page.pageBack({ type: 'beforeleave' });
      } else if (!before && after) {
        container.transitions++;
        container.visible = true;
      }
      callback?.();
    });
  };
  container.back = () => {
    if (!container.visible) return void container.leaves++;
    const transitions = container.transitions;
    page.pageBack({ type: 'beforeleave' });
    // With nothing re-shown during the handler, the container has left.
    if (container.transitions === transitions) container.visible = false;
  };
  return container;
}

test('both table pages carry the same Back container', () => {
  assert.match(template, /<page-container[^>]*bind:beforeleave="pageBack"/);
  const read = (file) =>
    readFileSync(new URL(`../../miniprogram/pages/${file}`, import.meta.url), 'utf8');
  assert.match(read('table/table.wxml'), /<include src="\.\/back-guard\.wxml" \/>/);
  assert.match(read('history/history.wxml'), /<include src="\.\.\/table\/back-guard\.wxml" \/>/);
  for (const file of ['table/table.wxml', 'history/history.wxml'])
    assert.doesNotMatch(read(file), /<page-container/, `${file} uses the shared container`);
});

test('WeChat Back in the tutorial intro leaves it without the exit prompt', (t) => {
  const { page, toasts } = setup(t);
  page.onShow();
  const prompts = () => toasts.filter((toast) => toast.title === '再按一次退出').length;
  const container = attachContainer(page);
  const controller = page._controller;
  let exits = 0;
  page._controller = {
    ...controller,
    exitTutorial: () => (++exits, page.setData({ tutorialActive: false })),
  };
  t.after(() => (page._controller = controller));
  page.setData({ tutorialActive: true });
  container.back();
  assert.equal(exits, 1);
  assert.equal(prompts(), 0, 'Leaving the tutorial is not the first press of an exit');
  assert.equal(container.visible, true, 'The table guards the next Back');
  assert.equal(page.data.exitGuard, true);
  // A guide opened over the tutorial closes alone.
  page.setData({ tutorialActive: true });
  page.setOverlay({ guideOpen: true });
  container.back();
  assert.deepEqual([page.data.guideOpen, page.data.tutorialActive, exits], [false, true, 1]);
  container.back();
  assert.deepEqual([page.data.tutorialActive, exits, prompts()], [false, 2, 0]);
  // Only the empty table asks.
  container.back();
  assert.equal(prompts(), 1);
  assert.equal(container.leaves, 0);
});

test('WeChat Back closes one layer per press, and a closing button is not a Back', (t) => {
  const { page, toasts } = setup(t);
  page.onShow();
  const prompts = () => toasts.filter((toast) => toast.title === '再按一次退出').length;
  const container = attachContainer(page);
  page.openSettings();
  page.setData({ detailProfile: { name: 'Mia' } });
  container.back();
  assert.deepEqual([page.data.detailProfile, page.data.settingsOpen], [null, true]);
  container.back();
  assert.equal(page.data.settingsOpen, false);
  page.openSettings();
  page.closeSettings();
  assert.equal(prompts(), 0);
  assert.equal(container.visible, true);
});

test('WeChat Back on a saved hand closes its review and stays on the hand', (t) => {
  const { page, toasts } = setup(t);
  page.setData({ historyReadOnly: true, exitGuard: false });
  const prompts = () => toasts.filter((toast) => toast.title === '再按一次退出').length;
  const container = attachContainer(page);
  assert.equal(container.visible, false, 'With nothing open, Back leaves the saved hand');
  page.setOverlay({ reviewOpen: true });
  assert.equal(container.visible, true);
  container.back();
  assert.equal(page.data.reviewOpen, false);
  assert.equal(container.leaves, 0, 'The saved hand stays');
  container.back();
  assert.equal(container.leaves, 1, 'The next Back returns to the records list');
  // Closing the review with its button hides the container without a Back.
  page.setOverlay({ reviewOpen: true });
  page.setOverlay({ potOpen: true });
  container.back();
  assert.deepEqual([page.data.potOpen, page.data.reviewOpen], [false, true]);
  page.closeReview();
  assert.equal(page.data.reviewOpen, false);
  assert.equal(container.visible, false);
  assert.equal(prompts(), 0, 'A saved hand never asks to exit');
});

test('WeChat Back on the live table asks for a second press before leaving', (t) => {
  const { page, toasts, jobs, clockNow } = setup(t);
  page.onShow();
  // The guard scrolls the table inside its own box, since the container
  // stops the page itself from scrolling.
  assert.equal(page.data.exitGuard, true);
  assert.match(template, /class="nav [^"]*"[\s\S]+?<scroll-view\s+id="table-scroll"/);
  assert.match(template, /bounces="\{\{false\}\}"/);
  page.pageBack();
  assert.deepEqual(copy(toasts.at(-1)), { title: '再按一次退出', icon: 'none', duration: 2000 });
  // For two seconds Back is not intercepted, so a second press leaves.
  assert.equal(page.data.exitGuard, false);
  const rearm = [...jobs].find(([, job]) => job.due - clockNow() === 2000);
  assert.ok(rearm, 'The guard comes back after two seconds');
  jobs.delete(rearm[0]);
  rearm[1].fn();
  assert.equal(page.data.exitGuard, true);
});

test('one landscape edge swipe steps back once, even when WeChat also reports native Back', (t) => {
  const { page, jobs, app, info } = setup(t, { waiting: true });
  app.noirWindowSize = { windowWidth: 1080, windowHeight: 810 };
  page.setData({ pageOrientation: 'auto' });
  page.openSettings();
  page.setData({ detailProfile: { name: 'test' } });
  const swipe = (x, dx, dy) => {
    page.edgeBackStart({ touches: [{ identifier: 1, clientX: x, clientY: 160 }] });
    page.edgeBackEnd({
      touches: [],
      changedTouches: [{ identifier: 1, clientX: x + dx, clientY: 160 + dy }],
    });
  };
  swipe(6, 50, 2);
  swipe(6, 90, 140);
  swipe(40, 120, 0);
  assert.ok(!jobs.has(page._edgeTimer));
  swipe(6, 120, 8);
  page.pageBack(); // Native wins while the fallback is pending.
  assert.ok(!jobs.has(page._edgeTimer));
  assert.equal(page.data.detailProfile, null);
  assert.equal(page.data.settingsOpen, true);
  page.setData({ detailProfile: { name: 'test' } });
  swipe(5, 120, 0);
  jobs.get(page._edgeTimer).fn();
  assert.equal(page.data.detailProfile, null);
  page.pageBack(); // Late native callback for the same swipe.
  assert.equal(page.data.settingsOpen, true);
  swipe(5, 120, 0);
  jobs.get(page._edgeTimer).fn();
  assert.equal(page.data.settingsOpen, false);
  app.noirWindowSize = { windowWidth: 810, windowHeight: 1080 };
  Object.assign(info, { windowWidth: 1080, windowHeight: 810 });
  swipe(5, 120, 0);
  assert.ok(jobs.has(page._edgeTimer), 'A new route still recognizes the landscape device window');
  Object.assign(info, app.noirWindowSize);
  swipe(5, 120, 0);
  assert.ok(!jobs.has(page._edgeTimer));
});

test('WeChat reserves cue headroom while music plays, sequences action -> win -> ceremony without cutting waveforms, and keeps the sound pool across records', async (t) => {
  const { page, audios, jobs, clockNow, app } = setup(t);
  await new Promise((resolve) => setImmediate(resolve));
  let musicPlaying = true;
  app.noirMusic = {
    getState: () => ({ playing: musicPlaying }),
    unlock() {},
    setEnabled() {},
    setActive() {},
  };
  const fold = page._soundPool.fold,
    win = page._soundPool.win,
    champion = page._soundPool.champion;
  page.playSound('fold');
  assert.equal(fold.volume, 0.68, 'Headroom reserved while music plays so OS sum stays < 1.0');
  const foldStops = fold.stopCount || 0;
  // Hand settlement and coronation emitted in the same turn queue behind fold.
  page.playSound('win');
  page.playSound('champion');
  assert.equal(fold.stopCount || 0, foldStops, 'Fold attack is not truncated mid-waveform');
  assert.equal(win.playCount || 0, 0);
  assert.equal(champion.playCount || 0, 0);
  const firstTail = page._soundTailTimer,
    firstJob = jobs.get(firstTail);
  assert.equal(firstJob.due - clockNow(), 180);
  jobs.delete(firstTail);
  firstJob.fn();
  assert.equal(win.playCount, 1, 'Win enters after fold completes');
  assert.equal(champion.playCount || 0, 0, 'Champion waits for win onset');
  const secondTail = page._soundTailTimer,
    secondJob = jobs.get(secondTail);
  assert.equal(secondJob.due - clockNow(), 300);
  musicPlaying = false;
  jobs.delete(secondTail);
  secondJob.fn();
  assert.equal(champion.playCount, 1, 'Ceremony cheer follows win');
  assert.equal(champion.volume, 1, 'Full unity gain when background music is paused/muted');

  // Opening records in the foreground silences active cues without destroying
  // the ten pooled contexts; true App backgrounding still destroys them.
  const poolBefore = [...page._audio];
  page.openRecords();
  page.onHide();
  assert.deepEqual([...page._audio], poolBefore);
  assert.ok(poolBefore.every((audio) => !audio.destroyed));
  page.onShow();
  assert.deepEqual([...page._audio], poolBefore, 'No duplicate context churn on record return');
  app.noirStopSounds();
  assert.equal(page._audio.length, 0);
  assert.ok(poolBefore.every((audio) => audio.destroyed));
});

test('WeChat selects continuous profile scrolling on iPhone, including the DevTools phone model', (t) => {
  const { page, wx, info } = setup(t, { waiting: true });
  Object.assign(info, { windowWidth: 390, windowHeight: 844 });
  for (const [device, expected] of [
    [{ platform: 'ios', model: 'iPhone' }, true],
    [{ platform: 'devtools', model: 'iPhone 12/13 mini' }, true],
    [{ platform: 'android', model: 'Pixel' }, false],
  ]) {
    wx.getDeviceInfo = () => device;
    page.updateWindow();
    assert.equal(page.data.chainProfileScroll, expected);
  }
});

test('WeChat settings drag keeps only the newest offsets while the previous render is pending', (t) => {
  const { page } = setup(t);
  page.openSettings();
  page.viewProfile({ currentTarget: { dataset: { id: 'rook' } } });
  const setData = page.setData.bind(page);
  const acknowledgements = [];
  const patches = [];
  page.setData = (patch, done) => {
    patches.push(copy(patch));
    setData(patch);
    if (done) acknowledgements.push(done);
  };
  page.scrollProfileAndSettings({ profileScrollTop: 25, settingsScrollTop: 0 });
  page.scrollProfileAndSettings({ profileScrollTop: 50, settingsScrollTop: 0 });
  page.scrollProfileAndSettings({ profileScrollTop: 50, settingsScrollTop: 20 });
  assert.deepEqual(patches, [{ profileScrollTop: 25 }]);
  acknowledgements.shift()();
  assert.deepEqual(patches, [
    { profileScrollTop: 25 },
    { profileScrollTop: 50, settingsScrollTop: 20 },
  ]);
  page.scrollProfileAndSettings({ profileScrollTop: 50, settingsScrollTop: 35 });
  page.closeProfile();
  acknowledgements.shift()();
  assert.equal(page.data.settingsScrollTop, 20);
  assert.equal(page.data.profileScrollTop, 0);
});

// NOIR PRO: the six paid tools open the paywall until the App's store unlocks.
function proStore({ unlocked = false, provider = null } = {}) {
  const store = wechatPro.createWechatPro({ provider, wait: async () => {} });
  if (unlocked) store.setForTesting(true);
  return store;
}
function settleHand(page) {
  const game = page._controller.getGame();
  while (game.phase !== 'done') {
    if (game.phase === 'between') advanceStreet(game);
    else act(game, game.actor, game.actor === 0 ? 'fold' : 'call');
  }
  page._controller.show();
  return game;
}

test('NOIR PRO: locked tools open the paywall instead of acting', (t) => {
  const pro = proStore();
  const { page, navigations } = setup(t, { pro });
  assert.deepEqual(page.data.proLocks, {
    retry: true,
    review: true,
    records: true,
    winRate: true,
    runout: true,
    refill: true,
  });
  const game = settleHand(page);
  const hand = game.hand;
  page.retryHand();
  assert.equal(page.data.paywall.feature, 'retry');
  assert.equal(page.data.paywall.title, '解锁「重打本手」');
  assert.equal(page.data.paywall.items.filter((item) => item.current).length, 1);
  assert.equal(page.data.paywall.available, false);
  assert.match(page.data.paywall.message, /暂未开通/);
  assert.equal(page.data.homeLocked, true);
  assert.equal(page._controller.getGame().hand, hand);
  assert.equal(page._controller.getGame().replayAttempt || 0, 0);
  page.closePaywall();
  assert.equal(page.data.paywall, null);
  page.openReview();
  assert.equal(page.data.paywall.feature, 'review');
  assert.equal(page.data.reviewOpen, false);
  assert.equal(page.closeTopLayer(), true, 'Back closes the paywall first');
  assert.equal(page.data.paywall, null);
  page.openRecords();
  assert.equal(page.data.paywall.feature, 'records');
  page.closePaywall();
  page.openWinRate();
  assert.equal(page.data.paywall.feature, 'winRate');
  page.closePaywall();
  assert.deepEqual(navigations, []);
  // The template marks each locked tool and offers the purchase.
  for (const feature of ['retry', 'review', 'records', 'winRate', 'runout', 'refill'])
    assert.match(template, new RegExp(`proLocks\\.${feature}`));
  // One button, 升级解锁: no separate restore.
  assert.match(template, /id="pro-unlock-button"[^>]*bindtap="unlockPro"/);
  assert.match(template, /升级解锁 /);
  assert.doesNotMatch(template, /恢复购买/);
  assert.match(template, /id="pro-decline-refill"[^>]*bindtap="declineRefill"/);
});

test('NOIR PRO: run-out is locked at the table but free in the tutorial', (t) => {
  const pro = proStore();
  const { page } = setup(t, { pro });
  const calls = [];
  page.call = (method) => (calls.push(method), true);
  page.setData({ tutorialPlaying: false, canPracticeRunout: false });
  page.finishHand();
  assert.equal(page.data.paywall.feature, 'runout');
  assert.deepEqual(calls, []);
  page.closePaywall();
  page.setData({ tutorialPlaying: true });
  page.finishHand();
  assert.equal(page.data.paywall, null);
  assert.deepEqual(calls, ['finishHand']);
});

test('NOIR PRO: a locked busted hero may decline the refill and start a new game', (t) => {
  const pro = proStore();
  const { page } = setup(t, { pro });
  const game = page._controller.getGame();
  settleHand(page);
  game.players[1].stack += game.players[0].stack;
  game.players[0].stack = 0;
  page._controller.show();
  assert.equal(page.data.needsRebuy, true);
  page.nextHand();
  assert.equal(page.data.paywall.feature, 'refill');
  assert.equal(page.data.paywall.refill, true);
  assert.equal(page._controller.getGame(), game, 'The paywall keeps the settled table');
  page.declineRefill();
  assert.equal(page.data.paywall, null);
  const next = page._controller.getGame();
  assert.notEqual(next, game);
  assert.equal(next.rebuys || 0, 0);
  const [, ended] = page._controller.getRecords();
  assert.equal(ended.result.champion, false);
});

test('NOIR PRO: buying unlocks every tool at once and closes the paywall', async (t) => {
  let owned = false;
  const provider = {
    async entitlement() {
      return { unlocked: owned };
    },
    async purchase() {
      owned = true;
      return { status: 'paid', outTradeNo: 'NOIR1' };
    },
  };
  const pro = proStore({ provider });
  const { page, toasts } = setup(t, { pro });
  settleHand(page);
  page.openReview();
  assert.equal(page.data.paywall.available, true);
  assert.equal(page.data.paywall.message, '');
  const bought = page.unlockPro();
  assert.equal(page.data.paywall.busy, true);
  await bought;
  assert.equal(page.data.paywall, null);
  assert.equal(toasts.at(-1).title, '已解锁完整版');
  assert.equal(Object.values(page.data.proLocks).some(Boolean), false);
  page.openReview();
  assert.equal(page.data.reviewOpen, true);
  assert.equal(page.data.paywall, null);
});

test('NOIR PRO: a cancelled or failed payment keeps the paywall and the tools locked', async (t) => {
  let outcome = { status: 'cancelled' };
  const provider = {
    entitlement: async () => ({ unlocked: false }),
    async purchase() {
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
  const pro = proStore({ provider });
  const { page } = setup(t, { pro });
  page.openRecords();
  await page.unlockPro();
  assert.equal(page.data.paywall.busy, false);
  assert.equal(page.data.paywall.message, '');
  outcome = Object.assign(Error('declined'), { userMessage: '支付未完成，请稍后重试。' });
  await page.unlockPro();
  assert.equal(page.data.paywall.message, '支付未完成，请稍后重试。');
  assert.equal(page.data.proLocks.records, true);
});

test('NOIR PRO: owners keep the original actions', (t) => {
  const pro = proStore({ unlocked: true });
  const { page, navigations } = setup(t, { pro });
  assert.equal(Object.values(page.data.proLocks).some(Boolean), false);
  const game = settleHand(page);
  page.retryHand();
  assert.equal(page.data.paywall, null);
  assert.equal(page._controller.getGame().replayAttempt, 1);
  page.openRecords();
  assert.deepEqual(navigations, ['/pages/records/records']);
  assert.equal(game.hand, page._controller.getGame().hand);
});

test('NOIR PRO: records and the calculator send a locked reader back to the paywall', (t) => {
  const pro = proStore();
  const { page, app, stack, wx } = setup(t, { pro });
  // The guard each page runs on load: back to the table, which opens the paywall.
  for (const [file, feature] of [
    ['../../miniprogram/pages/records/records.js', 'records'],
    ['../../miniprogram/calculator/win-rate.js', 'winRate'],
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    const guard = source.match(/function leaveIfLocked\(navigation\) \{[\s\S]*?\n\}\n/)[0];
    const returned = [];
    const context = vm.createContext({ getApp: () => app, wx: { ...wx } });
    vm.runInContext(`${guard}; this.leaveIfLocked = leaveIfLocked;`, context);
    stack.push({ route: 'pages/records/records' });
    assert.equal(context.leaveIfLocked({ returnToGame: () => returned.push(true) }), true);
    assert.deepEqual(returned, [true]);
    assert.equal(app.noirPendingPaywall, feature);
    stack.pop();
    page.onHide();
    page.onShow();
    assert.equal(app.noirPendingPaywall, undefined);
    assert.equal(page.data.paywall.feature, feature);
    page.closePaywall();
    // Moments opens the calculator alone; it explains instead of navigating.
    const modals = [];
    context.wx.getEnterOptionsSync = () => ({ scene: 1154 });
    context.wx.showModal = (options) => modals.push(options.title);
    assert.equal(context.leaveIfLocked({ returnToGame: () => returned.push(true) }), true);
    assert.equal(returned.length, 1);
    assert.equal(modals.length, 1);
    delete app.noirPendingPaywall;
  }
  assert.equal(proStore({ unlocked: true }).locked('records'), false);
});

test('NOIR PRO: the launch check unlocks silently, and 升级解锁 finds an earlier purchase without paying', async (t) => {
  let owned = false,
    checks = 0;
  const provider = {
    async entitlement() {
      checks++;
      return { unlocked: owned };
    },
    async purchase() {
      throw Error('not expected');
    },
  };
  // Launch: the check answers while the paywall is open, which closes quietly.
  const launched = proStore({ provider });
  const first = setup(t, { pro: launched });
  settleHand(first.page);
  first.page.retryHand();
  assert.equal(first.page.data.paywall.feature, 'retry');
  assert.equal(checks, 0, 'opening the paywall does not ask the server');
  owned = true;
  await launched.refresh();
  assert.equal(first.page.data.paywall, null);
  assert.equal(
    first.toasts.some((toast) => /完整版/.test(toast.title)),
    false,
    'a purchase found by the launch check unlocks silently',
  );
  first.page.retryHand();
  assert.equal(first.page._controller.getGame().replayAttempt, 1);
});

test('NOIR PRO: 升级解锁 unlocks an earlier purchase without paying', async (t) => {
  let checks = 0;
  const provider = {
    async entitlement() {
      checks++;
      return { unlocked: true };
    },
    async purchase() {
      throw Error('not expected');
    },
  };
  const pro = proStore({ provider });
  const { page, toasts } = setup(t, { pro });
  settleHand(page);
  page.retryHand();
  await page.unlockPro();
  assert.equal(checks, 1);
  assert.equal(page.data.paywall, null);
  assert.equal(toasts.at(-1).title, '已解锁完整版');
  assert.equal(Object.values(page.data.proLocks).some(Boolean), false);
});

test('NOIR PRO: the App checks the purchase once per launch, not on return', () => {
  const source = readFileSync(new URL('../../miniprogram/app.js', import.meta.url), 'utf8');
  let definition;
  let refreshes = 0;
  vm.runInNewContext(source, {
    wx: { getStorageSync: () => '', setStorageSync() {} },
    App: (value) => (definition = value),
    require: (name) =>
      name.endsWith('/wechat-background-music.js')
        ? { createWechatBackgroundMusic: () => ({ setActive() {} }) }
        : name.endsWith('/wechat-pro.js')
          ? {
              createConfiguredProvider: () => null,
              createWechatPro: () => ({ refresh: () => refreshes++ }),
            }
          : name === './pro-config.js'
            ? {}
            : { WECHAT_SETTINGS_KEY: 'settings' },
  });
  const app = { ...definition };
  app.onLaunch();
  app.onShow();
  app.onHide();
  app.onShow();
  assert.equal(refreshes, 1);
});
