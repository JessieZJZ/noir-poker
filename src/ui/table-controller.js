import { difficultyPolicy } from '../engine/bot-difficulty.js';
import {
  sameStakes,
  validateStakes,
  stakesFromSmallBlind,
  SMALL_BLIND_INPUT_ERROR,
} from '../engine/stakes.js';
import { createHeroTurnCue, createHeroTurnAttention } from './hero-turn.js';
import { notifyHeroTurn } from '../platform/haptics.js';
import { createDialogScrollLock } from './dialog-scroll-lock.js';
import {
  soundSamples,
  SOUND_SAMPLE_RATE,
  createAudioContext,
  createSoundOutput,
} from './sound-cues.js';
import { loadFeedbackPreferences } from './feedback-preferences.js';
import { createWebBackgroundMusic, fetchBytes } from '../platform/web-background-music.js';
import { MUSIC_PAUSE_FADE_MS } from './music-fade.js';
import { createDealGate } from './deal-gate.js';
import { createHandAdvanceGuard } from './hand-advance.js';
import {
  renderOpponentSeats,
  renderSeatAction,
  visibleRecentAction as sceneRecentAction,
} from './table-scene.js';
import {
  localizeText,
  getLocale,
  formatChips,
  setLocalizedText,
  setLocalizedHTML,
  setLocalizedAttribute,
} from '../i18n/index.js';
import {
  newGame,
  configureStakes,
  startHand,
  act,
  advanceStreet,
  completeBoardForPractice,
  legalActions,
  potSize,
  currentPots,
  playBotTurn,
  planBotTurn,
  executeBotTurn,
  isBotTurnCurrent,
  handFor,
  rankText,
  seatPosition,
  restartHand,
  canRestartHand,
  applyBotSettings,
  rebuyHero,
  heroRebuysLeft,
  heroRebuyAmount,
  needsHeroRebuy,
  importPlayerObservations,
  exportPlayerObservations,
} from '../engine/poker.js';
import { sanitizePlayerObservationProfile } from '../engine/public-observations.js';
import {
  sanitizeVariant,
  variantOf,
  tableSizeLabel,
  VARIANT_NAMES,
  VARIANT_DESCRIPTIONS,
} from '../engine/variants.js';
import { squidActive } from '../engine/poker.js';
import { isPremiumStart } from '../engine/starting-hands.js';
import { standingLabel, standingClass } from '../engine/game-records.js';
import { recordSnapshots } from '../platform/record-snapshots.js';
import { historyLayers } from './history-layer.js';
import { createGameEffects } from './game-effects.js';
import { TROPHY_MARKUP, renderHeroPlace } from './table-scene.js';
import {
  ceremonySamples,
  CEREMONY_SAMPLE_RATE,
  CEREMONY_CUES,
  CHEER_FILES,
} from './ceremony-sounds.js';
import { raiseCaption } from '../engine/action-labels.js';
import { loadBotSettings, createOpponentsController } from './opponents-controller.js';
import { loadTablePreferences, saveTablePreferences } from './preferences.js';
import { createReviewController } from './review-controller.js';
import { renderCard } from './cards.js';
import { createShowdownController } from './showdown.js';
import { createActivityFormatter } from './activity.js';
import { preparePortraits } from './portraits.js';
import {
  presetRaiseTo,
  createRaiseSliderSelection,
  raiseSliderPosition,
  RAISE_SLIDER_MAX,
} from './bet-sizing.js';
import { chipUnitOf, legalRaiseTo } from '../engine/bet-sizing.js';
import { createSettlementLayout } from './settlement-layout.js';
import {
  TABLE_NOTICE_MS,
  tableNoticeText,
  blindStructureText,
  blindProgressText,
} from './effect-layouts.js';
import { createPlayViewport } from './play-viewport.js';
import { attachRaisePointer } from './raise-pointer.js';
import { readPlayViewport } from './stable-viewport.js';
import { createHintNotification } from './hint-notification.js';
import { tableHint } from '../review/table-hint.js';
import { createHintMarquee } from './hint-marquee.js';
import { preferenceStorage } from '../platform/storage.js';
import { createPlayerObservationStore } from '../platform/player-observations-store.js';
import { createGameRecords } from '../engine/game-records.js';
import { createTutorial } from '../engine/tutorial.js';
import { createTutorialCoach } from './tutorial-coach.js';
import { createGameRecordsView } from './game-records.js';
import { createActivityClock } from '../platform/activity-clock.js';
import { isAppActive } from '../platform/native.js';
import { isOrientationBlocked } from '../platform/orientation.js';
const activityClock = createActivityClock();
let appActive = isAppActive();
activityClock.setActive(appActive && !isOrientationBlocked());
let dealWait = null;
const $ = (s) => document.querySelector(s);
const coachContent = $('#coach-content');
const settlementLayout = createSettlementLayout($('#arena'), { observe: false });
document.addEventListener('noir:locale-changed', () => {
  // Format the current numeric values again; translated DOM strings retain
  // the punctuation of the previous locale. No hand/timer/job is restarted.
  render({ presentationOnly: true });
  handReview.refreshLocale();
  if (selectedPotSnapshot) renderPotDetails(currentPots(selectedPotSnapshot), selectedPotSnapshot);
});
const playViewport = createPlayViewport($('.game-surface'), {
  layout() {
    settlementLayout.update();
    fillWaitingInfo();
  },
  settled: () => settlementLayout.placeTrophy(),
});
// While waiting for the seat the action dock is hidden but its height stays
// reserved, so the table never resizes on joining. The game info card takes
// that space: the top bar, table and game info fill the first screen.
function fillWaitingInfo() {
  const info = $('.main > .sidebar > .game-info');
  info.style.removeProperty('min-height');
  if (info.hidden) return;
  const bottom = info.getBoundingClientRect().bottom + window.scrollY;
  const spare = readPlayViewport().height - 8 - bottom;
  if (spare > 0) info.style.minHeight = `${info.offsetHeight + spare}px`;
}
const hintMarquee = createHintMarquee(coachContent, $('#coach-tip'));
const hintNotification = createHintNotification({
  publish({ visible, text, stage }) {
    $('#coach-content').hidden = !visible;
    if (text !== undefined && $('#coach-tip').textContent !== localizeText(text)) {
      setLocalizedText($('#coach-tip'), text);
      $('#coach-content').scrollLeft = 0;
    }
    if (stage !== undefined && $('#coach-stage').textContent !== localizeText(stage))
      setLocalizedText($('#coach-stage'), stage);
    const duration = hintMarquee.update(visible);
    if (visible) coachContent.dataset.hintDuration = String(duration);
    return duration;
  },
});
hintNotification.setActive(isAppActive() && !document.hidden);
const handReview = createReviewController({ card });
const showdown = createShowdownController({ card });
// Display preferences belong to this hand's UI, never to settlement or review.
const seatHandVisibility = new Map();
const seatFaceSignatures = new Map();
function isSeatHandVisible(player) {
  if (game.phase === 'done' && seatHandVisibility.has(player.id)) {
    return seatHandVisibility.get(player.id);
  }
  return (game.showdown || game.revealed) && !player.folded;
}
const tablePreferences = loadTablePreferences();
const gameRecords = createGameRecords({ storage: preferenceStorage, snapshots: recordSnapshots });
const playerObservations = createPlayerObservationStore({
  storage: preferenceStorage,
  sanitizeProfile: sanitizePlayerObservationProfile,
  importProfile: importPlayerObservations,
  exportProfile: exportPlayerObservations,
});
const effects = createGameEffects();
// Each game end is celebrated once; the crown then stays on the champion.
let ceremonyKey = '',
  crownedKey = '',
  rebuying = false,
  toastTimer = null;
function showToast(message, duration = 3200) {
  const toast = $('#app-toast');
  setLocalizedText(toast, message);
  toast.hidden = false;
  toast.classList.remove('is-leaving');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('is-leaving');
    toastTimer = setTimeout(() => (toast.hidden = true), 320);
  }, duration);
}
// Android Back at the table asks for a second press before leaving the app.
document.addEventListener('noir:exit-prompt', (event) =>
  showToast('再按一次退出', event.detail?.duration),
);
let requestedCount = tablePreferences.playerCount;
let requestedStakes = tablePreferences.stakes;
let requestedVariant = tablePreferences.variant;
function savePreferences() {
  saveTablePreferences({
    playerCount: requestedCount,
    difficulty: game.difficulty,
    stakes: requestedStakes,
    variant: requestedVariant,
  });
}
// Count, stakes or variant changes start a new game at the next hand.
const tableChangePending = () =>
  requestedCount !== game.players.length ||
  !sameStakes(requestedStakes, game.stakes) ||
  requestedVariant !== variantOf(game);
let stakesError = '',
  editingSmallBlind = false;
let game = playerObservations.restore(
    gameRecords.resume() || newGame(requestedCount, requestedStakes, { variant: requestedVariant }),
  ),
  timer = null,
  botWait = null,
  epoch = 0,
  lastBoard = 0,
  lastHand = 0,
  bet = game.bigBlind * 3,
  finishing = false,
  hints = true,
  sound = true,
  music = true,
  vibration = true,
  audio = null,
  audioOutput = null;
const raiseSelection = createRaiseSliderSelection();
let newRecordSession = false;
game.history ||= [];
let tutorial = null,
  tutorialReturn = null;
game.difficulty = tablePreferences.difficulty;
$('#player-count').value = String(requestedCount);
$('#game-variant').value = requestedVariant;
try {
  ({ sound, music, vibration } = loadFeedbackPreferences(preferenceStorage));
  hints = preferenceStorage.getItem('noir-hints') !== 'false';
} catch {}
const backgroundMusic = createWebBackgroundMusic({
  enabled: music,
  active: false,
  createContext: () => {
    prepareAudio(true);
    return audio;
  },
  sharedContext: true,
  getOutput: () => audioOutput,
});
let pendingBotSettings = loadBotSettings();
const dealGate = createDealGate({
  active: activityClock.active,
  complete() {
    render();
    schedule();
  },
});
const opponents = createOpponentsController({
  getGame: () => game,
  getCount: () => requestedCount,
  getSettings: () => pendingBotSettings,
  onSave: (settings) => {
    pendingBotSettings = settings;
    setLocalizedText($('#difficulty-description'), difficultyPolicy(game.difficulty).description);
    if (game.phase === 'idle') {
      applyBotSettings(game, pendingBotSettings);
      render();
    } else opponents.refresh();
  },
});
let selectedPotSnapshot = null;
const recordsView = createGameRecordsView({
  records: gameRecords,
  openReview: (input, key) => handReview.openInput(input, key),
  toast: showToast,
  onReturnGame: () => playViewport.update(game, game.phase === 'done'),
  onTutorial: enterTutorial,
  // An Omaha table opens the calculator with four-card hands.
  winRateGame: () => (variantOf(game) === 'omaha' ? 'omaha' : undefined),
  openPots: (snapshot) => {
    selectedPotSnapshot = snapshot;
    renderPotDetails(currentPots(snapshot), snapshot);
    potScrollLock.open();
  },
});
const format = (n) => formatChips(n),
  streets = ['翻牌前', '翻牌', '转牌', '河牌'];
