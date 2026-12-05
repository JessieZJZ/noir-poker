import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRO_FEATURE_ORDER,
  PRO_PRODUCT,
  PRO_DELIVERY_CHECKS,
  PRO_DELIVERY_INTERVAL_MS,
  PRO_MESSAGES,
  createWechatPro,
  createVirtualPaymentProvider,
  createConfiguredProvider,
  wechatTooOldForIos,
} from '../../src/platform/wechat-pro.js';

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
  const pro = store();
  assert.equal(pro.unlocked(), false);
  assert.equal(pro.available(), false);
  assert.equal(pro.locked('review'), true);
  assert.equal(pro.locked('tutorial'), false);
  assert.equal(pro.locked('toString'), false);
  assert.deepEqual(await pro.unlock(), {
    status: 'unavailable',
    message: PRO_MESSAGES.unavailable,
  });
  assert.equal(await pro.refresh(), false);
});

test('NOIR PRO keeps nothing on the device: each launch starts locked and asks the server once', async () => {
  let owned = true,
    calls = 0;
  const provider = {
    entitlement: async () => {
      calls++;
      return { unlocked: owned };
    },
  };
  const first = store({ provider });
  const changes = [];
  first.subscribe((locks) => changes.push(locks.review));
  assert.equal(first.locks().review, true);
  const launching = Promise.all([first.refresh(), first.refresh()]);
  // The PRO tags stay hidden while the launch check is out, so an owner never
  // sees them flash; the tools themselves stay locked until it answers.
  assert.equal(first.locks().review, false);
  assert.equal(first.locked('review'), true);
  const [launch, tap] = await launching;
  assert.deepEqual([launch, tap], [true, true]);
  assert.equal(calls, 1, 'concurrent checks share one call');
  assert.deepEqual(changes, [false], 'an owner unlocks silently at launch');
  assert.equal(await first.refresh(), true);
  assert.equal(calls, 1, 'an unlocked launch does not ask again');
  // Refunded: the next launch finds no purchase and stays locked.
  owned = false;
  const next = store({ provider });
  assert.equal(next.unlocked(), false);
  const shown = [];
  next.subscribe((locks) => shown.push(locks.review));
  assert.equal(await next.refresh(), false);
  assert.equal(calls, 2);
  assert.deepEqual(shown, [true], 'the tags appear once the check finds no purchase');
});

test('NOIR PRO: a failed check changes nothing and the 升级解锁 tap asks again', async () => {
  let online = false,
    purchases = 0;
  const pro = store({
    provider: {
      entitlement: async () => {
        if (!online) throw Error('offline');
        return { unlocked: true };
      },
      purchase: async () => (purchases++, { status: 'paid', outTradeNo: 'T' }),
    },
  });
  const changes = [];
  pro.subscribe((locks) => changes.push(locks.review));
  assert.equal(await pro.refresh(), false);
  assert.deepEqual(changes, [true], 'without an answer the tags appear and the tools stay locked');
  // Without an answer the tap does not pay: the player may already own it.
  assert.deepEqual(await pro.unlock(), { status: 'failed', message: PRO_MESSAGES.offline });
  assert.equal(purchases, 0);
  online = true;
  // Bought before (on this or another phone): the tap unlocks without paying.
  assert.deepEqual(await pro.unlock(), { status: 'unlocked', message: PRO_MESSAGES.unlocked });
  assert.equal(purchases, 0);
  assert.deepEqual(changes, [true, false]);
  assert.deepEqual(await pro.unlock(), { status: 'unlocked' });
});

test('NOIR PRO unlock pays when no purchase is on record and waits for delivery, once, even when tapped twice', async () => {
  let checks = 0,
    purchases = 0;
  const pro = store({
    provider: {
      async entitlement(order) {
        checks++;
        // The first check finds no purchase; the delivery lands on the
        // third check after paying.
        return { unlocked: order?.outTradeNo === 'T1' && checks >= 4 };
      },
      async purchase(product) {
        purchases++;
        assert.equal(product.id, PRO_PRODUCT.id);
        return { status: 'paid', outTradeNo: 'T1' };
      },
    },
  });
  const first = pro.unlock();
  assert.equal(pro.busy(), true);
  const second = pro.unlock();
  assert.equal(first, second);
  assert.deepEqual(await first, { status: 'unlocked', message: '已解锁完整版' });
  assert.equal(purchases, 1);
  assert.equal(checks, 4);
  assert.equal(pro.busy(), false);
  assert.equal(pro.unlocked(), true);
  assert.deepEqual(await pro.unlock(), { status: 'unlocked' });
});

test('NOIR PRO reports a paid order still unconfirmed after every retry, a cancel, and a failure', async () => {
  let checks = 0;
  const waits = [];
  const outcomes = [
    { status: 'paid', outTradeNo: 'late' },
    { status: 'cancelled' },
    Object.assign(Error('x'), { userMessage: '下单失败，请稍后重试。' }),
  ];
  const pro = store({
    wait: async (ms) => waits.push(ms),
    provider: {
      entitlement: async (order) => {
        checks++;
        // The confirmation itself errors part of the time.
        if (order && checks % 2) throw Error('timeout');
        return { unlocked: false };
      },
      purchase: async () => {
        const next = outcomes.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    },
  });
  assert.deepEqual(await pro.unlock(), {
    status: 'pending',
    message: '支付已完成，订单确认中，请稍后重新进入小程序。',
  });
  assert.equal(checks, 1 + PRO_DELIVERY_CHECKS);
  assert.deepEqual(waits, Array(PRO_DELIVERY_CHECKS - 1).fill(PRO_DELIVERY_INTERVAL_MS));
  assert.deepEqual(await pro.unlock(), { status: 'cancelled' });
  assert.deepEqual(await pro.unlock(), { status: 'failed', message: '下单失败，请稍后重试。' });
  assert.equal(pro.unlocked(), false);
});

test('NOIR PRO setForTesting lets DevTools automation start unlocked', () => {
  const pro = store();
  const changes = [];
  pro.subscribe((locks) => changes.push(locks.retry));
  assert.equal(pro.setForTesting(true), true);
  assert.equal(pro.setForTesting(true), true);
  assert.equal(pro.setForTesting(false), false);
  assert.deepEqual(changes, [false, true]);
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
