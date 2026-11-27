import { Chess, validateFen } from '../lib/chess.js';
import { Board, glyph } from './board.js';
import { sound, moveSound, soundTrack, setSpeakers } from './sound.js';
import { StageRenderer } from './video.js';
import { startRecording } from './recorder.js';

// ---------------------------------------------------------------- helpers
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const other = (c) => (c === 'w' ? 'b' : 'w');
const colorName = (c) => (c === 'w' ? 'White' : 'Black');

function read(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

const START_FEN = new Chess().fen();
const LAND_MS = 170; // a sliding piece (210 ms, easing out) is visually on its square by then

/** The move sound plays when the piece LANDS, like on chess.com (a dragged piece is already there). */
async function landWithSound(slide, dragged, play) {
  if (!dragged) await sleep(LAND_MS);
  play();
  await slide;
}
const LS = { draft: 'cs_draft', saved: 'cs_saved', settings: 'cs_settings' };
// Effects you can put on a move. A move can have several: they play one after
// the other, in the order you clicked them (the timing lives in video.js).
const EFFECTS = {
  brilliant: { badge: '!!' },
  great: { badge: '!' },
  blunder: { badge: '??' },
  skull: { badge: '\u{1F480}' },
  zoom: { icon: '\u{1F50D}' },
  glitch: { icon: '\u26A1' },
  spin: { icon: '\u{1F300}' },
  shockwave: { icon: '\u{1F4A2}' },
  spotlight: { icon: '\u{1F526}' },
  strobe: { icon: '\u{1F313}' },
  fire: { icon: '\u{1F525}' },
  anime: { icon: '\u{1F4A8}' },
  freeze: { icon: '\u23F8' },
};
const BADGE_ORDER = ['brilliant', 'great', 'blunder', 'skull'];

/** The effects on move number i, always as a list (old saves stored a single word). */
function effectsOf(i) {
  const v = game.marks[i];
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]).filter((k) => EFFECTS[k]);
}
function badgeFor(list, sq) {
  // the piece keeps the badge of the LAST verdict (e.g. "!!" then "??" ends on "??")
  const kind = [...list].reverse().find((k) => BADGE_ORDER.includes(k));
  return kind && sq ? { sq, kind, text: EFFECTS[kind].badge } : null;
}
const effectsLabel = (list) => list.map((k) => EFFECTS[k].badge || EFFECTS[k].icon).join('');

const DEFAULTS = {
  me: { name: 'Me', rating: '' },
  opp: { name: 'Mr. Blunder', rating: '' },
  caption: 'Watch this move…',
  handle: '',
  theme: 'walnut',
  clock: true,
  minutes: 3,
  thinkMin: 0.6,
  thinkMax: 1.8,
  sound: true,
  dots: 'all',
  hint: true,
  bpm: 0,
  checkFlash: true,
  captureBurst: true,
  phonk: false,
  grain: false,
};

const newGame = () => ({ id: uid(), name: 'My game', startFen: START_FEN, myColor: 'w', moves: [], marks: {}, videoStart: 0 });

let game = read(LS.draft, null) || newGame();
let settings = { ...DEFAULTS, ...read(LS.settings, {}) };
settings.me = { ...DEFAULTS.me, ...settings.me };
settings.opp = { ...DEFAULTS.opp, ...settings.opp };
let cursor = game.moves.length; // how many moves are played on the Prepare board
let prepFlipped = false;

const saveDraft = () => write(LS.draft, game);
const saveSettings = () => write(LS.settings, settings);
const plain = (mv) => ({ from: mv.from, to: mv.to, ...(mv.promotion ? { promotion: mv.promotion } : {}) });

function chessAt(ply) {
  const c = new Chess(game.startFen);
  for (let i = 0; i < ply && i < game.moves.length; i++) c.move(plain(game.moves[i]));
  return c;
}

function kingInCheck(chess) {
  if (!chess.inCheck()) return null;
  const turn = chess.turn();
  for (const rank of chess.board()) for (const cell of rank) if (cell && cell.type === 'k' && cell.color === turn) return cell.square;
  return null;
}

/** Colour that plays move number `i` (0 = first move of the game). */
function colorOfPly(i) {
  const first = game.startFen.split(' ')[1] || 'w';
  return i % 2 === 0 ? first : other(first);
}