const winnerIcon =
  '<svg class="winner-icon" viewBox="0 0 20 16" aria-hidden="true"><path d="M2 4 6 7 10 2 14 7 18 4 16 12H4Z"/><path d="M4 15H16"/></svg>';
function card(c, options) {
  return renderCard(c, options);
}
const positionNames = {
  BTN: '庄家（按钮位）',
  SB: '小盲',
  BB: '大盲',
  UTG: '枪口位',
  'UTG+1': '枪口位后一席',
  MP: '中位',
  LJ: '低劫位',
  HJ: '劫位',
  CO: '关煞位',
};
let audioUnlocked = false;
async function unlockAudio() {
  audioUnlocked = true;
  if (!sound) return;
  try {
    prepareAudio();
    preloadCheers();
    if (audio.state !== 'running' && audio.state !== 'closed') await audio.resume();
  } catch {}
}
function preloadCheers() {
  if (!audio) return;
  for (const kind of Object.keys(CHEER_FILES)) void loadCheer(kind);
}
// Music needs the context even while sound effects are off.
function prepareAudio(forMusic = false) {
  if (audio || (!sound && !forMusic)) return;
  try {
    const mobile =
      document.documentElement?.classList.contains('native-app') ||
      Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    audio = createAudioContext({
      mobile,
      Ctor: window.AudioContext || window.webkitAudioContext,
    });
    audioOutput = createSoundOutput(audio);
    if (sound) preloadCheers();
  } catch {}
}
// The champions' crowd cheers are local recordings, decoded once ahead of the
// game's end. A failed read is retried on the next request, never fetched remotely.
const cheerLoads = new Map();
function loadCheer(kind) {
  if (!cheerLoads.has(kind))
    cheerLoads.set(
      kind,
      fetchBytes(new URL(CHEER_FILES[kind], document.baseURI).href)
        .then((bytes) => audio.decodeAudioData(bytes))
        .then((buffer) => {
          soundBuffers.set(kind, buffer);
          return buffer;
        })
        .catch(() => {
          cheerLoads.delete(kind);
          return null;
        }),
    );
  return cheerLoads.get(kind);
}
// Allocate the graph on entry. Resume on the first trusted gesture when the
// browser requires one; never replay effects from earlier turns.
prepareAudio();
for (const event of ['pointerdown', 'pointerup', 'keydown']) {
  document.addEventListener(
    event,
    (e) => {
      if (e.isTrusted) {
        void unlockAudio();
        backgroundMusic.unlock();
      }
    },
    { capture: true },
  );
}
const soundBuffers = new Map();
const soundSources = new Set();
// Effects share a bus that can fade. Cutting a cue mid-waveform (next hand,
// retry, reset, leaving the app) clicks, so a cancelled bus ramps to silence
// first; later cues start on a fresh bus at full level.
const EFFECT_CANCEL_FADE = 0.03;
const ACTION_CUE_TAILS = { fold: 0.17, check: 0.23, chip: 0.22 };
const CEREMONY_END_CUES = new Set(['champion', 'crowned', 'farewell']);
let effectsBus = null,
  actionCueEndsAt = 0,
  resultCueEndsAt = 0;
