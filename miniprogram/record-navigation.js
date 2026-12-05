// Keep native Back meaningful: game -> records -> one replaceable saved hand.
function createRecordNavigation({ api, pages }) {
  let pending = false;
  const route = (page) => String(page?.route || '').replace(/^\//, '');
  const transition = (method, options = {}) => {
    if (pending) return false;
    pending = true;
    api[method]({
      ...options,
      complete() {
        pending = false;
      },
    });
    return true;
  };
  return {
    openRecords({ fail } = {}) {
      if (pending) return false;
      const stack = pages();
      const game = stack.find((page) => route(page) === 'pages/table/table');
      if (game) game._browsingRecords = true;
      const index = stack.findIndex((page) => route(page) === 'pages/records/records');
      if (index >= 0) {
        const delta = stack.length - index - 1;
        return delta ? transition('navigateBack', { delta, fail }) : false;
      }
      return transition('navigateTo', { url: '/pages/records/records', fail });
    },
    openWinRate({ fail } = {}) {
      if (pending) return false;
      const game = pages().find((page) => route(page) === 'pages/table/table');
      if (game) game._browsingRecords = true;
      // An Omaha table opens the calculator with four-card hands.
      const query = game?.data?.variant === 'omaha' ? '?game=omaha' : '';
      return transition('navigateTo', { url: `/calculator/win-rate${query}`, fail });
    },
    returnToGame() {
      const stack = pages();
      const index = stack.findIndex((page) => route(page) === 'pages/table/table');
      if (index < 0) return transition('reLaunch', { url: '/pages/table/table' });
      const delta = stack.length - index - 1;
      return delta ? transition('navigateBack', { delta }) : false;
    },
    openHand(id) {
      const stack = pages();
      return transition(
        route(stack[stack.length - 1]) === 'pages/history/history' ? 'redirectTo' : 'navigateTo',
        { url: `/pages/history/history?id=${encodeURIComponent(id)}` },
      );
    },
  };
}

const navigation = createRecordNavigation({
  api: wx,
  pages: () => getCurrentPages(),
});
// iPad WeChat can leave a landscape edge swipe in the WebView. Give native
// Back the first opportunity, then handle one step on the page that received it.
const landscapeBackEvents = {
  edgeBackStart(event) {
    this.cancelEdgeBack();
    const point = event.touches[0];
    if (
      this.data.pageOrientation !== 'auto' ||
      event.touches.length !== 1 ||
      !point ||
      point.clientX > 24
    )
      return;
    // A newly pushed page can briefly report portrait bounds while the
    // tablet window is still landscape. Rotation can also reach the view first.
    const rendered = getApp().noirWindowSize;
    const native = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    if (!(
      rendered?.windowWidth > rendered?.windowHeight || native.windowWidth > native.windowHeight
    ))
      return;
    this._edgeTouch = { id: point.identifier, x: point.clientX, y: point.clientY };
    this._edgeHandledUntil = 0;
  },
  cancelEdgeBack() {
    this._edgeTouch = null;
    clearTimeout(this._edgeTimer);
  },
  edgeBackEnd(event) {
    const start = this._edgeTouch;
    this._edgeTouch = null;
    const end = event.changedTouches[0];
    if (!start || !end || end.identifier !== start.id || event.touches.length) return;
    const dx = end.clientX - start.x;
    if (dx < 64 || dx < 2 * Math.abs(end.clientY - start.y)) return;
    this._edgeTimer = setTimeout(() => {
      const stack = getCurrentPages();
      if (stack[stack.length - 1] !== this) return;
      if (this.backWithinPage?.()) this._edgeHandledUntil = Date.now() + 400;
      else if (stack.length > 1) wx.navigateBack({ delta: 1 });
      else this.backFromTable?.();
    }, 160);
  },
};
module.exports = { ...navigation, createRecordNavigation, landscapeBackEvents };
