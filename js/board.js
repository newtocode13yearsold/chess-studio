// Chess board drawn with HTML. It knows nothing about the rules:
// the page tells it which pieces can be picked up, where they can go,
// and what happens when a move is tried.

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' };
const FILES = 'abcdefgh';

export const glyph = (type) => GLYPH[type];

export class Board {
  /**
   * opts.canPick(square)          -> true if the piece there may be picked up
   * opts.targets(square)          -> [{ to, capture }] squares to show dots on
   * opts.onMove(from, to, {dragged}) -> Promise<boolean>; false = piece goes back
   */
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;
    this.orientation = 'w';
    this.pieces = new Map();
    this.marks = {};
    this.dots = [];
    this.selected = null;
    this.drag = null;
    this.busy = false;
    this.hideDots = false; // moves still work, the dots are just not drawn

    el.classList.add('board');
    el.innerHTML = '<div class="b-squares"></div><div class="b-marks"></div><div class="b-pieces"></div><div class="b-top"></div>';
    [this.sqEl, this.marksEl, this.piecesEl, this.topEl] = el.children;
    this.buildSquares();

    new ResizeObserver(() => this.fit()).observe(el);
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onPointerMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', () => this.cancelDrag());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  fit() {
    // offsetWidth ignores CSS scale(), so pieces keep the right size inside the video stage
    this.el.style.setProperty('--sqpx', `${this.el.offsetWidth / 8}px`);
  }

  // ---- squares <-> screen position -------------------------------------
  xy(sq) {
    const f = FILES.indexOf(sq[0]);
    const r = Number(sq[1]) - 1;
    return this.orientation === 'w' ? { col: f, row: 7 - r } : { col: 7 - f, row: r };
  }

  sqAt(col, row) {
    return this.orientation === 'w' ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
  }

  place(node, sq, extra = '') {
    const { col, row } = this.xy(sq);
    node.style.transform = `translate(${col * 100}%, ${row * 100}%)${extra}`;
  }

  buildSquares() {
    let html = '';
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = this.sqAt(col, row);
        const dark = (FILES.indexOf(sq[0]) + Number(sq[1])) % 2 === 1;
        let coords = '';
        if (col === 0) coords += `<span class="coord rank">${sq[1]}</span>`;
        if (row === 7) coords += `<span class="coord file">${sq[0]}</span>`;
        html += `<div class="sq ${dark ? 'd' : 'l'}">${coords}</div>`;
      }
    }
    this.sqEl.innerHTML = html;
  }

  setOrientation(color) {
    if (color === this.orientation) return;
    this.orientation = color;
    this.buildSquares();
    for (const [sq, node] of this.pieces) this.place(node, sq);
    this.renderMarks();
  }

  // ---- pieces --------------------------------------------------------------
  setPosition(chess) {
    this.piecesEl.innerHTML = '';
    this.pieces = new Map();
    for (const rank of chess.board()) {
      for (const cell of rank) {
        if (!cell) continue;
        const node = document.createElement('div');
        node.className = `piece ${cell.color}`;
        node.innerHTML = `<span>${GLYPH[cell.type]}</span>`;
        this.place(node, cell.square);
        this.piecesEl.appendChild(node);
        this.pieces.set(cell.square, node);
      }
    }
  }

  /** Slide the piece, then redraw from the new position. */
  animateMove(m, chessAfter, ms = 210) {
    return new Promise((resolve) => {
      const node = this.pieces.get(m.from);
      if (!node) { this.setPosition(chessAfter); resolve(); return; }
      const capSq = m.flags.includes('e') ? m.to[0] + m.from[1] : m.to;
      const cap = this.pieces.get(capSq);
      if (cap && cap !== node) cap.classList.add('captured');
      const slide = (n, to) => {
        n.style.transition = `transform ${ms}ms cubic-bezier(.25,.8,.35,1)`;
        n.style.zIndex = 5;
        this.place(n, to);
      };
      slide(node, m.to);
      if (m.flags.includes('k') || m.flags.includes('q')) {
        const r = m.color === 'w' ? '1' : '8';
        const [rf, rt] = m.flags.includes('k') ? ['h' + r, 'f' + r] : ['a' + r, 'd' + r];
        const rook = this.pieces.get(rf);
        if (rook) slide(rook, rt);
      }
      setTimeout(() => { this.setPosition(chessAfter); resolve(); }, ms + 20);
    });
  }

  /** After an accepted move: no slide if the piece was dragged (it is already there). */
  commit(m, chessAfter, dragged) {
    if (dragged) { this.setPosition(chessAfter); return Promise.resolve(); }
    return this.animateMove(m, chessAfter);
  }

  // ---- highlights, dots, badges ---------------------------------------------
  setMarks(patch) {
    Object.assign(this.marks, patch);
    this.renderMarks();
  }

  renderMarks() {
    const { last, check, badge } = this.marks;
    const at = (sq, cls, inner = '') => {
      const { col, row } = this.xy(sq);
      return `<div class="${cls}" style="transform:translate(${col * 100}%,${row * 100}%)">${inner}</div>`;
    };
    let under = '';
    if (last) under += at(last[0], 'mk last') + at(last[1], 'mk last');
    if (this.selected) under += at(this.selected, 'mk sel');
    if (check) under += at(check, 'mk check');
    this.marksEl.innerHTML = under;

    let top = '';
    if (!this.hideDots) for (const d of this.dots) top += at(d.to, `mk ${d.capture ? 'ring' : 'dot'}`);
    if (badge) top += at(badge.sq, `badge ${badge.kind}`, `<i>${badge.text}</i>`);
    this.topEl.innerHTML = top;
  }

  select(sq) {
    this.selected = sq;
    this.dots = sq ? (this.opts.targets?.(sq) || []) : [];
    this.renderMarks();
  }

  // ---- mouse / finger ---------------------------------------------------------
  sqFromEvent(e) {
    const r = this.el.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 8;
    const y = ((e.clientY - r.top) / r.height) * 8;
    if (x < 0 || y < 0 || x >= 8 || y >= 8) return null;
    return this.sqAt(Math.floor(x), Math.floor(y));
  }

  onDown(e) {
    if (this.busy || e.button > 0) return;
    const sq = this.sqFromEvent(e);
    if (!sq) return;
    if (this.selected && this.dots.some((d) => d.to === sq)) {
      e.preventDefault();
      this.tryMove(this.selected, sq, false);
      return;
    }
    if (this.pieces.get(sq) && this.opts.canPick?.(sq)) {
      e.preventDefault();
      const wasSelected = this.selected === sq;
      this.select(sq);
      this.drag = { sq, node: this.pieces.get(sq), x: e.clientX, y: e.clientY, moved: false, wasSelected, id: e.pointerId };
      try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    } else {
      this.select(null);
    }
  }

  onPointerMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    const r = this.el.getBoundingClientRect();
    const x = (((e.clientX - r.left) / r.width) * 8 - 0.5) * 100;
    const y = (((e.clientY - r.top) / r.height) * 8 - 0.5) * 100;
    d.node.style.transition = 'none';
    d.node.classList.add('dragging');
    d.node.style.transform = `translate(${x}%, ${y}%) scale(1.1)`;
  }

  onUp(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    d.node.classList.remove('dragging');
    if (!d.moved) {
      if (d.wasSelected) this.select(null); // second click on the same piece = put it down
      return;
    }
    const sq = this.sqFromEvent(e);
    if (sq && sq !== d.sq && this.dots.some((x) => x.to === sq)) this.tryMove(d.sq, sq, true);
    else this.snapBack(d.node, d.sq);
  }

  cancelDrag() {
    if (!this.drag) return;
    this.drag.node.classList.remove('dragging');
    this.snapBack(this.drag.node, this.drag.sq);
    this.drag = null;
  }

  snapBack(node, sq) {
    node.style.transition = 'transform 160ms ease';
    this.place(node, sq);
  }

  async tryMove(from, to, dragged) {
    this.busy = true;
    const node = this.pieces.get(from);
    if (dragged && node) { node.style.transition = 'none'; this.place(node, to); }
    this.select(null);
    let ok = false;
    try { ok = await this.opts.onMove(from, to, { dragged }); } catch (err) { console.error(err); }
    this.busy = false;
    if (!ok && node && node.isConnected) this.snapBack(node, from);
  }
}
