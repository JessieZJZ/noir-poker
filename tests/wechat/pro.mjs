// NOIR PRO in DevTools: these suites exercise the paid tools (retry, review,
// records, the calculator, run-out and refills), so they start unlocked. The
// paywall itself is covered by tests/wechat/pro-paywall.mjs.
export async function setProUnlocked(mini, unlocked = true) {
  return mini.evaluate((unlocked) => getApp().noirPro.setForTesting(unlocked), unlocked);
}