function pickPromotion(boardEl, color) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'promo';
    ov.innerHTML = `<div class="promo-box">${['q', 'r', 'b', 'n']
      .map((t) => `<button data-p="${t}" class="piece ${color}"><span>${glyph(t)}</span></button>`)
      .join('')}<button data-p="" class="promo-x" title="Cancel">&times;</button></div>`;
    ov.addEventListener('pointerdown', (e) => e.stopPropagation());
    ov.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      ov.remove();
      resolve(b ? b.dataset.p || null : null);
    });
    boardEl.appendChild(ov);
  });
}

function applyTheme() {
  for (const el of [$('#prepBoard'), $('#recBoard')]) el.dataset.theme = settings.theme;
}

// ================================================================ 1. PREPARE
let prepChess = chessAt(cursor);

const prepBoard = new Board($('#prepBoard'), {
  canPick: (sq) => {
    const p = prepChess.get(sq);
    return !!p && p.color === prepChess.turn() && !prepChess.isGameOver();
  },
  targets: (sq) => prepChess.moves({ square: sq, verbose: true }).map((m) => ({ to: m.to, capture: !!m.captured })),
  onMove: async (from, to, { dragged }) => {
    const options = prepChess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (!options.length) return false;
    let promotion;
    if (options[0].promotion) {
      promotion = await pickPromotion($('#prepBoard'), prepChess.turn());
      if (!promotion) return false;
    }
    const m = prepChess.move({ from, to, ...(promotion ? { promotion } : {}) });
    if (cursor < game.moves.length) {
      // a new move in the middle of the game replaces everything after it
      game.moves = game.moves.slice(0, cursor);
      for (const k of Object.keys(game.marks)) if (Number(k) >= cursor) delete game.marks[k];
      if (game.videoStart > cursor) game.videoStart = cursor;
    }
    game.moves.push({ ...plain(m), san: m.san });
    cursor++;
    await landWithSound(prepBoard.commit(m, prepChess, dragged), dragged, () => moveSound(m, prepChess));
    saveDraft();
    renderPrepare(false);
    return true;
  },
});

function renderPrepare(redraw = true) {
  prepChess = chessAt(cursor);
  const orient = prepFlipped ? other(game.myColor) : game.myColor;
  if (redraw) {
    prepBoard.select(null);
    prepBoard.setOrientation(orient);
    prepBoard.setPosition(prepChess);
  }
  const last = cursor > 0 ? game.moves[cursor - 1] : null;
  const fxList = cursor > 0 ? effectsOf(cursor - 1) : [];
  prepBoard.setMarks({
    last: last ? [last.from, last.to] : null,
    check: kingInCheck(prepChess),
    badge: badgeFor(fxList, last?.to),
  });

  $('#gameName').value = game.name;
  $$('#colorSeg button').forEach((b) => b.classList.toggle('active', b.dataset.color === game.myColor));

  // status line
  let status;
  if (prepChess.isCheckmate()) status = `Checkmate! ${colorName(other(prepChess.turn()))} wins.`;
  else if (prepChess.isDraw() || prepChess.isStalemate()) status = 'Draw.';
  else {
    const who = prepChess.turn() === game.myColor ? 'your move' : "the opponent's move";
    status = `${colorName(prepChess.turn())} to play (${who}).`;
    if (cursor < game.moves.length) status += ' Playing a move here replaces the moves after it.';
  }
  $('#prepStatus').textContent = status;

  renderMoveList();
  renderMarkTools();
  renderSaved();
}

