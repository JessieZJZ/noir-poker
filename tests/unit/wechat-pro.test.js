import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRO_FEATURE_ORDER,
  PRO_PRODUCT,
  PRO_DELIVERY_CHECKS,
  WECHAT_PRO_KEY,
  createWechatPro,
  createVirtualPaymentProvider,
  createConfiguredProvider,
  wechatTooOldForIos,
} from '../../src/platform/wechat-pro.js';

const memory = (entries = []) => {
  const map = new Map(entries);
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  };
};
const store = (options = {}) => createWechatPro({ wait: async () => {}, ...options });

test('NOIR PRO sells exactly the six requested tools for ¥4.99', () => {
  assert.deepEqual(PRO_FEATURE_ORDER, [
    'retry',
    'review',
    'records',
    'winRate',
    'runout',
    'refill',
  ]);
  assert.equal(PRO_PRODUCT.price, 499);
  assert.equal(PRO_PRODUCT.priceLabel, '¥4.99');
});

test('NOIR PRO starts locked, offers no purchase without a server, and ignores other features', async () => {
  const pro = store({ storage: memory() });
  assert.equal(pro.unlocked(), false);
  assert.equal(pro.available(), false);
  assert.equal(pro.locked('review'), true);
  assert.equal(pro.locked('tutorial'), false);
  assert.equal(pro.locked('toString'), false);
  assert.deepEqual(await pro.purchase(), {
    status: 'unavailable',
    message: '支付暂未开通，敬请期待。',
  });
  assert.equal((await pro.restore()).status, 'unavailable');
  assert.equal(await pro.refresh(), false);
});

test('NOIR PRO trusts the unlock this device recorded, without the server, and survives corrupt storage', async () => {
  const saved = memory([[WECHAT_PRO_KEY, JSON.stringify({ unlocked: true, verifiedAt: 5 })]]);
  assert.equal(store({ storage: saved }).unlocked(), true);
  assert.equal(store({ storage: memory([[WECHAT_PRO_KEY, '{oops']]) }).unlocked(), false);
  assert.equal(store({ storage: memory([[WECHAT_PRO_KEY, '"yes"']]) }).unlocked(), false);
  // Once unlocked here, launches and returns never ask the server again.
  let calls = 0;
  const owner = store({
    storage: saved,
    provider: {
      entitlement: async () => {
        calls++;
        return { unlocked: false };
      },
    },
  });
  assert.equal(await owner.refresh(), true);
  assert.equal(calls, 0);
  assert.equal(JSON.parse(saved.map.get(WECHAT_PRO_KEY)).unlocked, true);
  // A locked device whose check fails stays as it was, silently, and the
  // next check retries; a manual restore says the connection failed.
  let online = false;
  const changes = [];
  const fresh = memory();
  const locked = store({
    storage: fresh,
    provider: {
      entitlement: async () => {
        if (!online) throw Error('offline');
        return { unlocked: true };
      },
    },
  });
  locked.subscribe((locks) => changes.push(locks.review));
  assert.equal(await locked.refresh(), false);
  assert.deepEqual(changes, []);
  assert.deepEqual(await locked.restore(), {
    status: 'failed',
    message: '暂时无法连接，请稍后重试。',
  });
  online = true;
  assert.equal(await locked.refresh(), true);
  assert.deepEqual(changes, [false]);
  assert.equal(JSON.parse(fresh.map.get(WECHAT_PRO_KEY)).unlocked, true);
  // Nobody bought on this WeChat account: a manual restore says so.
  const never = store({ provider: { entitlement: async () => ({ unlocked: false }) } });
  assert.equal((await never.restore()).message, '这个微信号还没有购买记录。');
});

