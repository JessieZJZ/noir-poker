// Synthesized table cues (everything but the recorded chip stack), with no
// dependency on the recording so the WeChat main package can generate them.
export const SOUND_SAMPLE_RATE = 44100;
export const SYNTHESIZED_SOUND_CUES = ['fold', 'check', 'deal', 'win'];
// Keep the already audible wooden check and deal unchanged. Softer actions
// carry more sustained midrange energy for small phone speakers.
export const SOUND_TARGET_RMS = { fold: 0.25, check: 0.16, deal: 0.16, win: 0.24 };
export const SOUND_PEAK_CEILING = 0.78;
const SYNTH_PEAK_CEILING = 0.7;
const triangle = (phase) => (2 / Math.PI) * Math.asin(Math.sin(phase));
const envelope = (t, peak, attack, end, power = 2.3) =>
  t < 0 || t >= end
    ? 0
    : t < attack
      ? 0.0001 * Math.pow(peak / 0.0001, t / attack)
      : peak * Math.pow(1 - (t - attack) / (end - attack), power);
const fallingPhase = (t, from, to, end) => {
  const k = Math.log(to / from) / end;
  return 2 * Math.PI * ((from * Math.expm1(k * Math.min(t, end))) / k + Math.max(0, t - end) * to);
};
// Smooth zero-phase peak envelope limiting keeps sustained cues (fold, win)
// loud on phone speakers without flattening individual waveform cycles, which
// otherwise creates odd-harmonic and intermodulation buzz.
function smoothEnvelopeMaster(data, targetRms, ceiling = 0.68) {
  const work = Float64Array.from(data),
    halfWin = Math.round(0.01 * SOUND_SAMPLE_RATE),
    smoothHalf = Math.round(0.008 * SOUND_SAMPLE_RATE),
    required = new Float64Array(work.length);
  for (let iter = 0; iter < 6; iter++) {
    const rms = Math.sqrt(work.reduce((sum, value) => sum + value * value, 0) / work.length),
      boost = targetRms / rms;
    for (let i = 0; i < work.length; i++) work[i] *= boost;
    for (let i = 0; i < work.length; i++) {
      let localPeak = 0;
      const lo = Math.max(0, i - halfWin),
        hi = Math.min(work.length - 1, i + halfWin);
      for (let j = lo; j <= hi; j++) {
        const absolute = Math.abs(work[j]);
        if (absolute > localPeak) localPeak = absolute;
      }
      required[i] = localPeak > ceiling ? ceiling / localPeak : 1;
    }
    let gainEnv = required;
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float64Array(gainEnv.length);
      let sum = 0,
        count = 0;
      for (let j = 0; j <= Math.min(gainEnv.length - 1, smoothHalf); j++) {
        sum += gainEnv[j];
        count++;
      }
      for (let i = 0; i < gainEnv.length; i++) {
        next[i] = sum / count;
        if (i + smoothHalf + 1 < gainEnv.length) {
          sum += gainEnv[i + smoothHalf + 1];
          count++;
        }
        if (i - smoothHalf >= 0) {
          sum -= gainEnv[i - smoothHalf];
          count--;
        }
      }
      gainEnv = next;
    }
    for (let i = 0; i < work.length; i++) work[i] *= gainEnv[i];
  }
  const peak = work.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  if (peak > ceiling) for (let i = 0; i < work.length; i++) work[i] *= ceiling / peak;
  for (let i = 0; i < data.length; i++) data[i] = Math.round(work[i] * 32767) / 32768 || 0;
  data[0] = 0;
  data[data.length - 1] = 0;
  return data;
}
export function synthSamples(kind) {
  if (!SYNTHESIZED_SOUND_CUES.includes(kind)) throw new RangeError('Unknown synthesized cue');
  const duration = { fold: 0.18, check: 0.22, deal: 0.28, win: 0.36 }[kind];
  const data = new Float32Array(Math.round(duration * SOUND_SAMPLE_RATE));
  const noise = new Float32Array(Math.ceil(0.025 * SOUND_SAMPLE_RATE));
  // Fixed noise is shared too; two taps reuse the same damped wooden attack.
  let seed = 731,
    x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  const w = (2 * Math.PI * 850) / SOUND_SAMPLE_RATE,
    alpha = Math.sin(w) / (2 * 0.7);
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const x = ((seed / 4294967296) * 2 - 1) * Math.exp((-6 * i) / noise.length);
    const y =
      (alpha / (1 + alpha)) * (x - x2) +
      ((2 * Math.cos(w)) / (1 + alpha)) * y1 -
      ((1 - alpha) / (1 + alpha)) * y2;
    noise[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  for (let i = 0; i < data.length; i++) {
    const t = i / SOUND_SAMPLE_RATE;
    let value = 0;
    if (kind === 'check') {
      for (const [index, offset] of [0, 0.14].entries()) {
        const dt = t - offset;
        if (dt < 0 || dt >= 0.08) continue;
        const strength = index ? 0.8 : 1;
        value +=
          strength *
          ((noise[Math.floor(dt * SOUND_SAMPLE_RATE)] || 0) * 0.64 * Math.min(1, dt / 0.002) +
            triangle(fallingPhase(dt, 165, 80, 0.045)) * envelope(dt, 0.28, 0.002, 0.065));
      }
    } else if (kind === 'fold') {
      const phase = fallingPhase(t, 260, 95, 0.16),
        tail = t > 0.16 ? 0.5 * (1 + Math.cos(Math.PI * Math.min(1, (t - 0.16) / 0.018))) : 1;
      value =
        (triangle(phase) * 0.55 + Math.sin(phase * 5) * 0.45 + Math.sin(phase * 9) * 0.2) *
        envelope(t, 0.288, 0.012, 0.178, 1.05) *
        tail;
    } else {
      const notes = kind === 'win' ? [440, 554, 659] : [820, 570];
      for (const [index, hz] of notes.entries()) {
        const dt = t - index * 0.08;
        if (dt < 0 || dt >= 0.2) continue;
        const phase = 2 * Math.PI * hz * dt;
        const oscillator =
          kind === 'deal'
            ? triangle(phase)
            : Math.sin(phase) + Math.sin(phase * 2) * 0.2 + Math.sin(phase * 3) * 0.45;
        value += oscillator * envelope(dt, 0.2, 0.015, 0.16, kind === 'win' ? 2 : 2.3);
      }
    }
    data[i] = value;
  }
  if (kind === 'fold' || kind === 'win')
    return smoothEnvelopeMaster(data, kind === 'fold' ? 0.228 : 0.238);
  // Keep check and deal byte-identical to their verified PCM fingerprints.
  const rms = Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length),
    gain = SOUND_TARGET_RMS[kind] / rms;
  for (let i = 0; i < data.length; i++) {
    const sample = data[i] * gain,
      absolute = Math.abs(sample),
      knee = 0.6,
      headroom = SYNTH_PEAK_CEILING - knee,
      limited =
        absolute <= knee
          ? sample
          : Math.sign(sample) * (knee + headroom * Math.tanh((absolute - knee) / headroom));
    // The shared quantization makes Web Audio and generated WAVs identical.
    data[i] = Math.round(limited * 32767) / 32768 || 0;
  }
  return data;
}