function renderMoveList() {
  const list = $('#moveList');
  if (!game.moves.length) {
    list.innerHTML = '<p class="muted empty">Move the pieces on the board. Play both colours: your moves and the answers you want the opponent to play.</p>';
    return;
  }
  const parts = game.startFen.split(' ');
  let num = Number(parts[5]) || 1;
  let turn = parts[1] || 'w';
  let html = '';
  game.moves.forEach((mv, i) => {
    if (i === game.videoStart && i > 0) html += '<span class="vstart" title="The video starts here">&#9654; video</span>';
    if (turn === 'w') html += `<span class="num">${num}.</span>`;
    else if (i === 0) html += `<span class="num">${num}…</span>`;
    const fxList = effectsOf(i);
    const cls = ['ply'];
    if (i + 1 === cursor) cls.push('active');
    if (colorOfPly(i) === game.myColor) cls.push('mine');
    if (i < game.videoStart) cls.push('before');
    html += `<button class="${cls.join(' ')}" data-ply="${i + 1}">${esc(mv.san)}${fxList.length ? `<b class="mk-${BADGE_ORDER.find((k) => fxList.includes(k)) || 'fx'}">${effectsLabel(fxList)}</b>` : ''}</button>`;
    if (turn === 'b') num++;
    turn = other(turn);
  });
  if (game.videoStart === game.moves.length && game.videoStart > 0) html += '<span class="vstart">&#9654; video</span>';
  list.innerHTML = html;
  // scroll only the move list (scrollIntoView would also scroll the page on phones)
  const active = list.querySelector('.ply.active');
  if (active) {
    const top = active.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - active.offsetHeight) list.scrollTop = top - 8;
  }
}

function renderMarkTools() {
  const has = cursor > 0;
  const mv = has ? game.moves[cursor - 1] : null;
  $('#markLabel').innerHTML = has
    ? `Effects on <b>${esc(mv.san)}</b> (${colorOfPly(cursor - 1) === game.myColor ? 'my move' : "opponent's move"}). Pick several: they play one after the other, in the order of the numbers.`
    : 'Click a move in the list to give it effects (big word, skull, zoom, spin, fire…).';
  const current = has ? effectsOf(cursor - 1) : [];
  $$('#markChips .chip').forEach((b) => {
    b.disabled = !has;
    b.classList.toggle('on', has && (b.dataset.mark ? current.includes(b.dataset.mark) : !current.length));
    const n = b.dataset.mark ? current.indexOf(b.dataset.mark) : -1;
    if (n >= 0 && current.length > 1) b.dataset.order = n + 1;
    else delete b.dataset.order;
  });
  const vs = game.videoStart;
  $('#videoStartLabel').textContent = vs === 0 ? 'Video starts at the beginning' : `Video starts after ${game.moves[vs - 1]?.san || '?'}`;
}

function renderSaved() {
  const saved = read(LS.saved, []);
  const ul = $('#savedList');
  if (!saved.length) { ul.innerHTML = '<li class="muted">No saved games yet.</li>'; return; }
  ul.innerHTML = saved
    .map((g) => `<li class="${g.id === game.id ? 'current' : ''}">
      <span class="sname">${esc(g.name)}</span><span class="muted">${g.moves.length} moves</span>
      <button class="btn small ghost" data-load="${g.id}">Open</button>
      <button class="btn small ghost danger" data-del="${g.id}" title="Delete">&times;</button></li>`)
    .join('');
}

function goTo(ply) {
  cursor = Math.max(0, Math.min(game.moves.length, ply));
  renderPrepare();
}

$('#moveList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ply]');
  if (b) goTo(Number(b.dataset.ply));
});
$$('[data-nav]').forEach((b) => b.addEventListener('click', () => {
  const n = b.dataset.nav;
  goTo(n === 'first' ? 0 : n === 'prev' ? cursor - 1 : n === 'next' ? cursor + 1 : game.moves.length);
}));
document.addEventListener('keydown', (e) => {
  if (!$('#prepare').classList.contains('active')) return;
  if (e.target.closest('input, textarea, select')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(cursor - 1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); goTo(cursor + 1); }
});
$('#flipPrep').addEventListener('click', () => { prepFlipped = !prepFlipped; renderPrepare(); });

$('#gameName').addEventListener('input', (e) => { game.name = e.target.value; saveDraft(); });
$$('#colorSeg button').forEach((b) => b.addEventListener('click', () => {
  game.myColor = b.dataset.color;
  prepFlipped = false;
  saveDraft();
  renderPrepare();
}));

$$('#markChips .chip').forEach((b) => b.addEventListener('click', () => {
  if (cursor === 0) return;
  const k = b.dataset.mark;
  let list = effectsOf(cursor - 1);
  if (!k) list = [];
  else if (list.includes(k)) list = list.filter((x) => x !== k); // click again = remove it
  else list.push(k); // added at the end: it plays after the others
  if (list.length) game.marks[cursor - 1] = list;
  else delete game.marks[cursor - 1];
  saveDraft();
  renderPrepare(false);
}));
$('#videoStartBtn').addEventListener('click', () => {
  game.videoStart = cursor;
  saveDraft();
  renderPrepare(false);
  toast(cursor === 0 ? 'The video starts at the beginning.' : `The video starts after ${game.moves[cursor - 1].san}.`);
});