function effectsInput() {
  if (!effectsBus && audio.createGain) {
    effectsBus = audio.createGain();
    effectsBus.connect(audioOutput);
  }
  return effectsBus || audioOutput;
}
function cancelSoundEffects() {
  const sources = [...soundSources],
    bus = effectsBus;
  soundSources.clear();
  actionCueEndsAt = 0;
  resultCueEndsAt = 0;
  if (!sources.length) return;
  effectsBus = null;
  const at = audio?.currentTime ?? 0,
    fade = bus ? EFFECT_CANCEL_FADE : 0;
  try {
    const current = bus?.gain.value ?? 1;
    bus?.gain.cancelScheduledValues(at);
    bus?.gain.setValueAtTime(current, at);
    bus?.gain.linearRampToValueAtTime(0, at + fade);
  } catch {}
  let disconnected = false,
    remaining = sources.length;
  const disconnectBus = () => {
    if (disconnected) return;
    disconnected = true;
    try {
      bus?.disconnect();
    } catch {}
  };
  for (const source of sources) {
    source.onended = () => {
      if (--remaining <= 0) disconnectBus();
    };
    try {
      source.stop?.(fade ? at + fade + 0.01 : undefined);
    } catch {}
  }
  setTimeout(disconnectBus, Math.ceil(fade * 1000) + 80);
}
function soundEffect(kind = 'chip') {
  if (!activityClock.active || !sound || audio?.state !== 'running') return;
  try {
    let buffer = soundBuffers.get(kind);
    if (!buffer && CHEER_FILES[kind]) {
      // Still decoding: play it if it is ready while the ceremony is fresh.
      const requested = performance.now();
      void loadCheer(kind).then((loaded) => {
        if (loaded && performance.now() - requested < 1500) soundEffect(kind);
      });
      return;
    }
    if (!buffer) {
      const ceremony = CEREMONY_CUES.includes(kind),
        samples = ceremony ? ceremonySamples(kind) : soundSamples(kind);
      buffer = audio.createBuffer(
        1,
        samples.length,
        ceremony ? CEREMONY_SAMPLE_RATE : SOUND_SAMPLE_RATE,
      );
      buffer.getChannelData(0).set(samples);
      soundBuffers.set(kind, buffer);
    }
    // Let a settling action finish its attack/knocks before the win or game-end
    // cue enters, so two peaks never stack on the same sample.
    const now = audio.currentTime;
    let startAt = now;
    if (kind === 'win') {
      startAt = Math.max(now, actionCueEndsAt);
      resultCueEndsAt = startAt + 0.3;
    } else if (CEREMONY_END_CUES.has(kind)) {
      startAt = Math.max(now, actionCueEndsAt, resultCueEndsAt);
    } else if (ACTION_CUE_TAILS[kind]) {
      actionCueEndsAt = now + ACTION_CUE_TAILS[kind];
    } else {
      actionCueEndsAt = 0;
      resultCueEndsAt = 0;
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(effectsInput());
    soundSources.add(source);
    source.onended = () => soundSources.delete(source);
    source.start(startAt);
  } catch {}
}

function flyChips(id) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const source = id === 0 ? $('.hero-name') : $(`.seat-${id} .seat-profile`),
    target = $('.pot');
  if (!source || !target) return;
  const a = source.getBoundingClientRect(),
    b = target.getBoundingClientRect();
  for (let i = 0; i < 3; i++) {
    const chip = document.createElement('span');
    chip.className = 'flying-chip';
    document.body.append(chip);
    chip.style.left = a.left + a.width / 2 + i * 3 + 'px';
    chip.style.top = a.top + a.height / 2 - i * 3 + 'px';
    const anim = chip.animate(
      [
        { transform: 'translate(0,0) scale(1)', opacity: 1 },
        {
          transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px,${b.top + b.height / 2 - a.top - a.height / 2}px) scale(.7)`,
          opacity: 0,
        },
      ],
      { duration: 520, delay: i * 60, easing: 'cubic-bezier(.2,.7,.3,1)' },
    );
    anim.onfinish = () => chip.remove();
  }
}
function visibleRecentAction(p) {
  return sceneRecentAction(game, p);
}
function seatAction(p, options) {
  return renderSeatAction(game, p, options);
}
const heroTurnCue = createHeroTurnCue(notifyHeroTurn);
const heroTurnAttention = createHeroTurnAttention({
  publish(phase) {
    for (const element of [$('.hero-cards-wrap'), $('.action-dock')]) {
      element.classList.toggle('turn-attention', !!phase);
      element.classList.toggle('turn-enter', phase === 'enter');
      element.classList.toggle('turn-reminder', phase === 'reminder');
      element.dataset.turnPhase = phase;
    }
  },
});
function syncTurnAttention() {
  heroTurnAttention.update({
    key: `${epoch}:${game.hand}:${game.replayAttempt || 0}:${game.street}:${game.history?.length || 0}`,
    enabled: !dealGate.pending && legalActions(game, 0).enabled,
    active: activityClock.active && !document.hidden,
  });
}
const overKey = () =>
  game.over ? `${gameRecords.sessionNumber()}:${game.hand}:${game.replayAttempt || 0}` : '';
const gameEndKey = () => (game.over && game.over.championId !== null ? overKey() : '');
// The coronation runs once per decided game, after the settlement paints; a
// game the hero leaves without a champion gets the farewell card instead.
function celebrate() {
  const key = overKey();
  if (tutorial || !key || ceremonyKey === key) return;
  ceremonyKey = key;
  if (game.over.championId === null) {
    soundEffect('farewell');
    effects.farewell($('.table-viewport'), game.over.heroPlace, !!game.finalTable);
    return;
  }
  // Paint and place the hidden resting trophy first; the flight lands exactly on it.
  render();
  settlementLayout.placeTrophy();
  const champion = game.over.championId,
    heroWon = champion === 0,
    trophy = () =>
      $(champion === 0 ? '.hero-champion-trophy' : `.seat-${champion} .champion-trophy`);
  soundEffect(heroWon ? 'champion' : 'crowned');
  effects.coronation({
    target: trophy(),
    caption: heroWon ? '你获得冠军' : `${game.players[champion].name} 获得冠军`,
    confetti: heroWon,
    done: () => {
      if (gameEndKey() !== key) return;
      crownedKey = key;
      render();
      trophy()?.classList.add('trophy-arrive');
    },
  });
}
function render({ presentationOnly = false } = {}) {
  if (!tutorial && !presentationOnly) {
    playerObservations.capture(game);
    gameRecords.capture(game);
  }
  recordsView.refresh();
  renderStakesSettings();
  const activityList = $('#activity-list');
  const waiting = game.phase === 'idle';
  const dealing = dealGate.pending;
  const nextEntryHand = gameRecords.nextHandIdentity(game, { newSession: newRecordSession });
  const entryState = waiting ? 'waiting' : dealing ? 'dealing' : 'playing';
  $('.game-surface').dataset.entryState = entryState;
  // The game info card replaces the practice card only before the seat is taken.
  $('.game-info').hidden = !waiting;
  $('.session-card').hidden = waiting;
  $('.activity-card').hidden = waiting;
  $('#entry-welcome').hidden = !waiting;
  $('#join-table-button').disabled = !waiting;
  const count = game.players.length;
  $('#arena').dataset.playerCount = count;
  $('#arena').classList.toggle(
    'has-full-player-names',
    game.players.slice(1).some((p) => ['knox', 'theo', 'finn'].includes(p.botProfile)),
  );
  setLocalizedText($('#table-size-label'), tableSizeLabel(count, variantOf(game)));
  $('#arena').dataset.variant = variantOf(game);
  renderSquidStatus();
  setLocalizedText($('#blind-values'), `${format(game.smallBlind)} / ${format(game.bigBlind)}`);
  const progress = blindProgressText(game, format);
  $('#blind-progress').hidden = !progress;
  setLocalizedText($('#blind-progress'), progress);
  if (waiting) {
    const structure = blindStructureText(game.stakes, count, format);
    setLocalizedText($('#entry-structure-levels'), structure.levels);
    setLocalizedText($('#entry-structure-final'), structure.final);
  }
  const displayBoard = game.practiceBoard || game.board;
  const hero = game.players[0],
    newHand = game.hand !== lastHand,
    boardChanged = displayBoard.length > lastBoard;
  const heroBest =
    game.showdown && !hero.folded
      ? new Set(handFor(game, hero).cards.map((c) => c.key))
      : new Set();
  setLocalizedText($('#hand-number'), waiting ? '—' : String(game.hand).padStart(2, '0'));
  setLocalizedText($('#session-number-label'), `第 ${gameRecords.sessionNumber()} 局`);
  $('#replay-label').hidden = !game.replayAttempt;
  setLocalizedText($('#replay-attempt'), '重打 ' + game.replayAttempt);
  setLocalizedText(
    $('#street-label'),
    waiting
      ? `等待入座，即将开始第 ${nextEntryHand.sessionNumber} 局第 ${nextEntryHand.hand} 手`
      : game.over
        ? '本局结束'
        : dealing
          ? '正在发牌…'
          : game.phase === 'done'
            ? '本手结束'
            : streets[game.street] || '准备发牌',
  );
  setLocalizedText(
    $('#pot-value'),
    format(game.phase === 'done' ? game.potAtShowdown : potSize(game)),
  );
  $('.pot').classList.toggle('pot-changed', boardChanged);
  setLocalizedHTML(
    $('#board'),
    Array.from({ length: 5 }, (_, i) =>
      displayBoard[i]
        ? card(displayBoard[i], {
            animate: i >= lastBoard && boardChanged,
            delay: (i - lastBoard) * 140,
            best: heroBest.has(displayBoard[i].key),
          })
        : `<div class="board-slot" aria-label="未发出的公共牌">${['♠', '♣', '♥', '♦', '♠'][i]}</div>`,
    ).join(''),
  );
  const endKey = gameEndKey(),
    crowned = endKey && ceremonyKey === endKey ? game.over.championId : null,
    crownPending = crowned !== null && crownedKey !== endKey;
  setLocalizedHTML(
    $('#seats'),
    renderOpponentSeats(game, {
      card,
      newHand,
      dealing,
      isSeatHandVisible,
      seatFaceSignatures,
      crownedId: crowned,
      crownPending,
    }),
  );
  preparePortraits($('#seats'));
  const heroCards = $('#hero-cards'),
    holeKey = hero.hole.map((c) => c.key).join(',');
  // An opponent action must not recreate the same faces: that would restart
  // the premium ::after glow and the turn highlight attached to those cards.
  if (newHand || heroCards.dataset.holeKey !== holeKey) {
    setLocalizedHTML(
      heroCards,
      hero.hole
        .map((c, i) =>
          card(c, { animate: newHand, delay: 420 + i * 130, best: heroBest.has(c.key) }),
        )
        .join(''),
    );
    heroCards.dataset.holeKey = holeKey;
  } else
    [...heroCards.children].forEach((node, i) =>
      node.classList.toggle('best-card', heroBest.has(hero.hole[i].key)),
    );
  if (
    newHand &&
    !noticeHolding &&
    !tutorial &&
    game.phase !== 'done' &&
    hero.hole.length === 2 &&
    isPremiumStart(hero.hole)
  )
    effects.premiumStart($('.hero-cards-wrap'));
  $('.hero-name').classList.toggle('is-champion', crowned === 0);
  $('#hero-trophy-slot').innerHTML =
    crowned === 0
      ? `<span class="champion-trophy hero-champion-trophy ${crownPending ? 'trophy-pending' : ''}">${TROPHY_MARKUP}</span>`
      : '';
  // With a champion, the hero's place follows the trophy's landing.
  renderHeroPlace(
    $('#hero-place'),
    game,
    !!game.over &&
      game.over.championId !== 0 &&
      (game.over.championId === null || crownedKey === endKey),
  );
  if (!$('#hero-place').hidden) settlementLayout.placeTrophy();
  $('.hero-area').classList.toggle('hero-out', !!hero.out);
  const heroRank = $('#hero-hand-rank'),
    heroWinner = game.winners.find((w) => w.id === 0),
    showHeroRank = game.board.length === 5 && (game.revealed || game.showdown);
  heroRank.hidden = !showHeroRank && !heroWinner;
  setLocalizedHTML(
    heroRank,
    (heroWinner ? winnerIcon : '') +
      (showHeroRank ? (hero.folded ? '已弃牌 · ' : '') + handFor(game, hero).label : '获胜'),
  );
  heroRank.classList.toggle('rank-winner', !!heroWinner);
  heroRank.classList.toggle('winner-indicator', !!heroWinner);
  if (heroWinner) {
    setLocalizedAttribute(heroRank, 'aria-label', `你 获得底池 ${format(heroWinner.amount)} 筹码`);
    setLocalizedAttribute(
      heroRank,
      'title',
      `${heroWinner.label} · 获得 ${format(heroWinner.amount)} 筹码`,
    );
  } else {
    heroRank.removeAttribute('aria-label');
    heroRank.removeAttribute('title');
  }
  $('.hero-area').classList.toggle('hero-folded', hero.folded);
  $('.hero-name').classList.toggle('is-active', game.actor === 0);
  if (!rebuying) setLocalizedText($('#hero-stack'), format(hero.stack));
  const heroPosition = seatPosition(game, 0);
  setLocalizedText($('#hero-position'), heroPosition);
  $('#hero-position').dataset.position = heroPosition;
  setLocalizedAttribute($('#hero-position'), 'title', positionNames[heroPosition]);
  const heroRecentAction = visibleRecentAction(hero);
  $('#hero-last-action').hidden = !heroRecentAction;
  setLocalizedHTML(
    $('#hero-last-action'),
    heroRecentAction ? seatAction(hero, { recent: true }) : '',
  );
  setLocalizedHTML($('#session-stack'), `${format(hero.stack)}<span>CHIPS</span>`);
  setLocalizedText($('#session-title'), game.over ? '本局结束' : '本局练习');
  const standing = $('#session-standing');
  standing.hidden = !game.over;
  standing.className = `standing-tag ${game.over ? standingClass(game.over.heroPlace) : ''}`;
  if (game.over) setLocalizedText(standing, standingLabel(game.over.heroPlace));
  const diff = hero.stack - game.stats.buyin;
  setLocalizedText(
    $('#session-change'),
    game.stats.hands
      ? `${diff >= 0 ? '+' : ''}${format(diff)} 筹码 · 本局净变化`
      : '从这一手开始积累经验',
  );
  $('#session-change').classList.toggle('negative', diff < 0);
  const winrate = game.stats.hands
    ? Math.round((game.stats.wins / game.stats.hands) * 100) + '%'
    : '—';
  setLocalizedText($('#stat-hands'), game.stats.hands);
  setLocalizedText($('#stat-wins'), game.stats.wins);
  setLocalizedText($('#stat-winrate'), winrate);
  if (waiting) {
    setLocalizedText($('#info-stack'), format(hero.stack));
    setLocalizedText($('#info-change'), `${diff >= 0 ? '+' : ''}${format(diff)}`);
    $('#info-change').classList.toggle('negative', diff < 0);
    $('#info-change').classList.toggle('positive', diff > 0);
    setLocalizedText($('#info-blinds'), `${format(game.smallBlind)} / ${format(game.bigBlind)}`);
    setLocalizedText($('#info-hands'), game.stats.hands);
    setLocalizedText($('#info-wins'), game.stats.wins);
    setLocalizedText($('#info-winrate'), winrate);
  }
  const activityText = createActivityFormatter(game);
  // The formatter translates each complete log before inserting actor badges.
  // Its escaped output is already localized; do not translate it a second time.
  activityList.innerHTML = game.logs
    .slice()
    .reverse()
    .map(
      (l, i) =>
        `<li value="${i + 1}" class="log-${l.type} ${l.player === 0 ? 'log-hero' : ''}">${activityText(l.text)}</li>`,
    )
    .join('');
  setLocalizedText($('#activity-count'), game.phase === 'done' ? 'FINISHED' : 'LIVE');
  const done = game.phase === 'done';
  $('#arena').classList.toggle('is-done', done);
  $('.decision-strip').hidden = done || waiting;
  document
    .querySelectorAll('input[name="difficulty"]')
    .forEach((input) => (input.checked = input.value === game.difficulty));
  setLocalizedText($('#difficulty-description'), difficultyPolicy(game.difficulty).description);
  opponents.refresh();
  setLocalizedText(
    $('#board-caption'),
    game.practiceBoard
      ? '练习补牌 · 五张公共牌，不影响结算'
      : done && game.showdown
        ? hero.folded
          ? '摊牌 · 对手亮出底牌'
          : '摊牌 · 最佳组合已高亮'
        : game.street === 0
          ? '等待翻牌'
          : game.street === 1
            ? 'FLOP · 三张公共牌'
            : game.street === 2
              ? 'TURN · 第四张公共牌'
              : 'RIVER · 最后的决定',
  );
  const details = potDetails();
  const potButton = $('#pot-details-button');
  setLocalizedText(potButton, '明细');
  setLocalizedAttribute(
    potButton,
    'aria-label',
    details.pots.length > 1
      ? '查看底池明细：主池及 ' + (details.pots.length - 1) + ' 个边池'
      : '查看底池明细',
  );
  if (details.pots.length > 1)
    setLocalizedText(
      $('#board-caption'),
      (done ? '已分别结算' : '当前投入') +
        ' · 主池 ' +
        format(details.pots[0].amount) +
        ' + ' +
        (details.pots.length - 1) +
        ' 个边池',
    );
  if (!selectedPotSnapshot) renderPotDetails(details);
  const legal = legalActions(game, 0);
  const canAct = legal.enabled && !dealing && !waiting;
  $('.bet-controls').hidden = done || hero.folded || waiting;
  $('.action-buttons').hidden = done || hero.folded || waiting;
  $('#next-button').hidden = !done;
  $('#continue-deal-button').hidden = !canFastFinish() && !finishing;
  $('#continue-deal-button').disabled = finishing;
  setLocalizedText($('#continue-deal-button'), finishing ? '正在发牌…' : '立刻发完');
  $('#action-panel').classList.toggle('folded-actions', hero.folded && !done);
  $('#restart-hand-button').hidden = !canRestartHand(game);
  // "下一局" replaces a reset once the game has ended; before taking the seat
  // there is nothing to restart yet.
  $('#reset-button').hidden = !!game.over || waiting;
  $('#action-panel').classList.toggle('settled-actions', done);
  $('.action-dock').classList.toggle('compact-actions', done || hero.folded);
  $('.action-dock').classList.toggle('is-enabled', canAct);
  // Next game after the game ends; a mandatory refill after losing every chip.
  const refill = needsHeroRebuy(game);
  $('#next-button').classList.toggle('rebuy-button', refill);
  setLocalizedHTML(
    $('#next-button'),
    game.over
      ? '下一局'
      : refill
        ? `<span>补充筹码</span><span class="rebuy-count">剩 ${heroRebuysLeft(game)} 次</span>`
        : '下一手',
  );
  // The refill is half the current chip leader, so name the amount and rule.
  const refillAmount = refill ? format(heroRebuyAmount(game)) : '',
    refillsLeft = heroRebuysLeft(game);
  setLocalizedAttribute(
    $('#next-button'),
    'aria-label',
    game.over
      ? '下一局'
      : refill
        ? `补充筹码，补充至 ${refillAmount}，即当前筹码领先者（CL）的一半，剩余 ${refillsLeft} 次`
        : '下一手',
  );
  if (refill)
    setLocalizedAttribute(
      $('#next-button'),
      'title',
      `补充至 ${refillAmount}，即当前筹码领先者（CL）的一半，剩余 ${refillsLeft} 次`,
    );
  else $('#next-button').removeAttribute('title');
  // A short mobile label fits translated actions while the accessible name
  // still says which hand/game will start. Refills retain their count label.
  $('#next-button').classList.toggle('has-mobile-label', !refill && !getLocale().startsWith('zh'));
  setLocalizedAttribute($('#next-button'), 'data-mobile-label', '下一步');
  if (!presentationOnly)
    heroTurnCue.update({
      key: `${game.hand}:${game.replayAttempt || 0}:${game.street}:${game.history?.length || 0}`,
      enabled: canAct,
      active: activityClock.active && vibration,
    });
  syncTurnAttention();
  $('#turn-prompt').hidden = !canAct;
  for (const b of [$('#fold-button'), $('#call-button')]) b.disabled = !canAct;
  const fixedLimit = legal.betting === 'limit' || (!legal.enabled && variantOf(game) === 'squid');
  $('.bet-controls').classList.toggle('is-fixed-limit', fixedLimit);
  $('#limit-note').hidden = !fixedLimit;
  if (fixedLimit)
    setLocalizedText(
      $('#limit-note'),
      legal.enabled && legal.betsCapped
        ? `有限注：本轮已达 4 注上限，只能跟注或弃牌`
        : `有限注：每次下注或加注固定 ${format(game.street >= 2 ? game.bigBlind * 2 : game.bigBlind)} · 本轮已有 ${game.streetBets || 0} / 4 注`,
    );
  setLocalizedText($('[data-preset="all"]'), variantOf(game) === 'omaha' ? '最大' : '全下');
  $('#raise-button').disabled = !canAct || !legal.canRaise;
  $('#bet-slider').disabled = !canAct || !legal.canRaise;
  document
    .querySelectorAll('[data-preset]')
    .forEach((b) => (b.disabled = !canAct || !legal.canRaise));
  // Off turn the disabled slider rests at its minimum; its range is only
  // known on the hero's turn, so a stale range must not pin it to the right.
  if (!canAct) $('#bet-slider').value = $('#bet-slider').min;
  if (waiting || dealing) setLocalizedText($('#decision-text'), waiting ? '' : '正在发牌…');
  else if (legal.enabled) {
    bet = legalRaiseTo(bet, legal);
    const slider = $('#bet-slider');
    slider.min = 0;
    slider.max = RAISE_SLIDER_MAX;
    slider.step = 1;
    slider.value = raiseSelection.position(
      { currentBet: game.currentBet, pot: potSize(game), legal },
      bet,
      game,
    );
    setLocalizedHTML(
      $('#call-button'),
      legal.canCheck
        ? '<span>过牌</span>'
        : `<span class="button-label-desktop">${legal.callAmount < legal.toCall ? '全下跟注' : '跟注'}</span><span class="button-label-mobile" aria-hidden="true">${legal.callAmount < legal.toCall ? '全下' : '跟注'}</span><strong>${format(legal.callAmount)}</strong>`,
    );
    setLocalizedAttribute(
      $('#call-button'),
      'aria-label',
      legal.canCheck
        ? '过牌'
        : `${legal.callAmount < legal.toCall ? '全下跟注' : '跟注'} ${format(legal.callAmount)}`,
    );
    setLocalizedText(
      $('#decision-text'),
      legal.canCheck
        ? '可以过牌或主动下注。'
        : `跟注需要 ${format(legal.callAmount)} 筹码。${legal.raiseReopened ? '' : '本轮加注权未重开，仅可跟注或弃牌。'}`,
    );
  } else if (done) setLocalizedText($('#decision-text'), '');
  else if (game.phase === 'between')
    setLocalizedText(
      $('#decision-text'),
      game.revealed
        ? game.board.length === 5
          ? '摊牌 · 底牌已亮出，正在结算各底池…'
          : '全下行动结束 · 底牌已亮出，等待剩余公共牌…'
        : '本轮下注结束，正在翻开公共牌…',
    );
  else
    setLocalizedText(
      $('#decision-text'),
      hero.folded
        ? `${game.players[game.actor]?.name || '对手'} 正在行动，你可以观察这一手。`
        : `${game.players[game.actor]?.name || '对手'} 正在思考，请稍候。`,
    );
  if (!waiting) updateBet();
  updateCoach();
  if (tutorial) $('#review-hand-button').hidden = true;
  else handReview.update(game, epoch);
  showdown.update(game, epoch);
  syncTutorial();
  lastHand = game.hand;
  lastBoard = displayBoard.length;
  playViewport.update(game, done);
  if (!presentationOnly) celebrate();
}
// Squid: who holds one, and the round's payment once it ends.
let squidToastKey = '';
function renderSquidStatus() {
  const active = squidActive(game),
    status = $('#squid-status');
  $('#hero-squid').hidden = !active || !game.players[0].squid || !!game.players[0].out;
  status.hidden = active === null;
  if (active === null) return;
  const playing = game.players.filter((p) => !p.out),
    without = playing.filter((p) => !p.squid).length;
  const detail = active
    ? `鱿鱼第 ${game.squidRound || 1} 轮 · ${without} 人还没有鱿鱼`
    : '鱿鱼暂停 · 剩余不足 3 人';
  setLocalizedHTML(
    status,
    `<i class="squid-badge" aria-hidden="true"></i><span>${active ? `${without} 人未得` : '暂停'}</span>`,
  );
  setLocalizedAttribute(status, 'title', detail);
  setLocalizedAttribute(status, 'aria-label', detail);
  const paid = game.phase === 'done' ? game.squidSettlement : null,
    key = paid ? `${game.hand}:${game.replayAttempt || 0}:${paid.round}` : '';
  if (paid && key !== squidToastKey && !tutorial) {
    squidToastKey = key;
    const payer = game.players[paid.payerId];
    showToast(
      paid.payerId === 0
        ? `你没有鱿鱼，向 ${paid.payments.length} 位玩家共支付 ${format(paid.paid)} 筹码`
        : `${payer.name} 没有鱿鱼，向每位鱿鱼持有者支付 ${format(paid.payments[0]?.amount ?? 0)} 筹码`,
      4200,
    );
  }
}
function updateBet() {
  $('#bet-slider').dataset.raiseTo = String(bet);
  $('#bet-slider').setAttribute('aria-valuetext', format(bet));
  const legal = legalActions(game, 0);
  setLocalizedText($('#bet-value'), format(bet));
  const action = raiseCaption(
    { street: game.street, history: game.history, currentBet: game.currentBet, legal },
    bet,
  );
  setLocalizedHTML(
    $('#raise-button'),
    `<span class="button-label-desktop">${action}</span><span class="button-label-mobile" aria-hidden="true">${bet === (legal.allInTo ?? legal.maxRaiseTo) ? '全下' : '加注'}</span><strong>${format(bet)}</strong>`,
  );
  setLocalizedAttribute($('#raise-button'), 'aria-label', action + ' ' + format(bet));
}

function updateCoach(force = false) {
  const toggle = $('#hint-toggle');
  toggle.setAttribute('aria-pressed', String(hints));
  toggle.setAttribute('aria-checked', String(hints));
  setLocalizedAttribute(toggle, 'title', hints ? '牌桌提示已开启' : '牌桌提示已关闭');
  if (game.phase === 'idle' || dealGate.pending) {
    hintNotification.update({ enabled: false });
    return;
  }
  const p = game.players[0],
    legal = legalActions(game, 0),
    tip = tableHint(game, legal);
  const stage = game.phase === 'done' ? '本手复盘' : streets[game.street] + '策略';
  hintNotification.update({
    enabled: hints && !tutorial,
    key: `banner:${epoch}:${game.hand}:${game.street}:${game.phase === 'done' ? 'done' : legal.enabled ? `turn:${game.currentBet}:${p.bet}` : 'waiting'}`,
    text: tip,
    stage,
    force,
    notify:
      force ||
      game.phase === 'done' ||
      (!p.folded && (legal.enabled || game.hand !== lastHand || game.board.length !== lastBoard)),
  });
}
function schedule() {
  clearTimeout(timer);
  if (!activityClock.active || game.phase === 'idle' || dealGate.pending) return;
  const ticket = epoch;
  if (tutorial?.guided()) {
    const delay = tutorial.autoDelay();
    if (delay === null) return;
    timer = setTimeout(
      () => {
        if (!activityClock.active || ticket !== epoch || !tutorial?.guided()) return;
        const beat = tutorial.runAuto();
        if (beat.kind === 'bot') {
          if (beat.action === 'fold') soundEffect('fold');
          else if (beat.action === 'check') soundEffect('check');
          else {
            flyChips(beat.id);
            soundEffect();
          }
          if (beat.win) soundEffect('win');
        } else soundEffect(beat.kind);
        render();
        schedule();
      },
      Math.max(delay, tutorialHold()),
    );
    return;
  }
  if (tutorial && !tutorial.playing()) return;
  if (game.phase === 'done' || finishing) {
    botWait = null;
    dealWait = null;
    return;
  }
  if (game.phase === 'between') {
    botWait = null;
    if (!dealWait || dealWait.ticket !== ticket || dealWait.street !== game.street)
      dealWait = {
        ticket,
        street: game.street,
        deadline: activityClock.now() + (game.board.length === 5 ? 850 : 1000),
      };
    timer = setTimeout(
      () => {
        if (!activityClock.active || ticket !== epoch || game.phase !== 'between' || finishing)
          return;
        dealWait = null;
        advanceStreet(game);
        soundEffect(game.phase === 'done' ? 'win' : 'deal');
        render();
        schedule();
      },
      Math.max(0, dealWait.deadline - activityClock.now(), tutorialHold()),
    );
  } else if (game.actor !== 0) {
    dealWait = null;
    if (!botWait || !isBotTurnCurrent(game, botWait.plan)) {
      const startedAt = activityClock.now(),
        plan = planBotTurn(game);
      botWait = { plan, startedAt, deadline: startedAt + plan.delayMs };
    }
    const waiting = botWait;
    timer = setTimeout(
      () => {
        if (!activityClock.active || ticket !== epoch || botWait !== waiting || finishing) return;
        if (!isBotTurnCurrent(game, waiting.plan)) {
          botWait = null;
          schedule();
          return;
        }
        botWait = null;
        const id = game.actor,
          canCheck = legalActions(game, id).canCheck,
          d = executeBotTurn(game, waiting.plan, {
            waitedMs: activityClock.now() - waiting.startedAt,
          });
        const checked = d.action === 'check' || (d.action === 'call' && canCheck);
        if (d.action !== 'fold' && !checked) {
          flyChips(id);
          soundEffect();
        }
        if (checked) soundEffect('check');
        if (d.action === 'fold') soundEffect('fold');
        if (game.phase === 'done') soundEffect('win');
        render();
        schedule();
      },
      Math.max(0, waiting.deadline - activityClock.now(), tutorialHold()),
    );
  } else botWait = null;
}
// The tutorial's table waits until a fresh coach message has had time to be read.
function tutorialHold() {
  return tutorial ? tutorial.readingHold(activityClock.now()) : 0;
}
function heroAction(action, amount) {
  if (!activityClock.active || dealGate.pending) return false;
  if (!legalActions(game, 0).enabled) return false;
  if (tutorial && !tutorial.allows(action, amount)) return false;
  const legal = legalActions(game, 0);
  act(game, 0, action, amount);
  tutorial?.heroActed();
  if (action === 'raise' || (action === 'call' && legal.toCall > 0)) {
    flyChips(0);
    soundEffect();
  }
  if (action === 'check' || (action === 'call' && legal.canCheck)) soundEffect('check');
  if (action === 'fold') soundEffect('fold');
  if (game.phase === 'done') soundEffect('win');
  render();
  schedule();
  return true;
}
function canFastFinish() {
  return (
    game.players[0].folded &&
    !finishing &&
    (game.phase !== 'done' || (game.board.length < 5 && !game.practiceBoard))
  );
}
// Resolve after the browser has painted a frame (or shortly, when frames are
// paused); a zero timeout alone can run before any paint.
const nextFrame = () =>
  new Promise((resolve) => {
    const fallback = setTimeout(resolve, 50);
    requestAnimationFrame(() => {
      clearTimeout(fallback);
      setTimeout(resolve, 0);
    });
  });
async function continueDeal() {
  if (!canFastFinish()) return false;
  if (tutorial?.guided()) {
    if (!tutorial.finishHand()) return false;
    render();
    soundEffect('win');
    schedule();
    return true;
  }
  clearTimeout(timer);
  const waiting = botWait;
  botWait = null;
  const ticket = ++epoch;
  finishing = true;
  render();
  // Show "正在发牌…" before the remaining bot work starts. A settled fold-win
  // only completes its practice board and needs no wait.
  if (game.phase !== 'done') await nextFrame();
  try {
    let slice = performance.now();
    while (ticket === epoch && game.phase !== 'done') {
      // Bot decisions run in short slices so the page keeps painting. Streets
      // are not laid out one by one; the settled table renders once at the end.
      if (performance.now() - slice > 12) {
        await nextFrame();
        slice = performance.now();
      }
      await activityClock.waitUntilActive();
      if (ticket !== epoch) return false;
      if (game.phase === 'between') advanceStreet(game);
      else {
        if (waiting && isBotTurnCurrent(game, waiting.plan))
          executeBotTurn(game, waiting.plan, {
            expedited: true,
            waitedMs: activityClock.now() - waiting.startedAt,
          });
        else playBotTurn(game);
      }
    }
    await activityClock.waitUntilActive();
    if (ticket === epoch) completeBoardForPractice(game);
    return ticket === epoch && game.phase === 'done';
  } finally {
    if (ticket === epoch) {
      finishing = false;
      render();
      if (game.phase === 'done') soundEffect('win');
      schedule();
    }
  }
}
// A hand that reaches the final table or a new blind level announces it at
// the screen centre first; the cards are dealt once the notices finish.
let noticeHolding = false;
function playTableNotices() {
  noticeHolding = false;
  const notices = (game.notices || []).map((notice) => tableNoticeText(notice, format));
  if (tutorial || !notices.length) return 0;
  const ticket = epoch;
  noticeHolding = true;
  $('.game-surface').classList.add('notice-hold');
  effects.tableNotices(notices, {
    shown: (notice) => soundEffect(notice.sound),
    done() {
      if (ticket !== epoch) return;
      noticeHolding = false;
      $('.game-surface').classList.remove('notice-hold');
      lastHand = 0;
      render();
      soundEffect('deal');
    },
  });
  return notices.length * TABLE_NOTICE_MS;
}
function nextHand() {
  if (tutorial) return;
  playerObservations.capture(game);
  dealGate.cancel();
  heroTurnAttention.reset();
  cancelSoundEffects();
  heroTurnCue.reset();
  cancelSoundEffects();
  botWait = null;
  seatHandVisibility.clear();
  finishing = false;
  clearTimeout(timer);
  showdown.reset();
  epoch++;
  lastBoard = 0;
  stakesError = '';
  editingSmallBlind = false;
  $('#pot-dialog').close();
  effects.cancel();
  rebuying = false;
  if (game.over || tableChangePending()) {
    gameRecords.abandon(game);
    if (game.over) newRecordSession = true;
    const difficulty = game.difficulty;
    game = playerObservations.restore(
      newGame(requestedCount, requestedStakes, { variant: requestedVariant }),
    );
    game.difficulty = difficulty;
    handReview.reset();
    lastHand = 0;
  }
  // A refill left pending when the app closed is completed before dealing.
  if (needsHeroRebuy(game) && heroRebuysLeft(game)) rebuyHero(game);
  $('#table-change-note').hidden = true;
  applyBotSettings(game, pendingBotSettings);
  startHand(game);
  dealGate.begin(playTableNotices());
  gameRecords.begin(game, { newSession: newRecordSession });
  newRecordSession = false;
  const legal = legalActions(game, 0);
  bet = legal.enabled ? legalRaiseTo(game.bigBlind * 3, legal) : game.bigBlind * 3;
  render();
  if (!noticeHolding) soundEffect('deal');
  schedule();
}
// Refill and deal the next hand at once; the stack counts up during it.
function refillAndDeal() {
  if (!needsHeroRebuy(game) || !heroRebuysLeft(game)) return false;
  rebuyHero(game);
  // Half the chip leader, measured before this hand's blinds are posted.
  const added = game.players[0].stack;
  nextHand();
  rebuying = true;
  const ticket = epoch;
  effects.rebuy(
    $('.hero-identity'),
    $('#hero-stack'),
    { added, target: game.players[0].stack },
    () => {
      if (ticket !== epoch) return;
      rebuying = false;
      render();
    },
  );
  return true;
}
function advanceGame() {
  if (game.phase !== 'done' && game.phase !== 'idle') return false;
  if (!game.over && needsHeroRebuy(game)) return refillAndDeal();
  nextHand();
  return true;
}
function retryHand() {
  if (tutorial || !canRestartHand(game)) return false;
  dealGate.cancel();
  effects.cancel();
  rebuying = false;
  heroTurnAttention.reset();
  heroTurnCue.reset();
  cancelSoundEffects();
  botWait = null;
  seatHandVisibility.clear();
  finishing = false;
  clearTimeout(timer);
  showdown.reset();
  handReview.rollback(game, epoch);
  epoch++;
  $('#pot-dialog').close();
  document.querySelectorAll('.flying-chip').forEach((e) => {
    e.getAnimations().forEach((a) => a.cancel());
    e.remove();
  });
  restartHand(game);
  dealGate.begin(playTableNotices());
  gameRecords.begin(game);
  lastHand = 0;
  lastBoard = 0;
  bet = game.bigBlind * 3;
  render();
  if (!noticeHolding) soundEffect('deal');
  schedule();
  return true;
}
function potDetails() {
  return currentPots(game);
}
const escapePotText = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
function renderPotDetails(details, potGame = game) {
  const done = potGame.phase === 'done',
    hero = potGame.players[0],
    dialog = $('#pot-dialog'),
    expanded = new Set(
      dialog.open
        ? [...dialog.querySelectorAll('.pot-distribution[open]')].map((el) =>
            Number(el.dataset.potIndex),
          )
        : [],
    ),
    eligibilityLabel = (pot) =>
      pot.eligible.includes(0)
        ? '你可争夺'
        : done || hero.folded
          ? '你不参与此池'
          : hero.allin
            ? '超出你的全下额度'
            : '你尚未投入此池',
    contributions = (pot) =>
      pot.contributions
        .map(
          (c) =>
            `<li><span>${escapePotText(potGame.players[c.id].name)}${potGame.players[c.id].folded ? ' · 已弃牌' : potGame.players[c.id].allin ? ' · 全下' : ''}</span><b>${format(c.amount)}</b></li>`,
        )
        .join(''),
    crown = winnerIcon.replace('winner-icon', 'pot-winner-icon');
  dialog.classList.toggle('is-settled', done);
  setLocalizedText($('#pot-dialog-title'), done ? '本手结算' : '主池与边池');
  $('#pot-dialog-note').hidden = done;
  setLocalizedText(
    $('#pot-dialog-note'),
    done
      ? ''
      : '金额按当前投入显示；尚未行动的玩家需跟注才能保留相应资格。仅全下额度形成边池，未被跟注的部分待跟注或退还。',
  );
  setLocalizedHTML(
    $('#pot-dialog-content'),
    details.pots
      .map((pot) => {
        const participants = pot.eligible
          .map((id) => escapePotText(potGame.players[id].name))
          .join(getLocale().startsWith('zh') || getLocale() === 'ja' ? '、' : ', ');
        if (done) {
          const split = pot.awards.length > 1;
          return `<section class="pot-detail-card settled-pot" data-pot-index="${pot.index}">
        <div class="pot-detail-heading"><h3>${escapePotText(pot.label)}</h3>${split ? `<span class="pot-split-total">${format(pot.amount)} 筹码 · 平分</span>` : ''}</div>
        <div class="pot-awards">${pot.awards.map((a) => `<div class="pot-award" data-award-player="${a.id}"><span class="pot-award-player">${crown}<span><b>${escapePotText(potGame.players[a.id].name)}${split ? '' : ' 获胜'}</b><small>${escapePotText(a.label)}</small></span></span><strong>+${format(a.amount)}<small>筹码</small></strong></div>`).join('')}</div>
        <details class="pot-distribution" data-pot-index="${pot.index}"${expanded.has(pot.index) ? ' open' : ''}><summary>查看分配详情</summary><div class="pot-distribution-body"><p>${eligibilityLabel(pot)} · 结算资格：${participants}</p><h4>本池投入</h4><ul class="pot-contribution-list">${contributions(pot)}</ul>${split ? '<p class="pot-rounding-note">零头筹码按庄家左侧顺序分配。</p>' : ''}</div></details>
      </section>`;
        }
        const badge = pot.eligible.includes(0)
          ? `你有资格 · 可争夺人数：${pot.eligible.length}`
          : `${eligibilityLabel(pot)} · 可争夺人数：${pot.eligible.length}`;
        return `<section class="pot-detail-card" data-pot-index="${pot.index}"><div class="pot-detail-heading"><h3>${escapePotText(pot.label)}</h3><strong>${format(pot.amount)}<span>筹码</span></strong></div><div class="pot-eligibility ${pot.eligible.includes(0) ? 'hero-eligible' : ''}">${escapePotText(badge)}</div><p class="pot-player-list">可争夺：${participants}</p><details class="pot-contributions"><summary>查看本池投入</summary><ul>${contributions(pot)}</ul></details></section>`;
      })
      .join('') +
      details.refunds
        .map((r) =>
          done
            ? `<div class="pot-refund compact-refund" data-refund-player="${r.id}" aria-label="${escapePotText(potGame.players[r.id].name)} 未跟注的 ${format(r.amount)} 筹码已退还"><span>未跟注退还 <b>${escapePotText(potGame.players[r.id].name)}</b></span><strong>${format(r.amount)}</strong></div>`
            : `<div class="pot-refund"><span>待跟注或退还<b>${escapePotText(potGame.players[r.id].name)}</b></span><strong>${format(r.amount)}</strong></div>`,
        )
        .join(''),
  );
}

$('#fold-button').onclick = () => heroAction('fold');
$('#call-button').onclick = () => heroAction('call');
$('#raise-button').onclick = () => heroAction('raise', bet);
const handAdvance = createHandAdvanceGuard({
  button: $('#next-button'),
  token: () => `${epoch}:${game.hand}:${game.replayAttempt || 0}`,
});
$('#next-button').onclick = (event) => {
  if (handAdvance.allow(event)) advanceGame();
};
$('#restart-hand-button').onclick = retryHand;
$('#bet-slider').oninput = (e) => {
  const legal = legalActions(game, 0);
  if (!legal.enabled || !legal.canRaise) return;
  heroTurnAttention.engage();
  bet = raiseSelection.select(
    { currentBet: game.currentBet, pot: potSize(game), legal },
    e.target.value,
    game,
  );
  updateBet();
};
attachRaisePointer($('#bet-slider'), {
  context: () =>
    `${epoch}:${game.hand}:${game.replayAttempt || 0}:${game.street}:${game.history.length}`,
  limit: RAISE_SLIDER_MAX,
});
// Keyboard arrows keep their whole-chip precision on the nonlinear rail.
$('#bet-slider').onkeydown = (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key))
    return;
  const legal = legalActions(game, 0);
  if (!legal.enabled || !legal.canRaise) return;
  event.preventDefault();
  const amount =
    event.key === 'Home'
      ? legal.minRaiseTo
      : event.key === 'End'
        ? legal.maxRaiseTo
        : bet + (['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : -1) * chipUnitOf(game);
  raiseSelection.reset();
  bet = legalRaiseTo(amount, legal);
  event.currentTarget.value = raiseSliderPosition(
    { currentBet: game.currentBet, pot: potSize(game), legal },
    bet,
  );
  heroTurnAttention.engage();
  updateBet();
};
document.querySelectorAll('[data-preset]').forEach(
  (button) =>
    (button.onclick = () => {
      const legal = legalActions(game, 0);
      const target = presetRaiseTo(
        { currentBet: game.currentBet, pot: potSize(game), legal },
        button.dataset.preset,
      );
      if (target === null) return;
      heroTurnAttention.engage();
      raiseSelection.reset();
      bet = target;
      $('#bet-slider').value = raiseSliderPosition(
        { currentBet: game.currentBet, pot: potSize(game), legal },
        bet,
      );
      updateBet();
      syncTutorial();
    }),
);
$('#game-variant').onchange = (e) => {
  const variant = sanitizeVariant(e.target.value);
  if (variant !== e.target.value) return;
  requestedVariant = variant;
  savePreferences();
  if (!refreshWaitingTable()) renderStakesSettings();
};
$('#player-count').onchange = (e) => {
  const count = Number(e.target.value);
  if (!Number.isInteger(count) || count < 5 || count > 9) return;
  requestedCount = count;
  savePreferences();
  if (!refreshWaitingTable()) renderStakesSettings();
};
function refreshWaitingTable() {
  if (game.phase !== 'idle') return false;
  if (tableChangePending()) {
    const difficulty = game.difficulty;
    playerObservations.capture(game);
    game = playerObservations.restore(
      newGame(requestedCount, requestedStakes, { variant: requestedVariant }),
    );
    game.history = [];
    game.difficulty = difficulty;
  }
  applyBotSettings(game, pendingBotSettings);
  render();
  return true;
}
function renderStakesSettings() {
  const input = $('#small-blind-input');
  $('#small-blind-button').textContent = format(requestedStakes.smallBlind);
  $('#small-blind-button').hidden = editingSmallBlind;
  input.hidden = !editingSmallBlind;
  if (!editingSmallBlind) input.value = String(requestedStakes.smallBlind);
  input.setAttribute('aria-invalid', String(Boolean(stakesError)));
  $('#big-blind-value').textContent = format(requestedStakes.bigBlind);
  const structure = blindStructureText(requestedStakes, requestedCount, format);
  setLocalizedText($('#stakes-structure'), structure.settings);
  $('#stakes-error').hidden = !stakesError;
  setLocalizedText($('#stakes-error'), stakesError);
  const note = $('#stakes-change-note');
  note.hidden = sameStakes(requestedStakes, game.stakes);
  setLocalizedText(
    note,
    `下一手起始盲注${format(requestedStakes.smallBlind)}/${format(requestedStakes.bigBlind)}·筹码恢复为${format(requestedStakes.startingStack)}，统计重新开始`,
  );
  const variantNote = $('#variant-change-note');
  variantNote.hidden = requestedVariant === variantOf(game);
  setLocalizedText(
    variantNote,
    `下一手切换为${VARIANT_NAMES[requestedVariant]} · 筹码恢复 ${format(requestedStakes.startingStack)}，统计重新开始`,
  );
  setLocalizedText($('#variant-description'), VARIANT_DESCRIPTIONS[requestedVariant]);
  const countNote = $('#table-change-note');
  countNote.hidden = requestedCount === game.players.length;
  setLocalizedText(
    countNote,
    `下一手切换为 ${requestedCount} 人桌 · 筹码恢复 ${format(requestedStakes.startingStack)}，统计重新开始`,
  );
}
function requestStakes(value) {
  let stakes;
  try {
    stakes = validateStakes(value);
    if (!sameStakes(stakes, stakesFromSmallBlind(stakes.smallBlind)))
      throw Error(SMALL_BLIND_INPUT_ERROR);
  } catch {
    stakesError = SMALL_BLIND_INPUT_ERROR;
    renderStakesSettings();
    return false;
  }
  const changed = !sameStakes(requestedStakes, stakes);
  requestedStakes = stakes;
  stakesError = '';
  if (changed) savePreferences();
  if (!refreshWaitingTable()) renderStakesSettings();
  return changed;
}
function requestSmallBlind(value) {
  try {
    return requestStakes(stakesFromSmallBlind(value));
  } catch {
    stakesError = SMALL_BLIND_INPUT_ERROR;
    renderStakesSettings();
    return false;
  }
}
$('#small-blind-button').onclick = () => {
  editingSmallBlind = true;
  stakesError = '';
  $('#small-blind-input').value = String(requestedStakes.smallBlind);
  renderStakesSettings();
  $('#small-blind-input').focus();
  $('#small-blind-input').select();
};
$('#small-blind-input').oninput = (e) => requestSmallBlind(e.target.value);
$('#small-blind-input').onblur = () => {
  if (stakesError) return;
  editingSmallBlind = false;
  renderStakesSettings();
};
$('#small-blind-input').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    requestSmallBlind(e.target.value);
    if (!stakesError) {
      editingSmallBlind = false;
      renderStakesSettings();
      $('#small-blind-button').focus();
    }
  } else if (e.key === 'Escape') {
    e.preventDefault();
    stakesError = '';
    editingSmallBlind = false;
    renderStakesSettings();
    $('#small-blind-button').focus();
  }
};
function toggleOpponentHand(id) {
  const p = game.players[id];
  if (game.phase !== 'done' || !Number.isInteger(id) || id === 0 || !p) return false;
  const visible = !isSeatHandVisible(p);
  seatHandVisibility.set(id, visible);
  render();
  $(`[data-peek-player="${id}"]`).focus({ preventScroll: true });
  if (visible && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $(`#seat-hand-${id}`).animate([{ opacity: 0.2 }, { opacity: 1 }], {
      duration: 180,
      easing: 'ease-out',
    });
  }
  return true;
}
$('#seats').onclick = (e) => {
  const button = e.target.closest('[data-peek-player]');
  if (button) toggleOpponentHand(Number(button.dataset.peekPlayer));
};
$('#continue-deal-button').onclick = continueDeal;
$('#difficulty').onchange = (e) => {
  if (
    e.target.matches('input[name="difficulty"]') &&
    ['easy', 'normal', 'hard'].includes(e.target.value)
  ) {
    game.difficulty = e.target.value;
    setLocalizedText($('#difficulty-description'), difficultyPolicy(game.difficulty).description);
    savePreferences();
    if (game.phase === 'playing' && game.actor !== 0 && !finishing) schedule();
  }
};
function updateSound() {
  for (const [id, on, title] of [
    ['#sound-button', sound, sound ? '音效已开启' : '音效已关闭'],
    ['#music-button', music, music ? '背景音乐已开启' : '背景音乐已关闭'],
  ]) {
    const b = $(id);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-checked', String(on));
    setLocalizedAttribute(b, 'title', title);
  }
}
$('#sound-button').onclick = () => {
  sound = !sound;
  if (!sound) cancelSoundEffects();
  try {
    preferenceStorage.setItem('noir-sound', String(sound));
  } catch {}
  updateSound();
  if (sound) void unlockAudio().then(() => soundEffect('deal'));
};
$('#music-button').onclick = () => {
  music = !music;
  backgroundMusic.setEnabled(music);
  try {
    preferenceStorage.setItem('noir-music', String(music));
  } catch {}
  updateSound();
  if (music) void unlockAudio();
};
function updateVibration() {
  const b = $('#vibration-button');
  b.setAttribute('aria-pressed', String(vibration));
  b.setAttribute('aria-checked', String(vibration));
  setLocalizedAttribute(b, 'title', vibration ? '振动已开启' : '振动已关闭');
}
$('#vibration-button').onclick = () => {
  vibration = !vibration;
  try {
    preferenceStorage.setItem('noir-vibration', String(vibration));
  } catch {}
  updateVibration();
  if (vibration)
    heroTurnCue.acknowledge(
      `${game.hand}:${game.replayAttempt || 0}:${game.street}:${game.history?.length || 0}`,
    );
  if (vibration)
    Promise.resolve()
      .then(() => notifyHeroTurn())
      .catch(() => {});
  syncTurnAttention();
};
$('#hint-toggle').onclick = () => {
  hints = !hints;
  try {
    preferenceStorage.setItem('noir-hints', String(hints));
  } catch {}
  updateCoach(true);
};
$('#reset-button').onclick = () => $('#reset-dialog').showModal();
const potScrollLock = createDialogScrollLock($('#pot-dialog'));
$('#pot-details-button').onclick = () => {
  selectedPotSnapshot = null;
  renderPotDetails(potDetails());
  potScrollLock.open();
};
$('#pot-dialog').addEventListener('close', () => {
  selectedPotSnapshot = null;
  renderPotDetails(potDetails());
});
document
  .querySelectorAll('.close-dialog')
  .forEach((b) => (b.onclick = () => b.closest('dialog').close()));
