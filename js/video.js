// Draws the 9:16 stage onto a canvas, 60 times a second. That canvas is what you
// see on the record screen AND what goes into the video file (no screen sharing).
// Positions are read from the (invisible) page underneath, which still takes your clicks.
//
// Two layers:
//   scene  = the board, the players, the texts (drawn like the page)
//   canvas = the scene seen through a "camera" (shake, zoom, beat pulse, glitch)
//            + colour grading (phonk, skull) + words, flashes, grain, end card.

const W = 540;
const H = 960;
const K = 2; // the video is 1080 x 1920
const PIECE_FONT = '"Segoe UI Symbol", "Noto Sans Symbols 2", "DejaVu Sans", serif';
const EMOJI_FONT = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
const IMPACT = 'Impact, "Arial Black", sans-serif';
const BADGE_COLORS = { brilliant: '#1fbfb8', great: '#4c84e0', blunder: '#e5452f', skull: '#1b1b1f' };
const WORD_COLORS = { brilliant: '#39f3e6', great: '#7fb2ff', blunder: '#ff5a43', freeze: '#e9f2ff' };
const CONFETTI_COLORS = ['#ffd23f', '#3bceac', '#ee4266', '#8b5cf6', '#ffffff', '#4cc9f0'];
const WORDS = { brilliant: 'BRILLIANT!!', great: 'GREAT MOVE!', blunder: 'BLUNDER??', glitch: 'GG', freeze: 'WAIT...' };
/** How long each effect lasts on screen (ms). */
const LIFE = {
  brilliant: 1700, great: 1700, blunder: 1700, skull: 1500, zoom: 1300, glitch: 900,
  spin: 1000, shockwave: 900, spotlight: 1800, strobe: 700, fire: 2000, anime: 1100, freeze: 1500,
};
/** When the NEXT effect of the same move starts (ms after this one): a bit before
 *  this one has fully faded, so they blend into each other. */
const STEP = {
  brilliant: 1150, great: 1150, blunder: 1150, skull: 1150, zoom: 650, glitch: 700,
  spin: 800, shockwave: 450, spotlight: 1200, strobe: 650, fire: 900, anime: 900, freeze: 1300,
};
/** How long the game waits after the last effect before the next move (ms). */
const BUSY = {
  brilliant: 900, great: 900, blunder: 900, skull: 1300, zoom: 1300, glitch: 900,
  spin: 900, shockwave: 700, spotlight: 1300, strobe: 700, fire: 900, anime: 900, freeze: 1400,
};
/** The little shake when an effect starts (how strong; missing = no shake). */
const SHAKE = { brilliant: 1, great: 1, blunder: 1, skull: 1.9, glitch: 1, shockwave: 1.4, fire: 0.8, anime: 0.6 };
/** The flash when an effect starts: [colour, strength] (missing = no flash). */
const FLASH = {
  brilliant: ['#fff', 0.9], great: ['#fff', 0.9], blunder: ['#ff2a1a', 0.55], skull: ['#fff', 0.9],
  shockwave: ['#fff', 0.55], fire: ['#ff7a1a', 0.5], anime: ['#fff', 0.7], freeze: ['#fff', 0.85],
};
const ZOOM_IN = 300;
const ZOOM_OUT = 450;

/**
 * The timeline of a move's effects, played one after the other in the order given.
 * A zoom stays zoomed in while the effects after it play, then glides back out.
 * Returns { steps: [{ kind, at, life }], zoom: { at, end } | null, total }  (ms).
 */
export function planEffects(list) {
  const kinds = (Array.isArray(list) ? list : [list]).filter((k) => LIFE[k]);
  const steps = [];
  let at = 0;
  for (const kind of kinds) {
    steps.push({ kind, at, life: LIFE[kind] });
    at += STEP[kind];
  }
  if (!steps.length) return { steps, zoom: null, total: 0 };
  const last = steps[steps.length - 1];
  let total = last.at + BUSY[last.kind];
  let zoom = null;
  const z = steps.find((s) => s.kind === 'zoom');
  if (z) {
    const after = steps.filter((s) => s.at > z.at);
    const end = after.length ? Math.max(...after.map((s) => s.at + s.life * 0.7)) : z.at + LIFE.zoom;
    zoom = { at: z.at, end };
    total = Math.max(total, end);
  }
  return { steps, zoom, total };
}

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Piecewise-linear value from keyframes [[t, value], ...] (t from 0 to 1). */
function keyframes(t, frames) {
  if (t <= frames[0][0]) return frames[0][1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1] = frames[i];
    const [t0, v0] = frames[i - 1];
    if (t <= t1) return v0 + (v1 - v0) * ((t - t0) / (t1 - t0));
  }
  return frames[frames.length - 1][1];
}

/** Small repeatable random numbers (the same seed gives the same glitch). */
function rng(seed) {
  let x = seed | 0 || 1;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return ((x >>> 0) % 10000) / 10000;
  };
}

function noiseTile(size) {
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const c = cv.getContext('2d');
  const img = c.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return cv;
}