$('#undoBtn').addEventListener('click', () => {
  if (!game.moves.length) return;
  game.moves.pop();
  delete game.marks[game.moves.length];
  if (game.videoStart > game.moves.length) game.videoStart = game.moves.length;
  cursor = game.moves.length;
  saveDraft();
  renderPrepare();
});
$('#clearBtn').addEventListener('click', () => {
  if (game.moves.length && !confirm('Remove all the moves of this game?')) return;
  game.moves = [];
  game.marks = {};
  game.videoStart = 0;
  cursor = 0;
  saveDraft();
  renderPrepare();
});

function setStart(fen, moves = []) {
  game.startFen = fen;
  game.moves = moves;
  game.marks = {};
  game.videoStart = 0;
  cursor = moves.length;
  saveDraft();
  renderPrepare();
}

$('#pgnBtn').addEventListener('click', () => {
  const text = $('#pgnInput').value.trim();
  if (!text) { toast('Paste the moves of a game first.'); return; }
  try {
    const c = new Chess();
    c.loadPgn(text);
    const hist = c.history({ verbose: true });
    const start = hist[0]?.before || c.fen();
    setStart(start, hist.map((m) => ({ ...plain(m), san: m.san })));
    toast(`Loaded ${hist.length} moves. Click a move to choose where the video starts.`);
  } catch (err) {
    toast('These moves could not be read. Check the PGN.');
    console.warn(err);
  }
});
$('#fenBtn').addEventListener('click', () => {
  const fen = $('#fenInput').value.trim();
  const check = validateFen(fen);
  if (!check.ok) { toast(`This position is not valid: ${check.error}`); return; }
  if (game.moves.length && !confirm('Start from this position? The moves of this game will be removed.')) return;
  setStart(fen);
});
$('#stdBtn').addEventListener('click', () => {
  if (game.moves.length && !confirm('Go back to the normal start? The moves of this game will be removed.')) return;
  setStart(START_FEN);
});

$('#saveBtn').addEventListener('click', () => {
  const saved = read(LS.saved, []);
  const copy = JSON.parse(JSON.stringify({ ...game, savedAt: Date.now() }));
  const i = saved.findIndex((g) => g.id === game.id);
  if (i >= 0) saved[i] = copy; else saved.unshift(copy);
  write(LS.saved, saved);
  renderSaved();
  toast(`"${game.name}" saved.`);
});
$('#newBtn').addEventListener('click', () => {
  game = newGame();
  cursor = 0;
  prepFlipped = false;
  saveDraft();
  renderPrepare();
});
$('#savedList').addEventListener('click', (e) => {
  const load = e.target.closest('[data-load]');
  const del = e.target.closest('[data-del]');
  const saved = read(LS.saved, []);
  if (load) {
    const g = saved.find((x) => x.id === load.dataset.load);
    if (!g) return;
    game = JSON.parse(JSON.stringify(g));
    cursor = game.moves.length;
    prepFlipped = false;
    saveDraft();
    renderPrepare();
    toast(`"${game.name}" opened.`);
  }
  if (del) {
    const g = saved.find((x) => x.id === del.dataset.del);
    if (!g || !confirm(`Delete "${g.name}"?`)) return;
    write(LS.saved, saved.filter((x) => x.id !== g.id));
    renderSaved();
  }
});

// ================================================================ 2. PLAY & RECORD
const INIT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const rec = { chess: new Chess(), ply: 0, playing: false, clocks: { w: 0, b: 0 }, oppTimer: null, recorder: null, runId: 0 };

const recBoard = new Board($('#recBoard'), {
  canPick: (sq) => {
    if (!rec.playing || rec.chess.turn() !== game.myColor) return false;
    const p = rec.chess.get(sq);
    if (!p || p.color !== game.myColor) return false;
    if (settings.dots === 'planned') return sq === game.moves[rec.ply]?.from;
    return true;
  },
  targets: (sq) => {
    if (settings.dots === 'planned') {
      const plan = game.moves[rec.ply];
      return plan && plan.from === sq ? [{ to: plan.to, capture: !!rec.chess.get(plan.to) }] : [];
    }
    return rec.chess.moves({ square: sq, verbose: true }).map((m) => ({ to: m.to, capture: !!m.captured }));
  },
  onMove: async (from, to, { dragged }) => {
    const plan = game.moves[rec.ply];
    if (!plan || plan.from !== from || plan.to !== to) { wrongMove(plan); return false; }
    await playRecMove(plan, dragged);
    return true;
  },
});

