/** Pure helpers for the week view: reading a weekly note's day list and a journal entry's chips. */

export interface WeekLine {
	/** 0-based line number in the file. */
	line: number;
	/** The whole line as it was read, for safe toggling. */
	raw: string;
	/** The character between the brackets; null for a plain bullet or text. */
	mark: string | null;
}

export interface DayBlock {
	/** 0-based line of the day's own bullet. */
	line: number;
	/** The link target as written, without alias. */
	link: string;
	/** The lines indented under the day. */
	lines: WeekLine[];
}

export interface WeekNote {
	/** By the linked note's name (the last path part). */
	days: Map<string, DayBlock>;
	/** The lines under the goals heading. */
	goals: WeekLine[];
}

/** A top-level bullet holding only a link: `- [[2026-12-26 Sat]]`. */
const DAY_RE = /^[-*+][ \t]+\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\][ \t]*:?[ \t]*$/;
const TASK_RE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[(.)\](?:[ \t]|$)/;
const HEADING_RE = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})/;

const toLine = (raw: string, line: number): WeekLine => ({ line, raw, mark: TASK_RE.exec(raw)?.[1] ?? null });

export function parseWeekNote(text: string, goalsHeading: string): WeekNote {
	const all = text.split(/\r?\n/);
	const days = new Map<string, DayBlock>();
	const goals: WeekLine[] = [];
	const want = goalsHeading.trim().toLowerCase();
	let day: DayBlock | null = null;
	let goalLevel = 0;
	let fence = "";
	let start = 0;
	if (all[0]?.trim() === "---") {
		const end = all.findIndex((l, i) => i > 0 && l.trim() === "---");
		if (end > 0) start = end + 1;
	}
	for (let i = start; i < all.length; i++) {
		const raw = all[i];
		const f = FENCE_RE.exec(raw);
		if (fence) {
			if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = "";
			continue;
		}
		if (f) {
			fence = f[1];
			day = null;
			continue;
		}
		const h = HEADING_RE.exec(raw);
		if (h) {
			day = null;
			if (goalLevel && h[1].length <= goalLevel) goalLevel = 0;
			if (want && h[2].toLowerCase() === want) goalLevel = h[1].length;
			continue;
		}
		const d = DAY_RE.exec(raw);
		const link = d?.[1].trim() ?? "";
		const name = link.split("/").pop()!.replace(/\.md$/, "");
		// A day linked again among the goals is one of the goals, not that day's list.
		if (d && !(goalLevel && days.has(name))) {
			day = days.get(name) ?? { line: i, link, lines: [] };
			days.set(name, day);
			continue;
		}
		if (raw.trim() === "") continue;
		if (day && /^[ \t]/.test(raw)) {
			day.lines.push(toLine(raw, i));
			continue;
		}
		day = null;
		if (goalLevel) goals.push(toLine(raw, i));
	}
	return { days, goals };
}

/** Lines as markdown to render: the shared indent removed and Tasks' dates and tag left off. */
export function displayMarkdown(lines: WeekLine[], taskTag: string): string {
	const indent = (s: string) => /^[ \t]*/.exec(s)![0].replace(/\t/g, "    ").length;
	const min = Math.min(...lines.map((l) => indent(l.raw)));
	const tag = taskTag.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return lines.map((l) => {
		let s = l.raw.replace(/^[ \t]*/, "");
		if (l.mark !== null) {
			s = s.replace(/[ \t]*(?:➕|🛫|⏳|📅|✅|❌)\uFE0F?(?:[ \t]*\d{4}-\d{2}-\d{2})?/gu, "");
			if (tag) s = s.replace(new RegExp(`(\\][ \\t]+(?:.*?[ \\t])?)${tag}(?=[ \\t]|$)[ \\t]*`), "$1");
		}
		return " ".repeat(indent(l.raw) - min) + s;
	}).join("\n");
}

/** A frontmatter value as a list of strings; unquoted `[[x]]` parses as nested arrays. */
export function connectionList(value: unknown): string[] {
	const list = value == null || value === "" ? [] : Array.isArray(value) ? value : [value];
	const out: string[] = [];
	for (let v of list) {
		if (Array.isArray(v)) v = `[[${v.flat(Infinity).join("")}]]`;
		const s = String(v ?? "").trim();
		const w = /^\[\[([^\[\]|]+)(?:\|[^\[\]]+)?\]\]$/.exec(s);
		const target = (w ? w[1] : s).trim();
		if (target && !out.includes(target)) out.push(target);
	}
	return out;
}

/** A property looked up ignoring capitalisation. */
export function property(fm: Record<string, unknown> | undefined, name: string): unknown {
	const key = Object.keys(fm ?? {}).find((k) => k.toLowerCase() === name.trim().toLowerCase());
	return key === undefined ? undefined : fm![key];
}
