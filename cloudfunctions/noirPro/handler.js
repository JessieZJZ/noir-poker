// NOIR PRO server side: one cloud function for the mini program's calls and
// the virtual-payment pushes. Ownership is granted only after WeChat's own
// order record (/xpay/query_order) says the order is paid, so a forged push
// or a client calling this function with a made-up event unlocks nothing.
//
// Client calls ({ action }):
//   createOrder { code, productId } -> { signData, paySig, signature, mode, outTradeNo }
//                                    | { unlocked: true } when already owned
//   entitlement { outTradeNo? }     -> { unlocked }
// Pushes ({ Event }): xpay_goods_deliver_notify and xpay_refund_notify, set up
// under Cloud Development → Settings → Message push.
//
// Docs: wx.requestVirtualPayment, the virtual-payment guide for individuals
// (signatures), /xpay/query_order and the cloud callback guide.
const crypto = require('crypto');
const https = require('https');

const PRODUCT = Object.freeze({ id: 'noir_pro_unlock', price: 499 });
// query_order status: 2 paid, 3 delivering, 4 delivered; 5 and 8 refunded.
const OWNED_STATUS = new Set([2, 3, 4]);
const REFUNDED_STATUS = new Set([5, 8]);
const ORDERS = 'noir_pro_orders';
const OWNERS = 'noir_pro_owners';
const API = 'https://api.weixin.qq.com';
const OK = Object.freeze({ ErrCode: 0, ErrMsg: 'success' });

const hmac = (key, message) =>
  crypto.createHmac('sha256', key).update(message, 'utf8').digest('hex');

// paySig for wx.requestVirtualPayment uses the fixed uri requestVirtualPayment;
// server APIs use their path, e.g. /xpay/query_order. The body is signed
// exactly as it is sent.
const paySig = (uri, body, appKey) => hmac(appKey, `${uri}&${body}`);
const userSignature = (body, sessionKey) => hmac(sessionKey, body);

