import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainProfileTouchScroll } from '../../src/ui/profile-touch-scroll.js';

test('iOS profile drag forwards both edges and keeps scroll inside the profile between them', (t) => {
  let callback;
  globalThis.requestAnimationFrame = (fn) => {
    assert.equal(callback, undefined, 'Only one callback waits for the next frame');
    callback = fn;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {
    callback = undefined;
  };
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const paint = () => {
    const fn = callback;
    callback = undefined;
    fn?.();
  };
  const detail = Object.assign(new EventTarget(), {
    scrollHeight: 700,
    clientHeight: 200,
    scrollTop: 0,
  });
  const settings = { scrollTop: 300, scrollHeight: 1200, clientHeight: 400 };
  let open = true;
  chainProfileTouchScroll(detail, settings, () => open);
  const touch = (type, x, y, cancelable = true) => {
    const event = new Event(type, { cancelable });
    event.touches = type === 'touchcancel' ? [] : [{ identifier: 1, clientX: x, clientY: y }];
    detail.dispatchEvent(event);
    return event.defaultPrevented;
  };
  touch('touchstart', 20, 70);
  assert.equal(touch('touchmove', 20, 100), true);
  paint();
  assert.equal(settings.scrollTop, 270);
  assert.equal(touch('touchmove', 20, 95), true);
  assert.equal(touch('touchmove', 20, 85), true);
  assert.equal(detail.scrollTop, 0);
  paint();
  assert.equal(detail.scrollTop, 15);
  assert.equal(touch('touchmove', 20, 60), true);
  paint();
  assert.equal(detail.scrollTop, 40);
  assert.equal(settings.scrollTop, 270);
  touch('touchend');
  detail.scrollTop = 490;
  touch('touchstart', 20, 60);
  assert.equal(touch('touchmove', 25, 30, false), false);
  paint();
  assert.equal(settings.scrollTop, 290);
  assert.equal(touch('touchmove', 80, 25), false);
  touch('touchcancel');
  assert.equal(touch('touchmove', 80, 0), false);
  open = false;
  touch('touchstart', 20, 50);
  assert.equal(
    touch('touchmove', 20, 0),
    false,
    'The inline profile leaves browser scrolling alone',
  );
  assert.equal(settings.scrollTop, 290);
});
