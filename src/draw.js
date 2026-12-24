// Draws a block as rows of tiles. Tile area is transaction weight.
// Weight past 4,000,000 carries on into the next square.
import { BLOCK_LIMIT } from './core.js';

const ROWS = 36;
const PER_ROW = BLOCK_LIMIT / ROWS;
const INK = '#16140f';
const ADDED = '#ff4a12';
const BASE = '#8c8474';

export function createStage(canvas) {
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let data = null; // { old, now, max, overhead }
  let from = null;
  let shown = null;
  let progress = 1;
  let frame = 0;
  let size = { w: 0, h: 0 };

  const sum = (list, start) => list.reduce((a, b) => a + b, start);
  const countBlocks = (d) => Math.max(1, Math.ceil(sum(d.max || d.now, d.overhead) / BLOCK_LIMIT - 1e-9));

  // Find the column count that gives the biggest squares for n blocks.
  function layout(n) {
    let best = null;
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const gap = n > 12 ? 6 : 12;
      const label = 16;
      const side = Math.floor(Math.min((size.w - (cols - 1) * gap - 2) / cols, (size.h - rows * label - (rows - 1) * gap - 2) / rows));
      if (!best || side > best.side) best = { side, cols, gap, label };
    }
    const width = best.cols * best.side + (best.cols - 1) * best.gap;
    const left = Math.round((size.w - width) / 2);
    best.at = (i) => ({
      x: left + (i % best.cols) * (best.side + best.gap),
      y: best.label + Math.floor(i / best.cols) * (best.side + best.gap + best.label),
      side: best.side,
    });
    return best;
  }

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const clamp = (t) => Math.max(0, Math.min(1, t));

  // Two moves: going bigger, the view pulls back and then the tiles swell and spill.
  // Going smaller, the tiles shrink first and then the view closes in.
  function phases() {
    if (progress >= 1 || !from) return { zoom: 1, grow: 1 };
    const bigger = countBlocks(data) >= countBlocks(from);
    return bigger
      ? { zoom: ease(clamp(progress / 0.3)), grow: ease(clamp((progress - 0.3) / 0.7)) }
      : { grow: ease(clamp(progress / 0.7)), zoom: ease(clamp((progress - 0.7) / 0.3)) };
  }

  // Where block i sits right now.
  function places(zoom) {
    const to = layout(countBlocks(data));
    if (progress >= 1 || !from) return to.at;
    const nFrom = countBlocks(from);
    const before = layout(nFrom);
    const nTo = countBlocks(data);
    const shared = Math.min(nFrom, nTo);
    const mix = (a, b) => a + (b - a) * zoom;
    return (i) => {
      if (i >= shared) return nFrom > nTo ? before.at(i) : to.at(i);
      const a = before.at(i);
      const b = to.at(i);
      return { x: mix(a.x, b.x), y: mix(a.y, b.y), side: mix(a.side, b.side) };
    };
  }

  // Fill the weight range [start, end) across rows and blocks.
  function span(at, start, end, gapAtEnd) {
    let s = start;
    while (end - s > 1e-6) {
      const row = Math.floor(s / PER_ROW + 1e-9);
      const stop = Math.min(end, (row + 1) * PER_ROW);
      const box = at(Math.floor(row / ROWS));
      const r = row % ROWS;
      const rowHeight = box.side / ROWS;
      const x = box.x + ((s - row * PER_ROW) / PER_ROW) * box.side;
      let width = ((stop - s) / PER_ROW) * box.side;
      if (gapAtEnd && stop === end && width > 2.5) width -= width > 4 ? 1 : 0.6;
      ctx.fillRect(x, box.y + r * rowHeight, width, rowHeight - (rowHeight > 6 ? 1 : 0) + (rowHeight > 6 ? 0 : 0.3));
      s = stop;
    }
  }

  function draw() {
    if (!data || !size.w) return;
    ctx.clearRect(0, 0, size.w, size.h);
    const { zoom, grow } = phases();
    const at = places(zoom);
    shown = { old: data.old, overhead: data.overhead, now: data.now.map((v, i) => (from && from.now[i] !== undefined ? from.now[i] + (v - from.now[i]) * grow : v)), max: data.max };
    const total = sum(shown.now, data.overhead);
    const n = progress >= 1 ? countBlocks(data) : Math.max(1, Math.ceil(total / BLOCK_LIMIT - 1e-9));

    ctx.lineWidth = 1.5;
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    ctx.font = '600 11px PlexMono, monospace';
    for (let i = 0; i < n; i++) {
      const b = at(i);
      // Squares that only the worst case reaches get a dashed outline.
      ctx.setLineDash(i * BLOCK_LIMIT >= total && data.max ? [4, 3] : []);
      ctx.strokeRect(b.x - 1, b.y - 1, b.side + 2, b.side + 2);
      if (b.side > 52) ctx.fillText(i ? 'spill ' + i : 'block', b.x - 1, b.y - 5);
      else if (b.side > 22) ctx.fillText(String(i + 1), b.x - 1, b.y - 5);
    }

    ctx.setLineDash([]);
    let edge = data.overhead;
    ctx.fillStyle = BASE;
    span(at, 0, edge, false);
    for (let i = 0; i < shown.now.length; i++) {
      const weight = shown.now[i];
      const own = Math.min(weight, data.old[i]);
      const added = weight - own;
      ctx.fillStyle = i ? INK : BASE;
      span(at, edge, edge + own, added <= 0);
      if (added > 0) {
        ctx.fillStyle = ADDED;
        span(at, edge + own, edge + weight, true);
      }
      edge += weight;
    }
    if (data.max && progress >= 1) {
      ctx.fillStyle = hatch;
      ctx.globalAlpha = 0.5;
      span(at, edge, sum(data.max, data.overhead), false);
      ctx.globalAlpha = 1;
    }
  }

  const tile = document.createElement('canvas');
  tile.width = tile.height = 8;
  const tc = tile.getContext('2d');
  tc.strokeStyle = ADDED;
  tc.lineWidth = 2;
  for (const off of [-8, 0, 8]) {
    tc.beginPath();
    tc.moveTo(off, 8);
    tc.lineTo(off + 8, 0);
    tc.stroke();
  }
  const hatch = ctx.createPattern(tile, 'repeat');

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === size.w && h === size.h) return;
    size = { w, h };
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);

  return {
    show(next, animate) {
      cancelAnimationFrame(frame);
      from = animate && !still.matches && shown ? shown : null;
      data = next;
      progress = from ? 0 : 1;
      resize();
      if (!from) return draw();
      let start;
      const tick = (time) => {
        start ??= time;
        progress = Math.min(1, (time - start) / 1600);
        draw();
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    // Which transaction is under this point?
    hit(x, y) {
      if (!data) return null;
      const n = countBlocks(data);
      const at = places(1);
      for (let i = 0; i < n; i++) {
        const b = at(i);
        if (x < b.x || y < b.y || x > b.x + b.side || y > b.y + b.side) continue;
        const row = Math.floor(((y - b.y) / b.side) * ROWS);
        const weight = (i * ROWS + row + (x - b.x) / b.side) * PER_ROW;
        let edge = data.overhead;
        for (let k = 0; k < data.now.length; k++) {
          edge += data.now[k];
          if (weight < edge) return k;
        }
      }
      return null;
    },
  };
}
