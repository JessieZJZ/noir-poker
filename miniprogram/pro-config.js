// Where NOIR PRO orders are signed and ownership is checked. Leave both empty
// until virtual payment is enabled: the paywall then explains that purchase is
// not yet available. Never put the virtual-payment AppKey here; it stays on
// the server. See docs/wechat-pro.md for the server contract.
module.exports = {
  // WeChat Cloud Development environment id, e.g. 'noir-1a2b3c'.
  cloudEnv: '',
  cloudFunction: 'noirPro',
  // Or an HTTPS server listed in the console's request domains.
  endpoint: '',
};
