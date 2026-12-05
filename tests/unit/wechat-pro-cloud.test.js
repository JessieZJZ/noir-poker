import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { PRO_PRODUCT } from '../../src/platform/wechat-pro.js';

const require = createRequire(import.meta.url);
const { PRODUCT, createNoirPro } = require('../../cloudfunctions/noirPro/handler.js');
const hex = (key, text) => createHmac('sha256', key).update(text).digest('hex');
const config = { offerId: '1450000001', appKey: 'app-key', appSecret: 'secret', env: 0 };

// An in-memory cloud database with the calls the handler uses.
function fakeDb() {
  const tables = new Map();
  const table = (name) => (tables.has(name) || tables.set(name, new Map()), tables.get(name));
  const db = {
    tables,
    command: { lt: (value) => ({ lt: value }) },
    collection(name) {
      const rows = table(name);
      return {
        doc: (id) => ({
          async get() {
            if (!rows.has(id)) throw Error('not found');
            return { data: { _id: id, ...rows.get(id) } };
          },
          async set({ data }) {
            rows.set(id, { ...data });
          },
          async update({ data }) {
            if (!rows.has(id)) throw Error('not found');
            rows.set(id, { ...rows.get(id), ...data });
          },
        }),
        where(filter) {
          const matches = [...rows]
            .filter(([, row]) =>
              Object.entries(filter).every(([key, want]) =>
                want && typeof want === 'object' ? row[key] < want.lt : row[key] === want,
              ),
            )
            .map(([_id, row]) => ({ _id, ...row }));
          const chain = {
            orderBy: (key, direction) => (
              matches.sort((a, b) => (direction === 'desc' ? b[key] - a[key] : a[key] - b[key])),
              chain
            ),
            limit: (count) => (matches.splice(count), chain),
            get: async () => ({ data: matches }),
          };
          return chain;
        },
      };
    },
  };
  return db;
}

// WeChat's APIs: login sessions, a stable token and the order ledger.
function fakeWechat() {
  const ledger = new Map();
  const calls = [];
  async function http(url, { method = 'GET', body } = {}) {
    const parsed = new URL(url);
    calls.push({ path: parsed.pathname, query: Object.fromEntries(parsed.searchParams), body });
    if (parsed.pathname === '/sns/jscode2session') {
      const code = parsed.searchParams.get('js_code');
      if (!code.startsWith('code-')) return { errcode: 40029 };
      return { openid: code.slice(5), session_key: `session-${code.slice(5)}` };
    }
    if (parsed.pathname === '/cgi-bin/stable_token') {
      assert.equal(method, 'POST');
      return { access_token: 'token-1', expires_in: 7200 };
    }
    if (parsed.pathname === '/xpay/query_order') {
      assert.equal(parsed.searchParams.get('pay_sig'), hex('app-key', `/xpay/query_order&${body}`));
      const { openid, order_id } = JSON.parse(body);
      const order = ledger.get(order_id);
      if (!order || order.openid !== openid) return { errcode: 268490003, errmsg: 'no order' };
      return { errcode: 0, order: { order_id, wx_order_id: `wx-${order_id}`, ...order } };
    }
    throw Error(`unexpected ${url}`);
  }
  return { http, ledger, calls };
}

function setup({ openid = 'user-a', configured = config } = {}) {
  const db = fakeDb();
  const wechat = fakeWechat();
  let caller = openid;
  let clock = 1_800_000_000_000;
  const handle = createNoirPro({
    db,
    context: () => ({ OPENID: caller, APPID: 'wx-app' }),
    http: wechat.http,
    config: configured,
    now: () => clock++,
    random: () => 'abc123',
  });
  return { db, wechat, handle, as: (id) => (caller = id), push: (event) => handle(event) };
}
test('the cloud product matches the mini program product', () => {
  assert.deepEqual({ ...PRODUCT }, { id: PRO_PRODUCT.id, price: PRO_PRODUCT.price });
});

