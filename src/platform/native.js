import { localizeText, localizeHTML } from '../i18n/index.js';
import { Capacitor } from '@capacitor/core';
import { preferenceStorage } from './storage.js';
import { dismissDialog } from '../ui/dialog-back.js';
let appActive = true;
export const isAppActive = () => appActive;

// Back at the table leaves the app only when pressed twice: the first press
// shows "再按一次退出" for this long, a second press within it minimizes.
export const EXIT_CONFIRM_MS = 2000;
let exitPromptAt = -Infinity;
export function handleAndroidBack(document, app, now = Date.now()) {
  const dialogs = [...document.querySelectorAll('dialog[open]')];
  if (dialogs.some((dialog) => dialog.id === 'orientation-dialog')) return;
  const atTable =
    !dialogs.length &&
    !document.querySelector?.('#guide-menu:not([hidden])') &&
    !document.body?.dataset.tutorial &&
    !['hand', 'list'].includes(document.body?.dataset.recordsPage);
  if (atTable) {
    if (now - exitPromptAt <= EXIT_CONFIRM_MS) {
      exitPromptAt = -Infinity;
      return app.minimizeApp();
    }
    exitPromptAt = now;
    document.dispatchEvent?.(
      new CustomEvent('noir:exit-prompt', { detail: { duration: EXIT_CONFIRM_MS } }),
    );
    return;
  }
  exitPromptAt = -Infinity;
  // Like Esc: a sub-view (an opponent's detail in settings) closes first.
  if (dialogs.length) dismissDialog(dialogs.at(-1));
  else if (document.querySelector?.('#guide-menu:not([hidden])'))
    document.querySelector('#rules-button')?.click();
  else if (document.body?.dataset.tutorial)
    document.dispatchEvent(new CustomEvent('noir:tutorial-exit'));
  else if (['hand', 'list'].includes(document.body?.dataset.recordsPage))
    document.defaultView.dispatchEvent(new Event('noir:records-back'));
}

export async function preparePlatform() {
  if (!Capacitor.isNativePlatform()) return;
  document.documentElement.classList.add('native-app');
  if (Capacitor.getPlatform() === 'ios') document.documentElement.classList.add('native-ios');
  if (Capacitor.getPlatform() === 'android')
    document.documentElement.classList.add('native-android');
  const [{ App }, { Preferences }] = await Promise.all([
    import('@capacitor/app'),
    import('@capacitor/preferences'),
  ]);
  try {
    await preferenceStorage.connect(Preferences);
  } catch {
    // Keep device-local WebView storage available when native storage fails.
  }
  await App.addListener('appStateChange', ({ isActive }) => {
    appActive = isActive;
    document.dispatchEvent(new CustomEvent('noir:app-state', { detail: { active: isActive } }));
    if (!isActive) void preferenceStorage.flush();
  });
  // Android reports inactive only at onStop, after the switch animation, when
  // the WebView is already being backgrounded and audio can underrun. Its
  // onPause "pause" arrives first, so audio fades while it still plays cleanly.
  // An overlay or cancelled gesture can return straight to onResume ("resume")
  // without ever reaching onStop/appStateChange; lift the pause on either.
  await App.addListener('pause', () => {
    document.dispatchEvent(new CustomEvent('noir:app-pausing'));
  });
  await App.addListener('resume', () => {
    document.dispatchEvent(new CustomEvent('noir:app-resuming'));
  });
  try {
    appActive = (await App.getState()).isActive;
  } catch {}
  if (Capacitor.getPlatform() === 'android')
    await App.addListener('backButton', () => {
      void Promise.resolve(handleAndroidBack(document, App)).catch(() => {});
    });
  try {
    installNativeAbout(await App.getInfo());
  } catch {
    installNativeAbout({ version: '开发版', build: '未知' });
  }
}

function installNativeAbout(info) {
  const button = document.createElement('button');
  button.textContent = localizeText('关于与隐私');
  button.id = 'native-about-button';
  const dialog = document.createElement('dialog');
  dialog.id = 'native-about-dialog';
  const close = document.createElement('button');
  close.className = 'close-dialog';
  close.setAttribute('aria-label', localizeText('关闭关于与隐私'));
  close.textContent = localizeText('×');
  close.onclick = () => dialog.close();
  const heading = document.createElement('h2');
  heading.textContent = localizeText(`NOIR Poker ${info.version} (${info.build})`);
  dialog.append(close, heading);
  for (const text of [
    '本地德州扑克练习。所有筹码均为虚拟筹码，无现金兑换、奖金或真人赌注。',
    '牌局和复盘在设备上计算；本应用没有账号、广告、追踪或分析服务。',
    '设置、对局记录与公开行动观察仅保存在此设备，不上传到本应用服务器；关闭后继续原局的新一手。',
    '仅当你主动打开资料来源或帮助链接时，系统浏览器会访问对应网站，第三方按其自身隐私政策处理该次访问。',
  ]) {
    const paragraph = document.createElement('p');
    paragraph.textContent = localizeText(text);
    dialog.append(paragraph);
  }
  const link = document.createElement('a');
  link.href = 'mailto:zhengjianzhou.jessy@gmail.com';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = localizeText('联系与支持');
  const publisher = document.createElement('p');
  publisher.textContent = localizeText('发行者：noir studio · zhengjianzhou.jessy@gmail.com');
  const policy = document.createElement('a');
  policy.href = './app-privacy.html';
  policy.textContent = localizeText('隐私政策');
  dialog.append(publisher, policy, document.createElement('br'), link);
  document.body.append(dialog);
  // A second, centred line of the compliance footer, in the same type.
  document.querySelector('.compliance-footer').append(button);
  button.onclick = () => dialog.showModal();
}
