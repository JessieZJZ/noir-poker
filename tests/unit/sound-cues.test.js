import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  soundSamples,
  SOUND_CUES,
  SOUND_PEAK_CEILING,
  SOUND_SAMPLE_RATE,
  createSoundOutput,
} from '../../src/ui/sound-cues.js';
import { soundWave } from '../../scripts/wechat.mjs';
import {
  SOUND_LIMIT_THRESHOLD_DB,
  SOUND_SAFETY_KNEE,
  soundLimiterTrim,
} from '../../src/ui/sound-synth.js';

const formerRms = {
  fold: 0.03893198712336045,
  check: 0.029877927921785206,
  chip: 0.05047289546366879,
  deal: 0.03164925020203147,
  win: 0.04185933013497533,
};
function level(samples) {
  return {
    peak: samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0),
    rms: Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length),
  };
}

test('every cue retains mastered signal energy and per-cue headroom', () => {
  for (const name of SOUND_CUES) {
    const samples = soundSamples(name),
      { rms, peak } = level(samples);
    if (name !== 'chip')
      assert.ok(20 * Math.log10(rms / formerRms[name]) >= 9, `${name} signal gain`);
    const enhanced = ['fold', 'chip', 'win'].includes(name);
    assert.ok(
      rms >= (name === 'chip' ? 0.05 : enhanced ? 0.21 : 0.145) &&
        rms <= (name === 'chip' ? 0.06 : enhanced ? 0.245 : 0.165),
      `${name} mastered RMS ${rms}`,
    );
    assert.ok(peak <= SOUND_PEAK_CEILING, `${name} peak ${peak}`);
    assert.equal(samples[0], 0);
    assert.equal(samples.at(-1), 0);
    assert.ok(samples.every((value) => Number.isInteger(value * 32768)));
  }
  for (const action of ['bet', 'raise', 'call'])
    assert.deepEqual(soundSamples(action), soundSamples('chip'));
});

test('phone-band energy rises for soft actions while check/deal/new-game PCM stays unchanged', () => {
  // A fixed 700–3500 Hz approximation measures presence rather than promising
  // an acoustic result for a particular phone, volume or outdoor noise level.
  const previous = {
    fold: 0.04255247524991775,
    win: 0.09252253565920715,
  };
  const minimumGain = { fold: 9, win: 4 };
  for (const name of Object.keys(previous)) {
    let low = 0,
      high = 0,
      last = 0,
      energy = 0;
    const samples = soundSamples(name),
      hp = Math.exp((-2 * Math.PI * 700) / SOUND_SAMPLE_RATE),
      lp = 1 - Math.exp((-2 * Math.PI * 3500) / SOUND_SAMPLE_RATE);
    for (const sample of samples) {
      high = hp * (high + sample - last);
      last = sample;
      low += lp * (high - low);
      energy += low * low;
    }
    const rms = Math.sqrt(energy / samples.length);
    assert.ok(20 * Math.log10(rms / previous[name]) >= minimumGain[name], name);
  }
  for (const [name, hash] of Object.entries({
    check: 'a334ffecdc6ed7867768a0a51428136d5645be636b044612e6333151e6cf01b0',
    deal: '41fa94fad42f1d51b92cc59fd4d2d56e7e30b75a492d6379dd5adc3e5fee2abf',
  })) {
    assert.equal(
      createHash('sha256')
        .update(new Uint8Array(soundSamples(name).buffer))
        .digest('hex'),
      hash,
    );
  }
});

test('the actual encoded WeChat WAVs keep the same normalized PCM as Web and native', () => {
  for (const name of ['fold', 'check', 'raise', 'call', 'deal', 'win']) {
    const wave = soundWave(name),
      expected = soundSamples(name),
      decoded = new Float32Array(expected.length);
    assert.equal(wave.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wave.readUInt16LE(22), 1);
    assert.equal(wave.readUInt32LE(24), SOUND_SAMPLE_RATE);
    assert.equal(wave.readUInt16LE(34), 16);
    assert.equal(wave.readUInt32LE(40), expected.length * 2);
    for (let i = 0; i < decoded.length; i++) decoded[i] = wave.readInt16LE(44 + i * 2) / 32768;
    assert.deepEqual(decoded, expected);
    assert.ok(level(decoded).rms >= (['raise', 'call'].includes(name) ? 0.05 : 0.145));
    assert.ok(level(decoded).peak <= SOUND_PEAK_CEILING);
  }
});

test('chip actions retain the approved video audition without re-mastering', () => {
  const samples = soundSamples('chip');
  assert.equal(samples.length, Math.round(0.51 * SOUND_SAMPLE_RATE));
  assert.equal(samples[0], 0);
  assert.equal(samples.at(-1), 0);
  // Preserve the quiet settling tail and the exact user-approved audition.
  assert.ok(
    level(samples.slice(Math.round(0.46 * SOUND_SAMPLE_RATE))).rms < level(samples).rms * 0.25,
  );
  assert.equal(
    createHash('sha256').update(soundWave('chip')).digest('hex'),
    'd853c5acc8657d6968603cf1dfb747d0e06267f1584a28d842a8d3c635158aa2',
  );
});