document.querySelectorAll('dialog').forEach((d) =>
  d.addEventListener('click', (e) => {
    // A stray tap beside a lesson card must not throw away the tutorial.
    if (e.target === d && d.id !== 'tutorial-dialog') {
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        d.close();
    }
  }),
);
$('#confirm-reset').onclick = () => {
  playerObservations.capture(game);
  gameRecords.abandon(game);
  newRecordSession = true;
  handReview.reset();
  const difficulty = game.difficulty;
  clearTimeout(timer);
  game = playerObservations.restore(newGame(requestedCount, requestedStakes));
  game.difficulty = difficulty;
  lastHand = 0;
  // Closing returns focus to the reset button below the table; the new game
  // starts from the top of the page.
  $('#reset-dialog').close();
  window.scrollTo(0, 0);
  nextHand();
};
// The tutorial borrows the real table: `game` points at a scripted hand while
// the live hand waits untouched, so rendering, chips and motion are the real ones.
function clearTableMotion() {
  clearTimeout(timer);
  epoch++;
  botWait = null;
  dealWait = null;
  finishing = false;
  dealGate.cancel();
  effects.cancel();
  rebuying = false;
  heroTurnAttention.reset();
  heroTurnCue.reset();
  cancelSoundEffects();
  seatHandVisibility.clear();
  showdown.reset();
  $('#pot-dialog').close();
  document.querySelectorAll('.flying-chip').forEach((e) => {
    e.getAnimations().forEach((a) => a.cancel());
    e.remove();
  });
}
// Back leaves the tutorial and returns to the paused table, like its exit button.
const tutorialHistory = historyLayers.register('tutorial', () => exitTutorial());
function enterTutorial() {
  if (tutorial) return;
  const remaining = botWait ? Math.max(0, botWait.deadline - activityClock.now()) : null;
  tutorialReturn = {
    game,
    bet,
    botWait,
    remaining,
    visibility: new Map(seatHandVisibility),
  };
  clearTableMotion();
  tutorial = createTutorial(game.stakes);
  document.querySelectorAll('dialog[open]').forEach((dialog) => {
    if (dialog.id !== 'orientation-dialog') dialog.close();
  });
  window.scrollTo(0, 0);
  tutorialHistory.open();
  syncTutorial();
}
function exitTutorial() {
  if (!tutorial) return false;
  tutorialHistory.close();
  clearTableMotion();
  tutorial = null;
  tutorialCoach.hide();
  const saved = tutorialReturn;
  tutorialReturn = null;
  game = saved.game;
  bet = saved.bet;
  if (saved.botWait && isBotTurnCurrent(game, saved.botWait.plan))
    botWait = { ...saved.botWait, deadline: activityClock.now() + saved.remaining };
  for (const [id, visible] of saved.visibility) seatHandVisibility.set(id, visible);
  lastHand = game.hand;
  lastBoard = (game.practiceBoard || game.board).length;
  render();
  schedule();
  return true;
}
function tutorialDeal() {
  clearTableMotion();
  game = tutorial.game;
  lastHand = 0;
  lastBoard = 0;
  window.scrollTo(0, 0);
  const legal = legalActions(game, 0);
  bet = legal.enabled ? legalRaiseTo(game.bigBlind * 3, legal) : game.bigBlind * 3;
  render();
  soundEffect('deal');
  schedule();
}
function runTutorialCommand(command) {
  if (!tutorial) return;
  if (command === 'exit') exitTutorial();
  else if (command === 'deal') tutorialDeal();
  else {
    render();
    schedule();
  }
}
const tutorialCoach = createTutorialCoach({
  onNext() {
    if (tutorial?.next()) runTutorialCommand('continue');
  },
  onAnswer(index) {
    tutorial?.answer(index);
    syncTutorial();
  },
  onPrimary: () => runTutorialCommand(tutorial?.primary()),
  onSecondary: () => runTutorialCommand(tutorial?.secondary()),
  onExit: exitTutorial,
});
function syncTutorial() {
  if (!tutorial) return;
  const view = tutorial.view(format);
  tutorial.markShown(view, activityClock.now());
  if (view.raiseTarget !== null && !view.allowed.preset && bet !== view.raiseTarget) {
    bet = view.raiseTarget;
    $('#bet-slider').value = bet;
    updateBet();
  }
  tutorialCoach.update(view, bet);
}
document.addEventListener('noir:tutorial-exit', exitTutorial);
document.addEventListener('noir:locale-changed', syncTutorial);