test('createOrder signs the exact signData with the AppKey and the session key', async () => {
  const { handle, db, wechat } = setup();
  const order = await handle({
    action: 'createOrder',
    code: 'code-user-a',
    productId: 'noir_pro_unlock',
  });
  const data = JSON.parse(order.signData);
  assert.deepEqual(data, {
    offerId: '1450000001',
    buyQuantity: 1,
    env: 0,
    currencyType: 'CNY',
    productId: 'noir_pro_unlock',
    goodsPrice: 499,
    outTradeNo: order.outTradeNo,
    attach: 'noir-pro',
  });
  assert.match(order.outTradeNo, /^[A-Za-z0-9]{8,32}$/);
  assert.equal(order.paySig, hex('app-key', `requestVirtualPayment&${order.signData}`));
  assert.equal(order.signature, hex('session-user-a', order.signData));
  assert.equal(order.mode, 'short_series_goods');
  assert.equal(db.tables.get('noir_pro_orders').get(order.outTradeNo).openid, 'user-a');
  // The AppSecret goes only to WeChat's own login endpoint.
  assert.equal(wechat.calls[0].query.secret, 'secret');
  assert.equal(wechat.calls[0].query.appid, 'wx-app');
});

test('createOrder refuses another product, a login from someone else and a missing setup', async () => {
  const { handle } = setup();
  assert.deepEqual(await handle({ action: 'createOrder', code: 'code-user-a', productId: 'x' }), {
    error: 'UNKNOWN_PRODUCT',
  });
  assert.deepEqual(
    await handle({ action: 'createOrder', code: 'code-user-b', productId: 'noir_pro_unlock' }),
    { error: 'SESSION_MISMATCH' },
  );
  await assert.rejects(
    handle({ action: 'createOrder', code: 'bad', productId: 'noir_pro_unlock' }),
    /code2Session 40029/,
  );
  const unconfigured = setup({ configured: { ...config, appKey: '' } });
  assert.deepEqual(await unconfigured.handle({ action: 'entitlement' }), {
    error: 'NOT_CONFIGURED',
  });
  assert.deepEqual(await unconfigured.push({ Event: 'xpay_goods_deliver_notify' }), {
    ErrCode: 1,
    ErrMsg: 'not configured',
  });
  assert.deepEqual(await handle({ action: 'nothing' }), { error: 'UNKNOWN_ACTION' });
});

test('a delivery push unlocks only after WeChat confirms the paid order', async () => {
  const { handle, push, db, wechat } = setup();
  const order = await handle({
    action: 'createOrder',
    code: 'code-user-a',
    productId: 'noir_pro_unlock',
  });
  const event = {
    MsgType: 'event',
    Event: 'xpay_goods_deliver_notify',
    OpenId: 'user-a',
    OutTradeNo: order.outTradeNo,
  };
  // Forged: a push (or a client call shaped like one) before any payment.
  wechat.ledger.set(order.outTradeNo, { openid: 'user-a', status: 1, order_fee: 499 });
  assert.deepEqual(await push(event), { ErrCode: 0, ErrMsg: 'success' });
  assert.deepEqual(await handle({ action: 'entitlement', outTradeNo: order.outTradeNo }), {
    unlocked: false,
  });
  // Paid at the wrong price never unlocks either.
  wechat.ledger.set(order.outTradeNo, { openid: 'user-a', status: 2, order_fee: 1 });
  await push(event);
  assert.equal(db.tables.get('noir_pro_owners')?.get('user-a')?.unlocked, undefined);
  // Paid: the push unlocks, idempotently.
  wechat.ledger.set(order.outTradeNo, { openid: 'user-a', status: 2, order_fee: 499 });
  assert.deepEqual(await push(event), { ErrCode: 0, ErrMsg: 'success' });
  assert.deepEqual(await push(event), { ErrCode: 0, ErrMsg: 'success' });
  assert.equal(db.tables.get('noir_pro_owners').get('user-a').unlocked, true);
  assert.equal(db.tables.get('noir_pro_owners').get('user-a').wxOrderId, `wx-${order.outTradeNo}`);
  assert.deepEqual(await handle({ action: 'entitlement' }), { unlocked: true });
  // A second purchase attempt has nothing to pay.
  assert.deepEqual(
    await handle({ action: 'createOrder', code: 'code-user-a', productId: 'noir_pro_unlock' }),
    { unlocked: true },
  );
  // One stable token serves every query.
  assert.equal(wechat.calls.filter((call) => call.path === '/cgi-bin/stable_token').length, 1);
});