test('the final Web mix retains single-cue unity and bounds coincident action cues', () => {
  const destination = {},
    node = {
      connect(target) {
        this.connected = target;
      },
    },
    context = { destination, createWaveShaper: () => node },
    output = createSoundOutput(context);
  assert.equal(output, node);
  assert.equal(node.connected, destination);
  assert.equal(node.oversample, 'none');
  const curve = output.curve;
  for (let i = 0; i < curve.length; i++) {
    assert.ok(Number.isFinite(curve[i]) && Math.abs(curve[i]) < 0.92);
    if (i) assert.ok(curve[i] >= curve[i - 1]);
  }
  const shape = (sample) => {
    const position = ((Math.max(-1, Math.min(1, sample)) + 1) * (curve.length - 1)) / 2,
      left = Math.floor(position),
      right = Math.min(curve.length - 1, left + 1);
    return curve[left] + (curve[right] - curve[left]) * (position - left);
  };
  for (const name of SOUND_CUES)
    for (const sample of soundSamples(name)) assert.ok(Math.abs(shape(sample) - sample) < 1e-6);
  const chip = soundSamples('chip'),
    raw = chip.map((sample) => sample * 6),
    limited = raw.map(shape);
  assert.ok(level(raw).peak > 1);
  assert.ok(level(limited).peak < 0.92);
});

test("champions' crowd cheers are local recordings; the hero's is fuller and louder", async () => {
  const { CEREMONY_CUES, CHEER_FILES, SYNTHESIZED_CEREMONY_CUES } =
    await import('../../src/ui/ceremony-sounds.js');
  assert.deepEqual(CEREMONY_CUES, ['champion', 'crowned', 'farewell', 'levelup', 'finaltable']);
  assert.deepEqual(SYNTHESIZED_CEREMONY_CUES, ['farewell', 'levelup', 'finaltable']);
  // Duration from the MP4 movie header, in seconds.
  const seconds = (bytes) => {
    const at = bytes.indexOf('mvhd'),
      long = bytes[at + 4] === 1,
      scale = bytes.readUInt32BE(at + (long ? 24 : 16)),
      length = long ? Number(bytes.readBigUInt64BE(at + 28)) : bytes.readUInt32BE(at + 20);
    return length / scale;
  };
  const files = Object.fromEntries(
    Object.entries(CHEER_FILES).map(([cue, file]) => {
      assert.match(file, /^audio\/[\w-]+\.m4a$/, 'a local packaged path');
      const bytes = readFileSync(new URL(`../../public/${file}`, import.meta.url));
      assert.equal(bytes.toString('latin1', 4, 8), 'ftyp', `${cue} is an MP4 audio file`);
      return [cue, { bytes, seconds: seconds(bytes) }];
    }),
  );
  assert.ok(Math.abs(files.champion.seconds - 5.7) < 0.1, `${files.champion.seconds}s`);
  assert.ok(Math.abs(files.crowned.seconds - 3.4) < 0.1, `${files.crowned.seconds}s`);
  // Both stay small enough for the WeChat main package.
  assert.ok(files.champion.bytes.length + files.crowned.bytes.length < 120 * 1024);
});

test('the synthesized game-end and table-notice cues are bounded and fade to silence on every platform', async () => {
  const { ceremonySamples, ceremonyWav, SYNTHESIZED_CEREMONY_CUES } =
    await import('../../src/ui/ceremony-sounds.js');
  for (const cue of SYNTHESIZED_CEREMONY_CUES) {
    const samples = ceremonySamples(cue);
    const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    assert.ok(peak > 0.2 && peak < 1, `${cue} peak ${peak}`);
    assert.ok(Math.abs(samples.at(-1)) < 1e-3, `${cue} ends silent`);
    assert.equal(ceremonyWav(cue).byteLength, 44 + samples.length * 2);
  }
});

test('cached ceremony WAVs change name whenever a synthesized cue changes', async () => {
  const {
    ceremonySamples,
    SYNTHESIZED_CEREMONY_CUES,
    CEREMONY_SOUND_VERSION,
    CEREMONY_SAMPLE_RATE,
  } = await import('../../src/ui/ceremony-sounds.js');
  assert.equal(CEREMONY_SAMPLE_RATE, SOUND_SAMPLE_RATE);
  // Fingerprint of the synthesized cues at this version. A different value
  // means they changed: bump CEREMONY_SOUND_VERSION and record the new value,
  // or WeChat keeps playing its cached copy of the old sound.
  const fingerprints = { 3: '-933754938', 4: '-687480149', 5: '-971015543' };
  let sum = 0;
  for (const cue of SYNTHESIZED_CEREMONY_CUES) {
    const samples = ceremonySamples(cue);
    for (let i = 0; i < samples.length; i += 97)
      sum = (sum * 31 + Math.round(samples[i] * 1e4)) % 1e9;
  }
  assert.equal(String(sum), fingerprints[CEREMONY_SOUND_VERSION], 'bump CEREMONY_SOUND_VERSION');
});