// 16-bit mono PCM WAV of already quantized samples, byte-identical on every
// platform (WeChat writes these to user files instead of packaging them).
export function soundWav(samples, sampleRate = SOUND_SAMPLE_RATE) {
  const bytes = new ArrayBuffer(44 + samples.length * 2),
    view = new DataView(bytes),
    text = (offset, value) =>
      [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.round(sample * 32768), true));
  return bytes;
}
// Bump whenever a synthesized cue's samples change; cached WeChat files use it.
export const SOUND_SYNTH_VERSION = 2;

export function limitSoundMix(sample, knee = SOUND_PEAK_CEILING) {
  const headroom = 0.92 - knee,
    absolute = Math.abs(sample);
  return absolute <= knee
    ? sample
    : Math.sign(sample) * (knee + headroom * Math.tanh((absolute - knee) / headroom));
}

// The limiter starts just above the loudest single cue, so each cue alone and
// the music alone pass at unity.
export const SOUND_LIMIT_THRESHOLD_DB = -2;
const LIMIT_RATIO = 20;
// Above the limiter's settled output; only its first milliseconds reach it.
export const SOUND_SAFETY_KNEE = 0.86;

// Web Audio's compressor adds makeup gain of (1 / curve(1.0))^0.6 (spec,
// DynamicsCompressorNode processing). Undo it so unlimited audio stays at unity.
export function soundLimiterTrim(thresholdDb = SOUND_LIMIT_THRESHOLD_DB, ratio = LIMIT_RATIO) {
  const fullRangeDb = thresholdDb + -thresholdDb / ratio;
  return Math.pow(10, fullRangeDb / 20) ** 0.6;
}

// Mobile WebViews can underrun tiny default 'interactive' render buffers while
// compositing card deals or dialogs. 'balanced' adds buffer headroom without
// perceptible tap delay, falling back cleanly if options are unsupported.
export function createAudioContext({
  mobile = false,
  Ctor = globalThis.AudioContext || globalThis.webkitAudioContext,
} = {}) {
  if (!Ctor) return null;
  if (mobile) {
    try {
      return new Ctor({ latencyHint: 'balanced' });
    } catch {}
  }
  return new Ctor();
}

// Music and cues meet here. When they coincide, a limiter lowers the whole mix
// smoothly for a moment instead of bending the waveform, which crackles. A soft
// knee above the limiter's settled level catches only its attack overshoot.
export function createSoundOutput(context) {
  const safety = context.createWaveShaper(),
    curve = new Float32Array(32769);
  for (let i = 0; i < curve.length; i++)
    curve[i] = limitSoundMix((i * 2) / (curve.length - 1) - 1, SOUND_SAFETY_KNEE);
  safety.curve = curve;
  safety.oversample = 'none';
  safety.connect(context.destination);
  if (!context.createDynamicsCompressor) return safety;
  const limiter = context.createDynamicsCompressor(),
    trim = context.createGain();
  limiter.threshold.value = SOUND_LIMIT_THRESHOLD_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = LIMIT_RATIO;
  // Three RC time constants inside the compressor's 6 ms look-ahead settle gain
  // before fast transients reach the non-oversampled safety shaper.
  limiter.attack.value = 0.002;
  limiter.release.value = 0.25;
  trim.gain.value = soundLimiterTrim();
  limiter.connect(trim);
  trim.connect(safety);
  return limiter;
}
