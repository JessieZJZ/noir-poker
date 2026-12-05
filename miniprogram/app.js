require('./shared/platform/wechat-compat.js');
const music = require('./shared/platform/wechat-background-music.js');
const settings = require('./shared/platform/wechat-controller.js');
const pro = require('./shared/platform/wechat-pro.js');
const proConfig = require('./pro-config.js');
App({
  onLaunch() {
    let enabled = true;
    try {
      enabled =
        JSON.parse(wx.getStorageSync(settings.WECHAT_SETTINGS_KEY) || 'null')?.music !== false;
    } catch {}
    this.noirMusic = music.createWechatBackgroundMusic(wx, {
      enabled,
      active: true,
      loadSource: () => require.async('./music/source.js'),
    });
    // One store for every page: a purchase on the paywall unlocks the table,
    // records and calculator at once.
    this.noirPro = pro.createWechatPro({
      storage: {
        getItem: (key) => wx.getStorageSync(key) || null,
        setItem: (key, value) => wx.setStorageSync(key, value),
      },
      provider: pro.createConfiguredProvider(wx, proConfig),
    });
    this.noirProChecked = Date.now();
    this.noirPro.refresh();
  },
  onHide() {
    this.noirMusic?.setActive(false);
    this.noirController?.hide();
    this.noirStopSounds?.();
  },
  onShow() {
    // A locked player returning to the mini program is checked again (at most
    // every minute), so a purchase on another phone unlocks by itself. An
    // unlocked device never calls the server again.
    if (this.noirPro && Date.now() - (this.noirProChecked || 0) > 60000) {
      this.noirProChecked = Date.now();
      this.noirPro.refresh();
    }
    this.noirMusic?.setActive(true);
    this.noirController?.show();
  },
});