export class StageRenderer {
  /**
   * @param root     #stageInner (the invisible page that takes the clicks)
   * @param board    the Board of the record screen
   * @param settings function returning the current settings (phonk, grain, bpm…)
   */
  constructor(root, board, settings = () => ({})) {
    this.root = root;
    this.board = board;
    this.settings = settings;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W * K;
    this.canvas.height = H * K;
    this.out = this.canvas.getContext('2d');
    this.scene = document.createElement('canvas');
    this.scene.width = W * K;
    this.scene.height = H * K;
    this.ctx = this.scene.getContext('2d'); // the drawing helpers below draw the scene
    this.running = false;
    this.beat0 = null;
    this.grain = null;
    this.reset();
  }

  reset() {
    this.fx = null;
    this.endFx = null;
    this.confetti = [];
    this.bursts = [];
    this.checkAt = -1e9;
    this.badgeKey = '';
    this.badgeAt = 0;
    this.frozenKey = '';
  }

  // ------------------------------------------------------------------ effects
  /** Effects of a marked move: list like ['brilliant', 'zoom'], on square sq. */
  mark(list, sq) {
    const plan = planEffects(list);
    if (!plan.steps.length) return plan;
    const t0 = performance.now();
    const life = Math.max(plan.total, ...plan.steps.map((s) => s.at + s.life));
    this.fx = { ...plan, sq, t0, life, focus: sq ? this.sqCenter(sq) : { x: W / 2, y: H / 2 } };
    return plan;
  }

  /** The effect steps of the current move that are on screen now, with their 0..1 progress. */
  activeSteps(now, kind) {
    const fx = this.fx;
    if (!fx) return [];
    const out = [];
    for (const s of fx.steps) {
      if (kind && s.kind !== kind) continue;
      const t = (now - fx.t0 - s.at) / s.life;
      if (t >= 0 && t < 1) out.push({ ...s, t, ms: now - fx.t0 - s.at });
    }
    return out;
  }

  /** Red pulse around the edges (a king is in check). */
  check() { this.checkAt = performance.now(); }

  /** Little pieces flying out of a square (a piece was taken). */
  burst(sq, color = 'b') {
    const p = this.sqCenter(sq);
    if (!p) return;
    const base = color === 'w' ? ['#fdfdfb', '#e6e2d8', '#ffd23f'] : ['#1c1c1c', '#3a3a40', '#ffd23f'];
    const parts = Array.from({ length: 26 }, (_, i) => {
      const a = Math.random() * Math.PI * 2;
      const v = 160 + Math.random() * 380;
      return {
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 120,
        size: 4 + Math.random() * 8,
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 18,
        color: i % 5 === 0 ? '#ffd23f' : base[i % 2],
        spark: i % 5 === 0,
      };
    });
    this.bursts.push({ x: p.x, y: p.y, t0: performance.now(), parts });
  }

