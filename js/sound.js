// Little sounds made in the browser (no audio files, nothing copied).

let ctx = null;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Every sound goes through one "master" volume, which plays on the speakers
// and can also be sent into the video recording.
let master = null;
let speakers = null;
let streamDest = null;
function out() {
  const c = ac();
  if (!master) {
    master = c.createGain();
    speakers = c.createGain();
    master.connect(speakers).connect(c.destination);
  }
  return master;
}

/** Mute the speakers only: the sounds still go into the recording (used for silent tests). */
export function setSpeakers(on) {
  try { out(); speakers.gain.value = on ? 1 : 0; } catch { /* no audio */ }
}

/**
 * A NEW audio track with every move sound, for one video file.
 * Never reuse the track of an earlier recording: Chrome then drops the silent
 * start of the new video, and every sound lands about a second too early.
 */
export function soundTrack() {
  try {
    const c = ac();
    out();
    if (streamDest) {
      try { master.disconnect(streamDest); } catch { /* already gone */ }
      try { streamDest.keepAlive?.stop(); } catch { /* already stopped */ }
      streamDest.stream.getTracks().forEach((t) => t.stop());
    }
    streamDest = c.createMediaStreamDestination();
    master.connect(streamDest);
    // a constant, inaudible signal keeps the track "alive" from the very first moment
    const keep = c.createConstantSource();
    keep.offset.value = 0.00001;
    keep.connect(streamDest);
    keep.start();
    streamDest.keepAlive = keep;
    return streamDest.stream.getAudioTracks()[0] || null;
  } catch {
    return null;
  }
}

function knock({ freq = 1500, q = 1.2, vol = 0.8, dur = 0.09, at = 0 } = {}) {
  const c = ac();
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 4;
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  const gain = c.createGain();
  gain.gain.value = vol;
  src.connect(filter).connect(gain).connect(out());
  src.start(c.currentTime + at);
}

function tone(freq, at, dur, vol = 0.15, type = 'triangle') {
  const c = ac();
  const osc = c.createOscillator();
  const gain = c.createGain();
  const t = c.currentTime + at;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(out());
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

/** Noise that sweeps from low to high: a "whoosh". */
function whoosh(dur = 0.45, f0 = 250, f1 = 3200, vol = 0.6) {
  const c = ac();
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.4;
  const gain = c.createGain();
  const t = c.currentTime;
  filter.frequency.setValueAtTime(f0, t);
  filter.frequency.exponentialRampToValueAtTime(f1, t + dur);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + dur * 0.65);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(gain).connect(out());
  src.start();
}

/** A deep "boom" that falls in pitch. */
function boom(vol = 0.9) {
  const c = ac();
  const osc = c.createOscillator();
  const gain = c.createGain();
  const t = c.currentTime;
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150, t);
  osc.frequency.exponentialRampToValueAtTime(32, t + 0.8);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 1);
  osc.connect(gain).connect(out());
  osc.start(t);
  osc.stop(t + 1.05);
}

/** A tone that slides from one pitch to another. */
function glide(f0, f1, at, dur, vol = 0.15, type = 'sawtooth') {
  const c = ac();
  const osc = c.createOscillator();
  const gain = c.createGain();
  const t = c.currentTime + at;
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(out());
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

export const sound = { enabled: true };

const safe = (fn) => (...args) => {
  if (!sound.enabled) return;
  try { fn(...args); } catch { /* no audio: ignore */ }
};

sound.unlock = () => { try { ac(); } catch { /* ignore */ } };
sound.move = safe(() => { knock({ freq: 1400, vol: 0.9 }); knock({ freq: 320, q: 0.8, vol: 0.5, dur: 0.06 }); });
sound.capture = safe(() => { knock({ freq: 900, vol: 1.3, dur: 0.13 }); knock({ freq: 2600, vol: 0.5, dur: 0.05 }); });
sound.check = safe(() => { tone(880, 0, 0.16); tone(660, 0.12, 0.22); });
sound.brilliant = safe(() => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.5, 0.12)); });
sound.great = safe(() => { [587, 880].forEach((f, i) => tone(f, i * 0.08, 0.35, 0.12)); });
sound.blunder = safe(() => { tone(300, 0, 0.25, 0.14, 'sawtooth'); tone(210, 0.18, 0.4, 0.14, 'sawtooth'); });
sound.skull = safe(() => { boom(); knock({ freq: 140, q: 0.7, vol: 1.6, dur: 0.35 }); tone(98, 0.05, 0.9, 0.08, 'sawtooth'); });
sound.zoom = safe(() => { whoosh(); });
sound.glitch = safe(() => {
  for (let i = 0; i < 7; i++) tone(200 + Math.random() * 1600, i * 0.04, 0.045, 0.07, 'square');
  knock({ freq: 3000, vol: 0.4, dur: 0.05 });
});
sound.spin = safe(() => { whoosh(0.75, 300, 2600, 0.5); whoosh(0.5, 2200, 500, 0.25); });
sound.shockwave = safe(() => { boom(0.75); knock({ freq: 180, q: 0.6, vol: 1.5, dur: 0.28 }); whoosh(0.4, 1800, 300, 0.3); });
sound.spotlight = safe(() => { // heartbeat: two low thumps
  glide(120, 45, 0, 0.18, 0.5, 'sine'); knock({ freq: 90, q: 0.7, vol: 1.2, dur: 0.12 });
  glide(110, 42, 0.24, 0.22, 0.42, 'sine'); knock({ freq: 85, q: 0.7, vol: 1, dur: 0.12, at: 0.24 });
});
sound.strobe = safe(() => { [0, 0.2, 0.39].forEach((at) => { knock({ freq: 4200, vol: 0.7, dur: 0.04, at }); knock({ freq: 260, q: 0.8, vol: 0.8, dur: 0.07, at }); }); });
sound.fire = safe(() => {
  whoosh(0.9, 150, 1300, 0.45);
  for (let i = 0; i < 22; i++) knock({ freq: 1500 + Math.random() * 3500, q: 2, vol: 0.25 + Math.random() * 0.35, dur: 0.02, at: Math.random() * 1.1 });
});
sound.anime = safe(() => { whoosh(0.3, 600, 5000, 0.5); tone(2093, 0.12, 0.7, 0.07, 'sine'); tone(3136, 0.14, 0.55, 0.045, 'sine'); });
sound.freeze = safe(() => { whoosh(0.35, 2600, 260, 0.7); glide(700, 110, 0, 0.4, 0.1); });
sound.end = safe((win) => { (win ? [392, 523, 659, 784] : [392, 330, 262]).forEach((f, i) => tone(f, i * 0.12, 0.6, 0.14)); });

/** Sound for a move that was just played (chessAfter = position after it). */
export function moveSound(m, chessAfter) {
  if (chessAfter.inCheck()) { sound.capture(); sound.check(); return; }
  if (m.captured) sound.capture();
  else sound.move();
}