async function returnToTable(event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  const dialogs = [...document.querySelectorAll('dialog[open]')].reverse();
  const closed = dialogs
    .filter((dialog) => dialog.id !== 'orientation-dialog')
    .map((dialog) => {
      const done = new Promise((resolve) =>
        dialog.addEventListener('close', resolve, { once: true }),
      );
      dialog.close();
      return done;
    });
  exitTutorial();
  await Promise.all(closed);
  // A dialog over a record has its own history entry above the records route.
  await historyLayers.whenClosed();
  recordsView.returnToGame();
}
const tableBrand = $('.header .brand');
tableBrand.addEventListener('click', returnToTable);
// Modal dialogs make the underlying header inert, so offer the same action inside.
for (const heading of document.querySelectorAll('dialog > .dialog-header')) {
  const brand = tableBrand.cloneNode(true);
  brand.classList.add('dialog-brand');
  brand.addEventListener('click', returnToTable);
  heading.prepend(brand);
}

function publicState() {
  const details = potDetails();
  return {
    tutorial: tutorial ? tutorial.view() : null,
    entryState: game.phase === 'idle' ? 'waiting' : dealGate.pending ? 'dealing' : 'playing',
    playerCount: game.players.length,
    variant: variantOf(game),
    requestedVariant,
    squid:
      squidActive(game) === null
        ? null
        : {
            active: squidActive(game),
            round: game.squidRound || 1,
            holders: game.players.filter((p) => p.squid).map((p) => p.name),
            settlement: game.squidSettlement ? { ...game.squidSettlement } : null,
          },
    stakes: { ...game.stakes },
    requestedStakes: { ...requestedStakes },
    pendingStakes: !sameStakes(requestedStakes, game.stakes),
    smallBlind: game.smallBlind,
    bigBlind: game.bigBlind,
    blindLevel: game.levelIndex ?? 0,
    finalTable: !!game.finalTable,
    chipUnit: chipUnitOf(game),
    emotionMode: game.emotionMode,
    canContinue: canFastFinish(),
    replayAttempt: game.replayAttempt || 0,
    canRestart: canRestartHand(game),
    rebuysLeft: heroRebuysLeft(game),
    needsRebuy: needsHeroRebuy(game),
    over: game.over ? { ...game.over } : null,
    hand: game.hand,
    sessionNumber: gameRecords.sessionNumber(),
    recordsRoute: recordsView.route(),
    dealer: game.players[game.dealer].name,
    seatOrder: 'clockwise',
    street: streets[game.street],
    phase: game.phase,
    actor: game.actor === 0 ? '你' : game.players[game.actor]?.name || null,
    pot: game.phase === 'done' ? game.potAtShowdown : potSize(game),
    pots: details.pots.map((p) => ({
      label: p.label,
      amount: p.amount,
      eligible: p.eligible.map((id) => game.players[id].name),
      awards: p.awards.map((a) => ({
        name: game.players[a.id].name,
        amount: a.amount,
        label: a.label,
      })),
    })),
    uncalled: details.refunds.map((r) => ({
      name: game.players[r.id].name,
      amount: r.amount,
      returned: game.phase === 'done',
    })),
    board: (game.practiceBoard || game.board).map((c) => rankText(c.rank) + c.symbol),
    settlementBoard: game.board.map((c) => rankText(c.rank) + c.symbol),
    practiceRunout: !!game.practiceBoard,
    hole: game.players[0].hole.map((c) => rankText(c.rank) + c.symbol),
    stack: game.players[0].stack,
    legal: legalActions(game, 0),
    players: game.players.map((p) => ({
      id: p.id,
      name: p.name,
      position: seatPosition(game, p.id),
      stack: p.stack,
      folded: p.folded,
      allin: p.allin,
      bet: p.bet,
      out: !!p.out,
      place: p.place ?? null,
      action: p.action,
      lastAction: p.lastAction ? { ...p.lastAction } : null,
      ...(p.id
        ? {
            botProfile: p.botProfile,
            mood: game.emotionMode === 'off' ? 'steady' : p.botMood.kind,
            botStats: { ...p.botStats },
          }
        : {}),
      ...(isSeatHandVisible(p) ? { cards: p.hole.map((c) => rankText(c.rank) + c.symbol) } : {}),
    })),
    result: game.result || null,
  };
}
function setStakes(value) {
  if (tutorial) return false;
  const stakes = validateStakes(value);
  if (!sameStakes(game.stakes, stakes)) gameRecords.abandon(game);
  const changed = configureStakes(game, stakes);
  const requestedChanged = !sameStakes(requestedStakes, stakes);
  if (!changed && !requestedChanged) return false;
  requestedStakes = stakes;
  stakesError = '';
  savePreferences();
  if (!changed) {
    renderStakesSettings();
    return true;
  }
  handReview.reset();
  lastHand = 0;
  nextHand();
  return true;
}
window.noir = {
  getState: publicState,
  getRecords: () => gameRecords.sessions(),
  getRecordRoute: () => recordsView.route(),
  setStakes,
  requestStakes,
  requestSmallBlind,
  requestVariant(value) {
    if (tutorial || sanitizeVariant(value) !== value) return false;
    $('#game-variant').value = value;
    $('#game-variant').dispatchEvent(new Event('change'));
    return true;
  },
};
function registerTools() {
  const context = document.modelContext;
  if (!context?.registerTool) return;
  const lifecycle = new AbortController();
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) lifecycle.abort();
  });
  const register = (tool) => {
    try {
      Promise.resolve(context.registerTool(tool, { signal: lifecycle.signal })).catch(() => {});
    } catch {}
  };
  register({
    name: 'read_poker_table',
    title: '读取当前牌桌',
    description:
      'Read the public poker table and your legal actions. Does not reveal opponents hidden cards.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    execute: (input) => {
      if (!input || typeof input !== 'object' || Object.keys(input).length)
        throw Error('请传入空对象。');
      return publicState();
    },
  });
  register({
    name: 'play_poker_action',
    title: '在牌桌行动',
    description:
      'Complete your turn by folding, checking, calling or raising to a total street amount. Only succeeds on your turn.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['fold', 'check', 'call', 'raise'] },
        amount: { type: 'integer', minimum: 0 },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
    execute: (input) => {
      if (
        !input ||
        typeof input !== 'object' ||
        Object.keys(input).some((k) => !['action', 'amount'].includes(k)) ||
        !['fold', 'check', 'call', 'raise'].includes(input.action)
      )
        throw Error('无效的行动。');
      if (!legalActions(game, 0).enabled) throw Error('还没有轮到你。');
      if (input.action === 'raise' && !Number.isInteger(input.amount))
        throw Error('加注需要整数总额。');
      heroAction(input.action, input.amount);
      return publicState();
    },
  });
  register({
    name: 'restart_current_poker_hand',
    title: '重打这手牌',
    description:
      'Restart a completed hand with the same original hole cards, deck order, button and starting stacks. Undo its previous payout and statistics. The bots respond again to your choices. Does not reveal hidden cards.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false },
    execute: (input) => {
      if (!input || typeof input !== 'object' || Object.keys(input).length)
        throw Error('请传入空对象。');
      if (tutorial) throw Error('新手引导进行中。');
      if (!retryHand()) throw Error('本手尚未结束，或缺少原始发牌记录。');
      return publicState();
    },
  });
  register({
    name: 'start_next_poker_hand',
    title: '开始下一手',
    description:
      'Deal the next hand after the current hand has ended. If you lost every chip, use one of your three refills first; after the game ends, start the next game.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false },
    execute: (input) => {
      if (!input || typeof input !== 'object' || Object.keys(input).length)
        throw Error('请传入空对象。');
      if (tutorial) throw Error('新手引导进行中。');
      if (game.phase !== 'done') throw Error('当前牌局尚未结束。');
      advanceGame();
      return publicState();
    },
  });
}
updateSound();
updateVibration();
let audioSuspend = null;
// Set from the native pause signal until the app reports active or resumed again.
let nativePausing = false;
const syncMusic = (active = activityClock.active) =>
  backgroundMusic.setActive(active && !document.hidden && !nativePausing);
