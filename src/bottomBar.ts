/**
 * How far one of Obsidian's bars reaches over the bottom of `el`, in pixels, or null when the
 * bar isn't on the page. The phone bar slides away while scrolling and comes back, so this
 * goes by where the bar belongs (offsetTop leaves out the slide), not where it is right now.
 */
export function coveredBottom(el: HTMLElement, bar: ".mobile-navbar" | ".status-bar"): number | null {
	const barEl = el.ownerDocument.querySelector<HTMLElement>(bar);
	if (!barEl?.offsetHeight) return null;
	let top = 0;
	for (let at: Element | null = barEl; at instanceof HTMLElement; at = at.offsetParent) top += at.offsetTop;
	const page = el.getBoundingClientRect();
	const box = barEl.getBoundingClientRect();
	if (box.left >= page.right || box.right <= page.left) return 0;
	return Math.max(0, Math.ceil(page.bottom - top));
}
