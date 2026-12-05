// The WeChat mini program sells one lifetime unlock (NOIR PRO, ¥4.99) of six
// practice tools. Web and the native apps keep every tool free; only the mini
// program creates this store.
//
// WeChat requires feature unlocks to be bought through mini-program virtual
// payment (wx.requestVirtualPayment), on iOS as well. The order is signed and
// delivered by a server that keeps the AppKey; the mini program only asks it
// to sign an order and whether this WeChat user owns the unlock. Until a
// server is configured (miniprogram/pro-config.js) the store offers no
// purchase and every tool stays locked.

export const PRO_FEATURES = Object.freeze({
  retry: '重打本手',
  review: '复盘',
  records: '对局记录',
  winRate: '胜率计算器',
  runout: '立刻发完',
  refill: '补充筹码',
});
export const PRO_FEATURE_ORDER = Object.freeze(Object.keys(PRO_FEATURES));
// The product id and price (in fen) must match the item configured under
// virtual payment in the mini program console.
export const PRO_PRODUCT = Object.freeze({
  id: 'noir_pro_unlock',
  price: 499,
  priceLabel: '¥4.99',
});
export const WECHAT_PRO_KEY = 'noir-wechat-pro-v1';
// After payment WeChat pushes the delivery to the server, which can arrive a
// moment after requestVirtualPayment succeeds.
export const PRO_DELIVERY_CHECKS = 6;
export const PRO_DELIVERY_INTERVAL_MS = 1500;

const lockState = (unlocked) =>
  Object.fromEntries(PRO_FEATURE_ORDER.map((feature) => [feature, !unlocked]));

