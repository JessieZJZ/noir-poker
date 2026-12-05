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
// After payment WeChat pushes the delivery to the server, which can arrive a
// while after requestVirtualPayment succeeds, so the check is repeated.
export const PRO_DELIVERY_CHECKS = 10;
export const PRO_DELIVERY_INTERVAL_MS = 2000;
export const PRO_MESSAGES = Object.freeze({
  unlocked: '已解锁完整版',
  unavailable: '支付暂未开通，敬请期待。',
  offline: '暂时无法连接，请稍后重试。',
  pending: '支付已完成，订单确认中，请稍后重新进入小程序。',
  failed: '支付未完成，请稍后重试。',
});

const lockState = (unlocked) =>
  Object.fromEntries(PRO_FEATURE_ORDER.map((feature) => [feature, !unlocked]));

// A player has either bought the unlock or not, and only the server knows.
// Nothing is kept on the device: each launch starts locked and asks once, and
// a refund therefore takes effect at the next launch.
export function createWechatPro({
  provider = null,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  let unlocked = false;
  const listeners = new Set();
  const notify = () => {
    for (const listener of [...listeners]) listener(api.locks());
  };
  let unlocking = null,
    checking = null,
    // While the launch check is out, the PRO tags stay hidden so an owner
    // never sees them flash; the tools themselves stay locked.
    launching = false;
  function set(value) {
    if (unlocked === value) return;
    unlocked = value;
    notify();
  }
  // Resolves true once the server answered. A failed check changes nothing.
  function check(order) {
    if (order) return ask(order);
    checking ??= ask().finally(() => (checking = null));
    return checking;
  }
  async function ask(order) {
    try {
      const result = await provider.entitlement(order);
      if (typeof result?.unlocked !== 'boolean') return false;
      set(result.unlocked);
      return true;
    } catch {
      return false;
    }
  }
  // At launch: unlock silently if the server knows of a purchase.
  async function refresh() {
    if (!provider || unlocked) return unlocked;
    launching = true;
    try {
      await check();
    } finally {
      launching = false;
      // Still locked (no purchase, or no answer): show the tags now.
      if (!unlocked) notify();
    }
    return unlocked;
  }
  async function confirmDelivery(order) {
    for (let attempt = 0; attempt < PRO_DELIVERY_CHECKS; attempt++) {
      if ((await check(order)) && unlocked) return true;
      if (attempt < PRO_DELIVERY_CHECKS - 1) await wait(PRO_DELIVERY_INTERVAL_MS);
    }
    return false;
  }
  // The one 升级解锁 button: ask the server first and pay only when it has no
  // purchase on record. A second tap shares the first.
  function unlock() {
    if (unlocked) return Promise.resolve({ status: 'unlocked' });
    if (!provider)
      return Promise.resolve({ status: 'unavailable', message: PRO_MESSAGES.unavailable });
    unlocking ??= (async () => {
      try {
        if (!(await check())) return { status: 'failed', message: PRO_MESSAGES.offline };
        if (unlocked) return { status: 'unlocked', message: PRO_MESSAGES.unlocked };
        const order = await provider.purchase(PRO_PRODUCT);
        if (order?.status === 'cancelled') return { status: 'cancelled' };
        if (await confirmDelivery(order))
          return { status: 'unlocked', message: PRO_MESSAGES.unlocked };
        return { status: 'pending', message: PRO_MESSAGES.pending };
      } catch (error) {
        return { status: 'failed', message: error?.userMessage || PRO_MESSAGES.failed };
      } finally {
        unlocking = null;
      }
    })();
    return unlocking;
  }
  const api = {
    unlocked: () => unlocked,
    locked: (feature) => !unlocked && Object.hasOwn(PRO_FEATURES, feature),
    // Which PRO tags to show (all hidden during the launch check).
    locks: () => lockState(unlocked || launching),
    available: () => Boolean(provider),
    busy: () => Boolean(unlocking),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    unlock,
    // DevTools automation only: start a suite with the tools unlocked.
    setForTesting: (value) => {
      launching = false;
      set(value === true);
      return unlocked;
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