test('sustained fold and win cues avoid flat-topped sample clipping and mobile contexts request balanced latency', async () => {
  const { createAudioContext, SOUND_SYNTH_VERSION } = await import('../../src/ui/sound-synth.js');
  assert.ok(SOUND_SYNTH_VERSION >= 2);
  for (const name of ['fold', 'win']) {
    const samples = soundSamples(name);
    let maxRun = 0,
      run = 0;
    for (const sample of samples) {
      if (Math.abs(sample) >= 0.69) {
        run++;
        maxRun = Math.max(maxRun, run);
      } else run = 0;
    }
    assert.equal(maxRun, 0, `${name} must not flat-top against the synthesis ceiling`);
  }
  const seen = [];
  class MockContext {
    constructor(options) {
      seen.push(options);
    }
  }
  createAudioContext({ mobile: false, Ctor: MockContext });
  createAudioContext({ mobile: true, Ctor: MockContext });
  assert.deepEqual(seen, [undefined, { latencyHint: 'balanced' }]);
  let fallbackCalls = 0;
  class LegacyContext {
    constructor(options) {
      fallbackCalls++;
      if (options) throw new TypeError('options unsupported');
    }
  }
  assert.ok(createAudioContext({ mobile: true, Ctor: LegacyContext }) instanceof LegacyContext);
  assert.equal(fallbackCalls, 2);
});

test('table-notice cues end within the notice, before the deal stops them', async () => {
  const { ceremonySamples, CEREMONY_SAMPLE_RATE } = await import('../../src/ui/ceremony-sounds.js');
  const { TABLE_NOTICE_MS } = await import('../../src/ui/effect-layouts.js');
  for (const cue of ['levelup', 'finaltable'])
    assert.ok(
      (ceremonySamples(cue).length / CEREMONY_SAMPLE_RATE) * 1000 <= TABLE_NOTICE_MS,
      `${cue} fits in ${TABLE_NOTICE_MS} ms`,
    );
});

// Music and coinciding cues are limited by gain, not by bending the waveform.
// The compressor's spec makeup gain is undone, so audio below the threshold
// (every single cue, and the music alone) passes at unity.
test('the Web mix limits coincident audio smoothly and keeps unlimited audio at unity', () => {
  const nodes = [];
  const param = (value = 0) => ({ value });
  const node = (kind, extra = {}) => {
    const item = {
      kind,
      connect(target) {
        this.connected = target;
        return target;
      },
      ...extra,
    };
    nodes.push(item);
    return item;
  };
  const destination = { kind: 'destination' },
    context = {
      destination,
      createWaveShaper: () => node('shaper'),
      createGain: () => node('gain', { gain: param(1) }),
      createDynamicsCompressor: () =>
        node('limiter', {
          threshold: param(),
          knee: param(),
          ratio: param(),
          attack: param(),
          release: param(),
        }),
    };
  const input = createSoundOutput(context);
  assert.equal(input.kind, 'limiter');
  assert.equal(input.threshold.value, SOUND_LIMIT_THRESHOLD_DB);
  assert.equal(input.knee.value, 0);
  assert.equal(input.ratio.value, 20);
  assert.ok(input.attack.value <= 0.003 && input.release.value >= 0.2);
  const trim = input.connected,
    safety = trim.connected;
  assert.equal(trim.kind, 'gain');
  assert.equal(safety.kind, 'shaper');
  assert.equal(safety.connected, destination);
  // Spec makeup: (1 / curve(0 dBFS))^0.6 with curve(0) = T - T / ratio.
  const curveAtFullScale = Math.pow(10, (SOUND_LIMIT_THRESHOLD_DB * (1 - 1 / 20)) / 20);
  const makeup = Math.pow(1 / curveAtFullScale, 0.6);
  assert.ok(Math.abs(trim.gain.value * makeup - 1) < 1e-12);
  assert.equal(trim.gain.value, soundLimiterTrim());
  // Every mastered cue peaks below the limiter threshold and the safety knee.
  const threshold = Math.pow(10, SOUND_LIMIT_THRESHOLD_DB / 20);
  for (const name of SOUND_CUES)
    for (const sample of soundSamples(name)) assert.ok(Math.abs(sample) < threshold);
  assert.ok(SOUND_SAFETY_KNEE > threshold && SOUND_SAFETY_KNEE < 0.92);
  assert.ok(SOUND_PEAK_CEILING < threshold);
});