test("a push naming someone else's order, or an unknown order, unlocks nobody", async () => {
  const { handle, push, db, wechat, as } = setup();
  const order = await handle({
    action: 'createOrder',
    code: 'code-user-a',
    productId: 'noir_pro_unlock',
  });
  wechat.ledger.set(order.outTradeNo, { openid: 'user-a', status: 2, order_fee: 499 });
  await push({
    Event: 'xpay_goods_deliver_notify',
    OpenId: 'user-b',
    OutTradeNo: order.outTradeNo,
  });
  await push({ Event: 'xpay_goods_deliver_notify', OpenId: 'user-b', OutTradeNo: 'NPnothing' });
  assert.equal(db.tables.get('noir_pro_owners')?.size ?? 0, 0);
  // Nor can another user claim it by naming the order number.
  as('user-b');
  assert.deepEqual(await handle({ action: 'entitlement', outTradeNo: order.outTradeNo }), {
    unlocked: false,
  });
  // Unrelated events and pushes without an order are acknowledged.
  assert.deepEqual(await push({ Event: 'xpay_complaint_notify' }), {
    ErrCode: 0,
    ErrMsg: 'success',
  });
  assert.deepEqual(await push({ Event: 'xpay_goods_deliver_notify' }), {
    ErrCode: 0,
    ErrMsg: 'success',
  });
});

test('a lost push is recovered when the player checks or restores', async () => {
  const { handle, wechat } = setup();
  const order = await handle({
    action: 'createOrder',
    code: 'code-user-a',
    productId: 'noir_pro_unlock',
  });
  wechat.ledger.set(order.outTradeNo, { openid: 'user-a', status: 4, order_fee: 499 });
  // Restore names no order: the newest open orders are checked.
  assert.deepEqual(await handle({ action: 'entitlement' }), { unlocked: true });
});

test('a refund of the owning order locks again; a failed query asks WeChat to retry', async () => {
  const { handle, push, db, wechat } = setup();
  const order = await handle({
    action: 'createOrder',
    code: 'code-user-a',
    productId: 'noir_pro_unlock',
  });
  wechat.ledger.set(order.outTradeNo, { openid: 'user-a', status: 2, order_fee: 499 });
  await push({
    Event: 'xpay_goods_deliver_notify',
    OpenId: 'user-a',
    OutTradeNo: order.outTradeNo,
  });
  wechat.ledger.set(order.outTradeNo, { openid: 'user-a', status: 8, order_fee: 499 });
  assert.deepEqual(
    await push({ Event: 'xpay_refund_notify', OpenId: 'user-a', OutTradeNo: order.outTradeNo }),
    { ErrCode: 0, ErrMsg: 'success' },
  );
  assert.equal(db.tables.get('noir_pro_owners').get('user-a').unlocked, false);
  assert.deepEqual(await handle({ action: 'entitlement', outTradeNo: order.outTradeNo }), {
    unlocked: false,
  });
  wechat.ledger.delete(order.outTradeNo);
  const errors = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(
      await push({
        Event: 'xpay_goods_deliver_notify',
        OpenId: 'user-a',
        OutTradeNo: order.outTradeNo,
      }),
      { ErrCode: 1, ErrMsg: 'retry' },
    );
  } finally {
    console.error = errors;
  }
});

test('calls without a WeChat user are refused', async () => {
  const { handle, as } = setup();
  as('');
  assert.deepEqual(await handle({ action: 'entitlement' }), { error: 'NO_USER' });
});