function httpsJson(url, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        timeout: 8000,
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => {
          try {
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    request.on('timeout', () => request.destroy(Error('timeout')));
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
}

function createNoirPro({
  db,
  context,
  http,
  config,
  now = Date.now,
  random = () => crypto.randomBytes(6).toString('hex'),
}) {
  const missing = ['offerId', 'appKey', 'appSecret'].filter((key) => !config[key]);
  let token = null;

  const appIdOf = () => config.appId || context().APPID;
  async function accessToken() {
    if (token && token.expires > now() + 60000) return token.value;
    const result = await http(`${API}/cgi-bin/stable_token`, {
      method: 'POST',
      body: JSON.stringify({
        grant_type: 'client_credential',
        appid: appIdOf(),
        secret: config.appSecret,
      }),
    });
    if (!result?.access_token) throw Error(`stable_token ${result?.errcode}`);
    token = { value: result.access_token, expires: now() + result.expires_in * 1000 };
    return token.value;
  }
  async function session(code) {
    const query = new URLSearchParams({
      appid: appIdOf(),
      secret: config.appSecret,
      js_code: String(code || ''),
      grant_type: 'authorization_code',
    });
    const result = await http(`${API}/sns/jscode2session?${query}`);
    if (!result?.session_key || !result.openid) throw Error(`code2Session ${result?.errcode}`);
    return result;
  }
  async function queryOrder(openid, outTradeNo) {
    const body = JSON.stringify({ openid, env: config.env, order_id: outTradeNo });
    const signature = paySig('/xpay/query_order', body, config.appKey);
    const result = await http(
      `${API}/xpay/query_order?access_token=${encodeURIComponent(await accessToken())}&pay_sig=${signature}`,
      { method: 'POST', body },
    );
    if (result?.errcode) throw Error(`query_order ${result.errcode} ${result.errmsg || ''}`);
    return result?.order || null;
  }

  const owners = () => db.collection(OWNERS);
  const orders = () => db.collection(ORDERS);
  async function read(collection, id) {
    try {
      return (await collection.doc(id).get()).data || null;
    } catch {
      return null;
    }
  }
  const owned = async (openid) => (await read(owners(), openid))?.unlocked === true;

  // Reconcile one of this user's orders with WeChat's record of it.
  async function reconcile(openid, outTradeNo) {
    const order = await read(orders(), outTradeNo);
    if (!order || order.openid !== openid) return null;
    const remote = await queryOrder(openid, outTradeNo);
    const status = Number(remote?.status);
    const fields = { status, wxOrderId: remote?.wx_order_id || '', updatedAt: now() };
    await orders().doc(outTradeNo).update({ data: fields });
    if (OWNED_STATUS.has(status) && Number(remote.order_fee) === PRODUCT.price) {
      await owners()
        .doc(openid)
        .set({ data: { unlocked: true, outTradeNo, ...fields } });
      return true;
    }
    if (REFUNDED_STATUS.has(status)) {
      const owner = await read(owners(), openid);
      // Only the refunded order revokes; a later, kept purchase stays.
      if (owner?.outTradeNo === outTradeNo)
        await owners()
          .doc(openid)
          .set({ data: { unlocked: false, outTradeNo, ...fields } });
      return false;
    }
    return null;
  }

  async function createOrder({ code, productId }, openid) {
    if (productId !== PRODUCT.id) return { error: 'UNKNOWN_PRODUCT' };
    if (await owned(openid)) return { unlocked: true };
    const login = await session(code);
    if (login.openid !== openid) return { error: 'SESSION_MISMATCH' };
    // 8–32 characters of letters and digits, never starting with "_".
    const outTradeNo = `NP${now().toString(36)}${random()}`.slice(0, 32);
    const signData = JSON.stringify({
      offerId: String(config.offerId),
      buyQuantity: 1,
      env: config.env,
      currencyType: 'CNY',
      productId: PRODUCT.id,
      goodsPrice: PRODUCT.price,
      outTradeNo,
      attach: 'noir-pro',
    });
    await orders()
      .doc(outTradeNo)
      .set({ data: { openid, status: 0, createdAt: now(), updatedAt: now() } });
    return {
      signData,
      paySig: paySig('requestVirtualPayment', signData, config.appKey),
      signature: userSignature(signData, login.session_key),
      mode: 'short_series_goods',
      outTradeNo,
    };
  }

  // The named order, or (restoring after a lost push) the newest open ones.
  async function entitlement({ outTradeNo }, openid) {
    if (await owned(openid)) return { unlocked: true };
    let pending = outTradeNo ? [outTradeNo] : [];
    if (!pending.length) {
      const open = await orders()
        .where({ openid, status: db.command.lt(2) })
        .orderBy('createdAt', 'desc')
        .limit(3)
        .get();
      pending = open.data.map((row) => row._id);
    }
    for (const id of pending) if (await reconcile(openid, id)) return { unlocked: true };
    return { unlocked: false };
  }

  async function push(event) {
    if (!['xpay_goods_deliver_notify', 'xpay_refund_notify'].includes(event.Event)) return OK;
    if (!event.OpenId || !event.OutTradeNo) return OK;
    try {
      await reconcile(event.OpenId, event.OutTradeNo);
      return OK;
    } catch (error) {
      console.error('NOIR PRO push not reconciled', event.Event, event.OutTradeNo, error);
      // Non-zero asks WeChat to push again later.
      return { ErrCode: 1, ErrMsg: 'retry' };
    }
  }

  return async function handle(event = {}) {
    if (missing.length) {
      console.error('NOIR PRO is missing configuration', missing);
      return event.Event ? { ErrCode: 1, ErrMsg: 'not configured' } : { error: 'NOT_CONFIGURED' };
    }
    if (event.Event) return push(event);
    const { OPENID } = context();
    if (!OPENID) return { error: 'NO_USER' };
    if (event.action === 'createOrder') return createOrder(event, OPENID);
    if (event.action === 'entitlement') return entitlement(event, OPENID);
    return { error: 'UNKNOWN_ACTION' };
  };
}

module.exports = { PRODUCT, createNoirPro, httpsJson, paySig, userSignature };
