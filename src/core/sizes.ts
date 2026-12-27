/** Hand-set track sizes for one arrangement of the week grid. */
export interface GridSizes {
	/** Column widths as weights, so they keep their proportions when the pane resizes. */
	cols?: number[];
	/** Row heights in pixels. */
	rows?: number[];
}

/** Move the line after column `i`: one side grows by what the other gives up. */
export function moveColumn(px: number[], i: number, delta: number, min: number): number[] {
	const low = Math.min(0, min - px[i]);
	const high = Math.max(0, px[i + 1] - min);
	const d = Math.min(high, Math.max(low, delta));
	return px.map((v, n) => (n === i ? v + d : n === i + 1 ? v - d : v));
}

/** Move the line under row `i`: that row changes and the ones below shift along. */
export function moveRow(px: number[], i: number, delta: number, min: number): number[] {
	return px.map((v, n) => (n === i ? Math.max(Math.min(v, min), v + delta) : v));
}

export const columnTemplate = (cols: number[]) => cols.map((w) => `minmax(0, ${Math.round(w)}fr)`).join(" ");
/**
 * The last row has no line under it to drag, so it takes the height that's left over,
 * down to that of the smallest row.
 */
export const rowTemplate = (rows: number[]) => rows.map((h, n) =>
	n === rows.length - 1 ? `minmax(${Math.round(Math.min(260, ...rows))}px, 1fr)` : `${Math.round(h)}px`).join(" ");

/** Swapping the two pages takes each page's width with it. */
export function mirrorPages(sizes: Record<string, GridSizes>): Record<string, GridSizes> {
	return Object.fromEntries(Object.entries(sizes).map(([key, s]) =>
		[key, key.startsWith("pages-") && s.cols ? { ...s, cols: [...s.cols].reverse() } : s]));
}
