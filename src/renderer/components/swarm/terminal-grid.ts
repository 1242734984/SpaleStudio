export const TILE_MIN_W = 420;
export const TILE_MIN_H = 300;
export const GRID_GAP = 8;
/** Up to this height a swarm's rows above its agents are folded: a 1080p screen at 125% or 150%, a 768p laptop. */
export const SHORT_VIEW_H = 760;
/** Up to this width the header wraps, and the agents' names keep a row of their own (the 640px rules in swarm-styles.css). */
export const NARROW_VIEW_W = 640;
const IDEAL_RATIO = 1.5;

export interface TerminalGridLayout {
  cols: number;
  pageRow: number | null;
}

export function terminalGridLayout(count: number, width: number, height: number): TerminalGridLayout {
  if (count <= 1) return { cols: 1, pageRow: null };
  if (width <= 0 || height <= 0) return { cols: count <= 4 ? 2 : count <= 9 ? 3 : 4, pageRow: null };
  const innerW = width - 2 * GRID_GAP;
  const innerH = height - 2 * GRID_GAP;
  const tileW = (cols: number) => (innerW - (cols - 1) * GRID_GAP) / cols;
  let maxCols = 1;
  for (let c = 2; c <= count; c++) if (tileW(c) >= TILE_MIN_W) maxCols = c;
  let best: { cols: number; score: number } | null = null;
  for (let cols = 1; cols <= maxCols; cols++) {
    const rows = Math.ceil(count / cols);
    const h = (innerH - (rows - 1) * GRID_GAP) / rows;
    if (h < TILE_MIN_H) continue;
    const empty = rows * cols - count;
    const score = Math.abs(Math.log(tileW(cols) / h / IDEAL_RATIO)) + empty * 0.12;
    if (!best || score < best.score) best = { cols, score };
  }
  if (best) return { cols: best.cols, pageRow: null };
  return { cols: maxCols, pageRow: Math.max(1, Math.floor(innerH)) };
}

export function sameGridLayout(a: TerminalGridLayout, b: TerminalGridLayout): boolean {
  return a.cols === b.cols && a.pageRow === b.pageRow;
}
