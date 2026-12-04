// Sharing from the WeChat capsule menu. A chat card opens a fresh practice
// table, because game records and saved hands stay on the sharer's device.
// Moments open the shared page itself in single-page mode, so only the table
// and the calculator, which work on their own, are offered there.
const HOME_PATH = '/pages/table/table';
const WIN_RATE_PATH = '/calculator/win-rate';
const HOME_TITLE = 'NOIR POKER｜离线德州扑克练习，随时开一局';
const WIN_RATE_TITLE = '德州扑克胜率计算器｜NOIR POKER';

const chatShare = (title, path) => ({
  onShareAppMessage: () => ({ title, path }),
});
const fullShare = (title, path) => ({
  ...chatShare(title, path),
  onShareTimeline: () => ({ title }),
});

module.exports = {
  HOME_PATH,
  WIN_RATE_PATH,
  HOME_TITLE,
  WIN_RATE_TITLE,
  practiceShare: fullShare(HOME_TITLE, HOME_PATH),
  winRateShare: fullShare(WIN_RATE_TITLE, WIN_RATE_PATH),
  homeShare: chatShare(HOME_TITLE, HOME_PATH),
};