  end(title, sub, win) {
    const t0 = performance.now();
    this.endFx = { title, sub, t0 };
    this.confetti = !win ? [] : Array.from({ length: 90 }, (_, i) => ({
      x: Math.random() * W,
      delay: Math.random() * 0.5,
      dur: 1.8 + Math.random() * 1.4,
      size: 8 + Math.random() * 10,
      rot: Math.random() * 720 - 360,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      t0,
    }));
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      try { this.draw(performance.now()); } catch (err) { console.error(err); }
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Position of an element inside the stage, ignoring the on-screen zoom. */
  rect(el) {
    let x = 0;
    let y = 0;
    let n = el;
    while (n && n !== this.root) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  }

  sqCenter(sq) {
    const el = this.board?.el;
    if (!el || !sq) return null;
    const r = this.rect(el);
    const s = r.w / 8;
    const p = this.board.xy(sq);
    return { x: r.x + (p.col + 0.5) * s, y: r.y + (p.row + 0.5) * s };
  }


  // ------------------------------------------------------------------ frame
  draw(now) {
    const set = this.settings() || {};
    if (this.fx && now - this.fx.t0 > this.fx.life) this.fx = null;
    this.drawScene(now);

    const o = this.out;
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = 1;
    o.fillStyle = '#07080c';
    o.fillRect(0, 0, W * K, H * K);

    // ---- camera: zoom on a square, beat pulse, shake
    let scale = 1;
    let fx = W / 2;
    let fy = H / 2;
    let dx = 0;
    let dy = 0;
    let rot = 0;
    const zoom = this.fx?.zoom;
    if (zoom && this.fx.focus) {
      const ms = now - this.fx.t0;
      const z = easeInOut(clamp(Math.min((ms - zoom.at) / ZOOM_IN, (zoom.end - ms) / ZOOM_OUT)));
      scale = 1 + 0.75 * z;
      fx = W / 2 + (this.fx.focus.x - W / 2) * z;
      fy = H / 2 + (this.fx.focus.y - H / 2) * z;
    }
    const bpm = Number(set.bpm) || 0;
    if (bpm >= 30 && this.beat0 != null) {
      const period = 60000 / bpm;
      const ph = (((now - this.beat0) % period) + period) % period / period;
      scale *= 1 + 0.035 * Math.exp(-ph * 7);
    }
    // keep the picture filling the frame (zoomed in), or centred (zoomed out)
    if (scale >= 1) {
      fx = clamp(fx, W / (2 * scale), W - W / (2 * scale));
      fy = clamp(fy, H / (2 * scale), H - H / (2 * scale));
    }

    // spin: one full turn, the picture shrinks a little in the middle of it
    for (const s of this.activeSteps(now, 'spin')) {
      rot += Math.PI * 2 * easeInOut(s.t);
      scale *= 1 - 0.3 * Math.sin(Math.PI * s.t);
    }
    // shockwave: a quick punch in; anime: a small push towards the square
    for (const s of this.activeSteps(now, 'shockwave')) scale *= 1 + 0.08 * Math.sin(Math.PI * clamp(s.ms / 260));
    for (const s of this.activeSteps(now, 'anime')) scale *= 1 + 0.07 * keyframes(s.t, [[0, 0], [0.15, 1], [0.8, 1], [1, 0]]);
    if (scale < 1) {
      fx = W / 2 + (fx - W / 2) * scale;
      fy = H / 2 + (fy - H / 2) * scale;
    }

    // most effects give their own little shake when they start
    for (const s of this.activeSteps(now)) {
      const t = s.ms / 500;
      if (!SHAKE[s.kind] || t >= 1) continue;
      const a = (1 - t) * SHAKE[s.kind];
      rot += Math.sin(t * 28) * 0.02 * a;
      dx += Math.sin(t * 31) * 10 * a;
      dy += Math.cos(t * 23) * 6 * a;
    }
    this.cam = { scale, fx, fy, dx, dy, rot };

    o.setTransform(K, 0, 0, K, 0, 0);
    o.translate(W / 2 + dx, H / 2 + dy);
    o.rotate(rot);
    o.scale(scale, scale);
    o.translate(-fx, -fy);
    o.drawImage(this.scene, 0, 0, W, H);

    // ---- glitch: slices of the picture jump sideways, with coloured stripes
    for (const g of this.activeSteps(now, 'glitch')) {
      const power = keyframes(g.t, [[0, 1], [0.6, 0.8], [1, 0]]);
      const rand = rng(Math.floor(now / 45) + 7);
      for (let i = 0; i < 9; i++) {
        const y = rand() * H;
        const h = 6 + rand() * 46;
        const off = (rand() - 0.5) * 90 * power;
        o.drawImage(this.scene, 0, y * K, W * K, h * K, off, y, W, h);
        if (rand() < 0.5) {
          o.globalCompositeOperation = 'screen';
          o.fillStyle = rand() < 0.5 ? 'rgba(255,0,90,.35)' : 'rgba(0,240,255,.35)';
          o.fillRect(off, y, W, h);
          o.globalCompositeOperation = 'source-over';
        }
      }
    }

    // ---- shockwave: the picture blurs outwards from the square for a moment
    for (const s of this.activeSteps(now, 'shockwave')) {
      const b = 1 - clamp(s.ms / 380);
      if (b <= 0) continue;
      const p = this.toScreen(this.fx.focus);
      for (let i = 1; i <= 3; i++) {
        const z = 1 + 0.035 * i * b;
        o.setTransform(z, 0, 0, z, p.x * K * (1 - z), p.y * K * (1 - z));
        o.globalAlpha = 0.22 * b;
        o.drawImage(this.canvas, 0, 0);
      }
      o.globalAlpha = 1;
    }

    // ---- freeze: the picture stops ("WAIT..."), goes grey and slowly creeps in
    let frozen = 0;
    for (const s of this.activeSteps(now, 'freeze')) {
      const key = `${this.fx.t0}:${s.at}`;
      if (!this.frozenCv) {
        this.frozenCv = document.createElement('canvas');
        this.frozenCv.width = W * K;
        this.frozenCv.height = H * K;
      }
      if (this.frozenKey !== key) {
        const fc = this.frozenCv.getContext('2d');
        fc.setTransform(1, 0, 0, 1, 0, 0);
        fc.globalCompositeOperation = 'copy';
        fc.drawImage(this.canvas, 0, 0);
        fc.globalCompositeOperation = 'source-over';
        this.frozenKey = key;
      }
      frozen = keyframes(s.t, [[0, 1], [0.86, 1], [1, 0]]);
      const z = 1 + 0.07 * easeInOut(s.t);
      o.setTransform(K * z, 0, 0, K * z, (W / 2) * K * (1 - z), (H / 2) * K * (1 - z));
      o.globalAlpha = frozen;
      o.drawImage(this.frozenCv, 0, 0, W, H);
      o.globalAlpha = 1;
    }

    // ---- colour grading (works on the whole frame)
    o.setTransform(K, 0, 0, K, 0, 0);
    const skull = Math.max(0, ...this.activeSteps(now, 'skull').map((s) => keyframes(s.t, [[0, 0], [0.06, 1], [0.78, 1], [1, 0]])));
    const fire = Math.max(0, ...this.activeSteps(now, 'fire').map((s) => keyframes(s.t, [[0, 0], [0.1, 1], [0.8, 1], [1, 0]])));
    const desat = Math.max(set.phonk ? 0.72 : 0, skull, frozen * 0.92);
    if (desat > 0) {
      o.globalCompositeOperation = 'saturation';
      o.globalAlpha = desat;
      o.fillStyle = '#808080';
      o.fillRect(0, 0, W, H);
    }
    const red = Math.max(set.phonk ? 0.4 : 0, skull * 0.7);
    if (red > 0) {
      o.globalCompositeOperation = 'multiply';
      o.globalAlpha = red;
      o.fillStyle = '#ff4848';
      o.fillRect(0, 0, W, H);
    }
    if (frozen > 0) { // a cold, old-photo tint
      o.globalCompositeOperation = 'multiply';
      o.globalAlpha = frozen * 0.45;
      o.fillStyle = '#bcd2ff';
      o.fillRect(0, 0, W, H);
    }
    if (fire > 0) { // warm orange
      o.globalCompositeOperation = 'multiply';
      o.globalAlpha = fire * 0.45;
      o.fillStyle = '#ffa25a';
      o.fillRect(0, 0, W, H);
    }
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = 1;
    if (set.phonk || skull > 0) this.vignette('0,0,0', Math.max(set.phonk ? 0.75 : 0, skull * 0.85), 0.35);
    if (frozen > 0) this.vignette('0,0,0', frozen * 0.6, 0.4);

    // ---- spotlight: everything goes dark except a circle of light on the square
    for (const s of this.activeSteps(now, 'spotlight')) this.drawSpotlight(s.t);

    // ---- check: red pulse around the edges
    const ct = (now - this.checkAt) / 750;
    if (ct >= 0 && ct < 1) this.vignette('255,20,20', keyframes(ct, [[0, 0], [0.12, 0.95], [1, 0]]), 0.42);

    // ---- flash when an effect starts (white, red for a blunder, orange for fire)
    for (const s of this.activeSteps(now)) {
      const t = s.ms / 500;
      if (t >= 1 || !FLASH[s.kind]) continue;
      const [color, power] = FLASH[s.kind];
      o.globalAlpha = power * (1 - t);
      o.fillStyle = color;
      o.fillRect(0, 0, W, H);
      o.globalAlpha = 1;
    }

    // ---- strobe: the colours flip (negative) three times, very fast
    for (const s of this.activeSteps(now, 'strobe')) {
      if (![[0, 0.12], [0.28, 0.4], [0.56, 0.68]].some(([a, b]) => s.t >= a && s.t < b)) continue;
      o.globalCompositeOperation = 'difference';
      o.fillStyle = '#fff';
      o.fillRect(0, 0, W, H);
      o.globalCompositeOperation = 'source-over';
    }

    if (this.fx) {
      for (const s of this.activeSteps(now, 'shockwave')) this.drawRings(s.t);
      for (const s of this.activeSteps(now, 'anime')) this.drawSpeedLines(s.t, now);
      for (const s of this.activeSteps(now, 'fire')) this.drawFire(s, now);
      for (const s of this.activeSteps(now, 'skull')) this.drawSkull(s.t);
      for (const s of this.activeSteps(now)) if (WORDS[s.kind]) this.drawWord(s.kind, s.t, now);
    }
    if (this.endFx) this.drawEnd(now);
    if (this.confetti.length) this.drawConfetti(now);
    if (set.grain) this.drawGrain();
  }

  /** The page itself (board, players, texts) on the scene layer. */
  drawScene(now) {
    const c = this.ctx;
    c.setTransform(K, 0, 0, K, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.shadowColor = 'transparent';
    const bg = c.createRadialGradient(W / 2, 0, 0, W / 2, 0, 780);
    bg.addColorStop(0, '#2c3246');
    bg.addColorStop(0.58, '#141823');
    bg.addColorStop(1, '#0b0d12');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    this.drawCaption();
    this.drawBar(this.root.querySelector('#barOpp'));
    this.drawBoard(now);
    this.drawBar(this.root.querySelector('#barMe'));
    this.drawHandle();
    this.drawBursts(now);
  }

  vignette(rgb, alpha, inner) {
    if (alpha <= 0.01) return;
    const o = this.out;
    const g = o.createRadialGradient(W / 2, H / 2, H * inner * 0.6, W / 2, H / 2, H * 0.72);
    g.addColorStop(0, `rgba(${rgb},0)`);
    g.addColorStop(1, `rgba(${rgb},${alpha})`);
    o.fillStyle = g;
    o.fillRect(0, 0, W, H);
  }

  drawGrain() {
    if (!this.grain) this.grain = [0, 1, 2].map(() => noiseTile(256));
    const o = this.out;
    const tile = this.grain[Math.floor(Math.random() * 3)];
    const pat = o.createPattern(tile, 'repeat');
    o.save();
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalCompositeOperation = 'overlay';
    o.globalAlpha = 0.16;
    o.translate(-Math.random() * 256, -Math.random() * 256);
    o.fillStyle = pat;
    o.fillRect(0, 0, W * K + 256, H * K + 256);
    o.restore();
  }

  drawBursts(now) {
    if (!this.bursts.length) return;
    const c = this.ctx;
    this.bursts = this.bursts.filter((b) => now - b.t0 < 900);
    for (const b of this.bursts) {
      const s = (now - b.t0) / 1000;
      const a = clamp(1 - s / 0.9);
      // shock ring
      if (s < 0.3) {
        c.beginPath();
        c.arc(b.x, b.y, 20 + s * 320, 0, Math.PI * 2);
        c.lineWidth = 6 * (1 - s / 0.3);
        c.strokeStyle = `rgba(255,230,140,${0.8 * (1 - s / 0.3)})`;
        c.stroke();
      }
      for (const p of b.parts) {
        const x = b.x + p.vx * s;
        const y = b.y + p.vy * s + 900 * s * s;
        c.save();
        c.globalAlpha = a;
        c.translate(x, y);
        c.rotate(p.rot + p.vr * s);
        c.fillStyle = p.color;
        if (p.spark) {
          c.shadowColor = '#ffd23f';
          c.shadowBlur = 10;
          c.fillRect(-p.size, -1.5, p.size * 2, 3);
        } else {
          c.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        }
        c.restore();
      }
    }
  }

  /** Where a point of the scene lands on the video, after the camera moved. */
  toScreen(p) {
    const c = this.cam || { scale: 1, fx: W / 2, fy: H / 2, dx: 0, dy: 0, rot: 0 };
    const pt = p || { x: W / 2, y: H / 2 };
    const x = (pt.x - c.fx) * c.scale;
    const y = (pt.y - c.fy) * c.scale;
    const cs = Math.cos(c.rot);
    const sn = Math.sin(c.rot);
    return { x: W / 2 + c.dx + x * cs - y * sn, y: H / 2 + c.dy + x * sn + y * cs };
  }

  /** Size of one board square on the video (after the camera). */
  squareSize() {
    const el = this.board?.el;
    return ((el ? el.offsetWidth : 504) / 8) * (this.cam?.scale || 1);
  }

  drawSpotlight(t) {
    const o = this.out;
    const p = this.toScreen(this.fx.focus);
    const dark = keyframes(t, [[0, 0], [0.14, 0.86], [0.8, 0.86], [1, 0]]);
    const r = Math.max(8, keyframes(t, [[0, 640], [0.3, this.squareSize() * 0.95], [0.8, this.squareSize() * 0.95], [1, 640]]));
    const g = o.createRadialGradient(p.x, p.y, r * 0.8, p.x, p.y, r * 1.35);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${dark})`);
    o.fillStyle = g;
    o.fillRect(0, 0, W, H);
    // a soft warm glow in the light
    const glow = o.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    glow.addColorStop(0, `rgba(255,236,190,${0.22 * dark})`);
    glow.addColorStop(1, 'rgba(255,236,190,0)');
    o.fillStyle = glow;
    o.fillRect(0, 0, W, H);
  }

  drawRings(t) {
    const o = this.out;
    const p = this.toScreen(this.fx.focus);
    for (let i = 0; i < 3; i++) {
      const lt = clamp((t - i * 0.13) / 0.7);
      if (lt <= 0 || lt >= 1) continue;
      const e = 1 - (1 - lt) ** 3;
      o.beginPath();
      o.arc(p.x, p.y, 16 + e * 720, 0, Math.PI * 2);
      o.lineWidth = 16 * (1 - lt) + 1;
      o.strokeStyle = `rgba(255,255,255,${0.85 * (1 - lt)})`;
      o.stroke();
    }
  }

  drawSpeedLines(t, now) {
    const o = this.out;
    const p = this.toScreen(this.fx.focus);
    const power = keyframes(t, [[0, 0], [0.08, 1], [0.75, 1], [1, 0]]);
    const rand = rng(Math.floor(now / 50) + 11);
    const clear = this.squareSize() * 1.6; // the piece stays visible in the middle
    o.save();
    o.fillStyle = '#fff';
    for (let i = 0; i < 80; i++) {
      const a = rand() * Math.PI * 2;
      const r0 = clear + rand() * 110;
      const r1 = 1300;
      const half = (0.004 + rand() * 0.012);
      o.globalAlpha = power * (0.5 + rand() * 0.45);
      o.beginPath();
      o.moveTo(p.x + Math.cos(a) * r0, p.y + Math.sin(a) * r0);
      o.lineTo(p.x + Math.cos(a - half) * r1, p.y + Math.sin(a - half) * r1);
      o.lineTo(p.x + Math.cos(a + half) * r1, p.y + Math.sin(a + half) * r1);
      o.closePath();
      o.fill();
    }
    o.restore();
  }

  drawFire(s, now) {
    const o = this.out;
    const power = keyframes(s.t, [[0, 0], [0.1, 1], [0.8, 1], [1, 0]]);
    // orange glow coming up from the bottom
    const g = o.createLinearGradient(0, H, 0, H * 0.45);
    g.addColorStop(0, `rgba(255,110,20,${0.6 * power})`);
    g.addColorStop(1, 'rgba(255,110,20,0)');
    o.fillStyle = g;
    o.fillRect(0, 0, W, H);
    // flames rising and swaying
    const rand = rng(Math.floor(this.fx.t0) + s.at + 5);
    o.save();
    o.textAlign = 'center';
    o.textBaseline = 'middle';
    for (let i = 0; i < 34; i++) {
      const x0 = rand() * W;
      const delay = rand() * 0.45;
      const dur = 0.4 + rand() * 0.25;
      const size = 48 + rand() * 50;
      const sway = rand() * 6;
      const lt = (s.t - delay) / dur;
      if (lt < 0 || lt > 1) continue;
      const y = H + 50 - lt * (H * 0.85);
      const x = x0 + Math.sin(lt * 6 + sway) * 18;
      o.globalAlpha = power * keyframes(lt, [[0, 0], [0.15, 1], [0.7, 1], [1, 0]]);
      o.font = `${size * (1 - lt * 0.45)}px ${EMOJI_FONT}`;
      o.fillText('\u{1F525}', x, y);
    }
    o.restore();
  }

  drawSkull(t) {
    const o = this.out;
    const alpha = keyframes(t, [[0, 0], [0.06, 1], [0.82, 1], [1, 0]]);
    const scale = keyframes(t, [[0, 3.2], [0.1, 0.92], [0.16, 1.08], [0.24, 1], [0.82, 1.04], [1, 1.25]]);
    const wobble = Math.sin(t * 40) * 0.04 * (1 - t);
    const br = this.board?.el ? this.rect(this.board.el) : null;
    const y = br ? br.y + br.h / 2 : H / 2;
    o.save();
    o.globalAlpha = alpha;
    o.translate(W / 2, y);
    o.rotate(wobble);
    o.scale(scale, scale);
    o.font = `230px ${EMOJI_FONT}`;
    o.textAlign = 'center';
    o.textBaseline = 'middle';
    o.shadowColor = 'rgba(0,0,0,.7)';
    o.shadowBlur = 30;
    o.shadowOffsetY = 12;
    o.fillText('\u{1F480}', 0, 0);
    o.restore();
  }

  drawWord(kind, t, now) {
    const glitch = kind === 'glitch';
    const word = WORDS[kind];
    if (!word) return;
    const alpha = keyframes(t, [[0, 0], [0.18, 1], [0.8, 1], [1, 0]]);
    const scale = glitch
      ? keyframes(t, [[0, 1.6], [0.15, 1], [1, 1.1]])
      : keyframes(t, [[0, 0.3], [0.18, 1.15], [0.3, 1], [0.8, 1.04], [1, 1.3]]);
    const rot = (glitch ? 0 : keyframes(t, [[0, -8], [0.18, -4], [1, -4]])) * (Math.PI / 180);
    const o = this.out;
    o.save();
    o.globalAlpha = alpha;
    o.translate(W / 2, 452);
    o.rotate(rot);
    o.scale(scale, scale);
    o.font = `${glitch ? 150 : 84}px ${IMPACT}`;
    o.textAlign = 'center';
    o.textBaseline = 'middle';
    o.lineJoin = 'round';
    if (glitch) {
      const j = rng(Math.floor(now / 45) + 3);
      o.globalCompositeOperation = 'screen';
      o.fillStyle = '#ff0055';
      o.fillText(word, (j() - 0.5) * 22, (j() - 0.5) * 8);
      o.fillStyle = '#00eaff';
      o.fillText(word, (j() - 0.5) * 22, (j() - 0.5) * 8);
      o.globalCompositeOperation = 'source-over';
      o.fillStyle = '#fff';
      o.fillText(word, 0, 0);
    } else {
      o.fillStyle = '#000';
      o.fillText(word, 0, 8);
      o.lineWidth = 6;
      o.strokeStyle = '#000';
      o.strokeText(word, 0, 0);
      o.fillStyle = WORD_COLORS[kind] || '#fff';
      o.fillText(word, 0, 0);
    }
    o.restore();
  }

  drawEnd(now) {
    const { title, sub, t0 } = this.endFx;
    const t = clamp((now - t0 - 150) / 600);
    if (t <= 0) return;
    const ease = 1 - (1 - t) ** 3;
    const c = this.out;
    c.save();
    c.globalAlpha = ease;
    c.translate(W / 2, H / 2);
    c.scale(0.8 + 0.2 * ease, 0.8 + 0.2 * ease);
    c.font = `72px ${IMPACT}`;
    const tw = c.measureText(title).width;
    c.font = '800 26px system-ui, "Segoe UI", sans-serif';
    const sw = c.measureText(sub).width;
    const w = Math.max(tw, sw) + 72;
    const h = 52 + 72 + 8 + 34;
    c.beginPath();
    c.roundRect(-w / 2, -h / 2, w, h, 22);
    c.fillStyle = 'rgba(10,12,18,.85)';
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(255,255,255,.15)';
    c.stroke();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `72px ${IMPACT}`;
    c.fillStyle = '#000';
    c.fillText(title, 0, -h / 2 + 26 + 36 + 6);
    c.fillStyle = '#ffd23f';
    c.fillText(title, 0, -h / 2 + 26 + 36);
    c.font = '800 26px system-ui, "Segoe UI", sans-serif';
    c.fillStyle = '#fff';
    c.fillText(sub, 0, -h / 2 + 26 + 72 + 8 + 17);
    c.restore();
  }

  drawConfetti(now) {
    const c = this.out;
    for (const p of this.confetti) {
      const t = ((now - p.t0) / 1000 - p.delay) / p.dur;
      if (t < 0 || t > 1) continue;
      c.save();
      c.translate(p.x, -20 + t * 1000);
      c.rotate((p.rot * t * Math.PI) / 180);
      c.fillStyle = p.color;
      c.fillRect(-p.size / 2, -p.size * 0.225, p.size, p.size * 0.45);
      c.restore();
    }
  }

  // ------------------------------------------------------------------ the page, on the scene layer
  drawCaption() {
    const el = this.root.querySelector('#capText');
    const text = (el?.textContent || '').trim().toUpperCase();
    if (!text) return;
    const r = this.rect(el);
    const c = this.ctx;
    const size = 46;
    c.font = `${size}px Impact, "Arial Black", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const maxW = r.w - 48;
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      const test = line ? `${line} ${word}` : word;
      if (c.measureText(test).width > maxW && line) { lines.push(line); line = word; } else line = test;
    }
    if (line) lines.push(line);
    const lh = size * 1.05;
    let y = r.y + r.h / 2 - ((lines.length - 1) * lh) / 2;
    for (const l of lines) {
      c.fillStyle = 'rgba(0,0,0,.45)';
      c.fillText(l, r.x + r.w / 2, y + 5);
      c.fillStyle = '#fff';
      c.fillText(l, r.x + r.w / 2, y);
      y += lh;
    }
  }

