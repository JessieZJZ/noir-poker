import { BACKGROUND_MUSIC_VOLUME, loopFor, loopPosition } from '../ui/background-music.js';
import {
  createMusicFade,
  MUSIC_ENTRY_FADE_MS,
  MUSIC_PAUSE_FADE_MS,
  MUSIC_RESUME_FADE_MS,
} from '../ui/music-fade.js';

// Decode the local AAC once. BufferSource plays from the start, then loops the
// musical period on the audio clock, without a JS timer, a second player or a
// fresh decoder at the end of each lap.
export function createWechatLoopPlayer(wx, { loadSource, schedule, unschedule, now, fallback }) {
  let context;
  try {
    if (!wx.createWebAudioContext || !wx.getFileSystemManager) return fallback();
    context = wx.createWebAudioContext();
  } catch {
    return fallback();
  }
  let gain, buffer, loop, node, loading, backup, suspending, rampTimer;
  let wanted = false,
    disposed = false,
    closed = false,
    entered = false,
    gainBusy = false,
    offset = null,
    started = 0,
    rampStartedAt = 0,
    rampDurationMs = 0;
  const canRamp = (target = gain) =>
    typeof target?.gain?.linearRampToValueAtTime === 'function' &&
    typeof target?.gain?.setValueAtTime === 'function';
  const fade = createMusicFade({
    schedule,
    unschedule,
    now,
    setVolume(value) {
      if (!gain || closed) return;
      gain.gain.cancelScheduledValues?.(0);
      gain.gain.value = value * BACKGROUND_MUSIC_VOLUME;
    },
  });
  function cancelRampTimer() {
    if (rampTimer !== undefined) unschedule(rampTimer);
    rampTimer = undefined;
  }
  function cancelSuspend() {
    if (suspending !== undefined) unschedule(suspending);
    suspending = undefined;
  }
  // With `fade`, ramp to silence on the audio clock and stop at its end.
  function stop(fadeOut = false) {
    cancelRampTimer();
    if (!node) return false;
    offset = loopPosition(offset + Math.max(0, context.currentTime - started), loop);
    const previous = node,
      previousGain = gain;
    node = null;
    previous.onended = null;
    if (fadeOut && canRamp(previousGain)) {
      const at = context.currentTime;
      // Estimate in-progress audio-clock fade-in level if paused before settling.
      let value = previousGain.gain.value;
      if (rampDurationMs > 0 && value === 0) {
        const elapsed = Math.max(0, (at - rampStartedAt) * 1000);
        value = Math.min(1, elapsed / rampDurationMs) * BACKGROUND_MUSIC_VOLUME;
      }
      rampDurationMs = 0;
      previousGain.gain.cancelScheduledValues?.(at);
      previousGain.gain.setValueAtTime(value, at);
      previousGain.gain.linearRampToValueAtTime(0, at + MUSIC_PAUSE_FADE_MS / 1000);
      // Detach so a quick resume allocates a fresh GainNode rather than cutting
      // this fading voice mid-waveform.
      gainBusy = true;
      try {
        previous.stop(at + MUSIC_PAUSE_FADE_MS / 1000 + 0.02);
      } catch {}
      previous.onended = () => {
        try {
          previous.disconnect();
          if (previousGain !== gain) previousGain.disconnect();
        } catch {}
      };
      return true;
    }
    rampDurationMs = 0;
    try {
      previous.stop();
    } catch {}
    try {
      previous.disconnect();
    } catch {}
    return false;
  }
  function close() {
    if (closed) return;
    cancelSuspend();
    cancelRampTimer();
    stop();
    fade.pause();
    try {
      gain?.disconnect();
    } catch {}
    closed = true;
    buffer = null;
    try {
      Promise.resolve(context.close()).catch(() => {});
    } catch {}
  }
  function useFallback() {
    if (disposed || backup) return;
    close();
    backup = fallback();
    if (wanted) backup.play();
  }
  async function start() {
    if (!wanted || disposed || closed || backup) return;
    try {
      // WeChat may leave resume() pending when no state change is needed.
      // Its native transition can also be synchronous before that Promise
      // settles. Use the observed state, without delaying a ready audio source.
      if (context.state !== 'running') {
        const resumed = context.resume();
        if (context.state !== 'running') await resumed;
        else Promise.resolve(resumed).catch(useFallback);
      }
      if (!wanted || disposed || closed || context.state !== 'running' || !buffer || node) return;
      if (gainBusy) {
        const fresh = context.createGain();
        fresh.gain.value = 0;
        fresh.connect(context.destination);
        gain = fresh;
        gainBusy = false;
      }
      const voiceGain = gain;
      const next = context.createBufferSource();
      next.buffer = buffer;
      next.loop = true;
      next.loopStart = loop.start;
      next.loopEnd = loop.end;
      next.connect(voiceGain);
      next.onended = () => {
        if (node === next && wanted) useFallback();
      };
      node = next;
      started = context.currentTime;
      offset ??= loop.start;
      if (canRamp(voiceGain)) {
        // Sample-accurate audio-clock fade-in avoids 40 ms JS staircase steps
        // that cause zipper crackle during setData card animations.
        const duration = entered ? MUSIC_RESUME_FADE_MS : MUSIC_ENTRY_FADE_MS;
        entered = true;
        rampStartedAt = started;
        rampDurationMs = duration;
        cancelRampTimer();
        voiceGain.gain.cancelScheduledValues?.(started);
        voiceGain.gain.setValueAtTime(0, started);
        voiceGain.gain.linearRampToValueAtTime(BACKGROUND_MUSIC_VOLUME, started + duration / 1000);
        next.start(0, offset);
        rampTimer = schedule(() => {
          rampTimer = undefined;
          rampDurationMs = 0;
          if (gain === voiceGain && !closed && wanted)
            voiceGain.gain.value = BACKGROUND_MUSIC_VOLUME;
        }, duration);
      } else {
        next.start(0, offset);
        fade.start();
      }
    } catch {
      useFallback();
    }
  }
  try {
    gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(context.destination);
  } catch {
    useFallback();
  }
  return {
    get playing() {
      return backup ? backup.playing : !!node && !closed && context.state === 'running';
    },
    play() {
      if (disposed) return;
      wanted = true;
      if (backup) return backup.play();
      cancelSuspend();
      void start();
      if (!loading)
        loading = Promise.resolve()
          .then(loadSource)
          .then(
            (path) =>
              new Promise((resolve, reject) => {
                if (disposed || closed) return resolve(null);
                wx.getFileSystemManager().readFile({
                  filePath: path,
                  success: ({ data }) => resolve(data),
                  fail: reject,
                });
              }),
          )
          .then((data) => {
            if (!data || disposed || closed) return null;
            return new Promise((resolve, reject) => context.decodeAudioData(data, resolve, reject));
          })
          .then((decoded) => {
            if (disposed || closed) return;
            if (!decoded?.duration) throw Error('Empty music buffer');
            buffer = decoded;
            loop = loopFor(decoded.duration);
            return start();
          })
          .catch(useFallback);
      return loading;
    },
    pause() {
      wanted = false;
      if (backup) return backup.pause();
      if (closed) return;
      cancelSuspend();
      if (!stop(true)) {
        fade.pause();
        Promise.resolve(context.suspend()).catch(() => {});
        return;
      }
      fade.hold();
      suspending = schedule(() => {
        suspending = undefined;
        if (!wanted && !closed) Promise.resolve(context.suspend()).catch(() => {});
      }, MUSIC_PAUSE_FADE_MS + 60);
    },
    dispose() {
      disposed = true;
      wanted = false;
      backup?.dispose();
      close();
    },
  };
}
