// WeChat Cloud Development entry for NOIR PRO. The logic is in handler.js so
// it can be tested without the cloud runtime; see docs/wechat-pro.md.
const cloud = require('wx-server-sdk');
const { createNoirPro, httpsJson } = require('./handler.js');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const handle = createNoirPro({
  db: cloud.database(),
  context: () => cloud.getWXContext(),
  http: httpsJson,
  config: {
    offerId: process.env.NOIR_OFFER_ID,
    appKey: process.env.NOIR_APP_KEY,
    appSecret: process.env.WX_APP_SECRET,
    env: Number(process.env.NOIR_PAY_ENV || 0),
  },
});

exports.main = (event) => handle(event);