  drawBar(bar) {
    if (!bar) return;
    const c = this.ctx;
    const avatar = bar.querySelector('.avatar');
    if (avatar) {
      const r = this.rect(avatar);
      const white = avatar.classList.contains('w');
      c.beginPath();
      c.roundRect(r.x, r.y, r.w, r.h, 10);
      c.fillStyle = white ? '#f1f1ee' : '#2a2d38';
      c.fill();
      if (!white) { c.lineWidth = 2; c.strokeStyle = '#4a4f61'; c.stroke(); }
      c.fillStyle = white ? '#222' : '#fff';
      c.font = '900 24px system-ui, "Segoe UI", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(avatar.textContent.trim(), r.x + r.w / 2, r.y + r.h / 2 + 1);
    }

    const pname = bar.querySelector('.pname');
    if (pname) {
      const r = this.rect(pname);
      const name = (pname.childNodes[0]?.textContent || '').trim();
      const rating = pname.querySelector('.prating')?.textContent || '';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.font = '800 19px system-ui, "Segoe UI", sans-serif';
      c.fillStyle = '#fff';
      c.fillText(name, r.x, r.y + r.h / 2);
      if (rating) {
        const w = c.measureText(`${name} `).width;
        c.font = '600 19px system-ui, "Segoe UI", sans-serif';
        c.fillStyle = '#a6acc0';
        c.fillText(rating, r.x + w, r.y + r.h / 2);
      }
    }

    for (const p of bar.querySelectorAll('.pcap .piece')) {
      const r = this.rect(p);
      this.drawGlyph(p.textContent, p.classList.contains('w'), r.x + r.w / 2, r.y + r.h / 2, 22, 1);
    }
    const adv = bar.querySelector('.pcap .adv');
    if (adv) {
      const r = this.rect(adv);
      c.font = '700 14px system-ui, "Segoe UI", sans-serif';
      c.fillStyle = '#a6acc0';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(adv.textContent, r.x, r.y + r.h / 2);
    }

    const clock = bar.querySelector('.clock');
    if (clock && !clock.hidden) {
      const r = this.rect(clock);
      const active = clock.classList.contains('active');
      const low = active && clock.classList.contains('low');
      c.beginPath();
      c.roundRect(r.x, r.y, r.w, r.h, 9);
      c.fillStyle = low ? '#ff4d4d' : active ? '#f4f5f9' : '#23273a';
      c.fill();
      c.fillStyle = low ? '#fff' : active ? '#111' : '#8f95aa';
      c.font = '800 28px ui-monospace, Consolas, monospace';
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      c.fillText(clock.textContent, r.x + r.w - 14, r.y + r.h / 2 + 1);
    }
  }

