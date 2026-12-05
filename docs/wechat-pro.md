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

已锁定的按钮右上角显示金色 `PRO` 角标，不改变按钮原有排布。付费说明列出全部六项，当前点开的一项高亮；按钮为“升级解锁 ¥4.99”和“以后再说”（输光时为“不补码，开始新的一局”）。没有单独的“恢复购买”：对玩家只有已购买和未购买两种状态。系统返回先关闭付费说明。

## 支付方式

微信要求小程序内的“解锁功能、付费功能”等虚拟商品通过**小程序虚拟支付**购买（`wx.requestVirtualPayment`，基础库 2.19.2 起），iOS 也走该通道（经 Apple，微信需 8.0.68 及以上，旧版本提示升级），不能用普通 `wx.requestPayment`。商品按“道具直购”（`short_series_goods`）配置：

- 道具 ID：`noir_pro_unlock`
- 价格：499 分（¥4.99）

二者与 `PRO_PRODUCT`（小程序）和 `cloudfunctions/noirPro/handler.js` 的 `PRODUCT` 一致，修改时三处一起改（`tests/unit/wechat-pro-cloud.test.js` 会核对）。

个人主体也可开通（截至 2026-11）：服务类目需包含「工具」，已完成认证与备案，全终端月收款上限 10 万元；费率安卓 1%、iOS 12%。以微信后台为准，见[个人主体虚拟支付](https://developers.weixin.qq.com/miniprogram/dev/platform-capabilities/business-capabilities/virtual-payment/person.html)。

## 服务端：微信云开发

服务端是云函数 `cloudfunctions/noirPro/`（`index.js` 接入云开发，逻辑在 `handler.js`）。它负责：

- **下单签名** `createOrder`：用登录码换 session_key（code2Session），生成单号和 `signData`，计算 `paySig` = HMAC-SHA256(AppKey, `requestVirtualPayment&` + signData) 与 `signature` = HMAC-SHA256(session_key, signData)，单号记在该玩家的记录上。已购用户直接返回 `{ unlocked: true }`，不会重复扣款。
- **发货推送**：接收 `xpay_goods_deliver_notify` 和 `xpay_refund_notify`，返回 `{ ErrCode: 0, ErrMsg: 'success' }`；查单失败时返回非 0，让微信重试。
- **查单确认**：任何解锁都先调用 `/xpay/query_order`（`pay_sig` = HMAC-SHA256(AppKey, `/xpay/query_order&` + 请求体)），状态为 2/3/4（已支付、发货中、已发货）且金额为 499 分才记为已购；状态 5/8（已退款）撤销对应订单的解锁。伪造的推送或客户端伪造的调用都不会解锁。
- **查询是否已购** `entitlement`：先看该玩家的记录；未解锁时逐一核对最近 5 个单号，推送丢失也能补上。下单超过一天仍未支付（或微信查无此单）的单号会从记录里删掉，免得每次启动都去查放弃的订单；网络或 access_token 出错时不删。

微信只能按单号查单笔订单，不能列出某个用户买过的道具，所以换手机或重装后要认出已购用户，需要服务端记住“谁买过”。云函数在第一次下单时自动创建集合 `noir_pro_owners`，每位玩家一条记录：`{ unlocked, outTradeNo, orders, updatedAt }`，只含 openid、单号和解锁状态。每笔订单的金额与状态以小程序后台「虚拟支付 → 交易订单」为准。

### 小程序端的查询时机

本机不保存解锁记录，每次启动都按“未购买”开始：

- **启动时查一次**：查询返回前不显示 PRO 角标（功能仍按未购买处理，点到会弹付费说明），避免已购用户看到角标一闪；查到已购就静默解锁（不弹提示），正开着付费说明的话直接关掉；没查到或查询失败才显示角标。回到前台不再查询，小程序被关闭后重新进入才算新的启动。
- **点“升级解锁”时先查一次**：查到已购就直接解锁并提示“已解锁完整版”，不再支付；没查到才发起微信支付。
- **支付成功后**：最多查询 10 次（每次间隔 2 秒）等发货确认，确认后提示“已解锁完整版”；仍未确认时提示“支付已完成，订单确认中，请稍后重新进入小程序。”，下次启动的查询会解锁。

查询失败（断网、云函数报错、微信接口超时）时：

- 启动时的查询失败不改状态也不提示，玩家按未购买对待；点到 PRO 功能时，“升级解锁”会再查一次。
- 点“升级解锁”时查询失败，不会发起支付（避免已购用户重复付款），提示“暂时无法连接，请稍后重试。”。
- 支付后的确认查询失败会计入上面的 10 次重试。

### 退款

玩家不能在小程序里自己退款，只能就订单向微信投诉（会推送 `xpay_complaint_notify`，本项目暂不处理），退款由开发者在小程序后台「虚拟支付 → 交易订单」或 `/xpay/refund_order` 发起。退款完成后微信推送 `xpay_refund_notify`，云函数查单确认后撤销该玩家的解锁；玩家下次启动小程序时即恢复为未购买。

AppKey 和 AppSecret 只放在云函数的环境变量里，**不进仓库、不进小程序包**。

### 上线步骤

1. 在小程序后台开通虚拟支付，记下 OfferID 与现网 AppKey；在「道具管理」创建并发布道具 `noir_pro_unlock`，价格 4.99 元（发布后需等几分钟到半小时同步）。需要 iOS 支付时配置小程序简称并开通苹果 IAP。
2. 开通微信云开发，记下环境 ID。不需要手动建集合：云函数会自动创建 `noir_pro_owners`，并忽略小程序端写入的记录（带 `_openid`），因此即使权限保持默认，玩家也无法自己写入解锁。建议仍在控制台把它的权限改为“仅管理端可读写”。
3. 部署云函数（云端安装依赖）：

   ```sh
   /Applications/wechatwebdevtools.app/Contents/MacOS/cli cloud functions deploy \
     --env <环境 ID> -r --paths "$PWD/cloudfunctions/noirPro" --appid <小程序 AppID>
   ```

4. 在云开发控制台为 `noirPro` 配置环境变量：

   | 变量            | 内容                                               |
   | --------------- | -------------------------------------------------- |
   | `NOIR_OFFER_ID` | 虚拟支付 OfferID                                   |
   | `NOIR_APP_KEY`  | 现网 AppKey（沙箱调试时填沙箱 AppKey）             |
   | `NOIR_PAY_ENV`  | `0` 现网（默认）；`1` 沙箱，仅开发者工具           |
   | `WX_APP_SECRET` | 小程序 AppSecret（换 session_key 和 access_token） |
   | `WX_APP_ID`     | 可选；默认取调用方的 AppID                         |

   缺少前三项中任一项时，云函数只返回 `NOT_CONFIGURED`，小程序保持锁定。

   同时在「版本与配置」里把 `noirPro` 的超时时间从默认 3 秒调到 10 秒：一次查询要先换 access_token 再逐个查单，微信接口慢时 3 秒可能不够。

5. 开发者工具「云开发 → 设置 → 其他设置 → 消息推送」选择推送到云函数，为 `xpay_goods_deliver_notify` 和 `xpay_refund_notify` 两个事件选择本环境的 `noirPro`。
6. 在 `miniprogram/pro-config.js` 填入 `cloudEnv: '<环境 ID>'`，重新构建上传。付费说明的“升级解锁”随即可用；未填写时显示“支付暂未开通，敬请期待。”，所有工具保持锁定。
7. 用现网小额真单验证：支付 → 推送 → 解锁 → 后台账单一致。沙箱只能在开发者工具里调试，真机预览会被拒；iOS 没有沙箱，需现网测试。

### 自有 HTTPS 服务器（备选）

`pro-config.js` 也可填 `endpoint`（需在后台配置 request 合法域名），小程序会 `POST {endpoint}/createOrder` 和 `/entitlement`，请求体含 `code`（每次新的 `wx.login` 登录码）。服务器需按上面同样的签名、查单和推送规则实现。

## 测试

- 单元：`tests/unit/wechat-pro.test.js`（解锁状态、下单签名透传、取消/失败/待发货、已购免付、iOS 微信版本、云函数与 HTTPS 通道）、`tests/unit/wechat-pro-cloud.test.js`（云函数签名、查单确认、伪造推送、退款、推送丢失补发）、`tests/unit/wechat-page.test.js` 中的 `NOIR PRO` 用例（六个入口、教程免费、拒绝补码开新局、购买后关闭、记录页与计算器守卫）、`tests/unit/wechat-controller.test.js` 中的补码用例。
- 开发者工具：`node tests/wechat/pro-paywall.mjs ws://127.0.0.1:9432 .artifacts/wechat-pro` 从未解锁状态检查付费说明并截图，结束时恢复为已解锁。其他 `tests/wechat/*.mjs` 套件开始时调用 `tests/wechat/pro.mjs` 的 `setProUnlocked(mini)`，以已解锁状态运行原有功能检查（新手引导套件除外）。
- 真实支付只能在开通虚拟支付后用真机验证；iOS 没有沙箱，需用现网小额订单测试后退款。

## 上线前

- 本地练习仍无需登录：只有配置了服务端后，启动时的已购查询和购买才会调用 `wx.login` 与云函数，云端只保存 openid、订单号和解锁状态，牌局与记录仍不上传。
- 开通支付后需要同步更新微信后台的《用户隐私保护指引》和小程序内的隐私说明，写明为确认购买会处理微信 openid 和订单号。