function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fillBar(el, p, color) {
  const initial = (p.name || '?').trim().charAt(0).toUpperCase() || '?';
  el.innerHTML = `<div class="avatar ${color}">${esc(initial)}</div>
    <div class="pinfo"><div class="pname">${esc(p.name || 'Player')}${p.rating ? ` <span class="prating">(${esc(p.rating)})</span>` : ''}</div>
    <div class="pcap" data-cap="${color}"></div></div>
    <div class="clock" data-clock="${color}"></div>`;
}

function renderBars() {
  fillBar($('#barOpp'), settings.opp, other(game.myColor));
  fillBar($('#barMe'), settings.me, game.myColor);
  renderMaterial();
  renderClocks();
}

function renderMaterial() {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const rank of rec.chess.board()) for (const c of rank) if (c && c.type !== 'k') count[c.color][c.type]++;
  const points = (c) => Object.keys(VALUE).reduce((s, t) => s + VALUE[t] * count[c][t], 0);
  for (const color of ['w', 'b']) {
    const victim = other(color);
    let html = '';
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      const missing = Math.max(0, INIT[t] - count[victim][t]);
      if (missing) html += `<span class="capgroup">${`<span class="piece ${victim}"><span>${glyph(t)}</span></span>`.repeat(missing)}</span>`;
    }
    const diff = points(color) - points(victim);
    if (diff > 0) html += `<span class="adv">+${diff}</span>`;
    const el = $(`[data-cap="${color}"]`);
    if (el) el.innerHTML = html;
  }
}

function renderClocks() {
  $$('[data-clock]').forEach((el) => {
    const c = el.dataset.clock;
    el.hidden = !settings.clock;
    el.textContent = fmtClock(rec.clocks[c]);
    el.classList.toggle('active', rec.playing && rec.chess.turn() === c);
    el.classList.toggle('low', rec.clocks[c] < 20000);
  });
}

let lastTick = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = now - lastTick;
  lastTick = now;
  if (!rec.playing) return;
  const t = rec.chess.turn();
  rec.clocks[t] = Math.max(0, rec.clocks[t] - dt);
  renderClocks();
}, 100);

function applySettings() {
  sound.enabled = settings.sound;
  recBoard.hideDots = settings.dots === 'none';
  applyTheme();
  $('#capText').textContent = settings.caption;
  $('#capText').hidden = !settings.caption.trim();
  $('#handleText').textContent = settings.handle;
  renderBars();
}

function getPath(obj, path) { return path.split('.').reduce((o, k) => o?.[k], obj); }
function setPath(obj, path, v) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = v;
}
$$('[data-set]').forEach((el) => {
  const path = el.dataset.set;
  const v = getPath(settings, path);
  if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
  el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
    let val = el.type === 'checkbox' ? el.checked : el.value;
    if (el.type === 'number') val = Number(val) || 0;
    setPath(settings, path, val);
    saveSettings();
    applySettings();
    if (path === 'minutes' && !rec.playing) resetRecord();
  });
});

function setStatus(msg) { $('#recStatus').textContent = msg; }

function showHint(plan) {
  const el = $('#recHint');
  el.classList.remove('wrong', 'wait');
  if (!plan) { el.innerHTML = ''; return; }
  if (!settings.hint) { el.innerHTML = '<b>Your move!</b>'; return; }
  const p = rec.chess.get(plan.from);
  el.innerHTML = `<b>Your move:</b> <span class="piece ${p?.color || 'w'}"><span>${p ? glyph(p.type) : ''}</span></span>
    ${plan.from} &rarr; ${plan.to} <span class="muted">(${esc(plan.san)})</span>`;
}

function wrongMove(plan) {
  if (!plan) return;
  const el = $('#recHint');
  el.innerHTML = `Not that one: the plan is <b>${esc(plan.san)}</b> (${plan.from} &rarr; ${plan.to})`;
  el.classList.remove('wrong');
  void el.offsetWidth;
  el.classList.add('wrong');
}

