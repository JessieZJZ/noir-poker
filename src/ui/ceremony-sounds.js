// Game-end cues. A championship is greeted by a recorded crowd cheering: the
// full cheer for the hero's title, a shorter and quieter one for a bot's. A
// game the hero leaves without a champion keeps a synthesized muted tone.
// Table notices are synthesized too: a short rising call when the blinds go
// up, a brighter fanfare when the final table begins.
export const CEREMONY_SAMPLE_RATE = 44100;
export const CEREMONY_CUES = ['champion', 'crowned', 'farewell', 'levelup', 'finaltable'];
// Local recordings under public/audio (WeChat: assets/sounds), never fetched remotely.
export const CHEER_FILES = {
  champion: 'audio/champion-cheer.m4a',
  crowned: 'audio/crowned-cheer.m4a',
};
export const SYNTHESIZED_CEREMONY_CUES = CEREMONY_CUES.filter((cue) => !CHEER_FILES[cue]);
// Players that cache the synthesized WAVs (WeChat user files) key them by this
// version; bump it whenever a synthesized cue's samples change.
export const CEREMONY_SOUND_VERSION = 5;
const TAU = 2 * Math.PI;
const note = (semitones) => 261.63 * Math.pow(2, semitones / 12);
// A muted, almost pure tone that decays smoothly to silence.
const muted = (phase) => Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.08 * Math.sin(3 * phase);
// A brighter, brassier tone for the table notices.
const bright = (phase) =>
  Math.sin(phase) +
  0.45 * Math.sin(2 * phase) +
  0.22 * Math.sin(3 * phase) +
  0.1 * Math.sin(4 * phase);
function voice(t, start, length, attack, release) {
  const dt = t - start;
  if (dt < 0 || dt > length + release) return 0;
  if (dt < attack) return 0.5 * (1 - Math.cos((Math.PI * dt) / attack));
  if (dt <= length) return 1 - 0.25 * ((dt - attack) / Math.max(0.001, length - attack));
  return 0.75 * Math.pow(1 - (dt - length) / release, 2);
}
const SCORES = {
  // G–E♭–C falling slowly onto a low C-minor chord.
  farewell: {
    duration: 2.4,
    gain: 0.38,
    tone: muted,
    notes: [
      [7, 0, 0.34],
      [3, 0.3, 0.34],
      [0, 0.6, 1.2],
      [-9, 0.6, 1.2],
      [-12, 0.6, 1.2],
    ],
    sparkle: [],
  },
  // G–C–G rising quickly: the blinds go up.
  levelup: {
    duration: 1.3,
    gain: 0.42,
    tone: bright,
    notes: [
      [7, 0, 0.1],
      [12, 0.1, 0.1],
      [19, 0.2, 0.5],
      [12, 0.2, 0.5],
    ],
    sparkle: [],
  },
  // C–E–G–C climbing onto a full C-major chord with a light sparkle.
  // Within the notice's 1.8 s, since the deal that follows stops it.
  finaltable: {
    duration: 1.8,
    gain: 0.4,
    tone: bright,
    notes: [
      [0, 0, 0.14],
      [4, 0.14, 0.14],
      [7, 0.28, 0.14],
      [12, 0.42, 0.85],
      [7, 0.42, 0.85],
      [4, 0.42, 0.85],
      [-12, 0.42, 0.85],
    ],
    sparkle: [24, 28, 31, 36],
  },
};
export function ceremonySamples(kind) {
  const score = SCORES[kind];
  if (!score) throw new RangeError('Unknown ceremony cue');
  const notes = score.notes.map(([pitch, start, length]) => [TAU * note(pitch), start, length]),
    sparkles = score.sparkle.map((pitch, index) => [TAU * note(pitch), 0.5 + index * 0.09]),
    data = new Float32Array(Math.round(score.duration * CEREMONY_SAMPLE_RATE));
  for (let i = 0; i < data.length; i++) {
    const t = i / CEREMONY_SAMPLE_RATE;
    let value = 0;
    for (let n = 0; n < notes.length; n++) {
      const [omega, start, length] = notes[n],
        level = voice(t, start, length, 0.02, 0.45);
      if (level) value += 0.22 * level * score.tone(omega * (t - start));
    }
    for (let s = 0; s < sparkles.length; s++) {
      const [omega, start] = sparkles[s],
        level = voice(t, start, 0.04, 0.006, 0.6);
      if (level) value += 0.07 * level * Math.sin(omega * (t - start));
    }
    // Cosine-fade the tail so the buffer never ends on a slope or click.
    const remain = Math.min(1, Math.max(0, (score.duration - t) / 0.2)),
      tail = 0.5 * (1 - Math.cos(Math.PI * remain)),
      shaped = Math.tanh(value * score.gain * 1.15) * 1.2 * tail;
    data[i] = Math.round(shaped * 32767) / 32768 || 0;
  }
  data[0] = 0;
  data[data.length - 1] = 0;
  return data;
}
// 16-bit mono PCM WAV for players that need a file (WeChat InnerAudioContext).
export function ceremonyWav(kind) {
  const samples = ceremonySamples(kind),
    bytes = new ArrayBuffer(44 + samples.length * 2),
    view = new DataView(bytes),
    text = (offset, value) =>
      [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, CEREMONY_SAMPLE_RATE, true);
  view.setUint32(28, CEREMONY_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) =>
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true),
  );
  return bytes;
}