test('NOIR PRO purchase waits for the server to record delivery, once, even when tapped twice', async () => {
  let checks = 0,
    purchases = 0;
  const storage = memory();
  const pro = store({
    storage,
    provider: {
      async entitlement(order) {
        checks++;
        // The delivery push lands on the third check.
        return { unlocked: order?.outTradeNo === 'T1' && checks >= 3 };
      },
      async purchase(product) {
        purchases++;
        assert.equal(product.id, PRO_PRODUCT.id);
        return { status: 'paid', outTradeNo: 'T1' };
      },
    },
  });
  const first = pro.purchase();
  assert.equal(pro.purchasing(), true);
  const second = pro.purchase();
  assert.equal(first, second);
  assert.deepEqual(await first, { status: 'unlocked', message: '已解锁完整版' });
  assert.equal(purchases, 1);
  assert.equal(checks, 3);
  assert.equal(pro.purchasing(), false);
  assert.equal(pro.unlocked(), true);
  assert.equal(JSON.parse(storage.map.get(WECHAT_PRO_KEY)).unlocked, true);
  assert.deepEqual(await pro.purchase(), { status: 'unlocked' });
});

test('NOIR PRO reports a paid order that is not yet delivered, a cancel, and a failure', async () => {
  let checks = 0;
  const outcomes = [
    { status: 'paid', outTradeNo: 'late' },
    { status: 'cancelled' },
    Object.assign(Error('x'), { userMessage: '下单失败，请稍后重试。' }),
  ];
  const pro = store({
    storage: memory(),
    provider: {
      entitlement: async () => (checks++, { unlocked: false }),
      purchase: async () => {
        const next = outcomes.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    },
  });
  assert.equal((await pro.purchase()).status, 'pending');
  assert.equal(checks, PRO_DELIVERY_CHECKS);
  assert.deepEqual(await pro.purchase(), { status: 'cancelled' });
  assert.deepEqual(await pro.purchase(), { status: 'failed', message: '下单失败，请稍后重试。' });
  assert.equal(pro.unlocked(), false);
});

test('NOIR PRO reload takes up storage written by DevTools automation', () => {
  const storage = memory();
  const pro = store({ storage });
  const changes = [];
  pro.subscribe((locks) => changes.push(locks.retry));
  storage.setItem(WECHAT_PRO_KEY, JSON.stringify({ unlocked: true }));
  assert.equal(pro.reload(), true);
  assert.equal(pro.reload(), true);
  assert.deepEqual(changes, [false]);
});

function fakeWx({ payment = 'ok', missing = false } = {}) {
  const calls = [];
  const wx = {
    login: ({ success }) => success({ code: `code${calls.length}` }),
    calls,
  };
  if (!missing)
    wx.requestVirtualPayment = (options) => {
      calls.push(['pay', options]);
      if (payment === 'ok') options.success({});
      else if (payment === 'cancel') options.fail({ errCode: -2, errMsg: 'cancel' });
      else options.fail({ errCode: -15006, errMsg: 'sig' });
    };
  return wx;
}

test('virtual payment signs on the server and passes signData through unchanged', async () => {
  const wx = fakeWx();
  const signData =
    '{"offerId":"1","buyQuantity":1,"env":0,"currencyType":"CNY","productId":"noir_pro_unlock","goodsPrice":499,"outTradeNo":"T9"}';
  const provider = createVirtualPaymentProvider({
    wx,
    call: async (action, data) => {
      wx.calls.push([action, data]);
      if (action === 'createOrder')
        return { signData, paySig: 'p', signature: 's', outTradeNo: 'T9' };
      return { unlocked: true };
    },
  });
  assert.deepEqual(await provider.purchase(PRO_PRODUCT), { status: 'paid', outTradeNo: 'T9' });
  const [order, pay] = wx.calls;
  assert.equal(order[0], 'createOrder');
  assert.equal(order[1].productId, 'noir_pro_unlock');
  assert.match(order[1].code, /^code/);
  assert.equal(pay[1].signData, signData);
  assert.equal(pay[1].paySig, 'p');
  assert.equal(pay[1].signature, 's');
  assert.equal(pay[1].mode, 'short_series_goods');
  assert.deepEqual(await provider.entitlement({ outTradeNo: 'T9' }), { unlocked: true });
  assert.deepEqual(wx.calls.at(-1), ['entitlement', { code: 'code2', outTradeNo: 'T9' }]);
});

test('virtual payment maps cancel, refusal, an unsigned order and an old WeChat', async () => {
  const signed = async () => ({ signData: '{}', paySig: 'p', signature: 's' });
  const cancel = createVirtualPaymentProvider({ wx: fakeWx({ payment: 'cancel' }), call: signed });
  assert.deepEqual(await cancel.purchase(PRO_PRODUCT), { status: 'cancelled' });
  const refused = createVirtualPaymentProvider({ wx: fakeWx({ payment: 'fail' }), call: signed });
  await assert.rejects(refused.purchase(PRO_PRODUCT), { userMessage: '支付未完成，请稍后重试。' });
  const unsigned = createVirtualPaymentProvider({ wx: fakeWx(), call: async () => ({}) });
  await assert.rejects(unsigned.purchase(PRO_PRODUCT), { userMessage: '下单失败，请稍后重试。' });
  const old = createVirtualPaymentProvider({ wx: fakeWx({ missing: true }), call: signed });
  await assert.rejects(old.purchase(PRO_PRODUCT), {
    userMessage: '当前微信版本不支持购买，请升级微信后重试。',
  });
});

test('the configured server is a cloud function, an HTTPS endpoint, or nothing', async () => {
  assert.equal(createConfiguredProvider(fakeWx(), {}), null);
  assert.equal(createConfiguredProvider(fakeWx(), { endpoint: 'http://insecure.example' }), null);
  const cloudCalls = [];
  const wx = fakeWx();
  wx.cloud = {
    init: (options) => cloudCalls.push(['init', options]),
    callFunction: async (options) => (
      cloudCalls.push(['call', options]),
      { result: { unlocked: true } }
    ),
  };
  const cloud = createConfiguredProvider(wx, { cloudEnv: 'env-1', cloudFunction: 'noirPro' });
  assert.deepEqual(await cloud.entitlement(), { unlocked: true });
  await cloud.entitlement();
  assert.equal(cloudCalls.filter(([kind]) => kind === 'init').length, 1);
  assert.deepEqual(cloudCalls[1][1].name, 'noirPro');
  assert.equal(cloudCalls[1][1].data.action, 'entitlement');
  const requests = [];
  const https = fakeWx();
  https.request = (options) => {
    requests.push(options);
    options.success({ statusCode: requests.length === 1 ? 200 : 500, data: { unlocked: true } });
  };
  const server = createConfiguredProvider(https, { endpoint: 'https://pay.example/noir/' });
  assert.deepEqual(await server.entitlement(), { unlocked: true });
  assert.equal(requests[0].url, 'https://pay.example/noir/entitlement');
  assert.equal(requests[0].method, 'POST');
  await assert.rejects(server.entitlement(), /HTTP 500/);
});

test('virtual payment skips paying for an owned unlock and needs WeChat 8.0.68 on iOS', async () => {
  const owned = fakeWx();
  const provider = createVirtualPaymentProvider({
    wx: owned,
    call: async () => ({ unlocked: true }),
  });
  assert.deepEqual(await provider.purchase(PRO_PRODUCT), { status: 'paid', outTradeNo: '' });
  assert.equal(owned.calls.length, 0, 'no payment sheet');
  const device = (platform, version) =>
    Object.assign(fakeWx(), {
      getDeviceInfo: () => ({ platform }),
      getAppBaseInfo: () => ({ version }),
    });
  assert.equal(wechatTooOldForIos(device('ios', '8.0.67')), true);
  assert.equal(wechatTooOldForIos(device('ios', '8.0.68')), false);
  assert.equal(wechatTooOldForIos(device('ios', '8.1.0')), false);
  assert.equal(wechatTooOldForIos(device('ios', '7.9.99')), true);
  assert.equal(wechatTooOldForIos(device('android', '8.0.1')), false);
  assert.equal(wechatTooOldForIos(device('devtools', '')), false);
  const old = createVirtualPaymentProvider({
    wx: device('ios', '8.0.50'),
    call: async () => assert.fail('no order for an old WeChat'),
  });
  await assert.rejects(old.purchase(PRO_PRODUCT), {
    userMessage: '当前微信版本不支持购买，请升级微信后重试。',
  });
});