function recMarks(lastMove, plyIndex, withBadge) {
  const fxList = withBadge && plyIndex != null ? effectsOf(plyIndex) : [];
  recBoard.setMarks({
    last: lastMove ? [lastMove.from, lastMove.to] : null,
    check: kingInCheck(rec.chess),
    badge: badgeFor(fxList, lastMove?.to),
  });
}

function clearFx() {
  fxSoundTimers.forEach(clearTimeout);
  renderer.reset();
  if (!rec.recorder) renderer.beat0 = null; // while recording, the beat counts from the start of the video
}

function resetRecord() {
  rec.runId++;
  clearTimeout(rec.oppTimer);
  rec.playing = false;
  rec.chess = chessAt(game.videoStart);
  rec.ply = game.videoStart;
  rec.clocks = { w: settings.minutes * 60000, b: settings.minutes * 60000 };
  recBoard.select(null);
  recBoard.setOrientation(game.myColor);
  recBoard.setPosition(rec.chess);
  recMarks(game.moves[game.videoStart - 1], null, false);
  clearFx();
  $('#recGameName').textContent = game.name;
  showHint(null);
  applySettings();
  const left = game.moves.length - game.videoStart;
  setStatus(left > 0 ? `${left} moves are ready. Press Start.` : 'No moves to play yet: prepare them in step 1.');
  $('#startBtn').innerHTML = '&#9654; Start';
}

function startGame() {
  resetRecord();
  if (game.moves.length - game.videoStart <= 0) { toast('Prepare some moves first (step 1).'); return false; }
  sound.unlock();
  rec.playing = true;
  if (renderer.beat0 == null) renderer.beat0 = performance.now();
  $('#startBtn').innerHTML = '&#8634; Start again';
  setStatus('Playing…');
  renderClocks();
  nextTurn();
  return true;
}

function nextTurn() {
  if (!rec.playing) return;
  if (rec.ply >= game.moves.length || rec.chess.isGameOver()) { finish(); return; }
  const plan = game.moves[rec.ply];
  if (rec.chess.turn() === game.myColor) { showHint(plan); return; }
  showHint(null);
  const el = $('#recHint');
  el.innerHTML = `${esc(settings.opp.name || 'Opponent')} is thinking…`;
  el.classList.add('wait');
  const lo = Math.max(0, Math.min(settings.thinkMin, settings.thinkMax));
  const hi = Math.max(settings.thinkMin, settings.thinkMax);
  const delay = (lo + Math.random() * (hi - lo)) * 1000;
  const run = rec.runId;
  rec.oppTimer = setTimeout(() => { if (rec.playing && run === rec.runId) playRecMove(plan, false); }, delay);
}

async function playRecMove(plan, dragged) {
  const run = rec.runId;
  const ply = rec.ply;
  const m = rec.chess.move(plain(plan));
  rec.ply++;
  const after = rec.chess;
  await landWithSound(recBoard.commit(m, after, dragged), dragged, () => moveSound(m, after));
  if (run !== rec.runId) return;
  recMarks(m, ply, true);
  renderMaterial();
  renderClocks();
  if (m.captured && settings.captureBurst) renderer.burst(m.to, other(m.color));
  if (rec.chess.inCheck() && settings.checkFlash) renderer.check();
  const fxList = effectsOf(ply);
  if (fxList.length) {
    const plan = fxMark(fxList, m.to);
    await sleep(plan.total); // nobody moves until the last effect is done
  }
  if (run !== rec.runId) return;
  nextTurn();
}

/** Plays the effects of a marked move one after the other (picture + sound). */
let fxSoundTimers = [];
function fxMark(list, sq) {
  fxSoundTimers.forEach(clearTimeout);
  const plan = renderer.mark(list, sq);
  fxSoundTimers = plan.steps.map((s) => setTimeout(() => sound[s.kind]?.(), s.at));
  return plan;
}

