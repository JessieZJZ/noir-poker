import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../miniprogram/${path}`, import.meta.url), 'utf8');
const share = { exports: {} };
vm.runInNewContext(read('share.js'), { module: share });
const { HOME_PATH, WIN_RATE_PATH, HOME_TITLE, WIN_RATE_TITLE } = share.exports;

// Loads a page entry with its share module real and every other module inert.
function pageDefinition(file) {
  let definition;
  vm.runInNewContext(read(file), {
    Page: (value) => (definition = value),
    require: (name) =>
      name.endsWith('/share.js')
        ? share.exports
        : name.endsWith('/poker.js')
          ? { deckOfCards: () => [] }
          : { landscapeBackEvents: {}, data: {} },
  });
  return definition;
}

test('every WeChat screen shares a chat card that opens a working page', () => {
  const app = JSON.parse(read('app.json'));
  const screens = [
    ...app.pages,
    // Subpackage loaders only redirect to the table; the calculator is a screen.
    ...app.subpackages.flatMap(({ root, pages }) =>
      pages.filter((page) => page !== 'loader').map((page) => `${root}/${page}`),
    ),
  ];
  assert.deepEqual(screens.sort(), [
    'calculator/win-rate',
    'pages/history/history',
    'pages/records/records',
    'pages/source/source',
    'pages/table/table',
  ]);
  for (const screen of screens) {
    const definition = pageDefinition(`${screen}.js`);
    assert.equal(typeof definition.onShareAppMessage, 'function', screen);
    const card = definition.onShareAppMessage({ from: 'menu' });
    const calculator = screen === 'calculator/win-rate';
    // Records and saved hands live on the sharer's device; friends get a table.
    assert.equal(card.path, calculator ? WIN_RATE_PATH : HOME_PATH, screen);
    assert.equal(card.title, calculator ? WIN_RATE_TITLE : HOME_TITLE, screen);
    assert.ok(app.pages.includes(HOME_PATH.slice(1)));
  }
});

test('only self-contained WeChat screens are offered to Moments', () => {
  for (const [screen, title] of [
    ['pages/table/table.js', HOME_TITLE],
    ['calculator/win-rate.js', WIN_RATE_TITLE],
  ]) {
    const definition = pageDefinition(screen);
    assert.deepEqual({ ...definition.onShareTimeline() }, { title }, screen);
  }
  for (const screen of [
    'pages/history/history.js',
    'pages/records/records.js',
    'pages/source/source.js',
  ])
    assert.equal(pageDefinition(screen).onShareTimeline, undefined, screen);
});

test('the WeChat table keeps its page definition beside the share handlers', () => {
  const tablePage = { onLoad() {}, data: { ready: true } };
  let definition;
  vm.runInNewContext(read('pages/table/table.js'), {
    Page: (value) => (definition = value),
    require: (name) => (name === '../../share.js' ? share.exports : tablePage),
  });
  assert.equal(definition.onLoad, tablePage.onLoad);
  assert.equal(definition.data, tablePage.data);
  assert.equal(typeof definition.onShareAppMessage, 'function');
});