  drawHandle() {
    const el = this.root.querySelector('#handleText');
    const text = (el?.textContent || '').trim();
    if (!text) return;
    const r = this.rect(el);
    const c = this.ctx;
    c.font = '800 20px system-ui, "Segoe UI", sans-serif';
    c.fillStyle = 'rgba(255,255,255,.7)';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, r.x + r.w / 2, r.y + r.h / 2);
  }

  drawGlyph(ch, white, x, y, size, scale = 1) {
    const c = this.ctx;
    c.save();
    c.font = `${size * scale}px ${PIECE_FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (white) {
      c.lineJoin = 'round';
      c.lineWidth = Math.max(2, size * 0.052) * scale;
      c.strokeStyle = '#1c1c1c';
      c.shadowColor = 'rgba(0,0,0,.35)';
      c.shadowBlur = size * 0.06;
      c.shadowOffsetY = size * 0.05;
      c.strokeText(ch, x, y);
      c.shadowColor = 'transparent';
      c.fillStyle = '#fdfdfb';
      c.fillText(ch, x, y);
    } else {
      c.shadowColor = 'rgba(255,255,255,.45)';
      c.shadowBlur = 2;
      c.fillStyle = '#161616';
      c.fillText(ch, x, y);
    }
    c.restore();
  }

  drawBoard(now) {
    const b = this.board;
    const el = b.el;
    const r = this.rect(el);
    const sq = r.w / 8;
    const c = this.ctx;
    const css = getComputedStyle(el);
    const v = (name) => css.getPropertyValue(name).trim();
    const light = v('--light');
    const dark = v('--dark');
    const files = 'abcdefgh';
    const xy = (s) => { const p = b.xy(s); return { x: r.x + p.col * sq, y: r.y + p.row * sq }; };

    c.save();
    c.shadowColor = 'rgba(0,0,0,.45)';
    c.shadowBlur = 40;
    c.shadowOffsetY = 12;
    c.beginPath();
    c.roundRect(r.x, r.y, r.w, r.h, 6);
    c.fillStyle = light;
    c.fill();
    c.restore();

    c.save();
    c.beginPath();
    c.roundRect(r.x, r.y, r.w, r.h, 6);
    c.clip();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const s = b.sqAt(col, row);
        const isDark = (files.indexOf(s[0]) + Number(s[1])) % 2 === 1;
        c.fillStyle = isDark ? dark : light;
        c.fillRect(r.x + col * sq, r.y + row * sq, sq + 0.5, sq + 0.5);
        c.font = `800 ${sq * 0.19}px system-ui, sans-serif`;
        c.fillStyle = isDark ? light : dark;
        if (col === 0) {
          c.textAlign = 'left';
          c.textBaseline = 'top';
          c.fillText(s[1], r.x + sq * 0.06, r.y + row * sq + sq * 0.05);
        }
        if (row === 7) {
          c.textAlign = 'right';
          c.textBaseline = 'bottom';
          c.fillText(s[0], r.x + col * sq + sq * 0.93, r.y + row * sq + sq * 0.96);
        }
      }
    }

    const { last, check, badge } = b.marks;
    if (last) {
      c.fillStyle = v('--last');
      for (const s of last) { const p = xy(s); c.fillRect(p.x, p.y, sq, sq); }
    }
    if (b.selected) { const p = xy(b.selected); c.fillStyle = v('--sel'); c.fillRect(p.x, p.y, sq, sq); }
    if (check) {
      const p = xy(check);
      const g = c.createRadialGradient(p.x + sq / 2, p.y + sq / 2, 0, p.x + sq / 2, p.y + sq / 2, sq * 0.72);
      g.addColorStop(0, 'rgba(255,35,35,1)');
      g.addColorStop(0.55, 'rgba(255,35,35,.55)');
      g.addColorStop(1, 'rgba(255,35,35,0)');
      c.fillStyle = g;
      c.fillRect(p.x, p.y, sq, sq);
    }
    c.restore();

    // pieces (read where each one is right now, even in the middle of a slide or a drag)
    const nodes = [...b.piecesEl.children].map((p) => {
      const st = getComputedStyle(p);
      const m = new DOMMatrixReadOnly(st.transform === 'none' ? undefined : st.transform);
      const size = p.offsetWidth || sq;
      return { p, col: m.e / size, row: m.f / size, scale: m.a || 1, alpha: Number(st.opacity), top: p.classList.contains('dragging') ? 2 : Number(st.zIndex) || 0 };
    }).sort((a, z) => a.top - z.top);
    for (const n of nodes) {
      if (n.alpha <= 0.01) continue;
      c.globalAlpha = n.alpha;
      const cx = r.x + (n.col + 0.5 * n.scale) * sq;
      const cy = r.y + (n.row + 0.5 * n.scale) * sq - sq * 0.03;
      this.drawGlyph(n.p.textContent, n.p.classList.contains('w'), cx, cy, sq * 0.84, n.scale);
    }
    c.globalAlpha = 1;

    if (!b.hideDots) {
      c.fillStyle = v('--dot');
      c.strokeStyle = v('--dot');
      for (const d of b.dots) {
        const p = xy(d.to);
        c.beginPath();
        if (d.capture) {
          c.lineWidth = sq * 0.085;
          c.arc(p.x + sq / 2, p.y + sq / 2, sq * 0.47 - c.lineWidth / 2, 0, Math.PI * 2);
          c.stroke();
        } else {
          c.arc(p.x + sq / 2, p.y + sq / 2, sq * 0.15, 0, Math.PI * 2);
          c.fill();
        }
      }
    }

    if (badge) {
      const key = `${badge.sq}${badge.kind}`;
      if (key !== this.badgeKey) { this.badgeKey = key; this.badgeAt = now; }
      const t = clamp((now - this.badgeAt) / 350);
      const pop = t < 1 ? keyframes(t, [[0, 0], [0.7, 1.15], [1, 1]]) : 1;
      const p = xy(badge.sq);
      const cx = p.x + sq * 0.92;
      const cy = p.y + sq * 0.08;
      const rad = sq * 0.22 * pop;
      if (rad > 0.5) {
        c.save();
        c.shadowColor = 'rgba(0,0,0,.4)';
        c.shadowBlur = 8;
        c.shadowOffsetY = 3;
        c.beginPath();
        c.arc(cx, cy, rad, 0, Math.PI * 2);
        c.fillStyle = BADGE_COLORS[badge.kind] || '#888';
        c.fill();
        c.restore();
        c.lineWidth = sq * 0.03 * pop;
        c.strokeStyle = '#fff';
        c.beginPath();
        c.arc(cx, cy, rad, 0, Math.PI * 2);
        c.stroke();
        c.fillStyle = '#fff';
        c.font = `900 ${sq * (badge.kind === 'skull' ? 0.24 : 0.22) * pop}px system-ui, ${EMOJI_FONT}`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(badge.text, cx, cy + 1);
      }
    } else {
      this.badgeKey = '';
    }
  }
}