export function createWechatPro({
  storage,
  provider = null,
  now = Date.now,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const read = () => {
    try {
      const saved = JSON.parse(storage?.getItem(WECHAT_PRO_KEY) || 'null');
      if (saved && typeof saved === 'object')
        return { unlocked: saved.unlocked === true, verifiedAt: Number(saved.verifiedAt) || 0 };
    } catch {}
    return { unlocked: false, verifiedAt: 0 };
  };
  let state = read();
  const listeners = new Set();
  const notify = () => {
    for (const listener of [...listeners]) listener(api.locks());
  };
  let purchasing = null,
    refreshing = null;
  function set(unlocked) {
    const changed = state.unlocked !== unlocked;
    state = { unlocked, verifiedAt: now() };
    try {
      storage?.setItem(WECHAT_PRO_KEY, JSON.stringify(state));
    } catch {}
    if (changed) notify();
  }
  // Until this device records the unlock, the server decides. A failed check
  // changes nothing: the tools stay as they were and the next check retries.
  function check() {
    refreshing ??= (async () => {
      let checked = false;
      try {
        const result = await provider.entitlement();
        if (typeof result?.unlocked === 'boolean') {
          set(result.unlocked);
          checked = true;
        }
      } catch {}
      refreshing = null;
      return checked;
    })();
    return refreshing;
  }
  // Once this device has recorded the unlock it is trusted: launches and
  // returns skip the server. Only a locked device asks again.
  async function refresh() {
    if (provider && !state.unlocked) await check();
    return state.unlocked;
  }
  async function confirmDelivery(order) {
    for (let check = 0; check < PRO_DELIVERY_CHECKS; check++) {
      try {
        const result = await provider.entitlement(order);
        if (result?.unlocked === true) {
          set(true);
          return true;
        }
      } catch {}
      if (check < PRO_DELIVERY_CHECKS - 1) await wait(PRO_DELIVERY_INTERVAL_MS);
    }
    return false;
  }
  // A second tap while paying shares the first payment.
  function purchase() {
    if (state.unlocked) return Promise.resolve({ status: 'unlocked' });
    if (!provider)
      return Promise.resolve({ status: 'unavailable', message: '支付暂未开通，敬请期待。' });
    purchasing ??= (async () => {
      try {
        const order = await provider.purchase(PRO_PRODUCT);
        if (order?.status === 'cancelled') return { status: 'cancelled' };
        if (await confirmDelivery(order)) return { status: 'unlocked', message: '已解锁完整版' };
        return {
          status: 'pending',
          message: '支付已完成，解锁确认中，稍后会自动生效。',
        };
      } catch (error) {
        return { status: 'failed', message: error?.userMessage || '支付未完成，请稍后重试。' };
      } finally {
        purchasing = null;
      }
    })();
    return purchasing;
  }
  async function restore() {
    if (!provider) return { status: 'unavailable', message: '支付暂未开通，暂时无法恢复购买。' };
    if (!(await check())) return { status: 'failed', message: '暂时无法连接，请稍后重试。' };
    if (state.unlocked) return { status: 'unlocked', message: '已恢复完整版。' };
    return { status: 'locked', message: '这个微信号还没有购买记录。' };
  }
  const api = {
    unlocked: () => state.unlocked,
    locked: (feature) => !state.unlocked && Object.hasOwn(PRO_FEATURES, feature),
    locks: () => lockState(state.unlocked),
    available: () => Boolean(provider),
    purchasing: () => Boolean(purchasing),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    purchase,
    restore,
    // Take up what storage holds now (DevTools automation seeds it).
    reload() {
      const unlocked = state.unlocked;
      state = read();
      if (state.unlocked !== unlocked) notify();
      return state.unlocked;
    },
  };
  return api;
}

// Payment through mini-program virtual payment. `call(action, data)` reaches
// the server (a cloud function or an HTTPS endpoint): every call carries a
// fresh wx.login code, from which the server finds the user's openid and
// session_key.
//   createOrder { code, productId } -> { signData, paySig, signature, mode?, outTradeNo }
//                                    or { unlocked: true } when already owned
//   entitlement { code, outTradeNo? } -> { unlocked }
// iOS pays through Apple and needs WeChat 8.0.68 or later.
export const IOS_MIN_WECHAT = [8, 0, 68];
export function wechatTooOldForIos(wx) {
  let platform = '',
    version = '';
  try {
    platform = (wx.getDeviceInfo?.() || wx.getSystemInfoSync?.() || {}).platform || '';
    version = (wx.getAppBaseInfo?.() || wx.getSystemInfoSync?.() || {}).version || '';
  } catch {
    return false;
  }
  if (platform !== 'ios' || !version) return false;
  const current = version.split('.').map(Number);
  for (let i = 0; i < IOS_MIN_WECHAT.length; i++) {
    if ((current[i] || 0) !== IOS_MIN_WECHAT[i]) return (current[i] || 0) < IOS_MIN_WECHAT[i];
  }
  return false;
}
export function createVirtualPaymentProvider({ wx, call }) {
  const promised = (method, options = {}) =>
    new Promise((resolve, reject) => wx[method]({ ...options, success: resolve, fail: reject }));
  const login = async () => (await promised('login')).code;
  return {
    async entitlement(order) {
      return call('entitlement', { code: await login(), outTradeNo: order?.outTradeNo || '' });
    },
    async purchase(product) {
      if (typeof wx.requestVirtualPayment !== 'function' || wechatTooOldForIos(wx))
        throw Object.assign(Error('requestVirtualPayment unavailable'), {
          userMessage: '当前微信版本不支持购买，请升级微信后重试。',
        });
      const order = await call('createOrder', { code: await login(), productId: product.id });
      // Already bought on this WeChat account: nothing to pay.
      if (order?.unlocked === true) return { status: 'paid', outTradeNo: '' };
      if (!order?.signData || !order.paySig || !order.signature)
        throw Object.assign(Error('order was not signed'), {
          userMessage: '下单失败，请稍后重试。',
        });
      try {
        await promised('requestVirtualPayment', {
          // signData goes to WeChat exactly as the server signed it.
          signData: order.signData,
          paySig: order.paySig,
          signature: order.signature,
          mode: order.mode || 'short_series_goods',
        });
      } catch (error) {
        if (error?.errCode === -2) return { status: 'cancelled' };
        throw Object.assign(Error(error?.errMsg || 'payment failed'), {
          userMessage: '支付未完成，请稍后重试。',
        });
      }
      return { status: 'paid', outTradeNo: order.outTradeNo || '' };
    },
  };
}

// The server named by miniprogram/pro-config.js, or null while none is set.
export function createConfiguredProvider(wx, config = {}) {
  if (config.cloudEnv && wx.cloud?.callFunction) {
    let initialized = false;
    return createVirtualPaymentProvider({
      wx,
      call: async (action, data) => {
        if (!initialized) {
          wx.cloud.init({ env: config.cloudEnv, traceUser: false });
          initialized = true;
        }
        const response = await wx.cloud.callFunction({
          name: config.cloudFunction || 'noirPro',
          data: { action, ...data },
        });
        return response.result;
      },
    });
  }
  if (/^https:\/\//.test(config.endpoint || ''))
    return createVirtualPaymentProvider({
      wx,
      call: (action, data) =>
        new Promise((resolve, reject) =>
          wx.request({
            url: `${config.endpoint.replace(/\/$/, '')}/${action}`,
            method: 'POST',
            data,
            success: (response) =>
              response.statusCode >= 200 && response.statusCode < 300
                ? resolve(response.data)
                : reject(Error(`HTTP ${response.statusCode}`)),
            fail: reject,
          }),
        ),
    });
  return null;
}
