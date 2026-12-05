# 微信小程序 NOIR PRO 功能买断

微信小程序提供一次性 ¥4.99 的「完整版」买断，永久解锁六个练习工具。网页版和 Capacitor App 不加锁，所有功能照常免费；只有小程序的 `App` 创建解锁状态（`src/platform/wechat-pro.js`）。

| 功能       | 标识      | 未解锁时                                                   |
| ---------- | --------- | ---------------------------------------------------------- |
| 重打本手   | `retry`   | 结算后点“重打本手”打开付费说明，本手不变                   |
| 复盘       | `review`  | 点“复盘”打开付费说明（含对局记录中的单手复盘）             |
| 对局记录   | `records` | 资源菜单入口打开付费说明；直接进入记录页会返回牌桌并弹出   |
| 胜率计算器 | `winRate` | 首页与资源菜单入口打开付费说明；分享链接打开时同样返回牌桌 |
| 立刻发完   | `runout`  | 弃牌/全下后的“立刻发完”和弃牌后补发公共牌打开付费说明      |
| 补充筹码   | `refill`  | 输光后“补充筹码”打开付费说明，可选“不补码，开始新的一局”   |

免费规则：

- 新手引导会教“立刻发完”，引导中的这个按钮保持免费。
- 对局记录照常在本地保存；买断后即可查看此前所有记录。
- 未解锁的玩家输光后不能补码：本局按“重新开始”的方式排名结束，然后开新的一局。上次关闭时停在“待补码”的牌局，再次进入时同样直接开新局。
- 朋友圈单页模式打开胜率计算器时无法跳转，弹窗提示“前往小程序”解锁。

已锁定的按钮右上角显示金色 `PRO` 角标，不改变按钮原有排布。付费说明列出全部六项，当前点开的一项高亮；按钮为“解锁完整版 ¥4.99”“恢复购买”和“以后再说”。系统返回先关闭付费说明。

## 支付方式

微信要求小程序内的“解锁功能、付费功能”等虚拟商品通过**小程序虚拟支付**购买（`wx.requestVirtualPayment`，基础库 2.19.2 起），iOS 也走该通道，不能用普通 `wx.requestPayment`。商品按“道具直购”（`short_series_goods`）配置：

- 道具 ID：`noir_pro_unlock`
- 价格：499 分（¥4.99）

二者与 `PRO_PRODUCT` 一致，修改时两边一起改。虚拟支付的开通资格、类目要求和费率以微信后台为准。

## 配置服务端

下单签名需要虚拟支付的 AppKey，AppKey 只能放在服务端，**不能写进仓库或小程序包**。`miniprogram/pro-config.js` 只填服务端位置：

```js
module.exports = {
  cloudEnv: '', // 微信云开发环境 ID，填写后走云函数
  cloudFunction: 'noirPro',
  endpoint: '', // 或 https 服务地址（需在后台配置 request 合法域名）
};
```

两项都为空时，付费说明显示“支付暂未开通，敬请期待。”，所有工具保持锁定。

### 服务端接口

每次调用都带一个新的 `wx.login` 登录码 `code`，服务端用它换取 openid 和 session_key。云函数收到 `{ action, ...data }`；HTTPS 方式为 `POST {endpoint}/{action}`。

| 接口          | 请求                    | 返回                                                 |
| ------------- | ----------------------- | ---------------------------------------------------- |
| `createOrder` | `{ code, productId }`   | `{ signData, paySig, signature, mode?, outTradeNo }` |
| `entitlement` | `{ code, outTradeNo? }` | `{ unlocked: boolean }`                              |

- `signData` 为服务端拼好的 JSON **字符串**（`offerId`、`buyQuantity: 1`、`env`、`currencyType: 'CNY'`、`productId`、`goodsPrice: 499`、`outTradeNo`、`attach`），小程序原样传给微信。
- `paySig` = HMAC-SHA256(AppKey, `'requestVirtualPayment&' + signData`)；`signature` = HMAC-SHA256(session_key, `signData`)。现网与沙箱使用各自的 AppKey。
- 微信在支付成功后推送 `xpay_goods_deliver_notify`；服务端按 openid 记录已购并返回 `{"ErrCode":0,"ErrMsg":"success"}`，需要幂等。`entitlement` 只以服务端记录为准，退款后返回 `false`。

支付成功后，小程序最多查询 6 次（间隔 1.5 秒）等待发货记录；仍未到账时提示“支付已完成，解锁确认中。稍后点“恢复购买”即可生效。”。启动时会静默查询一次；网络失败时保留本机上次确认的状态，离线也能使用已购功能。

## 测试

- 单元：`tests/unit/wechat-pro.test.js`（解锁状态、下单签名透传、取消/失败/待发货、云函数与 HTTPS 通道）、`tests/unit/wechat-page.test.js` 中的 `NOIR PRO` 用例（六个入口、教程免费、拒绝补码开新局、购买后关闭、记录页与计算器守卫）、`tests/unit/wechat-controller.test.js` 中的补码用例。
- 开发者工具：`node tests/wechat/pro-paywall.mjs ws://127.0.0.1:9432 .artifacts/wechat-pro` 从未解锁状态检查付费说明并截图，结束时恢复为已解锁。其他 `tests/wechat/*.mjs` 套件开始时调用 `tests/wechat/pro.mjs` 的 `setProUnlocked(mini)`，以已解锁状态运行原有功能检查（新手引导套件除外）。
- 真实支付只能在开通虚拟支付后用真机验证；iOS 没有沙箱，需用现网小额订单测试后退款。

## 上线前

- 本地练习仍无需登录：只有配置了服务端后，启动时的已购查询和购买才会调用 `wx.login`，且只交换 openid 和订单信息，牌局与记录仍不上传。
- 开通支付后需要同步更新微信后台的《用户隐私保护指引》和小程序内的隐私说明，写明为确认购买会处理微信 openid 和订单号。
