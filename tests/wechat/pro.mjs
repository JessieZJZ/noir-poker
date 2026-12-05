// NOIR PRO in DevTools: these suites exercise the paid tools (retry, review,
// records, the calculator, run-out and refills), so they start unlocked. The
// paywall itself is covered by tests/wechat/pro-paywall.mjs.
export const WECHAT_PRO_KEY = 'noir-wechat-pro-v1';
export async function setProUnlocked(mini, unlocked = true) {
  return mini.evaluate(
    (key, unlocked) => {
      wx.setStorageSync(key, JSON.stringify({ unlocked, verifiedAt: Date.now() }));
      return getApp().noirPro.reload();
    },
    WECHAT_PRO_KEY,
    unlocked,
  );
}