function finish() {
  rec.playing = false;
  clearTimeout(rec.oppTimer);
  renderClocks();
  showHint(null);
  const c = rec.chess;
  if (c.isCheckmate()) {
    const winner = other(c.turn());
    const iWon = winner === game.myColor;
    renderer.end('CHECKMATE', `${(iWon ? settings.me.name : settings.opp.name) || colorName(winner)} wins`, iWon);
    sound.end(iWon);
  } else if (c.isGameOver()) {
    renderer.end('DRAW', c.isStalemate() ? 'Stalemate' : 'Nobody wins', false);
    sound.end(false);
  }
  setStatus('Done! Press Start again to replay it.');
  if (rec.recorder) setTimeout(() => stopRecording(), 2600);
}

async function stopRecording() {
  const r = rec.recorder;
  if (!r) return;
  rec.recorder = null;
  updateRecBtn();
  try {
    const file = await r.stop();
    if (lastVideoUrl) URL.revokeObjectURL(lastVideoUrl);
    lastVideoUrl = file.url;
    const mb = (file.size / 1048576).toFixed(1);
    $('#recResult').innerHTML = `<b>Video ready</b> (${mb} MB, .${file.ext}). It went to your Downloads folder.
      <a class="btn small" href="${file.url}" download="${esc(file.name)}">Download it again</a>`;
    $('#recResult').hidden = false;
    setStatus('Video saved. Press Record video to make another one.');
    toast('Video saved in your Downloads.');
  } catch (err) {
    console.error(err);
    setStatus(`The recording failed: ${err.message || err}`);
  }
}

function updateRecBtn() {
  const b = $('#recBtn');
  b.classList.toggle('live', !!rec.recorder);
  b.innerHTML = rec.recorder ? '&#9632; Stop recording' : '&#9679; Record video';
}

let lastVideoUrl = null;
const renderer = new StageRenderer($('#stageInner'), recBoard, () => settings);
// What you see on the record screen IS the video picture. The page underneath is
// invisible but still takes your clicks and drags.
renderer.canvas.className = 'video-canvas';
$('#stage').prepend(renderer.canvas);
$('#stage').classList.add('live');
window.chessStudio = { renderer, sound, setSpeakers }; // handy for testing in the console

// "Try an effect" buttons (they also make a sound, so you hear them too)
$$('[data-try]').forEach((b) => b.addEventListener('click', () => {
  sound.unlock();
  const k = b.dataset.try;
  const sq = recBoard.marks.last?.[1] || (game.myColor === 'w' ? 'e4' : 'e5');
  if (k === 'check') { renderer.check(); sound.check(); return; }
  if (k === 'burst') { renderer.burst(sq, 'b'); sound.capture(); return; }
  fxMark([k], sq);
}));

$('#startBtn').addEventListener('click', () => startGame());
$('#resetBtn').addEventListener('click', () => { if (!rec.recorder) resetRecord(); });
$('#recBtn').addEventListener('click', async () => {
  if (rec.recorder) { stopRecording(); return; }
  if (game.moves.length - game.videoStart <= 0) { toast('Prepare some moves first (step 1).'); return; }
  resetRecord();
  sound.unlock();
  renderer.start();
  try {
    const name = (game.name || 'chess-video').replace(/[^\w\- ]+/g, '').trim() || 'chess-video';
    rec.recorder = startRecording(renderer.canvas, settings.sound ? soundTrack() : null, { fileName: name });
  } catch (err) {
    setStatus(`Recording did not start: ${err.message || err}`);
    return;
  }
  renderer.beat0 = performance.now();
  $('#recResult').hidden = true;
  updateRecBtn();
  setStatus('Recording… the game starts in 1 second.');
  await sleep(1000);
  if (rec.recorder) startGame();
});

// ---- the 9:16 video stage always fits the screen
function fitStage() {
  const wrap = $('#stageWrap');
  const s = Math.min(wrap.clientWidth / 540, wrap.clientHeight / 960);
  if (!s || s <= 0) return;
  $('#stageBox').style.width = `${540 * s}px`;
  $('#stageBox').style.height = `${960 * s}px`;
  $('#stage').style.transform = `scale(${s})`;
}
new ResizeObserver(fitStage).observe($('#stageWrap'));

// ================================================================ tabs
function showTab(name) {
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === name));
  if (name === 'record') { resetRecord(); fitStage(); renderer.start(); }
  else { if (rec.recorder) stopRecording(); resetRecord(); renderer.stop(); renderPrepare(); }
}
$$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.goto)));

applySettings();
renderPrepare();
