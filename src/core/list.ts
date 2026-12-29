import { Item, NoteAnalysis, typeForHeading } from "./parse";
import { OTHER_ID, Settings } from "./settings";

export interface ListOptions {
	/** Only open items, with what they're nested under and their own plain sub-points. */
	openOnly: boolean;
	/** Item types to show; all of them when left out. */
	showType?: (typeId: string) => boolean;
	/** Settled items to keep even with openOnly (ones just checked off). */
	keep?: (item: Item) => boolean;
}

export interface NoteList {
	/** Markdown with only the note's lists, under their section headings. */
	text: string;
	/** The checkbox items in `text`, in order. */
	items: Item[];
}

interface Node {
	indent: number;
	parent: Node | null;
	item: Item | undefined;
	typeId: string;
	/** Indices into the note's headings: the ones this item sits under. */
	headings: number[];
	/** Leading whitespace of the outermost item, taken off every line of its tree. */
	margin: string;
	shown: boolean;
	/** Shown for its own sake, not only because something under it is. */
	wanted: boolean;
}

const LIST_RE = /^([ \t]*)(?:[-*+]|\d+[.)])(?:[ \t]|$)/;
const RULE_RE = /^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE_RE = /^(?:[ \t]{0,3}>)+[ ]?/;

function indentOf(line: string): number {
	let n = 0;
	for (const c of line) {
		if (c === "\t") n += 4 - (n % 4);
		else if (c === " ") n++;
		else break;
	}
	return n;
}

/**
 * The lists in a note, for the continuous view: paragraphs and other blocks are left out,
 * as are headings (from the section level down) with no list items shown under them.
 */
export function listOf(a: NoteAnalysis, settings: Settings, opts: ListOptions): NoteList {
	const lines = a.renderText.split("\n");
	const itemAt = new Map(a.renderedItems.map((it) => [it.line, it]));
	const headingAt = new Map(a.headings.map((h, i) => [h.line, i]));
	const out: { node: Node; text: string; gap: boolean; first: boolean }[] = [];

	let under: number[] = [];
	let sectionType = OTHER_ID;
	/** The last item read; its ancestors are the lists still open. */
	let cur: Node | null = null;
	let codeOwner: Node | null = null;
	let blank = false;
	let wasQuoted = false;
	lines.forEach((raw, j) => {
		if (raw.trim() === "") {
			blank = true;
			return;
		}
		const hi = headingAt.get(j);
		if (hi !== undefined) {
			const { level, text } = a.headings[hi];
			under = [...under.filter((i) => a.headings[i].level < level), hi];
			if (level <= settings.sectionLevel) {
				sectionType = level === settings.sectionLevel ? typeForHeading(text, settings) : OTHER_ID;
			}
			cur = null;
			blank = false;
			return;
		}
		const code = a.inCode[j];
		// A quote or callout around a list goes; one inside an item stays, unless it holds items itself.
		const quoted = !code && (raw.startsWith(">") || itemAt.has(j));
		const line = quoted ? raw.replace(QUOTE_RE, "") : raw;
		if (!code) {
			const nowQuoted = raw.startsWith(">");
			if (nowQuoted !== wasQuoted || (nowQuoted && line.startsWith("[!"))) cur = null;
			wasQuoted = nowQuoted;
		}
		const gap = blank;
		blank = false;
		if (!code) codeOwner = null;
		else if (codeOwner) {
			out.push({ node: codeOwner, text: line, gap, first: false });
			return;
		}
		const indent = indentOf(line);
		const m = code || RULE_RE.test(line) ? null : line.match(LIST_RE);
		if (m) {
			let parent: Node | null = cur;
			while (parent && parent.indent >= indent) parent = parent.parent;
			const item = itemAt.get(j);
			cur = {
				indent, parent, item, typeId: item?.typeId ?? sectionType, headings: under,
				margin: parent ? parent.margin : m[1], shown: false, wanted: false,
			};
			out.push({ node: cur, text: line, gap: false, first: true });
			return;
		}
		// Text belonging to an item: indented under it, or running straight on from it.
		let owner: Node | null = cur;
		while (owner && owner.indent >= indent) owner = owner.parent;
		if (!owner && !gap && !code && !RULE_RE.test(line)) owner = cur;
		if (!owner) {
			cur = null;
			return;
		}
		if (code) codeOwner = owner;
		out.push({ node: owner, text: line, gap, first: false });
	});

	for (const { node, first } of out) {
		if (!first || !(opts.showType?.(node.typeId) ?? true)) continue;
		const it = node.item;
		if (!opts.openOnly) node.wanted = true;
		else if (it) {
			node.wanted = (it.state === "open" && !(it.typeId === OTHER_ID && settings.other.hidden)) || !!opts.keep?.(it);
		} else node.wanted = !!node.parent?.wanted;
		if (node.wanted) for (let n: Node | null = node; n && !n.shown; n = n.parent) n.shown = true;
	}

	const text: string[] = [];
	const items: Item[] = [];
	const written = new Set<number>();
	for (const { node, text: line, gap, first } of out) {
		if (!node.shown) continue;
		for (const i of node.headings) {
			const h = a.headings[i];
			if (h.level < settings.sectionLevel || written.has(i)) continue;
			written.add(i);
			text.push("", `${"#".repeat(h.level)} ${h.text}`, "");
		}
		if (gap) text.push("");
		text.push(line.startsWith(node.margin) ? line.slice(node.margin.length) : line);
		if (first && node.item) items.push(node.item);
	}
	return { text: text.join("\n").trim(), items };
}