// Warm a previously unlocked context on foreground return even when music is
// off, so the next bot cue is heard and the first hero tap never wakes a cold DAC.
function warmAudio() {
  if (sound && audioUnlocked && audio && audio.state !== 'running' && audio.state !== 'closed')
    void Promise.resolve(audio.resume()).catch(() => {});
}
function syncActivity() {
  const active = appActive && !isOrientationBlocked();
  syncMusic(active);
  hintNotification.setActive(active && !document.hidden);
  const changed = activityClock.setActive(active);
  dealGate.setActive(active && !document.hidden);
  syncTurnAttention();
  if (!changed) return;
  clearTimeout(audioSuspend);
  audioSuspend = null;
  if (!active) {
    clearTimeout(timer);
    cancelSoundEffects();
    // Let the music finish its audio-clock fade before the shared context stops.
    audioSuspend = setTimeout(() => {
      audioSuspend = null;
      if (!activityClock.active && audio?.state === 'running') void audio.suspend().catch(() => {});
    }, MUSIC_PAUSE_FADE_MS + 60);
  } else {
    if (!document.hidden && !nativePausing) warmAudio();
    schedule();
  }
}
document.addEventListener('noir:app-pausing', () => {
  nativePausing = true;
  syncMusic();
  cancelSoundEffects();
});
document.addEventListener('noir:app-resuming', () => {
  nativePausing = false;
  syncMusic();
  if (activityClock.active && !document.hidden) warmAudio();
});
document.addEventListener('noir:app-state', ({ detail }) => {
  if (typeof detail?.active !== 'boolean') return;
  appActive = detail.active;
  if (appActive) nativePausing = false;
  if (!appActive) {
    playerObservations.capture(game);
    void playerObservations.flush();
  }
  syncActivity();
});
document.addEventListener('noir:orientation-state', syncActivity);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    playerObservations.capture(game);
    void playerObservations.flush();
    cancelSoundEffects();
  } else if (activityClock.active && !nativePausing) {
    warmAudio();
  }
  dealGate.setActive(activityClock.active && !document.hidden);
  syncMusic();
  syncTurnAttention();
  hintNotification.setActive(activityClock.active && !document.hidden);
});
window.addEventListener('pagehide', (event) => {
  playerObservations.capture(game);
  void playerObservations.flush();
  cancelSoundEffects();
  backgroundMusic.setActive(false);
  heroTurnAttention.reset();
  handAdvance.reset();
  if (event.persisted) return;
  handAdvance.destroy();
  dealGate.cancel();
  backgroundMusic.dispose();
  hintNotification.destroy();
  hintMarquee.destroy();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    syncMusic();
    if (activityClock.active && !document.hidden && !nativePausing) warmAudio();
    syncTurnAttention();
    updateCoach(true);
  }
});
$('#join-table-button').onclick = () => {
  if (game.phase !== 'idle' || !activityClock.active) return;
  nextHand();
};
document.addEventListener(
  'noir:ready',
  () => {
    syncMusic();
  },
  { once: true },
);
refreshWaitingTable();
recordsView.initialize();
registerTools();
